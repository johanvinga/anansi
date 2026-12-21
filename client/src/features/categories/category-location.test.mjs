import assert from "node:assert/strict";
import { test } from "node:test";
import { categoryLocation } from "./category-location.ts";

test("category navigation retains both searches and unrelated parameters", () => {
  const search = "?q=hinges&tree=metal&other=keep";
  assert.deepEqual(categoryLocation("category-id", search), {
    pathname: "/categories/category-id",
    search,
  });
  assert.deepEqual(categoryLocation(null, search), { pathname: "/categories", search });
});
