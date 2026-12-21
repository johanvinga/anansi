import { Queue } from "bullmq";
import { createRedisConnection } from "./catalog-extraction.queue.js";

export const BRANDED_CATALOG_QUEUE = "branded-catalog-generation";

export interface BrandedCatalogQueue {
  enqueue(brandedCatalogId: string): Promise<void>;
  close(): Promise<void>;
}

export function createBrandedCatalogQueue(redisUrl: string): BrandedCatalogQueue {
  const connection = createRedisConnection(redisUrl);
  const queue = new Queue<{ brandedCatalogId: string }>(BRANDED_CATALOG_QUEUE, { connection });

  return {
    async enqueue(brandedCatalogId) {
      await queue.add(
        "generate-branded-catalog",
        { brandedCatalogId },
        {
          jobId: `${brandedCatalogId}-${Date.now()}`,
          attempts: 1,
          removeOnComplete: true,
          removeOnFail: true,
        },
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
