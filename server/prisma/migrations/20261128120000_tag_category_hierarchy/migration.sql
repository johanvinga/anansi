ALTER TABLE "tags" ADD COLUMN "parent_id" UUID;

ALTER TABLE "tags"
  ADD CONSTRAINT "tags_parent_id_fkey"
  FOREIGN KEY ("parent_id") REFERENCES "tags"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "tags_not_own_parent"
  CHECK ("parent_id" IS DISTINCT FROM "id");

DROP INDEX "tags_name_key_key";
CREATE UNIQUE INDEX "tags_parent_id_name_key_key"
  ON "tags"("parent_id", "name_key")
  NULLS NOT DISTINCT;
