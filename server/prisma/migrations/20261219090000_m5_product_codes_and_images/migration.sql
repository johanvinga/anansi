-- M5 product-code foundations and multi-image support.
DROP INDEX "products_supplier_id_sku_key_key";

ALTER TABLE "products"
  ALTER COLUMN "supplier_sku" DROP NOT NULL,
  ALTER COLUMN "sku_key" DROP NOT NULL,
  ADD COLUMN "product_code" VARCHAR(64);

CREATE UNIQUE INDEX "products_supplier_id_sku_key_present_key"
  ON "products"("supplier_id", "sku_key")
  WHERE "sku_key" IS NOT NULL;
CREATE UNIQUE INDEX "products_product_code_key"
  ON "products"("product_code");
CREATE INDEX "products_supplier_id_sku_key_idx"
  ON "products"("supplier_id", "sku_key");

ALTER TABLE "suppliers"
  ADD COLUMN "product_code_prefix" VARCHAR(32),
  ADD COLUMN "product_code_next_sequence" INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX "suppliers_product_code_prefix_lower_key"
  ON "suppliers"(LOWER("product_code_prefix"))
  WHERE "product_code_prefix" IS NOT NULL;
CREATE INDEX "suppliers_product_code_prefix_idx"
  ON "suppliers"("product_code_prefix");

ALTER TABLE "product_images"
  DROP CONSTRAINT "product_images_pkey",
  ADD COLUMN "id" UUID,
  ADD COLUMN "source_catalog_id" UUID,
  ADD COLUMN "source_page_number" INTEGER,
  ADD COLUMN "source_image_index" INTEGER,
  ADD COLUMN "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN "size_bytes" TYPE BIGINT;

UPDATE "product_images" SET "id" = gen_random_uuid();
ALTER TABLE "product_images"
  ALTER COLUMN "id" SET NOT NULL,
  ADD CONSTRAINT "product_images_pkey" PRIMARY KEY ("id"),
  ADD CONSTRAINT "product_images_source_catalog_id_fkey"
    FOREIGN KEY ("source_catalog_id") REFERENCES "catalogs"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "product_images_product_id_created_at_id_idx"
  ON "product_images"("product_id", "created_at", "id");
CREATE UNIQUE INDEX "product_images_source_identity_key"
  ON "product_images"("product_id", "source_catalog_id", "source_page_number", "source_image_index");

CREATE TABLE "product_code_reservations" (
  "code" VARCHAR(64) NOT NULL,
  "supplier_prefix" VARCHAR(32) NOT NULL,
  "product_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_code_reservations_pkey" PRIMARY KEY ("code"),
  CONSTRAINT "product_code_reservations_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "products"("id")
    ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "product_code_reservations_product_id_key"
  ON "product_code_reservations"("product_id");

CREATE TYPE "BrandedCatalogStatus" AS ENUM (
  'queued',
  'processing',
  'partial',
  'completed',
  'failed',
  'cancelled'
);

CREATE TABLE "brand_profiles" (
  "id" INTEGER NOT NULL,
  "company_name" VARCHAR(200) NOT NULL,
  "legal_name" VARCHAR(200),
  "logo_storage_key" VARCHAR(255),
  "logo_mime_type" VARCHAR(100),
  "logo_size_bytes" INTEGER,
  "email" VARCHAR(254),
  "phone" VARCHAR(50),
  "website" VARCHAR(500),
  "street" VARCHAR(200),
  "city" VARCHAR(100),
  "state_region" VARCHAR(100),
  "postal_code" VARCHAR(20),
  "country" VARCHAR(100),
  "brand_colors" JSONB NOT NULL,
  "brand_font" VARCHAR(100),
  "tax_identifier" VARCHAR(100),
  "business_registration_id" VARCHAR(100),
  "show_registration_ids" BOOLEAN NOT NULL DEFAULT FALSE,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "brand_profiles_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "branded_catalogs" (
  "id" UUID NOT NULL,
  "supplier_id" UUID NOT NULL,
  "source_catalog_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "status" "BrandedCatalogStatus" NOT NULL DEFAULT 'queued',
  "stage" VARCHAR(50) NOT NULL DEFAULT 'queued',
  "progress" INTEGER NOT NULL DEFAULT 0,
  "pdf_storage_key" VARCHAR(255),
  "products_csv_storage_key" VARCHAR(255),
  "products_csv_with_sku_storage_key" VARCHAR(255),
  "report_storage_key" VARCHAR(255),
  "brand_profile_snapshot" JSONB NOT NULL,
  "brand_snapshot_logo_key" VARCHAR(255),
  "estimated_cost" DECIMAL(12,4),
  "cost_cap" DECIMAL(12,4),
  "actual_cost" DECIMAL(12,4),
  "processing_error" TEXT,
  "cancel_requested_at" TIMESTAMPTZ(6),
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "started_at" TIMESTAMPTZ(6),
  "completed_at" TIMESTAMPTZ(6),
  CONSTRAINT "branded_catalogs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "branded_catalogs_supplier_id_fkey"
    FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "branded_catalogs_source_catalog_id_fkey"
    FOREIGN KEY ("source_catalog_id") REFERENCES "catalogs"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "branded_catalogs_created_by_id_fkey"
    FOREIGN KEY ("created_by_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "branded_catalogs_progress_check" CHECK ("progress" BETWEEN 0 AND 100)
);

CREATE UNIQUE INDEX "branded_catalogs_source_catalog_id_version_key"
  ON "branded_catalogs"("source_catalog_id", "version");
CREATE INDEX "branded_catalogs_supplier_id_created_at_idx"
  ON "branded_catalogs"("supplier_id", "created_at");
CREATE INDEX "branded_catalogs_status_created_at_idx"
  ON "branded_catalogs"("status", "created_at");

CREATE TABLE "branded_catalog_pages" (
  "id" UUID NOT NULL,
  "branded_catalog_id" UUID NOT NULL,
  "page_number" INTEGER NOT NULL,
  "status" VARCHAR(30) NOT NULL DEFAULT 'queued',
  "result" JSONB,
  "processing_error" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "branded_catalog_pages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "branded_catalog_pages_branded_catalog_id_fkey"
    FOREIGN KEY ("branded_catalog_id") REFERENCES "branded_catalogs"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "branded_catalog_pages_page_number_check" CHECK ("page_number" > 0)
);

CREATE UNIQUE INDEX "branded_catalog_pages_catalog_page_number_key"
  ON "branded_catalog_pages"("branded_catalog_id", "page_number");
CREATE INDEX "branded_catalog_pages_catalog_status_idx"
  ON "branded_catalog_pages"("branded_catalog_id", "status");

CREATE TABLE "branded_catalog_products" (
  "id" UUID NOT NULL,
  "branded_catalog_id" UUID NOT NULL,
  "candidate_hash" VARCHAR(64) NOT NULL,
  "product_id" UUID,
  "product_code" VARCHAR(64) NOT NULL,
  "source_page_numbers" INTEGER[] NOT NULL,
  "generated_page_numbers" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  "source_language" VARCHAR(20),
  "source_text" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "branded_catalog_products_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "branded_catalog_products_branded_catalog_id_fkey"
    FOREIGN KEY ("branded_catalog_id") REFERENCES "branded_catalogs"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "branded_catalog_products_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "products"("id")
    ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "branded_catalog_products_catalog_product_key"
  ON "branded_catalog_products"("branded_catalog_id", "product_id")
  WHERE "product_id" IS NOT NULL;
CREATE UNIQUE INDEX "branded_catalog_products_catalog_code_key"
  ON "branded_catalog_products"("branded_catalog_id", "product_code");
CREATE UNIQUE INDEX "branded_catalog_products_catalog_candidate_key"
  ON "branded_catalog_products"("branded_catalog_id", "candidate_hash");
CREATE INDEX "branded_catalog_products_catalog_product_idx"
  ON "branded_catalog_products"("branded_catalog_id", "product_id");

ALTER TABLE "product_images"
  ADD CONSTRAINT "product_images_source_page_number_check"
  CHECK ("source_page_number" IS NULL OR "source_page_number" > 0);

ALTER TABLE "product_images"
  ADD CONSTRAINT "product_images_source_image_index_check"
  CHECK ("source_image_index" IS NULL OR "source_image_index" >= 0);
