import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { FastifyBaseLogger } from "fastify";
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
import { createLocalAssetStorage } from "../lib/asset-storage.js";
import {
  pollBatchChunk,
  processBatchChunk,
  type CatalogBatchDeps,
} from "../services/catalog-batch.service.js";
import type { CatalogExtractionQueue } from "../services/catalog-extraction.queue.js";
import type { GeminiBatchClient } from "../services/gemini-batch-client.js";

const PDF = Buffer.from("%PDF-1.4 batch populate catalog\n%%EOF\n");

const silentLog = {
  info() {}, warn() {}, error() {}, fatal() {}, debug() {}, trace() {}, silent() {},
  level: "silent",
  child() { return silentLog; },
} as unknown as FastifyBaseLogger;

interface QueueCalls {
  chunks: string[];
  polls: string[];
}

function fakeQueue(calls: QueueCalls): CatalogExtractionQueue {
  return {
    async enqueue() {},
    async enqueueBatchChunk(chunkId) { calls.chunks.push(chunkId); },
    async enqueueBatchPoll(chunkId) { calls.polls.push(chunkId); },
    async close() {},
  };
}

function fakeBatchClient(overrides: Partial<GeminiBatchClient> = {}): GeminiBatchClient & { deleted: string[] } {
  const deleted: string[] = [];
  return {
    deleted,
    async uploadPdf() { return { name: "files/pdf", uri: "https://files/pdf" }; },
    async uploadJsonl() { return "files/input"; },
    async createBatch() { return "batches/test"; },
    async getBatch() { return { state: "JOB_STATE_PENDING", resultsFileName: null, errorMessage: null }; },
    async downloadResults() { return ""; },
    async deleteFile(name: string) { deleted.push(name); },
    ...overrides,
  };
}

describe("gemini batch populate", () => {
  let db: Database;
  let app: FastifyInstance;
  let plainApp: FastifyInstance;
  let uploadDir: string;
  let adminCookie: string;
  let readerCookie: string;
  let catalogId: string;

  beforeAll(async () => {
    db = createTestDatabase();
    uploadDir = await mkdtemp(path.join(tmpdir(), "catalog-batch-tests-"));
    app = await createTestApp(db, { uploadDir, catalogExtractionEnabled: true, geminiBatchEnabled: true });
    plainApp = await createTestApp(db, { uploadDir, catalogExtractionEnabled: true });
  });

  afterAll(async () => {
    await app.close();
    await plainApp.close();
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
      .field("name", "Batch catalog")
      .attach("file", PDF, { filename: "batch.pdf", contentType: "application/pdf" });
    expect(uploaded.status).toBe(201);
    catalogId = uploaded.body.catalog.id as string;
    await db.catalogExtractionJob.deleteMany();
    await db.catalog.update({ where: { id: catalogId }, data: { analysisStatus: "not_processed" } });
  });

  it("rejects batch mode when GEMINI_BATCH_ENABLED is off", async () => {
    const plainAdmin = await loginCookie(plainApp, ADMIN);
    const response = await request(plainApp.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(plainAdmin))
      .send({ catalogIds: [catalogId], mode: "batch" });
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("FEATURE_DISABLED");

    const runs = await request(plainApp.server)
      .get("/api/v1/catalogs/batch-runs")
      .set(unsafeHeaders(plainAdmin));
    expect(runs.status).toBe(503);
  });

  it("validates the mode and requires an admin", async () => {
    const invalid = await request(app.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(adminCookie))
      .send({ catalogIds: [catalogId], mode: "later" });
    expect(invalid.status).toBe(400);

    const forbidden = await request(app.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(readerCookie))
      .send({ catalogIds: [catalogId], mode: "batch" });
    expect(forbidden.status).toBe(403);
  });

  it("allows up to 2000 catalogs in batch mode while keeping immediate mode capped at 500", async () => {
    const ids = (count: number) => Array.from({ length: count }, (_, index) =>
      `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`);

    const batchAtLimit = await request(app.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(adminCookie))
      .send({ catalogIds: [catalogId, ...ids(1999)], mode: "batch" });
    expect(batchAtLimit.status).toBe(200);
    expect(batchAtLimit.body.runId).toBeTruthy();
    expect(batchAtLimit.body.results).toHaveLength(2000);

    const batchOverLimit = await request(app.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(adminCookie))
      .send({ catalogIds: ids(2001), mode: "batch" });
    expect(batchOverLimit.status).toBe(400);

    const immediateOverLimit = await request(app.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(adminCookie))
      .send({ catalogIds: ids(501), mode: "immediate" });
    expect(immediateOverLimit.status).toBe(400);
  });

  it("creates a batch run with chunked jobs and audits the submission", async () => {
    const startAuditsBefore = await db.auditLog.count({ where: { action: "CATALOG_ANALYSIS_START", entityId: catalogId } });
    const response = await request(app.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(adminCookie))
      .send({ catalogIds: [catalogId], mode: "batch" });
    expect(response.status).toBe(200);
    expect(response.body.results).toEqual([{ catalogId, outcome: "queued" }]);
    const runId = response.body.runId as string;
    expect(runId).toBeTruthy();

    const run = await db.catalogBatchRun.findUniqueOrThrow({ where: { id: runId }, include: { chunks: true } });
    expect(run.status).toBe("pending");
    expect(run.totalCatalogs).toBe(1);
    expect(run.totalJobs).toBe(2);
    expect(run.chunks.map((chunk) => chunk.prompt).sort()).toEqual(["supplier", "tags"]);

    const jobs = await db.catalogExtractionJob.findMany({ where: { catalogId } });
    expect(jobs).toHaveLength(2);
    expect(jobs.every((job) => job.status === "queued" && job.stage === "batch_pending" && job.batchChunkId)).toBe(true);

    const catalog = await db.catalog.findUniqueOrThrow({ where: { id: catalogId } });
    expect(catalog.analysisStatus).toBe("batch_queued");

    expect(await db.auditLog.count({ where: { action: "CATALOG_BATCH_SUBMIT", entityId: runId } })).toBe(1);
    expect(await db.auditLog.count({ where: { action: "CATALOG_ANALYSIS_START", entityId: catalogId } })).toBe(startAuditsBefore + 1);
  });

  it("skips catalogs already pending in a batch and blocks interactive restarts", async () => {
    const first = await request(app.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(adminCookie))
      .send({ catalogIds: [catalogId], mode: "batch" });
    expect(first.status).toBe(200);

    const second = await request(app.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(adminCookie))
      .send({ catalogIds: [catalogId], mode: "batch" });
    expect(second.status).toBe(200);
    expect(second.body.runId).toBeNull();
    expect(second.body.results).toEqual([{ catalogId, outcome: "running" }]);

    const immediate = await request(app.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(adminCookie))
      .send({ catalogIds: [catalogId] });
    expect(immediate.body.results).toEqual([{ catalogId, outcome: "running" }]);

    const interactive = await request(app.server)
      .post(`/api/v1/catalogs/${catalogId}/extraction`)
      .set(unsafeHeaders(adminCookie))
      .send({ prompt: "supplier" });
    expect(interactive.status).toBe(409);
  });

  it("lists batch runs for admins only and audits the view", async () => {
    await request(app.server)
      .post("/api/v1/catalogs/populate")
      .set(unsafeHeaders(adminCookie))
      .send({ catalogIds: [catalogId], mode: "batch" });

    const forbidden = await request(app.server)
      .get("/api/v1/catalogs/batch-runs")
      .set(unsafeHeaders(readerCookie));
    expect(forbidden.status).toBe(403);

    const response = await request(app.server)
      .get("/api/v1/catalogs/batch-runs?page=1&pageSize=10")
      .set(unsafeHeaders(adminCookie));
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(1);
    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0]).toMatchObject({
      status: "pending",
      totalCatalogs: 1,
      totalJobs: 2,
      createdByEmail: ADMIN.email,
    });
    expect(await db.auditLog.count({ where: { action: "CATALOG_BATCH_VIEW" } })).toBe(1);
  });

  function workerDeps(client: GeminiBatchClient, calls: QueueCalls): CatalogBatchDeps {
    return {
      db,
      storage: createLocalAssetStorage(uploadDir),
      log: silentLog,
      maxPages: 300,
      maxBytes: 50 * 1024 * 1024,
      ocrLanguages: "eng+fra+chi_sim+chi_tra",
      model: "gemini-3.1-flash-lite",
      batchClient: client,
      queue: fakeQueue(calls),
    };
  }

  async function submittedTagsChunk() {
    const admin = await db.user.findUniqueOrThrow({ where: { email: ADMIN.email } });
    const run = await db.catalogBatchRun.create({
      data: { createdById: admin.id, createdByEmail: admin.email, status: "processing", totalCatalogs: 1, totalJobs: 1 },
    });
    const chunk = await db.catalogBatchChunk.create({
      data: { runId: run.id, prompt: "tags", sequence: 0, status: "submitted", providerJobName: "batches/test", inputFileName: "files/input" },
    });
    const job = await db.catalogExtractionJob.create({
      data: { catalogId, prompt: "tags", status: "queued", stage: "batch_pending", batchChunkId: chunk.id, totalPages: 1, batchProviderFile: "files/pdf" },
    });
    await db.catalog.update({ where: { id: catalogId }, data: { analysisStatus: "batch_queued" } });
    return { run, chunk, job };
  }

  it("ingests successful batch results through the normal pipeline", async () => {
    const { run, chunk, job } = await submittedTagsChunk();
    const resultLine = JSON.stringify({
      key: job.id,
      response: {
        candidates: [{
          content: { parts: [{ text: JSON.stringify({ tags: ["Lamp"] }) }] },
          finishReason: "STOP",
        }],
      },
    });
    const calls: QueueCalls = { chunks: [], polls: [] };
    const client = fakeBatchClient({
      async getBatch() { return { state: "JOB_STATE_SUCCEEDED", resultsFileName: "files/results", errorMessage: null }; },
      async downloadResults() { return `${resultLine}\n`; },
    });
    await pollBatchChunk(workerDeps(client, calls), chunk.id);

    const updatedJob = await db.catalogExtractionJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(updatedJob.status).toBe("processed");
    const catalog = await db.catalog.findUniqueOrThrow({ where: { id: catalogId }, include: { tags: { include: { tag: true } } } });
    expect(catalog.analysisStatus).toBe("processed");
    // Auto-apply attaches the suggested tag, matching the interactive pipeline.
    expect(catalog.tags.map((link) => link.tag.nameEn)).toEqual(["Lamp"]);

    const updatedRun = await db.catalogBatchRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(updatedRun.status).toBe("completed");
    expect(updatedRun.completedJobs).toBe(1);
    expect(updatedRun.failedJobs).toBe(0);
    const updatedChunk = await db.catalogBatchChunk.findUniqueOrThrow({ where: { id: chunk.id } });
    expect(updatedChunk.status).toBe("completed");
    expect(client.deleted).toEqual(expect.arrayContaining(["files/input", "files/results", "files/pdf"]));
    expect(await db.auditLog.count({ where: { action: "CATALOG_BATCH_COMPLETE", entityId: run.id } })).toBe(1);
  });

  it("marks catalogs failed for manual retry when the batch expires", async () => {
    const { run, chunk, job } = await submittedTagsChunk();
    const calls: QueueCalls = { chunks: [], polls: [] };
    const client = fakeBatchClient({
      async getBatch() { return { state: "JOB_STATE_EXPIRED", resultsFileName: null, errorMessage: null }; },
    });
    await pollBatchChunk(workerDeps(client, calls), chunk.id);

    const updatedJob = await db.catalogExtractionJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(updatedJob.status).toBe("failed");
    expect(updatedJob.processingError).toContain("expired");
    expect((await db.catalog.findUniqueOrThrow({ where: { id: catalogId } })).analysisStatus).toBe("failed");
    const updatedRun = await db.catalogBatchRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(updatedRun.status).toBe("failed");
    expect(updatedRun.failedJobs).toBe(1);
    expect(await db.auditLog.count({ where: { action: "CATALOG_BATCH_COMPLETE", entityId: run.id, outcome: "failure" } })).toBe(1);
  });

  it("keeps polling while the batch is still running", async () => {
    const { chunk, job } = await submittedTagsChunk();
    const calls: QueueCalls = { chunks: [], polls: [] };
    await pollBatchChunk(workerDeps(fakeBatchClient(), calls), chunk.id);
    expect(calls.polls).toEqual([chunk.id]);
    expect((await db.catalogExtractionJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("queued");
  });

  it("fails jobs whose preparation fails and finalizes the chunk", async () => {
    // The uploaded fixture is not a real PDF, so page counting fails during preparation.
    const admin = await db.user.findUniqueOrThrow({ where: { email: ADMIN.email } });
    const run = await db.catalogBatchRun.create({
      data: { createdById: admin.id, createdByEmail: admin.email, status: "pending", totalCatalogs: 1, totalJobs: 1 },
    });
    const chunk = await db.catalogBatchChunk.create({
      data: { runId: run.id, prompt: "tags", sequence: 0, status: "pending" },
    });
    const job = await db.catalogExtractionJob.create({
      data: { catalogId, prompt: "tags", status: "queued", stage: "batch_pending", batchChunkId: chunk.id },
    });
    const calls: QueueCalls = { chunks: [], polls: [] };
    await processBatchChunk(workerDeps(fakeBatchClient(), calls), chunk.id);

    expect((await db.catalogExtractionJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("failed");
    expect((await db.catalogBatchChunk.findUniqueOrThrow({ where: { id: chunk.id } })).status).toBe("failed");
    const updatedRun = await db.catalogBatchRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(updatedRun.status).toBe("failed");
    expect(calls.polls).toHaveLength(0);
  });
});
