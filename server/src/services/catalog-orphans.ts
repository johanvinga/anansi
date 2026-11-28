import type { Database } from "../db.js";
import { isCatalogStorageKey } from "../lib/asset-storage.js";

export async function findCatalogOrphans(db: Database, catalogKeys: AsyncIterable<string>) {
  const keys: string[] = [];
  for await (const key of catalogKeys) keys.push(key);

  const [catalogs, assets, cleanup] = await Promise.all([
    db.catalog.findMany({ select: { storageKey: true } }),
    db.supplierAsset.findMany({ select: { storageKey: true } }),
    db.storedFileCleanup.findMany({ select: { storageKey: true } }),
  ]);
  const referenced = new Set([...catalogs, ...assets].map((row) => row.storageKey));
  const pending = new Set(cleanup.map((row) => row.storageKey).filter(isCatalogStorageKey));
  return {
    candidates: keys.filter((key) => !referenced.has(key)).map((key) => ({
      key,
      cleanupPending: pending.has(key),
    })),
    pending: [...pending],
  };
}
