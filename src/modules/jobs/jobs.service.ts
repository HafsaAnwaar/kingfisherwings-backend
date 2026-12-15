import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  ContainerStatus,
  CustomsClearanceStatus,
  DocumentType,
  Job,
  JobType,
  OpsUploaderSide,
  Prisma,
  ServiceScope,
  CargoCategory,
  StorageRateBasis,
  StuffingLocationType,
  VgmMethod,
} from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { NumberGeneratorService } from "../organization/number-formats/number-generator.service";
import { DocumentGenerationService } from "../../shared/queue/document-generation.service";
import { EmailService } from "../../shared/email/email.service";
import { WhatsAppService } from "../../shared/whatsapp/whatsapp.service";
import { NotificationEmitterService } from "../notifications/notification-emitter.service";
import { assertDocumentAllowedForJobType } from "./constants/job-document-allowlist";
import { AIR_IMPORT_MAWB_RECEIVED_MILESTONE } from "./constants/air-import-milestones";
import { SEA_LCL_IMPORT_MBL_RECEIVED_MILESTONE } from "./constants/sea-lcl-import-milestones";
import { seedJobTypeExtras } from "./utils/job-type-seed.util";
import { mintTrackingToken } from "./utils/tracking-token.util";
import { barcodeFromJobNumber } from "./utils/job-barcode.util";
import { markJobMilestoneIfPresent } from "./utils/mark-milestone.util";
import { looksLikeUuid } from "../../common/utils/business-key.util";
import { defaultVisibleToCustomer } from "./utils/job-document-visibility.util";
import {
  assertJobTypeAccess,
  buildVisibleJobsBaseWhere,
  canSeeJobTypeForActor,
  canWriteJobTypeForActor,
  jobTypeFilterFromVisible,
  resolveVisibleJobTypes,
  seesAllJobDepartments,
} from "../../common/utils/job-type-access.util";
import {
  assertJobMutable,
  assertJobNotClosed,
  assertServiceJobOpsEditable,
  isTenantAdminRole,
  isTransportHandoffOnly,
} from "./utils/job-mutability.util";
import {
  DOOR_TO_DOOR_JOB_TYPES,
  hasDoorToDoorSee,
  hasDoorToDoorWrite,
} from "../../common/constants/module-permission-tree";
import {
  jobStatusesForCategory,
  OPEN_JOB_STATUSES,
} from "../../common/utils/on-time.util";
import { MasterLabelService } from "../masters/master-label.service";
import { PortsService } from "../masters/ports/ports.service";
import { ShipmentsService } from "../shipments/shipments.service";
import { JobOrganizationService } from "./job-organization.service";
import {
  D2dBookingService,
  D2D_TAG,
} from "./d2d-booking.service";

import { CreateJobDto, UpdateJobDto } from "./dto/job.dto";
import {
  flattenServiceJobDetails,
  splitServiceJobDetails,
} from "./dto/service-job-details.dto";
import {
  AttachJobShipmentsDto,
  CancelProrateDto,
  CloseJobDto,
  CopyJobDto,
  JobShipmentsBodyDto,
  ProrateToShipmentsDto,
} from "./dto/job-console.dto";
import { UpdateAirJobDetailDto } from "./dto/air-job-detail.dto";
import {
  SubmitSiDto,
  SubmitVgmDto,
  UpdateSeaFclJobDetailDto,
} from "./dto/sea-fcl-job-detail.dto";
import {
  SubmitLclSiDto,
  UpdateSeaLclJobDetailDto,
} from "./dto/sea-lcl-job-detail.dto";
import {
  CopyJobChargesDto,
  CreateJobChargeDto,
  GetJobChargesDto,
  UpdateJobChargeDto,
} from "./dto/job-charge.dto";
import {
  UpdateJobMilestoneDto,
  CreateCustomMilestoneDto,
} from "./dto/job-milestone.dto";
import { CreateJobNoteDto, UpdateJobNoteDto } from "./dto/job-note.dto";
import {
  CreateJobDocumentDto,
  UpdateJobDocumentDto,
  FinalizeJobDocumentDto,
} from "./dto/job-document.dto";
import {
  CreateJobContainerDto,
  UpdateJobContainerDto,
} from "./dto/job-container.dto";
import {
  AssignCargoToContainerDto,
  CreateJobCargoDto,
  SplitContainerDto,
  UpdateJobCargoDto,
} from "./dto/job-cargo.dto";
import {
  CreateBillOfLadingDto,
  UpdateBillOfLadingDto,
} from "./dto/bill-of-lading.dto";
import {
  CreateStuffingRecordDto,
  UpdateStuffingRecordDto,
} from "./dto/stuffing-record.dto";
import { SendPreAlertDto } from "./dto/pre-alert.dto";
import { GenerateJobDocumentDto } from "./dto/generate-job-document.dto";
import { JobDateService } from "./job-date.service";
import { resolveAutoChargeQuantity } from "./utils/job-charge-quantity.util";
import { JobQueryDto } from "./dto/job-query.dto";
import {
  CreatePaymentRequestFromJobDto,
  CreateSubJobDto,
  SchedulePreAlertDto,
  SendWhatsAppStatusDto,
} from "./dto/week4-6-ops.dto";

const JOB_TYPE_CODE: Record<JobType, string> = {
  AIR_EXPORT: "AE",
  AIR_IMPORT: "AI",
  SEA_FCL_EXPORT: "FE",
  SEA_FCL_IMPORT: "FI",
  SEA_LCL_EXPORT: "LE",
  SEA_LCL_IMPORT: "LI",
  LAND: "LD",
  ROAD_FREIGHT: "RF",
  COURIER: "CR",
  CUSTOMS_CLEARANCE: "CC",
  NVOCC_EXPORT: "NE",
  NVOCC_IMPORT: "NI",
  SERVICE_JOB: "SRV",
  WAREHOUSE: "WH",
};

function defaultServiceScopeForJobType(
  jobType: JobType,
): ServiceScope | undefined {
  if (
    jobType === "LAND" ||
    jobType === "ROAD_FREIGHT" ||
    jobType === "COURIER"
  ) {
    return "DOOR_TO_DOOR";
  }
  if (jobType === "WAREHOUSE" || jobType === "SERVICE_JOB") {
    return undefined;
  }
  return "PORT_TO_PORT";
}

@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numberGenerator: NumberGeneratorService,
    private readonly documentGeneration: DocumentGenerationService,
    private readonly emailService: EmailService,
    private readonly whatsApp: WhatsAppService,
    private readonly notifications: NotificationEmitterService,
    private readonly masterLabels: MasterLabelService,
    private readonly shipmentsService: ShipmentsService,
    private readonly jobDates: JobDateService,
    private readonly ports: PortsService,
    private readonly jobOrganizations: JobOrganizationService,
    private readonly d2dBookings: D2dBookingService,
  ) {}

  // ============================================================
  // CREATE
  // ============================================================

  async create(
    tenantId: string,
    dto: CreateJobDto,
    actorId?: string,
    permissions?: string[],
    role?: string | null,
  ): Promise<Job> {
    const d2d = D2dBookingService.normalizeCreateInput({
      job_type: String(dto.job_type),
      tags: dto.tags,
      service_scope: dto.service_scope,
      d2d_air_details: dto.d2d_air_details,
      d2d_sea_details: dto.d2d_sea_details,
      load_type: dto.load_type,
    });

    if (
      permissions &&
      !canWriteJobTypeForActor(permissions, d2d.jobType, role) &&
      !(d2d.isD2d && hasDoorToDoorWrite(permissions))
    ) {
      throw new ForbiddenException(
        `You do not have write access for ${d2d.jobType} jobs.`,
      );
    }

    const branchCode = dto.branch_id
      ? (
          await this.prisma.runWithTenant(tenantId, (tx) =>
            tx.branch.findFirst({
              where: {
                id: dto.branch_id,
                tenant_id: tenantId,
                deleted_at: null,
              },
            }),
          )
        )?.code
      : undefined;

    const jobNumber = await this.numberGenerator.generate(
      tenantId,
      "JOB_NUMBER",
      {
        extraSegment:
          d2d.numberSegment ?? JOB_TYPE_CODE[d2d.jobType],
        branchCode,
      },
    );

    const originPortId = await this.resolveOriginPortId(tenantId, dto, actorId);
    const destPortId = await this.resolveDestPortId(tenantId, dto, actorId);
    await this.assertPortExists(tenantId, originPortId, "Origin port");
    await this.assertPortExists(tenantId, destPortId, "Destination port");

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.assertPartyExistsTx(tx, tenantId, dto.shipper_id, "Shipper");
      await this.assertPartyExistsTx(
        tx,
        tenantId,
        dto.consignee_id,
        "Consignee",
      );
      await this.assertPartyExistsTx(
        tx,
        tenantId,
        dto.billing_party_id,
        "Billing party",
      );
      await this.assertPartyExistsTx(tx, tenantId, dto.agent_id, "Agent");
      await this.assertCompanyExistsTx(tx, tenantId, dto.company_id);
      await this.assertBranchExistsTx(tx, tenantId, dto.branch_id);
      await this.assertDepartmentExistsTx(tx, tenantId, dto.department_id);

      let parentJob: Job | null = null;

      if (dto.is_consolidation && dto.parent_job_id) {
        throw new BadRequestException(
          "is_consolidation cannot be set on a house job (parent_job_id).",
        );
      }

      if (dto.parent_job_id) {
        parentJob = await tx.job.findFirst({
          where: {
            id: dto.parent_job_id,
            tenant_id: tenantId,
            deleted_at: null,
          },
        });

        if (!parentJob) {
          throw new NotFoundException("Parent (master) job not found.");
        }

        if (parentJob.parent_job_id) {
          throw new BadRequestException(
            "A house job cannot itself be the parent of another house job — only one level of consolidation is supported.",
          );
        }

        if (parentJob.job_type !== d2d.jobType) {
          throw new BadRequestException(
            "A house job must be the same job_type as its master.",
          );
        }

        if (parentJob.is_sub_job) {
          throw new BadRequestException(
            "Cannot attach a house under an operational sub-job.",
          );
        }
      }

      const barcodeValue = barcodeFromJobNumber(jobNumber);
      const defaultScope = defaultServiceScopeForJobType(d2d.jobType);
      const etdDate = dto.etd ? new Date(dto.etd) : undefined;
      const etaDate = dto.eta ? new Date(dto.eta) : undefined;
      const detailJobDate = dto.service_job_details?.job_date
        ? new Date(dto.service_job_details.job_date)
        : undefined;
      const jobDate =
        d2d.jobType === "SERVICE_JOB" && detailJobDate
          ? detailJobDate
          : await this.jobDates.resolveForJob(tenantId, {
              job_type: d2d.jobType,
              etd: etdDate ?? parentJob?.etd ?? undefined,
              eta: etaDate ?? parentJob?.eta ?? undefined,
            });

      const initialStatus =
        d2d.jobType === "SERVICE_JOB" ? "OPEN" : "BOOKING_CONFIRMED";

      const inheritFromMaster = !!parentJob;
      const job = await tx.job.create({
        data: {
          tenant_id: tenantId,
          company_id: inheritFromMaster
            ? (parentJob!.company_id ?? dto.company_id)
            : dto.company_id,
          job_number: jobNumber,
          tracking_token: mintTrackingToken(),
          barcode_value: barcodeValue,
          job_type: d2d.jobType,
          status: initialStatus,
          status_code: initialStatus,
          job_date: jobDate,
          branch_id: inheritFromMaster
            ? (parentJob!.branch_id ?? dto.branch_id)
            : dto.branch_id,
          department_id: inheritFromMaster
            ? (parentJob!.department_id ?? dto.department_id)
            : dto.department_id,
          parent_job_id: dto.parent_job_id,
          is_consolidation: dto.parent_job_id
            ? false
            : (dto.is_consolidation ?? false),
          shipper_id: dto.shipper_id,
          consignee_id: dto.consignee_id,
          billing_party_id: dto.billing_party_id,
          agent_id: dto.agent_id,
          salesperson_id: dto.salesperson_id,
          ops_user_id: dto.ops_user_id,
          origin_port_id: inheritFromMaster
            ? (parentJob!.origin_port_id ?? originPortId)
            : originPortId,
          dest_port_id: inheritFromMaster
            ? (parentJob!.dest_port_id ?? destPortId)
            : destPortId,
          commodity: dto.commodity,
          hs_code: dto.hs_code,
          gross_weight: dto.gross_weight,
          chargeable_weight: dto.chargeable_weight,
          volume_cbm: dto.volume_cbm,
          pieces: dto.pieces,
          container_type_id: dto.container_type_id,
          container_count: dto.container_count,
          incoterms: dto.incoterms,
          is_dg: dto.is_dg ?? false,
          dg_class: dto.dg_class,
          notes: dto.notes,
          customer_remarks: dto.customer_remarks,
          client_reference_no: dto.client_reference_no,
          client_reference_type: dto.client_reference_type,
          tags: d2d.tags,
          etd: inheritFromMaster ? (parentJob!.etd ?? etdDate) : etdDate,
          eta: inheritFromMaster ? (parentJob!.eta ?? etaDate) : etaDate,
          vessel_name: inheritFromMaster ? parentJob!.vessel_name : undefined,
          voyage_number: inheritFromMaster
            ? parentJob!.voyage_number
            : undefined,
          line_code: inheritFromMaster ? parentJob!.line_code : undefined,
          service_scope:
            d2d.serviceScope ??
            parentJob?.service_scope ??
            defaultScope,
          origin_door_address: dto.origin_door_address,
          dest_door_address: dto.dest_door_address,
          cargo_category: dto.cargo_category,
          created_by: actorId,
          updated_by: actorId,
        },
      });

      await this.jobOrganizations.seedFromJobFks(
        tx,
        tenantId,
        job.id,
        {
          shipper_id: job.shipper_id,
          consignee_id: job.consignee_id,
          billing_party_id: job.billing_party_id,
          agent_id: job.agent_id,
          overseas_agent_id: job.overseas_agent_id,
        },
        actorId,
      );

      await seedJobTypeExtras(tx, tenantId, job.id, d2d.jobType, actorId);

      if (d2d.jobType === "SERVICE_JOB" && dto.service_job_details) {
        await this.upsertServiceJobDetailsTx(
          tx,
          tenantId,
          job.id,
          dto.service_job_details,
          actorId,
        );
        await this.maybeAdvanceServiceJobInProgress(
          tx,
          tenantId,
          job.id,
          dto.service_job_details,
          actorId,
        );
      }

      if (d2d.isD2d && d2d.mode) {
        await this.d2dBookings.seedFromCreateTx(
          tx,
          tenantId,
          job,
          d2d.mode,
          dto.d2d_air_details,
          dto.d2d_sea_details,
          actorId,
        );
      }

      if (parentJob) {
        if (!parentJob.is_consolidation) {
          await tx.job.update({
            where: { id: parentJob.id },
            data: { is_consolidation: true, updated_by: actorId },
          });
        }
        await this.copySharedLclDetailFromMaster(
          tx,
          tenantId,
          parentJob.id,
          job.id,
          actorId,
        );
      }

      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "JOB_CREATED",
          entity: "JOB",
          entity_id: job.id,
          new_values: {
            job_number: job.job_number,
            job_type: job.job_type,
            status: job.status,
            parent_job_id: job.parent_job_id,
            tags: job.tags,
          },
          metadata: {
            number: job.job_number,
            door_to_door: d2d.isD2d,
          },
        },
      });

      return job;
    });
  }

  /**
   * Staff/tenant-only barcode resolve. Printed CODE128 is an opaque id —
   * full job details are returned only after JWT + tenant + jobs.view.
   */
  async findByBarcode(
    tenantId: string,
    code: string,
    permissions?: string[],
    role?: string | null,
    userId?: string | null,
  ) {
    const barcode = code.trim();
    if (!barcode) throw new NotFoundException("Job not found for barcode.");

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.findFirst({
        where: {
          tenant_id: tenantId,
          deleted_at: null,
          OR: [
            { barcode_value: { equals: barcode, mode: "insensitive" } },
            {
              courier_details: {
                barcode_value: { equals: barcode, mode: "insensitive" },
              },
            },
            { job_number: { equals: barcode, mode: "insensitive" } },
          ],
        },
        include: {
          air_details: true,
          sea_fcl_details: true,
          sea_lcl_details: true,
          land_details: true,
          road_freight_details: true,
          courier_details: true,
          nvocc_details: true,
          warehouse_booking_form: true,
          customs_clearance_details: true,
        },
      });
      if (!job) throw new NotFoundException("Job not found for barcode.");
      const visible = userId
        ? await resolveVisibleJobTypes(tx, tenantId, userId, role)
        : null;
      const allowed = userId
        ? visible === null || visible.includes(job.job_type)
        : !permissions || canSeeJobTypeForActor(permissions, job.job_type, role);
      if (!allowed) {
        throw new ForbiddenException(
          `You do not have access to ${job.job_type} jobs.`,
        );
      }

      const partySelect = {
        id: true,
        name: true,
        code: true,
      } as const;
      const portSelect = {
        id: true,
        name: true,
        un_locode: true,
        city: true,
        country_code: true,
      } as const;

      const airOriginId = job.air_details?.origin_airport_id ?? null;
      const airDestId = job.air_details?.dest_airport_id ?? null;

      const [
        shipper,
        consignee,
        billingParty,
        agent,
        originPort,
        destPort,
        originAirport,
        destAirport,
        containerType,
        recentScans,
      ] = await Promise.all([
        job.shipper_id
          ? tx.party.findFirst({
              where: { id: job.shipper_id, tenant_id: tenantId },
              select: partySelect,
            })
          : null,
        job.consignee_id
          ? tx.party.findFirst({
              where: { id: job.consignee_id, tenant_id: tenantId },
              select: partySelect,
            })
          : null,
        job.billing_party_id
          ? tx.party.findFirst({
              where: { id: job.billing_party_id, tenant_id: tenantId },
              select: partySelect,
            })
          : null,
        job.agent_id
          ? tx.party.findFirst({
              where: { id: job.agent_id, tenant_id: tenantId },
              select: partySelect,
            })
          : null,
        job.origin_port_id
          ? tx.port.findFirst({
              where: { id: job.origin_port_id, tenant_id: tenantId },
              select: portSelect,
            })
          : null,
        job.dest_port_id
          ? tx.port.findFirst({
              where: { id: job.dest_port_id, tenant_id: tenantId },
              select: portSelect,
            })
          : null,
        airOriginId
          ? tx.airport.findFirst({
              where: { id: airOriginId, tenant_id: tenantId },
              select: {
                id: true,
                name: true,
                iata_code: true,
                country_code: true,
              },
            })
          : null,
        airDestId
          ? tx.airport.findFirst({
              where: { id: airDestId, tenant_id: tenantId },
              select: {
                id: true,
                name: true,
                iata_code: true,
                country_code: true,
              },
            })
          : null,
        job.container_type_id
          ? tx.containerType.findFirst({
              where: { id: job.container_type_id, tenant_id: tenantId },
              select: { id: true, code: true, name: true },
            })
          : null,
        tx.jobScanEvent.findMany({
          where: { tenant_id: tenantId, job_id: job.id },
          orderBy: { scanned_at: "desc" },
          take: 5,
          select: {
            id: true,
            barcode_value: true,
            location: true,
            notes: true,
            scanned_at: true,
            scanned_by: true,
          },
        }),
      ]);

      const originLabel =
        originPort?.name ??
        originAirport?.name ??
        job.land_details?.origin_city_country ??
        job.road_freight_details?.origin_city_country ??
        job.courier_details?.pickup_address ??
        job.origin_door_address ??
        null;
      const destinationLabel =
        destPort?.name ??
        destAirport?.name ??
        job.land_details?.destination_city_country ??
        job.road_freight_details?.destination_city_country ??
        job.courier_details?.delivery_address ??
        job.dest_door_address ??
        null;

      const dec = (v: unknown) =>
        v == null ? null : typeof v === "object" && v !== null && "toString" in v
          ? String(v)
          : v;

      return {
        // Opaque barcode → full job card (staff ERP only)
        access: "tenant_staff_only" as const,
        id: job.id,
        job_number: job.job_number,
        barcode_value: job.barcode_value,
        job_type: job.job_type,
        status: job.status,
        service_scope: job.service_scope,
        cargo_category: job.cargo_category,
        company_id: job.company_id,
        branch_id: job.branch_id,
        department_id: job.department_id,
        salesperson_id: job.salesperson_id,
        ops_user_id: job.ops_user_id,
        parent_job_id: job.parent_job_id,
        // Cargo measures
        pieces: job.pieces,
        gross_weight: dec(job.gross_weight),
        chargeable_weight: dec(job.chargeable_weight),
        volume_cbm: dec(job.volume_cbm),
        commodity: job.commodity,
        hs_code: job.hs_code,
        is_dg: job.is_dg,
        dg_class: job.dg_class,
        incoterms: job.incoterms,
        container_count: job.container_count,
        container_type: containerType,
        // Route
        origin: originLabel,
        destination: destinationLabel,
        origin_port: originPort,
        dest_port: destPort,
        origin_airport: originAirport,
        dest_airport: destAirport,
        origin_door_address: job.origin_door_address,
        dest_door_address: job.dest_door_address,
        etd: job.etd,
        eta: job.eta,
        // Parties
        shipper,
        consignee,
        billing_party: billingParty,
        agent,
        ...(await this.masterLabels.displayOverlay(
          await this.masterLabels.resolveDisplayMaps(
            tenantId,
            {
              company_ids: [job.company_id],
              branch_ids: [job.branch_id],
              department_ids: [job.department_id],
              user_ids: [job.salesperson_id, job.ops_user_id],
            },
            tx,
          ),
          {
            company_id: job.company_id,
            branch_id: job.branch_id,
            department_id: job.department_id,
            salesperson_id: job.salesperson_id,
            ops_user_id: job.ops_user_id,
          },
        )),
        // Mode-specific snapshots
        mode_details: {
          air: job.air_details
            ? {
                hawb_number: job.air_details.hawb_number,
                mawb_number: job.air_details.mawb_number,
                flight_number: job.air_details.flight_number,
                flight_date: job.air_details.flight_date,
              }
            : null,
          sea_fcl: job.sea_fcl_details
            ? {
                hbl_number: job.sea_fcl_details.hbl_number,
                mbl_number: job.sea_fcl_details.mbl_number,
                booking_number: job.sea_fcl_details.booking_number,
                voyage_number: job.sea_fcl_details.voyage_number,
                place_of_receipt: job.sea_fcl_details.place_of_receipt,
                place_of_delivery: job.sea_fcl_details.place_of_delivery,
                etd: job.sea_fcl_details.etd,
                eta: job.sea_fcl_details.eta,
              }
            : null,
          sea_lcl: job.sea_lcl_details
            ? {
                hbl_number: job.sea_lcl_details.hbl_number,
                mbl_number: job.sea_lcl_details.mbl_number,
                booking_number: job.sea_lcl_details.booking_number,
                voyage_number: job.sea_lcl_details.voyage_number,
                place_of_receipt: job.sea_lcl_details.place_of_receipt,
                place_of_delivery: job.sea_lcl_details.place_of_delivery,
                etd: job.sea_lcl_details.etd,
                eta: job.sea_lcl_details.eta,
                consolidation_number:
                  job.sea_lcl_details.consolidation_number,
              }
            : null,
          land: job.land_details
            ? {
                vehicle_number: job.land_details.vehicle_number,
                vehicle_type: job.land_details.vehicle_type,
                driver_name: job.land_details.driver_name,
                origin_city_country: job.land_details.origin_city_country,
                destination_city_country:
                  job.land_details.destination_city_country,
                etd: job.land_details.etd,
                eta: job.land_details.eta,
              }
            : null,
          road_freight: job.road_freight_details
            ? {
                vehicle_number: job.road_freight_details.vehicle_number,
                origin_city_country:
                  job.road_freight_details.origin_city_country,
                destination_city_country:
                  job.road_freight_details.destination_city_country,
              }
            : null,
          courier: job.courier_details
            ? {
                tracking_number: job.courier_details.tracking_number,
                barcode_value: job.courier_details.barcode_value,
                service_type: job.courier_details.service_type,
                pickup_address: job.courier_details.pickup_address,
                delivery_address: job.courier_details.delivery_address,
              }
            : null,
          warehouse: job.warehouse_booking_form
            ? {
                warehouse_id: job.warehouse_booking_form.warehouse_id,
                warehouse_name: job.warehouse_booking_form.warehouse_name,
                bonded: job.warehouse_booking_form.bonded,
                expected_inbound_at:
                  job.warehouse_booking_form.expected_inbound_at,
                expected_outbound_at:
                  job.warehouse_booking_form.expected_outbound_at,
              }
            : null,
          customs_clearance: job.customs_clearance_details
            ? {
                direction: job.customs_clearance_details.direction,
                cc_status: job.customs_clearance_details.cc_status,
                border_or_port: job.customs_clearance_details.border_or_port,
                entry_number: job.customs_clearance_details.entry_number,
                shipping_bill_number:
                  job.customs_clearance_details.shipping_bill_number,
              }
            : null,
        },
        references: {
          hawb: job.air_details?.hawb_number ?? null,
          mawb: job.air_details?.mawb_number ?? null,
          hbl:
            job.sea_fcl_details?.hbl_number ??
            job.sea_lcl_details?.hbl_number ??
            null,
          mbl:
            job.sea_fcl_details?.mbl_number ??
            job.sea_lcl_details?.mbl_number ??
            null,
          booking_number: job.sea_fcl_details?.booking_number ?? null,
          tracking_number: job.courier_details?.tracking_number ?? null,
          vehicle_number:
            job.land_details?.vehicle_number ??
            job.road_freight_details?.vehicle_number ??
            null,
        },
        recent_scans: recentScans,
      };
    });
  }

  async scanBarcode(
    tenantId: string,
    dto: { barcode: string; location?: string; notes?: string },
    actorId?: string,
    permissions?: string[],
  ) {
    const summary = await this.findByBarcode(
      tenantId,
      dto.barcode,
      permissions,
    );
    const scanEvent = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.jobScanEvent.create({
        data: {
          tenant_id: tenantId,
          job_id: summary.id,
          barcode_value: summary.barcode_value ?? dto.barcode.trim(),
          location: dto.location,
          notes: dto.notes,
          scanned_by: actorId,
        },
        select: {
          id: true,
          barcode_value: true,
          location: true,
          notes: true,
          scanned_at: true,
          scanned_by: true,
        },
      }),
    );
    return {
      ...summary,
      scan_event: scanEvent,
    };
  }

  async findAll(
    tenantId: string,
    query: JobQueryDto,
    _permissions?: string[],
    _actor?: {
      role?: string | null;
      permissions?: string[] | null;
      userId?: string | null;
    },
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      // Same visibility base as GET /jobs/dashboard-counts.job_count.
      // Ops "department" is job_type from saved grants — not org department_id,
      // not created_by / ops_user_id / salesperson unless the query sends them.
      let visibleJobTypes = await resolveVisibleJobTypes(
        tx,
        tenantId,
        _actor?.userId,
        _actor?.role,
      );
      const isAdmin = seesAllJobDepartments(
        _actor?.role,
        _actor?.permissions,
      );
      const d2dSeeEarly = hasDoorToDoorSee(_actor?.permissions);
      if (d2dSeeEarly && visibleJobTypes !== null) {
        visibleJobTypes = [
          ...new Set([...visibleJobTypes, ...DOOR_TO_DOOR_JOB_TYPES]),
        ];
      }

      let actorDepartmentId: string | null = null;
      if (!isAdmin && _actor?.userId) {
        const actorUser = await tx.user.findFirst({
          where: {
            id: _actor.userId,
            tenant_id: tenantId,
            deleted_at: null,
          },
          select: { department_id: true },
        });
        actorDepartmentId = actorUser?.department_id ?? null;
      }

      // Transport handoff-only: assignee queue (ops_user_id), never job_type/dept.
      const handoffOnly = isTransportHandoffOnly(
        _actor?.role,
        _actor?.permissions,
      );

      // Staff: job_type grants OR org department handoff OR ops assignee.
      let visibilityWhere: Prisma.JobWhereInput;
      if (handoffOnly) {
        visibilityWhere = {
          tenant_id: tenantId,
          deleted_at: null,
          ops_user_id: _actor?.userId ?? "__none__",
          ...(query.branch_id ? { branch_id: query.branch_id } : {}),
          ...(query.job_type ? { job_type: query.job_type } : {}),
        };
      } else if (isAdmin || visibleJobTypes === null) {
        visibilityWhere = buildVisibleJobsBaseWhere(
          tenantId,
          visibleJobTypes,
          { branch_id: query.branch_id, job_type: query.job_type },
        );
      } else {
        const jobTypeFilter = jobTypeFilterFromVisible(
          visibleJobTypes,
          query.job_type,
        );
        const orParts: Prisma.JobWhereInput[] = [];
        if (jobTypeFilter) {
          orParts.push({ job_type: jobTypeFilter });
        }
        if (actorDepartmentId) {
          orParts.push({ department_id: actorDepartmentId });
        }
        if (_actor?.userId) {
          orParts.push({ ops_user_id: _actor.userId });
        }
        visibilityWhere = {
          tenant_id: tenantId,
          deleted_at: null,
          ...(query.branch_id ? { branch_id: query.branch_id } : {}),
          ...(orParts.length ? { OR: orParts } : { id: { in: [] } }),
        };
      }

      // Same number dashboard job_count uses for this branch/job_type.
      const visibilityTotal = await tx.job.count({ where: visibilityWhere });
      const where: Prisma.JobWhereInput = { ...visibilityWhere };

      const andFilters: Prisma.JobWhereInput[] = [];

      if (query.status) {
        // Literal OPEN is rarely used; staff UIs mean the open bucket.
        if (query.status === "OPEN") {
          where.status = { in: [...OPEN_JOB_STATUSES] as never };
        } else {
          where.status = query.status;
        }
      }
      if (query.category && !query.status) {
        // in_progress must include BOOKING_CONFIRMED — that is the live status
        // of most ops jobs. The old narrow bucket made staff lists empty while
        // job_count (all statuses) stayed correct.
        if (query.category === "in_progress" || query.category === "open") {
          where.status = { in: [...OPEN_JOB_STATUSES] as never };
        } else {
          const statuses = jobStatusesForCategory(query.category);
          if (statuses) {
            where.status = { in: statuses as never };
          } else if (query.category === "delayed") {
            where.status = {
              in: [...OPEN_JOB_STATUSES] as never,
            };
            where.eta = { lt: new Date() };
            andFilters.push({
              OR: [
                { air_details: null },
                { air_details: { actual_eta: null } },
                { air_details: { deleted_at: { not: null } } },
              ],
            });
          }
        }
      }
      if (query.shipper_id) where.shipper_id = query.shipper_id;
      if (query.company_id) where.company_id = query.company_id;
      // Staff ACL is job_type only. FE "My department jobs" often sends the
      // user's org department_id / created_by / salesperson_id and zeroes the
      // list while dashboard-counts (which ignores those) still shows job_count.
      // Admins may still use these for MIS.
      if (isAdmin && query.salesperson_id) {
        where.salesperson_id = query.salesperson_id;
      }
      if (isAdmin && query.department_id) {
        where.department_id = query.department_id;
      }
      if (isAdmin && query.created_by) {
        where.created_by = query.created_by;
      }
      if (query.ops_user_id) {
        if (
          !isAdmin &&
          (!_actor?.userId || query.ops_user_id !== _actor.userId)
        ) {
          throw new ForbiddenException(
            "Staff may only filter ops_user_id to themselves.",
          );
        }
        where.ops_user_id = query.ops_user_id;
      }
      if (query.consignee_id) where.consignee_id = query.consignee_id;
      if (query.origin_port_id) where.origin_port_id = query.origin_port_id;
      if (query.dest_port_id) where.dest_port_id = query.dest_port_id;
      if (query.parent_job_id) where.parent_job_id = query.parent_job_id;
      if (query.masters_only) where.parent_job_id = null;
      if (query.is_consolidation === true) where.is_consolidation = true;
      if (query.is_consolidation === false) where.is_consolidation = false;

      // Door-to-Door isolation: tagged jobs stay out of plain Air/Sea lists
      // unless explicitly requested or caller has operations_door_to_door.
      const d2dSee = d2dSeeEarly;
      if (query.door_to_door === true) {
        if (!isAdmin && !d2dSee) {
          throw new ForbiddenException(
            "Door-to-Door list requires operations.door_to_door access.",
          );
        }
        andFilters.push({ tags: { has: D2D_TAG } });
      } else if (query.tag) {
        andFilters.push({ tags: { has: query.tag } });
      } else if (!isAdmin && !query.include_door_to_door) {
        // Classic air/sea (and other) lists hide D2D-tagged rows.
        andFilters.push({ NOT: { tags: { has: D2D_TAG } } });
      }
      // List is job_type scope only — not created_by, not quote-conversion.

      if (query.from_date || query.to_date) {
        const range = {
          ...(query.from_date ? { gte: new Date(query.from_date) } : {}),
          ...(query.to_date ? { lte: new Date(query.to_date) } : {}),
        };
        if (query.date_field === "etd") {
          where.etd = range;
        } else if (query.date_field === "eta") {
          where.eta = range;
        } else if (query.date_field === "atd") {
          andFilters.push({
            OR: [
              { sea_fcl_details: { sailed_at: range, deleted_at: null } },
              { sea_lcl_details: { sailed_at: range, deleted_at: null } },
            ],
          });
        } else if (query.date_field === "ata") {
          andFilters.push({
            air_details: {
              deleted_at: null,
              actual_eta: range,
            },
          });
        } else {
          where.created_at = range;
        }
      }

      if (query.customs_entry_number) {
        andFilters.push({
          OR: [
            {
              air_details: {
                deleted_at: null,
                customs_entry_number: {
                  contains: query.customs_entry_number,
                  mode: "insensitive",
                },
              },
            },
            {
              sea_fcl_details: {
                deleted_at: null,
                customs_entry_number: {
                  contains: query.customs_entry_number,
                  mode: "insensitive",
                },
              },
            },
            {
              sea_lcl_details: {
                deleted_at: null,
                customs_entry_number: {
                  contains: query.customs_entry_number,
                  mode: "insensitive",
                },
              },
            },
          ],
        });
      } else if (query.has_customs_entry) {
        andFilters.push({
          OR: [
            {
              air_details: {
                deleted_at: null,
                customs_entry_number: { not: null },
              },
            },
            {
              sea_fcl_details: {
                deleted_at: null,
                customs_entry_number: { not: null },
              },
            },
            {
              sea_lcl_details: {
                deleted_at: null,
                customs_entry_number: { not: null },
              },
            },
          ],
        });
      }

      if (query.search) {
        const s = query.search;
        andFilters.push({
          OR: [
            { job_number: { contains: s, mode: "insensitive" } },
            { commodity: { contains: s, mode: "insensitive" } },
            {
              land_details: {
                vehicle_number: { contains: s, mode: "insensitive" },
              },
            },
            {
              road_freight_details: {
                vehicle_number: { contains: s, mode: "insensitive" },
              },
            },
            {
              courier_details: {
                tracking_number: { contains: s, mode: "insensitive" },
              },
            },
            {
              courier_details: {
                barcode_value: { contains: s, mode: "insensitive" },
              },
            },
            { barcode_value: { contains: s, mode: "insensitive" } },
            {
              air_details: {
                OR: [
                  { hawb_number: { contains: s, mode: "insensitive" } },
                  { mawb_number: { contains: s, mode: "insensitive" } },
                ],
              },
            },
            {
              sea_fcl_details: {
                OR: [
                  { hbl_number: { contains: s, mode: "insensitive" } },
                  { mbl_number: { contains: s, mode: "insensitive" } },
                  { booking_number: { contains: s, mode: "insensitive" } },
                ],
              },
            },
            {
              sea_lcl_details: {
                OR: [
                  { hbl_number: { contains: s, mode: "insensitive" } },
                  { mbl_number: { contains: s, mode: "insensitive" } },
                  { booking_number: { contains: s, mode: "insensitive" } },
                  {
                    consolidation_number: {
                      contains: s,
                      mode: "insensitive",
                    },
                  },
                ],
              },
            },
            {
              nvocc_details: {
                OR: [
                  { hbl_number: { contains: s, mode: "insensitive" } },
                  { mbl_number: { contains: s, mode: "insensitive" } },
                ],
              },
            },
            {
              containers_job: {
                some: {
                  deleted_at: null,
                  container_number: { contains: s, mode: "insensitive" },
                },
              },
            },
            {
              shipments: {
                some: {
                  deleted_at: null,
                  OR: [
                    { shipment_number: { contains: s, mode: "insensitive" } },
                    { hbl_number: { contains: s, mode: "insensitive" } },
                    {
                      container_numbers: {
                        contains: s,
                        mode: "insensitive",
                      },
                    },
                  ],
                },
              },
            },
          ],
        });
      }

      if (
        query.container_number ||
        query.vessel_id ||
        query.shipping_line_id ||
        query.voyage_number ||
        query.container_type_id
      ) {
        const seaDetailFilter = {
          deleted_at: null,
          ...(query.vessel_id ? { vessel_id: query.vessel_id } : {}),
          ...(query.shipping_line_id
            ? { shipping_line_id: query.shipping_line_id }
            : {}),
          ...(query.voyage_number
            ? {
                voyage_number: {
                  contains: query.voyage_number,
                  mode: "insensitive" as const,
                },
              }
            : {}),
        };

        const containerSome =
          query.container_number || query.container_type_id
            ? {
                some: {
                  deleted_at: null,
                  ...(query.container_number
                    ? {
                        container_number: {
                          contains: query.container_number,
                          mode: "insensitive" as const,
                        },
                      }
                    : {}),
                  ...(query.container_type_id
                    ? { container_type_id: query.container_type_id }
                    : {}),
                },
              }
            : null;

        andFilters.push({
          OR: [
            {
              sea_fcl_details: {
                ...seaDetailFilter,
                ...(containerSome ? { containers: containerSome } : {}),
              },
            },
            ...(containerSome
              ? [{ containers_job: containerSome }]
              : [{ sea_lcl_details: seaDetailFilter }]),
            ...(query.vessel_id ||
            query.shipping_line_id ||
            query.voyage_number
              ? [{ sea_lcl_details: seaDetailFilter }]
              : []),
          ],
        });
      }

      if (query.vehicle_number || query.trucker_id) {
        andFilters.push({
          land_details: {
            deleted_at: null,
            ...(query.vehicle_number
              ? {
                  vehicle_number: {
                    contains: query.vehicle_number,
                    mode: "insensitive" as const,
                  },
                }
              : {}),
            ...(query.trucker_id ? { trucker_id: query.trucker_id } : {}),
          },
        });
      }

      if (query.tracking_number) {
        andFilters.push({
          courier_details: {
            deleted_at: null,
            tracking_number: {
              contains: query.tracking_number,
              mode: "insensitive",
            },
          },
        });
      }

      if (query.service_category) {
        andFilters.push({
          service_job_details: {
            deleted_at: null,
            service_category: query.service_category,
          },
        });
      }

      if (andFilters.length) {
        where.AND = andFilters;
      }

      const [data, total] = await Promise.all([
        tx.job.findMany({
          where,
          skip: (query.page - 1) * query.limit,
          take: query.limit,
          orderBy: { created_at: query.order },
          include: {
            service_job_details: {
              where: { deleted_at: null },
              select: {
                service_category: true,
                job_date: true,
                package_type: true,
              },
            },
          },
        }),
        tx.job.count({ where }),
      ]);

      const enriched = await this.masterLabels.enrichRows(tenantId, data, tx);
      const withServiceSummary = enriched.map((row: Record<string, unknown>) => {
        const det = row.service_job_details as
          | {
              service_category?: string | null;
              job_date?: Date | null;
              package_type?: string | null;
            }
          | null
          | undefined;
        if (!det) return row;
        return {
          ...row,
          service_job_details: {
            service_category: det.service_category ?? null,
            job_date: det.job_date ?? null,
            package_type: det.package_type ?? null,
          },
        };
      });

      return {
        success: true,
        data: withServiceSummary,
        meta: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit) || 1,
          // Matches GET /jobs/dashboard-counts job_count for same branch/job_type.
          visibility_total: visibilityTotal,
          visible_job_types: visibleJobTypes,
        },
      };
    });
  }

  /**
   * Accounts tab: COMPLETED | DELIVERED | CLOSED jobs.
   * Gated by jobs.accounts.view (not ops job_type scope).
   */
  async findAccountsJobs(
    tenantId: string,
    query: {
      page?: number;
      limit?: number;
      search?: string;
      branch_id?: string;
      from_date?: string;
      to_date?: string;
    },
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const where: Prisma.JobWhereInput = {
        tenant_id: tenantId,
        deleted_at: null,
        status: { in: ["COMPLETED", "DELIVERED", "CLOSED"] },
        ...(query.branch_id ? { branch_id: query.branch_id } : {}),
      };
      const andFilters: Prisma.JobWhereInput[] = [];
      if (query.from_date || query.to_date) {
        const range: Prisma.DateTimeFilter = {};
        if (query.from_date) range.gte = new Date(query.from_date);
        if (query.to_date) range.lte = new Date(query.to_date);
        andFilters.push({
          OR: [{ job_date: range }, { updated_at: range }],
        });
      }
      if (query.search?.trim()) {
        const s = query.search.trim();
        andFilters.push({
          OR: [
            { job_number: { contains: s, mode: "insensitive" } },
            { commodity: { contains: s, mode: "insensitive" } },
          ],
        });
      }
      if (andFilters.length) where.AND = andFilters;

      const [rows, total] = await Promise.all([
        tx.job.findMany({
          where,
          skip: (page - 1) * limit,
          take: limit,
          orderBy: { updated_at: "desc" },
          select: {
            id: true,
            job_number: true,
            job_type: true,
            status: true,
            status_code: true,
            branch_id: true,
            department_id: true,
            shipper_id: true,
            consignee_id: true,
            billing_party_id: true,
            job_date: true,
            etd: true,
            eta: true,
            updated_at: true,
          },
        }),
        tx.job.count({ where }),
      ]);

      const jobIds = rows.map((r) => r.id);
      const invoiceAgg =
        jobIds.length === 0
          ? []
          : await tx.invoice.groupBy({
              by: ["job_id", "invoice_type"],
              where: {
                tenant_id: tenantId,
                deleted_at: null,
                job_id: { in: jobIds },
              },
              _count: { _all: true },
            });
      const invByJob = new Map<
        string,
        { has_sale_invoice: boolean; has_purchase_invoice: boolean }
      >();
      for (const row of invoiceAgg) {
        if (!row.job_id) continue;
        const cur = invByJob.get(row.job_id) ?? {
          has_sale_invoice: false,
          has_purchase_invoice: false,
        };
        if (
          row.invoice_type === "CUSTOMER_INVOICE" ||
          row.invoice_type === "DEBIT_NOTE"
        ) {
          cur.has_sale_invoice = true;
        }
        if (
          row.invoice_type === "PURCHASE_INVOICE" ||
          row.invoice_type === "CREDIT_NOTE"
        ) {
          cur.has_purchase_invoice = true;
        }
        invByJob.set(row.job_id, cur);
      }

      const data = rows.map((r) => ({
        ...r,
        ...(invByJob.get(r.id) ?? {
          has_sale_invoice: false,
          has_purchase_invoice: false,
        }),
      }));

      return {
        success: true,
        data: await this.masterLabels.enrichRows(tenantId, data, tx),
        meta: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit) || 1,
          statuses: ["COMPLETED", "DELIVERED", "CLOSED"],
        },
      };
    });
  }

  async findOne(
    tenantId: string,
    id: string,
    permissions?: string[],
    actor?: {
      role?: string | null;
      permissions?: string[] | null;
      userId?: string | null;
    },
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.findFirst({
        where: { id, tenant_id: tenantId, deleted_at: null },
        include: {
          air_details: true,
          sea_fcl_details: {
            include: {
              containers: {
                where: { deleted_at: null },
                include: { cargo_lines: { where: { deleted_at: null } } },
              },
            },
          },
          sea_lcl_details: true,
          land_details: true,
          road_freight_details: true,
          courier_details: true,
          sea_fcl_booking_form: { include: { parties: true } },
          sea_lcl_booking_form: { include: { parties: true } },
          land_booking_form: { include: { parties: true } },
          road_freight_booking_form: { include: { parties: true } },
          courier_booking_form: { include: { parties: true } },
          customs_clearance_booking_form: { include: { parties: true } },
          warehouse_booking_form: { include: { parties: true } },
          service_job_details: true,
          customs_clearance_details: {
            include: {
              cargo_lines: {
                where: { deleted_at: null },
                orderBy: { line_no: "asc" },
              },
              checklist: {
                where: { deleted_at: null },
                orderBy: { sort_order: "asc" },
              },
            },
          },
          nvocc_details: {
            include: {
              voyage: true,
              booking: true,
            },
          },
          transport_requests: {
            where: { deleted_at: null },
            orderBy: { created_at: "desc" },
          },
          charges: {
            where: { deleted_at: null },
            orderBy: { created_at: "asc" },
          },
          milestones: {
            where: { deleted_at: null },
            orderBy: { created_at: "asc" },
          },
          notes_list: {
            where: { deleted_at: null },
            orderBy: { created_at: "desc" },
          },
          documents: {
            where: { deleted_at: null },
            orderBy: { created_at: "desc" },
          },
          bills_of_lading: {
            where: { deleted_at: null },
            orderBy: { created_at: "desc" },
          },
          cargo_lines: {
            where: { deleted_at: null },
            orderBy: { created_at: "asc" },
          },
          stuffing_records: {
            where: { deleted_at: null },
            orderBy: { stuffing_date: "desc" },
          },
          house_jobs: {
            where: { deleted_at: null },
            select: {
              id: true,
              job_number: true,
              status: true,
              shipper_id: true,
            },
          },
        },
      });

      if (!job) {
        throw new NotFoundException("Job not found.");
      }

      const visible = actor?.userId
        ? await resolveVisibleJobTypes(tx, tenantId, actor.userId, actor.role)
        : null;
      const allowed = actor?.userId
        ? visible === null || visible.includes(job.job_type)
        : !permissions ||
          canSeeJobTypeForActor(permissions, job.job_type, actor?.role);
      if (!allowed) {
        throw new ForbiddenException(
          `You do not have access to ${job.job_type} jobs.`,
        );
      }

      return this.enrichJobDetail(tenantId, job, tx);
    });
  }

  async getHouseJobs(tenantId: string, masterId: string) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const master = await tx.job.findFirst({
        where: { id: masterId, tenant_id: tenantId, deleted_at: null },
      });

      if (!master) {
        throw new NotFoundException("Job not found.");
      }

      const houses = await tx.job.findMany({
        where: {
          tenant_id: tenantId,
          parent_job_id: masterId,
          deleted_at: null,
          is_sub_job: false,
        },
        include: {
          sea_lcl_details: {
            select: { hbl_number: true, mbl_number: true },
          },
        },
        orderBy: { created_at: "asc" },
      });

      const houseIds = houses.map((h) => h.id);
      const partyIds = [
        ...new Set(
          houses
            .flatMap((h) => [h.shipper_id, h.consignee_id])
            .filter((id): id is string => !!id),
        ),
      ];
      const parties = partyIds.length
        ? await tx.party.findMany({
            where: { tenant_id: tenantId, id: { in: partyIds } },
            select: { id: true, name: true, code: true },
          })
        : [];
      const partyMap = new Map(parties.map((p) => [p.id, p]));

      const invoiced = houseIds.length
        ? await tx.invoice.findMany({
            where: {
              tenant_id: tenantId,
              job_id: { in: houseIds },
              deleted_at: null,
              invoice_type: "CUSTOMER_INVOICE",
            },
            select: { job_id: true },
            distinct: ["job_id"],
          })
        : [];
      const invoicedSet = new Set(
        invoiced.map((i) => i.job_id).filter(Boolean) as string[],
      );

      return houses.map((h) => ({
        id: h.id,
        job_number: h.job_number,
        status: h.status,
        job_type: h.job_type,
        shipper_id: h.shipper_id,
        consignee_id: h.consignee_id,
        shipper: h.shipper_id ? (partyMap.get(h.shipper_id) ?? null) : null,
        consignee: h.consignee_id
          ? (partyMap.get(h.consignee_id) ?? null)
          : null,
        gross_weight: h.gross_weight,
        chargeable_weight: h.chargeable_weight,
        volume_cbm: h.volume_cbm,
        pieces: h.pieces,
        hbl_number: h.sea_lcl_details?.hbl_number ?? null,
        mbl_number: h.sea_lcl_details?.mbl_number ?? null,
        has_sale_invoice: invoicedSet.has(h.id),
        created_at: h.created_at,
        updated_at: h.updated_at,
      }));
    });
  }

  async createHouseJob(
    tenantId: string,
    masterId: string,
    dto: {
      shipper_id: string;
      consignee_id?: string;
      billing_party_id?: string;
      agent_id?: string;
      salesperson_id?: string;
      commodity?: string;
      hs_code?: string;
      gross_weight?: number;
      chargeable_weight?: number;
      volume_cbm?: number;
      pieces?: number;
      hbl_number?: string;
      notes?: string;
      customer_remarks?: string;
    },
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const master = await tx.job.findFirst({
        where: { id: masterId, tenant_id: tenantId, deleted_at: null },
        include: { sea_lcl_details: true },
      });
      if (!master) throw new NotFoundException("Master job not found.");
      if (master.parent_job_id) {
        throw new BadRequestException(
          "Cannot create a house under another house job.",
        );
      }
      if (master.is_sub_job) {
        throw new BadRequestException(
          "Cannot create a house under an operational sub-job.",
        );
      }
      if (
        master.job_type !== "SEA_LCL_EXPORT" &&
        master.job_type !== "SEA_LCL_IMPORT"
      ) {
        throw new BadRequestException(
          "POST /house-jobs currently supports Sea LCL masters only.",
        );
      }

      await this.assertPartyExistsTx(tx, tenantId, dto.shipper_id, "Shipper");
      if (dto.consignee_id) {
        await this.assertPartyExistsTx(
          tx,
          tenantId,
          dto.consignee_id,
          "Consignee",
        );
      }
      if (dto.billing_party_id) {
        await this.assertPartyExistsTx(
          tx,
          tenantId,
          dto.billing_party_id,
          "Billing party",
        );
      }
      if (dto.agent_id) {
        await this.assertPartyExistsTx(tx, tenantId, dto.agent_id, "Agent");
      }

      const branchCode = master.branch_id
        ? (
            await tx.branch.findFirst({
              where: {
                id: master.branch_id,
                tenant_id: tenantId,
                deleted_at: null,
              },
              select: { code: true },
            })
          )?.code
        : undefined;

      const jobNumber = await this.numberGenerator.generate(
        tenantId,
        "JOB_NUMBER",
        {
          extraSegment: JOB_TYPE_CODE[master.job_type],
          branchCode,
        },
      );

      const jobDate = await this.jobDates.resolveForJob(tenantId, {
        job_type: master.job_type,
        etd: master.etd ?? undefined,
        eta: master.eta ?? undefined,
      });

      const house = await tx.job.create({
        data: {
          tenant_id: tenantId,
          company_id: master.company_id,
          job_number: jobNumber,
          tracking_token: mintTrackingToken(),
          barcode_value: barcodeFromJobNumber(jobNumber),
          job_type: master.job_type,
          status: "BOOKING_CONFIRMED",
          status_code: "BOOKING_CONFIRMED",
          job_date: jobDate,
          branch_id: master.branch_id,
          department_id: master.department_id,
          parent_job_id: masterId,
          is_consolidation: false,
          shipper_id: dto.shipper_id,
          consignee_id: dto.consignee_id,
          billing_party_id: dto.billing_party_id,
          agent_id: dto.agent_id,
          salesperson_id: dto.salesperson_id,
          origin_port_id: master.origin_port_id,
          dest_port_id: master.dest_port_id,
          commodity: dto.commodity,
          hs_code: dto.hs_code,
          gross_weight: dto.gross_weight,
          chargeable_weight: dto.chargeable_weight,
          volume_cbm: dto.volume_cbm,
          pieces: dto.pieces,
          notes: dto.notes,
          customer_remarks: dto.customer_remarks,
          etd: master.etd,
          eta: master.eta,
          vessel_name: master.vessel_name,
          voyage_number: master.voyage_number,
          line_code: master.line_code,
          service_scope: master.service_scope,
          created_by: actorId,
          updated_by: actorId,
        },
      });

      await this.jobOrganizations.seedFromJobFks(
        tx,
        tenantId,
        house.id,
        {
          shipper_id: house.shipper_id,
          consignee_id: house.consignee_id,
          billing_party_id: house.billing_party_id,
          agent_id: house.agent_id,
          overseas_agent_id: house.overseas_agent_id,
        },
        actorId,
      );

      await seedJobTypeExtras(tx, tenantId, house.id, master.job_type, actorId);
      await this.copySharedLclDetailFromMaster(
        tx,
        tenantId,
        masterId,
        house.id,
        actorId,
        dto.hbl_number,
      );

      if (!master.is_consolidation) {
        await tx.job.update({
          where: { id: masterId },
          data: { is_consolidation: true, updated_by: actorId },
        });
      }

      const warnings = await this.cbmCapacityWarnings(
        tx,
        tenantId,
        masterId,
        Number(dto.volume_cbm ?? 0),
      );

      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "CONSOL_HOUSE_CREATE",
          entity: "JOB",
          entity_id: house.id,
          new_values: {
            parent_job_id: masterId,
            job_number: house.job_number,
          },
          metadata: { warnings },
        },
      });

      return { success: true, data: house, warnings };
    });
  }

  private async copySharedLclDetailFromMaster(
    tx: Prisma.TransactionClient,
    tenantId: string,
    masterId: string,
    houseId: string,
    actorId?: string,
    hblNumber?: string | null,
  ) {
    const masterDetail = await tx.seaLclJobDetail.findFirst({
      where: { job_id: masterId, tenant_id: tenantId, deleted_at: null },
    });
    if (!masterDetail) return;

    const houseDetail = await tx.seaLclJobDetail.findFirst({
      where: { job_id: houseId, tenant_id: tenantId, deleted_at: null },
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
        ...(hblNumber !== undefined
          ? { hbl_number: hblNumber || null }
          : {}),
        updated_by: actorId,
      },
    });
  }

  /** Soft CBM capacity check — returns warnings, never throws. */
  private async cbmCapacityWarnings(
    tx: Prisma.TransactionClient,
    tenantId: string,
    masterId: string,
    additionalCbm = 0,
  ): Promise<string[]> {
    const warnings: string[] = [];
    const containers = await tx.jobContainer.findMany({
      where: { tenant_id: tenantId, job_id: masterId, deleted_at: null },
      select: {
        cubic_capacity: true,
        container_type_id: true,
      },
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
    const typeCbmMap = new Map(
      types.map((t) => [t.id, Number(t.volume_cbm ?? 0)]),
    );
    let capacity = containers.reduce((sum, c) => {
      const cap = Number(
        c.cubic_capacity ?? typeCbmMap.get(c.container_type_id) ?? 0,
      );
      return sum + (Number.isFinite(cap) ? cap : 0);
    }, 0);

    if (capacity <= 0) {
      const master = await tx.job.findFirst({
        where: { id: masterId },
        select: { container_type_id: true, container_count: true },
      });
      let typeCbm = 0;
      if (master?.container_type_id) {
        const ct = await tx.containerType.findFirst({
          where: { id: master.container_type_id, tenant_id: tenantId },
          select: { volume_cbm: true },
        });
        typeCbm = Number(ct?.volume_cbm ?? 0);
      }
      const count = master?.container_count ?? 1;
      capacity = typeCbm * Math.max(count, 1);
    }

    if (capacity <= 0) return warnings;

    const houses = await tx.job.findMany({
      where: {
        tenant_id: tenantId,
        parent_job_id: masterId,
        deleted_at: null,
      },
      select: { volume_cbm: true },
    });
    const used =
      houses.reduce((s, h) => s + Number(h.volume_cbm ?? 0), 0) +
      additionalCbm;
    const utilization = (used / capacity) * 100;
    if (used > capacity) {
      warnings.push(
        `House CBM (${used.toFixed(3)}) exceeds master capacity (${capacity.toFixed(3)}) — utilization ${utilization.toFixed(1)}%.`,
      );
    }
    return warnings;
  }

  assertHouseSharedFieldLock(
    parentJobId: string | null | undefined,
    touchedShared: boolean,
  ) {
    if (parentJobId && touchedShared) {
      throw new BadRequestException(
        "Shared transport fields are owned by the master consolidation job.",
      );
    }
  }

  async getMilestones(tenantId: string, jobId: string) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);

      return tx.jobMilestone.findMany({
        where: { tenant_id: tenantId, job_id: jobId, deleted_at: null },
        orderBy: { created_at: "asc" },
      });
    });
  }

  async getPnl(tenantId: string, jobId: string) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await this.getOrThrow(tx, tenantId, jobId);

      const charges = await tx.jobCharge.findMany({
        where: { tenant_id: tenantId, job_id: jobId, deleted_at: null },
        orderBy: [{ line_no: "asc" }, { created_at: "asc" }],
      });

      // Dual-sided costing: a single charge may have both sale_amount and cost_amount.
      const toRevenueLine = (c: (typeof charges)[number]) => {
        const hasSale =
          c.sale_amount != null || (!c.is_cost && c.amount != null);
        if (!hasSale) return null;
        const amount = Number(
          c.sale_amount ?? (!c.is_cost ? c.amount : 0) ?? 0,
        );
        const ex = Number(c.sale_ex_rate ?? c.exchange_rate ?? 1);
        return {
          id: c.id,
          charge_code_id: c.charge_code_id,
          description: c.description,
          amount,
          currency: c.sale_currency ?? c.currency_code,
          amount_base: amount * ex,
          party_id: c.sale_party_id ?? c.party_id,
          is_provisional: c.is_provisional,
          is_reimbursable: c.is_reimbursable,
        };
      };
      const toCostLine = (c: (typeof charges)[number]) => {
        const hasCost =
          c.cost_amount != null || (c.is_cost && c.amount != null);
        if (!hasCost) return null;
        const amount = Number(
          c.cost_amount ?? (c.is_cost ? c.amount : 0) ?? 0,
        );
        const ex = Number(c.cost_ex_rate ?? c.exchange_rate ?? 1);
        return {
          id: c.id,
          charge_code_id: c.charge_code_id,
          description: c.description,
          amount,
          currency: c.cost_currency ?? c.currency_code,
          amount_base: amount * ex,
          party_id: c.cost_party_id ?? c.party_id,
          is_provisional: c.is_provisional,
          is_reimbursable: c.is_reimbursable,
        };
      };

      const confirmed = charges.filter((c) => !c.is_provisional);
      const provisional = charges.filter((c) => c.is_provisional);

      const revenueLines = confirmed
        .map(toRevenueLine)
        .filter((x): x is NonNullable<typeof x> => x != null);
      const costLines = confirmed
        .map(toCostLine)
        .filter((x): x is NonNullable<typeof x> => x != null);
      const provisionalRevenue = provisional
        .map(toRevenueLine)
        .filter((x): x is NonNullable<typeof x> => x != null);
      const provisionalCost = provisional
        .map(toCostLine)
        .filter((x): x is NonNullable<typeof x> => x != null);

      const sumBase = (rows: { amount_base: number }[]) =>
        rows.reduce((s, r) => s + r.amount_base, 0);

      const revenueTotal = sumBase(revenueLines);
      const costTotal = sumBase(costLines);
      const gpAmount = revenueTotal - costTotal;
      const provRev = sumBase(provisionalRevenue);
      const provCost = sumBase(provisionalCost);

      const reimbursableRevenue = sumBase(
        revenueLines.filter((r) => r.is_reimbursable),
      );
      const reimbursableCost = sumBase(
        costLines.filter((r) => r.is_reimbursable),
      );
      const serviceFeeRevenue = revenueTotal - reimbursableRevenue;
      const serviceFeeCost = costTotal - reimbursableCost;

      // Keep job totals in sync when P&L is opened (demo / ops convenience).
      if (
        Math.abs(Number(job.revenue_total) - revenueTotal) > 0.01 ||
        Math.abs(Number(job.cost_total) - costTotal) > 0.01
      ) {
        await tx.job.update({
          where: { id: jobId },
          data: {
            revenue_total: revenueTotal,
            cost_total: costTotal,
            gp_amount: gpAmount,
            gp_percent:
              revenueTotal > 0 ? (gpAmount / revenueTotal) * 100 : 0,
          },
        });
      }

      return {
        job_id: job.id,
        job_number: job.job_number,
        revenue_total: revenueTotal,
        cost_total: costTotal,
        gp_amount: gpAmount,
        gp_percent: revenueTotal > 0 ? (gpAmount / revenueTotal) * 100 : 0,
        reimbursable_revenue: reimbursableRevenue,
        reimbursable_cost: reimbursableCost,
        service_fee_revenue: serviceFeeRevenue,
        service_fee_cost: serviceFeeCost,
        revenue_lines: revenueLines,
        cost_lines: costLines,
        lines: charges.map((c) => ({
          id: c.id,
          description: c.description,
          charge_code_id: c.charge_code_id,
          sale: toRevenueLine(c),
          cost: toCostLine(c),
          gp_amount: c.gp_amount != null ? Number(c.gp_amount) : null,
          is_provisional: c.is_provisional,
          is_reimbursable: c.is_reimbursable,
        })),
        provisional: {
          revenue_total: provRev,
          cost_total: provCost,
          gp_amount: provRev - provCost,
          revenue_lines: provisionalRevenue,
          cost_lines: provisionalCost,
        },
      };
    });
  }

  // ============================================================
  // UPDATE
  // ============================================================

  async update(
    tenantId: string,
    id: string,
    dto: UpdateJobDto,
    actorId?: string,
    access?: { permissions?: string[] | null; role?: string | null },
  ): Promise<Job> {
    await this.assertCompanyExists(tenantId, dto.company_id);
    await this.assertBranchExists(tenantId, dto.branch_id);
    await this.assertDepartmentExists(tenantId, dto.department_id);
    const originPortId = await this.resolveOriginPortId(tenantId, dto, actorId);
    const destPortId = await this.resolveDestPortId(tenantId, dto, actorId);
    await this.assertPortExists(tenantId, originPortId, "Origin port");
    await this.assertPortExists(tenantId, destPortId, "Destination port");

    if (dto.shipper_id)
      await this.assertPartyExists(tenantId, dto.shipper_id, "Shipper");
    if (dto.consignee_id)
      await this.assertPartyExists(tenantId, dto.consignee_id, "Consignee");
    if (dto.billing_party_id)
      await this.assertPartyExists(
        tenantId,
        dto.billing_party_id,
        "Billing party",
      );
    if (dto.agent_id)
      await this.assertPartyExists(tenantId, dto.agent_id, "Agent");

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const existing = await this.getOrThrow(tx, tenantId, id);
      this.assertDepartmentAccess(existing, access, "write");

      assertJobMutable(existing.status);
      assertServiceJobOpsEditable(existing.job_type, existing.status);

      const {
        etd,
        eta,
        create_origin_port: _co,
        create_dest_port: _cd,
        is_consolidation: isConsolPatch,
        d2d_air_details: _d2dAir,
        d2d_sea_details: _d2dSea,
        load_type: _loadType,
        job_type: jobTypePatch,
        service_job_details: serviceJobDetailsPatch,
        ...rest
      } = dto as UpdateJobDto & { is_consolidation?: boolean };

      const touchesShared =
        originPortId !== undefined ||
        destPortId !== undefined ||
        etd !== undefined ||
        eta !== undefined ||
        (rest as { vessel_name?: unknown }).vessel_name !== undefined ||
        (rest as { voyage_number?: unknown }).voyage_number !== undefined ||
        (rest as { line_code?: unknown }).line_code !== undefined;
      this.assertHouseSharedFieldLock(existing.parent_job_id, touchesShared);

      if (isConsolPatch === true && existing.parent_job_id) {
        throw new BadRequestException(
          "is_consolidation cannot be set on a house job.",
        );
      }

      let resolvedJobType: JobType | undefined;
      if (jobTypePatch !== undefined) {
        resolvedJobType = D2dBookingService.normalizeCreateInput({
          job_type: String(jobTypePatch),
          tags: existing.tags,
        }).jobType;
      }

      const updateData: Prisma.JobUncheckedUpdateInput = {
        ...(rest as Prisma.JobUncheckedUpdateInput),
        ...(resolvedJobType !== undefined
          ? { job_type: resolvedJobType }
          : {}),
        ...(isConsolPatch !== undefined
          ? { is_consolidation: isConsolPatch }
          : {}),
        ...(originPortId !== undefined
          ? { origin_port_id: originPortId }
          : {}),
        ...(destPortId !== undefined ? { dest_port_id: destPortId } : {}),
        ...(etd ? { etd: new Date(etd) } : {}),
        ...(eta ? { eta: new Date(eta) } : {}),
        updated_by: actorId,
      };

      const updated = await tx.job.update({
        where: { id },
        data: updateData,
      });

      if (
        dto.shipper_id !== undefined ||
        dto.consignee_id !== undefined ||
        dto.billing_party_id !== undefined ||
        dto.agent_id !== undefined ||
        (dto as { overseas_agent_id?: string }).overseas_agent_id !== undefined
      ) {
        await this.jobOrganizations.seedFromJobFks(
          tx,
          tenantId,
          id,
          {
            shipper_id: updated.shipper_id,
            consignee_id: updated.consignee_id,
            billing_party_id: updated.billing_party_id,
            agent_id: updated.agent_id,
            overseas_agent_id: updated.overseas_agent_id,
          },
          actorId,
        );
      }

      if (serviceJobDetailsPatch && updated.job_type === "SERVICE_JOB") {
        await this.upsertServiceJobDetailsTx(
          tx,
          tenantId,
          id,
          serviceJobDetailsPatch,
          actorId,
        );
        await this.maybeAdvanceServiceJobInProgress(
          tx,
          tenantId,
          id,
          serviceJobDetailsPatch,
          actorId,
        );
      }

      if (
        updated.job_type === "SERVICE_JOB" &&
        updated.status === "OPEN" &&
        (dto.agent_id || updated.agent_id)
      ) {
        await tx.job.updateMany({
          where: {
            id,
            tenant_id: tenantId,
            status: "OPEN",
            deleted_at: null,
          },
          data: {
            status: "IN_PROGRESS",
            status_code: "IN_PROGRESS",
            updated_by: actorId,
          },
        });
      }

      return updated;
    });
  }

  async getCloseChecklist(tenantId: string, id: string) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await this.getOrThrow(tx, tenantId, id);

      const [uninvoicedSaleCharges, unpostedVouchers, openShipments, openHouses] =
        await Promise.all([
          tx.jobCharge.findMany({
            where: {
              tenant_id: tenantId,
              job_id: id,
              deleted_at: null,
              is_cost: false,
              is_billable: true,
              is_invoiced: false,
            },
            select: {
              id: true,
              description: true,
              amount: true,
              currency_code: true,
            },
          }),
          tx.voucher.findMany({
            where: {
              tenant_id: tenantId,
              job_id: id,
              deleted_at: null,
              status: "DRAFT",
            },
            select: {
              id: true,
              voucher_number: true,
              voucher_type: true,
              status: true,
            },
          }),
          tx.shipment.findMany({
            where: {
              tenant_id: tenantId,
              job_id: id,
              deleted_at: null,
              status: { notIn: ["COMPLETED", "CANCELLED"] },
            },
            select: {
              id: true,
              shipment_number: true,
              status: true,
            },
          }),
          job.is_consolidation && !job.parent_job_id
            ? tx.job.findMany({
                where: {
                  tenant_id: tenantId,
                  parent_job_id: id,
                  deleted_at: null,
                  is_sub_job: false,
                  status: { notIn: ["COMPLETED", "CANCELLED", "CLOSED"] },
                },
                select: {
                  id: true,
                  job_number: true,
                  status: true,
                },
              })
            : Promise.resolve([]),
        ]);

      const blockers: Array<{
        code: string;
        message: string;
        count: number;
        items: unknown[];
      }> = [];

      if (uninvoicedSaleCharges.length > 0) {
        blockers.push({
          code: "UNINVOICED_SALE_CHARGES",
          message: "Job has billable sale charges that are not invoiced.",
          count: uninvoicedSaleCharges.length,
          items: uninvoicedSaleCharges,
        });
      }
      if (unpostedVouchers.length > 0) {
        blockers.push({
          code: "UNPOSTED_VOUCHERS",
          message: "Job has draft vouchers that are not posted.",
          count: unpostedVouchers.length,
          items: unpostedVouchers,
        });
      }
      if (openShipments.length > 0) {
        blockers.push({
          code: "OPEN_SHIPMENTS",
          message: "Attached shipments are not COMPLETED (or CANCELLED).",
          count: openShipments.length,
          items: openShipments,
        });
      }
      if (openHouses.length > 0) {
        blockers.push({
          code: "OPEN_HOUSE_JOBS",
          message:
            "Consolidation master has house jobs that are not COMPLETED, CLOSED, or CANCELLED.",
          count: openHouses.length,
          items: openHouses,
        });
      }

      return {
        can_close: blockers.length === 0,
        blockers,
      };
    });
  }

  async closeJob(
    tenantId: string,
    id: string,
    actorId?: string,
    dto?: CloseJobDto,
    access?: { permissions?: string[] | null; role?: string | null },
  ): Promise<Job> {
    const force = dto?.force === true;
    const reason = dto?.reason?.trim();
    if (!force && (!reason || reason.length < 3)) {
      throw new BadRequestException(
        "Close reason is required (min 3 characters).",
      );
    }
    if (!force) {
      const checklist = await this.getCloseChecklist(tenantId, id);
      if (!checklist.can_close) {
        throw new BadRequestException({
          message: "Job cannot be closed until checklist blockers are cleared.",
          blockers: checklist.blockers,
        });
      }
    }

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await this.getOrThrow(tx, tenantId, id);
      this.assertDepartmentAccess(job, access, "write");

      if (job.status === "CLOSED") {
        throw new ConflictException("Job is already closed.");
      }

      if (job.status === "CANCELLED") {
        throw new BadRequestException("Cannot close a cancelled job.");
      }

      if (job.job_type === "SERVICE_JOB") {
        const openAr = await tx.invoice.aggregate({
          where: {
            tenant_id: tenantId,
            job_id: id,
            deleted_at: null,
            invoice_type: { in: ["CUSTOMER_INVOICE", "DEBIT_NOTE"] },
            status: { notIn: ["CANCELLED", "VOID", "DRAFT"] },
            balance_due: { gt: 0.0001 },
          },
          _count: { _all: true },
        });
        if (openAr._count._all > 0) {
          if (!force || !isTenantAdminRole(access?.role)) {
            throw new BadRequestException(
              "Cannot close Service Job while open AR remains. Settle invoices or close with Tenant Admin force + reason.",
            );
          }
        }
      }

      if (job.is_consolidation && !job.parent_job_id) {
        const openChildren = await tx.job.count({
          where: {
            tenant_id: tenantId,
            parent_job_id: id,
            deleted_at: null,
            is_sub_job: false,
            status: { notIn: ["COMPLETED", "CANCELLED", "CLOSED"] },
          },
        });
        if (openChildren > 0) {
          throw new BadRequestException(
            `Cannot close consolidation master while ${openChildren} house job(s) are still open.`,
          );
        }
      }

      const closedAt = new Date();
      const updated = await tx.job.update({
        where: { id },
        data: {
          status: "CLOSED",
          status_code: "CLOSED",
          close_reason: reason || job.close_reason,
          closed_at: closedAt,
          updated_by: actorId,
        },
      });

      if (job.job_type === "NVOCC_EXPORT" || job.job_type === "NVOCC_IMPORT") {
        await markJobMilestoneIfPresent(
          tx,
          tenantId,
          id,
          "JOB_CLOSED",
          new Date(),
          actorId,
        );
      }

      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "JOB_CLOSED",
          entity: "JOB",
          entity_id: id,
          old_values: { status: job.status },
          new_values: {
            status: "CLOSED",
            close_reason: reason ?? null,
            closed_at: closedAt.toISOString(),
          },
          metadata: { force: force === true, reason: reason ?? null },
        },
      });

      return updated;
    });
  }

  async cancelJob(
    tenantId: string,
    id: string,
    actorId?: string,
    access?: { permissions?: string[] | null; role?: string | null },
    dto?: { reason: string },
  ): Promise<Job> {
    const reason = dto?.reason?.trim();
    if (!reason || reason.length < 3) {
      throw new BadRequestException(
        "Cancel reason is required (min 3 characters).",
      );
    }

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await this.getOrThrow(tx, tenantId, id);
      this.assertDepartmentAccess(job, access, "write");

      if (job.status === "COMPLETED" || job.status === "CLOSED") {
        throw new BadRequestException(
          `Cannot cancel a ${job.status.toLowerCase()} job.`,
        );
      }

      if (job.status === "CANCELLED") {
        throw new ConflictException("Job is already cancelled.");
      }

      const cancelledAt = new Date();
      const updated = await tx.job.update({
        where: { id },
        data: {
          status: "CANCELLED",
          status_code: "CANCELLED",
          cancel_reason: reason,
          cancelled_at: cancelledAt,
          updated_by: actorId,
        },
      });

      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "JOB_CANCELLED",
          entity: "JOB",
          entity_id: id,
          old_values: { status: job.status },
          new_values: {
            status: "CANCELLED",
            cancel_reason: reason,
            cancelled_at: cancelledAt.toISOString(),
          },
          metadata: { reason },
        },
      });

      return updated;
    });
  }

  async softDelete(
    tenantId: string,
    id: string,
    actorId?: string,
    access?: { permissions?: string[] | null; role?: string | null },
  ): Promise<void> {
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await this.getOrThrow(tx, tenantId, id);
      this.assertDepartmentAccess(job, access, "write");

      if (
        job.status !== "CANCELLED" &&
        job.status !== "COMPLETED" &&
        job.status !== "CLOSED"
      ) {
        throw new BadRequestException(
          "Only COMPLETED, CLOSED, or CANCELLED jobs can be deleted.",
        );
      }

      await tx.job.update({
        where: { id },
        data: { deleted_at: new Date(), updated_by: actorId },
      });

      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "JOB_DELETED",
          entity: "JOB",
          entity_id: id,
          old_values: { status: job.status },
          new_values: { deleted: true },
        },
      });
    });
  }

  // ============================================================
  // AIR EXPORT DETAILS
  // ============================================================

  async updateAirDetails(
    tenantId: string,
    jobId: string,
    dto: UpdateAirJobDetailDto,
    actorId?: string,
  ) {
    if (dto.airline_id) {
      const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.airline.findFirst({
          where: { id: dto.airline_id, tenant_id: tenantId, deleted_at: null },
        }),
      );
      if (!exists) throw new NotFoundException("Airline not found.");
    }

    for (const partyId of [
      dto.agent_at_origin_id,
      dto.notify_party_id,
      dto.customs_broker_id,
    ]) {
      if (partyId) await this.assertPartyExists(tenantId, partyId, "Party");
    }

    if (dto.origin_airport_id) {
      const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.airport.findFirst({
          where: {
            id: dto.origin_airport_id,
            tenant_id: tenantId,
            deleted_at: null,
          },
        }),
      );
      if (!exists) throw new NotFoundException("Origin airport not found.");
    }

    if (dto.dest_airport_id) {
      const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.airport.findFirst({
          where: {
            id: dto.dest_airport_id,
            tenant_id: tenantId,
            deleted_at: null,
          },
        }),
      );
      if (!exists)
        throw new NotFoundException("Destination airport not found.");
    }

    if (dto.originating_branch_id) {
      const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.branch.findFirst({
          where: {
            id: dto.originating_branch_id,
            tenant_id: tenantId,
            deleted_at: null,
          },
        }),
      );
      if (!exists) throw new NotFoundException("Originating branch not found.");
    }

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.findFirst({
        where: { id: jobId, tenant_id: tenantId, deleted_at: null },
      });

      if (!job) {
        throw new NotFoundException("Job not found.");
      }

      if (job.job_type !== "AIR_EXPORT" && job.job_type !== "AIR_IMPORT") {
        throw new BadRequestException(
          "This job is not an Air Export or Air Import job.",
        );
      }

      const detail = await tx.airJobDetail.findFirst({
        where: { job_id: jobId, tenant_id: tenantId },
      });
      if (!detail) {
        throw new NotFoundException("Air job details not found.");
      }

      const {
        flight_date,
        actual_eta,
        customs_clearance_date,
        storage_start_date,
        mawb_number_from_origin,
        ...rest
      } = dto;

      const updated = await tx.airJobDetail.update({
        where: { job_id: jobId },
        data: {
          ...rest,
          ...(flight_date ? { flight_date: new Date(flight_date) } : {}),
          ...(actual_eta ? { actual_eta: new Date(actual_eta) } : {}),
          ...(customs_clearance_date
            ? { customs_clearance_date: new Date(customs_clearance_date) }
            : {}),
          ...(storage_start_date
            ? { storage_start_date: new Date(storage_start_date) }
            : {}),
          updated_by: actorId,
        },
      });

      if (
        job.job_type === "AIR_IMPORT" &&
        mawb_number_from_origin?.trim() &&
        !detail.mawb_number_from_origin?.trim()
      ) {
        await this.markMilestoneIfPresent(
          tx,
          tenantId,
          jobId,
          AIR_IMPORT_MAWB_RECEIVED_MILESTONE,
          new Date(),
          actorId,
        );
      }

      return updated;
    });
  }

  // ============================================================
  // SEA FCL DETAILS
  // ============================================================

  async updateSeaFclDetails(
    tenantId: string,
    jobId: string,
    dto: UpdateSeaFclJobDetailDto,
    actorId?: string,
  ) {
    if (dto.shipping_line_id) {
      const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.shippingLine.findFirst({
          where: {
            id: dto.shipping_line_id,
            tenant_id: tenantId,
            deleted_at: null,
          },
        }),
      );
      if (!exists) throw new NotFoundException("Shipping line not found.");
    }

    if (dto.vessel_id) {
      const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.vessel.findFirst({
          where: { id: dto.vessel_id, tenant_id: tenantId, deleted_at: null },
        }),
      );
      if (!exists) throw new NotFoundException("Vessel not found.");
    }

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.findFirst({
        where: { id: jobId, tenant_id: tenantId, deleted_at: null },
      });

      if (!job) {
        throw new NotFoundException("Job not found.");
      }

      if (
        job.job_type !== "SEA_FCL_EXPORT" &&
        job.job_type !== "SEA_FCL_IMPORT"
      ) {
        throw new BadRequestException("This job is not a Sea FCL job.");
      }

      const detail = await tx.seaFclJobDetail.findFirst({
        where: { job_id: jobId, tenant_id: tenantId },
      });

      if (!detail) {
        throw new NotFoundException("Sea FCL details not found for this job.");
      }

      const {
        si_cutoff,
        vgm_cutoff,
        cy_cutoff,
        etd,
        eta,
        stuffing_date,
        si_submitted_at,
        vgm_submitted_at,
        stuffing_location,
        vgm_method,
        sailed_at,
        actual_eta,
        customs_clearance_date,
        cfs_storage_start_date,
        customs_status,
        ...rest
      } = dto;

      return tx.seaFclJobDetail.update({
        where: { job_id: jobId },
        data: {
          ...rest,
          ...(stuffing_location !== undefined
            ? { stuffing_location: stuffing_location as StuffingLocationType }
            : {}),
          ...(vgm_method !== undefined
            ? { vgm_method: vgm_method as VgmMethod }
            : {}),
          ...(customs_status !== undefined
            ? {
                customs_status:
                  customs_status as import("@prisma/client").CustomsClearanceStatus,
              }
            : {}),
          ...(si_cutoff ? { si_cutoff: new Date(si_cutoff) } : {}),
          ...(vgm_cutoff ? { vgm_cutoff: new Date(vgm_cutoff) } : {}),
          ...(cy_cutoff ? { cy_cutoff: new Date(cy_cutoff) } : {}),
          ...(etd ? { etd: new Date(etd) } : {}),
          ...(eta ? { eta: new Date(eta) } : {}),
          ...(stuffing_date ? { stuffing_date: new Date(stuffing_date) } : {}),
          ...(si_submitted_at
            ? { si_submitted_at: new Date(si_submitted_at) }
            : {}),
          ...(vgm_submitted_at
            ? { vgm_submitted_at: new Date(vgm_submitted_at) }
            : {}),
          ...(sailed_at ? { sailed_at: new Date(sailed_at) } : {}),
          ...(actual_eta ? { actual_eta: new Date(actual_eta) } : {}),
          ...(customs_clearance_date
            ? { customs_clearance_date: new Date(customs_clearance_date) }
            : {}),
          ...(cfs_storage_start_date
            ? { cfs_storage_start_date: new Date(cfs_storage_start_date) }
            : {}),
          updated_by: actorId,
        },
      });
    });
  }

  async getCutoffStatus(tenantId: string, jobId: string) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const detail = await this.getSeaFclDetailOrThrow(tx, tenantId, jobId);
      const now = Date.now();

      const trafficLight = (cutoff: Date | null) => {
        if (!cutoff)
          return {
            cutoff: null,
            hours_remaining: null,
            status: "NONE" as const,
          };
        const hours = (cutoff.getTime() - now) / (1000 * 60 * 60);
        let status: "GREEN" | "AMBER" | "RED" = "GREEN";
        if (hours <= 0) status = "RED";
        else if (hours <= 24) status = "AMBER";
        return {
          cutoff: cutoff.toISOString(),
          hours_remaining: Math.round(hours * 10) / 10,
          status,
        };
      };

      return {
        job_id: jobId,
        si: trafficLight(detail.si_cutoff),
        vgm: trafficLight(detail.vgm_cutoff),
        cy: trafficLight(detail.cy_cutoff),
        si_submitted_at: detail.si_submitted_at,
        si_version: detail.si_version,
        vgm_submitted_at: detail.vgm_submitted_at,
        vgm_method: detail.vgm_method,
      };
    });
  }

  async submitSi(
    tenantId: string,
    jobId: string,
    dto: SubmitSiDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getSeaFclDetailOrThrow(tx, tenantId, jobId);
      const submittedAt = dto.si_submitted_at
        ? new Date(dto.si_submitted_at)
        : new Date();

      const detail = await tx.seaFclJobDetail.update({
        where: { job_id: jobId },
        data: {
          si_submitted_at: submittedAt,
          si_version: dto.si_version ?? 1,
          updated_by: actorId,
        },
      });

      await this.markMilestoneIfPresent(
        tx,
        tenantId,
        jobId,
        "SI_SUBMITTED",
        submittedAt,
        actorId,
      );
      return detail;
    });
  }

  async submitVgm(
    tenantId: string,
    jobId: string,
    dto: SubmitVgmDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getSeaFclDetailOrThrow(tx, tenantId, jobId);
      const submittedAt = dto.vgm_submitted_at
        ? new Date(dto.vgm_submitted_at)
        : new Date();

      const detail = await tx.seaFclJobDetail.update({
        where: { job_id: jobId },
        data: {
          vgm_submitted_at: submittedAt,
          vgm_method: (dto.vgm_method as VgmMethod) ?? VgmMethod.SM1,
          updated_by: actorId,
        },
      });

      await this.markMilestoneIfPresent(
        tx,
        tenantId,
        jobId,
        "VGM_SUBMITTED",
        submittedAt,
        actorId,
      );
      return detail;
    });
  }

  // ============================================================
  // SEA LCL DETAILS (Week 18 — Ch.12–13)
  // ============================================================

  async updateSeaLclDetails(
    tenantId: string,
    jobId: string,
    dto: UpdateSeaLclJobDetailDto,
    actorId?: string,
  ) {
    if (dto.shipping_line_id) {
      const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.shippingLine.findFirst({
          where: {
            id: dto.shipping_line_id,
            tenant_id: tenantId,
            deleted_at: null,
          },
        }),
      );
      if (!exists) throw new NotFoundException("Shipping line not found.");
    }

    if (dto.vessel_id) {
      const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.vessel.findFirst({
          where: { id: dto.vessel_id, tenant_id: tenantId, deleted_at: null },
        }),
      );
      if (!exists) throw new NotFoundException("Vessel not found.");
    }

    if (dto.cfs_warehouse_id) {
      const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.warehouse.findFirst({
          where: {
            id: dto.cfs_warehouse_id,
            tenant_id: tenantId,
            deleted_at: null,
          },
        }),
      );
      if (!exists) throw new NotFoundException("CFS warehouse not found.");
    }

    if (dto.customs_broker_id) {
      await this.assertPartyExists(
        tenantId,
        dto.customs_broker_id,
        "Customs broker",
      );
    }

    if (dto.wms_storage_charge_id) {
      const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.wmsStorageCharge.findFirst({
          where: {
            id: dto.wms_storage_charge_id,
            tenant_id: tenantId,
            deleted_at: null,
          },
        }),
      );
      if (!exists) throw new NotFoundException("WMS storage charge not found.");
    }

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.findFirst({
        where: { id: jobId, tenant_id: tenantId, deleted_at: null },
      });

      if (!job) {
        throw new NotFoundException("Job not found.");
      }

      if (
        job.job_type !== "SEA_LCL_EXPORT" &&
        job.job_type !== "SEA_LCL_IMPORT"
      ) {
        throw new BadRequestException("This job is not a Sea LCL job.");
      }

      const sharedLclKeys = [
        "shipping_line_id",
        "vessel_id",
        "voyage_number",
        "mbl_number",
        "booking_number",
        "carrier_booking_ref",
        "place_of_receipt",
        "place_of_delivery",
        "port_of_loading_id",
        "port_of_discharge_id",
        "etd",
        "eta",
        "sailed_at",
        "freight_terms",
        "mbl_number_from_line",
      ] as const;
      const touchesSharedLcl = sharedLclKeys.some(
        (k) => (dto as Record<string, unknown>)[k] !== undefined,
      );
      this.assertHouseSharedFieldLock(job.parent_job_id, touchesSharedLcl);

      const detail = await tx.seaLclJobDetail.findFirst({
        where: { job_id: jobId, tenant_id: tenantId },
      });

      if (!detail) {
        throw new NotFoundException("Sea LCL details not found for this job.");
      }

      const {
        si_cutoff,
        etd,
        eta,
        si_submitted_at,
        sailed_at,
        actual_eta,
        customs_clearance_date,
        cfs_storage_start_date,
        customs_status,
        storage_rate_basis,
        ...rest
      } = dto;

      const updated = await tx.seaLclJobDetail.update({
        where: { job_id: jobId },
        data: {
          ...rest,
          ...(customs_status !== undefined
            ? { customs_status: customs_status as CustomsClearanceStatus }
            : {}),
          ...(storage_rate_basis !== undefined
            ? { storage_rate_basis: storage_rate_basis as StorageRateBasis }
            : {}),
          ...(si_cutoff ? { si_cutoff: new Date(si_cutoff) } : {}),
          ...(etd ? { etd: new Date(etd) } : {}),
          ...(eta ? { eta: new Date(eta) } : {}),
          ...(si_submitted_at
            ? { si_submitted_at: new Date(si_submitted_at) }
            : {}),
          ...(sailed_at ? { sailed_at: new Date(sailed_at) } : {}),
          ...(actual_eta ? { actual_eta: new Date(actual_eta) } : {}),
          ...(customs_clearance_date
            ? { customs_clearance_date: new Date(customs_clearance_date) }
            : {}),
          ...(cfs_storage_start_date
            ? { cfs_storage_start_date: new Date(cfs_storage_start_date) }
            : {}),
          updated_by: actorId,
        },
      });

      if (
        job.job_type === "SEA_LCL_IMPORT" &&
        dto.mbl_number_from_line?.trim() &&
        !detail.mbl_number_from_line?.trim()
      ) {
        await this.markMilestoneIfPresent(
          tx,
          tenantId,
          jobId,
          SEA_LCL_IMPORT_MBL_RECEIVED_MILESTONE,
          new Date(),
          actorId,
        );
      }

      if (sailed_at && job.job_type === "SEA_LCL_EXPORT") {
        await this.markMilestoneIfPresent(
          tx,
          tenantId,
          jobId,
          "VESSEL_SAILED",
          new Date(sailed_at),
          actorId,
        );
      }

      return updated;
    });
  }

  async submitLclSi(
    tenantId: string,
    jobId: string,
    dto: SubmitLclSiDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getSeaLclDetailOrThrow(tx, tenantId, jobId);
      const submittedAt = dto.si_submitted_at
        ? new Date(dto.si_submitted_at)
        : new Date();

      const detail = await tx.seaLclJobDetail.update({
        where: { job_id: jobId },
        data: {
          si_submitted_at: submittedAt,
          si_version: dto.si_version ?? 1,
          updated_by: actorId,
        },
      });

      await this.markMilestoneIfPresent(
        tx,
        tenantId,
        jobId,
        "SI_SUBMITTED",
        submittedAt,
        actorId,
      );
      return detail;
    });
  }

  async listContainers(tenantId: string, jobId: string) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.findFirst({
        where: { id: jobId, tenant_id: tenantId, deleted_at: null },
        select: { id: true },
      });
      if (!job) throw new NotFoundException("Job not found.");

      const containers = await tx.jobContainer.findMany({
        where: {
          tenant_id: tenantId,
          job_id: jobId,
          deleted_at: null,
        },
        include: { cargo_lines: { where: { deleted_at: null } } },
        orderBy: [{ line_no: "asc" }, { created_at: "asc" }],
      });

      const types = await this.masterLabels.resolveContainerTypes(
        tenantId,
        containers.map((c) => c.container_type_id),
        tx,
      );

      return containers.map((c) => {
        const type = types.get(c.container_type_id);
        return {
          ...c,
          actual_seal: c.actual_seal ?? c.seal_number,
          container_type_code: type?.code ?? null,
          container_type_name: type?.name ?? null,
        };
      });
    });
  }

  private async enrichJobDetail(
    tenantId: string,
    job: any,
    tx: Prisma.TransactionClient,
  ) {
    const seaFcl = job.sea_fcl_details;
    const seaLcl = job.sea_lcl_details;
    const air = job.air_details;
    const containers = seaFcl?.containers ?? [];

    const portIds = [
      job.origin_port_id,
      job.dest_port_id,
      seaFcl?.port_of_loading_id,
      seaFcl?.port_of_discharge_id,
      seaLcl?.port_of_loading_id,
      seaLcl?.port_of_discharge_id,
    ];
    const airportIds = [air?.origin_airport_id, air?.dest_airport_id];
    const partyIds = [
      job.shipper_id,
      job.consignee_id,
      job.billing_party_id,
      job.agent_id,
    ];
    const containerTypeIds = [
      job.container_type_id,
      ...containers.map((c: { container_type_id?: string | null }) =>
        c.container_type_id,
      ),
    ];
    const vesselIds = [seaFcl?.vessel_id, seaLcl?.vessel_id];
    const shippingLineIds = [
      seaFcl?.shipping_line_id,
      seaLcl?.shipping_line_id,
    ];
    const airlineIds = [air?.airline_id];

    const [
      ports,
      airports,
      parties,
      containerTypes,
      vessels,
      shippingLines,
      airlines,
    ] = await Promise.all([
      this.masterLabels.resolvePorts(tenantId, portIds, tx),
      this.masterLabels.resolveAirports(tenantId, airportIds, tx),
      this.masterLabels.resolvePartiesWithPrimaryContact(
        tenantId,
        partyIds,
        tx,
      ),
      this.masterLabels.resolveContainerTypes(
        tenantId,
        containerTypeIds,
        tx,
      ),
      this.masterLabels.resolveVessels(tenantId, vesselIds, tx),
      this.masterLabels.resolveShippingLines(
        tenantId,
        shippingLineIds,
        tx,
      ),
      this.masterLabels.resolveAirlines(tenantId, airlineIds, tx),
    ]);

    const originPort = job.origin_port_id
      ? ports.get(job.origin_port_id)
      : undefined;
    const destPort = job.dest_port_id
      ? ports.get(job.dest_port_id)
      : undefined;
    const containerType = job.container_type_id
      ? containerTypes.get(job.container_type_id)
      : undefined;
    const shipper = job.shipper_id
      ? parties.get(job.shipper_id)
      : undefined;
    const consignee = job.consignee_id
      ? parties.get(job.consignee_id)
      : undefined;

    const enrichedContainers = containers.map(
      (c: Record<string, unknown> & { container_type_id?: string }) => {
        const type = c.container_type_id
          ? containerTypes.get(c.container_type_id)
          : undefined;
        return {
          ...c,
          container_type_code: type?.code ?? null,
          container_type_name: type?.name ?? null,
        };
      },
    );

    let sea_fcl_details = seaFcl;
    if (seaFcl) {
      const line = seaFcl.shipping_line_id
        ? shippingLines.get(seaFcl.shipping_line_id)
        : undefined;
      const vessel = seaFcl.vessel_id
        ? vessels.get(seaFcl.vessel_id)
        : undefined;
      const pol = seaFcl.port_of_loading_id
        ? ports.get(seaFcl.port_of_loading_id)
        : undefined;
      const pod = seaFcl.port_of_discharge_id
        ? ports.get(seaFcl.port_of_discharge_id)
        : undefined;
      sea_fcl_details = {
        ...seaFcl,
        shipping_line_name: line?.name ?? null,
        shipping_line_code: line?.code ?? null,
        vessel_name: vessel?.name ?? null,
        port_of_loading: pol ?? null,
        port_of_discharge: pod ?? null,
        containers: enrichedContainers,
      };
    }

    let sea_lcl_details = seaLcl;
    if (seaLcl) {
      const line = seaLcl.shipping_line_id
        ? shippingLines.get(seaLcl.shipping_line_id)
        : undefined;
      const vessel = seaLcl.vessel_id
        ? vessels.get(seaLcl.vessel_id)
        : undefined;
      const pol = seaLcl.port_of_loading_id
        ? ports.get(seaLcl.port_of_loading_id)
        : undefined;
      const pod = seaLcl.port_of_discharge_id
        ? ports.get(seaLcl.port_of_discharge_id)
        : undefined;
      sea_lcl_details = {
        ...seaLcl,
        shipping_line_name: line?.name ?? null,
        shipping_line_code: line?.code ?? null,
        vessel_name: vessel?.name ?? null,
        port_of_loading: pol ?? null,
        port_of_discharge: pod ?? null,
      };
    }

    let air_details = air;
    if (air) {
      const airline = air.airline_id
        ? airlines.get(air.airline_id)
        : undefined;
      const originAirport = air.origin_airport_id
        ? airports.get(air.origin_airport_id)
        : undefined;
      const destAirport = air.dest_airport_id
        ? airports.get(air.dest_airport_id)
        : undefined;
      air_details = {
        ...air,
        airline_name: airline?.name ?? null,
        airline_code: airline?.code ?? null,
        origin_airport: originAirport ?? null,
        dest_airport: destAirport ?? null,
        origin_airport_code: originAirport?.code ?? null,
        origin_airport_name: originAirport?.name ?? null,
        dest_airport_code: destAirport?.code ?? null,
        dest_airport_name: destAirport?.name ?? null,
      };
    }

    const serviceRaw = job.service_job_details;
    const service_job_details = serviceRaw
      ? flattenServiceJobDetails(serviceRaw)
      : null;

    return {
      ...job,
      origin_port_code: originPort?.code ?? null,
      origin_port_name: originPort?.name ?? null,
      origin_port: originPort ?? null,
      dest_port_code: destPort?.code ?? null,
      dest_port_name: destPort?.name ?? null,
      dest_port: destPort ?? null,
      container_type_code: containerType?.code ?? null,
      container_type_name: containerType?.name ?? null,
      shipper_name: shipper?.name ?? null,
      consignee_name: consignee?.name ?? null,
      shipper: shipper ?? null,
      consignee: consignee ?? null,
      containers: enrichedContainers,
      sea_fcl_details,
      sea_lcl_details,
      air_details,
      service_job_details,
    };
  }

  private async upsertServiceJobDetailsTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    jobId: string,
    dto: import("./dto/service-job-details.dto").ServiceJobDetailsDto,
    actorId?: string,
  ) {
    const split = splitServiceJobDetails(dto);
    const existing = await tx.jobServiceDetail.findFirst({
      where: { job_id: jobId, tenant_id: tenantId, deleted_at: null },
    });
    const prevPayload =
      existing?.payload &&
      typeof existing.payload === "object" &&
      !Array.isArray(existing.payload)
        ? (existing.payload as Record<string, unknown>)
        : {};
    const mergedPayload = { ...prevPayload, ...split.payload };

    if (existing) {
      await tx.jobServiceDetail.update({
        where: { id: existing.id },
        data: {
          ...(dto.service_category !== undefined
            ? { service_category: split.service_category }
            : {}),
          ...(dto.job_date !== undefined ? { job_date: split.job_date } : {}),
          ...(dto.linked_freight_job_id !== undefined
            ? { linked_freight_job_id: split.linked_freight_job_id }
            : {}),
          ...(dto.package_type !== undefined
            ? { package_type: split.package_type }
            : {}),
          payload: mergedPayload as Prisma.InputJsonValue,
          updated_by: actorId,
        },
      });
    } else {
      await tx.jobServiceDetail.create({
        data: {
          tenant_id: tenantId,
          job_id: jobId,
          service_category: split.service_category,
          job_date: split.job_date,
          linked_freight_job_id: split.linked_freight_job_id,
          package_type: split.package_type,
          payload: mergedPayload as Prisma.InputJsonValue,
          created_by: actorId,
          updated_by: actorId,
        },
      });
    }

    if (split.job_date) {
      await tx.job.update({
        where: { id: jobId },
        data: { job_date: split.job_date, updated_by: actorId },
      });
    }
  }

  /** Auto OPEN → IN_PROGRESS when a vendor/agent is assigned on SERVICE_JOB details. */
  private async maybeAdvanceServiceJobInProgress(
    tx: Prisma.TransactionClient,
    tenantId: string,
    jobId: string,
    dto: import("./dto/service-job-details.dto").ServiceJobDetailsDto,
    actorId?: string,
  ) {
    const vendorAssigned = !!(
      dto.clearing_agent_vendor_id ||
      dto.transporter_vendor_id ||
      dto.issuing_vendor_id
    );
    if (!vendorAssigned) return;
    const job = await tx.job.findFirst({
      where: { id: jobId, tenant_id: tenantId, deleted_at: null },
      select: { status: true, job_type: true },
    });
    if (!job || job.job_type !== "SERVICE_JOB") return;
    if (job.status !== "OPEN") return;
    await tx.job.update({
      where: { id: jobId },
      data: {
        status: "IN_PROGRESS",
        status_code: "IN_PROGRESS",
        updated_by: actorId,
      },
    });
  }

  async getContainerFill(
    tenantId: string,
    jobId: string,
    containerKey?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.findFirst({
        where: { id: jobId, tenant_id: tenantId, deleted_at: null },
        select: { id: true },
      });
      if (!job) throw new NotFoundException("Job not found.");
      const key = containerKey?.trim();
      const byUuid = key ? looksLikeUuid(key) : false;
      const containers = await tx.jobContainer.findMany({
        where: {
          tenant_id: tenantId,
          job_id: jobId,
          deleted_at: null,
          ...(key
            ? byUuid
              ? { id: key }
              : {
                  container_number: {
                    equals: key,
                    mode: "insensitive",
                  },
                }
            : {}),
        },
        include: { cargo_lines: { where: { deleted_at: null } } },
        orderBy: { created_at: "asc" },
      });

      if (key && containers.length === 0) {
        throw new NotFoundException(
          byUuid
            ? "Container not found."
            : `Container "${key}" not found. Use container_number.`,
        );
      }

      const fills = await Promise.all(
        containers.map(async (container) => {
          const type = await tx.containerType.findFirst({
            where: {
              id: container.container_type_id,
              tenant_id: tenantId,
              deleted_at: null,
            },
          });

          const cargoWeight = container.cargo_lines.reduce(
            (sum, line) => sum + Number(line.gross_weight ?? 0),
            0,
          );
          const cargoCbm = container.cargo_lines.reduce(
            (sum, line) => sum + Number(line.measurement ?? 0),
            0,
          );

          const maxPayload = Number(
            container.max_payload ?? type?.max_payload ?? 0,
          );
          const cubicCapacity = Number(
            container.cubic_capacity ?? type?.volume_cbm ?? 0,
          );
          const assignedWeight =
            cargoWeight || Number(container.gross_weight ?? 0);
          const assignedCbm = cargoCbm || Number(container.cbm ?? 0);

          return {
            container_id: container.id,
            container_number: container.container_number,
            status: container.status,
            assigned_weight: assignedWeight,
            max_payload: maxPayload || null,
            weight_percent:
              maxPayload > 0
                ? Math.round((assignedWeight / maxPayload) * 1000) / 10
                : null,
            assigned_cbm: assignedCbm,
            cubic_capacity: cubicCapacity || null,
            cbm_percent:
              cubicCapacity > 0
                ? Math.round((assignedCbm / cubicCapacity) * 1000) / 10
                : null,
            cargo_line_count: container.cargo_lines.length,
          };
        }),
      );

      return key ? fills[0] : fills;
    });
  }

  async addContainer(
    tenantId: string,
    jobId: string,
    dto: CreateJobContainerDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.findFirst({
        where: { id: jobId, tenant_id: tenantId, deleted_at: null },
        select: { id: true },
      });
      if (!job) throw new NotFoundException("Job not found.");

      const detail = await tx.seaFclJobDetail.findFirst({
        where: { tenant_id: tenantId, job_id: jobId, deleted_at: null },
        select: { id: true },
      });
      const type = await this.resolveContainerTypeForCreate(tx, tenantId, dto);

      const {
        gate_in_at,
        status,
        max_payload,
        cubic_capacity,
        container_kind,
        line_no,
        actual_seal,
        packages,
        hs_code,
        net_weight,
        volume_weight,
        chargeable_units,
        shipment_id,
        container_type_id: _typeId,
        container_type_code: _typeCode,
        iso_size: _iso,
        ...rest
      } = dto;

      const maxLine = await tx.jobContainer.aggregate({
        where: { tenant_id: tenantId, job_id: jobId, deleted_at: null },
        _max: { line_no: true },
      });

      return tx.jobContainer.create({
        data: {
          tenant_id: tenantId,
          job_id: jobId,
          sea_fcl_detail_id: detail?.id ?? null,
          container_type_id: type.id,
          container_kind: container_kind ?? "ACTUAL",
          line_no: line_no ?? (maxLine._max.line_no ?? 0) + 1,
          container_number: rest.container_number,
          seal_number: rest.seal_number,
          actual_seal: actual_seal ?? rest.seal_number,
          packages,
          hs_code,
          tare_weight: rest.tare_weight,
          gross_weight: rest.gross_weight,
          net_weight,
          volume_weight,
          vgm_weight: rest.vgm_weight,
          cbm: rest.cbm,
          chargeable_units,
          shipment_id,
          is_soc: rest.is_soc ?? false,
          max_payload:
            max_payload ??
            (type.max_payload != null ? Number(type.max_payload) : undefined),
          cubic_capacity:
            cubic_capacity ??
            (type.volume_cbm != null ? Number(type.volume_cbm) : undefined),
          status: (status as ContainerStatus) ?? ContainerStatus.EMPTY,
          gate_in_at: gate_in_at ? new Date(gate_in_at) : undefined,
          created_by: actorId,
          updated_by: actorId,
        },
      });
    });
  }

  async updateContainer(
    tenantId: string,
    jobId: string,
    containerId: string,
    dto: UpdateJobContainerDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const container = await tx.jobContainer.findFirst({
        where: {
          id: containerId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!container) {
        throw new NotFoundException("Container not found.");
      }

      if (dto.container_type_id) {
        await this.assertContainerTypeExists(
          tx,
          tenantId,
          dto.container_type_id,
        );
      }

      const { gate_in_at, status, ...rest } = dto;
      const nextGateIn = gate_in_at ? new Date(gate_in_at) : undefined;
      const nextStatus = status as ContainerStatus | undefined;

      const updated = await tx.jobContainer.update({
        where: { id: containerId },
        data: {
          ...rest,
          ...(nextStatus ? { status: nextStatus } : {}),
          ...(nextGateIn ? { gate_in_at: nextGateIn } : {}),
          ...(dto.seal_number && !dto.actual_seal
            ? { actual_seal: dto.seal_number }
            : {}),
          updated_by: actorId,
        },
      });

      if (nextStatus === ContainerStatus.GATED_IN || nextGateIn) {
        await this.markMilestoneIfPresent(
          tx,
          tenantId,
          jobId,
          "CONTAINER_GATED_IN",
          nextGateIn ?? new Date(),
          actorId,
        );
      }

      if (nextStatus === ContainerStatus.STUFFED) {
        await this.markMilestoneIfPresent(
          tx,
          tenantId,
          jobId,
          "STUFFING_COMPLETED",
          new Date(),
          actorId,
        );
      }

      return updated;
    });
  }

  async removeContainer(
    tenantId: string,
    jobId: string,
    containerId: string,
    actorId?: string,
  ): Promise<void> {
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      const container = await tx.jobContainer.findFirst({
        where: {
          id: containerId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!container) {
        throw new NotFoundException("Container not found.");
      }

      await tx.jobContainer.update({
        where: { id: containerId },
        data: { deleted_at: new Date(), updated_by: actorId },
      });
    });
  }

  // ============================================================
  // CARGO
  // ============================================================

  async listCargo(tenantId: string, jobId: string) {
    await this.assertSeaCargoJobInTenant(tenantId, jobId);
    return this.prisma.runWithTenant(tenantId, (tx) =>
      tx.jobCargo.findMany({
        where: { tenant_id: tenantId, job_id: jobId, deleted_at: null },
        orderBy: { created_at: "asc" },
      }),
    );
  }

  async assertCargoOnJob(tenantId: string, jobId: string, cargoId: string) {
    const row = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.jobCargo.findFirst({
        where: {
          id: cargoId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
        select: { id: true },
      }),
    );
    if (!row) throw new NotFoundException("Cargo line not found on this job.");
    return row;
  }

  async listCargoDocuments(tenantId: string, jobId: string, cargoId: string) {
    await this.assertCargoOnJob(tenantId, jobId, cargoId);
    const docs = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.jobDocument.findMany({
        where: {
          tenant_id: tenantId,
          job_id: jobId,
          deleted_at: null,
          OR: [
            { reference_number: `CARGO:${cargoId}` },
            {
              booking_form_kind: "cargo_line",
              reference_number: { contains: cargoId },
            },
          ],
        },
        orderBy: { created_at: "desc" },
      }),
    );
    return { success: true, data: docs };
  }

  async addCargo(
    tenantId: string,
    jobId: string,
    dto: CreateJobCargoDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await this.assertSeaCargoJob(tx, tenantId, jobId);
      const containerKey = dto.container_number ?? dto.container_id;

      if (this.isSeaLclJobType(job.job_type)) {
        if (containerKey) {
          throw new BadRequestException(
            "LCL cargo lines cannot be assigned to containers.",
          );
        }
      }

      let containerId: string | undefined;
      if (containerKey) {
        const detail = await this.getSeaFclDetailOrThrow(tx, tenantId, jobId);
        const container = await this.assertContainerOnDetail(
          tx,
          tenantId,
          detail.id,
          containerKey,
        );
        containerId = container.id;
      }

      return tx.jobCargo.create({
        data: {
          tenant_id: tenantId,
          job_id: jobId,
          container_id: containerId,
          consignee_id: dto.consignee_id,
          commodity: dto.commodity,
          hs_code: dto.hs_code,
          description: dto.description,
          marks_numbers: dto.marks_numbers,
          packages: dto.packages,
          gross_weight: dto.gross_weight,
          measurement: dto.measurement,
          created_by: actorId,
          updated_by: actorId,
        },
      });
    });
  }

  async updateCargo(
    tenantId: string,
    jobId: string,
    cargoId: string,
    dto: UpdateJobCargoDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await this.assertSeaCargoJob(tx, tenantId, jobId);
      const cargo = await tx.jobCargo.findFirst({
        where: {
          id: cargoId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!cargo) {
        throw new NotFoundException("Cargo line not found.");
      }

      const containerKey = dto.container_number ?? dto.container_id;
      let containerId: string | undefined | null = undefined;
      if (containerKey) {
        if (this.isSeaLclJobType(job.job_type)) {
          throw new BadRequestException(
            "LCL cargo lines cannot be assigned to containers.",
          );
        }
        const detail = await this.getSeaFclDetailOrThrow(tx, tenantId, jobId);
        const container = await this.assertContainerOnDetail(
          tx,
          tenantId,
          detail.id,
          containerKey,
        );
        containerId = container.id;
      }

      const { container_number: _cn, container_id: _cid, ...rest } = dto;
      return tx.jobCargo.update({
        where: { id: cargoId },
        data: {
          ...rest,
          ...(containerId !== undefined ? { container_id: containerId } : {}),
          updated_by: actorId,
        },
      });
    });
  }

  async removeCargo(
    tenantId: string,
    jobId: string,
    cargoId: string,
    actorId?: string,
  ): Promise<void> {
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.assertSeaCargoJob(tx, tenantId, jobId);
      const cargo = await tx.jobCargo.findFirst({
        where: {
          id: cargoId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!cargo) {
        throw new NotFoundException("Cargo line not found.");
      }

      await tx.jobCargo.update({
        where: { id: cargoId },
        data: { deleted_at: new Date(), updated_by: actorId },
      });
    });
  }

  async assignCargoToContainer(
    tenantId: string,
    jobId: string,
    containerKey: string,
    dto: AssignCargoToContainerDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const detail = await this.getSeaFclDetailOrThrow(tx, tenantId, jobId);
      const container = await this.assertContainerOnDetail(
        tx,
        tenantId,
        detail.id,
        containerKey,
      );

      const cargo = await tx.jobCargo.findFirst({
        where: {
          id: dto.cargo_id,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!cargo) {
        throw new NotFoundException("Cargo line not found.");
      }

      return tx.jobCargo.update({
        where: { id: cargo.id },
        data: { container_id: container.id, updated_by: actorId },
      });
    });
  }

  async splitContainer(
    tenantId: string,
    jobId: string,
    containerKey: string,
    dto: SplitContainerDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const detail = await this.getSeaFclDetailOrThrow(tx, tenantId, jobId);
      const container = await this.assertContainerOnDetail(
        tx,
        tenantId,
        detail.id,
        containerKey,
      );

      const created = [];
      for (const portion of dto.portions) {
        created.push(
          await tx.jobCargo.create({
            data: {
              tenant_id: tenantId,
              job_id: jobId,
              container_id: container.id,
              consignee_id: portion.consignee_id,
              commodity: portion.commodity,
              marks_numbers: portion.marks_numbers,
              packages: portion.packages,
              gross_weight: portion.gross_weight,
              measurement: portion.measurement,
              created_by: actorId,
              updated_by: actorId,
            },
          }),
        );
      }

      return created;
    });
  }

  // ============================================================
  // BILLS OF LADING
  // ============================================================

  async listBillsOfLading(tenantId: string, jobId: string) {
    await this.getSeaFclDetailOrThrowInTenant(tenantId, jobId);
    return this.prisma.runWithTenant(tenantId, (tx) =>
      tx.billOfLading.findMany({
        where: { tenant_id: tenantId, job_id: jobId, deleted_at: null },
        orderBy: { created_at: "desc" },
      }),
    );
  }

  async createBillOfLading(
    tenantId: string,
    jobId: string,
    dto: CreateBillOfLadingDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getSeaFclDetailOrThrow(tx, tenantId, jobId);

      return tx.billOfLading.create({
        data: {
          tenant_id: tenantId,
          job_id: jobId,
          bl_type: dto.bl_type,
          bl_number: dto.bl_number,
          shipper_id: dto.shipper_id,
          consignee_id: dto.consignee_id,
          notify_id: dto.notify_id,
          pol: dto.pol,
          pod: dto.pod,
          place_of_receipt: dto.place_of_receipt,
          place_of_delivery: dto.place_of_delivery,
          vessel_name: dto.vessel_name,
          voyage_number: dto.voyage_number,
          etd: dto.etd ? new Date(dto.etd) : undefined,
          eta: dto.eta ? new Date(dto.eta) : undefined,
          description_of_goods: dto.description_of_goods,
          marks_numbers: dto.marks_numbers,
          packages: dto.packages,
          gross_weight: dto.gross_weight,
          measurement: dto.measurement,
          freight_payable_at: dto.freight_payable_at,
          freight_terms: dto.freight_terms,
          number_of_originals: dto.number_of_originals ?? 3,
          bl_conditions: dto.bl_conditions,
          rider_terms: dto.rider_terms,
          switched_from_bl_number: dto.switched_from_bl_number,
          switch_consignee_id: dto.switch_consignee_id,
          switch_notify_id: dto.switch_notify_id,
          proxy_forwarder_name: dto.proxy_forwarder_name,
          proxy_forwarder_address: dto.proxy_forwarder_address,
          paired_bl_id: dto.paired_bl_id,
          is_draft: dto.is_draft ?? true,
          is_original: dto.is_original ?? false,
          is_surrendered: dto.is_surrendered ?? false,
          is_express_release: dto.is_express_release ?? false,
          created_by: actorId,
          updated_by: actorId,
        },
      });
    });
  }

  async updateBillOfLading(
    tenantId: string,
    jobId: string,
    blId: string,
    dto: UpdateBillOfLadingDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getSeaFclDetailOrThrow(tx, tenantId, jobId);
      const bl = await tx.billOfLading.findFirst({
        where: {
          id: blId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!bl) {
        throw new NotFoundException("Bill of lading not found.");
      }

      const { etd, eta, ...rest } = dto;

      const updated = await tx.billOfLading.update({
        where: { id: blId },
        data: {
          ...rest,
          ...(etd ? { etd: new Date(etd) } : {}),
          ...(eta ? { eta: new Date(eta) } : {}),
          updated_by: actorId,
        },
      });

      if (dto.is_draft === false || dto.is_original === true) {
        await this.markMilestoneIfPresent(
          tx,
          tenantId,
          jobId,
          "ORIGINAL_BL_ISSUED_OR_SURRENDERED",
          new Date(),
          actorId,
        );
      }

      return updated;
    });
  }

  async removeBillOfLading(
    tenantId: string,
    jobId: string,
    blId: string,
    actorId?: string,
  ): Promise<void> {
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getSeaFclDetailOrThrow(tx, tenantId, jobId);
      const bl = await tx.billOfLading.findFirst({
        where: {
          id: blId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!bl) {
        throw new NotFoundException("Bill of lading not found.");
      }

      await tx.billOfLading.update({
        where: { id: blId },
        data: { deleted_at: new Date(), updated_by: actorId },
      });
    });
  }

  // ============================================================
  // STUFFING RECORDS
  // ============================================================

  async listStuffingRecords(tenantId: string, jobId: string) {
    await this.getSeaFclDetailOrThrowInTenant(tenantId, jobId);
    return this.prisma.runWithTenant(tenantId, (tx) =>
      tx.stuffingRecord.findMany({
        where: { tenant_id: tenantId, job_id: jobId, deleted_at: null },
        orderBy: { stuffing_date: "desc" },
      }),
    );
  }

  async createStuffingRecord(
    tenantId: string,
    jobId: string,
    dto: CreateStuffingRecordDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const detail = await this.getSeaFclDetailOrThrow(tx, tenantId, jobId);

      if (dto.container_id) {
        await this.assertContainerOnDetail(
          tx,
          tenantId,
          detail.id,
          dto.container_id,
        );
      }

      const record = await tx.stuffingRecord.create({
        data: {
          tenant_id: tenantId,
          job_id: jobId,
          container_id: dto.container_id,
          supervisor_name: dto.supervisor_name,
          stuffing_date: new Date(dto.stuffing_date),
          location: dto.location,
          goods_condition: dto.goods_condition,
          notes: dto.notes,
          created_by: actorId,
          updated_by: actorId,
        },
      });

      if (dto.container_id) {
        await tx.jobContainer.update({
          where: { id: dto.container_id },
          data: { status: ContainerStatus.STUFFED, updated_by: actorId },
        });
      }

      await this.markMilestoneIfPresent(
        tx,
        tenantId,
        jobId,
        "STUFFING_COMPLETED",
        new Date(dto.stuffing_date),
        actorId,
      );

      return record;
    });
  }

  async updateStuffingRecord(
    tenantId: string,
    jobId: string,
    recordId: string,
    dto: UpdateStuffingRecordDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const detail = await this.getSeaFclDetailOrThrow(tx, tenantId, jobId);
      const record = await tx.stuffingRecord.findFirst({
        where: {
          id: recordId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!record) {
        throw new NotFoundException("Stuffing record not found.");
      }

      if (dto.container_id) {
        await this.assertContainerOnDetail(
          tx,
          tenantId,
          detail.id,
          dto.container_id,
        );
      }

      const { stuffing_date, ...rest } = dto;

      return tx.stuffingRecord.update({
        where: { id: recordId },
        data: {
          ...rest,
          ...(stuffing_date ? { stuffing_date: new Date(stuffing_date) } : {}),
          updated_by: actorId,
        },
      });
    });
  }

  async removeStuffingRecord(
    tenantId: string,
    jobId: string,
    recordId: string,
    actorId?: string,
  ): Promise<void> {
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getSeaFclDetailOrThrow(tx, tenantId, jobId);
      const record = await tx.stuffingRecord.findFirst({
        where: {
          id: recordId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!record) {
        throw new NotFoundException("Stuffing record not found.");
      }

      await tx.stuffingRecord.update({
        where: { id: recordId },
        data: { deleted_at: new Date(), updated_by: actorId },
      });
    });
  }

  // ============================================================
  // MILESTONES
  // ============================================================

  async completeMilestone(
    tenantId: string,
    jobId: string,
    milestoneKey: string,
    dto: UpdateJobMilestoneDto,
    actorId?: string,
    access?: { permissions?: string[] | null; role?: string | null },
  ) {
    const updated = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await this.getOrThrow(tx, tenantId, jobId);
      this.assertDepartmentAccess(job, access, "see");
      const key = milestoneKey.trim();
      const byUuid = looksLikeUuid(key);
      const milestone = await tx.jobMilestone.findFirst({
        where: {
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
          ...(byUuid
            ? { id: key }
            : { milestone: { equals: key, mode: "insensitive" } }),
        },
      });

      if (!milestone) {
        throw new NotFoundException(
          byUuid
            ? "Milestone not found."
            : `Milestone "${key}" not found on this job. Use the milestone code/name from GET /jobs/:id/milestones.`,
        );
      }

      const description =
        dto.description !== undefined
          ? dto.description
          : dto.notes !== undefined
            ? dto.notes
            : undefined;
      const completing = Boolean(dto.actual_date || dto.completed_at);
      const completedAt = dto.completed_at
        ? new Date(dto.completed_at)
        : dto.actual_date
          ? new Date(dto.actual_date)
          : undefined;
      // Prefer full timestamp when ISO includes time; otherwise stamp "now" for customer time display.
      const completedAtPrecise =
        completing && completedAt
          ? dto.completed_at ||
            (dto.actual_date && dto.actual_date.includes("T")
              ? completedAt
              : new Date())
          : undefined;

      return tx.jobMilestone.update({
        where: { id: milestone.id },
        data: {
          ...(dto.planned_date
            ? { planned_date: new Date(dto.planned_date) }
            : {}),
          ...(dto.actual_date || dto.completed_at
            ? {
                actual_date: new Date(
                  (dto.actual_date ?? dto.completed_at) as string,
                ),
                completed_at: completedAtPrecise,
                completed_by: actorId,
              }
            : {}),
          ...(description !== undefined
            ? { description, notes: description }
            : {}),
          updated_by: actorId,
        },
      });
    });

    if (dto.actual_date || dto.completed_at) {
      // Fire-and-forget status email (Week 6) — failure must not roll back milestone.
      void this.notifyMilestoneStatus(
        tenantId,
        jobId,
        updated.milestone,
        actorId,
      );
      void this.notifyPortalMilestoneUpdated(
        tenantId,
        jobId,
        updated.milestone,
      );
    }

    return updated;
  }

  async addCustomMilestone(
    tenantId: string,
    jobId: string,
    dto: CreateCustomMilestoneDto,
    actorId?: string,
    access?: { permissions?: string[] | null; role?: string | null },
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.findFirst({
        where: { id: jobId, tenant_id: tenantId, deleted_at: null },
      });

      if (!job) {
        throw new NotFoundException("Job not found.");
      }
      this.assertDepartmentAccess(job, access, "see");

      const description = dto.description ?? dto.notes ?? null;
      const completedAt = dto.actual_date
        ? dto.actual_date.includes("T")
          ? new Date(dto.actual_date)
          : new Date()
        : undefined;

      return tx.jobMilestone.create({
        data: {
          tenant_id: tenantId,
          job_id: jobId,
          milestone: dto.milestone,
          planned_date: dto.planned_date
            ? new Date(dto.planned_date)
            : undefined,
          actual_date: dto.actual_date ? new Date(dto.actual_date) : undefined,
          description,
          notes: description,
          completed_at: completedAt,
          completed_by: dto.actual_date ? actorId : undefined,
          created_by: actorId,
          updated_by: actorId,
        },
      });
    });
  }

  // ============================================================
  // CHARGES — same GP-recalculation convention as QuotationLine
  // ============================================================

  async addCharge(
    tenantId: string,
    jobId: string,
    dto: CreateJobChargeDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);

      await this.assertChargeCodeExists(tx, tenantId, dto.charge_code_id);
      const taxAmount = await this.computeTax(tx, tenantId, dto);

      const chargeCode = await tx.chargeCode.findFirst({
        where: { id: dto.charge_code_id, tenant_id: tenantId },
      });
      const quantity = await resolveAutoChargeQuantity(
        tx,
        tenantId,
        jobId,
        chargeCode?.unit,
        dto.quantity,
      );
      const exchangeRate = dto.exchange_rate ?? 1;
      const amount = quantity * dto.unit_price;
      const amountBase = amount * exchangeRate;

      const isCost = dto.is_cost ?? false;
      const maxLine = await tx.jobCharge.aggregate({
        where: { tenant_id: tenantId, job_id: jobId, deleted_at: null },
        _max: { line_no: true },
      });
      const charge = await tx.jobCharge.create({
        data: {
          tenant_id: tenantId,
          job_id: jobId,
          charge_code_id: dto.charge_code_id,
          description: dto.description,
          quantity,
          unit_price: dto.unit_price,
          currency_code: dto.currency_code,
          exchange_rate: exchangeRate,
          amount,
          amount_base_currency: amountBase,
          tax_rate_id: dto.tax_rate_id,
          tax_amount: taxAmount,
          is_cost: isCost,
          is_provisional: dto.is_provisional ?? false,
          is_reimbursable: dto.is_reimbursable ?? false,
          is_billable: dto.is_billable ?? true,
          party_id: dto.party_id,
          line_no: (maxLine._max.line_no ?? 0) + 1,
          unit: chargeCode?.unit ?? null,
          freight_flag: chargeCode?.charge_group === "FREIGHT",
          ...(isCost
            ? {
                cost_amount: amount,
                cost_currency: dto.currency_code,
                cost_ex_rate: exchangeRate,
                cost_fcy_amount: amount,
                cost_party_id: dto.party_id,
                cost_tax_amount: taxAmount,
                visible_to_customer: false,
                visible_to_vendor: true,
              }
            : {
                sale_amount: amount,
                sale_qty: quantity,
                sale_currency: dto.currency_code,
                sale_ex_rate: exchangeRate,
                sale_fcy_amount: amount,
                sale_taxable_amount: amount,
                sale_tax_amount: taxAmount,
                sale_tax_rate_id: dto.tax_rate_id,
                sale_party_id: dto.party_id,
                visible_to_customer: true,
                visible_to_vendor: false,
              }),
          gp_amount: isCost ? -amountBase : amountBase,
          created_by: actorId,
          updated_by: actorId,
        },
      });

      await tx.jobChargeRevision.create({
        data: {
          tenant_id: tenantId,
          job_id: jobId,
          job_charge_id: charge.id,
          action: "CREATE",
          after_json: charge as unknown as Prisma.InputJsonValue,
          actor_id: actorId,
        },
      });

      await this.recalculateTotals(tx, tenantId, jobId);

      return charge;
    });
  }

  async updateCharge(
    tenantId: string,
    jobId: string,
    chargeId: string,
    dto: UpdateJobChargeDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);

      const existing = await tx.jobCharge.findFirst({
        where: {
          id: chargeId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!existing) {
        throw new NotFoundException("Charge line not found.");
      }

      if (dto.charge_code_id) {
        await this.assertChargeCodeExists(tx, tenantId, dto.charge_code_id);
      }

      const quantity = dto.quantity ?? Number(existing.quantity);
      const unitPrice = dto.unit_price ?? Number(existing.unit_price);
      const exchangeRate = dto.exchange_rate ?? Number(existing.exchange_rate);
      const amount = quantity * unitPrice;
      const amountBase = amount * exchangeRate;
      const taxAmount =
        dto.tax_rate_id !== undefined
          ? await this.computeTax(tx, tenantId, {
              ...dto,
              unit_price: unitPrice,
              quantity,
            })
          : Number(existing.tax_amount);

      const charge = await tx.jobCharge.update({
        where: { id: chargeId },
        data: {
          ...dto,
          quantity,
          unit_price: unitPrice,
          exchange_rate: exchangeRate,
          amount,
          amount_base_currency: amountBase,
          tax_amount: taxAmount,
          updated_by: actorId,
        },
      });

      await tx.jobChargeRevision.create({
        data: {
          tenant_id: tenantId,
          job_id: jobId,
          job_charge_id: chargeId,
          action: "UPDATE",
          before_json: existing as unknown as Prisma.InputJsonValue,
          after_json: charge as unknown as Prisma.InputJsonValue,
          actor_id: actorId,
        },
      });

      await this.recalculateTotals(tx, tenantId, jobId);

      return charge;
    });
  }

  async removeCharge(
    tenantId: string,
    jobId: string,
    chargeId: string,
  ): Promise<void> {
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);

      const existing = await tx.jobCharge.findFirst({
        where: {
          id: chargeId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!existing) {
        throw new NotFoundException("Charge line not found.");
      }

      await tx.jobCharge.update({
        where: { id: chargeId },
        data: { deleted_at: new Date() },
      });
      await this.recalculateTotals(tx, tenantId, jobId);
    });
  }

  /** Fresa Get Charges — pull from linked quotation and/or party standards. */
  async getCharges(
    tenantId: string,
    jobId: string,
    dto: GetJobChargesDto,
    actorId?: string,
  ) {
    const job = await this.findOne(tenantId, jobId);
    const created: unknown[] = [];

    if (dto.from_quotation !== false && job.created_from_quote_id) {
      const lines = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.quotationLine.findMany({
          where: {
            quotation_id: job.created_from_quote_id!,
            tenant_id: tenantId,
            is_cost: false,
          },
        }),
      );
      for (const line of lines) {
        if (!line.charge_code_id) continue;
        created.push(
          await this.addCharge(
            tenantId,
            jobId,
            {
              charge_code_id: line.charge_code_id,
              description: line.description,
              quantity: Number(line.quantity),
              unit_price: Number(line.unit_price),
              currency_code: line.currency_code,
              is_cost: false,
            },
            actorId,
          ),
        );
      }
    }

    if (dto.from_party_standard) {
      const partyId = job.billing_party_id ?? job.shipper_id;
      if (partyId) {
        const standards = await this.prisma.runWithTenant(tenantId, (tx) =>
          tx.partyStandardCharge.findMany({
            where: {
              tenant_id: tenantId,
              party_id: partyId,
              deleted_at: null,
              charge_code_id: { not: null },
            },
          }),
        );
        for (const s of standards) {
          if (!s.charge_code_id) continue;
          created.push(
            await this.addCharge(
              tenantId,
              jobId,
              {
                charge_code_id: s.charge_code_id,
                description: s.description ?? "Standard charge",
                quantity: 1,
                unit_price: Number(s.default_amount),
                currency_code: s.currency_code,
                is_cost: s.is_cost,
              },
              actorId,
            ),
          );
        }
      }
    }

    return {
      success: true,
      data: created,
      message: `Added ${created.length} charge(s).`,
    };
  }

  /** Copy charge lines from another job, shipment, or quotation. */
  async copyCharges(
    tenantId: string,
    jobId: string,
    dto: CopyJobChargesDto,
    actorId?: string,
  ) {
    await this.findOne(tenantId, jobId);

    const copySale = dto.copy_sale !== false;
    const copyCost = dto.copy_cost === true;
    const created: unknown[] = [];

    type SourceLine = {
      charge_code_id: string | null;
      description: string;
      quantity: number;
      unit_price: number;
      currency_code: string;
      is_cost: boolean;
      party_id?: string | null;
      exchange_rate?: number;
    };

    let sources: SourceLine[] = [];

    if (dto.from_job_id) {
      if (dto.from_job_id === jobId) {
        throw new BadRequestException("Cannot copy charges from the same job.");
      }
      const rows = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.jobCharge.findMany({
          where: {
            job_id: dto.from_job_id!,
            tenant_id: tenantId,
            deleted_at: null,
          },
        }),
      );
      sources = rows.map((r) => ({
        charge_code_id: r.charge_code_id,
        description: r.description,
        quantity: Number(r.quantity),
        unit_price: Number(r.unit_price),
        currency_code: r.currency_code,
        is_cost: r.is_cost,
        party_id: r.party_id,
        exchange_rate: Number(r.exchange_rate),
      }));
    } else if (dto.from_shipment_id) {
      const rows = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.shipmentCharge.findMany({
          where: {
            shipment_id: dto.from_shipment_id!,
            tenant_id: tenantId,
            deleted_at: null,
          },
        }),
      );
      sources = rows.map((r) => ({
        charge_code_id: r.charge_code_id,
        description: r.description,
        quantity: Number(r.quantity),
        unit_price: Number(r.unit_price),
        currency_code: r.currency_code,
        is_cost: r.is_cost,
        party_id: r.party_id,
        exchange_rate: Number(r.exchange_rate),
      }));
    } else if (dto.from_quotation_id) {
      const rows = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.quotationLine.findMany({
          where: {
            quotation_id: dto.from_quotation_id!,
            tenant_id: tenantId,
          },
        }),
      );
      sources = rows.map((r) => ({
        charge_code_id: r.charge_code_id,
        description: r.description,
        quantity: Number(r.quantity),
        unit_price: Number(r.unit_price),
        currency_code: r.currency_code,
        is_cost: r.is_cost,
      }));
    } else {
      throw new BadRequestException(
        "Provide from_job_id, from_shipment_id, or from_quotation_id.",
      );
    }

    for (const line of sources) {
      if (line.is_cost ? !copyCost : !copySale) continue;
      if (!line.charge_code_id) continue;
      created.push(
        await this.addCharge(
          tenantId,
          jobId,
          {
            charge_code_id: line.charge_code_id,
            description: line.description,
            quantity: line.quantity,
            unit_price: line.unit_price,
            currency_code: line.currency_code,
            exchange_rate: line.exchange_rate,
            is_cost: line.is_cost,
            party_id: line.party_id ?? undefined,
          },
          actorId,
        ),
      );
    }

    return {
      success: true,
      data: created,
      message: `Copied ${created.length} charge(s).`,
    };
  }

  /**
   * Distributes a master job's cost line to its house jobs
   * proportionally by chargeable weight (falls back to gross weight /
   * CBM, then equal split). If there are no house jobs but attached
   * shipments exist, falls through to prorate-to-shipments.
   */
  async prorateMasterCost(
    tenantId: string,
    masterId: string,
    chargeCodeId: string,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const master = await tx.job.findFirst({
        where: { id: masterId, tenant_id: tenantId, deleted_at: null },
      });

      if (!master) {
        throw new NotFoundException("Master job not found.");
      }

      const masterCharge = await tx.jobCharge.findFirst({
        where: {
          job_id: masterId,
          charge_code_id: chargeCodeId,
          tenant_id: tenantId,
          is_cost: true,
          deleted_at: null,
        },
      });

      if (!masterCharge) {
        throw new NotFoundException(
          "This charge code has no cost line on the master job to prorate.",
        );
      }

      const houseJobs = await tx.job.findMany({
        where: {
          tenant_id: tenantId,
          parent_job_id: masterId,
          deleted_at: null,
        },
      });

      if (houseJobs.length === 0) {
        const shipmentCount = await tx.shipment.count({
          where: {
            tenant_id: tenantId,
            job_id: masterId,
            deleted_at: null,
            status: { not: "CANCELLED" },
          },
        });
        if (shipmentCount > 0) {
          return this.prorateCostToShipmentsTx(
            tx,
            tenantId,
            master,
            masterCharge,
            actorId,
          );
        }
        throw new BadRequestException(
          "This master job has no house jobs or attached shipments to prorate to.",
        );
      }

      const weights = houseJobs.map((h) =>
        this.prorateWeightForTarget(master.job_type, {
          chargeable_weight: h.chargeable_weight,
          gross_weight: h.gross_weight,
          volume_cbm: h.volume_cbm,
        }),
      );
      const totalWeight = weights.reduce((sum, w) => sum + w, 0);
      const totalCost = Number(masterCharge.amount_base_currency);

      const shares =
        totalWeight > 0
          ? weights.map((w) => (w / totalWeight) * totalCost)
          : houseJobs.map(() => totalCost / houseJobs.length);

      const created = [];

      for (let i = 0; i < houseJobs.length; i++) {
        const share = shares[i];

        const line = await tx.jobCharge.create({
          data: {
            tenant_id: tenantId,
            job_id: houseJobs[i].id,
            charge_code_id: chargeCodeId,
            description: `${masterCharge.description} (prorated from master)`,
            quantity: 1,
            unit_price: share,
            currency_code: masterCharge.currency_code,
            exchange_rate: 1,
            amount: share,
            amount_base_currency: share,
            is_cost: true,
            is_billable: false,
            created_by: actorId,
            updated_by: actorId,
          },
        });

        await this.recalculateTotals(tx, tenantId, houseJobs[i].id);
        created.push(line);
      }

      return created;
    });
  }

  async prorateToShipments(
    tenantId: string,
    masterId: string,
    dto: ProrateToShipmentsDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const master = await this.getOrThrow(tx, tenantId, masterId);

      let masterCharge = null as Awaited<
        ReturnType<typeof tx.jobCharge.findFirst>
      >;
      if (dto.job_charge_id) {
        masterCharge = await tx.jobCharge.findFirst({
          where: {
            id: dto.job_charge_id,
            job_id: masterId,
            tenant_id: tenantId,
            is_cost: true,
            deleted_at: null,
          },
        });
      } else if (dto.charge_code_id) {
        masterCharge = await tx.jobCharge.findFirst({
          where: {
            job_id: masterId,
            charge_code_id: dto.charge_code_id,
            tenant_id: tenantId,
            is_cost: true,
            deleted_at: null,
          },
        });
      } else {
        throw new BadRequestException(
          "Provide job_charge_id or charge_code_id.",
        );
      }

      if (!masterCharge) {
        throw new NotFoundException(
          "No cost line on the master job to prorate.",
        );
      }

      return this.prorateCostToShipmentsTx(
        tx,
        tenantId,
        master,
        masterCharge,
        actorId,
      );
    });
  }

  async cancelProrate(
    tenantId: string,
    masterId: string,
    dto: CancelProrateDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, masterId);

      const masterCharges = await tx.jobCharge.findMany({
        where: {
          tenant_id: tenantId,
          job_id: masterId,
          deleted_at: null,
          is_cost: true,
          ...(dto.job_charge_id ? { id: dto.job_charge_id } : {}),
          ...(dto.charge_code_id
            ? { charge_code_id: dto.charge_code_id }
            : {}),
        },
        select: { id: true },
      });
      const chargeIds = masterCharges.map((c) => c.id);
      if (chargeIds.length === 0) {
        return { cancelled: 0, shipment_ids: [] as string[] };
      }

      const prorated = await tx.shipmentCharge.findMany({
        where: {
          tenant_id: tenantId,
          deleted_at: null,
          prorated_from_job_charge_id: { in: chargeIds },
          shipment: { job_id: masterId, tenant_id: tenantId },
        },
        select: { id: true, shipment_id: true },
      });

      if (prorated.length === 0) {
        return { cancelled: 0, shipment_ids: [] as string[] };
      }

      const now = new Date();
      await tx.shipmentCharge.updateMany({
        where: { id: { in: prorated.map((p) => p.id) } },
        data: { deleted_at: now, updated_by: actorId },
      });

      const shipmentIds = [...new Set(prorated.map((p) => p.shipment_id))];
      for (const shipmentId of shipmentIds) {
        await this.recalculateShipmentTotals(tx, tenantId, shipmentId);
      }

      return { cancelled: prorated.length, shipment_ids: shipmentIds };
    });
  }

  // ============================================================
  // JOB SHIPMENTS TAB / COPY
  // ============================================================

  async listJobShipments(tenantId: string, jobId: string) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);
      return tx.shipment.findMany({
        where: { tenant_id: tenantId, job_id: jobId, deleted_at: null },
        orderBy: { created_at: "desc" },
        include: {
          charges: {
            where: { deleted_at: null },
            orderBy: { sort_order: "asc" },
          },
        },
      });
    });
  }

  async attachJobShipments(
    tenantId: string,
    jobId: string,
    dto: AttachJobShipmentsDto | JobShipmentsBodyDto,
    actorId?: string,
  ) {
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);
    });

    const body = dto as JobShipmentsBodyDto;
    if (
      (!body.shipment_ids || body.shipment_ids.length === 0) &&
      !body.create
    ) {
      throw new BadRequestException(
        "Provide shipment_ids and/or create payload.",
      );
    }

    const attached: string[] = [];
    if (body.shipment_ids?.length) {
      await this.prisma.runWithTenant(tenantId, async (tx) => {
        for (const shipmentId of body.shipment_ids!) {
          const shipment = await tx.shipment.findFirst({
            where: {
              id: shipmentId,
              tenant_id: tenantId,
              deleted_at: null,
            },
          });
          if (!shipment) {
            throw new NotFoundException(`Shipment ${shipmentId} not found.`);
          }
          if (shipment.job_id && shipment.job_id !== jobId) {
            throw new BadRequestException(
              `Shipment ${shipment.shipment_number} is already attached to another job.`,
            );
          }
          await tx.shipment.update({
            where: { id: shipmentId },
            data: { job_id: jobId, updated_by: actorId },
          });
          attached.push(shipmentId);
        }
      });
    }

    let created = null as Awaited<
      ReturnType<ShipmentsService["create"]>
    > | null;
    if (body.create) {
      created = await this.shipmentsService.create(
        tenantId,
        body.create,
        actorId,
      );
      await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.shipment.update({
          where: { id: created!.id },
          data: { job_id: jobId, updated_by: actorId },
        }),
      );
    }

    const shipments = await this.listJobShipments(tenantId, jobId);
    return {
      attached,
      created_shipment_id: created?.id ?? null,
      shipments,
    };
  }

  async copyJob(
    tenantId: string,
    id: string,
    dto: CopyJobDto,
    actorId?: string,
  ) {
    const copyParties = dto.copy_parties !== false;
    const copyRoute = dto.copy_route !== false;
    const copyContainers = dto.copy_containers === true;
    const copySale = dto.copy_sale === true;
    const copyCost = dto.copy_cost === true;
    const copyDimensions = dto.copy_dimensions === true;
    const copyDepartment = dto.copy_department === true;
    const copyVessel = dto.copy_vessel === true;

    const source = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.findFirst({
        where: { id, tenant_id: tenantId, deleted_at: null },
        include: {
          charges: { where: { deleted_at: null } },
          sea_fcl_details: {
            include: {
              containers: { where: { deleted_at: null } },
            },
          },
          sea_lcl_details: true,
          air_details: true,
        },
      });
      if (!job) throw new NotFoundException("Job not found.");
      return job;
    });

    if (!source.shipper_id) {
      throw new BadRequestException(
        "Source job has no shipper; cannot copy job.",
      );
    }

    const createDto: CreateJobDto = {
      job_type: source.job_type,
      company_id: source.company_id ?? undefined,
      branch_id: source.branch_id ?? undefined,
      department_id: copyDepartment
        ? (source.department_id ?? undefined)
        : undefined,
      shipper_id: source.shipper_id,
      consignee_id: copyParties
        ? (source.consignee_id ?? undefined)
        : undefined,
      billing_party_id: copyParties
        ? (source.billing_party_id ?? undefined)
        : undefined,
      agent_id: copyParties ? (source.agent_id ?? undefined) : undefined,
      salesperson_id: copyParties
        ? (source.salesperson_id ?? undefined)
        : undefined,
      ops_user_id: source.ops_user_id ?? undefined,
      origin_port_id: copyRoute
        ? (source.origin_port_id ?? undefined)
        : undefined,
      dest_port_id: copyRoute ? (source.dest_port_id ?? undefined) : undefined,
      commodity: source.commodity ?? undefined,
      hs_code: source.hs_code ?? undefined,
      gross_weight: copyDimensions
        ? (Number(source.gross_weight ?? 0) || undefined)
        : undefined,
      chargeable_weight: copyDimensions
        ? (Number(source.chargeable_weight ?? 0) || undefined)
        : undefined,
      volume_cbm: copyDimensions
        ? (Number(source.volume_cbm ?? 0) || undefined)
        : undefined,
      pieces: copyDimensions ? (source.pieces ?? undefined) : undefined,
      container_type_id: copyDimensions
        ? (source.container_type_id ?? undefined)
        : undefined,
      container_count: copyDimensions
        ? (source.container_count ?? undefined)
        : undefined,
      incoterms: source.incoterms ?? undefined,
      is_dg: source.is_dg,
      dg_class: source.dg_class ?? undefined,
      notes: source.notes ?? undefined,
      service_scope: source.service_scope ?? undefined,
      origin_door_address: source.origin_door_address ?? undefined,
      dest_door_address: source.dest_door_address ?? undefined,
      cargo_category: source.cargo_category ?? undefined,
      etd: copyRoute && source.etd ? source.etd.toISOString() : undefined,
      eta: copyRoute && source.eta ? source.eta.toISOString() : undefined,
    };

    const job = await this.create(tenantId, createDto, actorId);

    await this.prisma.runWithTenant(tenantId, async (tx) => {
      if (copySale || copyCost) {
        const charges = source.charges.filter((c) => {
          if (c.is_cost) return copyCost;
          return copySale;
        });
        for (const c of charges) {
          await tx.jobCharge.create({
            data: {
              tenant_id: tenantId,
              job_id: job.id,
              charge_code_id: c.charge_code_id,
              description: c.description,
              quantity: c.quantity,
              unit_price: c.unit_price,
              currency_code: c.currency_code,
              exchange_rate: c.exchange_rate,
              amount: c.amount,
              amount_base_currency: c.amount_base_currency,
              tax_rate_id: c.tax_rate_id,
              tax_amount: c.tax_amount,
              is_billable: c.is_billable,
              is_cost: c.is_cost,
              is_provisional: c.is_provisional,
              party_id: c.party_id,
              created_by: actorId,
              updated_by: actorId,
            },
          });
        }
        if (charges.length) {
          await this.recalculateTotals(tx, tenantId, job.id);
        }
      }

      if (copyVessel || copyContainers) {
        const srcFcl = source.sea_fcl_details;
        const srcLcl = source.sea_lcl_details;
        if (srcFcl) {
          const destDetail = await tx.seaFclJobDetail.findFirst({
            where: { job_id: job.id, tenant_id: tenantId },
          });
          if (destDetail && copyVessel) {
            await tx.seaFclJobDetail.update({
              where: { id: destDetail.id },
              data: {
                vessel_id: srcFcl.vessel_id,
                voyage_number: srcFcl.voyage_number,
                shipping_line_id: srcFcl.shipping_line_id,
                updated_by: actorId,
              },
            });
          }
          if (destDetail && copyContainers && srcFcl.containers?.length) {
            for (const c of srcFcl.containers) {
              await tx.jobContainer.create({
                data: {
                  tenant_id: tenantId,
                  job_id: job.id,
                  sea_fcl_detail_id: destDetail.id,
                  container_number: c.container_number,
                  container_type_id: c.container_type_id,
                  seal_number: c.seal_number,
                  actual_seal: c.actual_seal ?? c.seal_number,
                  line_no: c.line_no,
                  container_kind: c.container_kind,
                  packages: c.packages,
                  hs_code: c.hs_code,
                  tare_weight: c.tare_weight,
                  max_payload: c.max_payload,
                  cubic_capacity: c.cubic_capacity,
                  gross_weight: c.gross_weight,
                  net_weight: c.net_weight,
                  volume_weight: c.volume_weight,
                  cbm: c.cbm,
                  chargeable_units: c.chargeable_units,
                  is_soc: c.is_soc,
                  status: "EMPTY",
                  created_by: actorId,
                  updated_by: actorId,
                },
              });
            }
          }
        }
        if (srcLcl && copyVessel) {
          const destLcl = await tx.seaLclJobDetail.findFirst({
            where: { job_id: job.id, tenant_id: tenantId },
          });
          if (destLcl) {
            await tx.seaLclJobDetail.update({
              where: { id: destLcl.id },
              data: {
                vessel_id: srcLcl.vessel_id,
                voyage_number: srcLcl.voyage_number,
                shipping_line_id: srcLcl.shipping_line_id,
                updated_by: actorId,
              },
            });
          }
        }
      }
    });

    return this.findOne(tenantId, job.id);
  }

  private prorateWeightForTarget(
    jobType: JobType,
    target: {
      chargeable_weight?: unknown;
      gross_weight?: unknown;
      volume_cbm?: unknown;
    },
  ): number {
    const chargeable = Number(target.chargeable_weight ?? 0);
    const gross = Number(target.gross_weight ?? 0);
    const cbm = Number(target.volume_cbm ?? 0);
    if (jobType === "SEA_LCL_EXPORT" || jobType === "SEA_LCL_IMPORT") {
      if (cbm > 0) return cbm;
      if (chargeable > 0) return chargeable;
      return gross;
    }
    if (chargeable > 0) return chargeable;
    if (gross > 0) return gross;
    return cbm;
  }

  private async prorateCostToShipmentsTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    master: Job,
    masterCharge: {
      id: string;
      description: string;
      currency_code: string;
      amount_base_currency: unknown;
      charge_code_id: string;
    },
    actorId?: string,
  ) {
    const shipments = await tx.shipment.findMany({
      where: {
        tenant_id: tenantId,
        job_id: master.id,
        deleted_at: null,
        status: { not: "CANCELLED" },
      },
    });

    if (shipments.length === 0) {
      throw new BadRequestException(
        "This master job has no attached shipments to prorate to.",
      );
    }

    const existing = await tx.shipmentCharge.count({
      where: {
        tenant_id: tenantId,
        deleted_at: null,
        prorated_from_job_charge_id: masterCharge.id,
        shipment_id: { in: shipments.map((s) => s.id) },
      },
    });
    if (existing > 0) {
      throw new ConflictException(
        "This cost line was already prorated to shipments. Cancel prorate first.",
      );
    }

    const weights = shipments.map((s) =>
      this.prorateWeightForTarget(master.job_type, s),
    );
    const totalWeight = weights.reduce((sum, w) => sum + w, 0);
    const totalCost = Number(masterCharge.amount_base_currency);
    const shares =
      totalWeight > 0
        ? weights.map((w) => (w / totalWeight) * totalCost)
        : shipments.map(() => totalCost / shipments.length);

    const created = [];
    for (let i = 0; i < shipments.length; i++) {
      const share = shares[i];
      const line = await tx.shipmentCharge.create({
        data: {
          tenant_id: tenantId,
          shipment_id: shipments[i].id,
          charge_code_id: masterCharge.charge_code_id,
          description: `${masterCharge.description} (prorated from master job)`,
          quantity: 1,
          unit_price: share,
          currency_code: masterCharge.currency_code,
          exchange_rate: 1,
          amount: share,
          amount_base_currency: share,
          is_cost: true,
          is_billable: false,
          prorated_from_job_charge_id: masterCharge.id,
          created_by: actorId,
          updated_by: actorId,
        },
      });
      await this.recalculateShipmentTotals(tx, tenantId, shipments[i].id);
      created.push(line);
    }
    return created;
  }

  private async recalculateShipmentTotals(
    tx: Prisma.TransactionClient,
    tenantId: string,
    shipmentId: string,
  ) {
    const charges = await tx.shipmentCharge.findMany({
      where: { shipment_id: shipmentId, tenant_id: tenantId, deleted_at: null },
    });
    const revenue = charges
      .filter((c) => !c.is_cost)
      .reduce((s, c) => s + Number(c.amount), 0);
    const cost = charges
      .filter((c) => c.is_cost)
      .reduce((s, c) => s + Number(c.amount), 0);
    const gp = revenue - cost;
    await tx.shipment.update({
      where: { id: shipmentId },
      data: {
        revenue_total: revenue,
        cost_total: cost,
        gp_amount: gp,
        gp_percent: revenue > 0 ? (gp / revenue) * 100 : 0,
      },
    });
  }

  // ============================================================
  // NOTES
  // ============================================================

  async listNotes(tenantId: string, jobId: string) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);

      return tx.jobNote.findMany({
        where: { tenant_id: tenantId, job_id: jobId, deleted_at: null },
        orderBy: [{ is_pinned: "desc" }, { created_at: "desc" }],
      });
    });
  }

  async addNote(
    tenantId: string,
    jobId: string,
    dto: CreateJobNoteDto,
    actorId: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);

      return tx.jobNote.create({
        data: {
          tenant_id: tenantId,
          job_id: jobId,
          note: dto.note,
          is_private: dto.is_private ?? false,
          is_pinned: dto.is_pinned ?? false,
          created_by: actorId,
          updated_by: actorId,
        },
      });
    });
  }

  async updateNote(
    tenantId: string,
    jobId: string,
    noteId: string,
    dto: UpdateJobNoteDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);

      const note = await tx.jobNote.findFirst({
        where: {
          id: noteId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!note) {
        throw new NotFoundException("Note not found.");
      }

      return tx.jobNote.update({
        where: { id: noteId },
        data: { ...dto, updated_by: actorId },
      });
    });
  }

  async removeNote(
    tenantId: string,
    jobId: string,
    noteId: string,
    actorId?: string,
  ): Promise<void> {
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);

      const note = await tx.jobNote.findFirst({
        where: {
          id: noteId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!note) {
        throw new NotFoundException("Note not found.");
      }

      await tx.jobNote.update({
        where: { id: noteId },
        data: { deleted_at: new Date(), updated_by: actorId },
      });
    });
  }

  // ============================================================
  // DOCUMENTS
  // ============================================================

  async listDocuments(
    tenantId: string,
    jobId: string,
    query?: { uploader_side?: OpsUploaderSide },
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);

      const rows = await tx.jobDocument.findMany({
        where: {
          tenant_id: tenantId,
          job_id: jobId,
          deleted_at: null,
          ...(query?.uploader_side
            ? { uploader_side: query.uploader_side }
            : {}),
        },
        orderBy: { created_at: "desc" },
      });

      // Prefer stable API download over possibly-expired presigned file_url.
      return rows.map((doc) => ({
        ...doc,
        downloadable_by_customer: doc.downloadable_by_customer,
        downloadable_by_vendor: doc.downloadable_by_vendor,
        download_path: `/jobs/${jobId}/documents/${doc.id}/download`,
        can_download: !!(doc.s3_key || doc.file_url),
      }));
    });
  }

  async addDocument(
    tenantId: string,
    jobId: string,
    dto: CreateJobDocumentDto,
    actorId: string,
  ) {
    const document = await this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);

      return tx.jobDocument.create({
        data: {
          tenant_id: tenantId,
          job_id: jobId,
          document_type: dto.document_type,
          file_name: dto.file_name,
          file_url: dto.file_url,
          reference_number: dto.reference_number,
          s3_key: dto.s3_key,
          file_size: dto.file_size,
          mime_type: dto.mime_type,
          source: "UPLOADED",
          uploader_side: OpsUploaderSide.STAFF,
          visible_to_customer:
            dto.visible_to_customer ??
            defaultVisibleToCustomer(dto.document_type),
          visible_to_vendor: dto.visible_to_vendor ?? false,
          downloadable_by_customer: dto.downloadable_by_customer ?? true,
          downloadable_by_vendor: dto.downloadable_by_vendor ?? true,
          uploaded_by: actorId,
          created_by: actorId,
          updated_by: actorId,
        },
      });
    });

    await this.notifications.notifyPortalDocumentReadyForJob(
      tenantId,
      jobId,
      document,
    );
    return document;
  }

  async updateDocument(
    tenantId: string,
    jobId: string,
    documentId: string,
    dto: UpdateJobDocumentDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);

      const document = await tx.jobDocument.findFirst({
        where: {
          id: documentId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!document) {
        throw new NotFoundException("Document not found.");
      }

      if (document.is_finalized) {
        throw new BadRequestException("Finalized documents cannot be edited.");
      }

      return tx.jobDocument.update({
        where: { id: documentId },
        data: { ...dto, updated_by: actorId },
      });
    });
  }

  async finalizeDocument(
    tenantId: string,
    jobId: string,
    documentId: string,
    dto: FinalizeJobDocumentDto,
    actorId?: string,
  ) {
    const updated = await this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);

      const document = await tx.jobDocument.findFirst({
        where: {
          id: documentId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!document) {
        throw new NotFoundException("Document not found.");
      }

      if (document.is_finalized) {
        throw new ConflictException("Document is already finalized.");
      }

      const finalize = dto.is_finalized ?? true;

      const result = await tx.jobDocument.update({
        where: { id: documentId },
        data: {
          is_finalized: finalize,
          is_original: finalize ? true : document.is_original,
          finalized_at: finalize ? new Date() : null,
          finalized_by: finalize ? actorId : null,
          updated_by: actorId,
        },
      });

      if (
        finalize &&
        ["HBL", "HBL_EXPRESS_RELEASE", "MBL", "FIATA_BL"].includes(
          document.document_type,
        )
      ) {
        await tx.billOfLading.updateMany({
          where: {
            tenant_id: tenantId,
            job_id: jobId,
            deleted_at: null,
            is_draft: true,
          },
          data: {
            is_draft: false,
            is_original: true,
            is_express_release:
              document.document_type === "HBL_EXPRESS_RELEASE",
            finalized_at: new Date(),
            updated_by: actorId,
          },
        });

        await this.markMilestoneIfPresent(
          tx,
          tenantId,
          jobId,
          "ORIGINAL_BL_ISSUED_OR_SURRENDERED",
          new Date(),
          actorId,
        );
      }

      if (finalize && document.document_type === "SURRENDER_NOTICE") {
        await tx.billOfLading.updateMany({
          where: { tenant_id: tenantId, job_id: jobId, deleted_at: null },
          data: { is_surrendered: true, updated_by: actorId },
        });
      }

      return result;
    });

    if (updated.is_finalized) {
      await this.notifications.notifyPortalDocumentReadyForJob(
        tenantId,
        jobId,
        updated,
      );
    }

    return updated;
  }

  async removeDocument(
    tenantId: string,
    jobId: string,
    documentId: string,
    actorId?: string,
  ): Promise<void> {
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.getOrThrow(tx, tenantId, jobId);

      const document = await tx.jobDocument.findFirst({
        where: {
          id: documentId,
          job_id: jobId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!document) {
        throw new NotFoundException("Document not found.");
      }

      if (document.is_finalized) {
        throw new BadRequestException("Finalized documents cannot be deleted.");
      }

      await tx.jobDocument.update({
        where: { id: documentId },
        data: { deleted_at: new Date(), updated_by: actorId },
      });
    });
  }

  // ============================================================
  // ASYNC DOCUMENT GENERATION (Ch.8)
  // ============================================================

  async generateDocument(
    tenantId: string,
    jobId: string,
    documentType: DocumentType,
    dto: GenerateJobDocumentDto,
    actorId?: string,
    opts?: { sync?: boolean },
  ) {
    const job = await this.findOne(tenantId, jobId);
    assertDocumentAllowedForJobType(job.job_type, documentType, job.tags);

    const options = {
      bl_id: dto.bl_id,
      number_of_originals: dto.number_of_originals,
      rider_terms: dto.rider_terms,
      switched_from_bl_number: dto.switched_from_bl_number,
      switch_consignee_id: dto.switch_consignee_id,
      switch_notify_id: dto.switch_notify_id,
      proxy_forwarder_name: dto.proxy_forwarder_name,
      proxy_forwarder_address: dto.proxy_forwarder_address,
      transhipment_port: dto.transhipment_port,
      is_express_release: documentType === "HBL_EXPRESS_RELEASE",
    };

    if (opts?.sync) {
      const { task, document } =
        await this.documentGeneration.generateJobDocumentSync(
          tenantId,
          jobId,
          documentType,
          actorId ?? job.created_by ?? undefined,
          dto.layout_variant,
          dto.is_original ?? false,
          options,
        );
      const documentId = document?.id ?? null;
      return {
        task_id: task.id,
        status: task.status,
        document_type: documentType,
        document_id: documentId,
        s3_key: document?.s3_key ?? task.s3_key ?? null,
        file_url: document?.file_url ?? task.file_url ?? null,
        download_path: documentId
          ? `/jobs/${jobId}/documents/${documentId}/download`
          : null,
        message:
          task.status === "COMPLETED"
            ? "Document generated."
            : "Document generation finished with errors.",
      };
    }

    const task = await this.documentGeneration.enqueueJobDocument(
      tenantId,
      jobId,
      documentType,
      actorId,
      dto.layout_variant,
      dto.is_original ?? false,
      options,
    );

    return {
      task_id: task.id,
      status: task.status,
      document_type: documentType,
      document_id: null as string | null,
      download_path: null as string | null,
      message: "Document generation queued.",
    };
  }

  /** Import docs that also complete a milestone when queued (CAN / DO). */
  async generateImportDocument(
    tenantId: string,
    jobId: string,
    documentType: DocumentType,
    dto: GenerateJobDocumentDto,
    actorId?: string,
  ) {
    const result = await this.generateDocument(
      tenantId,
      jobId,
      documentType,
      dto,
      actorId,
    );

    const milestone =
      documentType === "CAN"
        ? "CAN_SENT"
        : documentType === "DELIVERY_ORDER"
          ? "DO_ISSUED"
          : null;

    if (milestone) {
      await this.prisma.runWithTenant(tenantId, async (tx) => {
        await this.markMilestoneIfPresent(
          tx,
          tenantId,
          jobId,
          milestone,
          new Date(),
          actorId,
        );
      });
    }

    return result;
  }

  async getDocumentGenerationStatus(tenantId: string, jobId: string) {
    await this.findOne(tenantId, jobId);
    return this.documentGeneration.listTasks(tenantId, { jobId });
  }

  // ============================================================
  // PRE-ALERT (Ch.8)
  // ============================================================

  async sendPreAlert(
    tenantId: string,
    jobId: string,
    dto: SendPreAlertDto,
    actorId?: string,
  ) {
    const job = await this.findOne(tenantId, jobId);

    if (
      job.job_type !== "AIR_EXPORT" &&
      job.job_type !== "SEA_FCL_EXPORT" &&
      job.job_type !== "SEA_LCL_EXPORT"
    ) {
      throw new BadRequestException(
        "Pre-alert is only supported for Air Export and Sea Export jobs.",
      );
    }

    if (!dto.to_email) {
      throw new BadRequestException(
        "to_email is required to send a pre-alert.",
      );
    }

    // Resolve milestone + compose body inside a short transaction; send email OUTSIDE
    // so SMTP latency cannot exhaust Prisma interactive transaction slots (cron errors).
    const prepared = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const milestone = await tx.jobMilestone.findFirst({
        where: {
          tenant_id: tenantId,
          job_id: jobId,
          milestone: "PRE_ALERT_SENT",
          deleted_at: null,
        },
      });

      if (!milestone) {
        throw new NotFoundException(
          "PRE_ALERT_SENT milestone not found on this job.",
        );
      }

      const airDetail = job.air_details;
      const seaFclDetail = job.sea_fcl_details;
      const seaLclDetail = job.sea_lcl_details;
      const subject = `Pre-Alert — ${job.job_number}`;
      const body =
        dto.message ??
        `<p>Pre-alert for job <strong>${job.job_number}</strong>.</p>` +
          (airDetail?.hawb_number
            ? `<p>HAWB: ${airDetail.hawb_number}</p>`
            : "") +
          (airDetail?.mawb_number
            ? `<p>MAWB: ${airDetail.mawb_number}</p>`
            : "") +
          (seaFclDetail?.hbl_number
            ? `<p>HBL: ${seaFclDetail.hbl_number}</p>`
            : "") +
          (seaFclDetail?.mbl_number
            ? `<p>MBL: ${seaFclDetail.mbl_number}</p>`
            : "") +
          (seaLclDetail?.hbl_number
            ? `<p>HBL: ${seaLclDetail.hbl_number}</p>`
            : "") +
          (seaLclDetail?.mbl_number
            ? `<p>MBL: ${seaLclDetail.mbl_number}</p>`
            : "") +
          (seaFclDetail?.voyage_number
            ? `<p>Voyage: ${seaFclDetail.voyage_number}</p>`
            : "") +
          (seaLclDetail?.voyage_number
            ? `<p>Voyage: ${seaLclDetail.voyage_number}</p>`
            : "") +
          (job.commodity ? `<p>Commodity: ${job.commodity}</p>` : "");

      return { milestone, subject, body };
    });

    const emailLog = await this.emailService.send({
      tenantId,
      eventType: "PRE_ALERT",
      to: dto.to_email,
      subject: prepared.subject,
      body: prepared.body,
      jobId,
      createdBy: actorId,
    });

    await this.prisma.runWithTenant(tenantId, async (tx) => {
      if (!prepared.milestone.actual_date) {
        const now = new Date();
        const description =
          dto.message ??
          prepared.milestone.description ??
          prepared.milestone.notes ??
          null;
        await tx.jobMilestone.update({
          where: { id: prepared.milestone.id },
          data: {
            actual_date: now,
            completed_at: now,
            completed_by: actorId,
            description,
            notes: description,
            updated_by: actorId,
          },
        });
      }
    });

    return {
      success: emailLog.status === "SENT",
      email_log_id: emailLog.id,
      status: emailLog.status,
      job_id: jobId,
      to_email: dto.to_email,
      milestone: "PRE_ALERT_SENT",
    };
  }

  // ============================================================
  // PRIVATE HELPERS
  // ============================================================

  private async getOrThrow(
    tx: Prisma.TransactionClient,
    tenantId: string,
    id: string,
  ): Promise<Job> {
    const job = await tx.job.findFirst({
      where: { id, tenant_id: tenantId, deleted_at: null },
    });

    if (!job) {
      throw new NotFoundException("Job not found.");
    }

    return job;
  }

  private async getSeaFclDetailOrThrowInTenant(
    tenantId: string,
    jobId: string,
  ) {
    return this.prisma.runWithTenant(tenantId, (tx) =>
      this.getSeaFclDetailOrThrow(tx, tenantId, jobId),
    );
  }

  private async getSeaLclDetailOrThrow(
    tx: Prisma.TransactionClient,
    tenantId: string,
    jobId: string,
  ) {
    const job = await tx.job.findFirst({
      where: { id: jobId, tenant_id: tenantId, deleted_at: null },
    });

    if (!job) {
      throw new NotFoundException("Job not found.");
    }

    if (
      job.job_type !== "SEA_LCL_EXPORT" &&
      job.job_type !== "SEA_LCL_IMPORT"
    ) {
      throw new BadRequestException("This job is not a Sea LCL job.");
    }

    const detail = await tx.seaLclJobDetail.findFirst({
      where: { job_id: jobId, tenant_id: tenantId, deleted_at: null },
    });

    if (!detail) {
      throw new NotFoundException("Sea LCL details not found for this job.");
    }

    return detail;
  }

  private isSeaLclJobType(jobType: JobType): boolean {
    return jobType === "SEA_LCL_EXPORT" || jobType === "SEA_LCL_IMPORT";
  }

  private isSeaCargoJobType(jobType: JobType): boolean {
    return (
      jobType === "SEA_FCL_EXPORT" ||
      jobType === "SEA_FCL_IMPORT" ||
      jobType === "SEA_LCL_EXPORT" ||
      jobType === "SEA_LCL_IMPORT"
    );
  }

  private async assertSeaCargoJobInTenant(tenantId: string, jobId: string) {
    return this.prisma.runWithTenant(tenantId, (tx) =>
      this.assertSeaCargoJob(tx, tenantId, jobId),
    );
  }

  private async assertSeaCargoJob(
    tx: Prisma.TransactionClient,
    tenantId: string,
    jobId: string,
  ) {
    const job = await tx.job.findFirst({
      where: { id: jobId, tenant_id: tenantId, deleted_at: null },
    });

    if (!job) {
      throw new NotFoundException("Job not found.");
    }

    if (!this.isSeaCargoJobType(job.job_type)) {
      throw new BadRequestException(
        "This job is not a Sea FCL or Sea LCL job.",
      );
    }

    return job;
  }

  private async getSeaFclDetailOrThrow(
    tx: Prisma.TransactionClient,
    tenantId: string,
    jobId: string,
  ) {
    const job = await tx.job.findFirst({
      where: { id: jobId, tenant_id: tenantId, deleted_at: null },
    });

    if (!job) {
      throw new NotFoundException("Job not found.");
    }

    if (
      job.job_type !== "SEA_FCL_EXPORT" &&
      job.job_type !== "SEA_FCL_IMPORT"
    ) {
      throw new BadRequestException("This job is not a Sea FCL job.");
    }

    const detail = await tx.seaFclJobDetail.findFirst({
      where: { job_id: jobId, tenant_id: tenantId, deleted_at: null },
    });

    if (!detail) {
      throw new NotFoundException("Sea FCL details not found for this job.");
    }

    return detail;
  }

  private async assertContainerOnDetail(
    tx: Prisma.TransactionClient,
    tenantId: string,
    seaFclDetailId: string,
    containerKey: string,
  ) {
    const key = containerKey.trim();
    const byUuid = looksLikeUuid(key);
    const container = await tx.jobContainer.findFirst({
      where: {
        sea_fcl_detail_id: seaFclDetailId,
        tenant_id: tenantId,
        deleted_at: null,
        ...(byUuid
          ? { id: key }
          : { container_number: { equals: key, mode: "insensitive" } }),
      },
    });

    if (!container) {
      throw new NotFoundException(
        byUuid
          ? "Container not found."
          : `Container "${key}" not found. Use container_number, not a UUID.`,
      );
    }

    return container;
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
        actual_date: null,
      },
    });

    if (!milestone) {
      return;
    }

    await tx.jobMilestone.update({
      where: { id: milestone.id },
      data: {
        actual_date: actualDate,
        completed_at: actualDate,
        completed_by: actorId,
        updated_by: actorId,
      },
    });

    // Fire-and-forget after row update; portal/staff notify use separate transactions.
    void this.notifyPortalMilestoneUpdated(tenantId, jobId, milestoneName);
  }

  private async assertContainerTypeExists(
    tx: Prisma.TransactionClient,
    tenantId: string,
    containerTypeId: string,
  ) {
    const exists = await tx.containerType.findFirst({
      where: { id: containerTypeId, tenant_id: tenantId, deleted_at: null },
    });

    if (!exists) {
      throw new NotFoundException("Container type not found.");
    }

    return exists;
  }

  private async resolveContainerTypeForCreate(
    tx: Prisma.TransactionClient,
    tenantId: string,
    dto: {
      container_type_id?: string;
      container_type_code?: string;
      iso_size?: string;
    },
  ) {
    if (dto.container_type_id) {
      return this.assertContainerTypeExists(tx, tenantId, dto.container_type_id);
    }
    const code = (dto.container_type_code ?? dto.iso_size ?? "").trim();
    if (!code) {
      throw new BadRequestException(
        "Provide container_type_code (e.g. 20GP / 40HC). UUID is not required.",
      );
    }
    const type = await tx.containerType.findFirst({
      where: {
        tenant_id: tenantId,
        deleted_at: null,
        OR: [
          { code: { equals: code, mode: "insensitive" } },
          { name: { equals: code, mode: "insensitive" } },
        ],
      },
    });
    if (!type) {
      throw new NotFoundException(
        `Container type "${code}" not found. Use a type code like 20GP.`,
      );
    }
    return type;
  }

  private async recalculateTotals(
    tx: Prisma.TransactionClient,
    tenantId: string,
    jobId: string,
  ): Promise<void> {
    const charges = await tx.jobCharge.findMany({
      where: {
        tenant_id: tenantId,
        job_id: jobId,
        deleted_at: null,
        is_provisional: false,
      },
    });

    let revenue = 0;
    let cost = 0;

    for (const charge of charges) {
      if (charge.sale_amount != null) {
        revenue +=
          Number(charge.sale_amount) * Number(charge.sale_ex_rate ?? 1);
      } else if (!charge.is_cost) {
        revenue += Number(charge.amount_base_currency);
      }
      if (charge.cost_amount != null) {
        cost +=
          Number(charge.cost_amount) * Number(charge.cost_ex_rate ?? 1);
      } else if (charge.is_cost) {
        cost += Number(charge.amount_base_currency);
      }
    }

    const gp = revenue - cost;
    const gpPercent = revenue > 0 ? (gp / revenue) * 100 : 0;

    await tx.job.update({
      where: { id: jobId },
      data: {
        revenue_total: revenue,
        cost_total: cost,
        gp_amount: gp,
        gp_percent: gpPercent,
      },
    });
  }

  /** Week 6 — email (and optional WhatsApp stub) when a milestone is completed. */
  async notifyMilestoneStatus(
    tenantId: string,
    jobId: string,
    milestoneName: string,
    actorId?: string,
  ) {
    const job = await this.findOne(tenantId, jobId);
    const partyIds = [job.shipper_id, job.consignee_id].filter(
      Boolean,
    ) as string[];
    const parties = partyIds.length
      ? await this.prisma.runWithTenant(tenantId, (tx) =>
          tx.party.findMany({
            where: {
              tenant_id: tenantId,
              id: { in: partyIds },
              deleted_at: null,
            },
            select: { id: true, email: true, phone: true },
          }),
        )
      : [];
    const consignee = parties.find((p) => p.id === job.consignee_id);
    const shipper = parties.find((p) => p.id === job.shipper_id);
    const to = consignee?.email ?? shipper?.email;
    const body =
      "Job " +
      job.job_number +
      ': milestone "' +
      milestoneName +
      '" was completed.';

    if (to) {
      await this.emailService.send({
        tenantId,
        eventType: "MILESTONE_STATUS",
        to,
        subject: "[Status] " + job.job_number + " — " + milestoneName,
        body,
        jobId,
        createdBy: actorId,
      });
    }

    const phone = consignee?.phone ?? shipper?.phone;
    if (phone) {
      await this.whatsApp.sendStatusMessage({
        tenantId,
        toPhoneE164: phone,
        body,
        jobId,
        createdBy: actorId,
      });
    }
  }

  private async notifyPortalMilestoneUpdated(
    tenantId: string,
    jobId: string,
    milestoneName: string,
  ) {
    const job = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.job.findFirst({
        where: { id: jobId, tenant_id: tenantId, deleted_at: null },
        select: {
          id: true,
          job_number: true,
          shipper_id: true,
          consignee_id: true,
          billing_party_id: true,
          ops_user_id: true,
          salesperson_id: true,
        },
      }),
    );
    if (!job) return;

    const partyIds = [
      ...new Set(
        [job.shipper_id, job.consignee_id, job.billing_party_id].filter(
          Boolean,
        ) as string[],
      ),
    ];

    for (const partyId of partyIds) {
      await this.notifications.notifyPartyPortalUsersMilestoneOptIn(
        tenantId,
        partyId,
        {
          type: "JOB_MILESTONE_UPDATED",
          title: `Milestone updated: ${job.job_number}`,
          message: `Milestone "${milestoneName}" was completed on shipment ${job.job_number}.`,
          entity_type: "job",
          entity_id: job.id,
          link_path: `/portal/shipments/${job.id}`,
        },
      );
    }

    const staffPayload = {
      type: "JOB_MILESTONE_UPDATED" as const,
      title: `Milestone updated: ${job.job_number}`,
      message: `Milestone "${milestoneName}" was completed on job ${job.job_number}.`,
      entity_type: "job",
      entity_id: job.id,
      link_path: `/jobs/${job.id}`,
    };

    await this.notifications.notifyOpsStaff(tenantId, staffPayload);

    if (job.ops_user_id) {
      await this.notifications.notifyStaffUser(
        tenantId,
        job.ops_user_id,
        staffPayload,
      );
    }
    if (job.salesperson_id && job.salesperson_id !== job.ops_user_id) {
      await this.notifications.notifyStaffUser(
        tenantId,
        job.salesperson_id,
        staffPayload,
      );
    }
  }

  async createSubJob(
    tenantId: string,
    parentId: string,
    dto: CreateSubJobDto,
    actorId?: string,
  ) {
    const parent = await this.findOne(tenantId, parentId);
    const shipperId = dto.shipper_id ?? parent.shipper_id;
    if (!shipperId) {
      throw new BadRequestException(
        "shipper_id is required (set on the sub-job or inherit from the parent).",
      );
    }
    return this.create(
      tenantId,
      {
        job_type: dto.job_type ?? parent.job_type,
        parent_job_id: parentId,
        shipper_id: shipperId,
        consignee_id: dto.consignee_id ?? parent.consignee_id ?? undefined,
        agent_id: dto.agent_id ?? parent.agent_id ?? undefined,
        commodity: dto.commodity ?? parent.commodity ?? undefined,
        notes: dto.notes,
        company_id: parent.company_id ?? undefined,
        branch_id: parent.branch_id ?? undefined,
      },
      actorId,
    ).then(async (job) => {
      await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.job.update({ where: { id: job.id }, data: { is_sub_job: true } }),
      );
      return this.findOne(tenantId, job.id);
    });
  }

  async listSubJobs(tenantId: string, parentId: string) {
    await this.findOne(tenantId, parentId);
    return this.prisma.runWithTenant(tenantId, (tx) =>
      tx.job.findMany({
        where: {
          tenant_id: tenantId,
          parent_job_id: parentId,
          is_sub_job: true,
          deleted_at: null,
        },
        orderBy: { created_at: "asc" },
      }),
    );
  }

  async createPaymentRequestFromJob(
    tenantId: string,
    jobId: string,
    dto: CreatePaymentRequestFromJobDto,
    actorId?: string,
  ) {
    const job = await this.findOne(tenantId, jobId);
    const partyId = dto.party_id ?? job.shipper_id ?? job.consignee_id;
    if (!partyId) {
      throw new BadRequestException(
        "party_id is required when the job has no shipper/consignee.",
      );
    }

    const amount = dto.amount ?? Number(job.revenue_total);
    if (amount <= 0) {
      throw new BadRequestException(
        "Payment request amount must be greater than zero.",
      );
    }

    const currency = dto.currency_code ?? "AED";
    const requestNumber = await this.numberGenerator.generate(
      tenantId,
      "VOUCHER",
    );

    return this.prisma.runWithTenant(tenantId, (tx) =>
      tx.paymentRequest.create({
        data: {
          tenant_id: tenantId,
          request_number: requestNumber,
          status: "PENDING",
          party_id: partyId,
          job_id: jobId,
          amount,
          currency_code: currency,
          remarks: dto.remarks ?? `Payment request for job ${job.job_number}`,
          created_by: actorId,
          updated_by: actorId,
        },
      }),
    );
  }

  async schedulePreAlert(
    tenantId: string,
    jobId: string,
    dto: SchedulePreAlertDto,
    actorId?: string,
  ) {
    await this.findOne(tenantId, jobId);
    const at = new Date(dto.scheduled_at);
    if (at.getTime() <= Date.now()) {
      throw new BadRequestException("scheduled_at must be in the future.");
    }

    return this.prisma.runWithTenant(tenantId, (tx) =>
      tx.job.update({
        where: { id: jobId },
        data: {
          pre_alert_scheduled_at: at,
          pre_alert_to_email: dto.to_email,
          pre_alert_message: dto.message,
          updated_by: actorId,
        },
        select: {
          id: true,
          job_number: true,
          pre_alert_scheduled_at: true,
          pre_alert_to_email: true,
        },
      }),
    );
  }

  /** Called by scheduler — send due pre-alerts. */
  async processScheduledPreAlerts(tenantId: string) {
    const due = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.job.findMany({
        where: {
          tenant_id: tenantId,
          deleted_at: null,
          pre_alert_scheduled_at: { lte: new Date() },
          pre_alert_sent_at: null,
          pre_alert_to_email: { not: null },
        },
        take: 50,
      }),
    );

    let sent = 0;
    for (const job of due) {
      if (!job.pre_alert_to_email) continue;
      try {
        await this.sendPreAlert(
          tenantId,
          job.id,
          {
            to_email: job.pre_alert_to_email,
            message: job.pre_alert_message ?? undefined,
          },
          undefined,
        );
        await this.prisma.runWithTenant(tenantId, (tx) =>
          tx.job.update({
            where: { id: job.id },
            data: {
              pre_alert_sent_at: new Date(),
              pre_alert_scheduled_at: null,
            },
          }),
        );
        sent += 1;
      } catch {
        // leave scheduled for retry
      }
    }
    return { sent, checked: due.length };
  }

  async sendWhatsAppStatus(
    tenantId: string,
    jobId: string,
    dto: SendWhatsAppStatusDto,
    actorId?: string,
  ) {
    const job = await this.findOne(tenantId, jobId);
    return this.whatsApp.sendStatusMessage({
      tenantId,
      toPhoneE164: dto.to_phone,
      body: dto.message ?? `Update on shipment ${job.job_number}.`,
      jobId,
      createdBy: actorId,
    });
  }

  private async computeTax(
    tx: Prisma.TransactionClient,
    tenantId: string,
    dto: { tax_rate_id?: string; unit_price: number; quantity?: number },
  ): Promise<number> {
    if (!dto.tax_rate_id) {
      return 0;
    }

    const taxRate = await tx.taxRate.findFirst({
      where: { id: dto.tax_rate_id, tenant_id: tenantId, deleted_at: null },
    });

    if (!taxRate) {
      throw new NotFoundException("Tax rate not found.");
    }

    return (dto.quantity ?? 1) * dto.unit_price * (Number(taxRate.rate) / 100);
  }

  private async resolveBranchCode(
    tenantId: string,
    branchId?: string,
  ): Promise<string | undefined> {
    if (!branchId) return undefined;

    const branch = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.branch.findFirst({
        where: { id: branchId, tenant_id: tenantId, deleted_at: null },
      }),
    );

    return branch?.code;
  }

  private async assertChargeCodeExists(
    tx: Prisma.TransactionClient,
    tenantId: string,
    chargeCodeId: string,
  ): Promise<void> {
    const exists = await tx.chargeCode.findFirst({
      where: { id: chargeCodeId, tenant_id: tenantId, deleted_at: null },
    });

    if (!exists) {
      throw new NotFoundException("Charge code not found.");
    }
  }

  private async assertPartyExistsTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    partyId: string | undefined,
    label: string,
  ): Promise<void> {
    if (!partyId) return;
    const exists = await tx.party.findFirst({
      where: { id: partyId, tenant_id: tenantId, deleted_at: null },
    });
    if (!exists) throw new NotFoundException(`${label} not found.`);
  }

  private async assertCompanyExistsTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    companyId?: string,
  ): Promise<void> {
    if (!companyId) return;
    const exists = await tx.company.findFirst({
      where: { id: companyId, tenant_id: tenantId, deleted_at: null },
    });
    if (!exists) throw new NotFoundException("Company not found.");
  }

  private async assertBranchExistsTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId?: string,
  ): Promise<void> {
    if (!branchId) return;
    const exists = await tx.branch.findFirst({
      where: { id: branchId, tenant_id: tenantId, deleted_at: null },
    });
    if (!exists) throw new NotFoundException("Branch not found.");
  }

  private async assertDepartmentExistsTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    departmentId?: string,
  ): Promise<void> {
    if (!departmentId) return;
    const exists = await tx.department.findFirst({
      where: { id: departmentId, tenant_id: tenantId, deleted_at: null },
    });
    if (!exists) throw new NotFoundException("Department not found.");
  }

  private async assertPortExistsTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    portId: string | undefined,
    label: string,
  ): Promise<void> {
    if (!portId) return;
    const exists = await tx.port.findFirst({
      where: { id: portId, tenant_id: tenantId, deleted_at: null },
    });
    if (!exists) throw new NotFoundException(`${label} not found.`);
  }

  private async assertPartyExists(
    tenantId: string,
    partyId: string | undefined,
    label: string,
  ): Promise<void> {
    if (!partyId) return;

    const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.party.findFirst({
        where: { id: partyId, tenant_id: tenantId, deleted_at: null },
      }),
    );

    if (!exists) {
      throw new NotFoundException(`${label} not found.`);
    }
  }

  private async assertCompanyExists(
    tenantId: string,
    companyId?: string,
  ): Promise<void> {
    if (!companyId) return;

    const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.company.findFirst({
        where: { id: companyId, tenant_id: tenantId, deleted_at: null },
      }),
    );

    if (!exists) {
      throw new NotFoundException("Company not found.");
    }
  }

  private async assertBranchExists(
    tenantId: string,
    branchId?: string,
  ): Promise<void> {
    if (!branchId) return;

    const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.branch.findFirst({
        where: { id: branchId, tenant_id: tenantId, deleted_at: null },
      }),
    );

    if (!exists) {
      throw new NotFoundException("Branch not found.");
    }
  }

  private async assertDepartmentExists(
    tenantId: string,
    departmentId?: string,
  ): Promise<void> {
    if (!departmentId) return;

    const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.department.findFirst({
        where: { id: departmentId, tenant_id: tenantId, deleted_at: null },
      }),
    );

    if (!exists) {
      throw new NotFoundException("Department not found.");
    }
  }

  /** Admin: any job. Staff: visible types for read, writable types for edit/cancel/delete. */
  private assertDepartmentAccess(
    job: { job_type: JobType },
    access?: { permissions?: string[] | null; role?: string | null } | null,
    mode: "see" | "write" = "write",
  ) {
    if (!access) return;
    assertJobTypeAccess(access.permissions, job.job_type, mode, access.role);
  }

  private async resolveOriginPortId(
    tenantId: string,
    dto: {
      origin_port_id?: string;
      create_origin_port?: import("../masters/dto/port.dto").CreatePortDto;
    },
    actorId?: string,
  ): Promise<string | undefined> {
    if (dto.origin_port_id) return dto.origin_port_id;
    if (!dto.create_origin_port) return undefined;
    const port = await this.ports.findOrCreateInline(
      tenantId,
      dto.create_origin_port,
      actorId,
    );
    return port.id;
  }

  private async resolveDestPortId(
    tenantId: string,
    dto: {
      dest_port_id?: string;
      create_dest_port?: import("../masters/dto/port.dto").CreatePortDto;
    },
    actorId?: string,
  ): Promise<string | undefined> {
    if (dto.dest_port_id) return dto.dest_port_id;
    if (!dto.create_dest_port) return undefined;
    const port = await this.ports.findOrCreateInline(
      tenantId,
      dto.create_dest_port,
      actorId,
    );
    return port.id;
  }

  private async assertPortExists(
    tenantId: string,
    portId: string | undefined,
    label: string,
  ): Promise<void> {
    if (!portId) return;

    const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.port.findFirst({
        where: { id: portId, tenant_id: tenantId, deleted_at: null },
      }),
    );

    if (!exists) {
      throw new NotFoundException(`${label} not found.`);
    }
  }
}
