import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogNeighbors, prepareCatalogNeighbors } from "./catalog-neighbors.ts";
import { catalogSortFromParams, nextCatalogSort } from "./catalog-sort.ts";

const item = (id) => ({ id, name: id });
const page = (number, ids, total = 6) => ({
  items: ids.map(item), total, page: number, pageSize: 2,
});

test("neighbors retain filters and cross a page boundary", () => {
  const result = catalogNeighbors(page(2, ["c", "d"]), page(1, ["a", "b"]), page(3, ["e", "f"]), "d", "?q=hinge&status=queued&sortBy=name&sortOrder=asc&page=2");
  assert.deepEqual(result.position, { current: 4, total: 6 });
  assert.equal(result.previous.catalog.id, "c");
  assert.equal(result.next.catalog.id, "e");
  assert.equal(result.next.search, "?q=hinge&status=queued&sortBy=name&sortOrder=asc&page=3");
});

test("catalog sort reads URL parameters and toggles each column", () => {
  const defaults = catalogSortFromParams("", "");
  assert.deepEqual(defaults, { sortBy: "createdAt", sortOrder: "desc" });
  assert.deepEqual(catalogSortFromParams("invalid", "asc"), defaults);
  assert.deepEqual(catalogSortFromParams("supplier", "invalid"), { sortBy: "supplier", sortOrder: "asc" });
  const byName = nextCatalogSort(defaults, "name");
  assert.deepEqual(byName, { sortBy: "name", sortOrder: "asc" });
  assert.deepEqual(nextCatalogSort(byName, "name"), { sortBy: "name", sortOrder: "desc" });
  assert.deepEqual(nextCatalogSort(byName, "createdAt"), defaults);
});

test("previous navigation returns to the preceding page", () => {
  const result = catalogNeighbors(page(2, ["c", "d"]), page(1, ["a", "b"]), undefined, "c", "?page=2&pageSize=2");
  assert.equal(result.previous.catalog.id, "b");
  assert.equal(result.previous.search, "?pageSize=2");
  assert.equal(result.next.catalog.id, "d");
});

test("missing and last catalogs do not produce a next destination", () => {
  assert.equal(catalogNeighbors(page(3, ["e", "f"]), undefined, undefined, "f", "").next, null);
  const missing = catalogNeighbors(page(1, ["a", "b"]), undefined, undefined, "x", "?status=queued");
  assert.equal(missing.next, null);
  assert.equal(missing.previous, null);
  assert.equal(missing.position, null);
});

test("analysis preserves later page boundaries when the current catalog leaves the filter", async () => {
  let ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const pages = new Map();
  const fetchPage = async (number) => {
    if (!pages.has(number)) {
      pages.set(number, page(number, ids.slice((number - 1) * 2, number * 2), ids.length));
    }
    return pages.get(number);
  };
  await prepareCatalogNeighbors(fetchPage, 1, "b", "?status=queued&pageSize=2", true);
  ids = ids.filter((id) => id !== "b");
  const neighbors = catalogNeighbors(await fetchPage(3), await fetchPage(2), await fetchPage(4), "f", "?page=3");
  assert.equal(neighbors.next.catalog.id, "g");
  assert.equal(neighbors.next.search, "?page=4");
});

test("deletion resolves the next catalog across a page boundary", async () => {
  const pages = [page(1, ["a", "b"]), page(2, ["c", "d"]), page(3, ["e", "f"])];
  const requested = [];
  const result = await prepareCatalogNeighbors(async (number) => {
    requested.push(number);
    return pages[number - 1];
  }, 1, "b", "?pageSize=2", false);
  assert.equal(result.next.catalog.id, "c");
  assert.equal(result.next.search, "?pageSize=2&page=2");
  assert.deepEqual(requested, [1, 2]);
});

test("analysis preparation reports a page loading failure", async () => {
  await assert.rejects(
    prepareCatalogNeighbors(async (number) => {
      if (number === 3) throw new Error("list unavailable");
      return page(number, ["a", "b"]);
    }, 1, "a", "", true),
    /list unavailable/,
  );
});
