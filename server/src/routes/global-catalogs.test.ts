import { mkdtemp, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../db.js";
import {
  ADMIN,
  READER,
  TEST_ORIGIN,
  createTestApp,
  createTestDatabase,
  loginCookie,
  resetDatabase,
  seedUser,
  unsafeHeaders,
} from "../test/helpers.js";

const PDF = Buffer.from("%PDF-1.4 global catalog\n%%EOF\n");
const translated = (value: string) => ({ en: value, fr: value });

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface CatalogItem {
  id: string;
  pinned?: boolean;
  name: string;
  tags: { id: string; name: { en: string; fr: string } }[];
  version: string | null;
  originalFileName: string;
  supplierName: string;
  supplierTagNames: string[];
  createdAt: string;
}

describe("global catalogs list", () => {
  let db: Database;
  let app: FastifyInstance;
  let uploadDir: string;
  let adminCookie: string;
  let readerCookie: string;

  beforeAll(async () => {
    db = createTestDatabase();
    uploadDir = await mkdtemp(path.join(tmpdir(), "global-catalogs-"));
    app = await createTestApp(db, { uploadDir, maxUploadMb: 1 });
  });

  afterAll(async () => {
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await resetDatabase(db);
    await seedUser(db, ADMIN, "admin");
    await seedUser(db, READER, "standard");
    adminCookie = await loginCookie(app, ADMIN);
    readerCookie = await loginCookie(app, READER);
  });

  async function makeTag(name: string): Promise<{ id: string }> {
    const tag = await db.tag.create({
      data: { nameEn: name, nameFr: name, nameKey: name.toLocaleLowerCase("en").trim() },
    });
    return { id: tag.id };
  }

  async function makeSupplier(name: string, tagIds: string[] = []): Promise<{ id: string }> {
    const res = await request(app.server)
      .post("/api/v1/suppliers")
      .set(unsafeHeaders(adminCookie))
      .send({ name, tags: tagIds });
    const { supplier } = res.body as { supplier: { id: string } };
    if (res.status !== 201) throw new Error(`supplier create failed: ${res.status} ${JSON.stringify(res.body)}`);
    return { id: supplier.id };
  }

  async function uploadCatalog(
    supplierId: string,
    name: string,
    options: { version?: string; filename?: string } = {},
  ): Promise<CatalogItem> {
    const req = request(app.server)
      .post(`/api/v1/suppliers/${supplierId}/catalogs`)
      .set(unsafeHeaders(adminCookie))
      .field("name", name);
    if (options.version !== undefined) req.field("version", options.version);
    const res = await req.attach("file", Buffer.concat([PDF, Buffer.from(name)]), { filename: options.filename ?? "catalog.pdf" });
    const { catalog } = res.body as { catalog: CatalogItem };
    if (res.status !== 201) throw new Error(`catalog upload failed: ${res.status} ${JSON.stringify(res.body)}`);
    return catalog;
  }

  async function listCatalogs(query = ""): Promise<{ total: number; items: CatalogItem[] }> {
    const res = await request(app.server)
      .get(`/api/v1/catalogs${query}`)
      .set("Cookie", readerCookie);
    if (res.status !== 200) throw new Error(`list failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body as { total: number; items: CatalogItem[] };
  }

  it("lists catalogs across all suppliers with supplier and tag names", async () => {
    const tools = await makeTag("Tools");
    const paint = await makeTag("Paint");
    const acme = await makeSupplier("Acme", [tools.id]);
    const bolt = await makeSupplier("Bolt", [paint.id, tools.id]);
    await uploadCatalog(acme.id, "Acme catalog", { filename: "acme.pdf" });
    await uploadCatalog(bolt.id, "Bolt catalog", { filename: "bolt.pdf" });

    const { total, items } = await listCatalogs("?page=1&pageSize=25");
    expect(total).toBe(2);
    expect(items).toHaveLength(2);
    const acmeItem = items.find((i) => i.supplierName === "Acme");
    const boltItem = items.find((i) => i.supplierName === "Bolt");
    expect(acmeItem?.supplierTagNames).toEqual(["Tools"]);
    expect(boltItem?.supplierTagNames).toEqual(["Paint", "Tools"]);
    expect(acmeItem?.originalFileName).toBe("acme.pdf");
    // Version omitted on upload -> null (optional since FR-CLG-01 relaxation).
    expect(acmeItem?.version).toBeNull();
  });

  it("sorts newest first (last added)", async () => {
    const acme = await makeSupplier("Acme");
    await uploadCatalog(acme.id, "First catalog");
    await sleep(20);
    const lastAdded = await uploadCatalog(acme.id, "Second catalog");

    const { items } = await listCatalogs();
    expect(items[0]?.name).toBe("Second catalog");
    expect(items.map((i) => i.name)).toEqual(["Second catalog", "First catalog"]);
    expect(new Date(items[0]?.createdAt ?? 0).getTime()).toBe(new Date(lastAdded.createdAt).getTime());
  });

  it("sorts the full filtered result before pagination, keeping pinned catalogs first", async () => {
    const reader = await db.user.findUniqueOrThrow({ where: { email: READER.email } });
    const alpha = await makeSupplier("Alpha");
    const beta = await makeSupplier("Beta");
    const rows = await Promise.all([
      { name: "Zulu", supplierId: alpha.id, createdAt: new Date("2026-01-01T00:00:00Z") },
      { name: "Alpha", supplierId: beta.id, createdAt: new Date("2026-01-02T00:00:00Z") },
      { name: "Middle", supplierId: alpha.id, createdAt: new Date("2026-01-03T00:00:00Z") },
      { name: "Unassigned", supplierId: null, createdAt: new Date("2026-01-04T00:00:00Z") },
    ].map((item) => db.catalog.create({
      data: { ...item, originalFileName: "catalog.pdf", storageKey: `${randomUUID()}.pdf`, mimeType: "application/pdf", sizeBytes: 10 },
    })));
    await db.pinnedItem.create({
      data: { userId: reader.id, itemType: "catalog", itemId: rows[0]!.id },
    });

    const cases = [
      ["name", "asc", ["Zulu", "Alpha", "Middle", "Unassigned"]],
      ["name", "desc", ["Zulu", "Unassigned", "Middle", "Alpha"]],
      ["supplier", "asc", ["Zulu", "Middle", "Alpha", "Unassigned"]],
      ["supplier", "desc", ["Zulu", "Unassigned", "Alpha", "Middle"]],
      ["createdAt", "asc", ["Zulu", "Alpha", "Middle", "Unassigned"]],
      ["createdAt", "desc", ["Zulu", "Unassigned", "Middle", "Alpha"]],
    ] as const;
    for (const [sortBy, sortOrder, expected] of cases) {
      const query = `?sortBy=${sortBy}&sortOrder=${sortOrder}&pageSize=2`;
      const first = await listCatalogs(`${query}&page=1`);
      const second = await listCatalogs(`${query}&page=2`);
      expect(first.total).toBe(4);
      expect([...first.items, ...second.items].map((item) => item.name)).toEqual(expected);
    }

    const filtered = await listCatalogs("?q=middle&sortBy=name&sortOrder=asc");
    expect(filtered.items.map((item) => item.name)).toEqual(["Middle"]);
  });

  it("resolves anchors in every sort order, including ties and unassigned suppliers", async () => {
    const reader = await db.user.findUniqueOrThrow({ where: { email: READER.email } });
    const alpha = await makeSupplier("Alpha");
    const beta = await makeSupplier("Beta");
    const catalogs = await Promise.all([
      { name: "Same", supplierId: alpha.id },
      { name: "Same", supplierId: alpha.id },
      { name: "Other", supplierId: beta.id },
      { name: "Unassigned A", supplierId: null },
      { name: "Unassigned B", supplierId: null },
    ].map((item) => db.catalog.create({
      data: {
        ...item,
        originalFileName: "catalog.pdf",
        storageKey: `${randomUUID()}.pdf`,
        mimeType: "application/pdf",
        sizeBytes: 10,
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    })));
    await db.pinnedItem.create({
      data: { userId: reader.id, itemType: "catalog", itemId: catalogs[2]!.id },
    });

    for (const sortBy of ["name", "supplier", "createdAt"]) {
      for (const sortOrder of ["asc", "desc"]) {
        const query = `sortBy=${sortBy}&sortOrder=${sortOrder}`;
        const all = await listCatalogs(`?pageSize=100&${query}`);
        for (const [index, catalog] of all.items.entries()) {
          const response = await request(app.server)
            .get(`/api/v1/catalogs?page=1&pageSize=2&anchorId=${catalog.id}&${query}`)
            .set("Cookie", readerCookie);
          expect(response.status).toBe(200);
          expect(response.body.page).toBe(Math.floor(index / 2) + 1);
          expect((response.body.items as CatalogItem[]).map((item) => item.id)).toContain(catalog.id);
        }
      }
    }
  });

  it("rejects invalid catalog sort parameters", async () => {
    for (const query of ["sortBy=unknown", "sortOrder=unknown"]) {
      const response = await request(app.server).get(`/api/v1/catalogs?${query}`).set("Cookie", readerCookie);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("searches by catalog name, version, and supplier name via q", async () => {
    const acme = await makeSupplier("Acme");
    const bolt = await makeSupplier("Bolt");
    await uploadCatalog(acme.id, "zeta paper", { version: "v1" });
    await uploadCatalog(bolt.id, "gamma paper", { version: "v2" });
    await uploadCatalog(acme.id, "another", { version: "v3" });

    const bySupplierName = await listCatalogs("?q=bolt");
    expect(bySupplierName.items.map((i) => i.name)).toEqual(["gamma paper"]);

    const byName = await listCatalogs("?q=gamma");
    expect(byName.items.map((i) => i.name)).toEqual(["gamma paper"]);

    const byVersion = await listCatalogs("?q=v3");
    expect(byVersion.items.map((i) => i.name)).toEqual(["another"]);
  });

  it("flags catalogs pinned by the current user", async () => {
    const acme = await makeSupplier("Acme");
    const pinnedCatalog = await uploadCatalog(acme.id, "pinned one");
    await uploadCatalog(acme.id, "not pinned");
    const pin = await request(app.server)
      .post("/api/v1/pins")
      .set(unsafeHeaders(readerCookie))
      .send({ itemType: "catalog", itemId: pinnedCatalog.id });
    expect(pin.status).toBe(200);

    const { items } = await listCatalogs();
    expect(items.map((i) => [i.name, i.pinned])).toEqual(expect.arrayContaining([["pinned one", true], ["not pinned", false]]));
  });

  it("finds the page containing an anchor using the filtered pinned-first order", async () => {
    const reader = await db.user.findUniqueOrThrow({ where: { email: READER.email } });
    const createdAt = new Date("2026-01-01T00:00:00Z");
    const catalogs = await Promise.all(
      Array.from({ length: 5 }, (_, index) => db.catalog.create({
        data: {
          name: `Anchor catalog ${index}`,
          originalFileName: "catalog.pdf",
          storageKey: `${randomUUID()}.pdf`,
          mimeType: "application/pdf",
          sizeBytes: 10,
          analysisStatus: index === 4 ? "failed" : "not_processed",
          createdAt,
        },
      })),
    );
    await db.pinnedItem.createMany({
      data: [
        { userId: reader.id, itemType: "catalog", itemId: catalogs[0]!.id, pinnedAt: new Date("2026-01-02T00:00:00Z") },
        { userId: reader.id, itemType: "catalog", itemId: catalogs[4]!.id, pinnedAt: new Date("2026-01-03T00:00:00Z") },
      ],
    });

    for (const filter of ["", "&status=not_processed"]) {
      const all = await listCatalogs(`?pageSize=100${filter}`);
      for (const [index, catalog] of all.items.entries()) {
        const response = await request(app.server)
          .get(`/api/v1/catalogs?page=1&pageSize=2&anchorId=${catalog.id}${filter}`)
          .set("Cookie", readerCookie);
        expect(response.status).toBe(200);
        expect(response.body.page).toBe(Math.floor(index / 2) + 1);
        expect((response.body.items as CatalogItem[]).map((item) => item.id)).toContain(catalog.id);
      }
    }

    const unmatched = await request(app.server)
      .get(`/api/v1/catalogs?page=2&pageSize=2&status=not_processed&anchorId=${catalogs[4]!.id}`)
      .set("Cookie", readerCookie);
    expect(unmatched.status).toBe(200);
    expect(unmatched.body.page).toBe(2);
    expect((unmatched.body.items as CatalogItem[]).map((item) => item.id)).not.toContain(catalogs[4]!.id);
  });

  it("validates the catalog anchor and requires authentication", async () => {
    const invalid = await request(app.server)
      .get("/api/v1/catalogs?anchorId=invalid")
      .set("Cookie", readerCookie);
    expect(invalid.status).toBe(400);
    const anonymous = await request(app.server).get(`/api/v1/catalogs?anchorId=${randomUUID()}`);
    expect(anonymous.status).toBe(401);
  });

  it("searches by the catalog's own tag names via q", async () => {
    const hinge = await makeTag("Furniture Hinge");
    const acme = await makeSupplier("Acme");
    const tagged = await uploadCatalog(acme.id, "plain one");
    await uploadCatalog(acme.id, "plain two");
    await db.catalogTag.create({ data: { catalogId: tagged.id, tagId: hinge.id } });

    const byTag = await listCatalogs("?q=hinge");
    expect(byTag.items.map((i) => i.name)).toEqual(["plain one"]);
  });

  it("filters by one or more tags, combining with q", async () => {
    const tools = await makeTag("Tools");
    const paint = await makeTag("Paint");
    const acme = await makeSupplier("Acme", [tools.id]);
    const bolt = await makeSupplier("Bolt", [paint.id]);
    await uploadCatalog(acme.id, "Acme prices");
    await uploadCatalog(bolt.id, "Bolt prices");

    const byTools = await listCatalogs(`?tag=${tools.id}`);
    expect(byTools.items.map((i) => i.supplierName)).toEqual(["Acme"]);

    const byBoth = await listCatalogs(`?tag=${tools.id}&tag=${paint.id}`);
    expect(new Set(byBoth.items.map((i) => i.supplierName))).toEqual(new Set(["Acme", "Bolt"]));

    const combined = await listCatalogs(`?tag=${tools.id}&tag=${paint.id}&q=bolt`);
    expect(combined.items.map((i) => i.supplierName)).toEqual(["Bolt"]);
  });

  it("filters each analysis status and combines it with search, tags, and pagination", async () => {
    const tag = await makeTag("Status filter");
    const supplier = await makeSupplier("Status supplier", [tag.id]);
    const statuses = ["not_processed", "queued", "processing", "metadata_only", "processed", "failed"] as const;
    for (const status of statuses) {
      await db.catalog.create({
        data: {
          name: `Catalog ${status}`,
          originalFileName: "catalog.pdf",
          storageKey: `${randomUUID()}.pdf`,
          mimeType: "application/pdf",
          sizeBytes: 10,
          supplierId: supplier.id,
          analysisStatus: status,
        },
      });
    }
    for (const status of statuses) {
      const result = await listCatalogs(`?status=${status}`);
      expect(result.total).toBe(1);
      expect(result.items.map((item) => item.name)).toEqual([`Catalog ${status}`]);
    }

    await db.catalog.create({
      data: {
        name: "Catalog queued extra",
        originalFileName: "catalog.pdf",
        storageKey: `${randomUUID()}.pdf`,
        mimeType: "application/pdf",
        sizeBytes: 10,
        supplierId: supplier.id,
        analysisStatus: "queued",
      },
    });
    const query = `?status=queued&tag=${tag.id}&q=catalog&pageSize=1`;
    const first = await listCatalogs(`${query}&page=1`);
    const second = await listCatalogs(`${query}&page=2`);
    expect(first.total).toBe(2);
    expect(second.total).toBe(2);
    expect(new Set([...first.items, ...second.items].map((item) => item.name))).toEqual(
      new Set(["Catalog queued", "Catalog queued extra"]),
    );
    expect((await listCatalogs(`?status=failed&tag=${tag.id}&q=queued`)).total).toBe(0);
  });

  it("rejects invalid analysis statuses", async () => {
    const res = await request(app.server).get("/api/v1/catalogs?status=unknown").set("Cookie", readerCookie);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("paginates with totals", async () => {
    const acme = await makeSupplier("Acme");
    await uploadCatalog(acme.id, "Page catalog 1");
    await sleep(20);
    await uploadCatalog(acme.id, "Page catalog 2");
    await sleep(20);
    await uploadCatalog(acme.id, "Page catalog 3");

    const first = await listCatalogs("?page=1&pageSize=2");
    expect(first.total).toBe(3);
    expect(first.items.map((i) => i.name)).toEqual(["Page catalog 3", "Page catalog 2"]);

    const second = await listCatalogs("?page=2&pageSize=2");
    expect(second.items.map((i) => i.name)).toEqual(["Page catalog 1"]);
  });

  it("returns 401 when unauthenticated", async () => {
    const res = await request(app.server)
      .get("/api/v1/catalogs")
      .set("Origin", TEST_ORIGIN);
    expect(res.status).toBe(401);
  });

  it("audits the listing", async () => {
    await listCatalogs();
    expect(await db.auditLog.count({ where: { action: "CATALOG_LIST" } })).toBe(1);
  });
});