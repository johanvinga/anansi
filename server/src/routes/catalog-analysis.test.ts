import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
import { autoApplyCatalogAnalysis, populateAllMissingCatalogs } from "../services/catalog-auto-populate.service.js";
import { findQuotaFailures, retryQuotaFailure } from "../services/catalog-quota-retry.service.js";

const PDF = Buffer.from("%PDF-1.4 split prompt catalog\n%%EOF\n");

describe("split catalog analysis", () => {
  let db: Database;
  let app: FastifyInstance;
  let uploadDir: string;
  let adminCookie: string;
  let readerCookie: string;
  let catalogId: string;

  beforeAll(async () => {
    db = createTestDatabase();
    uploadDir = await mkdtemp(path.join(tmpdir(), "catalog-tag-tests-"));
    app = await createTestApp(db, { uploadDir, catalogExtractionEnabled: true });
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
    const uploaded = await request(app.server)
      .post("/api/v1/catalogs")
      .set(unsafeHeaders(adminCookie))
      .field("name", "Split catalog")
      .attach("file", PDF, { filename: "split.pdf", contentType: "application/pdf" });
    expect(uploaded.status).toBe(201);
    catalogId = uploaded.body.catalog.id as string;
  });

  it("starts Prompt A independently and records its prompt", async () => {
    const started = await request(app.server)
      .post(`/api/v1/catalogs/${catalogId}/extraction`)
      .set(unsafeHeaders(adminCookie))
      .send({ prompt: "supplier" });
    expect(started.status).toBe(202);
    expect(started.body.job).toMatchObject({ prompt: "supplier", status: "queued" });
  });

  it("finds and retries only latest quota-failed prompt jobs", async () => {
    const message = "Gemini quota or rate limit exceeded. Try again later.";
    await db.catalogExtractionJob.updateMany({
      where: { catalogId, prompt: "supplier" },
      data: { status: "failed", processingError: message },
    });
    await db.catalogExtractionJob.updateMany({
      where: { catalogId, prompt: "tags" },
      data: { status: "failed", processingError: "Catalog PDF exceeds the extraction size limit." },
    });
    const failures = await findQuotaFailures(db);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ catalogId, prompt: "supplier", name: "Split catalog" });
    const enqueued: string[] = [];
    const queue = {
      async enqueue(id: string) { enqueued.push(id); },
      async close() {},
    };
    const result = await retryQuotaFailure(
      { db, log: app.log },
      { requestId: "quota-test", ipAddress: null, actor: { userId: null, email: "system:test" } },
      queue,
      failures[0]!,
    );
    expect(result).toBe("queued");
    expect(enqueued).toHaveLength(1);
    const newJob = await db.catalogExtractionJob.findUniqueOrThrow({ where: { id: enqueued[0]! } });
    expect(newJob).toMatchObject({ catalogId, prompt: "supplier", status: "queued" });
    expect(await db.auditLog.count({ where: { requestId: "quota-test", action: "CATALOG_ANALYSIS_START" } })).toBe(1);
    expect(await findQuotaFailures(db)).toEqual([]);
  });

  it("skips a quota failure when a newer analysis exists", async () => {
    await db.catalogExtractionJob.updateMany({
      where: { catalogId, prompt: "supplier" },
      data: { status: "failed", processingError: "Gemini quota or rate limit exceeded. Try again later." },
    });
    const failures = await findQuotaFailures(db);
    expect(failures).toHaveLength(1);
    await db.catalogExtractionJob.create({
      data: { catalogId, prompt: "supplier", status: "processed", createdAt: new Date(Date.now() + 1_000) },
    });
    expect(await findQuotaFailures(db)).toEqual([]);
    const queue = {
      async enqueue() { throw new Error("Unexpected enqueue"); },
      async close() {},
    };
    expect(await retryQuotaFailure(
      { db, log: app.log },
      { requestId: "quota-skip", ipAddress: null, actor: { userId: null, email: "system:test" } },
      queue,
      failures[0]!,
    )).toBe("skipped");
  });

  it("starts Prompt B independently and records its prompt", async () => {
    const started = await request(app.server)
      .post(`/api/v1/catalogs/${catalogId}/extraction`)
      .set(unsafeHeaders(adminCookie))
      .send({ prompt: "tags" });
    expect(started.status).toBe(202);
    expect(started.body.job).toMatchObject({ prompt: "tags", status: "queued" });
  });

  it("rejects invalid prompt values", async () => {
    const started = await request(app.server)
      .post(`/api/v1/catalogs/${catalogId}/extraction`)
      .set(unsafeHeaders(adminCookie))
      .send({ prompt: "combined" });
    expect(started.status).toBe(400);
  });

  it("allows users to view extraction status but only admins to start it", async () => {
    const readerStart = await request(app.server)
      .post(`/api/v1/catalogs/${catalogId}/extraction`)
      .set(unsafeHeaders(readerCookie))
      .send({ prompt: "supplier" });
    expect(readerStart.status).toBe(403);

    const view = await request(app.server)
      .get(`/api/v1/catalogs/${catalogId}/extraction`)
      .set("Cookie", readerCookie);
    expect(view.status).toBe(200);
  });

  it("queues supplier and tag analysis when a catalog is uploaded", async () => {
    const jobs = await db.catalogExtractionJob.findMany({ where: { catalogId }, orderBy: { prompt: "asc" } });
    expect(jobs.map((job) => [job.prompt, job.status])).toEqual([["supplier", "queued"], ["tags", "queued"]]);
  });

  it("assigns supplier and tags automatically without confirmation", async () => {
    const existingTag = await db.tag.create({ data: { nameEn: "Chair", nameFr: "Fauteuil", nameKey: "chair" } });
    await db.catalogExtractionJob.updateMany({
      where: { catalogId, prompt: "supplier" },
      data: {
        status: "processed",
        results: {
          supplier: {
            name: { value: "Auto Supplier", pageNumber: 1, excerpt: "Auto Supplier" },
            city: { value: "Montreal", pageNumber: 1, excerpt: "Montreal" },
            contacts: [{ name: { value: "Jane", pageNumber: 1, excerpt: "Jane" }, role: null }],
            contactMethods: [
              { type: "email", label: "Sales", value: { value: "sales@example.test", pageNumber: 1, excerpt: "sales@example.test" } },
              { type: "wechat", label: "WeChat", value: { value: "auto-id", pageNumber: 1, excerpt: "WeChat auto-id" } },
            ],
          },
        },
      },
    });
    await db.catalogExtractionJob.updateMany({
      where: { catalogId, prompt: "tags" },
      data: {
        status: "processed",
        results: {
          catalogTags: [{ en: "Chair", fr: "Fauteuil" }, { en: "Desk", fr: "Bureau" }],
          products: [],
        },
      },
    });
    const jobs = await db.catalogExtractionJob.findMany({ where: { catalogId } });
    for (const job of jobs) await autoApplyCatalogAnalysis(db, job.id);

    const catalog = await db.catalog.findUniqueOrThrow({
      where: { id: catalogId },
      include: { supplier: true, tags: { include: { tag: true } } },
    });
    expect(catalog.supplier).toMatchObject({ name: "Auto Supplier", city: "Montreal" });
    expect(catalog.tags.map((link) => link.tag.nameEn).sort()).toEqual(["Chair", "Desk"]);
    expect(catalog.tags.some((link) => link.tagId === existingTag.id)).toBe(true);
    const contacts = await db.supplierContact.findMany({ where: { supplierId: catalog.supplierId! } });
    expect(contacts).toHaveLength(3);
    expect(contacts).toEqual(expect.arrayContaining([
      expect.objectContaining({ firstName: "Jane" }),
      expect.objectContaining({ email: "sales@example.test" }),
      expect.objectContaining({ weChatId: "auto-id" }),
    ]));
    const audits = await db.auditLog.count({ where: { entityId: catalogId, action: "CATALOG_UPDATE" } });
    expect(audits).toBe(2);
  });

  it("keeps a supplier that was assigned manually", async () => {
    const manual = await db.supplier.create({ data: { name: "Manual", nameKey: "manual" } });
    await db.catalog.update({ where: { id: catalogId }, data: { supplierId: manual.id } });
    await db.catalogExtractionJob.updateMany({
      where: { catalogId, prompt: "supplier" },
      data: {
        status: "processed",
        results: { supplier: {
          name: { value: "Other", pageNumber: 1, excerpt: "Other" },
          email: { value: "other@example.test", pageNumber: 1, excerpt: "other@example.test" },
          contacts: [],
        } },
      },
    });
    const job = await db.catalogExtractionJob.findFirstOrThrow({ where: { catalogId, prompt: "supplier" } });
    await autoApplyCatalogAnalysis(db, job.id);
    const catalog = await db.catalog.findUniqueOrThrow({ where: { id: catalogId } });
    expect(catalog.supplierId).toBe(manual.id);
    expect(await db.supplier.count()).toBe(1);
    expect(await db.supplierContact.count({ where: { supplierId: manual.id } })).toBe(0);
  });

  it("adds evidenced contact methods to an exactly matching assigned supplier without duplicating contacts", async () => {
    const supplier = await db.supplier.create({
      data: { name: "Auto Supplier", nameKey: "auto supplier", city: "Existing city" },
    });
    await db.supplierContact.create({ data: { supplierId: supplier.id, email: "sales@example.test" } });
    await db.catalog.update({ where: { id: catalogId }, data: { supplierId: supplier.id } });
    const evidence = (value: string) => ({ value, pageNumber: 1, excerpt: value });
    await db.catalogExtractionJob.updateMany({
      where: { catalogId, prompt: "supplier" },
      data: {
        status: "processed",
        results: {
          supplier: {
            name: evidence("Auto Supplier"),
            city: evidence("New city"),
            email: evidence("SALES@example.test"),
            phone: evidence("+1 555 1000"),
            contacts: [],
            contactMethods: [
              { type: "email", label: "Sales", value: evidence("sales@example.test") },
              { type: "email", label: "Invalid", value: evidence("not-an-email") },
              { type: "whatsapp", label: "WhatsApp", value: evidence("+1 555 2000") },
              { type: "wechat", label: "WeChat", value: evidence("wechat-id") },
              { type: "other", label: "Telegram", value: evidence("@example") },
            ],
            additionalDetails: [{ label: "Registration", value: evidence("12345") }],
          },
        },
      },
    });
    const job = await db.catalogExtractionJob.findFirstOrThrow({ where: { catalogId, prompt: "supplier" } });
    const log = { error: vi.fn() };
    await autoApplyCatalogAnalysis(db, job.id, log);
    await autoApplyCatalogAnalysis(db, job.id, log);

    expect(await db.supplier.findUniqueOrThrow({ where: { id: supplier.id } })).toMatchObject({ city: "Existing city" });
    const contacts = await db.supplierContact.findMany({ where: { supplierId: supplier.id } });
    expect(contacts).toHaveLength(4);
    expect(contacts).toEqual(expect.arrayContaining([
      expect.objectContaining({ email: "sales@example.test" }),
      expect.objectContaining({ phoneNumber: "+1 555 1000" }),
      expect.objectContaining({ phoneNumber: "WhatsApp: +1 555 2000" }),
      expect.objectContaining({ weChatId: "wechat-id" }),
    ]));
    expect(log.error).toHaveBeenCalledWith(
      { extractionJobId: job.id, methodType: "email" },
      "Could not save invalid extracted contact method",
    );
    expect(await db.auditLog.count({ where: { action: "SUPPLIER_CONTACT_CREATE", actorEmail: "system:catalog-analysis" } })).toBe(3);

    const review = await request(app.server)
      .get(`/api/v1/catalogs/${catalogId}/extraction/${job.id}/supplier-review`)
      .set("Cookie", adminCookie);
    expect(review.status).toBe(200);
    expect(review.body.supplier.contactMethods).toHaveLength(5);
    expect(review.body.supplier.additionalDetails[0].value.value).toBe("12345");
  });

  it("populates only catalogs that miss a supplier or tags, for admins only", async () => {
    const supplier = await db.supplier.create({ data: { name: "Complete", nameKey: "complete" } });
    const tag = await db.tag.create({ data: { nameEn: "Lamp", nameFr: "Lampe", nameKey: "lamp" } });
    await db.catalog.update({
      where: { id: catalogId },
      data: { supplierId: supplier.id, tags: { create: [{ tagId: tag.id }] } },
    });
    await db.catalogExtractionJob.deleteMany({ where: { catalogId } });

    const forbidden = await request(app.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(readerCookie))
      .send({ catalogIds: [catalogId] });
    expect(forbidden.status).toBe(403);

    const complete = await request(app.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(adminCookie))
      .send({ catalogIds: [catalogId] });
    expect(complete.status).toBe(200);
    expect(complete.body.results).toEqual([{ catalogId, outcome: "complete" }]);
    expect(await db.catalogExtractionJob.count({ where: { catalogId } })).toBe(0);

    await db.catalogTag.deleteMany({ where: { catalogId } });
    const queued = await request(app.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(adminCookie))
      .send({ catalogIds: [catalogId] });
    expect(queued.body.results).toEqual([{ catalogId, outcome: "queued" }]);
    const jobs = await db.catalogExtractionJob.findMany({ where: { catalogId } });
    expect(jobs.map((job) => job.prompt)).toEqual(["tags"]);

    const invalid = await request(app.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(adminCookie))
      .send({ catalogIds: [] });
    expect(invalid.status).toBe(400);
  });

  it("populates every catalog missing a supplier or tags in bulk, with dry-run and limit", async () => {
    const supplier = await db.supplier.create({ data: { name: "Complete", nameKey: "complete" } });
    const tag = await db.tag.create({ data: { nameEn: "Lamp", nameFr: "Lampe", nameKey: "lamp" } });
    const makeCatalog = (name: string, data: { supplierId?: string; tagIds?: string[] }) =>
      db.catalog.create({
        data: {
          name,
          originalFileName: `${name}.pdf`,
          storageKey: `bulk-${name}`,
          mimeType: "application/pdf",
          sizeBytes: 10,
          ...(data.supplierId ? { supplierId: data.supplierId } : {}),
          tags: { create: (data.tagIds ?? []).map((tagId) => ({ tagId })) },
        },
      });
    const onlyTags = await makeCatalog("only-tags", { tagIds: [tag.id] });
    const onlySupplier = await makeCatalog("only-supplier", { supplierId: supplier.id });
    const complete = await makeCatalog("complete", { supplierId: supplier.id, tagIds: [tag.id] });
    await db.catalogExtractionJob.deleteMany();
    await db.catalog.update({ where: { id: catalogId }, data: { supplierId: supplier.id, tags: { create: [{ tagId: tag.id }] } } });

    const enqueued: string[] = [];
    const queue = { async enqueue(id: string) { enqueued.push(id); }, async close() {} };
    const deps = { db, log: { error() {} } };
    const context = { requestId: "bulk-test", ipAddress: null, actor: { userId: null, email: "system:populate-catalogs" } };

    const dryRun = await populateAllMissingCatalogs(deps, context, queue, { dryRun: true });
    expect(dryRun.map((result) => [result.catalogId, result.missing, result.outcome])).toEqual([
      [onlyTags.id, ["supplier"], "would-queue"],
      [onlySupplier.id, ["tags"], "would-queue"],
    ]);
    expect(await db.catalogExtractionJob.count()).toBe(0);
    expect(enqueued).toHaveLength(0);

    await db.catalogExtractionJob.create({ data: { catalogId: onlySupplier.id, prompt: "tags", status: "processing" } });
    const limited = await populateAllMissingCatalogs(deps, context, queue, { limit: 1 });
    expect(limited.map((result) => [result.catalogId, result.outcome])).toEqual([[onlyTags.id, "queued"]]);
    expect(enqueued).toHaveLength(1);

    const rest = await populateAllMissingCatalogs(deps, context, queue);
    expect(rest.map((result) => [result.catalogId, result.outcome])).toEqual([
      [onlyTags.id, "queued"],
      [onlySupplier.id, "running"],
    ]);
    const jobs = await db.catalogExtractionJob.findMany({ where: { catalogId: onlyTags.id } });
    expect(jobs.map((job) => job.prompt)).toEqual(["supplier"]);
    expect(await db.catalogExtractionJob.count({ where: { catalogId: complete.id } })).toBe(0);
    expect(await db.auditLog.count({
      where: { actorEmail: "system:populate-catalogs", action: "CATALOG_ANALYSIS_START", entityId: onlyTags.id },
    })).toBe(2);
  });

  it("creates and applies exact supplier and tag review suggestions", async () => {
    const supplierJob = await db.catalogExtractionJob.create({
      data: {
        catalogId,
        prompt: "supplier",
        status: "processed",
        stage: "completed",
        progress: 100,
        totalPages: 1,
        results: {
          supplier: {
            name: { value: "Review Supplier", pageNumber: 1, excerpt: "Review Supplier" },
            street: null,
            city: null,
            stateRegion: null,
            postalCode: null,
            country: null,
            email: null,
            phone: null,
            contacts: [],
          },
        },
      },
    });
    const tag = await db.tag.create({
      data: { nameEn: "Chair", nameFr: "Fauteuil", nameKey: "chair" },
    });
    const tagJob = await db.catalogExtractionJob.create({
      data: {
        catalogId,
        prompt: "tags",
        status: "processed",
        stage: "completed",
        progress: 100,
        totalPages: 1,
        results: {
          catalogTags: [{ en: "Chair", fr: "Fauteuil", confidence: 0.99, evidence: [{ pageNumber: 1, excerpt: "Chair" }] }],
          products: [{ name: "Office Chair", evidence: [{ pageNumber: 1, excerpt: "Office Chair" }], tags: [{ en: "Chair", fr: "Fauteuil", confidence: 0.99, evidence: [{ pageNumber: 1, excerpt: "Chair" }] }] }],
        },
      },
    });

    const supplierReview = await request(app.server)
      .get(`/api/v1/catalogs/${catalogId}/extraction/${supplierJob.id}/supplier-review`)
      .set("Cookie", adminCookie);
    expect(supplierReview.status).toBe(200);
    expect(supplierReview.body.supplier.name.value).toBe("Review Supplier");

    const extraction = await request(app.server)
      .get(`/api/v1/catalogs/${catalogId}/extraction`)
      .set("Cookie", adminCookie);
    expect(extraction.status).toBe(200);
    expect(extraction.body.job.jobId).toBe(tagJob.id);
    expect(extraction.body.supplierJobId).toBe(supplierJob.id);

    const appliedSupplier = await request(app.server)
      .post(`/api/v1/catalogs/${catalogId}/extraction/supplier-review`)
      .set(unsafeHeaders(adminCookie))
      .send({
        jobId: supplierJob.id,
        action: "create",
        name: "Review Supplier",
        address: { street: null, city: null, stateRegion: null, postalCode: null, country: null },
        contacts: [],
      });
    expect(appliedSupplier.status).toBe(200);

    const tagReview = await request(app.server)
      .get(`/api/v1/catalogs/${catalogId}/extraction/${tagJob.id}/tag-review`)
      .set("Cookie", adminCookie);
    expect(tagReview.status).toBe(200);
    expect(tagReview.body.catalogTags[0].existing.id).toBe(tag.id);

    const appliedTags = await request(app.server)
      .post(`/api/v1/catalogs/${catalogId}/extraction/tag-review`)
      .set(unsafeHeaders(adminCookie))
      .send({
        jobId: tagJob.id,
        catalogTagIds: [tag.id],
        newCatalogTags: [],
        productTagIds: [],
      });
    expect(appliedTags.status).toBe(200);
  });
});
