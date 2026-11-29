-- CreateEnum
CREATE TYPE "CatalogBatchRunStatus" AS ENUM ('pending', 'processing', 'completed', 'completed_with_errors', 'failed');

-- CreateEnum
CREATE TYPE "CatalogBatchChunkStatus" AS ENUM ('pending', 'preparing', 'submitted', 'completed', 'failed');

-- AlterEnum
ALTER TYPE "CatalogAnalysisStatus" ADD VALUE 'batch_queued';

-- AlterTable
ALTER TABLE "catalog_extraction_jobs" ADD COLUMN     "batch_chunk_id" UUID,
ADD COLUMN     "batch_provider_file" VARCHAR(200);

-- CreateTable
CREATE TABLE "catalog_batch_runs" (
    "id" UUID NOT NULL,
    "created_by_id" UUID,
    "created_by_email" VARCHAR(254) NOT NULL,
    "status" "CatalogBatchRunStatus" NOT NULL DEFAULT 'pending',
    "total_catalogs" INTEGER NOT NULL DEFAULT 0,
    "total_jobs" INTEGER NOT NULL DEFAULT 0,
    "completed_jobs" INTEGER NOT NULL DEFAULT 0,
    "failed_jobs" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "catalog_batch_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog_batch_chunks" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "prompt" "CatalogAnalysisPrompt" NOT NULL,
    "sequence" INTEGER NOT NULL,
    "status" "CatalogBatchChunkStatus" NOT NULL DEFAULT 'pending',
    "provider_job_name" VARCHAR(200),
    "input_file_name" VARCHAR(200),
    "error" TEXT,
    "submitted_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "catalog_batch_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "catalog_batch_runs_status_created_at_idx" ON "catalog_batch_runs"("status", "created_at");

-- CreateIndex
CREATE INDEX "catalog_batch_runs_created_at_idx" ON "catalog_batch_runs"("created_at");

-- CreateIndex
CREATE INDEX "catalog_batch_chunks_run_id_sequence_idx" ON "catalog_batch_chunks"("run_id", "sequence");

-- CreateIndex
CREATE INDEX "catalog_batch_chunks_status_idx" ON "catalog_batch_chunks"("status");

-- CreateIndex
CREATE INDEX "catalog_extraction_jobs_batch_chunk_id_idx" ON "catalog_extraction_jobs"("batch_chunk_id");

-- AddForeignKey
ALTER TABLE "catalog_extraction_jobs" ADD CONSTRAINT "catalog_extraction_jobs_batch_chunk_id_fkey" FOREIGN KEY ("batch_chunk_id") REFERENCES "catalog_batch_chunks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog_batch_runs" ADD CONSTRAINT "catalog_batch_runs_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog_batch_chunks" ADD CONSTRAINT "catalog_batch_chunks_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "catalog_batch_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
