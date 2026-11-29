import { Queue } from "bullmq";
import { Redis } from "ioredis";

export const CATALOG_EXTRACTION_QUEUE = "catalog-extraction-gemini";

/** Delay between Gemini batch status polls (design decision: 5 minutes). */
export const BATCH_POLL_DELAY_MS = 5 * 60 * 1000;

export interface CatalogExtractionQueue {
  enqueue(extractionJobId: string, prompt: "supplier" | "tags"): Promise<void>;
  /** Queues the preparation and submission of a Gemini batch chunk. */
  enqueueBatchChunk(chunkId: string): Promise<void>;
  /** Schedules a delayed status poll for a submitted Gemini batch chunk. */
  enqueueBatchPoll(chunkId: string, delayMs?: number): Promise<void>;
  close(): Promise<void>;
}

export type ExtractionPayload =
  | { extractionJobId: string; prompt: "supplier" | "tags" }
  | { chunkId: string };

export function createCatalogExtractionQueue(redisUrl: string): CatalogExtractionQueue {
  const connection = createRedisConnection(redisUrl);
  const queue = new Queue<ExtractionPayload>(CATALOG_EXTRACTION_QUEUE, { connection });

  return {
    async enqueue(extractionJobId, prompt) {
      await queue.add(
        "analyze-catalog",
        { extractionJobId, prompt },
        {
          jobId: extractionJobId,
          attempts: 3,
          backoff: { type: "exponential", delay: 5_000 },
          removeOnComplete: { count: 500 },
          removeOnFail: { count: 500 },
        },
      );
    },
    async enqueueBatchChunk(chunkId) {
      await queue.add(
        "batch-chunk",
        { chunkId },
        { jobId: `batch-chunk-${chunkId}`, attempts: 1, removeOnComplete: true, removeOnFail: true },
      );
    },
    async enqueueBatchPoll(chunkId, delayMs = BATCH_POLL_DELAY_MS) {
      // The stable jobId deduplicates polls scheduled by both the chain and startup recovery.
      await queue.add(
        "batch-poll",
        { chunkId },
        { jobId: `batch-poll-${chunkId}`, delay: delayMs, attempts: 1, removeOnComplete: true, removeOnFail: true },
      );
    },
    async close() {
      try {
        await queue.close();
      } finally {
        connection.disconnect();
      }
    },
  };
}

export function createRedisConnection(redisUrl: string): Redis {
  return new Redis(redisUrl, { maxRetriesPerRequest: null });
}
