import type { FastifyInstance } from "fastify";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../db.js";
import {
  READER,
  createTestApp,
  createTestDatabase,
  loginCookie,
  resetDatabase,
  seedUser,
  unsafeHeaders,
} from "../test/helpers.js";

describe("branded catalog routes", () => {
  let db: Database;
  let app: FastifyInstance;
  let reader: string;

  beforeAll(async () => {
    db = createTestDatabase();
    app = await createTestApp(db);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase(db);
    await seedUser(db, READER, "standard");
    reader = await loginCookie(app, READER);
  });

  it("returns an empty branded catalog list for an authenticated reader", async () => {
    const response = await request(app.server)
      .get("/api/v1/branded-catalogs?page=1&pageSize=10")
      .set(unsafeHeaders(reader));

    expect(response.status).toBe(200);
    expect(response.body.items).toEqual([]);
    expect(response.body.total).toBe(0);
    expect(await db.auditLog.count({ where: { action: "BRANDED_CATALOG_VIEW" } })).toBe(1);
  });
});
