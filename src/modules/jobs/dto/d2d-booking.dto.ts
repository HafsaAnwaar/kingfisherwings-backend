import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import {
  D2dAirServiceLevel,
  D2dBatteryCode,
  D2dSeaLoadType,
} from "@prisma/client";

export class D2dAirPackageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  line_no?: number;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  pieces?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  package_type?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  length_cm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  width_cm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  height_cm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  gross_wt_per_piece?: number;
}

export class UpsertD2dAirDetailsDto {
  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  origin_airport_id?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  dest_airport_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  origin_airport_code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  dest_airport_code?: string;

  @ApiPropertyOptional({ enum: D2dAirServiceLevel })
  @IsOptional()
  @IsEnum(D2dAirServiceLevel)
  service_level?: D2dAirServiceLevel;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  pickup_date?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  pickup_window?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  pickup_vehicle?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  pickup_tail_lift?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  pickup_no_dock?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  pickup_screening?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  delivery_liftgate?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  delivery_residential?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  delivery_appointment?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  delivery_inside?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  pieces?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  gross_kg?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  volumetric_kg?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  chargeable_kg?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  known_shipper?: boolean;

  @ApiPropertyOptional({ enum: D2dBatteryCode })
  @IsOptional()
  @IsEnum(D2dBatteryCode)
  battery_code?: D2dBatteryCode;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_dg?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  dg_un_number?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  dg_class?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  dg_packing_group?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  stackable?: boolean;

  /** Shared booking fields (optional on nested create / PUT). */
  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  pickup_address?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  delivery_address?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  incoterms?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(12)
  hs_code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  customs_value?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(3)
  customs_currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  clearance_origin?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  clearance_dest?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  insurance_required?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  insurance_notes?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  master_console_job_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  etd?: string;

  @ApiPropertyOptional({ type: [D2dAirPackageDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => D2dAirPackageDto)
  packages?: D2dAirPackageDto[];
}

export class D2dSeaContainerDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  line_no?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  size_type?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  quantity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  estimated_weight_kg?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  reefer_temp_c?: number;
}

export class D2dSeaPackageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  line_no?: number;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  packages?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  package_type?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  length_cm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  width_cm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  height_cm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  gross_weight_kg?: number;
}

export class UpsertD2dSeaDetailsDto {
  @ApiProperty({ enum: D2dSeaLoadType })
  @IsOptional()
  @IsEnum(D2dSeaLoadType)
  load_type?: D2dSeaLoadType;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  pol_port_id?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  pod_port_id?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  shipping_line_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  sailing_etd?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  cargo_cutoff?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  cargo_ready_from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  cargo_ready_to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  origin_drayage?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  dest_drayage?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  volume_cbm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  gross_kg?: number;

  @ApiPropertyOptional({ description: "W/M (weight or measure)" })
  @IsOptional()
  @IsNumber()
  weight_measure?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  container_count?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  teu_count?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_imdg?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  imdg_un_number?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  imdg_class?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  imdg_flashpoint_c?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_oog_overweight?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_ispm15?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  pickup_address?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  delivery_address?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  incoterms?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(12)
  hs_code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  customs_value?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(3)
  customs_currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  clearance_origin?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  clearance_dest?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  insurance_required?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  insurance_notes?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  master_console_job_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  etd?: string;

  @ApiPropertyOptional({ type: [D2dSeaContainerDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => D2dSeaContainerDto)
  containers?: D2dSeaContainerDto[];

  @ApiPropertyOptional({ type: [D2dSeaPackageDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => D2dSeaPackageDto)
  packages?: D2dSeaPackageDto[];
}
