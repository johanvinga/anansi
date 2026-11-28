import type { FastifyInstance } from "fastify";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../db.js";
import {
  ADMIN,
  READER,
  createTestApp,
  createTestDatabase,
  loginCookie,
  resetDatabase,
  seedUser,
  unsafeHeaders,
} from "../test/helpers.js";

describe("category hierarchy routes", () => {
  let db: Database;
  let app: FastifyInstance;
  let adminCookie: string;
  let readerCookie: string;

  beforeAll(async () => {
    db = createTestDatabase();
    app = await createTestApp(db);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase(db);
    await seedUser(db, ADMIN, "admin");
    await seedUser(db, READER, "standard");
    adminCookie = await loginCookie(app, ADMIN);
    readerCookie = await loginCookie(app, READER);
  });

  it("lists, creates and nests categories with audit entries", async () => {
    const root = await request(app.server)
      .post("/api/v1/categories")
      .set(unsafeHeaders(adminCookie))
      .send({ name: { en: "Furniture", fr: "Mobilier" }, parentId: null });
    expect(root.status).toBe(201);

    const child = await request(app.server)
      .post("/api/v1/categories")
      .set(unsafeHeaders(adminCookie))
      .send({ name: { en: "Office", fr: "Bureau" }, parentId: root.body.category.id });
    expect(child.status).toBe(201);
    expect(child.body.category.parentId).toBe(root.body.category.id);
    expect(child.body.category.path.map((part: { name: { en: string } }) => part.name.en))
      .toEqual(["Furniture", "Office"]);

    const list = await request(app.server)
      .get("/api/v1/categories")
      .set("Cookie", adminCookie);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(2);

    const audit = await db.auditLog.findFirst({
      where: { action: "CATEGORY_CREATE", entityId: child.body.category.id },
    });
    expect(audit?.actorEmail).toBe(ADMIN.email);
  });

  it("rejects duplicate sibling names and hierarchy cycles", async () => {
    const root = await request(app.server)
      .post("/api/v1/categories")
      .set(unsafeHeaders(adminCookie))
      .send({ name: { en: "Furniture", fr: "Mobilier" }, parentId: null });
    const duplicate = await request(app.server)
      .post("/api/v1/categories")
      .set(unsafeHeaders(adminCookie))
      .send({ name: { en: " furniture ", fr: "Mobilier" }, parentId: null });
    expect(duplicate.status).toBe(409);

    const child = await request(app.server)
      .post("/api/v1/categories")
      .set(unsafeHeaders(adminCookie))
      .send({ name: { en: "Office", fr: "Bureau" }, parentId: root.body.category.id });
    const cycle = await request(app.server)
      .put(`/api/v1/categories/${root.body.category.id}`)
      .set(unsafeHeaders(adminCookie))
      .send({ parentId: child.body.category.id });
    expect(cycle.status).toBe(400);
  });

  it("moves and deletes categories while promoting immediate children", async () => {
    const first = await request(app.server)
      .post("/api/v1/categories")
      .set(unsafeHeaders(adminCookie))
      .send({ name: { en: "Furniture", fr: "Mobilier" }, parentId: null });
    const second = await request(app.server)
      .post("/api/v1/categories")
      .set(unsafeHeaders(adminCookie))
      .send({ name: { en: "Office", fr: "Bureau" }, parentId: null });
    const child = await request(app.server)
      .post("/api/v1/categories")
      .set(unsafeHeaders(adminCookie))
      .send({ name: { en: "Desks", fr: "Bureau" }, parentId: first.body.category.id });

    const moved = await request(app.server)
      .put(`/api/v1/categories/${child.body.category.id}`)
      .set(unsafeHeaders(adminCookie))
      .send({ parentId: second.body.category.id });
    expect(moved.status).toBe(200);
    expect(moved.body.category.parentId).toBe(second.body.category.id);

    const impact = await request(app.server)
      .get(`/api/v1/categories/${second.body.category.id}/deletion-impact`)
      .set("Cookie", adminCookie);
    expect(impact.status).toBe(200);
    expect(impact.body.children).toBe(1);

    const deleted = await request(app.server)
      .delete(`/api/v1/categories/${second.body.category.id}`)
      .set(unsafeHeaders(adminCookie));
    expect(deleted.status).toBe(204);

    const promoted = await db.tag.findUniqueOrThrow({
      where: { id: child.body.category.id },
      select: { parentId: true },
    });
    expect(promoted.parentId).toBeNull();
  });

  it("requires authentication and admin authorization", async () => {
    const unauthenticated = await request(app.server).get("/api/v1/categories");
    expect(unauthenticated.status).toBe(401);

    const standard = await request(app.server)
      .get("/api/v1/categories")
      .set("Cookie", readerCookie);
    expect(standard.status).toBe(200);

    const forbidden = await request(app.server)
      .post("/api/v1/categories")
      .set(unsafeHeaders(readerCookie))
      .send({ name: { en: "Furniture", fr: "Mobilier" }, parentId: null });
    expect(forbidden.status).toBe(403);
  });
});
