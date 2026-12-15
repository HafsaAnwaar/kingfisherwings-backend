import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsArray,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from "class-validator";

export const SERVICE_JOB_CATEGORIES = [
  "CUSTOMS_CLEARANCE_ONLY",
  "LOCAL_TRANSPORT_HAULAGE",
  "WAREHOUSING_VAS",
  "DOCUMENTATION_INSPECTION_FUMIGATION",
] as const;

export type ServiceJobCategory = (typeof SERVICE_JOB_CATEGORIES)[number];

export const SERVICE_JOB_PACKAGE_TYPES = [
  "CARTONS",
  "PALLETS",
  "CONTAINERS",
  "LOOSE",
] as const;

export const SERVICE_JOB_CLEARANCE_TYPES = [
  "IMPORT_CLEARANCE",
  "EXPORT_CLEARANCE",
  "TRANSIT_BONDED",
] as const;

export const SERVICE_JOB_WAREHOUSE_TASKS = [
  "PALLETIZING",
  "SHRINK_WRAPPING",
  "LABELING_BARCODING",
  "RE_PACKING",
  "CROSS_DOCKING",
  "LOADING_UNLOADING_LABOR",
] as const;

/**
 * Nested SERVICE_JOB details. Shared fields map to columns;
 * category-specific fields are stored in `payload` JSON.
 */
export class ServiceJobDetailsDto {
  @ApiPropertyOptional({ enum: SERVICE_JOB_CATEGORIES })
  @IsOptional()
  @IsIn([...SERVICE_JOB_CATEGORIES])
  service_category?: ServiceJobCategory;

  @ApiPropertyOptional({ description: "Service job operational date" })
  @IsOptional()
  @IsDateString()
  job_date?: string;

  @ApiPropertyOptional({
    format: "uuid",
    description: "Optional linked Air/Sea/D2D freight job",
  })
  @IsOptional()
  @IsUUID()
  linked_freight_job_id?: string;

  @ApiPropertyOptional({ enum: SERVICE_JOB_PACKAGE_TYPES })
  @IsOptional()
  @IsIn([...SERVICE_JOB_PACKAGE_TYPES])
  package_type?: (typeof SERVICE_JOB_PACKAGE_TYPES)[number];

  // —— CUSTOMS_CLEARANCE_ONLY ——
  @ApiPropertyOptional({ enum: SERVICE_JOB_CLEARANCE_TYPES })
  @IsOptional()
  @IsIn([...SERVICE_JOB_CLEARANCE_TYPES])
  clearance_type?: (typeof SERVICE_JOB_CLEARANCE_TYPES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  port_location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  carrier_document_ref?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  customs_gd_number?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  gd_filing_date?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  clearance_date?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  clearing_agent_vendor_id?: string;

  // —— LOCAL_TRANSPORT_HAULAGE ——
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  pickup_address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  pickup_city?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  pickup_contact?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dropoff_address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  dropoff_city?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  dropoff_contact?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  vehicle_type?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  container_numbers?: string[];

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  transporter_vendor_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  vehicle_reg_no?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  driver_contact?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  pickup_date?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  delivery_date?: string;

  // —— WAREHOUSING_VAS ——
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  warehouse_facility?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  storage_in_date?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expected_out_date?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  space_volume?: string;

  @ApiPropertyOptional({ enum: ["CBM", "SQ_FT", "PALLET_POSITIONS"] })
  @IsOptional()
  @IsIn(["CBM", "SQ_FT", "PALLET_POSITIONS"])
  space_unit?: "CBM" | "SQ_FT" | "PALLET_POSITIONS";

  @ApiPropertyOptional({
    type: [String],
    enum: SERVICE_JOB_WAREHOUSE_TASKS,
    isArray: true,
  })
  @IsOptional()
  @IsArray()
  @IsIn([...SERVICE_JOB_WAREHOUSE_TASKS], { each: true })
  warehouse_tasks?: (typeof SERVICE_JOB_WAREHOUSE_TASKS)[number][];

  // —— DOCUMENTATION_INSPECTION_FUMIGATION ——
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  document_certificate_type?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  issuing_authority?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  issuing_vendor_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  certificate_reference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  submission_date?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  issue_date?: string;
}

/** Split shared columns vs category payload for Prisma write. */
export function splitServiceJobDetails(dto: ServiceJobDetailsDto): {
  service_category?: string | null;
  job_date?: Date | null;
  linked_freight_job_id?: string | null;
  package_type?: string | null;
  payload: Record<string, unknown>;
} {
  const {
    service_category,
    job_date,
    linked_freight_job_id,
    package_type,
    ...rest
  } = dto;

  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined) payload[key] = value;
  }

  return {
    service_category: service_category ?? null,
    job_date: job_date ? new Date(job_date) : null,
    linked_freight_job_id: linked_freight_job_id ?? null,
    package_type: package_type ?? null,
    payload,
  };
}

/** Flatten DB row + payload for API responses. */
export function flattenServiceJobDetails(row: {
  service_category?: string | null;
  job_date?: Date | null;
  linked_freight_job_id?: string | null;
  package_type?: string | null;
  payload?: unknown;
  [key: string]: unknown;
}): Record<string, unknown> {
  const payload =
    row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
      ? (row.payload as Record<string, unknown>)
      : {};
  return {
    service_category: row.service_category ?? null,
    job_date: row.job_date ?? null,
    linked_freight_job_id: row.linked_freight_job_id ?? null,
    package_type: row.package_type ?? null,
    ...payload,
  };
}
