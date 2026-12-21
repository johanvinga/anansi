import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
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

describe("branded catalog routes", () => {
  let db: Database;
  let app: FastifyInstance;
  let reader: string;
  let admin: string;
  let uploadDir: string;

  beforeAll(async () => {
    db = createTestDatabase();
    uploadDir = await mkdtemp(path.join(tmpdir(), "branded-upload-"));
    app = await createTestApp(db, { uploadDir, catalogExtractionEnabled: false });
  });

  afterAll(async () => {
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await resetDatabase(db);
    await seedUser(db, READER, "standard");
    await seedUser(db, ADMIN, "admin");
    reader = await loginCookie(app, READER);
    admin = await loginCookie(app, ADMIN);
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

  it("uploads versioned PDFs linked to the source catalog and supplier without generating products", async () => {
    const supplier = await db.supplier.create({ data: { name: "Supplier", nameKey: "supplier" } });
    const source = await db.catalog.create({ data: {
      supplierId: supplier.id, name: "Original", originalFileName: "original.pdf",
      storageKey: "catalogs/original.pdf", mimeType: "application/pdf", sizeBytes: 10,
    } });
    const pdf = Buffer.from("%PDF-1.4\nbranded version\n%%EOF");
    const upload = () => request(app.server)
      .post(`/api/v1/catalogs/${source.id}/branded-catalogs`)
      .set(unsafeHeaders(admin))
      .field("supplierId", supplier.id)
      .attach("file", pdf, { filename: "branded.pdf", contentType: "application/pdf" });

    const [first, second] = await Promise.all([upload(), upload()]);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect([first.body.brandedCatalog.version, second.body.brandedCatalog.version].sort()).toEqual([1, 2]);
    const saved = await db.brandedCatalog.findUniqueOrThrow({ where: { id: first.body.brandedCatalog.id } });
    expect(saved).toMatchObject({ supplierId: supplier.id, sourceCatalogId: source.id, status: "completed" });
    expect(await db.product.count()).toBe(0);
    expect(await db.auditLog.count({ where: { action: "BRANDED_CATALOG_CREATE" } })).toBe(2);

    const list = await request(app.server).get(`/api/v1/suppliers/${supplier.id}/branded-catalogs`).set("Cookie", reader);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(2);
    const download = await request(app.server).get(`/api/v1/branded-catalogs/${saved.id}/download`).set("Cookie", reader)
      .buffer(true).parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => callback(null, Buffer.concat(chunks)));
      });
    expect(download.status).toBe(200);
    expect(download.body).toEqual(pdf);
    const deleteSource = await request(app.server).delete(`/api/v1/catalogs/${source.id}`).set(unsafeHeaders(admin));
    expect(deleteSource.status).toBe(409);
  });

  it("rejects unauthorized uploads, invalid PDFs and a mismatched supplier", async () => {
    const supplier = await db.supplier.create({ data: { name: "Supplier", nameKey: "supplier" } });
    const other = await db.supplier.create({ data: { name: "Other", nameKey: "other" } });
    const source = await db.catalog.create({ data: {
      supplierId: supplier.id, name: "Original", originalFileName: "original.pdf",
      storageKey: "catalogs/original.pdf", mimeType: "application/pdf", sizeBytes: 10,
    } });
    const endpoint = `/api/v1/catalogs/${source.id}/branded-catalogs`;
    const pdf = Buffer.from("%PDF-1.4\n%%EOF");
    const readerResponse = await request(app.server).post(endpoint).set(unsafeHeaders(reader))
      .field("supplierId", supplier.id).attach("file", pdf, { filename: "file.pdf", contentType: "application/pdf" });
    expect(readerResponse.status).toBe(403);
    const anonymous = await request(app.server).post(endpoint).set(unsafeHeaders())
      .field("supplierId", supplier.id).attach("file", pdf, { filename: "file.pdf", contentType: "application/pdf" });
    expect(anonymous.status).toBe(401);
    const invalid = await request(app.server).post(endpoint).set(unsafeHeaders(admin))
      .field("supplierId", supplier.id).attach("file", Buffer.from("not pdf"), { filename: "file.pdf", contentType: "application/pdf" });
    expect(invalid.status).toBe(415);
    const invalidMime = await request(app.server).post(endpoint).set(unsafeHeaders(admin))
      .field("supplierId", supplier.id).attach("file", pdf, { filename: "file.pdf", contentType: "text/plain" });
    expect(invalidMime.status).toBe(415);
    const missingFile = await request(app.server).post(endpoint).set(unsafeHeaders(admin)).field("supplierId", supplier.id);
    expect(missingFile.status).toBe(400);
    const noOrigin = await request(app.server).post(endpoint).set("Cookie", admin)
      .field("supplierId", supplier.id).attach("file", pdf, { filename: "file.pdf", contentType: "application/pdf" });
    expect(noOrigin.status).toBe(403);
    const mismatch = await request(app.server).post(endpoint).set(unsafeHeaders(admin))
      .field("supplierId", other.id).attach("file", pdf, { filename: "file.pdf", contentType: "application/pdf" });
    expect(mismatch.status).toBe(409);
    await db.catalog.update({ where: { id: source.id }, data: { supplierId: null } });
    const unassigned = await request(app.server).post(endpoint).set(unsafeHeaders(admin))
      .field("supplierId", supplier.id).attach("file", pdf, { filename: "file.pdf", contentType: "application/pdf" });
    expect(unassigned.status).toBe(409);
    expect(await db.brandedCatalog.count()).toBe(0);
    expect(await db.storedFileCleanup.count()).toBe(0);
  });

  it("links an unassigned upload when its source catalog is assigned", async () => {
    const supplier = await db.supplier.create({ data: { name: "Supplier", nameKey: "supplier" } });
    const source = await db.catalog.create({ data: {
      name: "Unassigned", originalFileName: "original.pdf",
      storageKey: "catalogs/unassigned.pdf", mimeType: "application/pdf", sizeBytes: 10,
    } });
    const upload = await request(app.server).post(`/api/v1/catalogs/${source.id}/branded-catalogs`)
      .set(unsafeHeaders(admin))
      .attach("file", Buffer.from("%PDF-1.4\n%%EOF"), { filename: "branded.pdf", contentType: "application/pdf" });
    expect(upload.status).toBe(201);
    const id = upload.body.brandedCatalog.id as string;
    const list = await request(app.server).get(`/api/v1/branded-catalogs?sourceCatalogId=${source.id}`).set("Cookie", reader);
    expect(list.status).toBe(200);
    expect(list.body.items).toMatchObject([{ id, supplierId: null, supplierName: null }]);

    const assigned = await request(app.server).patch(`/api/v1/catalogs/${source.id}`)
      .set(unsafeHeaders(admin)).send({ supplierId: supplier.id });
    expect(assigned.status).toBe(200);
    const saved = await db.brandedCatalog.findUniqueOrThrow({ where: { id } });
    expect(saved.supplierId).toBe(supplier.id);
    expect(await db.auditLog.count({ where: { action: "BRANDED_CATALOG_UPDATE", entityId: id } })).toBe(1);
    const supplierList = await request(app.server).get(`/api/v1/suppliers/${supplier.id}/branded-catalogs`).set("Cookie", reader);
    expect(supplierList.body.items).toMatchObject([{ id, supplierId: supplier.id }]);
  });
});
