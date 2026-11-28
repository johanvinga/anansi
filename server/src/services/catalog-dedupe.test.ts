import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../db.js";
import { createLocalAssetStorage, type AssetStorage } from "../lib/asset-storage.js";
import { ADMIN, READER, TEST_DATABASE_URL, createTestDatabase, resetDatabase, seedUser } from "../test/helpers.js";
import { dedupeCatalogs } from "./catalog-dedupe.service.js";
import { findCatalogOrphans } from "./catalog-orphans.js";
import { processQueuedStoredFile, processStoredFileCleanup } from "./stored-file-cleanup.js";

const context = { requestId: "dedupe-test", ipAddress: null, actor: { userId: null, email: "system:dedupe-catalogs" } };
const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

describe("dedupeCatalogs", () => {
  let db: Database;
  let storage: AssetStorage;
  let dir: string;

  beforeAll(async () => {
    db = createTestDatabase();
    dir = await mkdtemp(path.join(tmpdir(), "catalog-dedupe-"));
    storage = createLocalAssetStorage(dir);
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await resetDatabase(db);
  });

  async function makeCatalog(name: string, content: string, createdAt: Date) {
    const storageKey = `catalogs/${randomUUID()}.pdf`;
    const data = Buffer.from(`%PDF-1.4 ${content}\n%%EOF\n`);
    await storage.save(storageKey, data);
    return db.catalog.create({
      data: { name, originalFileName: `${name}.pdf`, storageKey, mimeType: "application/pdf", sizeBytes: data.length, createdAt },
    });
  }

  it("keeps the copy with the most data, merges the others into it, and only deletes with apply", async () => {
    const admin = await seedUser(db, ADMIN, "admin");
    const reader = await seedUser(db, READER, "standard");
    const supplier = await db.supplier.create({ data: { name: "Acme", nameKey: "acme" } });
    const tagA = await db.tag.create({ data: { nameEn: "Lamp", nameFr: "Lampe", nameKey: "lamp" } });
    const tagB = await db.tag.create({ data: { nameEn: "Desk", nameFr: "Bureau", nameKey: "desk" } });

    const oldest = await makeCatalog("oldest", "same", new Date("2026-01-01"));
    const rich = await makeCatalog("rich", "same", new Date("2026-01-02"));
    const newest = await makeCatalog("newest", "same", new Date("2026-01-03"));
    const sameSizeOtherBytes = await makeCatalog("other", "diff", new Date("2026-01-04"));
    const unique = await makeCatalog("unique", "something longer and unique", new Date("2026-01-05"));

    await db.catalog.update({ where: { id: rich.id }, data: { supplierId: supplier.id, tags: { create: [{ tagId: tagA.id }] } } });
    await db.catalogTag.create({ data: { catalogId: oldest.id, tagId: tagB.id } });
    const product = await db.product.create({
      data: {
        supplierId: supplier.id, nameEn: "Lamp", nameFr: "Lampe", supplierSku: "L1", skuKey: "l1",
        sourceCatalogId: newest.id,
      },
    });
    await db.pinnedItem.createMany({
      data: [
        { userId: admin.id, itemType: "catalog", itemId: rich.id },
        { userId: admin.id, itemType: "catalog", itemId: oldest.id },
        { userId: reader.id, itemType: "catalog", itemId: oldest.id },
      ],
    });

    const deps = { db, storage, log: { warn() {} } };
    const dryRun = await dedupeCatalogs(deps, context);
    expect(dryRun.groups).toHaveLength(1);
    expect(dryRun.groups[0]!.keep.id).toBe(rich.id);
    expect(dryRun.groups[0]!.duplicates.map((copy) => [copy.id, copy.outcome])).toEqual([
      [oldest.id, "would-delete"],
      [newest.id, "would-delete"],
    ]);
    expect(await db.catalog.count()).toBe(5);

    const applied = await dedupeCatalogs(deps, context, { apply: true });
    expect(applied.groups[0]!.duplicates.map((copy) => copy.outcome)).toEqual(["deleted", "deleted"]);

    const remaining = await db.catalog.findMany({ select: { id: true } });
    expect(remaining.map((row) => row.id).sort()).toEqual([rich.id, sameSizeOtherBytes.id, unique.id].sort());
    expect(await storage.exists(oldest.storageKey)).toBe(false);
    expect(await storage.exists(newest.storageKey)).toBe(false);
    expect(await storage.exists(rich.storageKey)).toBe(true);

    const kept = await db.catalog.findUniqueOrThrow({ where: { id: rich.id }, include: { tags: true } });
    expect(kept.tags.map((link) => link.tagId).sort()).toEqual([tagA.id, tagB.id].sort());
    expect((await db.product.findUniqueOrThrow({ where: { id: product.id } })).sourceCatalogId).toBe(rich.id);
    const pins = await db.pinnedItem.findMany({ where: { itemType: "catalog", itemId: rich.id } });
    expect(pins.map((pin) => pin.userId).sort()).toEqual([admin.id, reader.id].sort());

    expect(await db.auditLog.count({ where: { actorEmail: "system:dedupe-catalogs", action: "CATALOG_DELETE" } })).toBe(2);
    expect(await db.auditLog.count({ where: { actorEmail: "system:dedupe-catalogs", action: "PRODUCT_UPDATE", entityId: product.id } })).toBe(1);
  });

  it("reports failed file removal and retries it from the durable cleanup queue", async () => {
    const keep = await makeCatalog("keep", "same", new Date("2026-01-01"));
    const duplicate = await makeCatalog("duplicate", "same", new Date("2026-01-02"));
    const broken: AssetStorage = { ...storage, async remove() { throw new Error("storage unavailable"); } };
    const log = { warn() {} };
    const report = await dedupeCatalogs({ db, storage: broken, log }, context, { apply: true });

    expect(report.groups[0]!.duplicates[0]!.outcome).toBe("cleanup-pending");
    expect(await db.catalog.findUnique({ where: { id: duplicate.id } })).toBeNull();
    expect(await storage.exists(duplicate.storageKey)).toBe(true);
    expect(await db.storedFileCleanup.findUnique({ where: { storageKey: duplicate.storageKey } })).not.toBeNull();

    await db.storedFileCleanup.update({ where: { storageKey: duplicate.storageKey }, data: { availableAt: new Date(0) } });
    await processStoredFileCleanup(db, storage, log);
    expect(await storage.exists(duplicate.storageKey)).toBe(false);
    expect(await storage.exists(keep.storageKey)).toBe(true);
    expect(await db.storedFileCleanup.findUnique({ where: { storageKey: duplicate.storageKey } })).toBeNull();
  });

  it("does not remove a queued file that is still referenced by a catalog", async () => {
    const catalog = await makeCatalog("referenced", "one", new Date("2026-01-01"));
    await db.storedFileCleanup.create({ data: { storageKey: catalog.storageKey, availableAt: new Date(0) } });
    await processStoredFileCleanup(db, storage, { warn() {} });
    expect(await storage.exists(catalog.storageKey)).toBe(true);
    expect(await db.storedFileCleanup.findUnique({ where: { storageKey: catalog.storageKey } })).not.toBeNull();
  });

  it("reports cleanup as pending while another worker holds its queue lock", async () => {
    const key = `catalogs/${randomUUID()}.pdf`;
    await storage.save(key, Buffer.from("file"));
    await db.storedFileCleanup.create({ data: { storageKey: key, availableAt: new Date() } });
    const log = { warn() {} };
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT storage_key FROM stored_file_cleanup WHERE storage_key = ${key} FOR UPDATE`;
      expect(await processQueuedStoredFile(db, storage, key, log)).toBe(false);
      expect(await storage.exists(key)).toBe(true);
    });
    expect(await processQueuedStoredFile(db, storage, key, log)).toBe(true);
    expect(await storage.exists(key)).toBe(false);
  });

  it("reports unreferenced catalog objects and distinguishes pending cleanup without deleting them", async () => {
    const catalog = await makeCatalog("referenced", "one", new Date("2026-01-01"));
    const supplier = await db.supplier.create({ data: { name: "Legacy supplier", nameKey: "legacy" } });
    const assetKey = `${randomUUID()}.pdf`;
    await db.supplierAsset.create({ data: {
      supplierId: supplier.id, storageKey: assetKey, originalFileName: "asset.pdf", mimeType: "application/pdf", sizeBytes: 1,
    } });
    const pendingKey = `catalogs/${randomUUID()}.pdf`;
    const orphanKey = `${randomUUID()}.pdf`;
    await db.storedFileCleanup.create({ data: { storageKey: pendingKey, availableAt: new Date() } });
    async function* keys() {
      yield catalog.storageKey;
      yield assetKey;
      yield pendingKey;
      yield orphanKey;
    }

    const result = await findCatalogOrphans(db, keys());
    expect(result.candidates).toEqual([
      { key: pendingKey, cleanupPending: true },
      { key: orphanKey, cleanupPending: false },
    ]);
    expect(result.pending).toEqual([pendingKey]);
    expect(await storage.exists(catalog.storageKey)).toBe(true);
  });

  it("reports R2 orphans and retries queued deletions in the command", async () => {
    const pending = `catalogs/${randomUUID()}.pdf`;
    const orphan = `catalogs/${randomUUID()}.pdf`;
    const objects = new Set([pending, orphan]);
    await db.storedFileCleanup.create({ data: { storageKey: pending, availableAt: new Date() } });
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
        res.writeHead(200, { "content-type": "application/xml" });
        res.end(`<?xml version="1.0"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsTruncated>false</IsTruncated>${[...objects].map((key) => `<Contents><Key>${key}</Key></Contents>`).join("")}</ListBucketResult>`);
      } else if (req.method === "DELETE") {
        objects.delete(decodeURIComponent(url.pathname.replace(/^\/test-bucket\//, "")));
        res.writeHead(204).end();
      } else {
        res.writeHead(500).end();
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test server address");
    const run = (...args: string[]) => execFileAsync(
      process.execPath, [require.resolve("tsx/cli"), "src/scripts/dedupe-catalogs.ts", ...args],
      { cwd: process.cwd(), env: {
        ...process.env,
        DATABASE_URL: TEST_DATABASE_URL,
        SESSION_SECRET: "test-session-secret-that-is-long-enough",
        CATALOG_EXTRACTION_ENABLED: "false",
        STORAGE_BACKEND: "r2",
        R2_ENDPOINT: `http://127.0.0.1:${address.port}`,
        R2_BUCKET: "test-bucket",
        R2_ACCESS_KEY_ID: "test",
        R2_SECRET_ACCESS_KEY: "test",
      }, timeout: 30_000 },
    );
    try {
      const dryRun = await run();
      expect(dryRun.stdout).toContain(`potential R2 orphan (cleanup pending): ${pending}`);
      expect(dryRun.stdout).toContain(`potential R2 orphan: ${orphan}`);
      expect(objects.has(pending)).toBe(true);

      const failure: unknown = await run("--apply").then(() => null, (error: unknown) => error);
      expect(failure).toMatchObject({ code: 1 });
      if (!(failure instanceof Error) || !("stdout" in failure)) throw new Error("Missing command output");
      expect(String(failure.stdout)).toContain(`potential R2 orphan: ${orphan}`);
      expect(objects.has(pending)).toBe(false);
      expect(objects.has(orphan)).toBe(true);
      expect(await db.storedFileCleanup.findUnique({ where: { storageKey: pending } })).toBeNull();
    } finally {
      server.close();
      await once(server, "close");
    }
  }, 60_000);
});
