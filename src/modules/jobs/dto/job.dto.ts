import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { JobType, ServiceScope, CargoCategory } from "@prisma/client";
import { CreatePortDto } from "../../masters/dto/port.dto";
import {
  UpsertD2dAirDetailsDto,
  UpsertD2dSeaDetailsDto,
} from "./d2d-booking.dto";
import { ServiceJobDetailsDto } from "./service-job-details.dto";

const CREATE_JOB_TYPE_VALUES = [
  ...Object.values(JobType),
  "DOOR_TO_DOOR_AIR",
  "DOOR_TO_DOOR_SEA",
];

export class CreateJobDto {
  @ApiProperty({
    description:
      "Core JobType, or FE aliases DOOR_TO_DOOR_AIR / DOOR_TO_DOOR_SEA (mapped to AIR_EXPORT / SEA_*_EXPORT). " +
      "SERVICE_JOB does not require ports, ETD/ETA, or containers.",
  })
  @IsIn(CREATE_JOB_TYPE_VALUES)
  job_type!: JobType | "DOOR_TO_DOOR_AIR" | "DOOR_TO_DOOR_SEA";

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  company_id?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  branch_id?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  department_id?: string;

  @ApiPropertyOptional({
    format: "uuid",
    description: "Set to create this as a HOUSE job under a master.",
  })
  @IsOptional()
  @IsUUID()
  parent_job_id?: string;

  @ApiPropertyOptional({
    description:
      "Mark as consolidation master (Sea LCL). Cannot combine with parent_job_id.",
  })
  @IsOptional()
  @IsBoolean()
  is_consolidation?: boolean;

  @ApiProperty({ format: "uuid", description: "Shipper (Party)." })
  @IsUUID()
  shipper_id!: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  consignee_id?: string;

  @ApiPropertyOptional({
    format: "uuid",
    description: "Bill-to party for portal ownership / invoicing context.",
  })
  @IsOptional()
  @IsUUID()
  billing_party_id?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  agent_id?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  salesperson_id?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  ops_user_id?: string;

  @ApiPropertyOptional({
    format: "uuid",
    description: "Existing origin port id (or use create_origin_port).",
  })
  @ValidateIf((o: CreateJobDto) => !o.create_origin_port)
  @IsOptional()
  @IsUUID()
  origin_port_id?: string;

  @ApiPropertyOptional({
    type: () => CreatePortDto,
    description: "Inline-create origin port when missing from masters.",
  })
  @ValidateIf((o: CreateJobDto) => !o.origin_port_id)
  @IsOptional()
  @ValidateNested()
  @Type(() => CreatePortDto)
  create_origin_port?: CreatePortDto;

  @ApiPropertyOptional({
    format: "uuid",
    description: "Existing dest port id (or use create_dest_port).",
  })
  @ValidateIf((o: CreateJobDto) => !o.create_dest_port)
  @IsOptional()
  @IsUUID()
  dest_port_id?: string;

  @ApiPropertyOptional({
    type: () => CreatePortDto,
    description: "Inline-create destination port when missing from masters.",
  })
  @ValidateIf((o: CreateJobDto) => !o.dest_port_id)
  @IsOptional()
  @ValidateNested()
  @Type(() => CreatePortDto)
  create_dest_port?: CreatePortDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  commodity?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(4, 12)
  hs_code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  gross_weight?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  chargeable_weight?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  volume_cbm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  pieces?: number;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  container_type_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  container_count?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  incoterms?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  is_dg?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dg_class?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  customer_remarks?: string;

  @ApiPropertyOptional({
    description: "Customer PO / booking reference number (esp. SERVICE_JOB).",
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  client_reference_no?: string;

  @ApiPropertyOptional({
    description: "Reference type e.g. PO_NUMBER",
    maxLength: 40,
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  client_reference_type?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  etd?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  eta?: string;

  @ApiPropertyOptional({
    enum: ServiceScope,
    description: "DOOR_TO_DOOR | DOOR_TO_PORT | PORT_TO_DOOR | PORT_TO_PORT",
  })
  @IsOptional()
  @IsEnum(ServiceScope)
  service_scope?: ServiceScope;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  origin_door_address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dest_door_address?: string;

  @ApiPropertyOptional({ enum: CargoCategory })
  @IsOptional()
  @IsEnum(CargoCategory)
  cargo_category?: CargoCategory;

  @ApiPropertyOptional({
    description: "PortNet reference number (documentation)",
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  portnet_ref_no?: string;

  @ApiPropertyOptional({
    description: "Sea D2D load type when job_type is DOOR_TO_DOOR_SEA (FCL|LCL).",
  })
  @IsOptional()
  @IsIn(["FCL", "LCL", "fcl", "lcl"])
  load_type?: string;

  @ApiPropertyOptional({ type: () => UpsertD2dAirDetailsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpsertD2dAirDetailsDto)
  d2d_air_details?: UpsertD2dAirDetailsDto;

  @ApiPropertyOptional({ type: () => UpsertD2dSeaDetailsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpsertD2dSeaDetailsDto)
  d2d_sea_details?: UpsertD2dSeaDetailsDto;

  @ApiPropertyOptional({
    type: () => ServiceJobDetailsDto,
    description:
      "Nested SERVICE_JOB operational details (category + cargo helpers). Ports/ETD not required.",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ServiceJobDetailsDto)
  service_job_details?: ServiceJobDetailsDto;
}

export class UpdateJobDto extends PartialType(CreateJobDto) {}

export class ScanJobBarcodeDto {
  @ApiProperty()
  @IsString()
  barcode!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}
