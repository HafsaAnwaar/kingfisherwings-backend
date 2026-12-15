-- Service Job module: details table, client refs, billed_at, reimbursable charges

ALTER TABLE "jobs"
  ADD COLUMN IF NOT EXISTS "client_reference_no" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "client_reference_type" VARCHAR(40),
  ADD COLUMN IF NOT EXISTS "billed_at" TIMESTAMPTZ;

ALTER TABLE "job_charges"
  ADD COLUMN IF NOT EXISTS "is_reimbursable" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "job_service_details" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "tenant_id" UUID NOT NULL,
  "job_id" UUID NOT NULL,
  "service_category" VARCHAR(60),
  "job_date" DATE,
  "linked_freight_job_id" UUID,
  "package_type" VARCHAR(30),
  "payload" JSONB,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by" UUID,
  "updated_by" UUID,
  "deleted_at" TIMESTAMPTZ,
  CONSTRAINT "job_service_details_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "job_service_details_job_id_key"
  ON "job_service_details"("job_id");

CREATE INDEX IF NOT EXISTS "job_service_details_tenant_id_idx"
  ON "job_service_details"("tenant_id");

CREATE INDEX IF NOT EXISTS "job_service_details_tenant_id_service_category_idx"
  ON "job_service_details"("tenant_id", "service_category");

CREATE INDEX IF NOT EXISTS "job_service_details_tenant_id_linked_freight_job_id_idx"
  ON "job_service_details"("tenant_id", "linked_freight_job_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'job_service_details_job_id_fkey'
  ) THEN
    ALTER TABLE "job_service_details"
      ADD CONSTRAINT "job_service_details_job_id_fkey"
      FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'job_service_details_linked_freight_job_id_fkey'
  ) THEN
    ALTER TABLE "job_service_details"
      ADD CONSTRAINT "job_service_details_linked_freight_job_id_fkey"
      FOREIGN KEY ("linked_freight_job_id") REFERENCES "jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
