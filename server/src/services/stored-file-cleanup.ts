import { randomUUID } from "node:crypto";
import type { Database } from "../db.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { AssetStorage } from "../lib/asset-storage.js";

const STAGING_LEASE_MS = 24 * 60 * 60 * 1000;
const RETRY_DELAY_MS = 5 * 60 * 1000;
const CLEANUP_TRANSACTION_TIMEOUT_MS = 120_000;
const CLEANUP_REQUEST_TIMEOUT_MS = 90_000;

interface CleanupLog {
  warn(details: object, message: string): void;
}

export async function stageImage(db: Database, storage: AssetStorage, buffer: Buffer, mimeType: string): Promise<string> {
  const key = `images/${randomUUID()}`;
  return stagePrivateFile(db, storage, key, buffer, mimeType);
}

export async function stagePrivateFile(
  db: Database,
  storage: AssetStorage,
  key: string,
  buffer: Buffer,
  mimeType: string,
): Promise<string> {
  await db.storedFileCleanup.create({
    data: { storageKey: key, availableAt: new Date(Date.now() + STAGING_LEASE_MS) },
  });
  try {
    await storage.save(key, buffer, mimeType);
  } catch {
    await db.storedFileCleanup.update({ where: { storageKey: key }, data: { availableAt: new Date() } });
    throw new Error("Could not save the file to private storage.");
  }
  return key;
}

export async function discardStagedImage(db: Database, key: string): Promise<void> {
  await db.storedFileCleanup.update({ where: { storageKey: key }, data: { availableAt: new Date() } });
}

export async function commitStagedImage(tx: Prisma.TransactionClient, key: string): Promise<void> {
  await tx.storedFileCleanup.delete({ where: { storageKey: key } });
}

export async function queueStoredFileRemoval(tx: Prisma.TransactionClient, key: string): Promise<void> {
  await tx.storedFileCleanup.upsert({
    where: { storageKey: key },
    create: { storageKey: key, availableAt: new Date() },
    update: { availableAt: new Date() },
  });
}

async function removeQueuedFile(
  tx: Prisma.TransactionClient,
  storage: AssetStorage,
  key: string,
  log: CleanupLog,
): Promise<boolean> {
  const catalog = await tx.catalog.findUnique({ where: { storageKey: key }, select: { id: true } });
  const asset = catalog ? null : await tx.supplierAsset.findUnique({ where: { storageKey: key }, select: { id: true } });
  const productImage = catalog || asset
    ? null
    : await tx.productImage.findUnique({ where: { storageKey: key }, select: { id: true } });
  const imageCandidate = catalog || asset || productImage
    ? null
    : await tx.catalogImageCandidate.findUnique({ where: { storageKey: key }, select: { id: true } });
  const brandedCatalog = catalog || asset || productImage || imageCandidate
    ? null
    : await tx.brandedCatalog.findFirst({
        where: { OR: [{ pdfStorageKey: key }, { productsCsvStorageKey: key }, { productsCsvWithSkuStorageKey: key }, { reportStorageKey: key }, { brandSnapshotLogoKey: key }] },
        select: { id: true },
      });
  const brandLogo = catalog || asset || productImage || imageCandidate || brandedCatalog
    ? null
    : await tx.brandProfile.findFirst({ where: { logoStorageKey: key }, select: { id: true } });
  if (catalog || asset || productImage || imageCandidate || brandedCatalog || brandLogo) {
    log.warn({}, "Stored file is still referenced; cleanup deferred");
    await tx.storedFileCleanup.update({
      where: { storageKey: key },
      data: { availableAt: new Date(Date.now() + RETRY_DELAY_MS) },
    });
    return false;
  }
  try {
    await storage.remove(key, { signal: AbortSignal.timeout(CLEANUP_REQUEST_TIMEOUT_MS) });
  } catch (error) {
    log.warn({ errorType: error instanceof Error ? error.name : "Unknown" }, "Stored file cleanup failed; retry scheduled");
    await tx.storedFileCleanup.update({
      where: { storageKey: key },
      data: { availableAt: new Date(Date.now() + RETRY_DELAY_MS) },
    });
    return false;
  }
  await tx.storedFileCleanup.delete({ where: { storageKey: key } });
  return true;
}

export async function processQueuedStoredFile(
  db: Database,
  storage: AssetStorage,
  key: string,
  log: CleanupLog,
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ storage_key: string }[]>`
      SELECT storage_key FROM stored_file_cleanup
      WHERE storage_key = ${key}
      FOR UPDATE SKIP LOCKED`;
    if (!rows[0]) {
      return !await tx.storedFileCleanup.findUnique({ where: { storageKey: key }, select: { storageKey: true } });
    }
    return removeQueuedFile(tx, storage, key, log);
  }, { timeout: CLEANUP_TRANSACTION_TIMEOUT_MS });
}

export async function processStoredFileCleanup(db: Database, storage: AssetStorage, log: CleanupLog): Promise<void> {
  for (let count = 0; count < 50; count++) {
    const found = await db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ storage_key: string }[]>`
        SELECT storage_key FROM stored_file_cleanup
        WHERE available_at <= NOW()
        ORDER BY available_at
        FOR UPDATE SKIP LOCKED LIMIT 1`;
      const row = rows[0];
      if (!row) return false;
      await removeQueuedFile(tx, storage, row.storage_key, log);
      return true;
    }, { timeout: CLEANUP_TRANSACTION_TIMEOUT_MS });
    if (!found) break;
  }
}
