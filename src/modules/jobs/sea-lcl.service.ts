import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { JobType, Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { AttachLclHouseDto } from "./dto/sea-lcl.dto";

const LCL_TYPES: JobType[] = ["SEA_LCL_EXPORT", "SEA_LCL_IMPORT"];

@Injectable()
export class SeaLclService {
  constructor(private readonly prisma: PrismaService) {}

  async getConsolidation(tenantId: string, masterJobId: string) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const master = await this.getLclMasterOrThrow(tx, tenantId, masterJobId);
      const houses = await tx.job.findMany({
        where: {
          tenant_id: tenantId,
          parent_job_id: masterJobId,
          deleted_at: null,
          is_sub_job: false,
        },
        include: {
          cargo_lines: { where: { deleted_at: null } },
          sea_lcl_details: true,
        },
        orderBy: { created_at: "asc" },
      });

      const totals = houses.reduce(
        (acc, h) => {
          acc.house_count += 1;
          acc.gross_weight += Number(h.gross_weight ?? 0);
          acc.chargeable_weight += Number(h.chargeable_weight ?? 0);
          acc.volume_cbm += Number(h.volume_cbm ?? 0);
          acc.pieces += Number(h.pieces ?? 0);
          acc.cargo_lines += h.cargo_lines.length;
          return acc;
        },
        {
          house_count: 0,
          gross_weight: 0,
          chargeable_weight: 0,
          volume_cbm: 0,
          pieces: 0,
          cargo_lines: 0,
        },
      );

      const capacityCbm = await this.resolveMasterCapacityCbm(
        tx,
        tenantId,
        masterJobId,
      );
      const utilizationPct =
        capacityCbm > 0
          ? Math.round((totals.volume_cbm / capacityCbm) * 1000) / 10
          : null;
      const warnings: string[] = [];
      if (capacityCbm > 0 && totals.volume_cbm > capacityCbm) {
        warnings.push(
          `House CBM (${totals.volume_cbm.toFixed(3)}) exceeds master capacity (${capacityCbm.toFixed(3)}) — utilization ${utilizationPct}%.`,
        );
      }

      const milestones = await tx.jobMilestone.findMany({
        where: {
          tenant_id: tenantId,
          job_id: masterJobId,
          deleted_at: null,
        },
        orderBy: { created_at: "asc" },
        select: {
          milestone: true,
          planned_date: true,
          actual_date: true,
          completed_at: true,
        },
      });

      return {
        master_job_id: master.id,
        master_job_number: master.job_number,
        job_type: master.job_type,
        is_consolidation: master.is_consolidation,
        consolidation_number:
          master.sea_lcl_details?.consolidation_number ?? null,
        cfs_warehouse_id: master.sea_lcl_details?.cfs_warehouse_id ?? null,
        capacity_cbm: capacityCbm > 0 ? capacityCbm : null,
        utilization_pct: utilizationPct,
        warnings,
        milestones,
        totals: {
          ...totals,
          gross_weight: Math.round(totals.gross_weight * 1000) / 1000,
          chargeable_weight: Math.round(totals.chargeable_weight * 1000) / 1000,
          volume_cbm: Math.round(totals.volume_cbm * 1000) / 1000,
        },
        house_jobs: houses.map((h) => ({
          id: h.id,
          job_number: h.job_number,
          status: h.status,
          shipper_id: h.shipper_id,
          consignee_id: h.consignee_id,
          gross_weight: h.gross_weight,
          chargeable_weight: h.chargeable_weight,
          volume_cbm: h.volume_cbm,
          pieces: h.pieces,
          hbl_number: h.sea_lcl_details?.hbl_number ?? null,
          cargo_line_count: h.cargo_lines.length,
        })),
      };
    });
  }

  async attachHouse(
    tenantId: string,
    masterJobId: string,
    dto: AttachLclHouseDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const master = await this.getLclMasterOrThrow(tx, tenantId, masterJobId);

      if (dto.house_job_id === masterJobId) {
        throw new BadRequestException("A job cannot be attached to itself.");
      }

      const house = await tx.job.findFirst({
        where: { id: dto.house_job_id, tenant_id: tenantId, deleted_at: null },
      });

      if (!house) {
        throw new NotFoundException("House job not found.");
      }

      if (house.is_sub_job) {
        throw new BadRequestException(
          "Operational sub-jobs cannot be attached as consolidation houses.",
        );
      }

      if (house.job_type !== master.job_type) {
        throw new BadRequestException(
          "House job must be the same job_type as the master.",
        );
      }

      if (house.parent_job_id && house.parent_job_id !== masterJobId) {
        throw new BadRequestException(
          "House job is already attached to another master.",
        );
      }

      if (house.parent_job_id === masterJobId) {
        return { success: true, data: house, warnings: [] as string[] };
      }

      if (house.parent_job_id) {
        throw new BadRequestException("House job already has a parent master.");
      }

      const nestedHouses = await tx.job.count({
        where: {
          tenant_id: tenantId,
          parent_job_id: dto.house_job_id,
          deleted_at: null,
        },
      });

      if (nestedHouses > 0) {
        throw new BadRequestException(
          "Cannot attach a master job as a house — only standalone house jobs are allowed.",
        );
      }

      const updated = await tx.job.update({
        where: { id: dto.house_job_id },
        data: {
          parent_job_id: masterJobId,
          is_consolidation: false,
          // Inherit shared transport scalars from master
          origin_port_id: master.origin_port_id,
          dest_port_id: master.dest_port_id,
          vessel_name: master.vessel_name,
          voyage_number: master.voyage_number,
          line_code: master.line_code,
          etd: master.etd,
          eta: master.eta,
          updated_by: actorId,
        },
      });

      if (!master.is_consolidation) {
        await tx.job.update({
          where: { id: masterJobId },
          data: { is_consolidation: true, updated_by: actorId },
        });
      }

      await this.copySharedDetailOntoHouse(
        tx,
        tenantId,
        masterJobId,
        dto.house_job_id,
        actorId,
      );

      const capacityCbm = await this.resolveMasterCapacityCbm(
        tx,
        tenantId,
        masterJobId,
      );
      const houseSum = await tx.job.aggregate({
        where: {
          tenant_id: tenantId,
          parent_job_id: masterJobId,
          deleted_at: null,
        },
        _sum: { volume_cbm: true },
      });
      const used = Number(houseSum._sum.volume_cbm ?? 0);
      const warnings: string[] = [];
      if (capacityCbm > 0 && used > capacityCbm) {
        warnings.push(
          `House CBM (${used.toFixed(3)}) exceeds master capacity (${capacityCbm.toFixed(3)}).`,
        );
      }

      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "CONSOL_ATTACH",
          entity: "JOB",
          entity_id: masterJobId,
          new_values: { house_job_id: dto.house_job_id },
          metadata: { warnings },
        },
      });

      return { success: true, data: updated, warnings };
    });
  }

  async detachHouse(
    tenantId: string,
    masterJobId: string,
    houseJobId: string,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getLclMasterOrThrow(tx, tenantId, masterJobId);

      const house = await tx.job.findFirst({
        where: {
          id: houseJobId,
          tenant_id: tenantId,
          parent_job_id: masterJobId,
          deleted_at: null,
        },
      });

      if (!house) {
        throw new NotFoundException("House job not found under this master.");
      }

      const updated = await tx.job.update({
        where: { id: houseJobId },
        data: { parent_job_id: null, updated_by: actorId },
      });

      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "CONSOL_DETACH",
          entity: "JOB",
          entity_id: masterJobId,
          old_values: { house_job_id: houseJobId },
        },
      });

      return { success: true, data: updated };
    });
  }

  /**
   * Push master's shared transport (ports/carrier/vessel/MBL) onto all houses.
   * Does not overwrite HBL, parties, or cargo. Distinct from routing-legs push-to-subjobs.
   */
  async propagateShared(
    tenantId: string,
    masterJobId: string,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const master = await this.getLclMasterOrThrow(tx, tenantId, masterJobId);
      const houses = await tx.job.findMany({
        where: {
          tenant_id: tenantId,
          parent_job_id: masterJobId,
          deleted_at: null,
          is_sub_job: false,
        },
        select: { id: true },
      });

      for (const h of houses) {
        await tx.job.update({
          where: { id: h.id },
          data: {
            origin_port_id: master.origin_port_id,
            dest_port_id: master.dest_port_id,
            vessel_name: master.vessel_name,
            voyage_number: master.voyage_number,
            line_code: master.line_code,
            etd: master.etd,
            eta: master.eta,
            updated_by: actorId,
          },
        });
        await this.copySharedDetailOntoHouse(
          tx,
          tenantId,
          masterJobId,
          h.id,
          actorId,
        );
      }

      if (!master.is_consolidation && houses.length > 0) {
        await tx.job.update({
          where: { id: masterJobId },
          data: { is_consolidation: true, updated_by: actorId },
        });
      }

      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "CONSOL_PROPAGATE",
          entity: "JOB",
          entity_id: masterJobId,
          metadata: { house_count: houses.length },
        },
      });

      return {
        success: true,
        master_job_id: masterJobId,
        updated_house_count: houses.length,
      };
    });
  }

  async markCargoReceivedAtCfs(
    tenantId: string,
    jobId: string,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.findFirst({
        where: { id: jobId, tenant_id: tenantId, deleted_at: null },
      });
      if (!job) throw new NotFoundException("Job not found.");
      if (job.job_type !== "SEA_LCL_EXPORT") {
        throw new BadRequestException(
          "CFS cargo receipt is only for SEA_LCL_EXPORT jobs.",
        );
      }

      await this.markMilestoneIfPresent(
        tx,
        tenantId,
        jobId,
        "CARGO_RECEIVED_AT_CFS",
        new Date(),
        actorId,
      );
      return {
        job_id: jobId,
        milestone: "CARGO_RECEIVED_AT_CFS",
        marked_at: new Date().toISOString(),
      };
    });
  }

  async markConsolidationStarted(
    tenantId: string,
    masterJobId: string,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getLclMasterOrThrow(tx, tenantId, masterJobId);
      await this.markMilestoneIfPresent(
        tx,
        tenantId,
        masterJobId,
        "CONSOLIDATION_STARTED",
        new Date(),
        actorId,
      );
      return {
        job_id: masterJobId,
        milestone: "CONSOLIDATION_STARTED",
        marked_at: new Date().toISOString(),
      };
    });
  }

  async markCfsStuffingCompleted(
    tenantId: string,
    jobId: string,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.assertLclJob(tx, tenantId, jobId, "SEA_LCL_EXPORT");
      await this.markMilestoneIfPresent(
        tx,
        tenantId,
        jobId,
        "CFS_STUFFING_COMPLETED",
        new Date(),
        actorId,
      );
      return {
        job_id: jobId,
        milestone: "CFS_STUFFING_COMPLETED",
        marked_at: new Date().toISOString(),
      };
    });
  }

  async markCfsDevanningCompleted(
    tenantId: string,
    jobId: string,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.assertLclJob(tx, tenantId, jobId, "SEA_LCL_IMPORT");
      await this.markMilestoneIfPresent(
        tx,
        tenantId,
        jobId,
        "CFS_DEVANNING_COMPLETED",
        new Date(),
        actorId,
      );
      return {
        job_id: jobId,
        milestone: "CFS_DEVANNING_COMPLETED",
        marked_at: new Date().toISOString(),
      };
    });
  }

  private async getLclMasterOrThrow(
    tx: Prisma.TransactionClient,
    tenantId: string,
    masterJobId: string,
  ) {
    const master = await tx.job.findFirst({
      where: { id: masterJobId, tenant_id: tenantId, deleted_at: null },
      include: { sea_lcl_details: true },
    });

    if (!master) {
      throw new NotFoundException("Master job not found.");
    }

    if (!LCL_TYPES.includes(master.job_type)) {
      throw new BadRequestException("This endpoint requires a Sea LCL job.");
    }

    if (master.parent_job_id) {
      throw new BadRequestException(
        "Consolidation summary is only available on master (parent) LCL jobs.",
      );
    }

    if (master.is_sub_job) {
      throw new BadRequestException(
        "Operational sub-jobs cannot be consolidation masters.",
      );
    }

    return master;
  }

  private async resolveMasterCapacityCbm(
    tx: Prisma.TransactionClient,
    tenantId: string,
    masterJobId: string,
  ): Promise<number> {
    const containers = await tx.jobContainer.findMany({
      where: { tenant_id: tenantId, job_id: masterJobId, deleted_at: null },
      select: { cubic_capacity: true, container_type_id: true },
    });
    const typeIds = [
      ...new Set(containers.map((c) => c.container_type_id).filter(Boolean)),
    ];
    const types = typeIds.length
      ? await tx.containerType.findMany({
          where: { tenant_id: tenantId, id: { in: typeIds } },
          select: { id: true, volume_cbm: true },
        })
      : [];
    const typeMap = new Map(types.map((t) => [t.id, Number(t.volume_cbm ?? 0)]));
    let capacity = containers.reduce((sum, c) => {
      const cap = Number(
        c.cubic_capacity ?? typeMap.get(c.container_type_id) ?? 0,
      );
      return sum + (Number.isFinite(cap) ? cap : 0);
    }, 0);

    if (capacity <= 0) {
      const master = await tx.job.findFirst({
        where: { id: masterJobId },
        select: { container_type_id: true, container_count: true },
      });
      if (master?.container_type_id) {
        const ct = await tx.containerType.findFirst({
          where: { id: master.container_type_id, tenant_id: tenantId },
          select: { volume_cbm: true },
        });
        capacity =
          Number(ct?.volume_cbm ?? 0) * Math.max(master.container_count ?? 1, 1);
      }
    }
    return capacity;
  }

  private async copySharedDetailOntoHouse(
    tx: Prisma.TransactionClient,
    tenantId: string,
    masterJobId: string,
    houseJobId: string,
    actorId?: string,
  ) {
    const masterDetail = await tx.seaLclJobDetail.findFirst({
      where: { job_id: masterJobId, tenant_id: tenantId, deleted_at: null },
    });
    if (!masterDetail) return;
    const houseDetail = await tx.seaLclJobDetail.findFirst({
      where: { job_id: houseJobId, tenant_id: tenantId, deleted_at: null },
    });
    if (!houseDetail) return;
    await tx.seaLclJobDetail.update({
      where: { id: houseDetail.id },
      data: {
        shipping_line_id: masterDetail.shipping_line_id,
        vessel_id: masterDetail.vessel_id,
        voyage_number: masterDetail.voyage_number,
        mbl_number: masterDetail.mbl_number,
        booking_number: masterDetail.booking_number,
        carrier_booking_ref: masterDetail.carrier_booking_ref,
        place_of_receipt: masterDetail.place_of_receipt,
        place_of_delivery: masterDetail.place_of_delivery,
        port_of_loading_id: masterDetail.port_of_loading_id,
        port_of_discharge_id: masterDetail.port_of_discharge_id,
        etd: masterDetail.etd,
        eta: masterDetail.eta,
        freight_terms: masterDetail.freight_terms,
        updated_by: actorId,
      },
    });
  }

  private async assertLclJob(
    tx: Prisma.TransactionClient,
    tenantId: string,
    jobId: string,
    expected?: JobType,
  ) {
    const job = await tx.job.findFirst({
      where: { id: jobId, tenant_id: tenantId, deleted_at: null },
    });
    if (!job) throw new NotFoundException("Job not found.");
    if (!LCL_TYPES.includes(job.job_type)) {
      throw new BadRequestException("This endpoint requires a Sea LCL job.");
    }
    if (expected && job.job_type !== expected) {
      throw new BadRequestException(
        `This endpoint requires a ${expected} job.`,
      );
    }
    return job;
  }

  private async markMilestoneIfPresent(
    tx: Prisma.TransactionClient,
    tenantId: string,
    jobId: string,
    milestoneName: string,
    actualDate: Date,
    actorId?: string,
  ) {
    const milestone = await tx.jobMilestone.findFirst({
      where: {
        tenant_id: tenantId,
        job_id: jobId,
        milestone: milestoneName,
        deleted_at: null,
      },
    });
    if (!milestone || milestone.actual_date) return;
    await tx.jobMilestone.update({
      where: { id: milestone.id },
      data: {
        actual_date: actualDate,
        completed_at: actualDate,
        completed_by: actorId,
        updated_by: actorId,
      },
    });
  }
}
