ALTER TABLE "catalogs" ADD COLUMN "content_hash" CHAR(64);

CREATE INDEX "catalogs_size_bytes_content_hash_idx" ON "catalogs"("size_bytes", "content_hash");
