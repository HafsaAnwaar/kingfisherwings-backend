import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import {
  Invoice,
  InvoiceLine,
  InvoiceStatus,
  InvoiceType,
  Prisma,
} from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { lockInvoiceRow } from "../../common/utils/row-lock.util";
import { NumberGeneratorService } from "../organization/number-formats/number-generator.service";
import { PdfService } from "../../shared/pdf/pdf.service";
import { StorageService } from "../../shared/storage/storage.service";
import { EmailService } from "../../shared/email/email.service";
import { GlAutoPostService } from "../gl/gl-auto-post.service";
import { NotificationEmitterService } from "../notifications/notification-emitter.service";
import { WebhookDispatcherService } from "../public-api/webhook-dispatcher.service";
import { PaymentLinksService } from "../payments/payment-links.service";
import { PaymentNotificationsService } from "../payments/payment-notifications.service";
import { PaymentGatewaySettingsService } from "../payments/payment-gateway-settings.service";
import { portalLoginUrl } from "../payments/utils/frontend-url.util";
import {
  lineTotal,
  MasterLabelService,
} from "../masters/master-label.service";
import { resolveClientPdfBuffer } from "../../common/utils/client-pdf.util";
import { renderBrandedEmail } from "../../shared/email/branded-email.template";
import {
  assertJobTypeAccess,
  canAccessJobForInvoiceActor,
  invoiceOpsVisibilityScope,
  seesAllJobDepartments,
} from "../../common/utils/job-type-access.util";
import {
  assertInvoiceSideAccess,
  hasAnyInvoiceSide,
  InvoiceSideFlags,
  invoiceTypesAllowed,
} from "./utils/invoice-side-access.util";

export type InvoiceActorOpts = {
  userId?: string | null;
  role?: string | null;
  permissions?: string[] | null;
};
import {
  CreateCreditNoteDto,
  CreateDebitNoteDto,
  CreateInvoiceDto,
  CreateInvoiceLineDto,
  CreatePurchaseInvoiceDto,
  InvoiceQueryDto,
  SendInvoiceEmailDto,
  StoreInvoicePdfDto,
  UpdateInvoiceDto,
  UpdateInvoiceLineDto,
} from "./dto/invoice.dto";

const EDITABLE_STATUSES: InvoiceStatus[] = ["DRAFT"];
const DELETABLE_STATUSES: InvoiceStatus[] = ["DRAFT", "CANCELLED", "VOID"];
const PDF_DOWNLOADABLE_STATUSES: InvoiceStatus[] = [
  "DRAFT",
  "POSTED",
  "SENT",
  "PARTIALLY_PAID",
  "PAID",
];

@Injectable()
export class InvoicesService {
  private readonly logger = new Logger(InvoicesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly numberGenerator: NumberGeneratorService,
    private readonly pdfService: PdfService,
    private readonly storage: StorageService,
    private readonly emailService: EmailService,
    private readonly glAutoPost: GlAutoPostService,
    private readonly notifications: NotificationEmitterService,
    private readonly webhooks: WebhookDispatcherService,
    private readonly paymentLinks: PaymentLinksService,
    private readonly paymentMailer: PaymentNotificationsService,
    private readonly paymentGateway: PaymentGatewaySettingsService,
    private readonly masterLabels: MasterLabelService,
  ) {}

  async findAll(
    tenantId: string,
    query: InvoiceQueryDto,
    invoiceType?: InvoiceType,
    permissions?: string[],
    actor?: InvoiceActorOpts,
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const actorOpts: InvoiceActorOpts = {
      userId: actor?.userId,
      role: actor?.role,
      permissions: actor?.permissions ?? permissions,
    };

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const flags = await this.loadInvoiceSideFlags(tx, tenantId, actorOpts);
      if (!hasAnyInvoiceSide(flags, actorOpts)) {
        return {
          data: [],
          meta: { page, limit, total: 0, totalPages: 1 },
        };
      }

      const actorDepartmentId = await this.loadActorDepartmentId(
        tx,
        tenantId,
        actorOpts,
      );
      const where = this.buildWhere(
        tenantId,
        query,
        invoiceType,
        actorOpts,
        flags,
        actorDepartmentId,
      );

      const [rows, total] = await Promise.all([
        tx.invoice.findMany({
          where,
          include: {
            party: { select: { id: true, name: true, code: true } },
            job: { select: { id: true, job_number: true } },
          },
          skip: (page - 1) * limit,
          take: limit,
          orderBy: { invoice_date: "desc" },
        }),
        tx.invoice.count({ where }),
      ]);

      const data = rows.map((row) => ({
        ...row,
        id: row.id,
        invoice_id: row.id,
        party: row.party
          ? { ...row.party, party_id: row.party.id }
          : null,
      }));

      return {
        data,
        meta: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
      };
    });
  }

  async findOne(
    tenantId: string,
    id: string,
    permissions?: string[],
    actor?: InvoiceActorOpts,
  ) {
    const actorOpts: InvoiceActorOpts = {
      userId: actor?.userId,
      role: actor?.role,
      permissions: actor?.permissions ?? permissions,
    };
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id, tenant_id: tenantId, deleted_at: null },
        include: {
          party: {
            select: {
              id: true,
              name: true,
              code: true,
              vat_number: true,
              email: true,
              phone: true,
              address: true,
              city: true,
            },
          },
          job: {
            select: {
              id: true,
              job_number: true,
              job_type: true,
              department_id: true,
              ops_user_id: true,
              origin_port_id: true,
              dest_port_id: true,
              commodity: true,
              gross_weight: true,
              volume_cbm: true,
              etd: true,
              eta: true,
              air_details: true,
              sea_fcl_details: {
                include: {
                  containers: {
                    where: { deleted_at: null },
                    select: { container_number: true },
                  },
                },
              },
              sea_lcl_details: true,
            },
          },
          company: { select: { id: true, name: true, vat_number: true } },
          credited_invoice: { select: { id: true, invoice_number: true } },
          lines: {
            where: { deleted_at: null },
            orderBy: { sort_order: "asc" },
          },
        },
      });

      if (!invoice) {
        throw new NotFoundException("Invoice not found.");
      }

      const flags = await this.loadInvoiceSideFlags(tx, tenantId, actorOpts);
      assertInvoiceSideAccess(invoice.invoice_type, flags, actorOpts);

      const actorDepartmentId = await this.loadActorDepartmentId(
        tx,
        tenantId,
        actorOpts,
      );
      if (
        !canAccessJobForInvoiceActor(invoice.job, {
          ...actorOpts,
          actorDepartmentId,
        })
      ) {
        throw new ForbiddenException(
          "You do not have access to invoices for this job.",
        );
      }
      // Manual invoices (no job) are always visible when side flag allows.

      const [parties, chargeCodes, taxRates, shipment] = await Promise.all([
        this.masterLabels.resolvePartiesWithPrimaryContact(
          tenantId,
          [invoice.party_id],
          tx,
        ),
        this.masterLabels.resolveChargeCodes(
          tenantId,
          invoice.lines.map((l) => l.charge_code_id),
          tx,
        ),
        this.masterLabels.resolveTaxRates(
          tenantId,
          invoice.lines.map((l) => l.tax_rate_id),
          tx,
        ),
        invoice.job
          ? this.masterLabels.buildJobShipmentSummary(
              tenantId,
              invoice.job,
              tx,
            )
          : Promise.resolve(null),
      ]);

      const billTo = parties.get(invoice.party_id);
      const party = billTo
        ? {
            id: billTo.id,
            name: billTo.name,
            code: billTo.code ?? invoice.party?.code ?? null,
            vat_number: billTo.vat_number ?? invoice.party?.vat_number ?? null,
            email: billTo.email ?? invoice.party?.email ?? null,
            phone: billTo.phone ?? null,
            address: billTo.address ?? null,
            city: invoice.party?.city ?? null,
            primary_contact: billTo.primary_contact ?? null,
          }
        : invoice.party
          ? {
              ...invoice.party,
              phone: null,
              address: invoice.party.address ?? null,
              primary_contact: null,
            }
          : null;

      const lines = invoice.lines.map((line) => {
        const charge = line.charge_code_id
          ? chargeCodes.get(line.charge_code_id)
          : undefined;
        const tax = line.tax_rate_id
          ? taxRates.get(line.tax_rate_id)
          : undefined;
        return {
          ...line,
          charge_code: charge?.code ?? null,
          charge_code_name: charge?.name ?? null,
          unit: charge?.unit ?? null,
          tax_percent: tax?.rate ?? null,
          line_total: lineTotal(line.amount, line.tax_amount),
        };
      });

      const { job, ...rest } = invoice;

      return {
        ...rest,
        id: invoice.id,
        invoice_id: invoice.id,
        job_id: invoice.job_id,
        job_number: job?.job_number ?? null,
        job: job
          ? {
              id: job.id,
              job_number: job.job_number,
              job_type: job.job_type,
            }
          : null,
        party: party
          ? {
              ...party,
              party_id: party.id,
            }
          : null,
        party_name: party?.name ?? null,
        party_phone: party?.phone ?? null,
        party_email: party?.email ?? null,
        shipment,
        lines,
        actions: {
          can_edit: EDITABLE_STATUSES.includes(invoice.status),
          can_download: PDF_DOWNLOADABLE_STATUSES.includes(invoice.status),
        },
      };
    });
  }

  /** Assert invoice type for credit/debit note route aliases. */
  async assertNoteType(
    tenantId: string,
    id: string,
    expected: "CREDIT_NOTE" | "DEBIT_NOTE",
    permissions?: string[],
    actor?: InvoiceActorOpts,
  ) {
    const invoice = await this.findOne(tenantId, id, permissions, actor);
    if (invoice.invoice_type !== expected) {
      throw new BadRequestException(
        `Expected a ${expected === "CREDIT_NOTE" ? "credit" : "debit"} note.`,
      );
    }
    return invoice;
  }

  /**
   * Lightweight invoice timeline from AuditLog (staff-activity + other writers).
   */
  async getHistory(
    tenantId: string,
    id: string,
    permissions?: string[],
    actor?: InvoiceActorOpts,
  ) {
    await this.findOne(tenantId, id, permissions, actor);
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const rows = await tx.auditLog.findMany({
        where: {
          tenant_id: tenantId,
          entity_id: id,
          OR: [
            { entity: { equals: "Invoice", mode: "insensitive" } },
            { entity: { equals: "INVOICE", mode: "insensitive" } },
          ],
        },
        orderBy: { created_at: "desc" },
        take: 200,
      });
      const actorIds = [
        ...new Set(rows.map((r) => r.user_id).filter(Boolean) as string[]),
      ];
      const users =
        actorIds.length === 0
          ? []
          : await tx.user.findMany({
              where: { id: { in: actorIds }, tenant_id: tenantId },
              select: {
                id: true,
                first_name: true,
                last_name: true,
                email: true,
              },
            });
      const byId = new Map(
        users.map((u) => [
          u.id,
          {
            id: u.id,
            name:
              [u.first_name, u.last_name].filter(Boolean).join(" ").trim() ||
              u.email,
          },
        ]),
      );
      return {
        success: true,
        data: rows.map((r) => ({
          id: r.id,
          at: r.created_at,
          action: r.action,
          entity: r.entity,
          entity_id: r.entity_id,
          old_values: r.old_values,
          new_values: r.new_values,
          actor: r.user_id ? (byId.get(r.user_id) ?? null) : null,
          performed_by_name: r.user_id
            ? (byId.get(r.user_id)?.name ?? null)
            : null,
        })),
      };
    });
  }

  async create(
    tenantId: string,
    dto: CreateInvoiceDto,
    actorId: string | undefined,
    invoiceType: InvoiceType = "CUSTOMER_INVOICE",
    permissions?: string[],
    actor?: InvoiceActorOpts,
  ) {
    const actorOpts: InvoiceActorOpts = {
      userId: actorId ?? actor?.userId,
      role: actor?.role,
      permissions: actor?.permissions ?? permissions,
    };
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      const flags = await this.loadInvoiceSideFlags(tx, tenantId, actorOpts);
      assertInvoiceSideAccess(invoiceType, flags, actorOpts);
    });

    await this.assertPartyExists(tenantId, dto.party_id);
    if (dto.job_id) {
      const job = await this.assertJobExists(tenantId, dto.job_id);
      assertJobTypeAccess(
        actorOpts.permissions,
        job.job_type,
        "write",
        actorOpts.role,
      );
      const dept = await this.prisma.runWithTenant(tenantId, (tx) =>
        this.loadActorDepartmentId(tx, tenantId, actorOpts),
      );
      if (
        !canAccessJobForInvoiceActor(job, {
          ...actorOpts,
          actorDepartmentId: dept,
        })
      ) {
        throw new ForbiddenException(
          "You do not have access to create invoices for this job.",
        );
      }
    }

    const companyId =
      dto.company_id ?? (await this.resolveDefaultCompanyId(tenantId));
    if (companyId) await this.assertCompanyExists(tenantId, companyId);

    const docType =
      invoiceType === "PURCHASE_INVOICE"
        ? "PURCHASE_INVOICE"
        : invoiceType === "CREDIT_NOTE"
          ? "CREDIT_NOTE"
          : invoiceType === "DEBIT_NOTE"
            ? "DEBIT_NOTE"
            : "INVOICE";

    const invoiceNumber = await this.numberGenerator.generate(
      tenantId,
      docType,
    );

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const party = await tx.party.findFirst({
        where: { id: dto.party_id, tenant_id: tenantId, deleted_at: null },
      });

      const invoice = await tx.invoice.create({
        data: {
          tenant_id: tenantId,
          company_id: companyId,
          invoice_number: invoiceNumber,
          invoice_type: invoiceType,
          status: "DRAFT",
          job_id: dto.job_id,
          party_id: dto.party_id,
          vendor_quote_id: dto.vendor_quote_id,
          branch_id: dto.branch_id,
          department_id: dto.department_id,
          invoice_date: dto.invoice_date
            ? new Date(dto.invoice_date)
            : new Date(),
          due_date: dto.due_date ? new Date(dto.due_date) : undefined,
          currency_code: dto.currency_code,
          exchange_rate: dto.exchange_rate ?? 1,
          vat_rate: dto.vat_rate ?? 0,
          party_vat_number: party?.vat_number,
          lpo_number: dto.lpo_number,
          remarks: dto.remarks,
          internal_notes: dto.internal_notes,
          created_by: actorId,
          updated_by: actorId,
        },
      });

      if (dto.lines?.length) {
        for (const [index, line] of dto.lines.entries()) {
          await this.createLineInternal(
            tx,
            tenantId,
            invoice.id,
            {
              ...line,
              job_id: line.job_id ?? dto.job_id,
            },
            actorId,
            index,
            invoice.vat_rate,
          );
          if (line.job_charge_id) {
            await tx.jobCharge.updateMany({
              where: {
                id: line.job_charge_id,
                tenant_id: tenantId,
                deleted_at: null,
              },
              data: { is_invoiced: true, updated_by: actorId },
            });
          }
        }
      }

      const created = await this.recalculateAndReturn(
        tx,
        tenantId,
        invoice.id,
      );
      // FE navigates to /invoices/:id — expose unambiguous invoice id at the
      // top level and avoid nested party.id colliding with invoice.id.
      return this.shapeCreateResponse(created);
    });
  }

  async createFromJobSelected(
    tenantId: string,
    jobId: string,
    chargeIds: string[],
    actorId?: string,
    permissions?: string[],
    actor?: InvoiceActorOpts,
  ) {
    return this.createFromJob(
      tenantId,
      jobId,
      actorId,
      chargeIds,
      permissions,
      actor,
    );
  }

  /**
   * Cost lines eligible for purchase invoice: have a cost side and are not
   * already on a non-cancelled PURCHASE_INVOICE (sale invoices must not block PI).
   */
  async findPendingPurchaseCharges(
    tenantId: string,
    jobId: string,
    chargeIds?: string[],
  ) {
    return this.prisma.runWithTenant(tenantId, (tx) =>
      this.findPendingPurchaseChargesTx(tx, tenantId, jobId, chargeIds),
    );
  }

  private async findPendingPurchaseChargesTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    jobId: string,
    chargeIds?: string[],
  ) {
    const charges = await tx.jobCharge.findMany({
      where: {
        tenant_id: tenantId,
        job_id: jobId,
        deleted_at: null,
        OR: [{ is_cost: true }, { cost_amount: { not: null } }],
        ...(chargeIds?.length ? { id: { in: chargeIds } } : {}),
      },
      orderBy: [{ line_no: "asc" }, { created_at: "asc" }],
    });
    if (!charges.length) return [];

    // InvoiceLine.job_charge_id is unique — any active invoice line blocks a new PI line.
    const linked = await tx.invoiceLine.findMany({
      where: {
        tenant_id: tenantId,
        job_charge_id: { in: charges.map((c) => c.id) },
        deleted_at: null,
        invoice: {
          tenant_id: tenantId,
          deleted_at: null,
          status: { notIn: ["CANCELLED", "VOID"] },
        },
      },
      select: { job_charge_id: true },
    });
    const taken = new Set(
      linked.map((l) => l.job_charge_id).filter(Boolean) as string[],
    );
    return charges.filter(
      (c) => (c.is_cost || c.cost_amount != null) && !taken.has(c.id),
    );
  }

  async createPurchaseFromJob(
    tenantId: string,
    jobId: string,
    chargeIds: string[] | undefined,
    actorId?: string,
    actor?: InvoiceActorOpts,
  ) {
    const actorOpts: InvoiceActorOpts = {
      userId: actorId ?? actor?.userId,
      role: actor?.role,
      permissions: actor?.permissions,
    };
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      const flags = await this.loadInvoiceSideFlags(tx, tenantId, actorOpts);
      assertInvoiceSideAccess("PURCHASE_INVOICE", flags, actorOpts);
    });

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.findFirst({
        where: { id: jobId, tenant_id: tenantId, deleted_at: null },
      });
      if (!job) throw new NotFoundException("Job not found.");

      const dept = await this.loadActorDepartmentId(tx, tenantId, actorOpts);
      if (
        !canAccessJobForInvoiceActor(job, {
          ...actorOpts,
          actorDepartmentId: dept,
        })
      ) {
        throw new ForbiddenException(
          "You do not have access to create invoices for this job.",
        );
      }

      const charges = await this.findPendingPurchaseChargesTx(
        tx,
        tenantId,
        jobId,
        chargeIds,
      );
      if (!charges.length) {
        throw new BadRequestException(
          "No uninvoiced cost charges on this job.",
        );
      }
      const vendorId =
        charges[0].cost_party_id ?? charges[0].party_id ?? null;
      if (!vendorId) {
        throw new BadRequestException(
          "Cost charges must have a vendor (cost_party_id) to create a purchase invoice.",
        );
      }

      // Single-PI path: only charges matching the first vendor + currency
      const currency =
        charges[0].cost_currency ?? charges[0].currency_code;
      const sameGroup = charges.filter((c) => {
        const v = c.cost_party_id ?? c.party_id;
        const cur = c.cost_currency ?? c.currency_code;
        return v === vendorId && cur === currency;
      });

      return this.createPurchaseInvoiceFromChargesTx(
        tx,
        tenantId,
        job,
        sameGroup,
        vendorId,
        actorId,
      );
    });
  }

  /**
   * One DRAFT PURCHASE_INVOICE per vendor + currency group.
   */
  async createBulkPurchaseFromJob(
    tenantId: string,
    jobId: string,
    chargeIds: string[] | undefined,
    actorId?: string,
  ) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.findFirst({
        where: { id: jobId, tenant_id: tenantId, deleted_at: null },
      });
      if (!job) throw new NotFoundException("Job not found.");

      const charges = await this.findPendingPurchaseChargesTx(
        tx,
        tenantId,
        jobId,
        chargeIds,
      );
      if (!charges.length) {
        throw new BadRequestException(
          "No pending cost charges for bulk purchase invoice.",
        );
      }

      const missingVendor = charges.filter(
        (c) => !(c.cost_party_id ?? c.party_id),
      );
      if (missingVendor.length) {
        throw new BadRequestException(
          `${missingVendor.length} cost charge(s) missing vendor (cost_party_id).`,
        );
      }

      const groups = new Map<string, typeof charges>();
      for (const c of charges) {
        const vendorId = (c.cost_party_id ?? c.party_id)!;
        const currency = c.cost_currency ?? c.currency_code;
        const key = `${vendorId}::${currency}`;
        const list = groups.get(key) ?? [];
        list.push(c);
        groups.set(key, list);
      }

      const invoices = [];
      for (const group of groups.values()) {
        const vendorId = (group[0].cost_party_id ?? group[0].party_id)!;
        invoices.push(
          await this.createPurchaseInvoiceFromChargesTx(
            tx,
            tenantId,
            job,
            group,
            vendorId,
            actorId,
          ),
        );
      }
      return invoices;
    });
  }

  private async createPurchaseInvoiceFromChargesTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    job: { id: string; company_id: string | null; branch_id: string | null; department_id: string | null },
    charges: Array<{
      id: string;
      charge_code_id: string;
      description: string;
      quantity: Prisma.Decimal | null;
      amount: Prisma.Decimal;
      tax_amount: Prisma.Decimal | null;
      tax_rate_id: string | null;
      cost_amount: Prisma.Decimal | null;
      cost_tax_amount: Prisma.Decimal | null;
      cost_currency: string | null;
      currency_code: string;
      cost_ex_rate: Prisma.Decimal | null;
      exchange_rate: Prisma.Decimal | null;
    }>,
    vendorId: string,
    actorId?: string,
  ) {
    const invoiceNumber = await this.numberGenerator.generate(
      tenantId,
      "PURCHASE_INVOICE",
    );

    const defaultTax = await tx.taxRate.findFirst({
      where: {
        tenant_id: tenantId,
        deleted_at: null,
        is_active: true,
        is_default: true,
      },
      orderBy: { effective_from: "desc" },
    });
    const defaultVatRate = defaultTax ? Number(defaultTax.rate) : 0;
    const currency =
      charges[0].cost_currency ?? charges[0].currency_code;
    const exRate = Number(
      charges[0].cost_ex_rate ?? charges[0].exchange_rate ?? 1,
    );

    const invoice = await tx.invoice.create({
      data: {
        tenant_id: tenantId,
        company_id: job.company_id,
        invoice_number: invoiceNumber,
        invoice_type: "PURCHASE_INVOICE",
        status: "DRAFT",
        job_id: job.id,
        party_id: vendorId,
        branch_id: job.branch_id,
        department_id: job.department_id,
        currency_code: currency,
        exchange_rate: exRate,
        vat_rate: defaultVatRate,
        created_by: actorId,
        updated_by: actorId,
      },
    });

    for (const [index, charge] of charges.entries()) {
      const amount = Number(charge.cost_amount ?? charge.amount);
      const tax = Number(charge.cost_tax_amount ?? charge.tax_amount ?? 0);
      const qty = Number(charge.quantity ?? 1);
      const unitPrice = qty > 0 ? amount / qty : amount;
      const lineTaxRate =
        amount > 0 && tax > 0
          ? Math.round((tax / amount) * 10000) / 100
          : tax > 0
            ? defaultVatRate
            : 0;

      await tx.invoiceLine.create({
        data: {
          tenant_id: tenantId,
          invoice_id: invoice.id,
          job_id: job.id,
          job_charge_id: charge.id,
          charge_code_id: charge.charge_code_id,
          description: charge.description,
          quantity: qty,
          unit_price: unitPrice,
          amount,
          tax_rate_id: charge.tax_rate_id,
          tax_rate: lineTaxRate,
          tax_amount: tax,
          is_taxable: tax > 0,
          sort_order: index,
          created_by: actorId,
          updated_by: actorId,
        },
      });

      await tx.jobCharge.update({
        where: { id: charge.id },
        data: { is_invoiced: true, updated_by: actorId },
      });
    }

    return this.recalculateAndReturn(tx, tenantId, invoice.id);
  }

  async createFromJob(
    tenantId: string,
    jobId: string,
    actorId?: string,
    chargeIds?: string[],
    permissions?: string[],
    actor?: InvoiceActorOpts,
  ) {
    const actorOpts: InvoiceActorOpts = {
      userId: actorId ?? actor?.userId,
      role: actor?.role,
      permissions: actor?.permissions ?? permissions,
    };
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      const flags = await this.loadInvoiceSideFlags(tx, tenantId, actorOpts);
      assertInvoiceSideAccess("CUSTOMER_INVOICE", flags, actorOpts);
    });

    const invoiceNumber = await this.numberGenerator.generate(
      tenantId,
      "INVOICE",
    );

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const job = await tx.job.findFirst({
        where: { id: jobId, tenant_id: tenantId, deleted_at: null },
        include: {
          charges: {
            where: {
              deleted_at: null,
              is_billable: true,
              is_cost: false,
              is_invoiced: false,
              ...(chargeIds?.length ? { id: { in: chargeIds } } : {}),
            },
          },
        },
      });

      if (!job) {
        throw new NotFoundException("Job not found.");
      }

      assertJobTypeAccess(
        actorOpts.permissions,
        job.job_type,
        "write",
        actorOpts.role,
      );
      const dept = await this.loadActorDepartmentId(tx, tenantId, actorOpts);
      if (
        !canAccessJobForInvoiceActor(job, {
          ...actorOpts,
          actorDepartmentId: dept,
        })
      ) {
        throw new ForbiddenException(
          "You do not have access to create invoices for this job.",
        );
      }

      if (!job.charges.length) {
        throw new BadRequestException(
          "No uninvoiced billable revenue charges on this job.",
        );
      }

      const customerId =
        job.charges[0].sale_party_id ??
        job.billing_party_id ??
        job.shipper_id ??
        job.consignee_id;
      if (!customerId) {
        throw new BadRequestException(
          "Job must have a shipper, consignee, or sale bill-to to invoice.",
        );
      }

      const defaultTax = await tx.taxRate.findFirst({
        where: {
          tenant_id: tenantId,
          deleted_at: null,
          is_active: true,
          is_default: true,
        },
        orderBy: { effective_from: "desc" },
      });
      const defaultVatRate = defaultTax ? Number(defaultTax.rate) : 0;

      const invoice = await tx.invoice.create({
        data: {
          tenant_id: tenantId,
          company_id: job.company_id,
          invoice_number: invoiceNumber,
          invoice_type: "CUSTOMER_INVOICE",
          status: "DRAFT",
          job_id: jobId,
          party_id: customerId,
          branch_id: job.branch_id,
          department_id: job.department_id,
          currency_code:
            job.charges[0].sale_currency ?? job.charges[0].currency_code,
          exchange_rate:
            job.charges[0].sale_ex_rate ?? job.charges[0].exchange_rate,
          vat_rate: defaultVatRate,
          created_by: actorId,
          updated_by: actorId,
        },
      });

      for (const [index, charge] of job.charges.entries()) {
        const chargeAmount = Number(charge.sale_amount ?? charge.amount);
        const chargeTax = Number(charge.sale_tax_amount ?? charge.tax_amount);
        const qty = Number(charge.sale_qty ?? charge.quantity ?? 1);
        const unitPrice = qty > 0 ? chargeAmount / qty : chargeAmount;
        const lineTaxRate =
          chargeAmount > 0 && chargeTax > 0
            ? Math.round((chargeTax / chargeAmount) * 10000) / 100
            : chargeTax > 0
              ? defaultVatRate
              : 0;

        await tx.invoiceLine.create({
          data: {
            tenant_id: tenantId,
            invoice_id: invoice.id,
            job_id: jobId,
            job_charge_id: charge.id,
            charge_code_id: charge.charge_code_id,
            description: charge.description,
            quantity: qty,
            unit_price: unitPrice,
            amount: chargeAmount,
            tax_rate_id: charge.sale_tax_rate_id ?? charge.tax_rate_id,
            tax_rate: lineTaxRate,
            tax_amount: chargeTax,
            is_taxable: chargeTax > 0,
            sort_order: index,
            created_by: actorId,
            updated_by: actorId,
          },
        });

        await tx.jobCharge.update({
          where: { id: charge.id },
          data: { is_invoiced: true, updated_by: actorId },
        });
      }

      const created = await this.recalculateAndReturn(
        tx,
        tenantId,
        invoice.id,
      );
      return this.shapeCreateResponse(created);
    });
  }

  /** Air import storage — single charge DRAFT invoice (must run inside caller transaction). */
  async createStorageDraftFromJobCharge(
    tenantId: string,
    jobId: string,
    jobChargeId: string,
    partyId: string,
    actorId: string | undefined,
    tx: Prisma.TransactionClient,
  ) {
    const job = await tx.job.findFirst({
      where: { id: jobId, tenant_id: tenantId, deleted_at: null },
    });
    if (!job) throw new NotFoundException("Job not found.");

    const charge = await tx.jobCharge.findFirst({
      where: {
        id: jobChargeId,
        job_id: jobId,
        tenant_id: tenantId,
        deleted_at: null,
        is_invoiced: false,
        is_billable: true,
        is_cost: false,
      },
    });
    if (!charge)
      throw new NotFoundException(
        "Storage charge not found or already invoiced.",
      );

    const invoiceNumber = await this.numberGenerator.generate(
      tenantId,
      "INVOICE",
    );
    const defaultTax = await tx.taxRate.findFirst({
      where: {
        tenant_id: tenantId,
        deleted_at: null,
        is_active: true,
        is_default: true,
      },
      orderBy: { effective_from: "desc" },
    });
    const defaultVatRate = defaultTax ? Number(defaultTax.rate) : 0;

    const chargeAmount = Number(charge.amount);
    const chargeTax = Number(charge.tax_amount);
    const lineTaxRate =
      chargeAmount > 0 && chargeTax > 0
        ? Math.round((chargeTax / chargeAmount) * 10000) / 100
        : chargeTax > 0
          ? defaultVatRate
          : 0;

    const invoice = await tx.invoice.create({
      data: {
        tenant_id: tenantId,
        company_id: job.company_id,
        invoice_number: invoiceNumber,
        invoice_type: "CUSTOMER_INVOICE",
        status: "DRAFT",
        job_id: jobId,
        party_id: partyId,
        branch_id: job.branch_id,
        department_id: job.department_id,
        currency_code: charge.currency_code,
        exchange_rate: charge.exchange_rate,
        vat_rate: defaultVatRate,
        remarks: "Air import storage charges",
        created_by: actorId,
        updated_by: actorId,
      },
    });

    await tx.invoiceLine.create({
      data: {
        tenant_id: tenantId,
        invoice_id: invoice.id,
        job_id: jobId,
        job_charge_id: charge.id,
        charge_code_id: charge.charge_code_id,
        description: charge.description,
        quantity: charge.quantity,
        unit_price: charge.unit_price,
        amount: charge.amount,
        tax_rate_id: charge.tax_rate_id,
        tax_rate: lineTaxRate,
        tax_amount: charge.tax_amount,
        is_taxable: chargeTax > 0,
        sort_order: 0,
        created_by: actorId,
        updated_by: actorId,
      },
    });

    await tx.jobCharge.update({
      where: { id: charge.id },
      data: { is_invoiced: true, updated_by: actorId },
    });

    return this.recalculateAndReturn(tx, tenantId, invoice.id);
  }

  /** WMS storage — DRAFT customer invoice created inside the caller's transaction. */
  async createWmsStorageDraft(
    tenantId: string,
    params: {
      partyId: string;
      companyId?: string | null;
      currencyCode: string;
      remarks?: string;
      lines: Array<{
        description: string;
        quantity: number;
        unitPrice: number;
        amount: number;
      }>;
      actorId?: string;
    },
    tx: Prisma.TransactionClient,
  ) {
    if (!params.lines.length)
      throw new BadRequestException(
        "Storage invoice requires at least one line.",
      );
    const invoiceNumber = await this.numberGenerator.generate(
      tenantId,
      "INVOICE",
    );
    const defaultTax = await tx.taxRate.findFirst({
      where: {
        tenant_id: tenantId,
        deleted_at: null,
        is_active: true,
        is_default: true,
      },
      orderBy: { effective_from: "desc" },
    });
    const taxRate = defaultTax ? Number(defaultTax.rate) : 0;
    const invoice = await tx.invoice.create({
      data: {
        tenant_id: tenantId,
        company_id: params.companyId,
        invoice_number: invoiceNumber,
        invoice_type: "CUSTOMER_INVOICE",
        status: "DRAFT",
        party_id: params.partyId,
        currency_code: params.currencyCode.toUpperCase(),
        exchange_rate: 1,
        vat_rate: taxRate,
        remarks: params.remarks,
        created_by: params.actorId,
        updated_by: params.actorId,
      },
    });

    await tx.invoiceLine.createMany({
      data: params.lines.map((line, index) => ({
        tenant_id: tenantId,
        invoice_id: invoice.id,
        description: line.description,
        quantity: line.quantity,
        unit_price: line.unitPrice,
        amount: line.amount,
        tax_rate_id: defaultTax?.id,
        tax_rate: taxRate,
        tax_amount: Math.round(line.amount * taxRate * 100) / 10000,
        is_taxable: taxRate > 0,
        sort_order: index,
        created_by: params.actorId,
        updated_by: params.actorId,
      })),
    });
    return this.recalculateAndReturn(tx, tenantId, invoice.id);
  }

  async createCreditNote(
    tenantId: string,
    dto: CreateCreditNoteDto,
    actorId?: string,
    actor?: InvoiceActorOpts,
  ) {
    const actorOpts: InvoiceActorOpts = {
      userId: actorId ?? actor?.userId,
      role: actor?.role,
      permissions: actor?.permissions,
    };
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      const flags = await this.loadInvoiceSideFlags(tx, tenantId, actorOpts);
      assertInvoiceSideAccess("CREDIT_NOTE", flags, actorOpts);
    });

    // Path A: against a posted customer invoice (classic).
    // Path B: job ledger only — advance / receipt without an invoice.
    if (!dto.credited_invoice_id) {
      return this.createJobLedgerNote(
        tenantId,
        "CREDIT_NOTE",
        dto,
        actorId,
        actorOpts,
      );
    }

    const original = await this.findOne(
      tenantId,
      dto.credited_invoice_id,
      actorOpts.permissions ?? undefined,
      actorOpts,
    );

    if (original.invoice_type !== "CUSTOMER_INVOICE") {
      throw new BadRequestException(
        "Credit notes can only be issued against customer invoices.",
      );
    }

    if (
      !["POSTED", "SENT", "PARTIALLY_PAID", "PAID"].includes(original.status)
    ) {
      throw new BadRequestException(
        "Original invoice must be posted before issuing a credit note.",
      );
    }

    const lines =
      dto.lines ??
      original.lines.map((l) => ({
        description: l.description,
        quantity: Number(l.quantity),
        unit_price: Number(l.unit_price),
        charge_code_id: l.charge_code_id ?? undefined,
        tax_rate_id: l.tax_rate_id ?? undefined,
        is_taxable: l.is_taxable,
      }));

    if (!lines.length) {
      throw new BadRequestException("Credit note requires at least one line.");
    }

    const companyId =
      original.company_id ?? (await this.resolveDefaultCompanyId(tenantId));
    const invoiceNumber = await this.numberGenerator.generate(
      tenantId,
      "CREDIT_NOTE",
    );

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const creditNote = await tx.invoice.create({
        data: {
          tenant_id: tenantId,
          company_id: companyId,
          invoice_number: invoiceNumber,
          invoice_type: "CREDIT_NOTE",
          status: "DRAFT",
          job_id: dto.job_id ?? original.job_id,
          party_id: original.party_id,
          branch_id: original.branch_id,
          department_id: original.department_id,
          credited_invoice_id: original.id,
          currency_code: original.currency_code,
          exchange_rate: original.exchange_rate,
          vat_rate: original.vat_rate,
          party_vat_number: original.party_vat_number,
          remarks: dto.description ?? dto.remarks,
          created_by: actorId,
          updated_by: actorId,
        },
      });

      for (const [index, line] of lines.entries()) {
        await this.createLineInternal(
          tx,
          tenantId,
          creditNote.id,
          line,
          actorId,
          index,
          creditNote.vat_rate,
        );
      }

      return this.recalculateAndReturn(tx, tenantId, creditNote.id);
    });
  }

  async createDebitNote(
    tenantId: string,
    dto: CreateDebitNoteDto,
    actorId?: string,
    actor?: InvoiceActorOpts,
  ) {
    const actorOpts: InvoiceActorOpts = {
      userId: actorId ?? actor?.userId,
      role: actor?.role,
      permissions: actor?.permissions,
    };
    await this.prisma.runWithTenant(tenantId, async (tx) => {
      const flags = await this.loadInvoiceSideFlags(tx, tenantId, actorOpts);
      assertInvoiceSideAccess("DEBIT_NOTE", flags, actorOpts);
    });

    if (!dto.credited_invoice_id) {
      return this.createJobLedgerNote(
        tenantId,
        "DEBIT_NOTE",
        dto,
        actorId,
        actorOpts,
      );
    }

    const original = await this.findOne(
      tenantId,
      dto.credited_invoice_id,
      actorOpts.permissions ?? undefined,
      actorOpts,
    );

    if (original.invoice_type !== "CUSTOMER_INVOICE") {
      throw new BadRequestException(
        "Debit notes can only be issued against customer invoices.",
      );
    }

    if (
      !["POSTED", "SENT", "PARTIALLY_PAID", "PAID"].includes(original.status)
    ) {
      throw new BadRequestException(
        "Original invoice must be posted before issuing a debit note.",
      );
    }

    if (!dto.lines?.length) {
      throw new BadRequestException(
        "Debit notes require at least one line (extra charge).",
      );
    }

    const lines = dto.lines;
    const companyId =
      original.company_id ?? (await this.resolveDefaultCompanyId(tenantId));
    const invoiceNumber = await this.numberGenerator.generate(
      tenantId,
      "DEBIT_NOTE",
    );

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const debitNote = await tx.invoice.create({
        data: {
          tenant_id: tenantId,
          company_id: companyId,
          invoice_number: invoiceNumber,
          invoice_type: "DEBIT_NOTE",
          status: "DRAFT",
          job_id: dto.job_id ?? original.job_id,
          party_id: original.party_id,
          branch_id: original.branch_id,
          department_id: original.department_id,
          credited_invoice_id: original.id,
          currency_code: original.currency_code,
          exchange_rate: original.exchange_rate,
          vat_rate: original.vat_rate,
          party_vat_number: original.party_vat_number,
          remarks: dto.description ?? dto.remarks,
          created_by: actorId,
          updated_by: actorId,
        },
      });

      for (const [index, line] of lines.entries()) {
        await this.createLineInternal(
          tx,
          tenantId,
          debitNote.id,
          line,
          actorId,
          index,
          debitNote.vat_rate,
        );
      }

      return this.recalculateAndReturn(tx, tenantId, debitNote.id);
    });
  }

  /**
   * Job-scoped CN/DN without a source invoice (advance receipts / charges).
   * Appears on the job and in party AR; customer portal can list/pay by job.
   */
  private async createJobLedgerNote(
    tenantId: string,
    type: "CREDIT_NOTE" | "DEBIT_NOTE",
    dto: CreateCreditNoteDto | CreateDebitNoteDto,
    actorId?: string,
    actor?: InvoiceActorOpts,
  ) {
    if (!dto.job_id || !dto.party_id) {
      throw new BadRequestException(
        `${type === "CREDIT_NOTE" ? "Credit" : "Debit"} note without an invoice requires job_id and party_id.`,
      );
    }
    if (!dto.lines?.length) {
      throw new BadRequestException(
        `${type === "CREDIT_NOTE" ? "Credit" : "Debit"} note requires at least one line.`,
      );
    }

    const actorOpts: InvoiceActorOpts = {
      userId: actorId ?? actor?.userId,
      role: actor?.role,
      permissions: actor?.permissions,
    };

    const job = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.job.findFirst({
        where: { id: dto.job_id!, tenant_id: tenantId, deleted_at: null },
        select: {
          id: true,
          company_id: true,
          branch_id: true,
          department_id: true,
          billing_party_id: true,
          job_type: true,
          ops_user_id: true,
        },
      }),
    );
    if (!job) throw new NotFoundException("Job not found.");

    const dept = await this.prisma.runWithTenant(tenantId, (tx) =>
      this.loadActorDepartmentId(tx, tenantId, actorOpts),
    );
    if (
      !canAccessJobForInvoiceActor(job, {
        ...actorOpts,
        actorDepartmentId: dept,
      })
    ) {
      throw new ForbiddenException(
        "You do not have access to create notes for this job.",
      );
    }

    const party = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.party.findFirst({
        where: { id: dto.party_id!, tenant_id: tenantId, deleted_at: null },
        select: { id: true, vat_number: true },
      }),
    );
    if (!party) throw new NotFoundException("Party not found.");

    const companyId =
      job.company_id ?? (await this.resolveDefaultCompanyId(tenantId));
    const currency =
      dto.currency_code?.toUpperCase() ??
      (await this.resolveDefaultCurrency(tenantId));
    const invoiceNumber = await this.numberGenerator.generate(tenantId, type);

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const note = await tx.invoice.create({
        data: {
          tenant_id: tenantId,
          company_id: companyId,
          invoice_number: invoiceNumber,
          invoice_type: type,
          status: "DRAFT",
          job_id: job.id,
          party_id: party.id,
          branch_id: job.branch_id,
          department_id: job.department_id,
          credited_invoice_id: null,
          currency_code: currency,
          vat_rate: 0,
          party_vat_number: party.vat_number,
          remarks: dto.description ?? dto.remarks,
          created_by: actorId,
          updated_by: actorId,
        },
      });

      for (const [index, line] of dto.lines!.entries()) {
        await this.createLineInternal(
          tx,
          tenantId,
          note.id,
          line,
          actorId,
          index,
          note.vat_rate,
        );
      }

      return this.recalculateAndReturn(tx, tenantId, note.id);
    });
  }

  async createPurchaseInvoice(
    tenantId: string,
    dto: CreatePurchaseInvoiceDto,
    actorId?: string,
    actor?: InvoiceActorOpts,
  ) {
    return this.create(
      tenantId,
      dto,
      actorId,
      "PURCHASE_INVOICE",
      actor?.permissions ?? undefined,
      actor,
    );
  }

  /**
   * After a vendor job offer is APPROVED — create + post a purchase invoice
   * from negotiated cost lines so admin can upload payment proofs (same as
   * customer↔admin remittance flow, opposite money direction).
   */
  async createFromVendorQuote(
    tenantId: string,
    vendorQuoteId: string,
    actorId?: string,
  ) {
    const existing = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.invoice.findFirst({
        where: {
          tenant_id: tenantId,
          vendor_quote_id: vendorQuoteId,
          deleted_at: null,
        },
        include: { lines: { where: { deleted_at: null } }, party: true },
      }),
    );
    if (existing) {
      return existing;
    }

    const quote = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.vendorQuote.findFirst({
        where: {
          id: vendorQuoteId,
          tenant_id: tenantId,
          deleted_at: null,
          status: "APPROVED",
        },
        include: {
          lines: { orderBy: { sort_order: "asc" } },
          job: {
            select: {
              id: true,
              company_id: true,
              branch_id: true,
              department_id: true,
            },
          },
        },
      }),
    );

    if (!quote) {
      throw new NotFoundException(
        "Approved vendor quote not found for purchase invoice.",
      );
    }

    const lines =
      quote.lines.length > 0
        ? quote.lines.map((line) => ({
            description: line.description,
            quantity: Number(line.quantity),
            unit_price: Number(line.unit_price),
          }))
        : [
            {
              description: "Vendor job offer cost",
              quantity: 1,
              unit_price: Number(quote.cost_total),
            },
          ];

    const draft = await this.createPurchaseInvoice(
      tenantId,
      {
        party_id: quote.vendor_party_id,
        job_id: quote.job_id,
        vendor_quote_id: quote.id,
        company_id: quote.job?.company_id ?? undefined,
        branch_id: quote.job?.branch_id ?? undefined,
        department_id: quote.job?.department_id ?? undefined,
        currency_code: quote.currency_code,
        remarks: `Auto-generated from approved vendor job offer ${quote.id}.`,
        internal_notes: `vendor_quote_id=${quote.id}`,
        lines,
      },
      actorId,
    );

    // Post so balance_due is live and payment proofs can be uploaded.
    return this.post(tenantId, draft.id, actorId);
  }

  async update(
    tenantId: string,
    id: string,
    dto: UpdateInvoiceDto,
    actorId?: string,
    actor?: InvoiceActorOpts,
  ) {
    const invoice = await this.findOne(tenantId, id, actor?.permissions ?? undefined, {
      userId: actorId ?? actor?.userId,
      role: actor?.role,
      permissions: actor?.permissions,
    });
    this.assertEditable(invoice);

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      await tx.invoice.update({
        where: { id },
        data: {
          ...(dto.party_id ? { party_id: dto.party_id } : {}),
          ...(dto.company_id !== undefined
            ? { company_id: dto.company_id }
            : {}),
          ...(dto.job_id !== undefined ? { job_id: dto.job_id } : {}),
          ...(dto.branch_id !== undefined ? { branch_id: dto.branch_id } : {}),
          ...(dto.department_id !== undefined
            ? { department_id: dto.department_id }
            : {}),
          ...(dto.currency_code ? { currency_code: dto.currency_code } : {}),
          ...(dto.exchange_rate !== undefined
            ? { exchange_rate: dto.exchange_rate }
            : {}),
          ...(dto.vat_rate !== undefined ? { vat_rate: dto.vat_rate } : {}),
          ...(dto.invoice_date
            ? { invoice_date: new Date(dto.invoice_date) }
            : {}),
          ...(dto.due_date !== undefined
            ? { due_date: dto.due_date ? new Date(dto.due_date) : null }
            : {}),
          ...(dto.lpo_number !== undefined
            ? { lpo_number: dto.lpo_number }
            : {}),
          ...(dto.description !== undefined || dto.remarks !== undefined
            ? { remarks: dto.description ?? dto.remarks }
            : {}),
          ...(dto.internal_notes !== undefined
            ? { internal_notes: dto.internal_notes }
            : {}),
          updated_by: actorId,
        },
      });

      return this.recalculateAndReturn(tx, tenantId, id);
    });
  }

  async softDelete(
    tenantId: string,
    id: string,
    actorId?: string,
    actor?: InvoiceActorOpts,
  ) {
    const invoice = await this.findOne(tenantId, id, actor?.permissions ?? undefined, {
      userId: actorId ?? actor?.userId,
      role: actor?.role,
      permissions: actor?.permissions,
    });
    this.assertDeletable(invoice);

    await this.prisma.runWithTenant(tenantId, async (tx) => {
      const lines = await tx.invoiceLine.findMany({
        where: { invoice_id: id, tenant_id: tenantId, deleted_at: null },
      });

      for (const line of lines) {
        if (line.job_charge_id) {
          await tx.jobCharge.update({
            where: { id: line.job_charge_id },
            data: { is_invoiced: false, updated_by: actorId },
          });
        }
      }

      await tx.invoice.update({
        where: { id },
        data: { deleted_at: new Date(), updated_by: actorId },
      });
    });
  }

  async addLine(
    tenantId: string,
    invoiceId: string,
    dto: CreateInvoiceLineDto,
    actorId?: string,
    actor?: InvoiceActorOpts,
  ) {
    const invoice = await this.findOne(
      tenantId,
      invoiceId,
      actor?.permissions ?? undefined,
      {
        userId: actorId ?? actor?.userId,
        role: actor?.role,
        permissions: actor?.permissions,
      },
    );
    this.assertEditable(invoice);

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const count = await tx.invoiceLine.count({
        where: { invoice_id: invoiceId, deleted_at: null },
      });
      await this.createLineInternal(
        tx,
        tenantId,
        invoiceId,
        dto,
        actorId,
        count,
        invoice.vat_rate,
      );
      const updated = await this.recalculateAndReturn(tx, tenantId, invoiceId);
      return this.shapeCreateResponse(updated);
    });
  }

  async updateLine(
    tenantId: string,
    invoiceId: string,
    lineId: string,
    dto: UpdateInvoiceLineDto,
    actorId?: string,
    actor?: InvoiceActorOpts,
  ) {
    const invoice = await this.findOne(
      tenantId,
      invoiceId,
      actor?.permissions ?? undefined,
      {
        userId: actorId ?? actor?.userId,
        role: actor?.role,
        permissions: actor?.permissions,
      },
    );
    this.assertEditable(invoice);

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const line = await tx.invoiceLine.findFirst({
        where: {
          id: lineId,
          invoice_id: invoiceId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!line) {
        throw new NotFoundException("Invoice line not found.");
      }

      const quantity = dto.quantity ?? Number(line.quantity);
      const unitPrice = dto.unit_price ?? Number(line.unit_price);
      const amount = quantity * unitPrice;
      const isTaxable = dto.is_taxable ?? line.is_taxable;
      const taxRate = isTaxable ? Number(invoice.vat_rate) : 0;
      const taxAmount = (amount * taxRate) / 100;

      await tx.invoiceLine.update({
        where: { id: lineId },
        data: {
          ...(dto.description ? { description: dto.description } : {}),
          ...(dto.quantity !== undefined ? { quantity } : {}),
          ...(dto.unit_price !== undefined ? { unit_price: unitPrice } : {}),
          amount,
          ...(dto.charge_code_id !== undefined
            ? { charge_code_id: dto.charge_code_id }
            : {}),
          ...(dto.tax_rate_id !== undefined
            ? { tax_rate_id: dto.tax_rate_id }
            : {}),
          is_taxable: isTaxable,
          tax_rate: taxRate,
          tax_amount: taxAmount,
          ...(dto.sort_order !== undefined
            ? { sort_order: dto.sort_order }
            : {}),
          updated_by: actorId,
        },
      });

      return this.recalculateAndReturn(tx, tenantId, invoiceId);
    });
  }

  async removeLine(
    tenantId: string,
    invoiceId: string,
    lineId: string,
    actorId?: string,
    actor?: InvoiceActorOpts,
  ) {
    const invoice = await this.findOne(
      tenantId,
      invoiceId,
      actor?.permissions ?? undefined,
      {
        userId: actorId ?? actor?.userId,
        role: actor?.role,
        permissions: actor?.permissions,
      },
    );
    this.assertEditable(invoice);

    await this.prisma.runWithTenant(tenantId, async (tx) => {
      const line = await tx.invoiceLine.findFirst({
        where: {
          id: lineId,
          invoice_id: invoiceId,
          tenant_id: tenantId,
          deleted_at: null,
        },
      });

      if (!line) {
        throw new NotFoundException("Invoice line not found.");
      }

      if (line.job_charge_id) {
        await tx.jobCharge.update({
          where: { id: line.job_charge_id },
          data: { is_invoiced: false, updated_by: actorId },
        });
      }

      await tx.invoiceLine.update({
        where: { id: lineId },
        data: { deleted_at: new Date(), updated_by: actorId },
      });
    });

    return this.prisma.runWithTenant(tenantId, (tx) =>
      this.recalculateAndReturn(tx, tenantId, invoiceId),
    );
  }

  async post(
    tenantId: string,
    id: string,
    actorId?: string,
    actor?: InvoiceActorOpts,
  ) {
    const invoice = await this.findOne(tenantId, id, actor?.permissions ?? undefined, {
      userId: actorId ?? actor?.userId,
      role: actor?.role,
      permissions: actor?.permissions,
    });

    if (invoice.status !== "DRAFT") {
      throw new BadRequestException("Only draft invoices can be posted.");
    }

    if (!invoice.lines.length) {
      throw new BadRequestException(
        "Invoice must have at least one line before posting.",
      );
    }

    const posted = await this.prisma.runWithTenant(tenantId, async (tx) => {
      const locked = await lockInvoiceRow(tx, tenantId, id);
      if (!locked || locked.status !== "DRAFT") {
        throw new BadRequestException("Only draft invoices can be posted.");
      }

      const updated = await tx.invoice.update({
        where: { id },
        data: {
          status: "POSTED",
          posted_at: new Date(),
          balance_due: invoice.balance_due ?? invoice.total_amount,
          amount_paid: invoice.amount_paid ?? 0,
          updated_by: actorId,
        },
        include: { lines: { where: { deleted_at: null } }, party: true },
      });

      if (
        invoice.credited_invoice_id &&
        (invoice.invoice_type === "CREDIT_NOTE" ||
          invoice.invoice_type === "DEBIT_NOTE")
      ) {
        const original = await lockInvoiceRow(
          tx,
          tenantId,
          invoice.credited_invoice_id,
        );
        if (original) {
          const delta = Number(invoice.total_amount);
          if (
            invoice.invoice_type === "CREDIT_NOTE" &&
            delta > Number(original.balance_due) + 0.005
          ) {
            throw new BadRequestException(
              `Credit note total (${delta}) exceeds original invoice balance due (${original.balance_due}).`,
            );
          }
          const signed =
            invoice.invoice_type === "CREDIT_NOTE" ? -delta : delta;
          const nextBalance = Math.max(
            0,
            Number(original.balance_due) + signed,
          );
          const amountPaid = Number(original.amount_paid);
          const total = Number(original.total_amount);
          let status = original.status as InvoiceStatus;
          if (
            ["POSTED", "SENT", "PARTIALLY_PAID", "PAID"].includes(
              original.status,
            )
          ) {
            if (nextBalance <= 0 && amountPaid >= total) {
              status = InvoiceStatus.PAID;
            } else if (nextBalance <= 0) {
              status = InvoiceStatus.PAID;
            } else if (
              amountPaid > 0 ||
              invoice.invoice_type === "CREDIT_NOTE"
            ) {
              status =
                nextBalance < total
                  ? InvoiceStatus.PARTIALLY_PAID
                  : original.status === "PAID"
                    ? InvoiceStatus.PARTIALLY_PAID
                    : (original.status as InvoiceStatus);
            }
          }
          await tx.invoice.update({
            where: { id: original.id },
            data: {
              balance_due: nextBalance,
              status,
              updated_by: actorId,
            },
          });
        }
      }

      if (
        (invoice.invoice_type === "CUSTOMER_INVOICE" ||
          invoice.invoice_type === "DEBIT_NOTE") &&
        invoice.job_id
      ) {
        await tx.job.updateMany({
          where: {
            id: invoice.job_id,
            tenant_id: tenantId,
            deleted_at: null,
            billed_at: null,
          },
          data: {
            billed_at: new Date(),
            updated_by: actorId,
          },
        });
      }

      return updated;
    });

    const gl = await this.glAutoPost.postInvoiceToGl(tenantId, id, actorId);

    if (
      posted.invoice_type === "CUSTOMER_INVOICE" ||
      posted.invoice_type === "DEBIT_NOTE"
    ) {
      await this.checkAndNotifyCreditLimitExceeded(
        tenantId,
        posted.party_id,
        posted.id,
      );
    }

    void this.webhooks
      .dispatch(tenantId, "invoice.posted", {
        invoice_id: posted.id,
        invoice_number: posted.invoice_number,
        invoice_type: posted.invoice_type,
        total_amount: Number(posted.total_amount),
        party_id: posted.party_id,
        gl_voucher_id: gl?.voucher_id ?? null,
      })
      .catch(() => undefined);

    return {
      ...posted,
      id: posted.id,
      invoice_id: posted.id,
      gl_auto_post: gl,
    };
  }

  /**
   * When posted customer AR exceeds the party's credit limit, alert finance + portal users.
   */
  private async checkAndNotifyCreditLimitExceeded(
    tenantId: string,
    partyId: string,
    invoiceId: string,
  ) {
    try {
      const party = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.party.findFirst({
          where: { id: partyId, tenant_id: tenantId, deleted_at: null },
          select: { id: true, name: true, code: true, credit_limit: true },
        }),
      );
      if (!party?.credit_limit) return;

      const limit = Number(party.credit_limit);
      if (!(limit > 0)) return;

      const openRows = await this.prisma.runWithTenant(tenantId, (tx) =>
        tx.invoice.findMany({
          where: {
            tenant_id: tenantId,
            party_id: partyId,
            deleted_at: null,
            invoice_type: {
              in: ["CUSTOMER_INVOICE", "DEBIT_NOTE", "CREDIT_NOTE"],
            },
            status: { in: ["POSTED", "SENT", "PARTIALLY_PAID"] },
          },
          select: { invoice_type: true, balance_due: true },
        }),
      );

      const openAr = openRows.reduce((sum, row) => {
        const bal = Number(row.balance_due);
        return sum + (row.invoice_type === "CREDIT_NOTE" ? -bal : bal);
      }, 0);

      if (openAr <= limit + 0.005) return;

      const title = `Credit limit exceeded: ${party.code ?? party.name}`;
      const message = `${party.name} open AR (${openAr.toFixed(2)}) exceeds credit limit (${limit.toFixed(2)}).`;

      await this.notifications.notifyFinanceStaff(tenantId, {
        type: "CREDIT_LIMIT_EXCEEDED",
        title,
        message,
        entity_type: "invoice",
        entity_id: invoiceId,
        link_path: `/parties/${partyId}`,
      });

      await this.notifications.notifyPartyPortalUsers(tenantId, partyId, {
        type: "CREDIT_LIMIT_EXCEEDED",
        title: "Credit limit exceeded",
        message:
          "Your open balance exceeds your credit limit. Please contact your forwarder or request a limit increase.",
        entity_type: "invoice",
        entity_id: invoiceId,
        link_path: "/portal/credit/summary",
      });
    } catch {
      // Best-effort — posting must not fail because of notification issues.
    }
  }

  async send(
    tenantId: string,
    id: string,
    dto: SendInvoiceEmailDto,
    actorId?: string,
    file?: Express.Multer.File,
    actor?: InvoiceActorOpts,
  ) {
    const invoice = await this.findOne(
      tenantId,
      id,
      actor?.permissions ?? undefined,
      {
        userId: actorId ?? actor?.userId,
        role: actor?.role,
        permissions: actor?.permissions,
      },
    );

    if (!["POSTED", "SENT", "PARTIALLY_PAID"].includes(invoice.status)) {
      throw new BadRequestException("Invoice must be posted before sending.");
    }

    let pdfBuffer: Buffer | undefined;
    let pdfWarning: string | undefined;
    const clientPdf = resolveClientPdfBuffer({
      file,
      pdf_base64: dto.pdf_base64,
    });

    if (clientPdf) {
      const stored = await this.storeClientPdf(
        tenantId,
        id,
        invoice.invoice_number,
        clientPdf,
        actorId,
      );
      pdfBuffer = stored.buffer;
    } else {
      try {
        if (invoice.pdf_url || invoice.pdf_s3_key) {
          const storedFile = await this.storage.readByStoredFile(tenantId, {
            file_name: `${invoice.invoice_number}.pdf`,
            file_url: invoice.pdf_url ?? "",
            s3_key: invoice.pdf_s3_key,
            mime_type: "application/pdf",
          });
          pdfBuffer = storedFile.buffer;
        } else {
          const generated = await this.generatePdf(tenantId, id, actorId);
          pdfBuffer = generated.buffer;
        }
      } catch (err) {
        pdfWarning =
          err instanceof Error ? err.message : "PDF generation failed";
        try {
          const generated = await this.generatePdf(tenantId, id, actorId);
          pdfBuffer = generated.buffer;
          pdfWarning = undefined;
        } catch (err2) {
          pdfWarning =
            err2 instanceof Error ? err2.message : "PDF generation failed";
        }
      }
    }

    const isPurchase = invoice.invoice_type === "PURCHASE_INVOICE";
    const label = isPurchase ? "Purchase invoice" : "Invoice";

    // Stripe "Pay Now" link (customer invoices / debit notes with a balance).
    let payNowHtml = "";
    if (
      dto.include_payment_link !== false &&
      (invoice.invoice_type === "CUSTOMER_INVOICE" || invoice.invoice_type === "DEBIT_NOTE") &&
      Number(invoice.balance_due) > 0.0001 &&
      (await this.paymentGateway.isOnlinePaymentEnabled(tenantId))
    ) {
      try {
        const link = await this.paymentLinks.createForInvoice(tenantId, id, { actorId });
        payNowHtml = this.paymentMailer.payNowHtml(
          link.url,
          portalLoginUrl(),
        );
      } catch (err) {
        this.logger.warn(
          `Pay Now link skipped for ${invoice.invoice_number}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const partyName =
      (invoice as { party?: { name?: string } }).party?.name ?? "Customer";
    const branded = renderBrandedEmail({
      subject: `${label} ${invoice.invoice_number}`,
      headline: `${label} ${invoice.invoice_number}`,
      recipientName: partyName,
      organizationName: partyName,
      audience: isPurchase ? "VENDOR" : "CUSTOMER",
      intro: [
        dto.message?.replace(/<[^>]+>/g, " ").trim() ||
          `Please find ${label.toLowerCase()} ${invoice.invoice_number} attached.`,
        ...(pdfWarning
          ? [`Note: PDF attachment may be unavailable (${pdfWarning}).`]
          : []),
      ],
      details: [
        { label: "Invoice", value: invoice.invoice_number },
        { label: "Type", value: String(invoice.invoice_type) },
        { label: "Status", value: String(invoice.status) },
        {
          label: "Currency",
          value: String(invoice.currency_code ?? ""),
        },
        ...(invoice.total_amount != null
          ? [
              {
                label: "Grand total",
                value: `${invoice.currency_code ?? ""} ${invoice.total_amount}`,
              },
            ]
          : []),
        ...(invoice.balance_due != null
          ? [
              {
                label: "Balance due",
                value: `${invoice.currency_code ?? ""} ${invoice.balance_due}`,
              },
            ]
          : []),
        ...(invoice.due_date
          ? [
              {
                label: "Due date",
                value: new Date(invoice.due_date).toUTCString(),
              },
            ]
          : []),
      ],
      closing: [
        "Please retain this email for your records.",
        "For payment queries, contact our finance team.",
      ],
    });

    const emailLog = await this.emailService.send({
      tenantId,
      eventType: "INVOICE_SENT",
      to: dto.to_email,
      subject: branded.subject,
      body: branded.html + payNowHtml,
      attachmentBuffer: pdfBuffer,
      attachmentName: pdfBuffer ? `${invoice.invoice_number}.pdf` : undefined,
      attachmentPath: invoice.pdf_url ?? undefined,
      createdBy: actorId,
      requireDelivery: true,
    });

    return this.prisma
      .runWithTenant(tenantId, (tx) =>
        tx.invoice.update({
          where: { id },
          data: {
            status: invoice.status === "POSTED" ? "SENT" : invoice.status,
            sent_at: invoice.sent_at ?? new Date(),
            last_emailed_at: new Date(),
            last_emailed_to: dto.to_email,
            updated_by: actorId,
          },
        }),
      )
      .then(() => ({
        success: emailLog.status === "SENT",
        email_log_id: emailLog.id,
        status: emailLog.status,
        pdf_attached: Boolean(pdfBuffer),
        pdf_warning: pdfWarning,
        payment_link_included: Boolean(payNowHtml),
      }));
  }

  async cancel(
    tenantId: string,
    id: string,
    actorId?: string,
    actor?: InvoiceActorOpts,
  ) {
    const invoice = await this.findOne(
      tenantId,
      id,
      actor?.permissions ?? undefined,
      {
        userId: actorId ?? actor?.userId,
        role: actor?.role,
        permissions: actor?.permissions,
      },
    );

    if (["PAID", "CANCELLED", "VOID"].includes(invoice.status)) {
      throw new BadRequestException("This invoice cannot be cancelled.");
    }

    if (Number(invoice.amount_paid) > 0) {
      throw new BadRequestException(
        "Cannot cancel an invoice with payments applied. Reverse payments first.",
      );
    }

    // Reverse GL first so a failed reversal never leaves a cancelled invoice with open vouchers.
    const gl = await this.glAutoPost.reverseInvoiceGl(tenantId, id, actorId);

    const cancelled = await this.prisma.runWithTenant(tenantId, async (tx) => {
      for (const line of invoice.lines) {
        if (line.job_charge_id) {
          await tx.jobCharge.update({
            where: { id: line.job_charge_id },
            data: { is_invoiced: false, updated_by: actorId },
          });
        }
      }

      // Undo CN/DN impact on the original invoice balance when cancelling a posted note.
      if (
        invoice.credited_invoice_id &&
        ["POSTED", "SENT"].includes(invoice.status) &&
        (invoice.invoice_type === "CREDIT_NOTE" ||
          invoice.invoice_type === "DEBIT_NOTE")
      ) {
        const original = await tx.invoice.findFirst({
          where: {
            id: invoice.credited_invoice_id,
            tenant_id: tenantId,
            deleted_at: null,
          },
        });
        if (original && !["CANCELLED", "VOID"].includes(original.status)) {
          const delta = Number(invoice.total_amount);
          const signed =
            invoice.invoice_type === "CREDIT_NOTE" ? delta : -delta;
          const nextBalance = Math.max(
            0,
            Number(original.balance_due) + signed,
          );
          const amountPaid = Number(original.amount_paid);
          const total = Number(original.total_amount);
          let status = original.status;
          if (nextBalance <= 0) status = "PAID";
          else if (amountPaid > 0) status = "PARTIALLY_PAID";
          else if (original.status === "PAID" && nextBalance > 0)
            status = "POSTED";
          else if (nextBalance >= total && amountPaid === 0) status = "POSTED";
          await tx.invoice.update({
            where: { id: original.id },
            data: { balance_due: nextBalance, status, updated_by: actorId },
          });
        }
      }

      return tx.invoice.update({
        where: { id },
        data: { status: "CANCELLED", updated_by: actorId },
      });
    });

    return { ...cancelled, gl_reversal: gl };
  }

  async storeClientPdf(
    tenantId: string,
    id: string,
    invoiceNumber: string,
    buffer: Buffer,
    actorId?: string,
  ) {
    const filename = `${invoiceNumber}.pdf`;
    const stored = await this.storage.saveBuffer(
      tenantId,
      buffer,
      filename,
      "application/pdf",
    );

    await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.invoice.update({
        where: { id },
        data: {
          pdf_url: stored.fileUrl,
          pdf_s3_key: stored.s3Key,
          pdf_generated_at: new Date(),
          updated_by: actorId,
        },
      }),
    );

    return { ...stored, buffer, filename };
  }

  async generatePdf(
    tenantId: string,
    id: string,
    actorId?: string,
    file?: Express.Multer.File,
    dto?: StoreInvoicePdfDto,
    actor?: InvoiceActorOpts,
  ) {
    const invoice = await this.findOne(
      tenantId,
      id,
      actor?.permissions ?? undefined,
      {
        userId: actorId ?? actor?.userId,
        role: actor?.role,
        permissions: actor?.permissions,
      },
    );
    if (!PDF_DOWNLOADABLE_STATUSES.includes(invoice.status)) {
      throw new BadRequestException(
        "PDF is only available for draft, posted, sent, or paid invoices (not cancelled/void).",
      );
    }
    const clientPdf = resolveClientPdfBuffer({
      file,
      pdf_base64: dto?.pdf_base64,
    });

    if (clientPdf) {
      return this.storeClientPdf(
        tenantId,
        id,
        invoice.invoice_number,
        clientPdf,
        actorId,
      );
    }

    const buffer = await this.pdfService.generateInvoicePdf({
      invoice_number: invoice.invoice_number,
      invoice_type: invoice.invoice_type,
      status: invoice.status,
      party_name: invoice.party_name ?? invoice.party?.name ?? "",
      party_vat_number:
        invoice.party_vat_number ?? invoice.party?.vat_number ?? undefined,
      job_number: invoice.job_number ?? invoice.job?.job_number,
      currency_code: invoice.currency_code,
      subtotal: invoice.subtotal.toString(),
      tax_amount: invoice.tax_amount.toString(),
      total_amount: invoice.total_amount.toString(),
      vat_rate: invoice.vat_rate.toString(),
      invoice_date: invoice.invoice_date.toISOString().slice(0, 10),
      due_date: invoice.due_date?.toISOString().slice(0, 10),
      remarks: invoice.remarks ?? undefined,
      lines: invoice.lines.map((l) => ({
        description: l.description,
        quantity: l.quantity.toString(),
        unit_price: l.unit_price.toString(),
        amount: l.amount.toString(),
        tax_amount: l.tax_amount.toString(),
      })),
    });

    return this.storeClientPdf(
      tenantId,
      id,
      invoice.invoice_number,
      buffer,
      actorId,
    );
  }

  async getOverdueReport(tenantId: string) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return this.prisma.runWithTenant(tenantId, (tx) =>
      tx.invoice.findMany({
        where: {
          tenant_id: tenantId,
          deleted_at: null,
          invoice_type: "CUSTOMER_INVOICE",
          status: { in: ["POSTED", "SENT", "PARTIALLY_PAID"] },
          due_date: { lt: today },
          balance_due: { gt: 0 },
        },
        include: {
          party: { select: { id: true, name: true, email: true } },
        },
        orderBy: { due_date: "asc" },
      }),
    );
  }

  private buildWhere(
    tenantId: string,
    query: InvoiceQueryDto,
    invoiceType: InvoiceType | undefined,
    actor: InvoiceActorOpts,
    flags: InvoiceSideFlags,
    actorDepartmentId: string | null,
  ): Prisma.InvoiceWhereInput {
    const where: Prisma.InvoiceWhereInput = {
      tenant_id: tenantId,
      deleted_at: null,
    };

    const allowedTypes = invoiceTypesAllowed(flags, actor);
    // Controller-forced type wins; never let query.invoice_type widen past flags.
    if (invoiceType) {
      if (allowedTypes !== null && !allowedTypes.includes(invoiceType)) {
        where.id = { in: [] };
        return where;
      }
      where.invoice_type = invoiceType;
    } else if (allowedTypes !== null) {
      if (allowedTypes.length === 0) {
        where.id = { in: [] };
        return where;
      }
      where.invoice_type = { in: allowedTypes };
    } else if (query.invoice_type) {
      where.invoice_type = query.invoice_type;
    }

    if (query.status) where.status = query.status;
    if (query.party_id) where.party_id = query.party_id;
    if (query.job_id) where.job_id = query.job_id;

    if (query.from_date || query.to_date) {
      where.invoice_date = {
        ...(query.from_date ? { gte: new Date(query.from_date) } : {}),
        ...(query.to_date ? { lte: new Date(query.to_date) } : {}),
      };
    }

    const andFilters: Prisma.InvoiceWhereInput[] = [];

    if (query.search) {
      andFilters.push({
        OR: [
          { invoice_number: { contains: query.search, mode: "insensitive" } },
          { lpo_number: { contains: query.search, mode: "insensitive" } },
          { remarks: { contains: query.search, mode: "insensitive" } },
        ],
      });
    }

    const scope = invoiceOpsVisibilityScope({
      permissions: actor.permissions,
      role: actor.role,
      userId: actor.userId,
      actorDepartmentId,
    });
    if (scope) andFilters.push(scope);

    if (andFilters.length) {
      where.AND = andFilters;
    }

    return where;
  }

  private async loadInvoiceSideFlags(
    tx: Prisma.TransactionClient,
    tenantId: string,
    actor: InvoiceActorOpts,
  ): Promise<InvoiceSideFlags> {
    if (seesAllJobDepartments(actor.role, actor.permissions)) {
      return {
        can_see_sale_invoices: true,
        can_see_purchase_invoices: true,
      };
    }
    if (!actor.userId) {
      return {
        can_see_sale_invoices: false,
        can_see_purchase_invoices: false,
      };
    }
    const user = await tx.user.findFirst({
      where: { id: actor.userId, tenant_id: tenantId, deleted_at: null },
      select: {
        can_see_sale_invoices: true,
        can_see_purchase_invoices: true,
      },
    });
    return {
      can_see_sale_invoices: !!user?.can_see_sale_invoices,
      can_see_purchase_invoices: !!user?.can_see_purchase_invoices,
    };
  }

  private async loadActorDepartmentId(
    tx: Prisma.TransactionClient,
    tenantId: string,
    actor: InvoiceActorOpts,
  ): Promise<string | null> {
    if (!actor.userId || seesAllJobDepartments(actor.role, actor.permissions)) {
      return null;
    }
    const user = await tx.user.findFirst({
      where: { id: actor.userId, tenant_id: tenantId, deleted_at: null },
      select: { department_id: true },
    });
    return user?.department_id ?? null;
  }

  private async createLineInternal(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoiceId: string,
    dto: CreateInvoiceLineDto,
    actorId: string | undefined,
    sortOrder: number,
    headerVatRate: Prisma.Decimal | number,
  ) {
    const quantity = dto.quantity ?? 1;
    const amount = quantity * dto.unit_price;
    const isTaxable = dto.is_taxable ?? false;
    const taxRate = isTaxable ? Number(headerVatRate) : 0;
    const taxAmount = (amount * taxRate) / 100;

    return tx.invoiceLine.create({
      data: {
        tenant_id: tenantId,
        invoice_id: invoiceId,
        job_id: dto.job_id,
        job_charge_id: dto.job_charge_id,
        charge_code_id: dto.charge_code_id,
        description: dto.description,
        quantity,
        unit_price: dto.unit_price,
        amount,
        tax_rate_id: dto.tax_rate_id,
        tax_rate: taxRate,
        tax_amount: taxAmount,
        is_taxable: isTaxable,
        sort_order: dto.sort_order ?? sortOrder,
        created_by: actorId,
        updated_by: actorId,
      },
    });
  }

  private async recalculateAndReturn(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoiceId: string,
  ) {
    const lines = await tx.invoiceLine.findMany({
      where: { invoice_id: invoiceId, tenant_id: tenantId, deleted_at: null },
    });

    const subtotal = lines.reduce(
      (sum: number, l: InvoiceLine) => sum + Number(l.amount),
      0,
    );
    const taxAmount = lines.reduce(
      (sum: number, l: InvoiceLine) => sum + Number(l.tax_amount),
      0,
    );
    const totalAmount = subtotal + taxAmount;
    const invoice = await tx.invoice.findFirstOrThrow({
      where: { id: invoiceId, tenant_id: tenantId },
    });

    // Drafts / notes: balance tracks document total.
    // Posted customer/purchase invoices: preserve CN/DN deltas already on balance_due.
    let balanceDue: number;
    if (
      invoice.status === "DRAFT" ||
      !["CUSTOMER_INVOICE", "PURCHASE_INVOICE"].includes(invoice.invoice_type)
    ) {
      balanceDue = Math.max(0, totalAmount - Number(invoice.amount_paid));
    } else {
      const previousImplied =
        Number(invoice.total_amount) - Number(invoice.amount_paid);
      const cnDnDelta = Number(invoice.balance_due) - previousImplied;
      balanceDue = Math.max(
        0,
        totalAmount - Number(invoice.amount_paid) + cnDnDelta,
      );
    }

    return tx.invoice.update({
      where: { id: invoiceId },
      data: {
        subtotal,
        tax_amount: taxAmount,
        total_amount: totalAmount,
        balance_due: balanceDue,
      },
      include: {
        lines: { where: { deleted_at: null }, orderBy: { sort_order: "asc" } },
        party: { select: { id: true, name: true, code: true } },
      },
    });
  }

  /**
   * Create/navigation-safe payload for FE + internal callers:
   * - Spreads full invoice fields at the top level (status, totals, etc.)
   * - Top-level `id` / `invoice_id` are ALWAYS the invoice UUID (set last)
   * - Nested `party` uses `party_id` only (no competing `id`) so deep-id
   *   lookups cannot navigate to a party UUID
   */
  private shapeCreateResponse<
    T extends {
      id: string;
      party?: { id: string; name: string | null; code: string | null } | null;
      lines?: Array<{ id: string } & Record<string, unknown>>;
    },
  >(created: T) {
    const party = created.party
      ? {
          name: created.party.name,
          code: created.party.code,
          party_id: created.party.id,
        }
      : null;
    const lines = (created.lines ?? []).map(({ id: lineId, ...rest }) => ({
      ...rest,
      line_id: lineId,
      id: lineId,
    }));
    const flat = {
      ...created,
      party,
      lines,
      id: created.id,
      invoice_id: created.id,
    };
    // Set id / invoice_id LAST so they always win over any nested spread.
    return {
      ...flat,
      success: true as const,
      data: flat,
      id: created.id,
      invoice_id: created.id,
    };
  }

  private assertEditable(invoice: Invoice & { lines?: unknown[] }) {
    if (!EDITABLE_STATUSES.includes(invoice.status)) {
      throw new BadRequestException("Only draft invoices can be modified.");
    }
  }

  private assertDeletable(invoice: Invoice & { lines?: unknown[] }) {
    if (!DELETABLE_STATUSES.includes(invoice.status)) {
      throw new BadRequestException(
        "Only draft, cancelled, or void invoices can be deleted.",
      );
    }
  }

  private async assertPartyExists(tenantId: string, partyId: string) {
    const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.party.findFirst({
        where: { id: partyId, tenant_id: tenantId, deleted_at: null },
      }),
    );
    if (!exists) throw new NotFoundException("Party not found.");
  }

  private async assertJobExists(tenantId: string, jobId: string) {
    const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.job.findFirst({
        where: { id: jobId, tenant_id: tenantId, deleted_at: null },
        select: {
          id: true,
          job_type: true,
          department_id: true,
          ops_user_id: true,
        },
      }),
    );
    if (!exists) throw new NotFoundException("Job not found.");
    return exists;
  }

  private async assertCompanyExists(tenantId: string, companyId: string) {
    const exists = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.company.findFirst({
        where: { id: companyId, tenant_id: tenantId, deleted_at: null },
      }),
    );
    if (!exists) throw new NotFoundException("Company not found.");
  }

  private async resolveDefaultCompanyId(
    tenantId: string,
  ): Promise<string | undefined> {
    const company = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.company.findFirst({
        where: { tenant_id: tenantId, deleted_at: null, is_active: true },
        orderBy: [{ is_default: "desc" }, { created_at: "asc" }],
        select: { id: true },
      }),
    );
    return company?.id;
  }

  private async resolveDefaultCurrency(tenantId: string): Promise<string> {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId, deleted_at: null },
      select: { base_currency: true },
    });
    return (tenant?.base_currency ?? "AED").toUpperCase();
  }
}
