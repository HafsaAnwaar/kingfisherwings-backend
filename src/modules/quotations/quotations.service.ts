import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from "@nestjs/common";
import {
  Prisma,
  Quotation,
  QuotationStatus,
  JobType,
  QuotationPdfMode,
  UserRole,
} from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { NumberGeneratorService } from "../organization/number-formats/number-generator.service";
import { TariffsService } from "./tariffs/tariffs.service";
import { seedJobTypeExtras } from "../jobs/utils/job-type-seed.util";
import { mintTrackingToken } from "../jobs/utils/tracking-token.util";

import { CargoPackageDto } from "../../common/dto/cargo-package.dto";
import {
  cbmFromMeters,
  resolveCargoPackage,
  sumPackageCbm,
  totalPieces,
} from "../../common/utils/cargo-dimensions.util";
import { resolveDashboardPeriod } from "../../common/utils/dashboard-period.util";
import { CreateQuotationDto, UpdateQuotationDto } from "./dto/quotation.dto";
import {
  CreateQuotationLineDto,
  UpdateQuotationLineDto,
} from "./dto/quotation-line.dto";
import { QuotationQueryDto } from "./dto/quotation-query.dto";
import { QuotationAnalyticsQueryDto } from "./dto/quotation-analytics-query.dto";
import { CreateOnlineQuoteDto } from "./dto/online-quote.dto";
import { MarkLostDto, ApprovalDecisionDto } from "./dto/quotation-actions.dto";
import { QuotationNegotiationService } from "./quotation-negotiation.service";
import {
  applyTotalToRevenueLines,
  buildLineSnapshots,
  buildNegotiationPricingView,
} from "./quotation-negotiation-pricing.util";
import { ReviseAndSendDto } from "./dto/quotation-actions.dto";
import {
  GenerateQuotationPdfDto,
  SendQuotationEmailDto,
} from "./dto/quotation-pdf.dto";
import { isOpsOnlyActor } from "../../common/utils/conversion-visibility.util";
import {
  assertJobTypeAccess,
  jobTypeInFilter,
} from "../../common/utils/job-type-access.util";
import { writableJobTypeWizard } from "../../common/utils/writable-job-type-wizard.util";
import { DocumentGenerationService } from "../../shared/queue/document-generation.service";
import { PortalService } from "../portal/portal.service";
import { PortsService } from "../masters/ports/ports.service";
import { EmailService } from "../../shared/email/email.service";
import { StorageService } from "../../shared/storage/storage.service";
import { NotificationEmitterService } from "../notifications/notification-emitter.service";
import {
  lineTotal,
  MasterLabelService,
  sumLineTotals,
} from "../masters/master-label.service";
import { BookingFormGateService } from "../../common/services/booking-form-gate.service";
import { resolveClientPdfBuffer } from "../../common/utils/client-pdf.util";
import { ShipmentsService } from "../shipments/shipments.service";
import { JobCostingService } from "../jobs/job-costing.service";
import { QuotationBookingFormService } from "../jobs/booking-forms/quotation-booking-form.service";
import { renderBrandedEmail } from "../../shared/email/branded-email.template";

/** Maps a job type to the short code used inside the quotation number, e.g. KFW/AE/06/26/00136. */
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

const EDITABLE_STATUSES: QuotationStatus[] = ["DRAFT", "REJECTED"];

const ARCHIVABLE_STATUSES: QuotationStatus[] = [
  "SENT",
  "APPROVED",
  "DISAPPROVED",
  "EXPIRED",
  "CONVERTED",
  "INTERNALLY_APPROVED",
];

const EXPIRABLE_STATUSES: QuotationStatus[] = [
  "SENT",
  "INTERNALLY_APPROVED",
  "DRAFT",
  "SUBMITTED",
];

import {
  CUSTOMER_OUTCOME_ALLOWED,
  VERIFY_ALLOWED,
  quotationActionFlags,
} from "./quotation-action-flags";

@Injectable()
export class QuotationsService {
  private readonly logger = new Logger(QuotationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly numberGenerator: NumberGeneratorService,
    private readonly tariffsService: TariffsService,
    private readonly documentGeneration: DocumentGenerationService,
    private readonly emailService: EmailService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationEmitterService,
    private readonly negotiation: QuotationNegotiationService,
    private readonly masterLabels: MasterLabelService,
    private readonly bookingFormGate: BookingFormGateService,
    private readonly shipments: ShipmentsService,
    private readonly ports: PortsService,
    @Inject(forwardRef(() => JobCostingService))
    private readonly jobCosting: JobCostingService,
    @Inject(forwardRef(() => PortalService))
    private readonly portal: PortalService,
    @Inject(forwardRef(() => QuotationBookingFormService))
    private readonly quotationBookingForms: QuotationBookingFormService,
  ) {}

  // ============================================================
  // CREATE
  // ============================================================

  createWizardMetadata(permissions: string[] = []) {
    const { services, writable_job_types } = writableJobTypeWizard(permissions);
    return {
      success: true,
      data: { services, writable_job_types },
    };
  }

  async create(
    tenantId: string,
    dto: CreateQuotationDto,
    actorId?: string,
    permissions?: string[],
  ): Promise<Quotation> {
    assertJobTypeAccess(permissions, dto.job_type, "write");
    await this.assertPartyExists(tenantId, dto.customer_id, "Customer");
    await this.assertPartyExists(tenantId, dto.carrier_id, "Carrier");
    await this.assertCompanyExists(tenantId, dto.company_id);
    await this.assertBranchExists(tenantId, dto.branch_id);
    await this.assertDepartmentExists(tenantId, dto.department_id);
    const originPortId = await this.resolveOriginPortId(tenantId, dto, actorId);
    const destPortId = await this.resolveDestPortId(tenantId, dto, actorId);
    await this.assertPortExists(tenantId, originPortId, "Origin port");
    await this.assertPortExists(tenantId, destPortId, "Destination port");

    const branchCode = await this.resolveBranchCode(tenantId, dto.branch_id);
    const quotationNumber = await this.numberGenerator.generate(
      tenantId,
      "QUOTATION",
      {
        extraSegment: JOB_TYPE_CODE[dto.job_type],
        branchCode,
      },
    );

    const cargo = this.resolveQuotationCargo(dto);

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const created = await tx.quotation.create({
        data: {
          tenant_id: tenantId,
          company_id: dto.company_id,
          quotation_number: quotationNumber,
          status: "DRAFT",
          job_type: dto.job_type,
          customer_id: dto.customer_id,
          salesperson_id: dto.salesperson_id,
          branch_id: dto.branch_id,
          department_id: dto.department_id,
          carrier_id: dto.carrier_id,
          origin_port_id: originPortId,
          dest_port_id: destPortId,
          por_port_id: dto.por_port_id,
          pof_port_id: dto.pof_port_id,
          place_of_receipt: dto.place_of_receipt,
          place_of_delivery: dto.place_of_delivery,
          etd: dto.etd ? new Date(dto.etd) : undefined,
          eta: dto.eta ? new Date(dto.eta) : undefined,
          vessel_name: dto.vessel_name,
          voyage_number: dto.voyage_number,
          quotation_date: dto.quotation_date
            ? new Date(dto.quotation_date)
            : new Date(),
          customer_address: dto.customer_address,
          frequency: dto.frequency,
          freight_payment_type: dto.freight_payment_type,
          marks_numbers: dto.marks_numbers,
          source_enquiry_id: dto.source_enquiry_id,
          shipper_id: dto.shipper_id,
          consignee_id: dto.consignee_id,
          incoterm: dto.incoterm,
          commodity: dto.commodity,
          hs_code: dto.hs_code,
          gross_weight: dto.gross_weight,
          chargeable_weight: dto.chargeable_weight,
          volume_cbm: cargo.volume_cbm,
          pieces: cargo.pieces ?? dto.pieces,
          container_type_id: dto.container_type_id,
          container_count: dto.container_count,
          is_dg: dto.is_dg ?? false,
          dg_class: dto.dg_class,
          special_requirements: dto.special_requirements,
          carrier_preference: dto.carrier_preference,
          transit_time_days: dto.transit_time_days,
          routing_notes: dto.routing_notes,
          remarks: dto.remarks,
          internal_notes: dto.internal_notes,
          terms_and_conditions: dto.terms_and_conditions,
          valid_from: dto.valid_from ? new Date(dto.valid_from) : undefined,
          valid_until: dto.valid_until ? new Date(dto.valid_until) : undefined,
          currency_code: dto.currency_code,
          exchange_rate: dto.exchange_rate ?? 1,
          discount_percent: dto.discount_percent,
          discount_amount: dto.discount_amount,
          source: dto.source,
          created_by: actorId,
          updated_by: actorId,
        },
      });

      await this.replaceCargoPackages(tx, tenantId, created.id, cargo.packages);
      return created;
    });
  }

  // ============================================================
  // READ
  // ============================================================

  private buildListWhere(
    tenantId: string,
    query: QuotationQueryDto,
    opts?: {
      restrictToConvertedCustomers?: boolean;
      convertedCustomerIds?: string[];
      permissions?: string[] | null;
    },
  ): Prisma.QuotationWhereInput {
    const where: Prisma.QuotationWhereInput = {
      tenant_id: tenantId,
      deleted_at: null,
    };

    if (query.status) where.status = query.status;
    const scoped = jobTypeInFilter(opts?.permissions);
    if (query.job_type) {
      if (scoped && !scoped.in.includes(query.job_type)) {
        where.job_type = { in: [] };
      } else {
        where.job_type = query.job_type;
      }
    } else if (scoped) {
      where.job_type = scoped;
    }
    if (query.customer_id) where.customer_id = query.customer_id;
    if (query.salesperson_id) where.salesperson_id = query.salesperson_id;
    if (query.branch_id) where.branch_id = query.branch_id;
    if (query.company_id) where.company_id = query.company_id;
    if (query.department_id) where.department_id = query.department_id;
    if (query.carrier_id) where.carrier_id = query.carrier_id;
    if (query.origin_port_id) where.origin_port_id = query.origin_port_id;
    if (query.dest_port_id) where.dest_port_id = query.dest_port_id;
    if (query.container_type_id)
      where.container_type_id = query.container_type_id;
    if (query.incoterm) where.incoterm = query.incoterm;
    if (query.created_by) where.created_by = query.created_by;

    if (query.from_date || query.to_date) {
      where.created_at = {
        ...(query.from_date ? { gte: new Date(query.from_date) } : {}),
        ...(query.to_date ? { lte: new Date(query.to_date) } : {}),
      };
    }

    if (query.search) {
      where.OR = [
        { quotation_number: { contains: query.search, mode: "insensitive" } },
        { commodity: { contains: query.search, mode: "insensitive" } },
      ];
    }

    if (opts?.restrictToConvertedCustomers) {
      const ids = opts.convertedCustomerIds ?? [];
      where.customer_id = query.customer_id
        ? ids.includes(query.customer_id)
          ? query.customer_id
          : { in: [] }
        : { in: ids };
    }

    return where;
  }

  private async loadConvertedCustomerIds(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<string[]> {
    const rows = await tx.quotation.findMany({
      where: {
        tenant_id: tenantId,
        status: "CONVERTED",
        deleted_at: null,
      },
      distinct: ["customer_id"],
      select: { customer_id: true },
    });
    return rows.map((r) => r.customer_id);
  }

  private async assertOpsMayViewCustomer(
    tx: Prisma.TransactionClient,
    tenantId: string,
    customerId: string,
    actor?: { role?: string | null; permissions?: string[] | null },
  ) {
    if (!actor || !isOpsOnlyActor(actor)) return;
    const converted = await tx.quotation.count({
      where: {
        tenant_id: tenantId,
        customer_id: customerId,
        status: "CONVERTED",
        deleted_at: null,
      },
    });
    if (converted === 0) {
      throw new ForbiddenException(
        "Quotations for this customer are Sales-only until a quotation is converted to a job.",
      );
    }
  }

  async findAll(
    tenantId: string,
    query: QuotationQueryDto,
    actor?: { role?: string | null; permissions?: string[] | null },
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const opsOnly = actor ? isOpsOnlyActor(actor) : false;
      const convertedCustomerIds = opsOnly
        ? await this.loadConvertedCustomerIds(tx, tenantId)
        : undefined;
      const where = this.buildListWhere(tenantId, query, {
        restrictToConvertedCustomers: opsOnly,
        convertedCustomerIds,
        permissions: actor?.permissions,
      });

      const [data, total] = await Promise.all([
        tx.quotation.findMany({
          where,
          skip: (query.page - 1) * query.limit,
          take: query.limit,
          orderBy: { created_at: query.order },
        }),
        tx.quotation.count({ where }),
      ]);

      return {
        data: await this.masterLabels.enrichRows(tenantId, data, tx),
        meta: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit) || 1,
        },
      };
    });
  }

  /**
   * "All Quotations Chargewise" report — same filters as findAll(), but
   * returns each quotation with its full charge-line breakdown instead
   * of just the header.
   */
  async findAllChargewise(
    tenantId: string,
    query: QuotationQueryDto,
    actor?: { role?: string | null; permissions?: string[] | null },
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const opsOnly = actor ? isOpsOnlyActor(actor) : false;
      const convertedCustomerIds = opsOnly
        ? await this.loadConvertedCustomerIds(tx, tenantId)
        : undefined;
      const where = this.buildListWhere(tenantId, query, {
        restrictToConvertedCustomers: opsOnly,
        convertedCustomerIds,
        permissions: actor?.permissions,
      });

      const [data, total] = await Promise.all([
        tx.quotation.findMany({
          where,
          skip: (query.page - 1) * query.limit,
          take: query.limit,
          orderBy: { created_at: query.order },
          include: { lines: { orderBy: { sort_order: "asc" } } },
        }),
        tx.quotation.count({ where }),
      ]);

      return {
        data: await this.masterLabels.enrichRows(tenantId, data, tx),
        meta: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit) || 1,
        },
      };
    });
  }

  async getRevisions(tenantId: string, id: string) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await tx.quotation.findFirst({
        where: { id, tenant_id: tenantId, deleted_at: null },
      });

      if (!quotation) {
        throw new NotFoundException("Quotation not found.");
      }

      const rootId = quotation.parent_quotation_id ?? quotation.id;

      return tx.quotation.findMany({
        where: {
          tenant_id: tenantId,
          deleted_at: null,
          OR: [{ id: rootId }, { parent_quotation_id: rootId }],
        },
        orderBy: { version: "asc" },
        select: {
          id: true,
          quotation_number: true,
          version: true,
          status: true,
          parent_quotation_id: true,
          revenue_total: true,
          gp_amount: true,
          gp_percent: true,
          created_at: true,
          created_by: true,
          submitted_at: true,
          sent_at: true,
          won_at: true,
          lost_at: true,
          lost_reason: true,
        },
      });
    });
  }

  async findOne(
    tenantId: string,
    id: string,
    actor?: { role?: string | null; permissions?: string[] | null },
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await tx.quotation.findFirst({
        where: { id, tenant_id: tenantId, deleted_at: null },
        include: {
          lines: { orderBy: { sort_order: "asc" } },
          packages: { orderBy: { sort_order: "asc" } },
          status_history: { orderBy: { created_at: "asc" } },
          approvals: { orderBy: { level: "asc" } },
        },
      });

      if (!quotation) {
        throw new NotFoundException("Quotation not found.");
      }

      assertJobTypeAccess(actor?.permissions, quotation.job_type, "see");

      await this.assertOpsMayViewCustomer(
        tx,
        tenantId,
        quotation.customer_id,
        actor,
      );

      const [parties, ports, containerTypes, chargeCodes, taxRates] =
        await Promise.all([
          this.masterLabels.resolvePartiesWithPrimaryContact(
            tenantId,
            [quotation.customer_id],
            tx,
          ),
          this.masterLabels.resolvePorts(
            tenantId,
            [quotation.origin_port_id, quotation.dest_port_id],
            tx,
          ),
          this.masterLabels.resolveContainerTypes(
            tenantId,
            [quotation.container_type_id],
            tx,
          ),
          this.masterLabels.resolveChargeCodes(
            tenantId,
            quotation.lines.map((l) => l.charge_code_id),
            tx,
          ),
          this.masterLabels.resolveTaxRates(
            tenantId,
            quotation.lines.map((l) => l.tax_rate_id),
            tx,
          ),
        ]);

      const customer = parties.get(quotation.customer_id);
      const originPort = quotation.origin_port_id
        ? ports.get(quotation.origin_port_id)
        : undefined;
      const destPort = quotation.dest_port_id
        ? ports.get(quotation.dest_port_id)
        : undefined;
      const containerType = quotation.container_type_id
        ? containerTypes.get(quotation.container_type_id)
        : undefined;

      const snapshot = quotation.portal_estimate_snapshot;
      const lines = quotation.lines.map((line) => {
        const charge = chargeCodes.get(line.charge_code_id);
        const tax = line.tax_rate_id
          ? taxRates.get(line.tax_rate_id)
          : undefined;
        const pricing_source =
          snapshot && typeof snapshot === "object"
            ? (() => {
                const snapLines = (
                  snapshot as { lines?: Array<Record<string, unknown>> }
                ).lines;
                if (!Array.isArray(snapLines)) return null;
                const match = snapLines.find(
                  (l) =>
                    l.charge_code_id === line.charge_code_id ||
                    (charge?.code &&
                      String(l.code ?? "").toUpperCase() ===
                        charge.code.toUpperCase()),
                );
                return match?.source ? String(match.source) : null;
              })()
            : null;
        return {
          ...line,
          charge_code: charge?.code ?? null,
          charge_code_name: charge?.name ?? null,
          unit: line.unit ?? charge?.unit ?? null,
          tax_percent: tax?.rate ?? null,
          tax_amount: line.tax_amount,
          line_total: lineTotal(line.amount, line.tax_amount),
          pricing_source,
        };
      });

      const totals = sumLineTotals(lines, true);

      const statusActorIds = [
        ...new Set(
          quotation.status_history
            .map((h) => h.changed_by)
            .filter(Boolean) as string[],
        ),
      ];
      const statusActors =
        statusActorIds.length === 0
          ? []
          : await tx.user.findMany({
              where: { id: { in: statusActorIds }, tenant_id: tenantId },
              select: {
                id: true,
                first_name: true,
                last_name: true,
                email: true,
              },
            });
      const statusNameById = new Map(
        statusActors.map((u) => [
          u.id,
          [u.first_name, u.last_name].filter(Boolean).join(" ").trim() ||
            u.email,
        ]),
      );
      const status_history = quotation.status_history.map((h) => ({
        ...h,
        changed_by_name: h.changed_by
          ? (statusNameById.get(h.changed_by) ?? null)
          : null,
        actor: h.changed_by
          ? {
              id: h.changed_by,
              name: statusNameById.get(h.changed_by) ?? null,
            }
          : null,
      }));

      return {
        ...quotation,
        status_history,
        portal_estimate_snapshot: snapshot ?? null,
        portal_costing: snapshot
          ? {
              estimate_snapshot: snapshot,
              has_customer_proposed_lines: Array.isArray(
                (snapshot as { lines?: unknown[] }).lines,
              )
                ? ((snapshot as { lines: Array<{ source?: string }> }).lines.some(
                    (l) => l.source === "CUSTOMER_PROPOSED",
                  ) ?? false)
                : false,
            }
          : null,
        customer_name: customer?.name ?? null,
        contact_name: customer?.primary_contact?.name ?? null,
        contact_email: customer?.primary_contact?.email ?? null,
        contact_phone: customer?.primary_contact?.phone ?? null,
        customer: customer ?? null,
        origin_port_code: originPort?.code ?? null,
        origin_port_name: originPort?.name ?? null,
        origin_port: originPort ?? null,
        dest_port_code: destPort?.code ?? null,
        dest_port_name: destPort?.name ?? null,
        dest_port: destPort ?? null,
        container_type_code: containerType?.code ?? null,
        container_type_name: containerType?.name ?? null,
        lines,
        subtotal: totals.subtotal,
        tax_total: totals.tax_total,
        total_amount: totals.total_amount,
        negotiation_pricing: buildNegotiationPricingView(quotation),
        actions: quotationActionFlags(quotation.status, {
          has_pdf: !!(
            quotation.customer_pdf_url ||
            quotation.customer_pdf_s3_key ||
            quotation.internal_pdf_url ||
            quotation.internal_pdf_s3_key
          ),
          job_type: quotation.job_type,
        }),
        ...this.masterLabels.displayOverlay(
          await this.masterLabels.resolveDisplayMaps(
            tenantId,
            {
              company_ids: [quotation.company_id],
              branch_ids: [quotation.branch_id],
              department_ids: [quotation.department_id],
              user_ids: [quotation.salesperson_id],
              party_ids: [
                quotation.shipper_id,
                quotation.consignee_id,
                quotation.carrier_id,
              ],
              port_ids: [quotation.por_port_id, quotation.pof_port_id],
            },
            tx,
          ),
          {
            company_id: quotation.company_id,
            branch_id: quotation.branch_id,
            department_id: quotation.department_id,
            salesperson_id: quotation.salesperson_id,
            shipper_id: quotation.shipper_id,
            consignee_id: quotation.consignee_id,
            carrier_id: quotation.carrier_id,
            por_port_id: quotation.por_port_id,
            pof_port_id: quotation.pof_port_id,
          },
        ),
      };
    });
  }

  // ============================================================
  // UPDATE (header) — only while DRAFT or REJECTED (resubmittable)
  // ============================================================

  async update(
    tenantId: string,
    id: string,
    dto: UpdateQuotationDto,
    actorId?: string,
    permissions?: string[],
  ): Promise<Quotation> {
    await this.assertCompanyExists(tenantId, dto.company_id);
    await this.assertBranchExists(tenantId, dto.branch_id);
    await this.assertDepartmentExists(tenantId, dto.department_id);
    const originPortId = await this.resolveOriginPortId(tenantId, dto, actorId);
    const destPortId = await this.resolveDestPortId(tenantId, dto, actorId);
    await this.assertPortExists(tenantId, originPortId, "Origin port");
    await this.assertPortExists(tenantId, destPortId, "Destination port");

    if (dto.customer_id) {
      await this.assertPartyExists(tenantId, dto.customer_id, "Customer");
    }

    if (dto.carrier_id) {
      await this.assertPartyExists(tenantId, dto.carrier_id, "Carrier");
    }

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const existing = await this.getOrThrow(tx, tenantId, id);
      this.assertEditable(existing);
      assertJobTypeAccess(permissions, existing.job_type, "write");
      if (dto.job_type) {
        assertJobTypeAccess(permissions, dto.job_type, "write");
      }

      const {
        valid_until,
        valid_from,
        packages,
        length_m,
        width_m,
        height_m,
        volume_cbm: _ignoredVolume,
        create_origin_port: _co,
        create_dest_port: _cd,
        ...rest
      } = dto;
      const cargo = this.resolveQuotationCargo(dto);

      const updated = await tx.quotation.update({
        where: { id },
        data: {
          ...rest,
          ...(originPortId !== undefined
            ? { origin_port_id: originPortId }
            : {}),
          ...(destPortId !== undefined ? { dest_port_id: destPortId } : {}),
          ...(valid_from ? { valid_from: new Date(valid_from) } : {}),
          ...(valid_until ? { valid_until: new Date(valid_until) } : {}),
          ...(cargo.volume_cbm != null ? { volume_cbm: cargo.volume_cbm } : {}),
          ...(cargo.pieces != null ? { pieces: cargo.pieces } : {}),
          updated_by: actorId,
        },
      });

      if (packages?.length || (length_m && width_m && height_m)) {
        await this.replaceCargoPackages(tx, tenantId, id, cargo.packages);
      }

      return updated;
    });
  }

  async softDelete(
    tenantId: string,
    id: string,
    actorId?: string,
  ): Promise<void> {
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      const existing = await this.getOrThrow(tx, tenantId, id);

      if (existing.status !== "DRAFT") {
        throw new BadRequestException("Only DRAFT quotations can be deleted.");
      }

      await tx.quotation.update({
        where: { id },
        data: { deleted_at: new Date(), updated_by: actorId },
      });
    });
  }

  // ============================================================
  // CHARGE LINES — every mutation recalculates GP
  // ============================================================

  async addLine(
    tenantId: string,
    quotationId: string,
    dto: CreateQuotationLineDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, quotationId);
      this.assertEditable(quotation);

      await this.assertChargeCodeExists(tx, tenantId, dto.charge_code_id);
      const taxAmount = await this.computeTax(tx, tenantId, dto);

      const quantity = dto.quantity ?? 1;
      const exchangeRate = dto.exchange_rate ?? 1;
      const amount = quantity * dto.unit_price;
      const amountBase = amount * exchangeRate;

      const line = await tx.quotationLine.create({
        data: {
          tenant_id: tenantId,
          quotation_id: quotationId,
          charge_code_id: dto.charge_code_id,
          description: dto.description,
          unit: dto.unit,
          quantity,
          unit_price: dto.unit_price,
          currency_code: dto.currency_code,
          exchange_rate: exchangeRate,
          amount,
          amount_base_currency: amountBase,
          tax_rate_id: dto.tax_rate_id,
          tax_amount: taxAmount,
          is_cost: dto.is_cost ?? false,
          supplier_id: dto.supplier_id,
          sort_order: dto.sort_order ?? 0,
          created_by: actorId,
          updated_by: actorId,
        },
      });

      await this.recalculateTotals(tx, tenantId, quotationId);

      return line;
    });
  }

  /**
   * Auto-populates a charge line from the best-matching active Tariff
   * for this quotation's lane/service type/container type/customer —
   * the "Online Tariff Master" auto-populate feature. Orchestrates
   * existing top-level methods (each manages its own transaction)
   * rather than nesting calls inside one, for the same reason
   * duplicate()/convertToJob() do — TariffsService.findMatch() and
   * addLine() each open their own transaction internally.
   */
  async applyTariff(tenantId: string, quotationId: string, actorId?: string) {
    const quotation = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.quotation.findFirst({
        where: { id: quotationId, tenant_id: tenantId, deleted_at: null },
      }),
    );

    if (!quotation) {
      throw new NotFoundException("Quotation not found.");
    }

    const tariff = await this.tariffsService.findMatch(tenantId, {
      serviceType: quotation.job_type,
      originPortId: quotation.origin_port_id ?? undefined,
      destPortId: quotation.dest_port_id ?? undefined,
      containerTypeId: quotation.container_type_id ?? undefined,
      customerId: quotation.customer_id,
    });

    if (!tariff) {
      throw new NotFoundException(
        "No matching tariff found for this quotation's lane and service type.",
      );
    }

    const chargeCode = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.chargeCode.findFirst({
        where: {
          id: tariff.charge_code_id,
          tenant_id: tenantId,
          deleted_at: null,
        },
      }),
    );

    return this.addLine(
      tenantId,
      quotationId,
      {
        charge_code_id: tariff.charge_code_id,
        description: chargeCode?.description ?? "Tariff charge",
        unit: tariff.unit ?? undefined,
        quantity: 1,
        unit_price: Number(tariff.sale_rate),
        currency_code: tariff.currency_code,
      },
      actorId,
    );
  }

  async updateLine(
    tenantId: string,
    quotationId: string,
    lineId: string,
    dto: UpdateQuotationLineDto,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, quotationId);
      this.assertEditable(quotation);

      const existingLine = await tx.quotationLine.findFirst({
        where: { id: lineId, quotation_id: quotationId, tenant_id: tenantId },
      });

      if (!existingLine) {
        throw new NotFoundException("Charge line not found.");
      }

      if (dto.charge_code_id) {
        await this.assertChargeCodeExists(tx, tenantId, dto.charge_code_id);
      }

      const quantity = dto.quantity ?? Number(existingLine.quantity);
      const unitPrice = dto.unit_price ?? Number(existingLine.unit_price);
      const exchangeRate =
        dto.exchange_rate ?? Number(existingLine.exchange_rate);
      const amount = quantity * unitPrice;
      const amountBase = amount * exchangeRate;
      const taxAmount =
        dto.tax_rate_id !== undefined
          ? await this.computeTax(tx, tenantId, {
              ...dto,
              unit_price: unitPrice,
              quantity,
            })
          : Number(existingLine.tax_amount);

      const line = await tx.quotationLine.update({
        where: { id: lineId },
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

      await this.recalculateTotals(tx, tenantId, quotationId);

      return line;
    });
  }

  async removeLine(
    tenantId: string,
    quotationId: string,
    lineId: string,
  ): Promise<void> {
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, quotationId);
      this.assertEditable(quotation);

      const existingLine = await tx.quotationLine.findFirst({
        where: { id: lineId, quotation_id: quotationId, tenant_id: tenantId },
      });

      if (!existingLine) {
        throw new NotFoundException("Charge line not found.");
      }

      await tx.quotationLine.delete({ where: { id: lineId } });
      await this.recalculateTotals(tx, tenantId, quotationId);
    });
  }

  // ============================================================
  // ARCHIVE & EXPIRY
  // ============================================================

  async archive(tenantId: string, id: string, actorId?: string): Promise<void> {
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, id);

      if (!ARCHIVABLE_STATUSES.includes(quotation.status)) {
        throw new BadRequestException(
          `Only closed quotations (${ARCHIVABLE_STATUSES.join(", ")}) can be archived.`,
        );
      }

      await tx.quotation.update({
        where: { id },
        data: { deleted_at: new Date(), updated_by: actorId },
      });
    });
  }

  async expire(
    tenantId: string,
    id: string,
    actorId?: string,
  ): Promise<Quotation> {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, id);

      if (!EXPIRABLE_STATUSES.includes(quotation.status)) {
        throw new BadRequestException(
          `Cannot expire a quotation in ${quotation.status} status.`,
        );
      }

      if (quotation.valid_until && quotation.valid_until > new Date()) {
        throw new BadRequestException(
          "Quotation is still within its validity period.",
        );
      }

      const updated = await tx.quotation.update({
        where: { id },
        data: { status: "EXPIRED", updated_by: actorId },
      });

      await this.recordStatusChange(
        tx,
        tenantId,
        id,
        quotation.status,
        "EXPIRED",
        actorId,
        "Manually expired.",
      );

      return updated;
    });
  }

  /** Batch-expire all quotations past valid_until — intended for a daily cron. */
  async expireDue(
    tenantId: string,
    actorId?: string,
  ): Promise<{ expired: number }> {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const due = await tx.quotation.findMany({
        where: {
          tenant_id: tenantId,
          deleted_at: null,
          status: { in: EXPIRABLE_STATUSES },
          valid_until: { lt: new Date() },
        },
      });

      for (const quotation of due) {
        await tx.quotation.update({
          where: { id: quotation.id },
          data: { status: "EXPIRED", updated_by: actorId },
        });

        await this.recordStatusChange(
          tx,
          tenantId,
          quotation.id,
          quotation.status,
          "EXPIRED",
          actorId,
          "Auto-expired past valid_until.",
        );
      }

      return { expired: due.length };
    });
  }

  /** HTTP cron helper — expire across all active tenants. */
  async expireDueAllTenants(): Promise<{ tenants: number; expired: number }> {
    const tenants = await this.prisma.tenant.findMany({
      where: {
        status: { in: ["ACTIVE", "TRIAL"] },
        is_active: true,
        deleted_at: null,
      },
      select: { id: true },
    });

    let expired = 0;
    for (const tenant of tenants) {
      const result = await this.expireDue(tenant.id);
      expired += result.expired;
    }
    return { tenants: tenants.length, expired };
  }

  // ============================================================
  // PDF & EMAIL (Ch.7)
  // ============================================================

  async generatePdf(
    tenantId: string,
    quotationId: string,
    dto: GenerateQuotationPdfDto,
    actorId?: string,
    file?: Express.Multer.File,
  ) {
    const quotation = await this.findOne(tenantId, quotationId);
    const mode = dto.mode ?? QuotationPdfMode.CUSTOMER;
    const clientPdf = resolveClientPdfBuffer({
      file,
      pdf_base64: dto.pdf_base64,
    });

    if (clientPdf) {
      return this.storeClientPdf(
        tenantId,
        quotationId,
        quotation.quotation_number,
        mode,
        clientPdf,
        actorId,
      );
    }

    const task = await this.documentGeneration.enqueueQuotationPdf(
      tenantId,
      quotationId,
      mode,
      actorId,
      dto.layout_variant,
    );

    return {
      task_id: task.id,
      status: task.status,
      mode,
      message: "PDF generation queued.",
    };
  }

  /**
   * Persist a client-rendered KingFisher PDF for portal/email reuse.
   */
  async storeClientPdf(
    tenantId: string,
    quotationId: string,
    quotationNumber: string,
    mode: QuotationPdfMode,
    buffer: Buffer,
    actorId?: string,
  ) {
    const filename = `${quotationNumber}-${mode.toLowerCase()}.pdf`;
    const stored = await this.storage.saveBuffer(
      tenantId,
      buffer,
      filename,
      "application/pdf",
    );

    const pdfData =
      mode === QuotationPdfMode.CUSTOMER
        ? {
            customer_pdf_url: stored.fileUrl,
            customer_pdf_s3_key: stored.s3Key,
            customer_pdf_generated_at: new Date(),
          }
        : {
            internal_pdf_url: stored.fileUrl,
            internal_pdf_s3_key: stored.s3Key,
            internal_pdf_generated_at: new Date(),
          };

    await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.quotation.update({
        where: { id: quotationId },
        data: { ...pdfData, updated_by: actorId },
      }),
    );

    return {
      task_id: null,
      status: "COMPLETED" as const,
      mode,
      message: "Client PDF stored.",
      file_url: stored.fileUrl,
      s3_key: stored.s3Key,
      file_name: filename,
      file_size: stored.fileSize,
    };
  }

  async getPdfInfo(tenantId: string, quotationId: string) {
    const quotation = await this.findOne(tenantId, quotationId);

    const tasks = await this.documentGeneration.listTasks(tenantId, {
      quotationId,
    });

    return {
      quotation_id: quotationId,
      quotation_number: quotation.quotation_number,
      customer_pdf: quotation.customer_pdf_url
        ? {
            url: quotation.customer_pdf_url,
            generated_at: quotation.customer_pdf_generated_at,
          }
        : null,
      internal_pdf: quotation.internal_pdf_url
        ? {
            url: quotation.internal_pdf_url,
            generated_at: quotation.internal_pdf_generated_at,
          }
        : null,
      last_emailed_at: quotation.last_emailed_at,
      last_emailed_to: quotation.last_emailed_to,
      recent_tasks: tasks,
    };
  }

  async getPdfStatus(tenantId: string, quotationId: string) {
    await this.findOne(tenantId, quotationId);
    return this.documentGeneration.listTasks(tenantId, { quotationId });
  }

  async sendEmail(
    tenantId: string,
    quotationId: string,
    dto: SendQuotationEmailDto,
    actorId?: string,
    file?: Express.Multer.File,
  ) {
    const quotation = await this.findOne(tenantId, quotationId);
    const mode = dto.pdf_mode ?? QuotationPdfMode.CUSTOMER;

    let pdfUrl =
      mode === QuotationPdfMode.CUSTOMER
        ? quotation.customer_pdf_url
        : quotation.internal_pdf_url;

    let attachmentBuffer: Buffer | undefined;
    let attachmentName: string | undefined;

    const clientPdf = resolveClientPdfBuffer({
      file,
      pdf_base64: dto.pdf_base64,
    });

    if (clientPdf) {
      const stored = await this.storeClientPdf(
        tenantId,
        quotationId,
        quotation.quotation_number,
        mode,
        clientPdf,
        actorId,
      );
      attachmentBuffer = clientPdf;
      attachmentName = `${quotation.quotation_number}.pdf`;
      pdfUrl = stored.file_url;
    } else {
      if (!pdfUrl) {
        const task = await this.documentGeneration.enqueueQuotationPdf(
          tenantId,
          quotationId,
          mode,
          actorId,
        );
        await this.documentGeneration.processTask(task.id, tenantId);

        const refreshed = await this.findOne(tenantId, quotationId);
        pdfUrl =
          mode === QuotationPdfMode.CUSTOMER
            ? refreshed.customer_pdf_url
            : refreshed.internal_pdf_url;
      }

      if (pdfUrl) {
        try {
          const refreshed = await this.findOne(tenantId, quotationId);
          const storedFile = await this.storage.readByStoredFile(tenantId, {
            file_name:
              pdfUrl.split("/").pop() ?? `${quotation.quotation_number}.pdf`,
            file_url: pdfUrl,
            s3_key:
              mode === QuotationPdfMode.CUSTOMER
                ? refreshed.customer_pdf_s3_key
                : refreshed.internal_pdf_s3_key,
            mime_type: "application/pdf",
          });
          attachmentBuffer = storedFile.buffer;
          attachmentName = storedFile.fileName;
        } catch {
          const filename = pdfUrl.split("/").pop();
          if (filename && !pdfUrl.startsWith("http")) {
            attachmentBuffer = await this.storage.readBuffer(
              tenantId,
              decodeURIComponent(filename),
            );
            attachmentName = decodeURIComponent(filename);
          }
        }
      }
    }

    const customerName =
      (quotation as { customer?: { name?: string } }).customer?.name ??
      "Customer";
    const branded = renderBrandedEmail({
      subject: `Quotation ${quotation.quotation_number}`,
      headline: "Your quotation is ready",
      recipientName: customerName,
      organizationName: customerName,
      audience: "CUSTOMER",
      intro: [
        dto.message?.replace(/<[^>]+>/g, " ").trim() ||
          `Please find quotation ${quotation.quotation_number} attached for your review.`,
        "This quotation includes commercial terms and charges as agreed with our team.",
      ],
      details: [
        { label: "Quotation", value: quotation.quotation_number },
        { label: "Status", value: String(quotation.status) },
        {
          label: "Currency",
          value: String(quotation.currency_code ?? ""),
        },
        ...(quotation.revenue_total != null
          ? [
              {
                label: "Total",
                value: `${quotation.currency_code ?? ""} ${quotation.revenue_total}`,
              },
            ]
          : []),
        ...(quotation.valid_until
          ? [
              {
                label: "Valid until",
                value: new Date(quotation.valid_until).toUTCString(),
              },
            ]
          : []),
        { label: "Mode", value: String(quotation.job_type) },
      ],
      closing: [
        "If you have questions or would like to negotiate, reply to this email or use the customer portal.",
        "Thank you for choosing our services.",
      ],
    });

    const emailLog = await this.emailService.send({
      tenantId,
      eventType: "QUOTATION_PDF",
      to: dto.to_email,
      cc: dto.cc_email,
      subject: branded.subject,
      body: branded.html,
      attachmentBuffer,
      attachmentName,
      attachmentPath: pdfUrl ?? undefined,
      quotationId,
      createdBy: actorId,
      requireDelivery: true,
    });

    await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.quotation.update({
        where: { id: quotationId },
        data: {
          last_emailed_at: new Date(),
          last_emailed_to: dto.to_email,
          updated_by: actorId,
        },
      }),
    );

    return {
      success: emailLog.status === "SENT",
      email_log_id: emailLog.id,
      status: emailLog.status,
      to_email: dto.to_email,
    };
  }

  // ============================================================
  // ANALYTICS (Ch.7.7)
  // ============================================================

  private buildAnalyticsWhere(
    tenantId: string,
    query: QuotationAnalyticsQueryDto,
  ): Prisma.QuotationWhereInput {
    const where: Prisma.QuotationWhereInput = {
      tenant_id: tenantId,
      deleted_at: null,
    };

    if (query.branch_id) where.branch_id = query.branch_id;
    if (query.salesperson_id) where.salesperson_id = query.salesperson_id;
    if (query.customer_id) where.customer_id = query.customer_id;
    if (query.job_type) where.job_type = query.job_type;

    if (query.period || query.from_date || query.to_date) {
      const { from, to } = resolveDashboardPeriod(
        {
          period: query.period,
          from_date: query.from_date,
          to_date: query.to_date,
        },
        "30d",
      );
      where.created_at = { gte: from, lte: to };
    }

    return where;
  }

  async getDashboardStats(tenantId: string, query: QuotationAnalyticsQueryDto) {
    const analytics = await this.getAnalytics(tenantId, query);
    const byStatus = Object.fromEntries(
      analytics.by_status.map((r) => [r.status, r.count]),
    );
    const resolved = resolveDashboardPeriod(
      {
        period: query.period,
        from_date: query.from_date,
        to_date: query.to_date,
      },
      "30d",
    );
    const openRevenue = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.quotation.aggregate({
        where: {
          ...this.buildAnalyticsWhere(tenantId, query),
          status: {
            in: [
              "DRAFT",
              "SUBMITTED",
              "INTERNALLY_APPROVED",
              "SENT",
              "NEGOTIATING",
              "CUSTOMER_REVIEW",
            ],
          },
        },
        _sum: { revenue_total: true },
      }),
    );

    return {
      success: true,
      data: {
        period: resolved.period,
        total: analytics.summary.total,
        draft: byStatus["DRAFT"] ?? 0,
        sent: byStatus["SENT"] ?? 0,
        approved: byStatus["APPROVED"] ?? 0,
        disapproved: byStatus["DISAPPROVED"] ?? 0,
        converted: byStatus["CONVERTED"] ?? 0,
        conversion_rate: analytics.summary.conversion_rate,
        revenue_total_open: Number(openRevenue._sum.revenue_total ?? 0),
        by_status: analytics.by_status,
      },
    };
  }

  async getAnalytics(tenantId: string, query: QuotationAnalyticsQueryDto) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const where = this.buildAnalyticsWhere(tenantId, query);

      const [total, won, lost, sent, byStatus, byJobType] = await Promise.all([
        tx.quotation.count({ where }),
        tx.quotation.count({ where: { ...where, status: "APPROVED" } }),
        tx.quotation.count({ where: { ...where, status: "DISAPPROVED" } }),
        tx.quotation.count({ where: { ...where, status: "SENT" } }),
        tx.quotation.groupBy({ by: ["status"], where, _count: { id: true } }),
        tx.quotation.groupBy({ by: ["job_type"], where, _count: { id: true } }),
      ]);

      const closed = won + lost;
      const conversionRate = closed > 0 ? (won / closed) * 100 : 0;

      const valueAgg = await tx.quotation.aggregate({
        where,
        _sum: { revenue_total: true, gp_amount: true },
        _avg: { gp_percent: true },
      });

      return {
        summary: {
          total,
          won,
          lost,
          sent,
          conversion_rate: Math.round(conversionRate * 100) / 100,
          total_quote_value: Number(valueAgg._sum.revenue_total ?? 0),
          total_gp: Number(valueAgg._sum.gp_amount ?? 0),
          average_gp_percent: Number(valueAgg._avg.gp_percent ?? 0),
        },
        by_status: byStatus.map((row) => ({
          status: row.status,
          count: row._count.id,
        })),
        by_job_type: byJobType.map((row) => ({
          job_type: row.job_type,
          count: row._count.id,
        })),
      };
    });
  }

  async getConversionAnalytics(
    tenantId: string,
    query: QuotationAnalyticsQueryDto,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const where = this.buildAnalyticsWhere(tenantId, query);

      const [won, lost, converted] = await Promise.all([
        tx.quotation.count({ where: { ...where, status: "APPROVED" } }),
        tx.quotation.count({ where: { ...where, status: "DISAPPROVED" } }),
        tx.quotation.count({ where: { ...where, status: "CONVERTED" } }),
      ]);

      const closed = won + lost;
      const winRate = closed > 0 ? (won / closed) * 100 : 0;

      return {
        won,
        lost,
        converted,
        win_rate: Math.round(winRate * 100) / 100,
        conversion_to_job_rate:
          won > 0 ? Math.round((converted / won) * 10000) / 100 : 0,
      };
    });
  }

  async getLostReasonAnalytics(
    tenantId: string,
    query: QuotationAnalyticsQueryDto,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const where: Prisma.QuotationWhereInput = {
        ...this.buildAnalyticsWhere(tenantId, query),
        status: "DISAPPROVED",
        lost_reason: { not: null },
      };

      const rows = await tx.quotation.groupBy({
        by: ["lost_reason"],
        where,
        _count: { id: true },
        orderBy: { _count: { id: "desc" } },
      });

      return rows.map((row) => ({
        reason: row.lost_reason,
        count: row._count.id,
      }));
    });
  }

  async getResponseTimeAnalytics(
    tenantId: string,
    query: QuotationAnalyticsQueryDto,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotations = await tx.quotation.findMany({
        where: {
          ...this.buildAnalyticsWhere(tenantId, query),
          submitted_at: { not: null },
          sent_at: { not: null },
        },
        select: { created_at: true, submitted_at: true, sent_at: true },
      });

      if (quotations.length === 0) {
        return { sample_size: 0, avg_hours_to_submit: 0, avg_hours_to_send: 0 };
      }

      let submitHours = 0;
      let sendHours = 0;

      for (const q of quotations) {
        submitHours +=
          (q.submitted_at!.getTime() - q.created_at.getTime()) / 3_600_000;
        sendHours +=
          (q.sent_at!.getTime() - q.created_at.getTime()) / 3_600_000;
      }

      return {
        sample_size: quotations.length,
        avg_hours_to_submit:
          Math.round((submitHours / quotations.length) * 100) / 100,
        avg_hours_to_send:
          Math.round((sendHours / quotations.length) * 100) / 100,
      };
    });
  }

  // ============================================================
  // ONLINE QUOTE (Ch.7.5) — public, no auth
  // ============================================================

  async createOnlineQuote(dto: CreateOnlineQuoteDto) {
    const tenant = await this.prisma.tenant.findFirst({
      where: { slug: dto.tenant_slug, deleted_at: null, is_active: true },
    });

    if (!tenant) {
      throw new NotFoundException("Tenant not found.");
    }

    const tenantId = tenant.id;
    const companyId = await this.resolveOnlineQuoteCompanyId(
      tenantId,
      dto.company_id,
    );

    let customerId = dto.customer_id;
    let contactEmail = dto.contact_email?.trim().toLowerCase();
    let contactName = dto.contact_name?.trim();

    if (!customerId) {
      if (!contactEmail || !contactName) {
        throw new BadRequestException(
          "contact_email and contact_name are required when customer_id is not provided.",
        );
      }

      const existing = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.party.findFirst({
          where: {
            tenant_id: tenantId,
            email: contactEmail!,
            deleted_at: null,
          },
        }),
      );

      if (existing) {
        customerId = existing.id;
        contactName = contactName || existing.name;
        contactEmail = existing.email?.toLowerCase() || contactEmail;
        if (companyId && !existing.company_id) {
          await this.prisma.runWithTenant(tenantId, (tx) =>
            tx.party.update({
              where: { id: existing.id },
              data: { company_id: companyId },
            }),
          );
        }
      } else {
        const created = await this.prisma.runWithTenant(tenantId, (tx) =>
          tx.party.create({
            data: {
              tenant_id: tenantId,
              company_id: companyId,
              party_type: "CUSTOMER",
              code: `WEB-${Date.now()}`,
              name: contactName!,
              email: contactEmail!,
              is_active: true,
              portal_access: true,
            },
          }),
        );
        customerId = created.id;
      }
    } else {
      const party = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.party.findFirst({
          where: { id: customerId!, tenant_id: tenantId, deleted_at: null },
          select: { id: true, email: true, name: true, company_id: true },
        }),
      );
      if (!party) {
        throw new NotFoundException("Customer party not found.");
      }
      contactEmail =
        contactEmail || party.email?.toLowerCase() || undefined;
      contactName = contactName || party.name;
      if (!contactEmail) {
        throw new BadRequestException(
          "contact_email is required to provision portal login for this quote.",
        );
      }
      if (companyId && !party.company_id) {
        await this.prisma.runWithTenant(tenantId, (tx) =>
          tx.party.update({
            where: { id: party.id },
            data: { company_id: companyId },
          }),
        );
      }
    }

    const quotation = await this.create(
      tenantId,
      {
        job_type: dto.job_type,
        customer_id: customerId!,
        company_id: companyId,
        origin_port_id: dto.origin_port_id,
        dest_port_id: dto.dest_port_id,
        commodity: dto.commodity,
        gross_weight: dto.gross_weight,
        chargeable_weight: dto.chargeable_weight,
        volume_cbm: dto.volume_cbm,
        pieces: dto.pieces,
        container_type_id: dto.container_type_id,
        special_requirements: dto.special_requirements,
        valid_until: dto.valid_until,
        currency_code: dto.currency_code,
        source: "ONLINE_WIDGET",
        remarks: "Submitted via online quote widget.",
      },
      undefined,
    );

    try {
      await this.applyTariff(tenantId, quotation.id, undefined);
    } catch {
      // Best-effort — a quote without a matching tariff is still valid.
    }

    const refreshed = await this.findOne(tenantId, quotation.id);
    const revenueLines = refreshed.lines.filter((line) => !line.is_cost);
    const revenueTotal = revenueLines.reduce(
      (sum, line) => sum + Number(line.amount ?? 0),
      0,
    );

    let portalCreds: {
      email: string;
      temporary_password: string | null;
      portal_account_created: boolean;
      must_change_password: boolean;
    } = {
      email: contactEmail!,
      temporary_password: null,
      portal_account_created: false,
      must_change_password: false,
    };

    try {
      portalCreds = await this.portal.provisionFromOnlineQuote({
        tenantId,
        partyId: customerId!,
        email: contactEmail!,
        fullName: contactName || contactEmail!,
        sendEmail: true,
      });
    } catch (err) {
      this.logger.warn(
        `Online quote portal provision failed for ${contactEmail}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    return {
      success: true,
      message: portalCreds.portal_account_created
        ? "Online quote request received. Use the temporary password below to log in to the customer portal."
        : portalCreds.temporary_password === null &&
            portalCreds.portal_account_created === false
          ? "Online quote request received. An existing portal account was found — log in with your current password (contact the forwarder if you need a reset)."
          : "Online quote request received. Our sales team will follow up shortly.",
      data: {
        quotation_id: refreshed.id,
        quotation_number: refreshed.quotation_number,
        status: refreshed.status,
        revenue_total: revenueTotal,
        line_count: revenueLines.length,
        tenant_slug: tenant.slug,
        email: portalCreds.email,
        ...(portalCreds.temporary_password
          ? { temporary_password: portalCreds.temporary_password }
          : {}),
        portal_account_created: portalCreds.portal_account_created,
        must_change_password: portalCreds.must_change_password,
        login_hint:
          "POST /portal/auth/login with tenant_slug + email + password. If must_change_password is true, call POST /portal/auth/change-password after login.",
      },
    };
  }

  /** Resolve company for online widget: validated dto.company_id or tenant default. */
  private async resolveOnlineQuoteCompanyId(
    tenantId: string,
    companyId?: string,
  ): Promise<string | undefined> {
    if (companyId) {
      await this.assertCompanyExists(tenantId, companyId);
      return companyId;
    }
    const defaultCompany = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.company.findFirst({
        where: {
          tenant_id: tenantId,
          deleted_at: null,
          is_active: true,
          is_default: true,
        },
        select: { id: true },
      }),
    );
    if (defaultCompany) return defaultCompany.id;

    const anyCompany = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.company.findFirst({
        where: { tenant_id: tenantId, deleted_at: null, is_active: true },
        select: { id: true },
        orderBy: { created_at: "asc" },
      }),
    );
    return anyCompany?.id;
  }

  /**
   * Authenticated customer portal — binds enquiry to the logged-in Party.
   * Creates a DRAFT quotation for staff to price; never exposes GP/cost to portal callers.
   */
  async createPortalQuoteRequest(
    tenantId: string,
    partyId: string,
    dto: Omit<
      CreateOnlineQuoteDto,
      "tenant_slug" | "customer_id" | "contact_email" | "contact_name"
    >,
    portalUserId?: string,
  ) {
    await this.assertPartyExists(tenantId, partyId, "Customer");

    const quotation = await this.create(
      tenantId,
      {
        job_type: dto.job_type,
        customer_id: partyId,
        origin_port_id: dto.origin_port_id,
        dest_port_id: dto.dest_port_id,
        commodity: dto.commodity,
        gross_weight: dto.gross_weight,
        chargeable_weight: dto.chargeable_weight,
        volume_cbm: dto.volume_cbm,
        pieces: dto.pieces,
        container_type_id: dto.container_type_id,
        container_count: (dto as { container_count?: number }).container_count,
        special_requirements: dto.special_requirements,
        valid_until: dto.valid_until,
        currency_code: dto.currency_code,
        source: "CUSTOMER_PORTAL",
        remarks: `Submitted via customer portal.`,
      },
      portalUserId,
    );

    try {
      await this.applyTariff(tenantId, quotation.id, portalUserId);
    } catch {
      // Best-effort — staff can price manually.
    }

    const refreshed = await this.findOne(tenantId, quotation.id);
    const revenueLines = refreshed.lines.filter((line) => !line.is_cost);

    return {
      success: true,
      message: "Quote request received. Our sales team will follow up shortly.",
      data: {
        quotation_id: refreshed.id,
        quotation_number: refreshed.quotation_number,
        status: refreshed.status,
        revenue_total: revenueLines.reduce(
          (sum, line) => sum + Number(line.amount),
          0,
        ),
        line_count: revenueLines.length,
      },
    };
  }

  // ============================================================
  // STATUS WORKFLOW
  // ============================================================

  /**
   * DRAFT/REJECTED -> SUBMITTED. Opens a fresh approval cycle (level 1).
   * Multi-level approval (Ch.2.6 — up to 3, threshold-based) is
   * intentionally a single fixed level for now; the tenant-configurable
   * approval-workflow settings this really belongs to live in the
   * General Settings module, not built yet. Wiring 3 levels here would
   * mean guessing at config that doesn't exist anywhere yet.
   */
  async submit(
    tenantId: string,
    id: string,
    actorId?: string,
  ): Promise<Quotation> {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, id);

      if (!EDITABLE_STATUSES.includes(quotation.status)) {
        throw new BadRequestException(
          `Cannot submit a quotation in ${quotation.status} status.`,
        );
      }

      const lineCount = await tx.quotationLine.count({
        where: { quotation_id: id, tenant_id: tenantId },
      });

      if (lineCount === 0) {
        throw new BadRequestException(
          "Add at least one charge line before submitting.",
        );
      }

      await tx.quotationApproval.upsert({
        where: {
          tenant_id_quotation_id_level: {
            tenant_id: tenantId,
            quotation_id: id,
            level: 1,
          },
        },
        create: {
          tenant_id: tenantId,
          quotation_id: id,
          level: 1,
          status: "PENDING",
        },
        update: {
          status: "PENDING",
          approver_id: null,
          decided_at: null,
          comments: null,
        },
      });

      const updated = await tx.quotation.update({
        where: { id },
        data: {
          status: "SUBMITTED",
          submitted_at: new Date(),
          updated_by: actorId,
        },
      });

      await this.recordStatusChange(
        tx,
        tenantId,
        id,
        quotation.status,
        "SUBMITTED",
        actorId,
      );

      return updated;
    });
  }

  async approve(
    tenantId: string,
    id: string,
    actorId: string | undefined,
    dto: ApprovalDecisionDto,
  ): Promise<Quotation> {
    const updated = await this.decide(tenantId, id, actorId, "APPROVED", dto);
    await this.notifyCustomerQuotationStatus(
      updated,
      "QUOTATION_APPROVED",
      "Quotation approved",
    );
    return updated;
  }

  async reject(
    tenantId: string,
    id: string,
    actorId: string | undefined,
    dto: ApprovalDecisionDto,
  ): Promise<Quotation> {
    const updated = await this.decide(tenantId, id, actorId, "REJECTED", dto);
    await this.notifyCustomerQuotationStatus(
      updated,
      "QUOTATION_REJECTED",
      "Quotation rejected",
    );
    return updated;
  }

  private async decide(
    tenantId: string,
    id: string,
    actorId: string | undefined,
    decision: "APPROVED" | "REJECTED",
    dto: ApprovalDecisionDto,
  ): Promise<Quotation> {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, id);

      if (quotation.status !== "SUBMITTED") {
        throw new BadRequestException(
          "Only a SUBMITTED quotation can be approved or rejected.",
        );
      }

      const approval = await tx.quotationApproval.findFirst({
        where: {
          tenant_id: tenantId,
          quotation_id: id,
          level: 1,
          status: "PENDING",
        },
      });

      if (!approval) {
        throw new ConflictException(
          "No pending approval found for this quotation.",
        );
      }

      await tx.quotationApproval.update({
        where: { id: approval.id },
        data: {
          status: decision,
          approver_id: actorId,
          decided_at: new Date(),
          comments: dto.comments,
        },
      });

      const newStatus: QuotationStatus =
        decision === "APPROVED" ? "INTERNALLY_APPROVED" : "REJECTED";

      const updated = await tx.quotation.update({
        where: { id },
        data: {
          status: newStatus,
          ...(decision === "APPROVED"
            ? { approved_at: new Date(), approved_by: actorId }
            : {}),
          updated_by: actorId,
        },
      });

      await this.recordStatusChange(
        tx,
        tenantId,
        id,
        quotation.status,
        newStatus,
        actorId,
        dto.comments,
      );

      return updated;
    });
  }

  async send(
    tenantId: string,
    id: string,
    actorId?: string,
    permissions?: string[],
  ): Promise<Quotation> {
    const updated = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, id);
      assertJobTypeAccess(permissions, quotation.job_type, "write");

      if (quotation.status !== "INTERNALLY_APPROVED") {
        throw new BadRequestException(
          "Only an internally approved quotation can be sent.",
        );
      }

      const result = await tx.quotation.update({
        where: { id },
        data: { status: "SENT", sent_at: new Date(), updated_by: actorId },
      });

      await this.recordStatusChange(
        tx,
        tenantId,
        id,
        quotation.status,
        "SENT",
        actorId,
      );

      return result;
    });

    await this.notifyCustomerQuotationStatus(
      updated,
      "QUOTATION_APPROVED",
      "Quotation sent",
    );
    return updated;
  }

  async markWon(
    tenantId: string,
    id: string,
    actorId?: string,
    message?: string,
    options?: { fromPortal?: boolean },
  ): Promise<Quotation> {
    const fromPortal = options?.fromPortal ?? false;
    if (!fromPortal) {
      throw new BadRequestException(
        "Staff cannot accept a sent quotation. Wait for the customer to accept, reject, or negotiate; then use negotiation/accept if needed.",
      );
    }
    const updated = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, id);

      if (!CUSTOMER_OUTCOME_ALLOWED.includes(quotation.status)) {
        throw new BadRequestException(
          "Quotation cannot be approved in its current status. Price and send it first.",
        );
      }

      const result = await tx.quotation.update({
        where: { id },
        data: { status: "APPROVED", won_at: new Date(), updated_by: actorId },
      });

      await this.recordStatusChange(
        tx,
        tenantId,
        id,
        quotation.status,
        "APPROVED",
        actorId,
        message,
      );

      await this.negotiation.appendEvent(tx, tenantId, {
        quotationId: id,
        round: quotation.negotiation_round,
        actor: "CUSTOMER",
        action: "ACCEPT",
        message,
        createdBy: actorId,
      });

      return result;
    });

    await this.notifyCustomerQuotationStatus(
      updated,
      "QUOTATION_APPROVED",
      "Quotation won",
    );
    await this.notifyStaffQuotationCustomerAction(
      tenantId,
      updated,
      "QUOTATION_CUSTOMER_ACCEPTED",
      "Customer accepted quotation",
      message,
    );
    return updated;
  }

  async markLost(
    tenantId: string,
    id: string,
    dto: MarkLostDto,
    actorId?: string,
    options?: { allowRenegotiate?: boolean; fromPortal?: boolean },
  ): Promise<Quotation> {
    const fromPortal = options?.fromPortal ?? false;
    if (!fromPortal) {
      throw new BadRequestException(
        "Staff cannot reject a sent quotation. Wait for the customer to reject or negotiate; then use negotiation/reject if needed.",
      );
    }
    const updated = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, id);

      if (!CUSTOMER_OUTCOME_ALLOWED.includes(quotation.status)) {
        throw new BadRequestException(
          "Quotation cannot be disapproved in its current status. Price and send it first.",
        );
      }

      // Portal reject is terminal DISAPPROVED. Negotiate via counter-offer only.
      const renegotiate = (options?.allowRenegotiate ?? false) && fromPortal;
      const nextStatus: QuotationStatus = renegotiate
        ? "NEGOTIATING"
        : "DISAPPROVED";

      const result = await tx.quotation.update({
        where: { id },
        data: {
          status: nextStatus,
          ...(renegotiate
            ? {}
            : { lost_at: new Date(), lost_reason: dto.reason }),
          updated_by: actorId,
        },
      });

      await this.recordStatusChange(
        tx,
        tenantId,
        id,
        quotation.status,
        nextStatus,
        actorId,
        dto.notes ?? dto.reason,
      );

      if (fromPortal) {
        await this.negotiation.appendEvent(tx, tenantId, {
          quotationId: id,
          round: quotation.negotiation_round,
          actor: "CUSTOMER",
          action: "REJECT",
          message: dto.notes ?? dto.reason,
          createdBy: actorId,
        });
      }

      if (renegotiate) {
        await tx.quotation.update({
          where: { id },
          data: { negotiation_round: quotation.negotiation_round + 1 },
        });
      }

      return result;
    });

    if (updated.status === "DISAPPROVED") {
      await this.notifyCustomerQuotationStatus(
        updated,
        "QUOTATION_REJECTED",
        "Quotation lost",
      );
    }
    if (fromPortal) {
      await this.notifyStaffQuotationCustomerAction(
        tenantId,
        updated,
        "QUOTATION_CUSTOMER_REJECTED",
        "Customer rejected quotation",
        dto.notes ?? dto.reason,
      );
    }
    return updated;
  }

  async customerCounterOffer(
    tenantId: string,
    id: string,
    dto: {
      message: string;
      proposed_total: number;
      proposed_lines?: Array<{
        description: string;
        quantity?: number;
        unit_price?: number;
        amount?: number;
      }>;
    },
    actorId?: string,
  ) {
    const updated = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, id);
      this.negotiation.assertCustomerActionable(quotation.status);

      const proposedLines =
        dto.proposed_lines?.map((line) => ({
          description: line.description,
          quantity: line.quantity ?? 1,
          unit_price: line.unit_price ?? line.amount ?? dto.proposed_total,
          amount:
            line.amount ??
            (line.quantity ?? 1) * (line.unit_price ?? dto.proposed_total),
        })) ?? [
          {
            description: "Customer counter-offer",
            quantity: 1,
            unit_price: dto.proposed_total,
            amount: dto.proposed_total,
          },
        ];

      const nextRound = quotation.negotiation_round + 1;
      const result = await tx.quotation.update({
        where: { id },
        data: {
          status: "NEGOTIATING",
          negotiation_round: nextRound,
          customer_proposed_total: dto.proposed_total,
          customer_proposed_lines: proposedLines,
          customer_proposed_at: new Date(),
          updated_by: actorId,
        },
      });

      await this.recordStatusChange(
        tx,
        tenantId,
        id,
        quotation.status,
        "NEGOTIATING",
        actorId,
        dto.message,
      );

      await this.negotiation.appendEvent(tx, tenantId, {
        quotationId: id,
        round: nextRound,
        actor: "CUSTOMER",
        action: "COUNTER_OFFER",
        message: dto.message,
        proposedTotal: dto.proposed_total,
        proposedLines,
        createdBy: actorId,
      });

      await applyTotalToRevenueLines(
        tx,
        tenantId,
        id,
        dto.proposed_total,
        actorId,
      );
      await this.recalculateTotals(tx, tenantId, id);

      return result;
    });

    await this.jobCosting.syncQuotationRevenueToJobCharges(
      tenantId,
      id,
      actorId,
    );

    return {
      success: true,
      message: "Counter-offer submitted.",
      data: await this.findOne(tenantId, id),
    };
  }

  async reviseAndSend(
    tenantId: string,
    id: string,
    dto: ReviseAndSendDto,
    actorId?: string,
  ) {
    const updated = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, id);
      this.negotiation.assertTenantNegotiable(quotation.status);

      if (dto.lines?.length) {
        for (const lineDto of dto.lines) {
          if (!lineDto.line_id) continue;
          const qty = lineDto.quantity ?? 1;
          const unitPrice = lineDto.unit_price ?? lineDto.amount ?? 0;
          const amount = lineDto.amount ?? qty * unitPrice;
          await tx.quotationLine.update({
            where: { id: lineDto.line_id },
            data: {
              ...(lineDto.description ? { description: lineDto.description } : {}),
              quantity: qty,
              unit_price: unitPrice,
              amount,
              amount_base_currency: amount,
              updated_by: actorId,
            },
          });
        }
        await this.recalculateTotals(tx, tenantId, id);
      } else if (dto.proposed_total !== undefined) {
        await applyTotalToRevenueLines(
          tx,
          tenantId,
          id,
          dto.proposed_total,
          actorId,
        );
        await this.recalculateTotals(tx, tenantId, id);
      }

      const refreshed = await tx.quotation.findFirst({
        where: { id, tenant_id: tenantId },
        include: {
          lines: { where: { is_cost: false }, orderBy: { sort_order: "asc" } },
        },
      });
      if (!refreshed) throw new NotFoundException("Quotation not found.");

      const offeredTotal = Number(refreshed.revenue_total);
      const offeredLines = buildLineSnapshots(refreshed.lines);
      const nextRound = quotation.negotiation_round + 1;
      const result = await tx.quotation.update({
        where: { id },
        data: {
          status: "CUSTOMER_REVIEW",
          negotiation_round: nextRound,
          customer_proposed_total: null,
          customer_proposed_lines: Prisma.JsonNull,
          customer_proposed_at: null,
          sent_at: new Date(),
          updated_by: actorId,
        },
        include: {
          lines: { where: { is_cost: false }, orderBy: { sort_order: "asc" } },
        },
      });

      await this.recordStatusChange(
        tx,
        tenantId,
        id,
        quotation.status,
        "CUSTOMER_REVIEW",
        actorId,
        dto.message,
      );

      await this.negotiation.appendEvent(tx, tenantId, {
        quotationId: id,
        round: nextRound,
        actor: "TENANT",
        action: "REVISE",
        message: dto.message,
        proposedTotal: offeredTotal,
        proposedLines: offeredLines,
        createdBy: actorId,
      });

      await this.negotiation.appendEvent(tx, tenantId, {
        quotationId: id,
        round: nextRound,
        actor: "TENANT",
        action: "SEND",
        message: dto.message,
        proposedTotal: offeredTotal,
        proposedLines: offeredLines,
        createdBy: actorId,
      });

      return result;
    });

    await this.notifyCustomerQuotationStatus(
      updated,
      "QUOTATION_REVISED",
      "Revised quotation sent",
    );
    await this.jobCosting.syncQuotationRevenueToJobCharges(
      tenantId,
      id,
      actorId,
    );
    return {
      success: true,
      message: "Revised quotation sent to customer.",
      data: {
        ...updated,
        negotiation_pricing: buildNegotiationPricingView(updated),
      },
    };
  }

  async tenantNegotiationAccept(
    tenantId: string,
    id: string,
    dto: { message?: string; comments?: string },
    actorId?: string,
  ) {
    const updated = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, id);
      if (quotation.status !== "NEGOTIATING") {
        throw new BadRequestException(
          "Only NEGOTIATING quotations can be accepted from customer counter-offer.",
        );
      }

      if (!quotation.customer_proposed_total) {
        throw new BadRequestException(
          "No customer proposed total to accept on this quotation.",
        );
      }

      await applyTotalToRevenueLines(
        tx,
        tenantId,
        id,
        Number(quotation.customer_proposed_total),
        actorId,
      );
      await this.recalculateTotals(tx, tenantId, id);

      const result = await tx.quotation.update({
        where: { id },
        data: {
          status: "APPROVED",
          won_at: new Date(),
          customer_proposed_total: null,
          customer_proposed_lines: Prisma.JsonNull,
          customer_proposed_at: null,
          updated_by: actorId,
        },
        include: {
          lines: { where: { is_cost: false }, orderBy: { sort_order: "asc" } },
        },
      });

      await this.recordStatusChange(
        tx,
        tenantId,
        id,
        quotation.status,
        "APPROVED",
        actorId,
        dto.message ?? dto.comments,
      );

      await this.negotiation.appendEvent(tx, tenantId, {
        quotationId: id,
        round: quotation.negotiation_round,
        actor: "TENANT",
        action: "ACCEPT",
        message: dto.message ?? dto.comments,
        createdBy: actorId,
      });

      return result;
    });

    await this.notifyCustomerQuotationStatus(
      updated,
      "QUOTATION_APPROVED",
      "Quotation accepted",
    );
    await this.jobCosting.syncQuotationRevenueToJobCharges(
      tenantId,
      id,
      actorId,
    );
    // Status only — Generate Shipment / Job stay on the ops continuum after APPROVED.
    const refreshed = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.quotation.findFirst({
        where: { id, tenant_id: tenantId, deleted_at: null },
        include: {
          lines: { where: { is_cost: false }, orderBy: { sort_order: "asc" } },
        },
      }),
    );
    return {
      success: true,
      data: refreshed ?? updated,
      message:
        "Quotation approved. Use Generate Shipment (then Generate Job) when ready.",
    };
  }

  async tenantNegotiationReject(
    tenantId: string,
    id: string,
    dto: { message: string; terminal?: boolean },
    actorId?: string,
  ) {
    const updated = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, id);
      if (quotation.status !== "NEGOTIATING") {
        throw new BadRequestException(
          "Only NEGOTIATING quotations can be rejected.",
        );
      }

      const nextStatus: QuotationStatus = dto.terminal
        ? "DISAPPROVED"
        : "CUSTOMER_REVIEW";
      const result = await tx.quotation.update({
        where: { id },
        data: {
          status: nextStatus,
          ...(dto.terminal
            ? { lost_at: new Date(), lost_reason: dto.message }
            : {}),
          updated_by: actorId,
        },
      });

      await this.recordStatusChange(
        tx,
        tenantId,
        id,
        quotation.status,
        nextStatus,
        actorId,
        dto.message,
      );

      await this.negotiation.appendEvent(tx, tenantId, {
        quotationId: id,
        round: quotation.negotiation_round,
        actor: "TENANT",
        action: "REJECT",
        message: dto.message,
        createdBy: actorId,
      });

      return result;
    });

    if (updated.status === "DISAPPROVED") {
      await this.notifyCustomerQuotationStatus(
        updated,
        "QUOTATION_REJECTED",
        "Quotation rejected",
      );
    }
    return { success: true, data: updated };
  }

  async getNegotiationTimeline(tenantId: string, quotationId: string) {
    const [events, quotation] = await Promise.all([
      this.negotiation.getTimeline(tenantId, quotationId),
      this.findOne(tenantId, quotationId),
    ]);
    return {
      ...events,
      negotiation_pricing: quotation.negotiation_pricing,
    };
  }

  private async notifyCustomerQuotationStatus(
    quotation: Quotation,
    type:
      | "QUOTATION_APPROVED"
      | "QUOTATION_REJECTED"
      | "QUOTATION_REVISED",
    title: string,
  ) {
    if (!quotation.customer_id) return;
    await this.notifications.notifyPartyPortalUsers(
      quotation.tenant_id,
      quotation.customer_id,
      {
        type,
        title,
        message: `${title}: ${quotation.quotation_number}`,
        entity_type: "quotation",
        entity_id: quotation.id,
        link_path: `/portal/quotations/${quotation.id}`,
      },
    );
  }

  private async notifyStaffQuotationCustomerAction(
    tenantId: string,
    quotation: Quotation,
    type: "QUOTATION_CUSTOMER_ACCEPTED" | "QUOTATION_CUSTOMER_REJECTED",
    title: string,
    message?: string,
  ) {
    await this.notifications.notifyStaffOfPortalEvent(tenantId, {
      type,
      title,
      message: message
        ? `${title} (${quotation.quotation_number}): ${message}`
        : `${title}: ${quotation.quotation_number}`,
      entity_type: "quotation",
      entity_id: quotation.id,
      link_path: `/quotations/${quotation.id}`,
    });
  }

  // ============================================================
  // REVISIONS — clone into a new DRAFT, incrementing version
  // ============================================================

  async duplicate(
    tenantId: string,
    id: string,
    actorId?: string,
  ): Promise<Quotation> {
    // Phase 1: read (own transaction).
    const original = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.quotation.findFirst({
        where: { id, tenant_id: tenantId, deleted_at: null },
        include: { lines: true },
      }),
    );

    if (!original) {
      throw new NotFoundException("Quotation not found.");
    }

    const rootId = original.parent_quotation_id ?? original.id;

    const latestVersion = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.quotation.aggregate({
        where: {
          tenant_id: tenantId,
          OR: [{ id: rootId }, { parent_quotation_id: rootId }],
        },
        _max: { version: true },
      }),
    );

    // Phase 2: resolve branch code + mint the new number — each of
    // these is its own atomic operation (numberGenerator manages its
    // own transaction internally), deliberately NOT nested inside the
    // write transaction below.
    const branchCode = await this.resolveBranchCode(
      tenantId,
      original.branch_id ?? undefined,
    );
    const quotationNumber = await this.numberGenerator.generate(
      tenantId,
      "QUOTATION",
      {
        extraSegment: JOB_TYPE_CODE[original.job_type],
        branchCode,
      },
    );

    // Phase 3: write everything atomically.
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const clone = await tx.quotation.create({
        data: {
          tenant_id: tenantId,
          quotation_number: quotationNumber,
          status: "DRAFT",
          job_type: original.job_type,
          company_id: original.company_id,
          customer_id: original.customer_id,
          salesperson_id: original.salesperson_id,
          branch_id: original.branch_id,
          origin_port_id: original.origin_port_id,
          dest_port_id: original.dest_port_id,
          incoterm: original.incoterm,
          commodity: original.commodity,
          hs_code: original.hs_code,
          gross_weight: original.gross_weight,
          chargeable_weight: original.chargeable_weight,
          volume_cbm: original.volume_cbm,
          pieces: original.pieces,
          container_type_id: original.container_type_id,
          container_count: original.container_count,
          is_dg: original.is_dg,
          dg_class: original.dg_class,
          special_requirements: original.special_requirements,
          carrier_preference: original.carrier_preference,
          transit_time_days: original.transit_time_days,
          routing_notes: original.routing_notes,
          remarks: original.remarks,
          currency_code: original.currency_code,
          exchange_rate: original.exchange_rate,
          discount_percent: original.discount_percent,
          discount_amount: original.discount_amount,
          version: (latestVersion._max.version ?? original.version) + 1,
          parent_quotation_id: rootId,
          created_by: actorId,
          updated_by: actorId,
        },
      });

      if (original.lines.length > 0) {
        await tx.quotationLine.createMany({
          data: original.lines.map((line) => ({
            tenant_id: tenantId,
            quotation_id: clone.id,
            charge_code_id: line.charge_code_id,
            description: line.description,
            unit: line.unit,
            quantity: line.quantity,
            unit_price: line.unit_price,
            currency_code: line.currency_code,
            exchange_rate: line.exchange_rate,
            amount: line.amount,
            amount_base_currency: line.amount_base_currency,
            tax_rate_id: line.tax_rate_id,
            tax_amount: line.tax_amount,
            is_cost: line.is_cost,
            supplier_id: line.supplier_id,
            sort_order: line.sort_order,
            created_by: actorId,
            updated_by: actorId,
          })),
        });

        await this.recalculateTotals(tx, tenantId, clone.id);
      }

      return tx.quotation.findFirstOrThrow({ where: { id: clone.id } });
    });
  }

  // ============================================================
  // CONVERT TO JOB
  //
  // Accept / negotiation-accept set APPROVED only. Generate Shipment / Job
  // (and optional convertToJob) are separate staff/ops steps afterward.
  // ============================================================

  /**
   * Create (or return) the job linked to an APPROVED quotation without
   * flipping status to CONVERTED. Booking forms attach to this job.
   */
  async ensureProvisionalJob(
    tenantId: string,
    id: string,
    actorId?: string,
  ): Promise<{ jobId: string; jobNumber: string }> {
    const quotation = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.quotation.findFirst({
        where: { id, tenant_id: tenantId, deleted_at: null },
        include: { lines: true },
      }),
    );

    if (!quotation) {
      throw new NotFoundException("Quotation not found.");
    }

    if (quotation.status === "CONVERTED" && quotation.converted_job_id) {
      const existing = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.job.findFirst({
          where: {
            id: quotation.converted_job_id!,
            tenant_id: tenantId,
            deleted_at: null,
          },
          select: { id: true, job_number: true },
        }),
      );
      if (existing) {
        await this.jobCosting.syncQuotationRevenueToJobCharges(
          tenantId,
          id,
          actorId,
        );
        return { jobId: existing.id, jobNumber: existing.job_number };
      }
    }

    if (quotation.status !== "APPROVED") {
      throw new BadRequestException(
        "Only an APPROVED quotation can receive a provisional job.",
      );
    }

    if (quotation.converted_job_id) {
      const existing = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.job.findFirst({
          where: {
            id: quotation.converted_job_id!,
            tenant_id: tenantId,
            deleted_at: null,
          },
          select: { id: true, job_number: true },
        }),
      );
      if (existing) {
        await this.jobCosting.syncQuotationRevenueToJobCharges(
          tenantId,
          id,
          actorId,
        );
        return { jobId: existing.id, jobNumber: existing.job_number };
      }
    }

    const branchCode = await this.resolveBranchCode(
      tenantId,
      quotation.branch_id ?? undefined,
    );
    const jobNumber = await this.numberGenerator.generate(
      tenantId,
      "JOB_NUMBER",
      {
        extraSegment: JOB_TYPE_CODE[quotation.job_type],
        branchCode,
      },
    );

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.create({
        data: {
          tenant_id: tenantId,
          job_number: jobNumber,
          tracking_token: mintTrackingToken(),
          job_type: quotation.job_type,
          status:
            quotation.job_type === "SERVICE_JOB" ? "OPEN" : "BOOKING_CONFIRMED",
          status_code:
            quotation.job_type === "SERVICE_JOB" ? "OPEN" : "BOOKING_CONFIRMED",
          created_from_quote_id: id,
          company_id: quotation.company_id,
          branch_id: quotation.branch_id,
          department_id: quotation.department_id,
          shipper_id: quotation.customer_id,
          salesperson_id: quotation.salesperson_id,
          origin_port_id: quotation.origin_port_id,
          dest_port_id: quotation.dest_port_id,
          commodity: quotation.commodity,
          hs_code: quotation.hs_code,
          gross_weight: quotation.gross_weight,
          chargeable_weight: quotation.chargeable_weight,
          volume_cbm: quotation.volume_cbm,
          pieces: quotation.pieces,
          container_type_id: quotation.container_type_id,
          container_count: quotation.container_count,
          incoterms: quotation.incoterm,
          is_dg: quotation.is_dg,
          dg_class: quotation.dg_class,
          notes: quotation.remarks,
          created_by: actorId,
          updated_by: actorId,
        },
      });

      if (quotation.lines.length > 0) {
        await tx.jobCharge.createMany({
          data: quotation.lines.map((line) => ({
            tenant_id: tenantId,
            job_id: job.id,
            charge_code_id: line.charge_code_id,
            description: line.description,
            quantity: line.quantity,
            unit_price: line.unit_price,
            currency_code: line.currency_code,
            exchange_rate: line.exchange_rate,
            amount: line.amount,
            amount_base_currency: line.amount_base_currency,
            tax_rate_id: line.tax_rate_id,
            tax_amount: line.tax_amount,
            is_cost: line.is_cost,
            party_id: line.supplier_id,
            created_by: actorId,
            updated_by: actorId,
          })),
        });
      }

      await seedJobTypeExtras(
        tx,
        tenantId,
        job.id,
        quotation.job_type,
        actorId,
      );

      // Link job but keep APPROVED — CONVERTED waits for booking form.
      await tx.quotation.update({
        where: { id },
        data: {
          converted_job_id: job.id,
          updated_by: actorId,
        },
      });

      if (quotation.source_enquiry_id) {
        await tx.enquiry.updateMany({
          where: {
            id: quotation.source_enquiry_id,
            tenant_id: tenantId,
            job_id: null,
          },
          data: {
            job_id: job.id,
            status: "BOOKED",
            updated_by: actorId,
          },
        });
      }

      this.logger.log(
        `[PROVISIONAL_JOB] Quotation ${quotation.quotation_number} -> Job ${jobNumber} (still APPROVED)`,
      );

      return { jobId: job.id, jobNumber };
    });
  }

  /**
   * Finalize APPROVED → CONVERTED after booking form is complete.
   * Prefers Fresa path: Shipment → Generate Job; falls back to provisional job.
   */
  async convertToJob(
    tenantId: string,
    id: string,
    actorId?: string,
  ): Promise<{ jobId: string; jobNumber: string; shipmentId?: string }> {
    const quotation = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.quotation.findFirst({
        where: { id, tenant_id: tenantId, deleted_at: null },
        select: {
          id: true,
          status: true,
          converted_job_id: true,
          job_type: true,
          quotation_number: true,
        },
      }),
    );

    if (!quotation) {
      throw new NotFoundException("Quotation not found.");
    }

    if (quotation.status === "CONVERTED") {
      if (quotation.converted_job_id) {
        const existing = await this.prisma.runWithTenant(tenantId, (tx) =>
          tx.job.findFirst({
            where: {
              id: quotation.converted_job_id!,
              tenant_id: tenantId,
              deleted_at: null,
            },
            select: { id: true, job_number: true },
          }),
        );
        if (existing) {
          throw new ConflictException(
            "This quotation has already been converted to a job.",
          );
        }
      }
      throw new ConflictException(
        "This quotation has already been converted to a job.",
      );
    }

    if (quotation.status !== "APPROVED") {
      throw new BadRequestException(
        "Only an APPROVED quotation can be converted to a job.",
      );
    }

    const formGate = await this.bookingFormGate.isCompleteForQuotation(
      tenantId,
      id,
    );
    this.bookingFormGate.assertComplete(formGate);

    const shipment = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.shipment.findFirst({
        where: {
          tenant_id: tenantId,
          quotation_id: id,
          deleted_at: null,
        },
        orderBy: { created_at: "asc" },
      }),
    );

    let jobRef: { jobId: string; jobNumber: string };
    if (shipment?.job_id) {
      const job = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.job.findFirst({
          where: {
            id: shipment.job_id!,
            tenant_id: tenantId,
            deleted_at: null,
          },
          select: { id: true, job_number: true },
        }),
      );
      if (!job) {
        throw new NotFoundException("Shipment linked job not found.");
      }
      jobRef = { jobId: job.id, jobNumber: job.job_number };
    } else if (shipment) {
      const generated = await this.shipments.generateJob(
        tenantId,
        shipment.id,
        { mode: "DIRECT" },
        actorId,
      );
      jobRef = {
        jobId: generated.jobId,
        jobNumber: generated.jobNumber,
      };
    } else {
      jobRef = await this.ensureProvisionalJob(tenantId, id, actorId);
    }

    await this.quotationBookingForms.materializeOntoJob(
      tenantId,
      id,
      jobRef.jobId,
      actorId,
    );

    await this.prisma.runWithTenant(tenantId, async (tx) => {
      await tx.quotation.update({
        where: { id },
        data: {
          status: "CONVERTED",
          converted_job_id: jobRef.jobId,
          updated_by: actorId,
        },
      });

      await this.recordStatusChange(
        tx,
        tenantId,
        id,
        "APPROVED",
        "CONVERTED",
        actorId,
      );
    });

    this.logger.log(
      `[CONVERT_TO_JOB] Quotation ${quotation.quotation_number} -> Job ${jobRef.jobNumber} (booking form complete: ${formGate.formKind})`,
    );

    return { ...jobRef, shipmentId: shipment?.id };
  }

  // ============================================================
  // FRESA GATES — Verify → Approve → Generate Shipment / Job
  // ============================================================

  /**
   * Staff Verified (Fresa). From sent/negotiating/internally-approved → VERIFIED.
   * Generate Shipment still requires APPROVED.
   */
  async verify(
    tenantId: string,
    id: string,
    actorId?: string,
    message?: string,
  ): Promise<Quotation> {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, id);
      if (!VERIFY_ALLOWED.includes(quotation.status)) {
        throw new BadRequestException(
          `Cannot verify quotation in status ${quotation.status}.`,
        );
      }
      const result = await tx.quotation.update({
        where: { id },
        data: { status: "VERIFIED", updated_by: actorId },
      });
      await this.recordStatusChange(
        tx,
        tenantId,
        id,
        quotation.status,
        "VERIFIED",
        actorId,
        message ?? "Staff verified quotation",
      );
      return result;
    });
  }

  /**
   * Staff mark Approved after Verified (Fresa Verified → Approved unlocks generate).
   * Also allows APPROVED from customer-facing states for staff override after verify.
   */
  async markApprovedAfterVerify(
    tenantId: string,
    id: string,
    actorId?: string,
    message?: string,
  ): Promise<Quotation> {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const quotation = await this.getOrThrow(tx, tenantId, id);
      if (quotation.status !== "VERIFIED" && quotation.status !== "APPROVED") {
        throw new BadRequestException(
          "Only a VERIFIED quotation can be staff-approved for Generate Shipment.",
        );
      }
      if (quotation.status === "APPROVED") return quotation;

      const result = await tx.quotation.update({
        where: { id },
        data: {
          status: "APPROVED",
          won_at: new Date(),
          updated_by: actorId,
        },
      });
      await this.recordStatusChange(
        tx,
        tenantId,
        id,
        "VERIFIED",
        "APPROVED",
        actorId,
        message ?? "Staff approved after verify",
      );
      return result;
    });
  }

  async generateShipment(
    tenantId: string,
    id: string,
    actorId?: string,
    permissions?: string[],
  ) {
    const quotation = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.quotation.findFirst({
        where: { id, tenant_id: tenantId, deleted_at: null },
      }),
    );
    if (!quotation) throw new NotFoundException("Quotation not found.");
    if (quotation.status !== "APPROVED") {
      throw new BadRequestException(
        "Only an APPROVED quotation can Generate Shipment (verify then approve first).",
      );
    }
    const shipment = await this.shipments.createFromQuotation(
      tenantId,
      id,
      actorId,
      permissions,
    );
    return {
      success: true,
      data: shipment,
      message: "Shipment generated from quotation.",
    };
  }

  /**
   * Admin Generate Job — creates the job, sets CONVERTED, materializes customer booking form.
   * This is the only path that creates a job from an APPROVED quotation for booking.
   */
  async generateJobFromQuotation(
    tenantId: string,
    id: string,
    actorId?: string,
  ) {
    const quotation = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.quotation.findFirst({
        where: { id, tenant_id: tenantId, deleted_at: null },
      }),
    );
    if (!quotation) throw new NotFoundException("Quotation not found.");
    if (quotation.status !== "APPROVED" && quotation.status !== "CONVERTED") {
      throw new BadRequestException(
        "Only an APPROVED quotation can Generate Job.",
      );
    }
    const job = await this.ensureProvisionalJob(tenantId, id, actorId);

    await this.quotationBookingForms.materializeOntoJob(
      tenantId,
      id,
      job.jobId,
      actorId,
    );

    if (quotation.status === "APPROVED") {
      await this.prisma.runWithTenant(tenantId, async (tx) => {
        await tx.quotation.update({
          where: { id },
          data: {
            status: "CONVERTED",
            converted_job_id: job.jobId,
            updated_by: actorId,
          },
        });
        await this.recordStatusChange(
          tx,
          tenantId,
          id,
          "APPROVED",
          "CONVERTED",
          actorId,
          "Generate Job",
        );
      });
    }
    return {
      success: true,
      data: job,
      message: "Job generated from quotation.",
    };
  }

  // ============================================================
  // PRIVATE HELPERS
  // ============================================================

  private async getOrThrow(
    tx: Prisma.TransactionClient,
    tenantId: string,
    id: string,
  ): Promise<Quotation> {
    const quotation = await tx.quotation.findFirst({
      where: { id, tenant_id: tenantId, deleted_at: null },
    });

    if (!quotation) {
      throw new NotFoundException("Quotation not found.");
    }

    return quotation;
  }

  private assertEditable(quotation: Quotation): void {
    if (!EDITABLE_STATUSES.includes(quotation.status)) {
      throw new ForbiddenException(
        `Quotation is ${quotation.status} and can no longer be edited. Only DRAFT or REJECTED quotations can be changed.`,
      );
    }
  }

  private async recalculateTotals(
    tx: Prisma.TransactionClient,
    tenantId: string,
    quotationId: string,
  ): Promise<void> {
    const lines = await tx.quotationLine.findMany({
      where: { tenant_id: tenantId, quotation_id: quotationId },
    });

    let revenue = 0;
    let cost = 0;

    for (const line of lines) {
      const amount = Number(line.amount_base_currency);
      if (line.is_cost) {
        cost += amount;
      } else {
        revenue += amount;
      }
    }

    const gp = revenue - cost;
    const gpPercent = revenue > 0 ? (gp / revenue) * 100 : 0;

    await tx.quotation.update({
      where: { id: quotationId },
      data: {
        revenue_total: revenue,
        cost_total: cost,
        gp_amount: gp,
        gp_percent: gpPercent,
      },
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

    const amount = (dto.quantity ?? 1) * dto.unit_price;
    return amount * (Number(taxRate.rate) / 100);
  }

  private async recordStatusChange(
    tx: Prisma.TransactionClient,
    tenantId: string,
    quotationId: string,
    from: QuotationStatus,
    to: QuotationStatus,
    actorId?: string,
    reason?: string,
  ): Promise<void> {
    await tx.quotationStatusHistory.create({
      data: {
        tenant_id: tenantId,
        quotation_id: quotationId,
        from_status: from,
        to_status: to,
        changed_by: actorId,
        reason,
      },
    });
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

  private async assertPartyExists(
    tenantId: string,
    partyId: string | undefined,
    label: string,
  ): Promise<void> {
    if (!partyId) {
      return;
    }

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
    if (!companyId) {
      return;
    }

    const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.company.findFirst({
        where: { id: companyId, tenant_id: tenantId, deleted_at: null },
      }),
    );

    if (!exists) {
      throw new NotFoundException("Company not found.");
    }
  }

  private async assertDepartmentExists(
    tenantId: string,
    departmentId?: string,
  ): Promise<void> {
    if (!departmentId) {
      return;
    }

    const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.department.findFirst({
        where: { id: departmentId, tenant_id: tenantId, deleted_at: null },
      }),
    );

    if (!exists) {
      throw new NotFoundException("Department not found.");
    }
  }

  private async assertBranchExists(
    tenantId: string,
    branchId?: string,
  ): Promise<void> {
    if (!branchId) {
      return;
    }

    const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.branch.findFirst({
        where: { id: branchId, tenant_id: tenantId, deleted_at: null },
      }),
    );

    if (!exists) {
      throw new NotFoundException("Branch not found.");
    }
  }

  private async resolveBranchCode(
    tenantId: string,
    branchId?: string,
    existingTx?: Prisma.TransactionClient,
  ): Promise<string | undefined> {
    if (!branchId) {
      return undefined;
    }

    const run = existingTx
      ? (fn: (tx: Prisma.TransactionClient) => Promise<any>) => fn(existingTx)
      : (fn: (tx: Prisma.TransactionClient) => Promise<any>) =>
          this.prisma.runWithTenant(tenantId, fn);

    const branch = await run((tx) =>
      tx.branch.findFirst({
        where: { id: branchId, tenant_id: tenantId, deleted_at: null },
      }),
    );

    return branch?.code;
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
    if (!portId) {
      return;
    }

    const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.port.findFirst({
        where: { id: portId, tenant_id: tenantId, deleted_at: null },
      }),
    );

    if (!exists) {
      throw new NotFoundException(`${label} not found.`);
    }
  }

  private resolveQuotationCargo(dto: {
    packages?: CargoPackageDto[];
    length_m?: number;
    width_m?: number;
    height_m?: number;
    pieces?: number;
    volume_cbm?: number;
  }): {
    volume_cbm?: number;
    pieces?: number;
    packages: ReturnType<typeof resolveCargoPackage>[];
  } {
    if (dto.packages?.length) {
      const packages = dto.packages.map((pkg) => {
        try {
          return resolveCargoPackage(pkg);
        } catch (err) {
          throw new BadRequestException(
            err instanceof Error ? err.message : "Invalid cargo dimensions.",
          );
        }
      });
      return {
        volume_cbm: sumPackageCbm(packages),
        pieces: totalPieces(packages),
        packages,
      };
    }

    if (dto.length_m && dto.width_m && dto.height_m) {
      const pieces = dto.pieces ?? 1;
      const volume_cbm = cbmFromMeters(
        dto.length_m,
        dto.width_m,
        dto.height_m,
        pieces,
      );
      const pkg = resolveCargoPackage({
        length_m: dto.length_m,
        width_m: dto.width_m,
        height_m: dto.height_m,
        pieces,
      });
      return { volume_cbm, pieces, packages: [pkg] };
    }

    return {
      volume_cbm: dto.volume_cbm,
      pieces: dto.pieces,
      packages: [],
    };
  }

  private async replaceCargoPackages(
    tx: Prisma.TransactionClient,
    tenantId: string,
    quotationId: string,
    packages: ReturnType<typeof resolveCargoPackage>[],
  ) {
    if (!packages.length) return;

    await tx.quotationCargoPackage.deleteMany({
      where: { tenant_id: tenantId, quotation_id: quotationId },
    });

    await tx.quotationCargoPackage.createMany({
      data: packages.map((pkg, index) => ({
        tenant_id: tenantId,
        quotation_id: quotationId,
        length_cm: pkg.length_cm,
        width_cm: pkg.width_cm,
        height_cm: pkg.height_cm,
        gross_weight_kg: pkg.gross_weight_kg,
        pieces: pkg.pieces,
        cbm: pkg.cbm,
        sort_order: index,
      })),
    });
  }
}
