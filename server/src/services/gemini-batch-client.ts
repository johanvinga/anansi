import { mkdtemp, readFile, rm } from "node:fs/promises";import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { GoogleGenAI } from "@google/genai";

/** Terminal Gemini batch job states (JOB_STATE_*). */
export const GEMINI_BATCH_TERMINAL_STATES = new Set([
  "JOB_STATE_SUCCEEDED",
  "JOB_STATE_FAILED",
  "JOB_STATE_CANCELLED",
  "JOB_STATE_EXPIRED",
]);

export interface GeminiBatchJobStatus {
  state: string;
  resultsFileName: string | null;
  errorMessage: string | null;
}

/**
 * Thin wrapper over the Gemini Files + Batch APIs so the batch populate service can be tested
 * with a fake. All methods throw plain Errors with provider-safe messages.
 */
export interface GeminiBatchClient {
  /** Uploads a catalog PDF and waits until Gemini reports it ACTIVE. */
  uploadPdf(pdf: Buffer): Promise<{ name: string; uri: string }>;
  /** Uploads a JSONL request file from disk and returns its Files API name. */
  uploadJsonl(filePath: string): Promise<string>;
  /** Creates a batch job from an uploaded JSONL file and returns the job name. */
  createBatch(displayName: string, inputFileName: string): Promise<string>;
  getBatch(name: string): Promise<GeminiBatchJobStatus>;
  /** Downloads a batch results file and returns its JSONL contents. */
  downloadResults(fileName: string): Promise<string>;
  /** Best-effort file deletion; throws only on unexpected errors. */
  deleteFile(name: string): Promise<void>;
}

export function createGeminiBatchClient(
  apiKey: string,
  model: string,
  limitedFetch: typeof fetch,
): GeminiBatchClient {
  const client = new GoogleGenAI({ apiKey, httpOptions: { fetch: limitedFetch, timeout: 600_000, retryOptions: { attempts: 1 } } });
  return {
    async uploadPdf(pdf) {
      const uploaded = await client.files.upload({
        file: new Blob([new Uint8Array(pdf)], { type: "application/pdf" }),
        config: { mimeType: "application/pdf" },
      });
      if (!uploaded.name) throw new Error("Gemini uploaded the PDF but returned no file identifier.");
      let file = uploaded;
      for (let poll = 0; file.state === "PROCESSING" && poll < 60; poll++) {
        await delay(2_000);
        file = await client.files.get({ name: uploaded.name });
      }
      if (file.state === "PROCESSING") throw new Error("Gemini did not finish preparing the PDF in time.");
      if (file.state === "FAILED") throw new Error("Gemini could not process the uploaded PDF.");
      if (file.state !== "ACTIVE" || !file.uri) throw new Error("Gemini returned an unavailable PDF.");
      return { name: uploaded.name, uri: file.uri };
    },
    async uploadJsonl(filePath) {
      const uploaded = await client.files.upload({ file: filePath, config: { mimeType: "jsonl" } });
      if (!uploaded.name) throw new Error("Gemini uploaded the batch input but returned no file identifier.");
      return uploaded.name;
    },
    async createBatch(displayName, inputFileName) {
      const job = await client.batches.create({ model, src: inputFileName, config: { displayName } });
      if (!job.name) throw new Error("Gemini created the batch job but returned no job name.");
      return job.name;
    },
    async getBatch(name) {
      const job = await client.batches.get({ name });
      return {
        state: String(job.state ?? "JOB_STATE_UNSPECIFIED"),
        resultsFileName: job.dest?.fileName ?? null,
        errorMessage: job.error?.message ?? null,
      };
    },
    async downloadResults(fileName) {
      const dir = await mkdtemp(path.join(tmpdir(), "catalog-batch-results-"));
      const filePath = path.join(dir, "results.jsonl");
      try {
        await client.files.download({ file: fileName, downloadPath: filePath });
        return await readFile(filePath, "utf8");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    async deleteFile(name) {
      await client.files.delete({ name });
    },
  };
}
