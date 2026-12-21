import assert from "node:assert/strict";
import { test } from "node:test";
import { brandedCatalogNeighbors } from "./branded-catalog-neighbors.ts";

const items = ["a", "b", "c", "d"].map((id) => ({ id }));

test("branded catalog navigation preserves filters across list pages", () => {
  const result = brandedCatalogNeighbors(items, "b", "?supplierId=s1&pageSize=2", 2);
  assert.deepEqual(result.position, { current: 2, total: 4 });
  assert.equal(result.previous.catalog.id, "a");
  assert.equal(result.next.catalog.id, "c");
  assert.equal(result.next.search, "?supplierId=s1&pageSize=2&page=2");
});

test("branded catalog navigation handles missing and boundary items", () => {
  assert.equal(brandedCatalogNeighbors(items, "missing", "", 2).next, null);
  assert.equal(brandedCatalogNeighbors(items, "a", "", 2).previous, null);
  const last = brandedCatalogNeighbors(items, "d", "?sourceCatalogId=c1&page=2", 2);
  assert.equal(last.next, null);
  assert.equal(last.previous.catalog.id, "c");
});
