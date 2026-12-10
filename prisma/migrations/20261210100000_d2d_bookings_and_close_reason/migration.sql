-- Job close/cancel reason + timestamps
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "close_reason" TEXT;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "cancel_reason" TEXT;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "closed_at" TIMESTAMPTZ;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "cancelled_at" TIMESTAMPTZ;

-- Door-to-Door enums
DO $$ BEGIN
  CREATE TYPE "D2dMode" AS ENUM ('AIR', 'SEA');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "D2dAirServiceLevel" AS ENUM ('EXPRESS_NFO', 'STANDARD_AIR', 'DEFERRED_CONSOLIDATION');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "D2dBatteryCode" AS ENUM ('NONE', 'PI965', 'PI966', 'PI967');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "D2dSeaLoadType" AS ENUM ('FCL', 'LCL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "d2d_bookings" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "tenant_id" UUID NOT NULL,
  "job_id" UUID NOT NULL,
  "mode" "D2dMode" NOT NULL,
  "shipper_id" UUID,
  "consignee_id" UUID,
  "pickup_address" JSONB,
  "delivery_address" JSONB,
  "incoterms" VARCHAR(10),
  "hs_code" VARCHAR(12),
  "customs_value" DECIMAL(18,4),
  "customs_currency" CHAR(3),
  "clearance_origin" BOOLEAN NOT NULL DEFAULT false,
  "clearance_dest" BOOLEAN NOT NULL DEFAULT false,
  "insurance_required" BOOLEAN NOT NULL DEFAULT false,
  "insurance_notes" TEXT,
  "master_console_job_id" UUID,
  "etd" TIMESTAMPTZ,
  "company_id" UUID,
  "branch_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "created_by" UUID,
  "updated_by" UUID,
  "deleted_at" TIMESTAMPTZ,
  CONSTRAINT "d2d_bookings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "d2d_bookings_job_id_key" ON "d2d_bookings"("job_id");
CREATE INDEX IF NOT EXISTS "d2d_bookings_tenant_id_idx" ON "d2d_bookings"("tenant_id");
CREATE INDEX IF NOT EXISTS "d2d_bookings_tenant_id_mode_idx" ON "d2d_bookings"("tenant_id", "mode");
CREATE INDEX IF NOT EXISTS "d2d_bookings_tenant_id_master_console_job_id_idx" ON "d2d_bookings"("tenant_id", "master_console_job_id");

CREATE TABLE IF NOT EXISTS "d2d_air_details" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "tenant_id" UUID NOT NULL,
  "d2d_booking_id" UUID NOT NULL,
  "origin_airport_id" UUID,
  "dest_airport_id" UUID,
  "origin_airport_code" VARCHAR(10),
  "dest_airport_code" VARCHAR(10),
  "service_level" "D2dAirServiceLevel" NOT NULL DEFAULT 'STANDARD_AIR',
  "pickup_date" DATE,
  "pickup_window" VARCHAR(80),
  "pickup_vehicle" VARCHAR(80),
  "pickup_tail_lift" BOOLEAN NOT NULL DEFAULT false,
  "pickup_no_dock" BOOLEAN NOT NULL DEFAULT false,
  "pickup_screening" BOOLEAN NOT NULL DEFAULT false,
  "delivery_liftgate" BOOLEAN NOT NULL DEFAULT false,
  "delivery_residential" BOOLEAN NOT NULL DEFAULT false,
  "delivery_appointment" BOOLEAN NOT NULL DEFAULT false,
  "delivery_inside" BOOLEAN NOT NULL DEFAULT false,
  "pieces" INTEGER,
  "gross_kg" DECIMAL(12,3),
  "volumetric_kg" DECIMAL(12,3),
  "chargeable_kg" DECIMAL(12,3),
  "known_shipper" BOOLEAN NOT NULL DEFAULT false,
  "battery_code" "D2dBatteryCode" NOT NULL DEFAULT 'NONE',
  "is_dg" BOOLEAN NOT NULL DEFAULT false,
  "dg_un_number" VARCHAR(20),
  "dg_class" VARCHAR(20),
  "dg_packing_group" VARCHAR(10),
  "stackable" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "created_by" UUID,
  "updated_by" UUID,
  "deleted_at" TIMESTAMPTZ,
  CONSTRAINT "d2d_air_details_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "d2d_air_details_d2d_booking_id_key" ON "d2d_air_details"("d2d_booking_id");
CREATE INDEX IF NOT EXISTS "d2d_air_details_tenant_id_idx" ON "d2d_air_details"("tenant_id");

CREATE TABLE IF NOT EXISTS "d2d_air_packages" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "tenant_id" UUID NOT NULL,
  "d2d_air_detail_id" UUID NOT NULL,
  "line_no" INTEGER NOT NULL DEFAULT 0,
  "pieces" INTEGER NOT NULL DEFAULT 1,
  "package_type" VARCHAR(40),
  "length_cm" DECIMAL(10,2),
  "width_cm" DECIMAL(10,2),
  "height_cm" DECIMAL(10,2),
  "gross_wt_per_piece" DECIMAL(12,3),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "deleted_at" TIMESTAMPTZ,
  CONSTRAINT "d2d_air_packages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "d2d_air_packages_tenant_id_d2d_air_detail_id_idx"
  ON "d2d_air_packages"("tenant_id", "d2d_air_detail_id");

CREATE TABLE IF NOT EXISTS "d2d_sea_details" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "tenant_id" UUID NOT NULL,
  "d2d_booking_id" UUID NOT NULL,
  "load_type" "D2dSeaLoadType" NOT NULL DEFAULT 'FCL',
  "pol_port_id" UUID,
  "pod_port_id" UUID,
  "shipping_line_id" UUID,
  "sailing_etd" TIMESTAMPTZ,
  "cargo_cutoff" TIMESTAMPTZ,
  "cargo_ready_from" DATE,
  "cargo_ready_to" DATE,
  "origin_drayage" VARCHAR(80),
  "dest_drayage" VARCHAR(80),
  "volume_cbm" DECIMAL(12,3),
  "gross_kg" DECIMAL(12,3),
  "weight_measure" DECIMAL(12,3),
  "container_count" INTEGER,
  "teu_count" DECIMAL(8,2),
  "is_imdg" BOOLEAN NOT NULL DEFAULT false,
  "imdg_un_number" VARCHAR(20),
  "imdg_class" VARCHAR(20),
  "imdg_flashpoint_c" DECIMAL(8,2),
  "is_oog_overweight" BOOLEAN NOT NULL DEFAULT false,
  "is_ispm15" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "created_by" UUID,
  "updated_by" UUID,
  "deleted_at" TIMESTAMPTZ,
  CONSTRAINT "d2d_sea_details_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "d2d_sea_details_d2d_booking_id_key" ON "d2d_sea_details"("d2d_booking_id");
CREATE INDEX IF NOT EXISTS "d2d_sea_details_tenant_id_idx" ON "d2d_sea_details"("tenant_id");

CREATE TABLE IF NOT EXISTS "d2d_sea_containers" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "tenant_id" UUID NOT NULL,
  "d2d_sea_detail_id" UUID NOT NULL,
  "line_no" INTEGER NOT NULL DEFAULT 0,
  "size_type" VARCHAR(40),
  "quantity" INTEGER NOT NULL DEFAULT 1,
  "estimated_weight_kg" DECIMAL(12,3),
  "reefer_temp_c" DECIMAL(6,2),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "deleted_at" TIMESTAMPTZ,
  CONSTRAINT "d2d_sea_containers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "d2d_sea_containers_tenant_id_d2d_sea_detail_id_idx"
  ON "d2d_sea_containers"("tenant_id", "d2d_sea_detail_id");

CREATE TABLE IF NOT EXISTS "d2d_sea_packages" (
  "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
  "tenant_id" UUID NOT NULL,
  "d2d_sea_detail_id" UUID NOT NULL,
  "line_no" INTEGER NOT NULL DEFAULT 0,
  "packages" INTEGER NOT NULL DEFAULT 1,
  "package_type" VARCHAR(40),
  "length_cm" DECIMAL(10,2),
  "width_cm" DECIMAL(10,2),
  "height_cm" DECIMAL(10,2),
  "gross_weight_kg" DECIMAL(12,3),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "deleted_at" TIMESTAMPTZ,
  CONSTRAINT "d2d_sea_packages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "d2d_sea_packages_tenant_id_d2d_sea_detail_id_idx"
  ON "d2d_sea_packages"("tenant_id", "d2d_sea_detail_id");

DO $$ BEGIN
  ALTER TABLE "d2d_bookings"
    ADD CONSTRAINT "d2d_bookings_job_id_fkey"
    FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "d2d_bookings"
    ADD CONSTRAINT "d2d_bookings_master_console_job_id_fkey"
    FOREIGN KEY ("master_console_job_id") REFERENCES "jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "d2d_air_details"
    ADD CONSTRAINT "d2d_air_details_d2d_booking_id_fkey"
    FOREIGN KEY ("d2d_booking_id") REFERENCES "d2d_bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "d2d_air_packages"
    ADD CONSTRAINT "d2d_air_packages_d2d_air_detail_id_fkey"
    FOREIGN KEY ("d2d_air_detail_id") REFERENCES "d2d_air_details"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "d2d_sea_details"
    ADD CONSTRAINT "d2d_sea_details_d2d_booking_id_fkey"
    FOREIGN KEY ("d2d_booking_id") REFERENCES "d2d_bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "d2d_sea_containers"
    ADD CONSTRAINT "d2d_sea_containers_d2d_sea_detail_id_fkey"
    FOREIGN KEY ("d2d_sea_detail_id") REFERENCES "d2d_sea_details"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "d2d_sea_packages"
    ADD CONSTRAINT "d2d_sea_packages_d2d_sea_detail_id_fkey"
    FOREIGN KEY ("d2d_sea_detail_id") REFERENCES "d2d_sea_details"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
