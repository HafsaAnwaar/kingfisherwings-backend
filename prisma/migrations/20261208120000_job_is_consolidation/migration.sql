-- Consolidation masters: explicit flag on jobs
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "is_consolidation" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "jobs_tenant_id_is_consolidation_idx"
  ON "jobs" ("tenant_id", "is_consolidation");

-- Backfill: masters that already have house children
UPDATE "jobs" AS m
SET "is_consolidation" = true
WHERE m."parent_job_id" IS NULL
  AND m."deleted_at" IS NULL
  AND EXISTS (
    SELECT 1 FROM "jobs" AS h
    WHERE h."parent_job_id" = m."id"
      AND h."deleted_at" IS NULL
  );

-- Backfill: LCL masters with a consolidation_number set
UPDATE "jobs" AS m
SET "is_consolidation" = true
FROM "sea_lcl_job_details" AS d
WHERE d."job_id" = m."id"
  AND m."parent_job_id" IS NULL
  AND m."deleted_at" IS NULL
  AND d."deleted_at" IS NULL
  AND d."consolidation_number" IS NOT NULL
  AND btrim(d."consolidation_number") <> '';
