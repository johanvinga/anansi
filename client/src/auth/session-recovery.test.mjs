import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../api/client.ts";
import { returnLocation, sessionErrorAction } from "./session-recovery.ts";

test("only an unauthorized session check requires signing in", () => {
  assert.equal(sessionErrorAction(new ApiError(401, "UNAUTHENTICATED", "Expired")), "signIn");
  assert.equal(sessionErrorAction(new ApiError(403, "FORBIDDEN", "Forbidden")), "showError");
});

test("transient session check failures are retried", () => {
  assert.equal(sessionErrorAction(new TypeError("Network error")), "retry");
  assert.equal(sessionErrorAction(new ApiError(503, "UNAVAILABLE", "Unavailable")), "retry");
  assert.equal(sessionErrorAction(new ApiError(429, "RATE_LIMITED", "Rate limited")), "retry");
  assert.equal(sessionErrorAction(new Error("Unexpected error")), "showError");
});

test("return location retains the full internal route and navigation state", () => {
  const from = { pathname: "/catalogs/123/workspace", search: "?page=2&q=bolt", hash: "#details", state: { browsed: true } };
  assert.deepEqual(returnLocation({ from }), from);
});

test("return location rejects external, malformed, and login destinations", () => {
  for (const pathname of ["//example.com", "/\\example.com", "https://example.com", "/login", "/a\nb"]) {
    assert.equal(returnLocation({ from: { pathname, search: "", hash: "" } }), null);
  }
  assert.equal(returnLocation({ from: { pathname: "/catalogs", search: "bad", hash: "" } }), null);
  assert.equal(returnLocation(null), null);
});
