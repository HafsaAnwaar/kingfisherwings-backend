import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ContainerStatus, JobStatus, JobType, Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { ShipmentsService } from "../shipments/shipments.service";
import {
  ChangeJobStatusDto,
  PatchShowAllDto,
  ReopenJobDto,
  ResumeJobDto,
  StopJobDto,
  UpdateHoldDto,
} from "./dto/job-detail.dto";
import { PatchJobClosedOverridesDto } from "./dto/job-closed-overrides.dto";
import { UpdateAirMawbDto } from "./dto/air-mawb.dto";
import {
  PatchJobDimensionsDto,
  UpsertJobPartyReferenceDto,
  UpsertTypedJobReferenceDto,
} from "./dto/job-organization.dto";
import { JobPartyReferenceType } from "@prisma/client";
import { JobStatusCatalogService } from "./job-status-catalog.service";
import { ContainerStatusCatalogService } from "./container-status-catalog.service";
import { JobChargeAttachmentService } from "./job-charge-attachment.service";
import { JobOrganizationService } from "./job-organization.service";
import { JobDimensionService } from "./job-dimension.service";
import { JobContainerTabService } from "./job-container-tab.service";
import { JobCostingService } from "./job-costing.service";
import { JobEdiService } from "./job-edi.service";
import { JobTabPanelsService } from "./job-tab-panels.service";
import { JobLookupsService } from "./job-lookups.service";
import { EntityTimelineService } from "../ops-activity/entity-timeline.service";
import { DEFAULT_REOPEN_STATUS } from "./constants/job-status-catalog.defaults";
import { JOBS_PERMISSIONS } from "./constants/jobs-permission.constants";
import {
  assertJobTypeAccess,
  canSeeJobTypeForActor,
  seesAllJobDepartments,
} from "../../common/utils/job-type-access.util";
import {
  assertJobMutable,
  assertJobNotClosed,
  assertServiceJobOpsEditable,
  assertTenantAdmin,
  isHandoffLimitedAudience,
  isJobClosed,
  isTenantAdminRole,
  isTransportHandoffOnly,
} from "./utils/job-mutability.util";
import {
  audienceFromStaffFlags,
  StaffCostingFlags,
} from "./utils/job-costing-visibility.util";
import { JobContainerKind, JobPartyRole } from "@prisma/client";
import { DocumentEmailService } from "../../shared/email/document-email.service";
import {
  opsContinuumActions,
  opsContinuumPathHints,
} from "../ops-activity/ops-continuum-path-hints";
import { MasterLabelService } from "../masters/master-label.service";
import { DeliveryAcknowledgementService } from "./delivery-acknowledgement.service";
import { NotificationEmitterService } from "../notifications/notification-emitter.service";
import {
  optionalFkPatch,
  resolveShowAllFk,
  syncShowAllNestedRefs,
} from "./utils/show-all-fk.util";
import { PassJobDepartmentDto } from "./dto/job-tab-panels.dto";
import { flattenServiceJobDetails } from "./dto/service-job-details.dto";

const DETAIL_TABS = [
  "show_all",
  "info",
  "organization",
  "dimensions",
  "planned_container",
  "actual_container",
  "ex_rate",
  "costing",
  "department",
  "handoff",
  "shipping_bill_boe",
  "routing",
  "customs",
  "history",
  "booking_form",
  "mawb",
  "acknowledgement",
  "shipments",
] as const;

const AIR_JOB_TYPES: JobType[] = ["AIR_EXPORT", "AIR_IMPORT"];

const SEA_JOB_TYPES: JobType[] = [
  "SEA_FCL_EXPORT",
  "SEA_FCL_IMPORT",
  "SEA_LCL_EXPORT",
  "SEA_LCL_IMPORT",
  "NVOCC_EXPORT",
  "NVOCC_IMPORT",
];

function detailTabsForJobType(jobType: JobType): string[] {
  const isAir = AIR_JOB_TYPES.includes(jobType);
  return DETAIL_TABS.filter((tab) => {
    if (tab === "mawb") return isAir;
    if (tab === "planned_container" || tab === "actual_container") return !isAir;
    return true;
  });
}

const TERMINAL_STATUSES: JobStatus[] = ["COMPLETED", "CLOSED", "CANCELLED"];

@Injectable()
export class JobDetailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly shipments: ShipmentsService,
    private readonly statusCatalog: JobStatusCatalogService,
    private readonly containerStatuses: ContainerStatusCatalogService,
    private readonly chargeAttachments: JobChargeAttachmentService,
    private readonly organizations: JobOrganizationService,
    private readonly dimensions: JobDimensionService,
    private readonly containerTab: JobContainerTabService,
    private readonly costing: JobCostingService,
    private readonly jobEdi: JobEdiService,
    private readonly tabPanels: JobTabPanelsService,
    private readonly documentEmail: DocumentEmailService,
    private readonly timeline: EntityTimelineService,
    private readonly labels: MasterLabelService,
    private readonly acknowledgement: DeliveryAcknowledgementService,
    private readonly lookups: JobLookupsService,
    private readonly notifications: NotificationEmitterService,
  ) {}

  async getDetail(
    tenantId: string,
    id: string,
    permissions?: string[],
    role?: string | null,
    userId?: string,
  ) {
    const job = await this.loadJob(tenantId, id, permissions, role, userId);
    const limited = await this.resolveHandoffLimited(
      tenantId,
      job,
      userId,
      role,
      permissions,
    );
    const costingFlags = await this.loadStaffCostingFlags(
      tenantId,
      userId,
      role,
      permissions,
    );
    const links = await this.resolveLinks(tenantId, job);
    const actions = this.actionFlags(job, permissions, role, costingFlags);
    if (limited) {
      const locked = isJobClosed(job.status);
      Object.assign(actions, {
        view_mode: "handoff_limited",
        can_edit: false,
        can_edit_header: false,
        can_view_containers: true,
        can_assign_trucker: !locked,
        can_port_token: !locked,
        can_edit_container_status: !locked,
        can_upload_docs: !locked,
        can_change_status: !locked,
        can_create_custom_status: !locked,
        job_finance_report: false,
        can_booking_form: false,
        can_edi: false,
        can_view_costing: false,
        can_view_sale: false,
        can_view_cost: false,
        can_pass_department: false,
        can_close: false,
      });
    }
    let tabs = limited
      ? ["handoff"]
      : detailTabsForJobType(job.job_type);
    if (!limited && !costingFlags.can_view_costing) {
      tabs = tabs.filter((t) => t !== "costing");
    }
    return {
      success: true,
      data: {
        job: await this.headerPayload(tenantId, job),
        links,
        actions,
        sections: limited
          ? [{ key: "handoff", label: "Handoff" }]
          : await this.sectionSummaries(tenantId, job),
        tabs,
      },
    };
  }

  async getDetailTab(
    tenantId: string,
    id: string,
    tab: string,
    permissions?: string[],
    role?: string | null,
    userId?: string,
  ) {
    const normalized = tab.toLowerCase();
    if (!DETAIL_TABS.includes(normalized as (typeof DETAIL_TABS)[number])) {
      throw new BadRequestException(
        `Unknown tab "${tab}". Allowed: ${DETAIL_TABS.join(", ")}`,
      );
    }
    const job = await this.loadJob(tenantId, id, permissions, role, userId);
    const limited = await this.resolveHandoffLimited(
      tenantId,
      job,
      userId,
      role,
      permissions,
    );
    const allowedTabs = limited
      ? ["handoff"]
      : detailTabsForJobType(job.job_type);
    if (limited && normalized !== "handoff") {
      throw new ForbiddenException(
        `Tab "${tab}" is not available in handoff-limited view. Use GET …/detail/handoff (containers/trucker/token/docs via path_hints).`,
      );
    }
    if (!allowedTabs.includes(normalized)) {
      throw new BadRequestException(
        `Tab "${tab}" is not available on ${job.job_type} jobs. Allowed: ${allowedTabs.join(", ")}`,
      );
    }

    if (normalized === "show_all" || normalized === "info") {
      return { success: true, data: await this.headerPayload(tenantId, job) };
    }
    if (normalized === "organization") {
      return this.organizations.getTab(tenantId, id);
    }
    if (normalized === "dimensions") {
      return this.dimensions.getTab(tenantId, id);
    }
    if (normalized === "costing") {
      if (limited) {
        throw new ForbiddenException(
          "Costing is not available in handoff-limited view.",
        );
      }
      const flags = await this.loadStaffCostingFlags(
        tenantId,
        userId,
        role,
        permissions,
      );
      const audience = audienceFromStaffFlags(
        { can_see_sales: flags.can_view_sale, can_see_cost: flags.can_view_cost },
        { seesAll: flags.sees_all },
      );
      if (!audience) {
        throw new ForbiddenException(
          "Costing is not available for this user (can_see_sales / can_see_cost).",
        );
      }
      return this.costing.getTab(tenantId, id, audience);
    }
    if (normalized === "handoff") {
      return this.getHandoffTab(tenantId, job, userId, role, permissions);
    }
    if (normalized === "department") {
      return this.tabPanels.getDepartmentTab(tenantId, id, {
        userId,
        role,
        permissions,
      });
    }
    if (normalized === "planned_container") {
      return this.containerTab.getTab(
        tenantId,
        id,
        JobContainerKind.PLANNED,
      );
    }
    if (normalized === "mawb") {
      if (!AIR_JOB_TYPES.includes(job.job_type)) {
        throw new BadRequestException(
          "MAWB tab is only available on Air Export and Air Import jobs.",
        );
      }
      return this.airMawbView(tenantId, job);
    }
    if (normalized === "actual_container") {
      return this.containerTab.getTab(
        tenantId,
        id,
        JobContainerKind.ACTUAL,
      );
    }
    if (normalized === "ex_rate") {
      return this.tabPanels.getExRateTab(tenantId, id);
    }
    if (normalized === "routing") {
      return this.tabPanels.getRoutingTab(tenantId, id);
    }
    if (normalized === "customs" || normalized === "shipping_bill_boe") {
      return this.tabPanels.getCustomsTab(tenantId, id);
    }
    if (normalized === "history") {
      return this.history(tenantId, id);
    }
    if (normalized === "booking_form") {
      return this.tabPanels.getBookingFormTab(tenantId, id);
    }
    if (normalized === "acknowledgement") {
      return this.acknowledgement.getForJob(tenantId, id);
    }
    if (normalized === "shipments") {
      const rows = await this.shipments.listForJob(tenantId, id);
      return { success: true, data: rows };
    }
    return { success: true, data: {} };
  }

  async patchShowAll(
    tenantId: string,
    id: string,
    dto: PatchShowAllDto,
    actorId?: string,
    role?: string | null,
    permissions?: string[] | null,
  ) {
    const job = await this.loadJob(tenantId, id, permissions ?? undefined, role, actorId);
    assertJobMutable(job.status);
    assertServiceJobOpsEditable(job.job_type, job.status);
    const limited = await this.resolveHandoffLimited(
      tenantId,
      job,
      actorId,
      role,
      permissions,
    );
    if (limited) {
      throw new ForbiddenException(
        "show_all patch is not available in handoff-limited view.",
      );
    }

    this.normalizeShowAllAliases(dto);

    const jobDate = dto.job_date ?? dto.shipment_date;
    // Prefer explicit vessel_name (including null clear); do not coalesce null→vessel_number.
    const vesselName =
      dto.vessel_name !== undefined
        ? dto.vessel_name
        : dto.vessel_number !== undefined
          ? dto.vessel_number
          : undefined;
    const lineCode =
      dto.line_code !== undefined
        ? dto.line_code
        : dto.line_no != null && dto.line_no !== ""
          ? String(dto.line_no)
          : undefined;
    const mawbPatch = this.mergeShowAllMawbDto(dto);

    if (job.parent_job_id) {
      const touchesShared =
        dto.origin_port_id !== undefined ||
        dto.origin_port_name !== undefined ||
        dto.origin_port_code !== undefined ||
        dto.dest_port_id !== undefined ||
        dto.dest_port_name !== undefined ||
        dto.dest_port_code !== undefined ||
        vesselName !== undefined ||
        dto.voyage_number !== undefined ||
        lineCode !== undefined ||
        this.isMeaningfulShowAllValue(dto.mbl_number) ||
        this.isMeaningfulShowAllValue(dto.bl_number);
      if (touchesShared) {
        throw new BadRequestException(
          "Shared transport fields are owned by the master consolidation job.",
        );
      }
    }
    /**
     * FE echoes the full show_all GET payload. Mode-incompatible keys come
     * back as null (air gets vessel_name:null; sea gets mawb_number:null).
     * Those null echoes must NOT trip cross-mode guards or block saves.
     * Only reject when the client sends a real opposite-mode value.
     */
    const hasMeaningfulSeaOnlyField =
      this.isMeaningfulShowAllValue(dto.mbl_number) ||
      this.isMeaningfulShowAllValue(dto.hbl_number) ||
      this.isMeaningfulShowAllValue(dto.bl_number) ||
      this.isMeaningfulShowAllValue(dto.container_number) ||
      this.isMeaningfulShowAllValue(dto.container_status) ||
      this.isMeaningfulShowAllValue(vesselName) ||
      this.isMeaningfulShowAllValue(dto.voyage_number) ||
      this.isMeaningfulShowAllValue(lineCode);

    // Cross-mode gate: ignore shared aliases (shipment_date ↔ job_date) and
    // cargo weight/cbm — those are valid on every mode.
    const hasMeaningfulAirOnlyField = this.hasAirOnlyMawbValues(mawbPatch, dto.mawb);

    const isAir = AIR_JOB_TYPES.includes(job.job_type);
    if (isAir && hasMeaningfulSeaOnlyField) {
      throw new BadRequestException(
        "Sea fields (vessel, voyage, MBL/HBL, container) are not editable on Air jobs.",
      );
    }
    if (!isAir && hasMeaningfulAirOnlyField) {
      throw new BadRequestException(
        "MAWB / air fields are only editable on Air Export and Air Import jobs.",
      );
    }
    // Echoed null opposite-mode fields are ignored (not written).
    const applySeaFields = !isAir;
    const applyMawbFields =
      isAir &&
      this.hasAirMawbFields(
        mawbPatch,
        dto.mawb != null && typeof dto.mawb === "object",
        /* meaningfulOnly */ true,
      );

    const payableAt =
      dto.freight_payable_at !== undefined
        ? dto.freight_payable_at
        : dto.payable_at;
    const chargeableUnits =
      dto.chargeable_units !== undefined
        ? dto.chargeable_units
        : dto.chargeable_unit;
    const commodityDescription = dto.commodity_description;
    const commodityValue =
      dto.commodity !== undefined
        ? dto.commodity
        : commodityDescription !== undefined
          ? commodityDescription == null
            ? null
            : commodityDescription.slice(0, 500)
          : undefined;

    const hasField =
      dto.commodity !== undefined ||
      commodityDescription !== undefined ||
      payableAt !== undefined ||
      chargeableUnits !== undefined ||
      dto.chargeable_weight !== undefined ||
      dto.service_scope !== undefined ||
      dto.service_type !== undefined ||
      (dto.warehouse != null && typeof dto.warehouse === "object") ||
      (dto.transport != null && typeof dto.transport === "object") ||
      dto.pieces !== undefined ||
      dto.gross_weight !== undefined ||
      dto.volume_cbm !== undefined ||
      dto.etd !== undefined ||
      dto.eta !== undefined ||
      jobDate !== undefined ||
      dto.rotation_number !== undefined ||
      (applySeaFields && dto.container_number !== undefined) ||
      (applySeaFields && dto.container_status !== undefined) ||
      (applySeaFields && vesselName !== undefined) ||
      (applySeaFields && dto.voyage_number !== undefined) ||
      (applySeaFields && lineCode !== undefined) ||
      (applySeaFields && dto.mbl_number !== undefined) ||
      (applySeaFields && dto.hbl_number !== undefined) ||
      (applySeaFields && dto.bl_number !== undefined) ||
      dto.company_code !== undefined ||
      dto.origin_port_name !== undefined ||
      dto.origin_port_code !== undefined ||
      dto.origin_port_id !== undefined ||
      dto.dest_port_name !== undefined ||
      dto.dest_port_code !== undefined ||
      dto.dest_port_id !== undefined ||
      dto.shipper_name !== undefined ||
      dto.shipper_code !== undefined ||
      dto.shipper_id !== undefined ||
      dto.consignee_name !== undefined ||
      dto.consignee_code !== undefined ||
      dto.consignee_id !== undefined ||
      dto.billing_party_name !== undefined ||
      dto.billing_party_code !== undefined ||
      dto.billing_party_id !== undefined ||
      dto.agent_name !== undefined ||
      dto.agent_code !== undefined ||
      dto.agent_id !== undefined ||
      dto.location_terminal !== undefined ||
      dto.terminal !== undefined ||
      dto.location !== undefined ||
      applyMawbFields;
    if (!hasField) {
      throw new BadRequestException(
        "Provide at least one show_all field to update.",
      );
    }
    if (
      dto.service_type != null &&
      String(dto.service_type).trim() !== "" &&
      String(dto.service_type).trim().toUpperCase() !== job.job_type
    ) {
      // Ignore mode switches via show_all — service_type is a read alias of job_type.
    }

    await this.prisma.runWithTenant(tenantId, async (tx) => {
      // Prefer name/code when they diverge from echoed *_id (FE edits of
      // filled fields). Empty→fill already worked via name-only resolve.
      const originPortId = await resolveShowAllFk({
        id: dto.origin_port_id,
        name: dto.origin_port_name,
        code: dto.origin_port_code,
        findById: async (id) => {
          const row = await tx.port.findFirst({
            where: { id, tenant_id: tenantId, deleted_at: null },
            select: { name: true, un_locode: true },
          });
          return row
            ? { name: row.name, code: row.un_locode }
            : null;
        },
        resolveByNameCode: (name, code) =>
          this.lookups.resolvePort(tx, tenantId, { name, code }),
      });
      const destPortId = await resolveShowAllFk({
        id: dto.dest_port_id,
        name: dto.dest_port_name,
        code: dto.dest_port_code,
        findById: async (id) => {
          const row = await tx.port.findFirst({
            where: { id, tenant_id: tenantId, deleted_at: null },
            select: { name: true, un_locode: true },
          });
          return row
            ? { name: row.name, code: row.un_locode }
            : null;
        },
        resolveByNameCode: (name, code) =>
          this.lookups.resolvePort(tx, tenantId, { name, code }),
      });
      const shipperId = await resolveShowAllFk({
        id: dto.shipper_id,
        name: dto.shipper_name,
        code: dto.shipper_code,
        findById: async (id) => {
          const row = await tx.party.findFirst({
            where: { id, tenant_id: tenantId, deleted_at: null },
            select: { name: true, code: true },
          });
          return row;
        },
        resolveByNameCode: (name, code) =>
          this.lookups.resolveParty(tx, tenantId, {
            name,
            code,
            label: "shipper",
          }),
      });
      const consigneeId = await resolveShowAllFk({
        id: dto.consignee_id,
        name: dto.consignee_name,
        code: dto.consignee_code,
        findById: async (id) => {
          const row = await tx.party.findFirst({
            where: { id, tenant_id: tenantId, deleted_at: null },
            select: { name: true, code: true },
          });
          return row;
        },
        resolveByNameCode: (name, code) =>
          this.lookups.resolveParty(tx, tenantId, {
            name,
            code,
            label: "consignee",
          }),
      });
      const billingPartyId = await resolveShowAllFk({
        id: dto.billing_party_id,
        name: dto.billing_party_name,
        code: dto.billing_party_code,
        findById: async (id) => {
          const row = await tx.party.findFirst({
            where: { id, tenant_id: tenantId, deleted_at: null },
            select: { name: true, code: true },
          });
          return row;
        },
        resolveByNameCode: (name, code) =>
          this.lookups.resolveParty(tx, tenantId, {
            name,
            code,
            label: "billing party",
          }),
      });
      const agentId = await resolveShowAllFk({
        id: dto.agent_id,
        name: dto.agent_name,
        code: dto.agent_code,
        findById: async (id) => {
          const row = await tx.party.findFirst({
            where: { id, tenant_id: tenantId, deleted_at: null },
            select: { name: true, code: true },
          });
          return row;
        },
        resolveByNameCode: (name, code) =>
          this.lookups.resolveParty(tx, tenantId, {
            name,
            code,
            label: "agent",
          }),
      });

      let containerStatusCode: string | null | undefined = undefined;
      let containerStatus: ContainerStatus | null | undefined = undefined;
      if (applySeaFields && dto.container_status !== undefined) {
        // null / "" / "—" (DTO Transform + defensive here) → clear
        const raw =
          dto.container_status == null
            ? ""
            : String(dto.container_status).trim();
        const cleared =
          !raw ||
          /^[\u2014\u2013\u2212-]+$/.test(raw) ||
          ["n/a", "none", "null"].includes(raw.toLowerCase());
        if (cleared) {
          containerStatusCode = null;
          containerStatus = null;
        } else {
          const resolved = await this.containerStatuses.resolve(tenantId, raw);
          containerStatusCode = resolved.code;
          containerStatus = resolved.enumStatus;
        }
      }

      const data: Prisma.JobUncheckedUpdateInput = {
        updated_by: actorId,
        ...(commodityValue !== undefined ? { commodity: commodityValue } : {}),
        ...(commodityDescription !== undefined
          ? { commodity_description: commodityDescription }
          : {}),
        ...(payableAt !== undefined ? { freight_payable_at: payableAt } : {}),
        ...(chargeableUnits !== undefined
          ? { chargeable_units: chargeableUnits }
          : {}),
        ...(dto.chargeable_weight !== undefined
          ? { chargeable_weight: dto.chargeable_weight }
          : {}),
        ...(dto.service_scope !== undefined
          ? { service_scope: dto.service_scope }
          : {}),
        ...(dto.pieces !== undefined ? { pieces: dto.pieces } : {}),
        ...(dto.gross_weight !== undefined
          ? { gross_weight: dto.gross_weight }
          : {}),
        ...(dto.volume_cbm !== undefined
          ? { volume_cbm: dto.volume_cbm }
          : {}),
        ...(dto.etd !== undefined
          ? { etd: dto.etd ? new Date(dto.etd) : null }
          : {}),
        ...(dto.eta !== undefined
          ? { eta: dto.eta ? new Date(dto.eta) : null }
          : {}),
        ...(jobDate !== undefined
          ? { job_date: jobDate ? new Date(jobDate) : null }
          : {}),
        ...(dto.rotation_number !== undefined
          ? { rotation_number: dto.rotation_number }
          : {}),
        ...(applySeaFields && dto.container_number !== undefined
          ? { primary_container_number: dto.container_number }
          : {}),
        ...(applySeaFields && containerStatus !== undefined
          ? { primary_container_status: containerStatus }
          : {}),
        ...(applySeaFields && containerStatusCode !== undefined
          ? { primary_container_status_code: containerStatusCode }
          : {}),
        ...(applySeaFields && vesselName !== undefined
          ? { vessel_name: vesselName }
          : {}),
        ...(applySeaFields && dto.voyage_number !== undefined
          ? { voyage_number: dto.voyage_number }
          : {}),
        ...(applySeaFields && lineCode !== undefined
          ? { line_code: lineCode }
          : {}),
        ...(dto.company_code !== undefined
          ? { edi_company_code: dto.company_code }
          : {}),
        ...((dto.location_terminal ?? dto.terminal ?? dto.location) !==
        undefined
          ? {
              location_terminal:
                dto.location_terminal ?? dto.terminal ?? dto.location ?? null,
            }
          : {}),
        ...optionalFkPatch("origin_port_id", originPortId),
        ...optionalFkPatch("dest_port_id", destPortId),
        ...optionalFkPatch("shipper_id", shipperId),
        ...optionalFkPatch("consignee_id", consigneeId),
        ...optionalFkPatch("billing_party_id", billingPartyId),
        ...optionalFkPatch("agent_id", agentId),
      };

      await tx.job.update({
        where: { id },
        data,
      });

      if (
        shipperId !== undefined ||
        consigneeId !== undefined ||
        billingPartyId !== undefined ||
        agentId !== undefined
      ) {
        const refreshedFks = await tx.job.findFirst({
          where: { id, tenant_id: tenantId },
          select: {
            shipper_id: true,
            consignee_id: true,
            billing_party_id: true,
            agent_id: true,
            overseas_agent_id: true,
          },
        });
        if (refreshedFks) {
          await this.organizations.seedFromJobFks(
            tx,
            tenantId,
            id,
            refreshedFks,
            actorId,
          );
        }
      }

      if (dto.warehouse !== undefined && dto.warehouse !== null) {
        await this.patchShowAllWarehouse(
          tx,
          tenantId,
          id,
          dto.warehouse,
          actorId,
        );
      }
      if (dto.transport !== undefined && dto.transport !== null) {
        await this.patchShowAllTransport(
          tx,
          tenantId,
          id,
          job.job_type,
          dto.transport,
          actorId,
        );
      }

      const mbl = applySeaFields
        ? dto.mbl_number !== undefined
          ? dto.mbl_number
          : dto.bl_number !== undefined
            ? dto.bl_number
            : undefined
        : undefined;
      const hbl = applySeaFields ? dto.hbl_number : undefined;
      const shipmentSync: Prisma.ShipmentUncheckedUpdateManyInput = {
        ...(mbl !== undefined ? { mbl_number: mbl } : {}),
        ...(hbl !== undefined ? { hbl_number: hbl } : {}),
        ...(commodityValue !== undefined ? { commodity: commodityValue } : {}),
        ...(dto.pieces !== undefined ? { pieces: dto.pieces } : {}),
        ...(dto.gross_weight !== undefined
          ? { gross_weight: dto.gross_weight }
          : {}),
        ...(dto.volume_cbm !== undefined
          ? { volume_cbm: dto.volume_cbm }
          : {}),
        ...(dto.chargeable_weight !== undefined
          ? { chargeable_weight: dto.chargeable_weight }
          : {}),
        ...(dto.etd !== undefined
          ? { etd: dto.etd ? new Date(dto.etd) : null }
          : {}),
        ...(dto.eta !== undefined
          ? { eta: dto.eta ? new Date(dto.eta) : null }
          : {}),
        ...(payableAt !== undefined ? { freight_payable_at: payableAt } : {}),
        ...(applySeaFields && vesselName !== undefined
          ? { vessel_name: vesselName }
          : {}),
        ...(applySeaFields && dto.voyage_number !== undefined
          ? { voyage_number: dto.voyage_number }
          : {}),
        ...(originPortId !== undefined
          ? { origin_port_id: originPortId }
          : {}),
        ...(destPortId !== undefined ? { dest_port_id: destPortId } : {}),
        ...(shipperId !== undefined ? { shipper_id: shipperId } : {}),
        ...(consigneeId !== undefined ? { consignee_id: consigneeId } : {}),
        ...(typeof billingPartyId === "string"
          ? { customer_id: billingPartyId }
          : {}),
      };
      if (Object.keys(shipmentSync).length > 0) {
        await tx.shipment.updateMany({
          where: { job_id: id, tenant_id: tenantId, deleted_at: null },
          data: shipmentSync,
        });
      }
      if (mbl !== undefined || hbl !== undefined) {
        const blData = {
          ...(mbl !== undefined ? { mbl_number: mbl } : {}),
          ...(hbl !== undefined ? { hbl_number: hbl } : {}),
        };
        await tx.seaFclJobDetail.updateMany({
          where: { job_id: id, tenant_id: tenantId },
          data: blData,
        });
        await tx.seaLclJobDetail.updateMany({
          where: { job_id: id, tenant_id: tenantId },
          data: blData,
        });
        await tx.nvoccJobDetail.updateMany({
          where: { job_id: id, tenant_id: tenantId, deleted_at: null },
          data: blData,
        });
      }

      if (
        applySeaFields &&
        (dto.voyage_number !== undefined || vesselName !== undefined)
      ) {
        const voyagePatch = {
          ...(dto.voyage_number !== undefined
            ? { voyage_number: dto.voyage_number }
            : {}),
        };
        if (Object.keys(voyagePatch).length) {
          await tx.seaFclJobDetail.updateMany({
            where: { job_id: id, tenant_id: tenantId },
            data: voyagePatch,
          });
          await tx.seaLclJobDetail.updateMany({
            where: { job_id: id, tenant_id: tenantId },
            data: voyagePatch,
          });
        }
      }

      // Sync primary JobContainer number/status when provided.
      if (
        applySeaFields &&
        (dto.container_number !== undefined || containerStatus !== undefined)
      ) {
        const existing = await tx.jobContainer.findFirst({
          where: { job_id: id, tenant_id: tenantId, deleted_at: null },
          orderBy: [{ line_no: "asc" }, { created_at: "asc" }],
        });
        if (existing) {
          await tx.jobContainer.update({
            where: { id: existing.id },
            data: {
              ...(dto.container_number !== undefined
                ? { container_number: dto.container_number }
                : {}),
              ...(containerStatusCode !== undefined
                ? {
                    // Clearable: wipe catalog code. Do not force EMPTY — that
                    // made show_all GET fall back to the old/default status.
                    status_code: containerStatusCode,
                    ...(containerStatus != null
                      ? { status: containerStatus }
                      : {}),
                  }
                : {}),
              updated_by: actorId,
            },
          });
        } else if (dto.container_number) {
          const defaultType = await tx.containerType.findFirst({
            where: { tenant_id: tenantId, deleted_at: null },
            select: { id: true },
            orderBy: { created_at: "asc" },
          });
          if (defaultType) {
            await tx.jobContainer.create({
              data: {
                tenant_id: tenantId,
                job_id: id,
                container_number: dto.container_number,
                container_type_id: defaultType.id,
                status: containerStatus ?? "EMPTY",
                line_no: 1,
                created_by: actorId,
                updated_by: actorId,
              },
            });
          }
        }
      }

      if (applyMawbFields) {
        if (!job.air_details) {
          throw new BadRequestException(
            "MAWB / air fields are only editable on Air Export and Air Import jobs.",
          );
        }
        await this.applyAirMawbPatch(
          tx,
          tenantId,
          id,
          job.air_details.id,
          mawbPatch,
          actorId,
        );
      }

      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "JOB_SHOW_ALL_PATCH",
          entity: "JOB",
          entity_id: id,
          metadata: { fields: Object.keys(dto) } as Prisma.InputJsonValue,
        },
      });
    });

    const refreshed = await this.loadJob(tenantId, id);
    return {
      success: true,
      data: await this.headerPayload(tenantId, refreshed),
    };
  }

  async changeStatus(
    tenantId: string,
    id: string,
    dto: ChangeJobStatusDto,
    actorId?: string,
    permissions?: string[],
    role?: string | null,
  ) {
    const job = await this.loadJob(
      tenantId,
      id,
      permissions,
      role,
      actorId,
    );
    const resolved = await this.statusCatalog.resolveCode(
      tenantId,
      dto.status.trim().toUpperCase(),
    );
    const catalogCode = resolved.code;
    const systemStatus = resolved.systemStatus;
    const isPassToTransport = catalogCode === "PASS_TO_TRANSPORT";
    const handoffOnly = isTransportHandoffOnly(role, permissions);

    if (
      !isPassToTransport &&
      catalogCode === (job.status_code ?? job.status) &&
      systemStatus === job.status
    ) {
      return { success: true, data: job, warnings: [] };
    }

    const warnings: string[] = [];
    const canForce =
      permissions?.includes(JOBS_PERMISSIONS.STATUS_FORCE) ||
      permissions?.includes(JOBS_PERMISSIONS.CLOSE);
    if (handoffOnly && isPassToTransport) {
      throw new ForbiddenException(
        "Transport handoff users cannot pass the job to another department.",
      );
    }
    if (job.status === "CLOSED" || job.status === "CANCELLED") {
      throw new BadRequestException(
        "Job is closed or cancelled. Request reopen and wait for Tenant Admin approval.",
      );
    }
    if (systemStatus === "CLOSED") {
      throw new BadRequestException(
        "Use POST /jobs/:id/close to close a job (checklist enforced).",
      );
    }
    if (systemStatus === "COMPLETED" && !canForce) {
      warnings.push(
        "COMPLETED marks ops finished; use POST /jobs/:id/close for final CLOSED.",
      );
    }
    if (systemStatus === "CANCELLED") {
      throw new BadRequestException(
        "Use POST /jobs/:id/cancel with a reason to cancel a job.",
      );
    }

    if (isPassToTransport) {
      const branchId = dto.branch_id ?? dto.pass_branch_id;
      const branchName = dto.branch_name ?? dto.pass_branch_name;
      const userId = dto.user_id ?? dto.pass_user_id;
      const userName = dto.user_name ?? dto.pass_user_name;
      const hasBranch = !!branchId || !!branchName?.trim();
      const hasUser = !!userId || !!userName?.trim();
      if (!hasBranch || !hasUser) {
        throw new BadRequestException(
          "PASS_TO_TRANSPORT requires branch_id|branch_name and user_id|user_name (or pass_* aliases).",
        );
      }
    }

    const updated = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const row = await tx.job.update({
        where: { id },
        data: {
          status: systemStatus,
          status_code: catalogCode,
          updated_by: actorId,
        },
      });
      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "JOB_STATUS_CHANGE",
          entity: "JOB",
          entity_id: id,
          metadata: {
            from: job.status,
            from_code: job.status_code ?? job.status,
            to: systemStatus,
            to_code: catalogCode,
            reason: dto.reason ?? null,
          } as Prisma.InputJsonValue,
        },
      });
      return row;
    });

    if (
      systemStatus === "COMPLETED" &&
      job.job_type === "SERVICE_JOB" &&
      job.status !== "COMPLETED"
    ) {
      void this.notifications.notifyFinanceStaff(tenantId, {
        type: "JOB_MILESTONE_UPDATED",
        title: "Service Job ready to invoice",
        message: `Job ${job.job_number} is COMPLETED and ready for billing.`,
        entity_type: "JOB",
        entity_id: id,
        link_path: `/jobs/${id}`,
      });
    }

    if (isPassToTransport) {
      const passDto: PassJobDepartmentDto = {
        department_name: dto.department_name?.trim() || "TRANSPORT",
        department_id: dto.department_id,
        branch_id: dto.branch_id ?? dto.pass_branch_id,
        branch_name: dto.branch_name ?? dto.pass_branch_name,
        user_id: dto.user_id ?? dto.pass_user_id,
        user_name: dto.user_name ?? dto.pass_user_name,
        notes: dto.notes ?? dto.pass_notes ?? dto.reason ?? null,
      };
      const department = await this.tabPanels.passDepartment(
        tenantId,
        id,
        passDto,
        { userId: actorId, role, permissions },
      );
      return {
        success: true,
        data: updated,
        warnings,
        pass: department,
      };
    }

    return { success: true, data: updated, warnings };
  }

  async reopen(
    tenantId: string,
    id: string,
    dto: ReopenJobDto,
    actorId?: string,
    role?: string | null,
  ) {
    // Direct reopen is Tenant Admin only — staff must use reopen-requests.
    // Callers that already asserted Tenant Admin (approve path) omit `role`.
    if (role !== undefined) {
      assertTenantAdmin(role);
    }
    const job = await this.loadJob(tenantId, id);
    if (!TERMINAL_STATUSES.includes(job.status) && job.status !== "DELIVERED") {
      throw new BadRequestException(
        "Reopen applies to Completed, Closed, Cancelled, or Delivered jobs.",
      );
    }
    const target = (dto.status ?? DEFAULT_REOPEN_STATUS) as JobStatus;
    await this.statusCatalog.assertActiveCode(tenantId, target);

    const updated = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const row = await tx.job.update({
        where: { id },
        data: {
          status: target,
          status_code: target,
          updated_by: actorId,
        },
      });
      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "JOB_REOPENED",
          entity: "JOB",
          entity_id: id,
          metadata: {
            from: job.status,
            to: target,
            reason: dto.reason ?? null,
          } as Prisma.InputJsonValue,
        },
      });
      return row;
    });
    return { success: true, data: updated };
  }

  async patchOrganizationReference(
    tenantId: string,
    jobId: string,
    dto: UpsertJobPartyReferenceDto,
    actorId?: string,
  ) {
    this.assertReferenceNo(dto.reference_no);
    await this.loadJob(tenantId, jobId);
    const role = dto.party_role ?? "CLIENT";
    const row = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const existing = await tx.jobPartyReference.findFirst({
        where: {
          tenant_id: tenantId,
          job_id: jobId,
          party_role: role,
          reference_type: dto.reference_type,
        },
      });
      if (existing) {
        return tx.jobPartyReference.update({
          where: { id: existing.id },
          data: {
            reference_no: dto.reference_no.trim(),
            party_id: dto.party_id,
            updated_by: actorId,
          },
        });
      }
      return tx.jobPartyReference.create({
        data: {
          tenant_id: tenantId,
          job_id: jobId,
          party_role: role,
          party_id: dto.party_id,
          reference_type: dto.reference_type,
          reference_no: dto.reference_no.trim(),
          created_by: actorId,
          updated_by: actorId,
        },
      });
    });
    return { success: true, data: row };
  }

  async listReferences(tenantId: string, jobId: string) {
    await this.loadJob(tenantId, jobId);
    const [partyRefs, opsRefs] = await this.prisma.runWithTenant(
      tenantId,
      async (tx) => {
        const party = await tx.jobPartyReference.findMany({
          where: { tenant_id: tenantId, job_id: jobId },
          orderBy: [{ reference_type: "asc" }, { created_at: "desc" }],
        });
        const continuum = await tx.opsEntityReference.findMany({
          where: {
            tenant_id: tenantId,
            entity_type: "JOB",
            entity_id: jobId,
            deleted_at: null,
          },
          orderBy: { created_at: "desc" },
        });
        return [party, continuum] as const;
      },
    );
    return {
      success: true,
      data: {
        party_references: partyRefs,
        ops_references: opsRefs,
      },
    };
  }

  async upsertTypedReference(
    tenantId: string,
    jobId: string,
    type: string,
    dto: UpsertTypedJobReferenceDto,
    actorId?: string,
  ) {
    const referenceType = type.toUpperCase() as JobPartyReferenceType;
    if (!Object.values(JobPartyReferenceType).includes(referenceType)) {
      throw new BadRequestException(`Invalid reference type: ${type}`);
    }
    return this.patchOrganizationReference(
      tenantId,
      jobId,
      {
        reference_type: referenceType,
        reference_no: dto.reference_no,
        party_role: dto.party_role,
        party_id: dto.party_id,
      },
      actorId,
    );
  }

  private assertReferenceNo(value: string) {
    const trimmed = (value ?? "").trim();
    if (!trimmed || trimmed.length > 100) {
      throw new BadRequestException(
        "reference_no must be non-empty and at most 100 characters.",
      );
    }
  }

  /**
   * Allowlisted edits on closed jobs (requires jobs.closed_delivery.edit).
   */
  async patchClosedOverrides(
    tenantId: string,
    jobId: string,
    dto: PatchJobClosedOverridesDto,
    actorId?: string,
    permissions?: string[],
  ) {
    if (!permissions?.includes(JOBS_PERMISSIONS.CLOSED_DELIVERY_EDIT)) {
      throw new ForbiddenException(
        "jobs.closed_delivery.edit permission required.",
      );
    }
    const job = await this.loadJob(tenantId, jobId);
    const closed =
      job.status === "COMPLETED" ||
      job.status === "CLOSED" ||
      job.status === "CANCELLED" ||
      job.status === "DELIVERED";
    if (!closed) {
      throw new BadRequestException(
        "Closed overrides apply only when job is completed, closed, cancelled, or delivered. Use normal edit otherwise.",
      );
    }

    const hasDeliveryField =
      dto.cargo_delivered_date !== undefined ||
      dto.do_status !== undefined ||
      dto.remarks !== undefined ||
      dto.return_to_terminal_date !== undefined ||
      dto.load_onboard_date !== undefined;
    const hasCommodity = dto.commodity_note !== undefined;
    if (!hasDeliveryField && !hasCommodity) {
      throw new BadRequestException("Provide at least one allowlisted field.");
    }

    const data = await this.prisma.runWithTenant(tenantId, async (tx) => {
      let delivery = null as Awaited<
        ReturnType<typeof tx.jobImportDeliveryDetail.upsert>
      > | null;

      if (hasDeliveryField) {
        const deliveryData = {
          ...(dto.do_status !== undefined ? { do_status: dto.do_status } : {}),
          ...(dto.remarks !== undefined ? { remarks: dto.remarks } : {}),
          ...(dto.cargo_delivered_date !== undefined
            ? {
                cargo_delivered_date: dto.cargo_delivered_date
                  ? new Date(dto.cargo_delivered_date)
                  : null,
              }
            : {}),
          ...(dto.return_to_terminal_date !== undefined
            ? {
                return_to_terminal_date: dto.return_to_terminal_date
                  ? new Date(dto.return_to_terminal_date)
                  : null,
              }
            : {}),
          ...(dto.load_onboard_date !== undefined
            ? {
                load_onboard_date: dto.load_onboard_date
                  ? new Date(dto.load_onboard_date)
                  : null,
              }
            : {}),
          updated_by: actorId,
        };
        delivery = await tx.jobImportDeliveryDetail.upsert({
          where: { job_id: jobId },
          create: {
            tenant_id: tenantId,
            job_id: jobId,
            ...deliveryData,
          },
          update: deliveryData,
        });
      }

      let commodity: string | null | undefined;
      if (hasCommodity) {
        const updated = await tx.job.update({
          where: { id: jobId },
          data: {
            commodity: dto.commodity_note ?? null,
            updated_by: actorId,
          },
          select: { commodity: true },
        });
        commodity = updated.commodity;
      }

      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "JOB_CLOSED_OVERRIDES",
          entity: "JOB",
          entity_id: jobId,
          metadata: { fields: Object.keys(dto) } as Prisma.InputJsonValue,
        },
      });

      return { delivery, commodity };
    });

    return { success: true, data };
  }

  /**
   * Preview To/CC for document email from job org parties (client/consignee/agent).
   */
  async suggestEmailRecipients(tenantId: string, jobId: string) {
    const job = await this.loadJob(tenantId, jobId);
    const orgs = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.jobOrganization.findMany({
        where: {
          tenant_id: tenantId,
          job_id: jobId,
          deleted_at: null,
          org_type: {
            in: [
              JobPartyRole.CLIENT,
              JobPartyRole.CONSIGNEE,
              JobPartyRole.AGENT,
              JobPartyRole.SHIPPER,
              JobPartyRole.BILLING_PARTY,
            ],
          },
        },
        select: { org_type: true, party_id: true },
      }),
    );
    const partyIds = [
      ...orgs.map((o) => o.party_id),
      job.billing_party_id,
      job.shipper_id,
      job.consignee_id,
      job.agent_id,
    ].filter((id): id is string => !!id);

    const { to, cc } = await this.documentEmail.resolveMultiPartyEmailsToCc(
      tenantId,
      partyIds,
      "any",
    );
    return {
      success: true,
      data: {
        to,
        cc,
        parties: orgs,
        path_hints: {
          send: `/jobs/${jobId}/documents`,
        },
      },
    };
  }

  async patchDimensions(
    tenantId: string,
    jobId: string,
    dto: PatchJobDimensionsDto,
    actorId?: string,
  ) {
    await this.loadJob(tenantId, jobId);
    const updated = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.job.update({
        where: { id: jobId },
        data: {
          ...(dto.commodity_description !== undefined
            ? { commodity: dto.commodity_description }
            : {}),
          ...(dto.hs_code !== undefined ? { hs_code: dto.hs_code } : {}),
          updated_by: actorId,
        },
      }),
    );
    return { success: true, data: updated };
  }

  async stop(
    tenantId: string,
    id: string,
    dto: StopJobDto,
    actorId?: string,
  ) {
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException("reason is required to put a job on hold.");
    }
    const job = await this.loadJob(tenantId, id);
    if (TERMINAL_STATUSES.includes(job.status)) {
      throw new BadRequestException(
        "Cannot put a completed or cancelled job on hold.",
      );
    }
    // Already on hold → treat as hold-details update (FE may retry stop after PATCH miss).
    if (job.status === "ON_HOLD") {
      return this.updateHold(
        tenantId,
        id,
        {
          reason,
          expected_release_at: dto.expected_release_at ?? null,
        },
        actorId,
      );
    }
    await this.statusCatalog.assertActiveCode(tenantId, "ON_HOLD");

    const heldAt = new Date();
    const updated = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const row = await tx.job.update({
        where: { id },
        data: {
          status: "ON_HOLD",
          status_code: "ON_HOLD",
          hold_reason: reason,
          held_at: heldAt,
          expected_release_at: dto.expected_release_at
            ? new Date(dto.expected_release_at)
            : null,
          updated_by: actorId,
        },
      });
      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "JOB_ON_HOLD",
          entity: "JOB",
          entity_id: id,
          metadata: {
            from: job.status,
            to: "ON_HOLD",
            reason,
            expected_release_at: dto.expected_release_at ?? null,
          } as Prisma.InputJsonValue,
        },
      });
      return row;
    });
    return { success: true, data: updated };
  }

  async updateHold(
    tenantId: string,
    id: string,
    dto: UpdateHoldDto,
    actorId?: string,
  ) {
    const job = await this.loadJob(tenantId, id);
    if (job.status !== "ON_HOLD") {
      throw new BadRequestException(
        "Hold details can only be updated while the job is ON_HOLD. Use POST /jobs/:id/stop first.",
      );
    }
    const reason = (dto.reason ?? dto.hold_reason)?.trim();
    if (
      reason === undefined &&
      dto.expected_release_at === undefined &&
      dto.held_at === undefined
    ) {
      throw new BadRequestException(
        "Provide reason/hold_reason, held_at, and/or expected_release_at.",
      );
    }

    const updated = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const row = await tx.job.update({
        where: { id },
        data: {
          ...(reason !== undefined ? { hold_reason: reason } : {}),
          ...(dto.expected_release_at !== undefined
            ? {
                expected_release_at: dto.expected_release_at
                  ? new Date(dto.expected_release_at)
                  : null,
              }
            : {}),
          ...(dto.held_at !== undefined
            ? {
                held_at: dto.held_at ? new Date(dto.held_at) : null,
              }
            : {}),
          updated_by: actorId,
        },
      });
      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "JOB_HOLD_UPDATED",
          entity: "JOB",
          entity_id: id,
          metadata: {
            hold_reason: reason ?? job.hold_reason ?? null,
            held_at:
              dto.held_at !== undefined
                ? dto.held_at
                : (job.held_at?.toISOString() ?? null),
            expected_release_at:
              dto.expected_release_at !== undefined
                ? dto.expected_release_at
                : (job.expected_release_at?.toISOString() ?? null),
          } as Prisma.InputJsonValue,
        },
      });
      return row;
    });
    return { success: true, data: updated };
  }

  async resume(
    tenantId: string,
    id: string,
    dto: ResumeJobDto,
    actorId?: string,
  ) {
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException("reason is required to resume a job.");
    }
    const job = await this.loadJob(tenantId, id);
    if (job.status !== "ON_HOLD") {
      throw new BadRequestException("Resume applies only to jobs on hold.");
    }
    const target = (dto.status ?? "IN_PROGRESS") as JobStatus;
    await this.statusCatalog.assertActiveCode(tenantId, target);
    const clearExpected = dto.clear_expected_release !== false;
    const resumedAt = new Date();

    const updated = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const row = await tx.job.update({
        where: { id },
        data: {
          status: target,
          status_code: target,
          resume_reason: reason,
          resumed_at: resumedAt,
          ...(clearExpected ? { expected_release_at: null } : {}),
          // Keep hold_reason / held_at for history.
          updated_by: actorId,
        },
      });
      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          user_id: actorId ?? null,
          action: "JOB_RESUMED",
          entity: "JOB",
          entity_id: id,
          metadata: {
            from: job.status,
            to: target,
            reason,
            hold_reason: job.hold_reason ?? null,
            held_at: job.held_at ?? null,
            clear_expected_release: clearExpected,
          } as Prisma.InputJsonValue,
        },
      });
      return row;
    });
    return { success: true, data: updated };
  }

  async history(tenantId: string, id: string) {
    return this.timeline.getTimeline(tenantId, "JOB", id);
  }

  async updateAirMawb(
    tenantId: string,
    id: string,
    dto: UpdateAirMawbDto,
    actorId?: string,
    permissions?: string[],
    role?: string | null,
  ) {
    const job = await this.loadJob(tenantId, id, permissions, role);
    if (!AIR_JOB_TYPES.includes(job.job_type) || !job.air_details) {
      throw new BadRequestException(
        "MAWB fields are only available on Air Export and Air Import jobs.",
      );
    }
    if (!this.hasAirMawbFields(dto)) {
      throw new BadRequestException("Provide at least one MAWB field to update.");
    }
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      await this.applyAirMawbPatch(
        tx,
        tenantId,
        id,
        job.air_details!.id,
        dto,
        actorId,
      );
    });
    return this.airMawbView(
      tenantId,
      await this.loadJob(tenantId, id, permissions, role),
    );
  }

  /** Flatten show_all top-level air aliases + nested `mawb` block. */
  private mergeShowAllMawbDto(dto: PatchShowAllDto): UpdateAirMawbDto {
    const nested = dto.mawb ?? {};
    return {
      flight_no:
        dto.flight_no !== undefined
          ? dto.flight_no
          : dto.flight_number !== undefined
            ? dto.flight_number
            : nested.flight_no !== undefined
              ? nested.flight_no
              : nested.flight_number,
      flight_number:
        dto.flight_number !== undefined
          ? dto.flight_number
          : nested.flight_number !== undefined
            ? nested.flight_number
            : nested.flight_no,
      flight_status:
        dto.flight_status !== undefined
          ? dto.flight_status
          : nested.flight_status,
      flight_date:
        dto.flight_date !== undefined ? dto.flight_date : nested.flight_date,
      shipment_date:
        dto.shipment_date !== undefined
          ? dto.shipment_date
          : nested.shipment_date,
      mawb_no:
        dto.mawb_no !== undefined
          ? dto.mawb_no
          : dto.mawb_number !== undefined
            ? dto.mawb_number
            : nested.mawb_no !== undefined
              ? nested.mawb_no
              : nested.mawb_number,
      mawb_number:
        dto.mawb_number !== undefined
          ? dto.mawb_number
          : nested.mawb_number !== undefined
            ? nested.mawb_number
            : nested.mawb_no,
      hawb_no:
        dto.hawb_no !== undefined
          ? dto.hawb_no
          : dto.hawb_number !== undefined
            ? dto.hawb_number
            : nested.hawb_no !== undefined
              ? nested.hawb_no
              : nested.hawb_number,
      hawb_number:
        dto.hawb_number !== undefined
          ? dto.hawb_number
          : nested.hawb_number !== undefined
            ? nested.hawb_number
            : nested.hawb_no,
      arrival_flight_number:
        dto.arrival_flight_number !== undefined
          ? dto.arrival_flight_number
          : nested.arrival_flight_number,
      airline_name:
        dto.airline_name !== undefined ? dto.airline_name : nested.airline_name,
      pallet_count:
        dto.pallet_count !== undefined ? dto.pallet_count : nested.pallet_count,
      air_pallet:
        dto.air_pallet !== undefined
          ? (dto.air_pallet as UpdateAirMawbDto["air_pallet"])
          : nested.air_pallet,
      dimensions:
        dto.dimensions !== undefined
          ? dto.dimensions
          : dto.volume_cbm !== undefined
            ? dto.volume_cbm
            : nested.dimensions !== undefined
              ? nested.dimensions
              : nested.volume_cbm,
      volume_cbm:
        dto.volume_cbm !== undefined ? dto.volume_cbm : nested.volume_cbm,
      weight:
        dto.weight !== undefined
          ? dto.weight
          : dto.gross_weight !== undefined
            ? dto.gross_weight
            : nested.weight !== undefined
              ? nested.weight
              : nested.gross_weight,
      gross_weight:
        dto.gross_weight !== undefined ? dto.gross_weight : nested.gross_weight,
    };
  }

  /**
   * True air/MAWB keys only. Shared cargo fields (gross_weight / volume_cbm)
   * count as air only when nested `mawb` was sent — otherwise sea show_all
   * can patch weight/cbm without triggering the air gate.
   *
   * When `meaningfulOnly` is true, null/"" echoes from GET round-trips are
   * ignored so sea jobs can save with mawb_*:null.
   */
  private hasAirMawbFields(
    dto: UpdateAirMawbDto,
    nestedMawbPresent = false,
    meaningfulOnly = false,
  ): boolean {
    const check = (v: unknown) =>
      meaningfulOnly
        ? this.isMeaningfulShowAllValue(v)
        : v !== undefined;
    const airOnly =
      check(dto.flight_no) ||
      check(dto.flight_number) ||
      check(dto.flight_status) ||
      check(dto.flight_date) ||
      check(dto.shipment_date) ||
      check(dto.mawb_no) ||
      check(dto.mawb_number) ||
      check(dto.hawb_no) ||
      check(dto.hawb_number) ||
      check(dto.arrival_flight_number) ||
      check(dto.airline_name) ||
      check(dto.pallet_count) ||
      check(dto.air_pallet);
    if (airOnly) return true;
    if (!nestedMawbPresent) return false;
    return (
      check(dto.dimensions) ||
      check(dto.volume_cbm) ||
      check(dto.weight) ||
      check(dto.gross_weight)
    );
  }

  /**
   * Air-exclusive values for the cross-mode show_all guard.
   * Excludes shipment_date (alias of job_date) and cargo weight/cbm.
   */
  private hasAirOnlyMawbValues(
    dto: UpdateAirMawbDto,
    nestedMawb: PatchShowAllDto["mawb"],
  ): boolean {
    const nested =
      nestedMawb != null && typeof nestedMawb === "object" ? nestedMawb : null;
    const vals = [
      dto.flight_no,
      dto.flight_number,
      dto.flight_status,
      dto.flight_date,
      dto.mawb_no,
      dto.mawb_number,
      dto.hawb_no,
      dto.hawb_number,
      dto.arrival_flight_number,
      dto.airline_name,
      dto.pallet_count,
      dto.air_pallet,
      nested?.flight_no,
      nested?.flight_number,
      nested?.flight_status,
      nested?.flight_date,
      nested?.mawb_no,
      nested?.mawb_number,
      nested?.hawb_no,
      nested?.hawb_number,
      nested?.arrival_flight_number,
      nested?.airline_name,
      nested?.pallet_count,
      nested?.air_pallet,
    ];
    return vals.some((v) => this.isMeaningfulShowAllValue(v));
  }

  /** Real user value (not a GET null/empty echo). */
  private isMeaningfulShowAllValue(value: unknown): boolean {
    if (value === undefined || value === null) return false;
    if (typeof value === "string") return value.trim().length > 0;
    if (typeof value === "number") return Number.isFinite(value);
    if (typeof value === "boolean") return true;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === "object") return Object.keys(value as object).length > 0;
    return true;
  }

  /** Map camelCase + flat warehouse/transport aliases onto canonical DTO fields. */
  private normalizeShowAllAliases(dto: PatchShowAllDto) {
    syncShowAllNestedRefs(dto as PatchShowAllDto & Record<string, unknown>);

    if (dto.payable_at === undefined && dto.payableAt !== undefined) {
      dto.payable_at = dto.payableAt;
    }
    if (
      dto.freight_payable_at === undefined &&
      dto.freightPayableAt !== undefined
    ) {
      dto.freight_payable_at = dto.freightPayableAt;
    }
    if (
      dto.chargeable_units === undefined &&
      dto.chargeableUnits !== undefined
    ) {
      dto.chargeable_units = Number(dto.chargeableUnits);
    }
    if (
      dto.chargeable_unit === undefined &&
      dto.chargeableUnit !== undefined
    ) {
      dto.chargeable_unit = Number(dto.chargeableUnit);
    }
    if (
      dto.chargeable_weight === undefined &&
      dto.chargeableWeight !== undefined
    ) {
      dto.chargeable_weight = Number(dto.chargeableWeight);
    }
    if (
      dto.commodity_description === undefined &&
      dto.commodityDescription !== undefined
    ) {
      dto.commodity_description = dto.commodityDescription;
    }
    if (dto.service_scope === undefined && dto.serviceScope !== undefined) {
      dto.service_scope = dto.serviceScope;
    }
    if (dto.service_type === undefined && dto.serviceType !== undefined) {
      dto.service_type = dto.serviceType;
    }

    const hasFlatWarehouse =
      dto.warehouse_name !== undefined ||
      dto.warehouse_id !== undefined ||
      dto.expected_inbound_at !== undefined ||
      dto.expected_outbound_at !== undefined ||
      dto.storage_days_requested !== undefined ||
      dto.bonded !== undefined ||
      dto.temperature_controlled !== undefined;
    if (hasFlatWarehouse && (dto.warehouse == null || dto.warehouse === undefined)) {
      dto.warehouse = {
        warehouse_name: dto.warehouse_name,
        warehouse_id: dto.warehouse_id,
        expected_inbound_at: dto.expected_inbound_at,
        expected_outbound_at: dto.expected_outbound_at,
        storage_days_requested: dto.storage_days_requested,
        bonded: dto.bonded,
        temperature_controlled: dto.temperature_controlled,
      };
    }

    const hasFlatTransport =
      dto.pickup_address !== undefined ||
      dto.delivery_address !== undefined ||
      dto.origin_city_country !== undefined ||
      dto.destination_city_country !== undefined ||
      dto.vehicle_number !== undefined ||
      dto.driver_name !== undefined ||
      dto.driver_license !== undefined ||
      dto.trucker_id !== undefined ||
      dto.freight_terms !== undefined;
    if (hasFlatTransport && (dto.transport == null || dto.transport === undefined)) {
      dto.transport = {
        pickup_address: dto.pickup_address,
        delivery_address: dto.delivery_address,
        origin_city_country: dto.origin_city_country,
        destination_city_country: dto.destination_city_country,
        vehicle_number: dto.vehicle_number,
        driver_name: dto.driver_name,
        driver_license: dto.driver_license,
        trucker_id: dto.trucker_id,
        freight_terms: dto.freight_terms,
      };
    }
  }

  private clearableString(value: string | null | undefined): string | null {
    if (value == null) return null;
    const t = String(value).trim();
    return t.length ? t : null;
  }

  private async applyAirMawbPatch(
    tx: Prisma.TransactionClient,
    tenantId: string,
    jobId: string,
    airDetailId: string,
    dto: UpdateAirMawbDto,
    actorId?: string,
  ) {
    const flightNo =
      dto.flight_no !== undefined
        ? dto.flight_no
        : dto.flight_number !== undefined
          ? dto.flight_number
          : undefined;
    const mawbNo =
      dto.mawb_no !== undefined
        ? dto.mawb_no
        : dto.mawb_number !== undefined
          ? dto.mawb_number
          : undefined;
    const hawbNo =
      dto.hawb_no !== undefined
        ? dto.hawb_no
        : dto.hawb_number !== undefined
          ? dto.hawb_number
          : undefined;
    const dimensions =
      dto.dimensions !== undefined
        ? dto.dimensions
        : dto.volume_cbm !== undefined
          ? dto.volume_cbm
          : undefined;
    const weight =
      dto.weight !== undefined
        ? dto.weight
        : dto.gross_weight !== undefined
          ? dto.gross_weight
          : undefined;

    let airlineId: string | null | undefined = undefined;
    if (dto.airline_name !== undefined) {
      const name = this.clearableString(dto.airline_name);
      if (!name) {
        airlineId = null;
      } else {
        const airline = await tx.airline.findFirst({
          where: {
            tenant_id: tenantId,
            deleted_at: null,
            OR: [
              { name: { equals: name, mode: "insensitive" } },
              { iata_code: { equals: name.slice(0, 2).toUpperCase() } },
            ],
          },
          select: { id: true },
        });
        if (!airline) {
          throw new BadRequestException(
            `Airline not found for "${name}". Use airline master name or IATA code.`,
          );
        }
        airlineId = airline.id;
      }
    }

    await tx.airJobDetail.update({
      where: { id: airDetailId },
      data: {
        ...(flightNo !== undefined
          ? { flight_number: this.clearableString(flightNo) }
          : {}),
        ...(dto.flight_status !== undefined
          ? { flight_status: this.clearableString(dto.flight_status) }
          : {}),
        ...(dto.flight_date !== undefined
          ? {
              flight_date: dto.flight_date
                ? new Date(dto.flight_date)
                : null,
            }
          : {}),
        ...(dto.shipment_date !== undefined
          ? {
              shipment_date: dto.shipment_date
                ? new Date(dto.shipment_date)
                : null,
            }
          : {}),
        ...(mawbNo !== undefined
          ? { mawb_number: this.clearableString(mawbNo) }
          : {}),
        ...(hawbNo !== undefined
          ? { hawb_number: this.clearableString(hawbNo) }
          : {}),
        ...(dto.arrival_flight_number !== undefined
          ? {
              arrival_flight_number: this.clearableString(
                dto.arrival_flight_number,
              ),
            }
          : {}),
        ...(airlineId !== undefined ? { airline_id: airlineId } : {}),
        updated_by: actorId,
      },
    });

    const form = await tx.airBookingForm.findFirst({
      where: { tenant_id: tenantId, job_id: jobId, deleted_at: null },
    });
    const formData = {
      ...(flightNo !== undefined
        ? { flight_number: this.clearableString(flightNo) }
        : {}),
      ...(dto.flight_status !== undefined
        ? { flight_status: this.clearableString(dto.flight_status) }
        : {}),
      ...(dto.flight_date !== undefined
        ? {
            flight_date: dto.flight_date ? new Date(dto.flight_date) : null,
          }
        : {}),
      ...(mawbNo !== undefined
        ? { mawb_number: this.clearableString(mawbNo) }
        : {}),
      ...(hawbNo !== undefined
        ? { hawb_number: this.clearableString(hawbNo) }
        : {}),
      ...(dto.arrival_flight_number !== undefined
        ? {
            arrival_flight_number: this.clearableString(
              dto.arrival_flight_number,
            ),
          }
        : {}),
      ...(dto.pallet_count !== undefined
        ? { pallet_count: dto.pallet_count }
        : {}),
      ...(dto.air_pallet !== undefined
        ? {
            pallets_json:
              dto.air_pallet == null
                ? Prisma.DbNull
                : (JSON.parse(
                    JSON.stringify(dto.air_pallet),
                  ) as Prisma.InputJsonValue),
          }
        : {}),
      ...(dimensions !== undefined ? { volume_cbm: dimensions } : {}),
      ...(weight !== undefined ? { gross_weight_kg: weight } : {}),
      updated_by: actorId,
    };
    if (form) {
      await tx.airBookingForm.update({
        where: { id: form.id },
        data: formData,
      });
    } else {
      await tx.airBookingForm.create({
        data: {
          tenant_id: tenantId,
          job_id: jobId,
          air_job_detail_id: airDetailId,
          ...formData,
          created_by: actorId,
        },
      });
    }

    if (weight !== undefined || dimensions !== undefined) {
      await tx.job.update({
        where: { id: jobId },
        data: {
          ...(weight !== undefined ? { gross_weight: weight } : {}),
          ...(dimensions !== undefined ? { volume_cbm: dimensions } : {}),
          updated_by: actorId,
        },
      });
    }

    if (flightNo !== undefined) {
      await tx.shipment.updateMany({
        where: { job_id: jobId, tenant_id: tenantId, deleted_at: null },
        data: {
          flight_number: this.clearableString(flightNo),
          updated_by: actorId,
        },
      });
    }
  }

  private async airMawbView(
    tenantId: string,
    job: Awaited<ReturnType<typeof this.loadJob>>,
  ) {
    return { success: true, data: await this.airMawbFields(tenantId, job) };
  }

  private async airMawbFields(
    tenantId: string,
    job: Awaited<ReturnType<typeof this.loadJob>>,
  ) {
    const form = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.airBookingForm.findFirst({
        where: { tenant_id: tenantId, job_id: job.id, deleted_at: null },
      }),
    );
    const air = job.air_details;
    let airlineName: string | null = null;
    if (air?.airline_id) {
      const airline = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.airline.findFirst({
          where: {
            id: air.airline_id!,
            tenant_id: tenantId,
            deleted_at: null,
          },
          select: { name: true, iata_code: true },
        }),
      );
      airlineName = airline?.name ?? airline?.iata_code ?? null;
    }
    return {
      kind: "mawb" as const,
      editable: true,
      clearable: true,
      flight_no: form?.flight_number ?? air?.flight_number ?? null,
      flight_number: form?.flight_number ?? air?.flight_number ?? null,
      flight_status: form?.flight_status ?? air?.flight_status ?? null,
      flight_date: form?.flight_date ?? air?.flight_date ?? null,
      shipment_date: air?.shipment_date ?? null,
      mawb_no: form?.mawb_number ?? air?.mawb_number ?? null,
      mawb_number: form?.mawb_number ?? air?.mawb_number ?? null,
      hawb_no: form?.hawb_number ?? air?.hawb_number ?? null,
      hawb_number: form?.hawb_number ?? air?.hawb_number ?? null,
      arrival_flight_number:
        form?.arrival_flight_number ?? air?.arrival_flight_number ?? null,
      airline_id: air?.airline_id ?? null,
      airline_name: airlineName,
      air_pallet: form?.pallets_json ?? null,
      pallet_count: form?.pallet_count ?? null,
      dimensions:
        form?.volume_cbm != null ? Number(form.volume_cbm) : job.volume_cbm,
      volume_cbm:
        form?.volume_cbm != null ? Number(form.volume_cbm) : job.volume_cbm,
      weight:
        form?.gross_weight_kg != null
          ? Number(form.gross_weight_kg)
          : job.gross_weight,
      gross_weight:
        form?.gross_weight_kg != null
          ? Number(form.gross_weight_kg)
          : job.gross_weight,
      path_hints: {
        patch_mawb: `/jobs/${job.id}/detail/mawb`,
        patch_show_all: `/jobs/${job.id}/detail/show_all`,
      },
    };
  }

  private async loadJob(
    tenantId: string,
    id: string,
    permissions?: string[],
    role?: string | null,
    userId?: string,
  ) {
    const job = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.job.findFirst({
        where: { id, tenant_id: tenantId, deleted_at: null },
        include: {
          charges: {
            where: { deleted_at: null },
            orderBy: { created_at: "asc" },
          },
          sea_fcl_details: true,
          sea_lcl_details: true,
          nvocc_details: true,
          air_details: true,
          land_details: true,
          road_freight_details: true,
          warehouse_booking_form: true,
          service_job_details: true,
          transport_requests: {
            where: { deleted_at: null },
            orderBy: { created_at: "asc" },
            take: 1,
          },
          containers_job: {
            where: { deleted_at: null },
            orderBy: [{ line_no: "asc" }, { created_at: "asc" }],
            take: 20,
          },
        },
      }),
    );
    if (!job) throw new NotFoundException("Job not found.");
    const handoffOnly = isTransportHandoffOnly(role, permissions);
    if (handoffOnly) {
      if (!userId || job.ops_user_id !== userId) {
        throw new ForbiddenException(
          "Transport handoff users may only open jobs assigned to them.",
        );
      }
      return job;
    }
    try {
      assertJobTypeAccess(permissions, job.job_type, "see", role);
    } catch (err) {
      if (!(err instanceof ForbiddenException) || !userId) throw err;
      const actor = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.user.findFirst({
          where: { id: userId, tenant_id: tenantId, deleted_at: null },
          select: { department_id: true },
        }),
      );
      const viaDept =
        !!actor?.department_id &&
        actor.department_id === job.department_id;
      const viaOps = job.ops_user_id === userId;
      if (!viaDept && !viaOps) throw err;
    }
    return job;
  }

  private async resolveHandoffLimited(
    tenantId: string,
    job: { job_type: JobType; department_id: string | null; ops_user_id: string | null },
    userId?: string,
    role?: string | null,
    permissions?: string[] | null,
  ): Promise<boolean> {
    if (!userId) return false;
    if (seesAllJobDepartments(role, permissions)) return false;
    if (isTransportHandoffOnly(role, permissions)) {
      return job.ops_user_id === userId;
    }
    const hasJobTypeGrant = canSeeJobTypeForActor(
      permissions,
      job.job_type,
      role,
    );
    const actor = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.user.findFirst({
        where: { id: userId, tenant_id: tenantId, deleted_at: null },
        select: { department_id: true },
      }),
    );

    // Job currently sitting in TRANSPORT org dept → same limited surface for
    // non-admins without a job_type grant.
    let jobDeptIsTransport = false;
    if (job.department_id && !hasJobTypeGrant) {
      const dept = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.department.findFirst({
          where: {
            id: job.department_id!,
            tenant_id: tenantId,
            deleted_at: null,
          },
          select: { code: true, name: true },
        }),
      );
      const code = (dept?.code ?? "").trim().toUpperCase();
      const name = (dept?.name ?? "").trim().toUpperCase();
      jobDeptIsTransport = code === "TRANSPORT" || name === "TRANSPORT";
    }

    if (
      jobDeptIsTransport &&
      (actor?.department_id === job.department_id ||
        job.ops_user_id === userId)
    ) {
      return true;
    }

    return isHandoffLimitedAudience({
      role,
      permissions,
      actorDepartmentId: actor?.department_id,
      actorUserId: userId,
      jobDepartmentId: job.department_id,
      jobOpsUserId: job.ops_user_id,
      hasJobTypeGrant,
    });
  }

  private async getHandoffTab(
    tenantId: string,
    job: Awaited<ReturnType<typeof this.loadJob>>,
    userId?: string,
    role?: string | null,
    permissions?: string[] | null,
  ) {
    const containers = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.jobContainer.findMany({
        where: { tenant_id: tenantId, job_id: job.id, deleted_at: null },
        orderBy: [{ line_no: "asc" }, { created_at: "asc" }],
        select: {
          id: true,
          container_number: true,
          container_type_id: true,
          status: true,
          status_code: true,
          container_kind: true,
          seal_number: true,
        },
      }),
    );
    const locked = isJobClosed(job.status);
    const sea = job.sea_fcl_details ?? job.sea_lcl_details;
    const nvocc = job.nvocc_details;
    const air = job.air_details;
    const isAir = AIR_JOB_TYPES.includes(job.job_type);
    const mbl = sea?.mbl_number ?? nvocc?.mbl_number ?? null;
    const hbl = sea?.hbl_number ?? nvocc?.hbl_number ?? null;
    return {
      success: true,
      data: {
        view_mode: "handoff_limited",
        job_id: job.id,
        job_number: job.job_number,
        status: job.status,
        status_code: job.status_code ?? job.status,
        job_type: job.job_type,
        branch_id: job.branch_id,
        department_id: job.department_id,
        ops_user_id: job.ops_user_id,
        party_summary: {
          shipper_id: job.shipper_id,
          consignee_id: job.consignee_id,
          billing_party_id: job.billing_party_id,
          agent_id: job.agent_id,
        },
        route_summary: {
          origin_port_id: job.origin_port_id,
          dest_port_id: job.dest_port_id,
          etd: job.etd,
          eta: job.eta,
        },
        docs_refs: {
          mbl_number: isAir ? null : mbl,
          hbl_number: isAir ? null : hbl,
          bl_number: isAir ? null : mbl ?? hbl,
          mawb_number: isAir ? air?.mawb_number ?? null : null,
          hawb_number: isAir ? air?.hawb_number ?? null : null,
        },
        container_count: containers.length,
        containers,
        actions: {
          can_view_containers: true,
          can_assign_trucker: !locked,
          can_port_token: !locked,
          can_edit_container_status: !locked,
          can_upload_docs: !locked,
          can_change_status: !locked,
          can_create_custom_status: !locked,
        },
        path_hints: {
          containers: `/jobs/${job.id}/containers`,
          port_token: `/jobs/${job.id}/port-token`,
          port_token_confirm: `/jobs/${job.id}/port-token/confirm`,
          transport_requests: `/jobs/${job.id}/transport-requests`,
          assign_trucker_land: `/jobs/${job.id}/land/assign-trucker`,
          assign_trucker_road: `/jobs/${job.id}/road-freight/assign-trucker`,
          documents: `/jobs/${job.id}/documents`,
          document_upload: `/jobs/${job.id}/documents`,
          change_status: `/jobs/${job.id}/change-status`,
          status_options: `/jobs/status-options?job_id=${job.id}`,
          create_custom_status: `/jobs/status-catalog`,
        },
      },
    };
  }

  private async loadStaffCostingFlags(
    tenantId: string,
    userId?: string,
    role?: string | null,
    permissions?: string[] | null,
  ): Promise<{
    can_view_costing: boolean;
    can_view_sale: boolean;
    can_view_cost: boolean;
    sees_all: boolean;
  }> {
    const seesAll = seesAllJobDepartments(role, permissions);
    if (seesAll) {
      return {
        can_view_costing: true,
        can_view_sale: true,
        can_view_cost: true,
        sees_all: true,
      };
    }
    if (!userId) {
      return {
        can_view_costing: false,
        can_view_sale: false,
        can_view_cost: false,
        sees_all: false,
      };
    }
    const user = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.user.findFirst({
        where: { id: userId, tenant_id: tenantId, deleted_at: null },
        select: { can_see_sales: true, can_see_cost: true },
      }),
    );
    const flags: StaffCostingFlags = {
      can_see_sales: !!user?.can_see_sales,
      can_see_cost: !!user?.can_see_cost,
    };
    const audience = audienceFromStaffFlags(flags);
    return {
      can_view_costing: audience != null,
      can_view_sale: flags.can_see_sales,
      can_view_cost: flags.can_see_cost,
      sees_all: false,
    };
  }

  private async headerPayload(
    tenantId: string,
    job: Awaited<ReturnType<typeof this.loadJob>>,
  ) {
    const sea = job.sea_fcl_details ?? job.sea_lcl_details;
    const nvocc = job.nvocc_details;
    const mbl =
      sea?.mbl_number ?? nvocc?.mbl_number ?? null;
    const hbl =
      sea?.hbl_number ?? nvocc?.hbl_number ?? null;
    const primaryCtr =
      job.primary_container_number ??
      job.containers_job?.[0]?.container_number ??
      null;
    // Prefer job primary; then container catalog code only. Never fall back to
    // JobContainer.status (required enum, defaults EMPTY) or clears bounce back.
    const primaryStatus =
      job.primary_container_status_code ??
      job.primary_container_status ??
      job.containers_job?.[0]?.status_code ??
      null;
    const containerStatusOptions =
      await this.containerStatuses.optionCodes(tenantId);
    const statusCode = job.status_code ?? job.status;
    const statusMeta = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.jobStatusCatalog.findFirst({
        where: {
          tenant_id: tenantId,
          code: statusCode,
          is_active: true,
        },
        select: { code: true, label: true, maps_to_system_status: true },
      }),
    );
    const air = job.air_details;
    const isAir = AIR_JOB_TYPES.includes(job.job_type);
    const isSea = SEA_JOB_TYPES.includes(job.job_type);
    const mawb = isAir ? await this.airMawbFields(tenantId, job) : null;
    // Freight: COMPLETED/DELIVERED stay editable. SERVICE_JOB COMPLETED locks ops fields.
    const closed =
      job.status === "CLOSED" ||
      job.status === "CANCELLED" ||
      (job.job_type === "SERVICE_JOB" && job.status === "COMPLETED");
    const serviceDetails = job.service_job_details
      ? flattenServiceJobDetails(job.service_job_details)
      : null;
    return this.labels.enrichOne(tenantId, {
      id: job.id,
      job_number: job.job_number,
      status: job.status,
      status_code: statusCode,
      status_label: statusMeta?.label ?? statusCode,
      job_date: job.job_date,
      job_type: job.job_type,
      client_reference_no:
        (job as { client_reference_no?: string | null }).client_reference_no ??
        null,
      client_reference_type:
        (job as { client_reference_type?: string | null })
          .client_reference_type ?? null,
      billed_at:
        (job as { billed_at?: Date | null }).billed_at ?? null,
      service_job_details: serviceDetails,
      service_type: job.job_type,
      transport_mode: isAir ? "air" : isSea ? "sea" : "other",
      branch_id: job.branch_id,
      department_id: job.department_id,
      company_id: job.company_id,
      salesperson_id: job.salesperson_id,
      ops_user_id: job.ops_user_id,
      shipper_id: job.shipper_id,
      consignee_id: job.consignee_id,
      billing_party_id: job.billing_party_id,
      agent_id: job.agent_id,
      origin_port_id: job.origin_port_id,
      dest_port_id: job.dest_port_id,
      etd: job.etd,
      eta: job.eta,
      commodity: job.commodity,
      commodity_description:
        (job as { commodity_description?: string | null }).commodity_description ??
        job.commodity ??
        null,
      payable_at:
        (job as { freight_payable_at?: string | null }).freight_payable_at ??
        null,
      freight_payable_at:
        (job as { freight_payable_at?: string | null }).freight_payable_at ??
        null,
      chargeable_units:
        (job as { chargeable_units?: unknown }).chargeable_units ?? null,
      chargeable_unit:
        (job as { chargeable_units?: unknown }).chargeable_units ?? null,
      chargeable_weight: job.chargeable_weight ?? null,
      service_scope: job.service_scope ?? null,
      pieces: job.pieces,
      gross_weight: mawb?.gross_weight ?? job.gross_weight,
      volume_cbm: mawb?.volume_cbm ?? job.volume_cbm,
      warehouse: this.showAllWarehousePayload(job),
      transport: this.showAllTransportPayload(job),
      /** Sea-only — omitted/null on air so FE cannot edit. */
      mbl_number: isAir ? null : mbl,
      hbl_number: isAir ? null : hbl,
      bl_number: isAir ? null : mbl ?? hbl,
      rotation_number: isAir ? null : job.rotation_number ?? null,
      container_number: isAir ? null : primaryCtr,
      container_status: isAir ? null : primaryStatus,
      container_status_options: isAir ? [] : containerStatusOptions,
      /** Air aliases — only on air jobs. */
      mawb_number: isAir ? mawb?.mawb_number ?? air?.mawb_number ?? null : null,
      hawb_number: isAir ? mawb?.hawb_number ?? air?.hawb_number ?? null : null,
      flight_number: isAir
        ? mawb?.flight_number ?? air?.flight_number ?? null
        : null,
      flight_no: isAir ? mawb?.flight_no ?? air?.flight_number ?? null : null,
      flight_status: isAir
        ? mawb?.flight_status ?? air?.flight_status ?? null
        : null,
      flight_date: isAir ? mawb?.flight_date ?? air?.flight_date ?? null : null,
      shipment_date: isAir
        ? mawb?.shipment_date ?? air?.shipment_date ?? null
        : null,
      arrival_flight_number: isAir
        ? mawb?.arrival_flight_number ?? air?.arrival_flight_number ?? null
        : null,
      airline_id: isAir ? mawb?.airline_id ?? air?.airline_id ?? null : null,
      airline_name: isAir ? mawb?.airline_name ?? null : null,
      mawb_no: isAir ? mawb?.mawb_no ?? air?.mawb_number ?? null : null,
      hawb_no: isAir ? mawb?.hawb_no ?? air?.hawb_number ?? null : null,
      pallet_count: isAir ? mawb?.pallet_count ?? null : null,
      air_pallet: isAir ? mawb?.air_pallet ?? null : null,
      dimensions: isAir ? mawb?.dimensions ?? null : null,
      weight: isAir ? mawb?.weight ?? null : null,
      mawb,
      can_edit_mawb: isAir && !closed,
      can_edit_air_fields: isAir && !closed,
      can_edit_sea_fields: !isAir && !closed,
      can_edit_container_status: !isAir && !closed,
      vessel_name: isAir ? null : job.vessel_name ?? null,
      vessel_number: isAir ? null : job.vessel_name ?? null,
      voyage_number: isAir
        ? null
        : job.voyage_number ?? sea?.voyage_number ?? null,
      line_code: isAir ? null : job.line_code ?? null,
      company_code: job.edi_company_code ?? null,
      location_terminal: job.location_terminal ?? null,
      terminal: job.location_terminal ?? null,
      location: job.location_terminal ?? null,
      hold_reason: job.hold_reason ?? null,
      held_at: job.held_at ?? null,
      expected_release_at: job.expected_release_at ?? null,
      created_from_quote_id: job.created_from_quote_id,
      parent_job_id: job.parent_job_id,
      tracking_token: job.tracking_token,
    });
  }

  private showAllWarehousePayload(
    job: Awaited<ReturnType<typeof this.loadJob>>,
  ) {
    const form = job.warehouse_booking_form;
    if (!form && job.job_type !== "WAREHOUSE") return null;
    return {
      warehouse_id: form?.warehouse_id ?? null,
      warehouse_name: form?.warehouse_name ?? null,
      expected_inbound_at: form?.expected_inbound_at ?? null,
      expected_outbound_at: form?.expected_outbound_at ?? null,
      storage_days_requested: form?.storage_days_requested ?? null,
      bonded: form?.bonded ?? false,
      temperature_controlled: form?.temperature_controlled ?? false,
      commodity: form?.commodity ?? job.commodity ?? null,
    };
  }

  private showAllTransportPayload(
    job: Awaited<ReturnType<typeof this.loadJob>>,
  ) {
    const land = job.land_details ?? job.road_freight_details;
    const tr = job.transport_requests?.[0];
    const isLandish =
      job.job_type === "LAND" ||
      job.job_type === "ROAD_FREIGHT" ||
      !!land ||
      !!tr;
    if (!isLandish) return null;
    return {
      pickup_address:
        tr?.pickup_address ?? job.origin_door_address ?? null,
      delivery_address:
        tr?.delivery_address ?? job.dest_door_address ?? null,
      origin_city_country: land?.origin_city_country ?? null,
      destination_city_country: land?.destination_city_country ?? null,
      vehicle_number: land?.vehicle_number ?? tr?.vehicle_number ?? null,
      driver_name: land?.driver_name ?? tr?.driver_name ?? null,
      driver_license: land?.driver_license ?? tr?.driver_license ?? null,
      trucker_id:
        land?.trucker_id ?? tr?.assigned_trucker_id ?? null,
      freight_terms: land?.freight_terms ?? null,
    };
  }

  private async patchShowAllWarehouse(
    tx: Prisma.TransactionClient,
    tenantId: string,
    jobId: string,
    wh: NonNullable<PatchShowAllDto["warehouse"]>,
    actorId?: string,
  ) {
    const existing = await tx.warehouseBookingForm.findFirst({
      where: { tenant_id: tenantId, job_id: jobId },
    });
    const data = {
      ...(wh.warehouse_name !== undefined
        ? { warehouse_name: wh.warehouse_name }
        : {}),
      ...(wh.warehouse_id !== undefined
        ? { warehouse_id: wh.warehouse_id }
        : {}),
      ...(wh.expected_inbound_at !== undefined
        ? {
            expected_inbound_at: wh.expected_inbound_at
              ? new Date(wh.expected_inbound_at)
              : null,
          }
        : {}),
      ...(wh.expected_outbound_at !== undefined
        ? {
            expected_outbound_at: wh.expected_outbound_at
              ? new Date(wh.expected_outbound_at)
              : null,
          }
        : {}),
      ...(wh.storage_days_requested !== undefined
        ? { storage_days_requested: wh.storage_days_requested }
        : {}),
      ...(wh.bonded !== undefined ? { bonded: wh.bonded ?? false } : {}),
      ...(wh.temperature_controlled !== undefined
        ? { temperature_controlled: wh.temperature_controlled ?? false }
        : {}),
      ...(wh.commodity !== undefined ? { commodity: wh.commodity } : {}),
      updated_by: actorId,
    };
    if (existing) {
      await tx.warehouseBookingForm.update({
        where: { id: existing.id },
        data,
      });
    } else {
      await tx.warehouseBookingForm.create({
        data: {
          tenant_id: tenantId,
          job_id: jobId,
          ...data,
          created_by: actorId,
        },
      });
    }
  }

  private async patchShowAllTransport(
    tx: Prisma.TransactionClient,
    tenantId: string,
    jobId: string,
    jobType: JobType,
    trDto: NonNullable<PatchShowAllDto["transport"]>,
    actorId?: string,
  ) {
    const landPatch = {
      ...(trDto.origin_city_country !== undefined
        ? { origin_city_country: trDto.origin_city_country }
        : {}),
      ...(trDto.destination_city_country !== undefined
        ? { destination_city_country: trDto.destination_city_country }
        : {}),
      ...(trDto.vehicle_number !== undefined
        ? { vehicle_number: trDto.vehicle_number }
        : {}),
      ...(trDto.driver_name !== undefined
        ? { driver_name: trDto.driver_name }
        : {}),
      ...(trDto.driver_license !== undefined
        ? { driver_license: trDto.driver_license }
        : {}),
      ...(trDto.trucker_id !== undefined
        ? { trucker_id: trDto.trucker_id }
        : {}),
      ...(trDto.freight_terms !== undefined
        ? { freight_terms: trDto.freight_terms }
        : {}),
      updated_by: actorId,
    };

    if (jobType === "LAND" || jobType === "ROAD_FREIGHT") {
      if (jobType === "LAND") {
        const existing = await tx.landJobDetail.findFirst({
          where: { job_id: jobId, tenant_id: tenantId, deleted_at: null },
        });
        if (existing && Object.keys(landPatch).length > 1) {
          await tx.landJobDetail.update({
            where: { id: existing.id },
            data: landPatch,
          });
        }
      } else {
        const existing = await tx.roadFreightJobDetail.findFirst({
          where: { job_id: jobId, tenant_id: tenantId, deleted_at: null },
        });
        if (existing && Object.keys(landPatch).length > 1) {
          await tx.roadFreightJobDetail.update({
            where: { id: existing.id },
            data: landPatch,
          });
        }
      }
    }

    if (
      trDto.pickup_address !== undefined ||
      trDto.delivery_address !== undefined ||
      trDto.vehicle_number !== undefined ||
      trDto.driver_name !== undefined ||
      trDto.driver_license !== undefined ||
      trDto.trucker_id !== undefined
    ) {
      const existingTr = await tx.transportRequest.findFirst({
        where: { tenant_id: tenantId, job_id: jobId, deleted_at: null },
        orderBy: { created_at: "asc" },
      });
      if (existingTr) {
        await tx.transportRequest.update({
          where: { id: existingTr.id },
          data: {
            ...(trDto.pickup_address !== undefined
              ? { pickup_address: trDto.pickup_address }
              : {}),
            ...(trDto.delivery_address !== undefined
              ? { delivery_address: trDto.delivery_address }
              : {}),
            ...(trDto.vehicle_number !== undefined
              ? { vehicle_number: trDto.vehicle_number }
              : {}),
            ...(trDto.driver_name !== undefined
              ? { driver_name: trDto.driver_name }
              : {}),
            ...(trDto.driver_license !== undefined
              ? { driver_license: trDto.driver_license }
              : {}),
            ...(trDto.trucker_id !== undefined
              ? { assigned_trucker_id: trDto.trucker_id }
              : {}),
            updated_by: actorId,
          },
        });
      }
    }

    if (
      trDto.pickup_address !== undefined ||
      trDto.delivery_address !== undefined
    ) {
      await tx.job.update({
        where: { id: jobId },
        data: {
          ...(trDto.pickup_address !== undefined
            ? { origin_door_address: trDto.pickup_address }
            : {}),
          ...(trDto.delivery_address !== undefined
            ? { dest_door_address: trDto.delivery_address }
            : {}),
          updated_by: actorId,
        },
      });
    }
  }

  private actionFlags(
    job: Awaited<ReturnType<typeof this.loadJob>>,
    permissions?: string[],
    role?: string | null,
    costingFlags?: {
      can_view_costing: boolean;
      can_view_sale: boolean;
      can_view_cost: boolean;
    },
  ) {
    const lockedClosed = isJobClosed(job.status);
    // Freight: COMPLETED/DELIVERED stay workable. SERVICE_JOB: COMPLETED locks ops edits.
    const serviceJobCompleted =
      job.job_type === "SERVICE_JOB" && job.status === "COMPLETED";
    const closed =
      lockedClosed || job.status === "CANCELLED" || serviceJobCompleted;
    const isAir = AIR_JOB_TYPES.includes(job.job_type);
    const isMaster = !job.parent_job_id;
    const canEditClosedDelivery =
      !!permissions?.includes(JOBS_PERMISSIONS.CLOSED_DELIVERY_EDIT);
    const isAdmin = isTenantAdminRole(role);
    const canRequestReopen =
      (lockedClosed ||
        job.status === "CANCELLED" ||
        job.status === "COMPLETED" ||
        job.status === "DELIVERED") &&
      !!permissions?.includes(JOBS_PERMISSIONS.UPDATE);
    const ediTypes = this.jobEdi.eligibleTypes(job.job_type, !isMaster);
    const editable = !closed;
    const canViewCosting = costingFlags?.can_view_costing ?? isAdmin;
    const canViewSale = costingFlags?.can_view_sale ?? isAdmin;
    const canViewCost = costingFlags?.can_view_cost ?? isAdmin;
    return {
      can_edit_header: editable,
      can_edit: editable,
      can_edit_air_fields: isAir && editable,
      can_edit_sea_fields: !isAir && editable,
      can_edit_container_status: editable,
      can_edit_closed_delivery: canEditClosedDelivery && lockedClosed,
      can_delete: editable,
      can_change_status: editable,
      /** Direct reopen — Tenant Admin only. Staff use can_request_reopen. */
      can_reopen:
        isAdmin &&
        (closed || job.status === "COMPLETED" || job.status === "DELIVERED"),
      can_request_reopen: canRequestReopen && !isAdmin,
      can_approve_reopen: isAdmin && lockedClosed,
      can_reject_reopen: isAdmin && lockedClosed,
      can_stop: editable && job.status !== "ON_HOLD",
      can_resume: job.status === "ON_HOLD",
      can_close: job.status !== "CLOSED" && job.status !== "CANCELLED",
      can_cancel: editable,
      can_copy: true,
      can_upload_docs: editable,
      can_booking_form: editable,
      can_acknowledgement: editable,
      can_switch_bl: editable,
      can_edi: editable && ediTypes.length > 0,
      edi_types: ediTypes,
      can_kpi: true,
      can_bl_entry: editable,
      can_awb: isAir && editable,
      can_track: !!job.tracking_token,
      routing_push_to_subjobs: isMaster && editable,
      containers_sync_from_sub_jobs: isMaster && editable,
      containers_push_to_sub_jobs: isMaster && editable,
      job_not_invoiced_do: editable,
      job_finance_report: seesAllJobDepartments(role, permissions),
      can_view_costing: canViewCosting,
      can_view_sale: canViewSale,
      can_view_cost: canViewCost,
      path_hints: {
        close: `/jobs/${job.id}/close`,
        reopen: `/jobs/${job.id}/reopen`,
        reopen_request: `/jobs/${job.id}/reopen-requests`,
        reopen_inbox: `/jobs/reopen-requests`,
        stop: `/jobs/${job.id}/stop`,
        resume: `/jobs/${job.id}/resume`,
        change_status: `/jobs/${job.id}/change-status`,
        status_options: `/jobs/status-options?job_id=${job.id}`,
        show_all_patch: `/jobs/${job.id}/detail/show_all`,
        mawb: isAir ? `/jobs/${job.id}/detail/mawb` : null,
        tracking_live: `/jobs/${job.id}/tracking/live`,
        live_flight_lookup: "/track/live/flight?q=",
        live_vessel_lookup: "/track/live/vessel?q=",
        container_status_options: `/jobs/container-statuses`,
        gpum: `/jobs/${job.id}/gpum`,
        handoff: `/jobs/${job.id}/detail/handoff`,
        cancel: `/jobs/${job.id}/cancel`,
        copy: `/jobs/${job.id}/copy`,
        switch_bl: `/jobs/${job.id}/documents/switch-bl`,
        bills_of_lading: `/jobs/${job.id}/bills-of-lading`,
        air_waybills: isAir ? `/jobs/${job.id}/air-waybills` : null,
        awb: isAir ? `/jobs/${job.id}/air-waybills` : null,
        ...(isAir
          ? {
              awb_draft_preview: `/jobs/${job.id}/awb-draft/preview`,
              hawb_draft_preview: `/jobs/${job.id}/hawb-draft/preview`,
              hawb_draft_generate: `/jobs/${job.id}/hawb-draft/generate`,
              mawb_draft_preview: `/jobs/${job.id}/mawb-draft/preview`,
              mawb_draft_generate: `/jobs/${job.id}/mawb-draft/generate`,
            }
          : {}),
        tracking: `/jobs/${job.id}/tracking`,
        tracking_public: job.tracking_token
          ? `/track?ref=${encodeURIComponent(job.tracking_token)}`
          : null,
        docs_upload: `/jobs/${job.id}/documents/upload`,
        ops_attachments: `/ops/JOB/${job.id}/attachments`,
        ops_history: `/ops/JOB/${job.id}/history`,
        ops_continuum: opsContinuumPathHints("JOB", job.id),
        booking_form: this.bookingFormPathHints(job.job_type, job.id),
        acknowledgement: `/jobs/${job.id}/detail/acknowledgement`,
        acknowledgement_send: `/jobs/${job.id}/acknowledgement/send`,
        acknowledgement_receive: `/jobs/${job.id}/acknowledgement/receive`,
        acknowledgement_generate_pdf: `/jobs/${job.id}/acknowledgement/generate-pdf`,
        job_not_invoiced_do: `/operations/job-not-invoiced-do`,
        job_finance_report: `/operations/job-finance-report`,
        routing_push_to_subjobs: `/jobs/${job.id}/routing-legs/push-to-subjobs`,
        containers_sync_from_sub_jobs: `/jobs/${job.id}/containers/sync-from-sub-jobs`,
        containers_push_to_sub_jobs: `/jobs/${job.id}/containers/push-to-sub-jobs`,
        email_recipients_suggest: `/jobs/${job.id}/email-recipients/suggest`,
        closed_overrides: `/jobs/${job.id}/closed-overrides`,
        references: `/jobs/${job.id}/references`,
        favourite_toggle: `/favourites/toggle`,
        edi_types: `/jobs/${job.id}/edi/types`,
        edi_generate: `/jobs/${job.id}/edi/generate`,
        edi_submissions: `/jobs/${job.id}/edi/submissions`,
      },
      ...opsContinuumActions(),
    };
  }

  private bookingFormPathHints(jobType: JobType, jobId: string) {
    const modeMap: Partial<Record<JobType, string>> = {
      SEA_FCL_EXPORT: "sea-fcl",
      SEA_FCL_IMPORT: "sea-fcl",
      SEA_LCL_EXPORT: "sea-lcl",
      SEA_LCL_IMPORT: "sea-lcl",
      LAND: "land",
      ROAD_FREIGHT: "road-freight",
      COURIER: "courier",
      CUSTOMS_CLEARANCE: "customs-clearance",
      WAREHOUSE: "warehouse",
      AIR_EXPORT: "air",
      AIR_IMPORT: "air",
    };
    const mode = modeMap[jobType];
    if (!mode) return { get: null as string | null };
    if (mode === "air") {
      return {
        get: `/jobs/${jobId}/air/compliance-form`,
        ops: `/jobs/${jobId}/air-booking-form`,
      };
    }
    return {
      get: `/jobs/${jobId}/${mode}/booking-form`,
      put: `/jobs/${jobId}/${mode}/booking-form`,
      complete: `/jobs/${jobId}/${mode}/booking-form/complete`,
    };
  }

  private async sectionSummaries(
    tenantId: string,
    job: Awaited<ReturnType<typeof this.loadJob>>,
  ) {
    const shipmentCount = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.shipment.count({
        where: { tenant_id: tenantId, job_id: job.id, deleted_at: null },
      }),
    );
    return {
      costing: { charge_count: job.charges.length },
      shipments: { count: shipmentCount },
      booking_form: this.bookingFormPathHints(job.job_type, job.id),
    };
  }

  private async resolveLinks(
    tenantId: string,
    job: Awaited<ReturnType<typeof this.loadJob>>,
  ) {
    let quotation: {
      id: string;
      quotation_number: string;
      path_hint: string;
    } | null = null;
    if (job.created_from_quote_id) {
      const q = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.quotation.findFirst({
          where: { id: job.created_from_quote_id!, tenant_id: tenantId },
          select: { id: true, quotation_number: true, source_enquiry_id: true },
        }),
      );
      if (q) {
        quotation = {
          id: q.id,
          quotation_number: q.quotation_number,
          path_hint: `/quotations/${q.id}/detail`,
        };
      }
    }

    const shipment = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.shipment.findFirst({
        where: { tenant_id: tenantId, job_id: job.id, deleted_at: null },
        select: { id: true, shipment_number: true, enquiry_id: true },
        orderBy: { created_at: "asc" },
      }),
    );

    let enquiry: { id: string; path_hint: string } | null = null;
    const enquiryId =
      shipment?.enquiry_id ??
      (quotation
        ? (
            await this.prisma.runWithTenant(tenantId, (tx) =>
              tx.quotation.findFirst({
                where: { id: quotation!.id },
                select: { source_enquiry_id: true },
              }),
            )
          )?.source_enquiry_id
        : null);
    if (enquiryId) {
      enquiry = {
        id: enquiryId,
        path_hint: `/crm/enquiries/${enquiryId}/detail`,
      };
    }

    return {
      enquiry,
      quotation,
      shipment: shipment
        ? {
            id: shipment.id,
            shipment_number: shipment.shipment_number,
            path_hint: `/shipments/${shipment.id}/detail`,
          }
        : null,
    };
  }

  /** Admin view of customer port-token form + containers. */
  async getPortToken(tenantId: string, jobId: string) {
    await this.loadJob(tenantId, jobId);
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const detail = await tx.nvoccJobDetail.findFirst({
        where: { job_id: jobId, tenant_id: tenantId, deleted_at: null },
      });
      const containers = await tx.jobContainer.findMany({
        where: {
          tenant_id: tenantId,
          job_id: jobId,
          deleted_at: null,
          container_number: { not: null },
        },
        select: {
          id: true,
          container_number: true,
          status: true,
          container_kind: true,
        },
        orderBy: [{ line_no: "asc" }, { created_at: "asc" }],
      });
      return {
        success: true,
        data: {
          port_gate_token: detail?.port_gate_token ?? null,
          port_token_obtained_at: detail?.port_token_obtained_at ?? null,
          port_token_form: detail?.port_token_form ?? null,
          workflow_stage: detail?.workflow_stage ?? null,
          containers,
        },
      };
    });
  }

  /** Admin can record/issue port token if customer did not. */
  async confirmPortToken(
    tenantId: string,
    jobId: string,
    actorId: string,
    dto: {
      bl_number: string;
      container_number: string;
      date: string;
      delivery_location: string;
      receiver_name: string;
      receiver_contact: string;
      port_gate_token?: string;
    },
  ) {
    await this.loadJob(tenantId, jobId);
    const { randomBytes } = await import("crypto");
    const formDate = new Date(dto.date);
    if (Number.isNaN(formDate.getTime())) {
      throw new BadRequestException("Invalid date");
    }
    const port_token_form = {
      bl_number: dto.bl_number.trim(),
      container_number: dto.container_number.trim().toUpperCase(),
      date: formDate.toISOString().slice(0, 10),
      delivery_location: dto.delivery_location.trim(),
      receiver_name: dto.receiver_name.trim(),
      receiver_contact: dto.receiver_contact.trim(),
      submitted_at: new Date().toISOString(),
      submitted_by: "STAFF",
    };

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      let detail = await tx.nvoccJobDetail.findFirst({
        where: { job_id: jobId, tenant_id: tenantId, deleted_at: null },
      });
      if (!detail) {
        detail = await tx.nvoccJobDetail.create({
          data: {
            tenant_id: tenantId,
            job_id: jobId,
            created_by: actorId,
            updated_by: actorId,
          },
        });
      }
      const token =
        dto.port_gate_token?.trim() ||
        detail.port_gate_token ||
        randomBytes(16).toString("hex");
      const updated = await tx.nvoccJobDetail.update({
        where: { id: detail.id },
        data: {
          port_gate_token: token,
          port_token_obtained_at: new Date(),
          port_token_form: port_token_form as Prisma.InputJsonValue,
          workflow_stage: "PORT_TOKEN",
          stage_changed_at: new Date(),
          updated_by: actorId,
        },
      });
      await tx.job.update({
        where: { id: jobId },
        data: {
          primary_container_number: port_token_form.container_number,
          updated_by: actorId,
        },
      });
      return {
        success: true,
        data: {
          port_gate_token: updated.port_gate_token,
          port_token_obtained_at: updated.port_token_obtained_at,
          port_token_form,
        },
        message: "Port token recorded by admin",
      };
    });
  }

  /** Job finance ledger: CN/DN (and invoices) linked to this job. */
  async getJobLedger(tenantId: string, jobId: string) {
    await this.loadJob(tenantId, jobId);
    const rows = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.invoice.findMany({
        where: {
          tenant_id: tenantId,
          job_id: jobId,
          deleted_at: null,
          invoice_type: {
            in: [
              "CREDIT_NOTE",
              "DEBIT_NOTE",
              "CUSTOMER_INVOICE",
              "PURCHASE_INVOICE",
            ],
          },
        },
        orderBy: { created_at: "desc" },
        select: {
          id: true,
          invoice_number: true,
          invoice_type: true,
          status: true,
          party_id: true,
          currency_code: true,
          subtotal: true,
          tax_amount: true,
          total_amount: true,
          balance_due: true,
          amount_paid: true,
          credited_invoice_id: true,
          remarks: true,
          invoice_date: true,
          created_at: true,
        },
      }),
    );
    return {
      success: true,
      data: {
        job_id: jobId,
        entries: rows,
        customer_invoices: rows.filter(
          (r) => r.invoice_type === "CUSTOMER_INVOICE",
        ),
        purchase_invoices: rows.filter(
          (r) => r.invoice_type === "PURCHASE_INVOICE",
        ),
        credit_notes: rows.filter((r) => r.invoice_type === "CREDIT_NOTE"),
        debit_notes: rows.filter((r) => r.invoice_type === "DEBIT_NOTE"),
      },
    };
  }

}
