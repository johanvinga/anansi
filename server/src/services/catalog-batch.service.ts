import { randomUUID } from "node:crypto";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyBaseLogger } from "fastify";
import type { CatalogBatchChunk, CatalogBatchRun } from "../generated/prisma/client.js";
import type { Database } from "../db.js";
import type { AssetStorage } from "../lib/asset-storage.js";
import { listResponse, skipTake, type Page, type PageRequest } from "../lib/pagination.js";
import { AuditAction, diffFields, recordAudit, recordAuditMany, type AuditRequestContext } from "./audit.service.js";
import type { CatalogExtractionQueue } from "./catalog-extraction.queue.js";
import {
  buildSupplierParts,
  countCatalogPages,
  parseGeminiCatalogResponse,
  parseGeminiTagsOnlyResponse,
  promptWithTags,
  readCatalogPdf,
  renderPromptAPageImages,
  saveCatalogAnalysisResults,
  supplierResponseJsonSchema,
  tagsGenerationConfig,
  type GeminiCatalogResult,
} from "./catalog-gemini-extraction.js";
import { GEMINI_BATCH_TERMINAL_STATES, type GeminiBatchClient } from "./gemini-batch-client.js";
import type { PopulateCatalogResult } from "./catalog-auto-populate.service.js";

type AnalysisPrompt = "supplier" | "tags";

/**
 * Chunk caps keep each Gemini batch job inside Tier 1's 10M enqueued-token quota and keep the
 * JSONL input file (page images are inline base64) a manageable size on disk.
 */
const CHUNK_SIZES: Record<AnalysisPrompt, number> = { supplier: 10, tags: 20 };

export interface CatalogBatchDeps {
  db: Database;
  storage: AssetStorage;
  log: FastifyBaseLogger;
  maxPages: number;
  maxBytes: number;
  ocrLanguages: string;
  model: string;
  batchClient: GeminiBatchClient;
  queue: CatalogExtractionQueue;
}

export interface BatchRunDto {
  id: string;
  status: string;
  createdAt: string;
  completedAt: string | null;
  createdByEmail: string;
  totalCatalogs: number;
  totalJobs: number;
  completedJobs: number;
  failedJobs: number;
  chunks: { prompt: AnalysisPrompt; status: string }[];
}

function toRunDto(run: CatalogBatchRun & { chunks: Pick<CatalogBatchChunk, "prompt" | "status" | "sequence">[] }): BatchRunDto {
  return {
    id: run.id,
    status: run.status,
    createdAt: run.createdAt.toISOString(),
    completedAt: run.completedAt?.toISOString() ?? null,
    createdByEmail: run.createdByEmail,
    totalCatalogs: run.totalCatalogs,
    totalJobs: run.totalJobs,
    completedJobs: run.completedJobs,
    failedJobs: run.failedJobs,
    chunks: run.chunks
      .slice()
      .sort((left, right) => left.prompt.localeCompare(right.prompt) || left.sequence - right.sequence)
      .map((chunk) => ({ prompt: chunk.prompt, status: chunk.status })),
  };
}

function runAuditContext(run: Pick<CatalogBatchRun, "id" | "createdById" | "createdByEmail">): AuditRequestContext {
  return {
    requestId: run.id,
    ipAddress: null,
    actor: { userId: run.createdById, email: run.createdByEmail },
  };
}

function chunkify<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
}

/**
 * Creates a Gemini Batch run for the catalogs that still miss a supplier or tags (FR cost-optimized
 * bulk populate). Catalogs with an analysis already pending anywhere are skipped. Returns the same
 * per-catalog outcomes as the interactive populate so the client can summarize the submission.
 */
export async function createBatchPopulateRun(
  deps: { db: Database; log: Pick<FastifyBaseLogger, "error"> },
  request: AuditRequestContext,
  catalogIds: string[],
  queue: CatalogExtractionQueue,
): Promise<{ runId: string | null; results: PopulateCatalogResult[] }> {
  const uniqueIds = [...new Set(catalogIds)];
  const [catalogs, activeJobs] = await Promise.all([
    deps.db.catalog.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, supplierId: true, _count: { select: { tags: true } } },
    }),
    deps.db.catalogExtractionJob.findMany({
      where: { catalogId: { in: uniqueIds }, status: { in: ["queued", "processing"] } },
      select: { catalogId: true, prompt: true },
    }),
  ]);
  const catalogById = new Map(catalogs.map((catalog) => [catalog.id, catalog]));
  const activeKeys = new Set(activeJobs.map((job) => `${job.catalogId}:${job.prompt}`));

  const results: PopulateCatalogResult[] = [];
  const planned: { catalogId: string; prompts: AnalysisPrompt[] }[] = [];
  for (const catalogId of uniqueIds) {
    const catalog = catalogById.get(catalogId);
    const missing: AnalysisPrompt[] = [];
    if (catalog) {
      if (!catalog.supplierId) missing.push("supplier");
      if (catalog._count.tags === 0) missing.push("tags");
    }
    const startable = missing.filter((prompt) => !activeKeys.has(`${catalogId}:${prompt}`));
    if (!catalog || missing.length === 0) {
      results.push({ catalogId, outcome: "complete" });
    } else if (startable.length === 0) {
      results.push({ catalogId, outcome: "running" });
    } else {
      results.push({ catalogId, outcome: "queued" });
      planned.push({ catalogId, prompts: startable });
    }
  }
  if (planned.length === 0) return { runId: null, results };

  const byPrompt: Record<AnalysisPrompt, string[]> = { supplier: [], tags: [] };
  for (const item of planned) {
    for (const prompt of item.prompts) byPrompt[prompt].push(item.catalogId);
  }
  const totalJobs = byPrompt.supplier.length + byPrompt.tags.length;

  const firstChunkIds: string[] = [];
  const run = await deps.db.$transaction(async (tx) => {
    const created = await tx.catalogBatchRun.create({
      data: {
        createdById: request.actor.userId,
        createdByEmail: request.actor.email,
        status: "pending",
        totalCatalogs: planned.length,
        totalJobs,
      },
    });
    const chunkRows: { id: string; runId: string; prompt: AnalysisPrompt; sequence: number; status: "pending" }[] = [];
    const jobRows: { catalogId: string; prompt: AnalysisPrompt; status: "queued"; stage: string; batchChunkId: string }[] = [];
    for (const prompt of ["supplier", "tags"] as const) {
      const chunks = chunkify(byPrompt[prompt], CHUNK_SIZES[prompt]);
      for (const [sequence, chunkCatalogIds] of chunks.entries()) {
        const chunkId = randomUUID();
        chunkRows.push({ id: chunkId, runId: created.id, prompt, sequence, status: "pending" });
        if (sequence === 0) firstChunkIds.push(chunkId);
        for (const catalogId of chunkCatalogIds) {
          jobRows.push({ catalogId, prompt, status: "queued", stage: "batch_pending", batchChunkId: chunkId });
        }
      }
    }
    await tx.catalogBatchChunk.createMany({ data: chunkRows });
    await tx.catalogExtractionJob.createMany({ data: jobRows });
    await tx.catalog.updateMany({
      where: { id: { in: planned.map((item) => item.catalogId) } },
      data: { analysisStatus: "batch_queued" },
    });
    await recordAuditMany(tx, request, [
      ...planned.map((item) => ({
        action: AuditAction.CATALOG_ANALYSIS_START,
        outcome: "success" as const,
        entityType: "Catalog",
        entityId: item.catalogId,
      })),
      {
        action: AuditAction.CATALOG_BATCH_SUBMIT,
        outcome: "success" as const,
        entityType: "CatalogBatchRun",
        entityId: created.id,
        changes: diffFields({}, { catalogs: planned.length, jobs: totalJobs, mode: "batch" }),
      },
    ]);
    return created;
  }, { timeout: 120_000 });

  for (const chunkId of firstChunkIds) {
    try {
      await queue.enqueueBatchChunk(chunkId);
    } catch (error) {
      // Startup recovery re-enqueues pending chunks, so a transient queue error is not fatal here.
      deps.log.error(
        { runId: run.id, chunkId, errorName: error instanceof Error ? error.name : "UnknownError" },
        "Could not enqueue a catalog batch chunk",
      );
    }
  }
  return { runId: run.id, results };
}

/** Lists batch runs, newest first, for the admin monitoring panel. */
export async function listBatchRuns(
  db: Database,
  request: AuditRequestContext,
  page: PageRequest,
): Promise<Page<BatchRunDto> | { items: BatchRunDto[] }> {
  const total = await db.catalogBatchRun.count();
  const rows = await db.catalogBatchRun.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...skipTake(page),
    include: { chunks: { select: { prompt: true, status: true, sequence: true } } },
  });
  await recordAudit(db, request, {
    action: AuditAction.CATALOG_BATCH_VIEW,
    outcome: "success",
    entityType: "CatalogBatchRun",
  });
  return listResponse(rows.map(toRunDto), total, page);
}

function errorMessageOf(error: unknown): string {
  return (error instanceof Error ? error.message : "Catalog batch processing failed.").slice(0, 2_000);
}

/** Marks one batch analysis job (and its catalog) failed and counts the failure on the run. */
async function failBatchJob(
  db: Database,
  job: { id: string; catalogId: string },
  runId: string,
  message: string,
): Promise<void> {
  await db.$transaction([
    db.catalogExtractionJob.update({
      where: { id: job.id },
      data: { status: "failed", stage: "failed", processingError: message, completedAt: new Date() },
    }),
    db.catalog.update({ where: { id: job.catalogId }, data: { analysisStatus: "failed" } }),
    db.catalogBatchRun.update({ where: { id: runId }, data: { failedJobs: { increment: 1 } } }),
  ]);
}

/** Deletes the chunk's provider files (input JSONL, per-catalog PDFs, results) best effort. */
async function cleanupChunkFiles(
  deps: CatalogBatchDeps,
  chunk: { id: string; inputFileName: string | null },
  jobs: { id: string; batchProviderFile: string | null }[],
  resultsFileName: string | null,
): Promise<void> {
  const names = [
    chunk.inputFileName,
    resultsFileName,
    ...jobs.map((job) => job.batchProviderFile),
  ].filter((name): name is string => Boolean(name));
  for (const name of names) {
    try {
      await deps.batchClient.deleteFile(name);
    } catch (error) {
      deps.log.warn(
        { chunkId: chunk.id, errorName: error instanceof Error ? error.name : "UnknownError" },
        "Could not delete a Gemini batch file; it expires automatically after 48 hours",
      );
    }
  }
}

/**
 * Finishes a chunk: records its terminal status, submits the next chunk of the same run and
 * prompt (chunks run one at a time to bound enqueued tokens), and finalizes the run when no
 * chunks remain open.
 */
async function finalizeChunk(
  deps: CatalogBatchDeps,
  chunk: { id: string; runId: string; prompt: AnalysisPrompt },
  status: "completed" | "failed",
  error: string | null,
): Promise<void> {
  await deps.db.catalogBatchChunk.update({
    where: { id: chunk.id },
    data: { status, error, completedAt: new Date() },
  });
  const next = await deps.db.catalogBatchChunk.findFirst({
    where: { runId: chunk.runId, prompt: chunk.prompt, status: "pending" },
    orderBy: { sequence: "asc" },
    select: { id: true },
  });
  if (next) {
    await deps.queue.enqueueBatchChunk(next.id);
    return;
  }
  const open = await deps.db.catalogBatchChunk.count({
    where: { runId: chunk.runId, status: { in: ["pending", "preparing", "submitted"] } },
  });
  if (open > 0) return;
  const run = await deps.db.catalogBatchRun.findUnique({ where: { id: chunk.runId } });
  if (!run) return;
  const runStatus = run.failedJobs === 0
    ? "completed"
    : run.completedJobs > 0
      ? "completed_with_errors"
      : "failed";
  // updateMany guards against a concurrent finalization double-writing the audit entry.
  const finalized = await deps.db.catalogBatchRun.updateMany({
    where: { id: run.id, status: { in: ["pending", "processing"] } },
    data: { status: runStatus, completedAt: new Date() },
  });
  if (finalized.count === 0) return;
  await recordAudit(deps.db, runAuditContext(run), {
    action: AuditAction.CATALOG_BATCH_COMPLETE,
    outcome: runStatus === "failed" ? "failure" : "success",
    entityType: "CatalogBatchRun",
    entityId: run.id,
    changes: diffFields({}, { status: runStatus, completedJobs: run.completedJobs, failedJobs: run.failedJobs }),
  });
}

/**
 * Worker step 1: prepares every catalog in the chunk (render pages and OCR for the supplier
 * prompt, PDF upload for the tags prompt), writes the JSONL input, and submits the Gemini batch.
 * A catalog whose preparation fails is marked failed and excluded; the rest are submitted.
 */
export async function processBatchChunk(deps: CatalogBatchDeps, chunkId: string): Promise<void> {
  const chunk = await deps.db.catalogBatchChunk.findUnique({
    where: { id: chunkId },
    include: { jobs: { include: { catalog: { select: { storageKey: true } } } } },
  });
  if (!chunk || (chunk.status !== "pending" && chunk.status !== "preparing")) return;
  await deps.db.catalogBatchChunk.update({ where: { id: chunk.id }, data: { status: "preparing" } });

  const existingTags = chunk.prompt === "tags"
    ? await deps.db.tag.findMany({
      where: { isArchived: false },
      select: { id: true, nameEn: true, nameFr: true, parentId: true },
    })
    : [];
  const tempDir = await mkdtemp(path.join(tmpdir(), "catalog-batch-chunk-"));
  const jsonlPath = path.join(tempDir, "requests.jsonl");
  let prepared = 0;
  try {
    for (const job of chunk.jobs) {
      if (job.status !== "queued") continue;
      try {
        const buffer = await readCatalogPdf(deps.storage, job.catalog.storageKey, deps.maxBytes);
        const totalPages = await countCatalogPages(buffer, deps.maxPages);
        let requestBody: Record<string, unknown>;
        if (chunk.prompt === "supplier") {
          const rendered = await renderPromptAPageImages(buffer, deps.ocrLanguages);
          requestBody = {
            contents: [{ role: "user", parts: buildSupplierParts(rendered.pages) }],
            generationConfig: { responseMimeType: "application/json", responseJsonSchema: supplierResponseJsonSchema },
          };
        } else {
          const uploaded = await deps.batchClient.uploadPdf(buffer);
          await deps.db.catalogExtractionJob.update({
            where: { id: job.id },
            data: { batchProviderFile: uploaded.name },
          });
          requestBody = {
            contents: [{
              role: "user",
              parts: [
                { text: promptWithTags("tags", existingTags) },
                { fileData: { fileUri: uploaded.uri, mimeType: "application/pdf" } },
              ],
            }],
            generationConfig: tagsGenerationConfig(deps.model),
          };
        }
        await deps.db.catalogExtractionJob.update({
          where: { id: job.id },
          data: { totalPages, stage: "batch_prepared", startedAt: new Date() },
        });
        await appendFile(jsonlPath, `${JSON.stringify({ key: job.id, request: requestBody })}\n`, "utf8");
        prepared++;
      } catch (error) {
        await failBatchJob(deps.db, job, chunk.runId, errorMessageOf(error));
      }
    }

    if (prepared === 0) {
      await finalizeChunk(deps, chunk, "failed", "No catalog in this chunk could be prepared.");
      return;
    }
    const inputFileName = await deps.batchClient.uploadJsonl(jsonlPath);
    const providerJobName = await deps.batchClient.createBatch(`catalog-batch-${chunk.id}`, inputFileName);
    await deps.db.catalogBatchChunk.update({
      where: { id: chunk.id },
      data: { status: "submitted", providerJobName, inputFileName, submittedAt: new Date() },
    });
    await deps.db.catalogBatchRun.updateMany({
      where: { id: chunk.runId, status: "pending" },
      data: { status: "processing" },
    });
    await deps.queue.enqueueBatchPoll(chunk.id);
  } catch (error) {
    const message = errorMessageOf(error);
    const jobs = await deps.db.catalogExtractionJob.findMany({
      where: { batchChunkId: chunk.id, status: "queued" },
      select: { id: true, catalogId: true, batchProviderFile: true },
    });
    for (const job of jobs) await failBatchJob(deps.db, job, chunk.runId, message);
    await cleanupChunkFiles(deps, chunk, jobs, null);
    await finalizeChunk(deps, chunk, "failed", message);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

function extractResponseText(response: unknown): { text: string | undefined; finishReason: string | undefined } {
  if (!response || typeof response !== "object") return { text: undefined, finishReason: undefined };
  const candidates = (response as { candidates?: unknown }).candidates;
  const candidate = Array.isArray(candidates) ? candidates[0] as {
    finishReason?: unknown;
    content?: { parts?: { text?: unknown }[] };
  } | undefined : undefined;
  if (!candidate) return { text: undefined, finishReason: undefined };
  const parts = Array.isArray(candidate.content?.parts) ? candidate.content.parts : [];
  const text = parts
    .map((part) => (typeof part?.text === "string" ? part.text : ""))
    .join("");
  return {
    text: text || undefined,
    finishReason: typeof candidate.finishReason === "string" ? candidate.finishReason : undefined,
  };
}

/**
 * Worker step 2: polls a submitted chunk. While Gemini is still working the poll reschedules
 * itself; on success each keyed result is parsed and stored through the same pipeline as the
 * interactive path; on failure or expiry the remaining catalogs are marked failed for manual retry.
 */
export async function pollBatchChunk(deps: CatalogBatchDeps, chunkId: string): Promise<void> {
  const chunk = await deps.db.catalogBatchChunk.findUnique({
    where: { id: chunkId },
    include: { jobs: { select: { id: true, catalogId: true, status: true, totalPages: true, batchProviderFile: true } } },
  });
  if (!chunk || chunk.status !== "submitted" || !chunk.providerJobName) return;

  let batchStatus;
  try {
    batchStatus = await deps.batchClient.getBatch(chunk.providerJobName);
  } catch (error) {
    deps.log.warn(
      { chunkId, errorName: error instanceof Error ? error.name : "UnknownError" },
      "Could not poll a Gemini batch job; retrying at the next interval",
    );
    await deps.queue.enqueueBatchPoll(chunkId);
    return;
  }
  if (!GEMINI_BATCH_TERMINAL_STATES.has(batchStatus.state)) {
    await deps.queue.enqueueBatchPoll(chunkId);
    return;
  }

  const pendingJobs = chunk.jobs.filter((job) => job.status === "queued");
  if (batchStatus.state === "JOB_STATE_SUCCEEDED") {
    const resultByKey = new Map<string, { response?: unknown; error?: { message?: unknown } }>();
    if (batchStatus.resultsFileName) {
      let raw: string;
      try {
        raw = await deps.batchClient.downloadResults(batchStatus.resultsFileName);
      } catch (error) {
        deps.log.warn(
          { chunkId, errorName: error instanceof Error ? error.name : "UnknownError" },
          "Could not download Gemini batch results; retrying at the next interval",
        );
        await deps.queue.enqueueBatchPoll(chunkId);
        return;
      }
      for (const line of raw.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line) as { key?: unknown; response?: unknown; error?: { message?: unknown } };
          if (typeof parsed.key === "string") resultByKey.set(parsed.key, parsed);
        } catch {
          // Skip unparseable result lines; affected jobs fail below with a clear message.
        }
      }
    }
    for (const job of pendingJobs) {
      try {
        const entry = resultByKey.get(job.id);
        if (!entry) throw new Error("Gemini batch returned no result for this catalog.");
        if (entry.error) throw new Error("Gemini rejected this catalog's batched request.");
        const { text, finishReason } = extractResponseText(entry.response);
        const analyzed: GeminiCatalogResult = chunk.prompt === "supplier"
          ? parseGeminiCatalogResponse(text, finishReason, job.totalPages, "supplier")
          : parseGeminiTagsOnlyResponse(text, finishReason);
        await saveCatalogAnalysisResults(deps.db, { id: job.id, catalogId: job.catalogId }, chunk.prompt, analyzed, job.totalPages, deps.log);
        await deps.db.catalogBatchRun.update({
          where: { id: chunk.runId },
          data: { completedJobs: { increment: 1 } },
        });
      } catch (error) {
        await failBatchJob(deps.db, job, chunk.runId, errorMessageOf(error));
      }
    }
    await cleanupChunkFiles(deps, chunk, chunk.jobs, batchStatus.resultsFileName);
    await finalizeChunk(deps, chunk, "completed", null);
    return;
  }

  const message = batchStatus.state === "JOB_STATE_EXPIRED"
    ? "The Gemini batch expired before completing. Retry the analysis."
    : "The Gemini batch did not complete. Retry the analysis.";
  for (const job of pendingJobs) await failBatchJob(deps.db, job, chunk.runId, message);
  await cleanupChunkFiles(deps, chunk, chunk.jobs, null);
  await finalizeChunk(deps, chunk, "failed", message);
}

/**
 * Re-schedules work after a restart: polls for submitted chunks and submission for the head of
 * any chunk chain that lost its queue job. Stable queue job ids deduplicate anything still queued.
 */
export async function recoverPendingBatchWork(
  db: Database,
  queue: CatalogExtractionQueue,
  log: Pick<FastifyBaseLogger, "error">,
): Promise<void> {
  try {
    const submitted = await db.catalogBatchChunk.findMany({ where: { status: "submitted" }, select: { id: true } });
    for (const chunk of submitted) await queue.enqueueBatchPoll(chunk.id, 10_000);
    const pending = await db.catalogBatchChunk.findMany({
      where: { status: "pending" },
      orderBy: [{ runId: "asc" }, { prompt: "asc" }, { sequence: "asc" }],
      select: { id: true, runId: true, prompt: true },
    });
    const seen = new Set<string>();
    for (const chunk of pending) {
      const key = `${chunk.runId}:${chunk.prompt}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const active = await db.catalogBatchChunk.count({
        where: { runId: chunk.runId, prompt: chunk.prompt, status: { in: ["preparing", "submitted"] } },
      });
      if (active === 0) await queue.enqueueBatchChunk(chunk.id);
    }
  } catch (error) {
    log.error(
      { errorName: error instanceof Error ? error.name : "UnknownError" },
      "Could not recover pending catalog batch work",
    );
  }
}
