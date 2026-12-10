import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  D2dMode,
  D2dSeaLoadType,
  JobType,
  Prisma,
  ServiceScope,
} from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import {
  UpsertD2dAirDetailsDto,
  UpsertD2dSeaDetailsDto,
} from "./dto/d2d-booking.dto";
import { assertJobNotClosed } from "./utils/job-mutability.util";

export const D2D_TAG = "door_to_door";
export const D2D_FCL_TAG = "d2d_fcl";
export const D2D_LCL_TAG = "d2d_lcl";

const AIR_TYPES: JobType[] = ["AIR_EXPORT", "AIR_IMPORT"];
const SEA_TYPES: JobType[] = [
  "SEA_FCL_EXPORT",
  "SEA_FCL_IMPORT",
  "SEA_LCL_EXPORT",
  "SEA_LCL_IMPORT",
];

export type NormalizedD2dCreate = {
  jobType: JobType;
  isD2d: boolean;
  mode: D2dMode | null;
  tags: string[];
  serviceScope: ServiceScope | undefined;
  numberSegment: string | null;
};

@Injectable()
export class D2dBookingService {
  constructor(private readonly prisma: PrismaService) {}

  /** Map FE aliases + detect D2D from tags / nested payload. */
  static normalizeCreateInput(input: {
    job_type: string;
    tags?: string[] | null;
    service_scope?: ServiceScope;
    d2d_air_details?: unknown;
    d2d_sea_details?: unknown;
    load_type?: string;
  }): NormalizedD2dCreate {
    const rawType = String(input.job_type ?? "").trim().toUpperCase();
    const tagsIn = [...(input.tags ?? [])].map((t) => String(t).trim()).filter(Boolean);
    const hasNestedAir = !!input.d2d_air_details;
    const hasNestedSea = !!input.d2d_sea_details;
    const tagged = tagsIn.includes(D2D_TAG);
    const aliasAir = rawType === "DOOR_TO_DOOR_AIR";
    const aliasSea = rawType === "DOOR_TO_DOOR_SEA";

    let jobType: JobType;
    let mode: D2dMode | null = null;
    let isD2d = tagged || hasNestedAir || hasNestedSea || aliasAir || aliasSea;

    if (aliasAir || (hasNestedAir && !hasNestedSea && !aliasSea)) {
      jobType = "AIR_EXPORT";
      mode = "AIR";
      isD2d = true;
    } else if (aliasSea || hasNestedSea) {
      const load =
        input.load_type ??
        (input.d2d_sea_details as { load_type?: string } | undefined)?.load_type;
      const isLcl = String(load ?? "").toUpperCase() === "LCL";
      jobType = isLcl ? "SEA_LCL_EXPORT" : "SEA_FCL_EXPORT";
      mode = "SEA";
      isD2d = true;
    } else if (Object.values(JobType).includes(rawType as JobType)) {
      jobType = rawType as JobType;
      if (isD2d) {
        if (AIR_TYPES.includes(jobType)) mode = "AIR";
        else if (SEA_TYPES.includes(jobType)) mode = "SEA";
        else {
          throw new BadRequestException(
            "door_to_door tag / d2d details only apply to Air or Sea export jobs.",
          );
        }
      }
    } else {
      throw new BadRequestException(`Unknown job_type: ${input.job_type}`);
    }

    const tags = [...tagsIn];
    if (isD2d) {
      if (!tags.includes(D2D_TAG)) tags.push(D2D_TAG);
      if (mode === "SEA") {
        const isLcl = jobType === "SEA_LCL_EXPORT" || jobType === "SEA_LCL_IMPORT";
        const add = isLcl ? D2D_LCL_TAG : D2D_FCL_TAG;
        const drop = isLcl ? D2D_FCL_TAG : D2D_LCL_TAG;
        if (!tags.includes(add)) tags.push(add);
        const cleaned = tags.filter((t) => t !== drop);
        tags.length = 0;
        tags.push(...cleaned);
      }
    }

    const numberSegment = isD2d ? (mode === "AIR" ? "DDA" : "DDS") : null;
    const serviceScope = isD2d
      ? ServiceScope.DOOR_TO_DOOR
      : input.service_scope;

    return {
      jobType,
      isD2d,
      mode,
      tags: [...new Set(tags)],
      serviceScope,
      numberSegment,
    };
  }

  async getAirDetails(tenantId: string, jobId: string) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await this.requireJob(tx, tenantId, jobId);
      this.assertAirJob(job);
      const booking = await tx.d2dBooking.findFirst({
        where: { job_id: jobId, tenant_id: tenantId, deleted_at: null },
        include: {
          air_detail: {
            include: {
              packages: {
                where: { deleted_at: null },
                orderBy: { line_no: "asc" },
              },
            },
          },
        },
      });
      if (!booking?.air_detail) {
        throw new NotFoundException("D2D air details not found for this job.");
      }
      return { success: true, data: { booking, air: booking.air_detail } };
    });
  }

  async getSeaDetails(tenantId: string, jobId: string) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await this.requireJob(tx, tenantId, jobId);
      this.assertSeaJob(job);
      const booking = await tx.d2dBooking.findFirst({
        where: { job_id: jobId, tenant_id: tenantId, deleted_at: null },
        include: {
          sea_detail: {
            include: {
              containers: {
                where: { deleted_at: null },
                orderBy: { line_no: "asc" },
              },
              packages: {
                where: { deleted_at: null },
                orderBy: { line_no: "asc" },
              },
            },
          },
        },
      });
      if (!booking?.sea_detail) {
        throw new NotFoundException("D2D sea details not found for this job.");
      }
      return { success: true, data: { booking, sea: booking.sea_detail } };
    });
  }

  async putAirDetails(
    tenantId: string,
    jobId: string,
    dto: UpsertD2dAirDetailsDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await this.requireJob(tx, tenantId, jobId);
      assertJobNotClosed(job.status);
      this.assertAirJob(job);
      await this.ensureD2dJobFlags(tx, job, "AIR", actorId);
      const booking = await this.upsertBooking(tx, tenantId, job, "AIR", dto, actorId);
      const air = await this.upsertAirDetail(tx, tenantId, booking.id, dto, actorId);
      return { success: true, data: { booking_id: booking.id, air } };
    });
  }

  async putSeaDetails(
    tenantId: string,
    jobId: string,
    dto: UpsertD2dSeaDetailsDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await this.requireJob(tx, tenantId, jobId);
      assertJobNotClosed(job.status);
      this.assertSeaJob(job);
      await this.ensureD2dJobFlags(tx, job, "SEA", actorId, dto.load_type);
      const booking = await this.upsertBooking(tx, tenantId, job, "SEA", dto, actorId);
      const sea = await this.upsertSeaDetail(tx, tenantId, booking.id, dto, actorId);
      return { success: true, data: { booking_id: booking.id, sea } };
    });
  }

  /** Called from JobsService.create inside an open tenant tx. */
  async seedFromCreateTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    job: {
      id: string;
      job_type: JobType;
      shipper_id: string | null;
      consignee_id: string | null;
      company_id: string | null;
      branch_id: string | null;
      etd: Date | null;
    },
    mode: D2dMode,
    airDto?: UpsertD2dAirDetailsDto | null,
    seaDto?: UpsertD2dSeaDetailsDto | null,
    actorId?: string,
  ) {
    const booking = await this.upsertBooking(
      tx,
      tenantId,
      job,
      mode,
      airDto ?? seaDto ?? {},
      actorId,
    );
    if (mode === "AIR" && airDto) {
      await this.upsertAirDetail(tx, tenantId, booking.id, airDto, actorId);
    }
    if (mode === "SEA" && seaDto) {
      await this.upsertSeaDetail(tx, tenantId, booking.id, seaDto, actorId);
    }
    return booking;
  }

  private async requireJob(
    tx: Prisma.TransactionClient,
    tenantId: string,
    jobId: string,
  ) {
    const job = await tx.job.findFirst({
      where: { id: jobId, tenant_id: tenantId, deleted_at: null },
    });
    if (!job) throw new NotFoundException("Job not found.");
    return job;
  }

  private assertAirJob(job: { job_type: JobType; tags: string[] }) {
    if (!AIR_TYPES.includes(job.job_type) && !job.tags?.includes(D2D_TAG)) {
      throw new BadRequestException("D2D air details require an Air job.");
    }
    if (!AIR_TYPES.includes(job.job_type)) {
      throw new BadRequestException("D2D air details require an Air job type.");
    }
  }

  private assertSeaJob(job: { job_type: JobType }) {
    if (!SEA_TYPES.includes(job.job_type)) {
      throw new BadRequestException("D2D sea details require a Sea FCL/LCL job.");
    }
  }

  private async ensureD2dJobFlags(
    tx: Prisma.TransactionClient,
    job: {
      id: string;
      tags: string[];
      service_scope: ServiceScope | null;
      job_type: JobType;
    },
    mode: D2dMode,
    actorId?: string,
    loadType?: D2dSeaLoadType,
  ) {
    const tags = [...(job.tags ?? [])];
    if (!tags.includes(D2D_TAG)) tags.push(D2D_TAG);
    if (mode === "SEA") {
      const isLcl =
        loadType === "LCL" ||
        job.job_type === "SEA_LCL_EXPORT" ||
        job.job_type === "SEA_LCL_IMPORT";
      const add = isLcl ? D2D_LCL_TAG : D2D_FCL_TAG;
      const drop = isLcl ? D2D_FCL_TAG : D2D_LCL_TAG;
      if (!tags.includes(add)) tags.push(add);
      const next = [...new Set(tags.filter((t) => t !== drop))];
      tags.length = 0;
      tags.push(...next);
    }
    await tx.job.update({
      where: { id: job.id },
      data: {
        tags: [...new Set(tags)],
        service_scope: ServiceScope.DOOR_TO_DOOR,
        updated_by: actorId,
      },
    });
  }

  private async upsertBooking(
    tx: Prisma.TransactionClient,
    tenantId: string,
    job: {
      id: string;
      shipper_id?: string | null;
      consignee_id?: string | null;
      company_id?: string | null;
      branch_id?: string | null;
      etd?: Date | null;
    },
    mode: D2dMode,
    dto: {
      pickup_address?: Record<string, unknown>;
      delivery_address?: Record<string, unknown>;
      incoterms?: string;
      hs_code?: string;
      customs_value?: number;
      customs_currency?: string;
      clearance_origin?: boolean;
      clearance_dest?: boolean;
      insurance_required?: boolean;
      insurance_notes?: string;
      master_console_job_id?: string;
      etd?: string;
    },
    actorId?: string,
  ) {
    const shared = {
      mode,
      shipper_id: job.shipper_id ?? null,
      consignee_id: job.consignee_id ?? null,
      company_id: job.company_id ?? null,
      branch_id: job.branch_id ?? null,
      pickup_address:
        dto.pickup_address !== undefined
          ? (dto.pickup_address as Prisma.InputJsonValue)
          : undefined,
      delivery_address:
        dto.delivery_address !== undefined
          ? (dto.delivery_address as Prisma.InputJsonValue)
          : undefined,
      incoterms: dto.incoterms,
      hs_code: dto.hs_code,
      customs_value: dto.customs_value,
      customs_currency: dto.customs_currency,
      clearance_origin: dto.clearance_origin,
      clearance_dest: dto.clearance_dest,
      insurance_required: dto.insurance_required,
      insurance_notes: dto.insurance_notes,
      master_console_job_id: dto.master_console_job_id,
      etd: dto.etd ? new Date(dto.etd) : (job.etd ?? undefined),
      updated_by: actorId,
      deleted_at: null,
    };

    const existing = await tx.d2dBooking.findFirst({
      where: { job_id: job.id, tenant_id: tenantId },
    });
    if (existing) {
      return tx.d2dBooking.update({
        where: { id: existing.id },
        data: {
          ...shared,
          pickup_address:
            dto.pickup_address !== undefined
              ? (dto.pickup_address as Prisma.InputJsonValue)
              : existing.pickup_address ?? undefined,
          delivery_address:
            dto.delivery_address !== undefined
              ? (dto.delivery_address as Prisma.InputJsonValue)
              : existing.delivery_address ?? undefined,
        },
      });
    }
    return tx.d2dBooking.create({
      data: {
        tenant_id: tenantId,
        job_id: job.id,
        mode,
        shipper_id: job.shipper_id ?? null,
        consignee_id: job.consignee_id ?? null,
        company_id: job.company_id ?? null,
        branch_id: job.branch_id ?? null,
        pickup_address: (dto.pickup_address ??
          Prisma.JsonNull) as Prisma.InputJsonValue,
        delivery_address: (dto.delivery_address ??
          Prisma.JsonNull) as Prisma.InputJsonValue,
        incoterms: dto.incoterms,
        hs_code: dto.hs_code,
        customs_value: dto.customs_value,
        customs_currency: dto.customs_currency,
        clearance_origin: dto.clearance_origin ?? false,
        clearance_dest: dto.clearance_dest ?? false,
        insurance_required: dto.insurance_required ?? false,
        insurance_notes: dto.insurance_notes,
        master_console_job_id: dto.master_console_job_id,
        etd: dto.etd ? new Date(dto.etd) : (job.etd ?? null),
        created_by: actorId,
        updated_by: actorId,
      },
    });
  }

  private async upsertAirDetail(
    tx: Prisma.TransactionClient,
    tenantId: string,
    bookingId: string,
    dto: UpsertD2dAirDetailsDto,
    actorId?: string,
  ) {
    const data = {
      origin_airport_id: dto.origin_airport_id,
      dest_airport_id: dto.dest_airport_id,
      origin_airport_code: dto.origin_airport_code,
      dest_airport_code: dto.dest_airport_code,
      service_level: dto.service_level,
      pickup_date: dto.pickup_date ? new Date(dto.pickup_date) : undefined,
      pickup_window: dto.pickup_window,
      pickup_vehicle: dto.pickup_vehicle,
      pickup_tail_lift: dto.pickup_tail_lift,
      pickup_no_dock: dto.pickup_no_dock,
      pickup_screening: dto.pickup_screening,
      delivery_liftgate: dto.delivery_liftgate,
      delivery_residential: dto.delivery_residential,
      delivery_appointment: dto.delivery_appointment,
      delivery_inside: dto.delivery_inside,
      pieces: dto.pieces,
      gross_kg: dto.gross_kg,
      volumetric_kg: dto.volumetric_kg,
      chargeable_kg: dto.chargeable_kg,
      known_shipper: dto.known_shipper,
      battery_code: dto.battery_code,
      is_dg: dto.is_dg,
      dg_un_number: dto.dg_un_number,
      dg_class: dto.dg_class,
      dg_packing_group: dto.dg_packing_group,
      stackable: dto.stackable,
      updated_by: actorId,
      deleted_at: null,
    };

    const existing = await tx.d2dAirDetail.findFirst({
      where: { d2d_booking_id: bookingId, tenant_id: tenantId },
    });

    const air = existing
      ? await tx.d2dAirDetail.update({ where: { id: existing.id }, data })
      : await tx.d2dAirDetail.create({
          data: {
            tenant_id: tenantId,
            d2d_booking_id: bookingId,
            ...data,
            pickup_tail_lift: dto.pickup_tail_lift ?? false,
            pickup_no_dock: dto.pickup_no_dock ?? false,
            pickup_screening: dto.pickup_screening ?? false,
            delivery_liftgate: dto.delivery_liftgate ?? false,
            delivery_residential: dto.delivery_residential ?? false,
            delivery_appointment: dto.delivery_appointment ?? false,
            delivery_inside: dto.delivery_inside ?? false,
            known_shipper: dto.known_shipper ?? false,
            is_dg: dto.is_dg ?? false,
            stackable: dto.stackable ?? true,
            created_by: actorId,
          },
        });

    if (dto.packages) {
      await tx.d2dAirPackage.updateMany({
        where: { d2d_air_detail_id: air.id, tenant_id: tenantId, deleted_at: null },
        data: { deleted_at: new Date() },
      });
      if (dto.packages.length) {
        await tx.d2dAirPackage.createMany({
          data: dto.packages.map((p, i) => ({
            tenant_id: tenantId,
            d2d_air_detail_id: air.id,
            line_no: p.line_no ?? i,
            pieces: p.pieces ?? 1,
            package_type: p.package_type,
            length_cm: p.length_cm,
            width_cm: p.width_cm,
            height_cm: p.height_cm,
            gross_wt_per_piece: p.gross_wt_per_piece,
          })),
        });
      }
    }

    return tx.d2dAirDetail.findFirst({
      where: { id: air.id },
      include: {
        packages: { where: { deleted_at: null }, orderBy: { line_no: "asc" } },
      },
    });
  }

  private async upsertSeaDetail(
    tx: Prisma.TransactionClient,
    tenantId: string,
    bookingId: string,
    dto: UpsertD2dSeaDetailsDto,
    actorId?: string,
  ) {
    const data = {
      load_type: dto.load_type,
      pol_port_id: dto.pol_port_id,
      pod_port_id: dto.pod_port_id,
      shipping_line_id: dto.shipping_line_id,
      sailing_etd: dto.sailing_etd ? new Date(dto.sailing_etd) : undefined,
      cargo_cutoff: dto.cargo_cutoff ? new Date(dto.cargo_cutoff) : undefined,
      cargo_ready_from: dto.cargo_ready_from
        ? new Date(dto.cargo_ready_from)
        : undefined,
      cargo_ready_to: dto.cargo_ready_to
        ? new Date(dto.cargo_ready_to)
        : undefined,
      origin_drayage: dto.origin_drayage,
      dest_drayage: dto.dest_drayage,
      volume_cbm: dto.volume_cbm,
      gross_kg: dto.gross_kg,
      weight_measure: dto.weight_measure,
      container_count: dto.container_count,
      teu_count: dto.teu_count,
      is_imdg: dto.is_imdg,
      imdg_un_number: dto.imdg_un_number,
      imdg_class: dto.imdg_class,
      imdg_flashpoint_c: dto.imdg_flashpoint_c,
      is_oog_overweight: dto.is_oog_overweight,
      is_ispm15: dto.is_ispm15,
      updated_by: actorId,
      deleted_at: null,
    };

    const existing = await tx.d2dSeaDetail.findFirst({
      where: { d2d_booking_id: bookingId, tenant_id: tenantId },
    });

    const sea = existing
      ? await tx.d2dSeaDetail.update({ where: { id: existing.id }, data })
      : await tx.d2dSeaDetail.create({
          data: {
            tenant_id: tenantId,
            d2d_booking_id: bookingId,
            ...data,
            load_type: dto.load_type ?? "FCL",
            is_imdg: dto.is_imdg ?? false,
            is_oog_overweight: dto.is_oog_overweight ?? false,
            is_ispm15: dto.is_ispm15 ?? false,
            created_by: actorId,
          },
        });

    if (dto.containers) {
      await tx.d2dSeaContainer.updateMany({
        where: {
          d2d_sea_detail_id: sea.id,
          tenant_id: tenantId,
          deleted_at: null,
        },
        data: { deleted_at: new Date() },
      });
      if (dto.containers.length) {
        await tx.d2dSeaContainer.createMany({
          data: dto.containers.map((c, i) => ({
            tenant_id: tenantId,
            d2d_sea_detail_id: sea.id,
            line_no: c.line_no ?? i,
            size_type: c.size_type,
            quantity: c.quantity ?? 1,
            estimated_weight_kg: c.estimated_weight_kg,
            reefer_temp_c: c.reefer_temp_c,
          })),
        });
      }
    }

    if (dto.packages) {
      await tx.d2dSeaPackage.updateMany({
        where: {
          d2d_sea_detail_id: sea.id,
          tenant_id: tenantId,
          deleted_at: null,
        },
        data: { deleted_at: new Date() },
      });
      if (dto.packages.length) {
        await tx.d2dSeaPackage.createMany({
          data: dto.packages.map((p, i) => ({
            tenant_id: tenantId,
            d2d_sea_detail_id: sea.id,
            line_no: p.line_no ?? i,
            packages: p.packages ?? 1,
            package_type: p.package_type,
            length_cm: p.length_cm,
            width_cm: p.width_cm,
            height_cm: p.height_cm,
            gross_weight_kg: p.gross_weight_kg,
          })),
        });
      }
    }

    return tx.d2dSeaDetail.findFirst({
      where: { id: sea.id },
      include: {
        containers: {
          where: { deleted_at: null },
          orderBy: { line_no: "asc" },
        },
        packages: { where: { deleted_at: null }, orderBy: { line_no: "asc" } },
      },
    });
  }
}
