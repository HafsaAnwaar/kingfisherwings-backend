import { Injectable } from "@nestjs/common";
import { InvoiceType } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { AgingQueryDto } from "./dto/ar-ap.dto";

const STATEMENT_ROW_CAP = 500;

type AgingBucket =
  | "current"
  | "days_1_30"
  | "days_31_60"
  | "days_61_90"
  | "days_90_plus";

@Injectable()
export class ArApService {
  constructor(private readonly prisma: PrismaService) {}

  async arAging(tenantId: string, query: AgingQueryDto) {
    return this.buildAging(
      tenantId,
      query,
      ["CUSTOMER_INVOICE", "DEBIT_NOTE"],
      "AR",
    );
  }

  async apAging(tenantId: string, query: AgingQueryDto) {
    return this.buildAging(tenantId, query, ["PURCHASE_INVOICE"], "AP");
  }

  async partyStatement(
    tenantId: string,
    partyId: string,
    query: AgingQueryDto,
    side: "AR" | "AP",
  ) {
    const asOf = query.as_of ? new Date(query.as_of) : new Date();
    const types: InvoiceType[] =
      side === "AR"
        ? ["CUSTOMER_INVOICE", "DEBIT_NOTE", "CREDIT_NOTE"]
        : ["PURCHASE_INVOICE"];

    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const party = await tx.party.findFirst({
        where: { id: partyId, tenant_id: tenantId, deleted_at: null },
        select: {
          id: true,
          code: true,
          name: true,
          credit_limit: true,
          credit_days: true,
        },
      });
      if (!party)
        return {
          party: null,
          as_of: asOf,
          invoices: [],
          pending_job_charges: [],
          payments: [],
          opening_balance_vouchers: [],
          summary: null,
          totals: null,
        };

      const invoices = await tx.invoice.findMany({
        where: {
          tenant_id: tenantId,
          party_id: partyId,
          deleted_at: null,
          invoice_type: { in: types },
          status: { notIn: ["DRAFT", "CANCELLED", "VOID"] },
          ...(query.company_id ? { company_id: query.company_id } : {}),
        },
        orderBy: { invoice_date: "asc" },
        take: STATEMENT_ROW_CAP,
        select: {
          id: true,
          invoice_number: true,
          invoice_type: true,
          invoice_date: true,
          due_date: true,
          status: true,
          currency_code: true,
          total_amount: true,
          amount_paid: true,
          balance_due: true,
          job_id: true,
          remarks: true,
          lines: {
            where: { deleted_at: null },
            orderBy: { sort_order: "asc" },
            take: 1,
            select: { description: true },
          },
        },
      });

      const payments = await tx.payment.findMany({
        where: {
          tenant_id: tenantId,
          party_id: partyId,
          deleted_at: null,
          status: "POSTED",
          direction: side === "AR" ? "RECEIPT" : "PAYMENT",
        },
        orderBy: { payment_date: "asc" },
        take: STATEMENT_ROW_CAP,
        select: {
          id: true,
          payment_number: true,
          payment_date: true,
          amount: true,
          currency_code: true,
          unallocated_amount: true,
          reference_number: true,
          narration: true,
          direction: true,
        },
      });

      // OB vouchers without a linked invoice still appear on the statement.
      const openingBalanceVouchers = await tx.voucher.findMany({
        where: {
          tenant_id: tenantId,
          party_id: partyId,
          deleted_at: null,
          status: "POSTED",
          voucher_type: "OPENING_BALANCE",
          invoice_id: null,
        },
        orderBy: { voucher_date: "asc" },
        take: STATEMENT_ROW_CAP,
        select: {
          id: true,
          voucher_number: true,
          voucher_date: true,
          narration: true,
          currency_code: true,
          total_debit: true,
          total_credit: true,
        },
      });

      const invoiceIds = invoices.map((i) => i.id);
      const openProofs = invoiceIds.length
        ? await tx.paymentProof.findMany({
            where: {
              tenant_id: tenantId,
              deleted_at: null,
              invoice_id: { in: invoiceIds },
              status: "SUBMITTED",
            },
            select: { invoice_id: true },
          })
        : [];
      const proofInvoiceIds = new Set(openProofs.map((p) => p.invoice_id));

      const invoicesWithPayStatus = invoices.map((inv) => {
        const balance = Number(inv.balance_due);
        let payment_status: "UNPAID" | "PROOF_UPLOADED" | "PAID" = "UNPAID";
        if (balance <= 0.0001) payment_status = "PAID";
        else if (proofInvoiceIds.has(inv.id)) payment_status = "PROOF_UPLOADED";
        const { lines, remarks, ...rest } = inv;
        const description =
          remarks?.trim() || lines[0]?.description?.trim() || null;
        return {
          ...rest,
          remarks: remarks ?? null,
          description,
          payment_status,
        };
      });

      /**
       * Job costing lines linked to this party — exact stored amounts only.
       * SALE → customer (sale_party_id / job bill-to); COST → vendor (cost_party_id).
       * Shown on both AR and AP party statements so whichever party is on the job appears.
       */
      const pendingJobCharges: Array<{
        charge_id: string;
        job_id: string;
        job_number: string;
        description: string | null;
        side: "SALE" | "COST";
        amount: number;
        currency_code: string;
        payment_status: "UNPAID";
        needs_invoice: true;
        mark_paid: string;
      }> = [];

      // Customer / sale side amounts for this party
      const saleCharges = await tx.jobCharge.findMany({
        where: {
          tenant_id: tenantId,
          deleted_at: null,
          is_invoiced: false,
          sale_amount: { not: null },
          OR: [
            { sale_party_id: partyId },
            {
              sale_party_id: null,
              job: {
                deleted_at: null,
                OR: [
                  { billing_party_id: partyId },
                  { shipper_id: partyId },
                  { consignee_id: partyId },
                ],
              },
            },
          ],
        },
        take: STATEMENT_ROW_CAP,
        orderBy: { created_at: "asc" },
        select: {
          id: true,
          job_id: true,
          description: true,
          sale_amount: true,
          sale_currency: true,
          currency_code: true,
          job: { select: { job_number: true } },
        },
      });
      for (const c of saleCharges) {
        pendingJobCharges.push({
          charge_id: c.id,
          job_id: c.job_id,
          job_number: c.job.job_number,
          description: c.description,
          side: "SALE",
          amount: Number(c.sale_amount),
          currency_code: c.sale_currency ?? c.currency_code,
          payment_status: "UNPAID",
          needs_invoice: true,
          mark_paid: `/jobs/${c.job_id}/charges/${c.id}/mark-paid`,
        });
      }

      // Vendor / cost side amounts for this party (exclude charges already on a live PI)
      const costCharges = await tx.jobCharge.findMany({
        where: {
          tenant_id: tenantId,
          deleted_at: null,
          cost_amount: { not: null },
          OR: [
            { cost_party_id: partyId },
            { cost_party_id: null, party_id: partyId, is_cost: true },
          ],
        },
        take: STATEMENT_ROW_CAP,
        orderBy: { created_at: "asc" },
        select: {
          id: true,
          job_id: true,
          description: true,
          cost_amount: true,
          cost_currency: true,
          currency_code: true,
          job: { select: { job_number: true } },
        },
      });
      const costIds = costCharges.map((c) => c.id);
      const costLinked =
        costIds.length > 0
          ? await tx.invoiceLine.findMany({
              where: {
                tenant_id: tenantId,
                job_charge_id: { in: costIds },
                deleted_at: null,
                invoice: {
                  tenant_id: tenantId,
                  deleted_at: null,
                  status: { notIn: ["CANCELLED", "VOID"] },
                },
              },
              select: { job_charge_id: true },
            })
          : [];
      const costTaken = new Set(
        costLinked
          .map((l) => l.job_charge_id)
          .filter((id): id is string => Boolean(id)),
      );
      for (const c of costCharges) {
        if (costTaken.has(c.id)) continue;
        pendingJobCharges.push({
          charge_id: c.id,
          job_id: c.job_id,
          job_number: c.job.job_number,
          description: c.description,
          side: "COST",
          amount: Number(c.cost_amount),
          currency_code: c.cost_currency ?? c.currency_code,
          payment_status: "UNPAID",
          needs_invoice: true,
          mark_paid: `/jobs/${c.job_id}/charges/${c.id}/mark-paid`,
        });
      }

      // Totals = plain sums of amounts shown (no FX/GP/derived extras).
      const invoiceBalance = invoicesWithPayStatus.reduce((s, i) => {
        const bal = Number(i.balance_due);
        return s + (i.invoice_type === "CREDIT_NOTE" ? -bal : bal);
      }, 0);
      const pendingCosting = pendingJobCharges.reduce(
        (s, c) => s + c.amount,
        0,
      );
      const paidTotal = payments.reduce((s, p) => s + Number(p.amount), 0);
      const openingBalance = openingBalanceVouchers.reduce(
        (s, v) => s + Number(v.total_debit),
        0,
      );
      const openBalance = invoiceBalance + pendingCosting + openingBalance;

      return {
        party,
        as_of: asOf.toISOString().slice(0, 10),
        side,
        invoices: invoicesWithPayStatus,
        pending_job_charges: pendingJobCharges,
        payments,
        opening_balance_vouchers: openingBalanceVouchers,
        summary: {
          invoice_count: invoicesWithPayStatus.length,
          pending_costing_count: pendingJobCharges.length,
          invoice_balance: invoiceBalance,
          pending_costing: pendingCosting,
          paid: paidTotal,
          opening_balance: openingBalance,
          open_balance: openBalance,
          advances_unallocated: payments.reduce(
            (s, p) => s + Number(p.unallocated_amount),
            0,
          ),
          truncated:
            invoicesWithPayStatus.length >= STATEMENT_ROW_CAP ||
            payments.length >= STATEMENT_ROW_CAP ||
            openingBalanceVouchers.length >= STATEMENT_ROW_CAP ||
            pendingJobCharges.length >= STATEMENT_ROW_CAP,
        },
        totals: {
          invoice_balance: invoiceBalance,
          pending_costing: pendingCosting,
          paid: paidTotal,
          opening_balance: openingBalance,
          open_balance: openBalance,
        },
      };
    });
  }

  /** All posted payments for a party (RECEIPT + PAYMENT) — parties Payments tab. */
  async listPartyPayments(tenantId: string, partyId: string) {
    return this.prisma.runWithTenant(tenantId, async (tx) => {
      const party = await tx.party.findFirst({
        where: { id: partyId, tenant_id: tenantId, deleted_at: null },
        select: { id: true, code: true, name: true },
      });
      if (!party) {
        return { success: true, data: { party: null, payments: [], totals: null } };
      }

      const payments = await tx.payment.findMany({
        where: {
          tenant_id: tenantId,
          party_id: partyId,
          deleted_at: null,
          status: "POSTED",
        },
        orderBy: { payment_date: "desc" },
        take: STATEMENT_ROW_CAP,
        select: {
          id: true,
          payment_number: true,
          payment_date: true,
          direction: true,
          payment_method: true,
          amount: true,
          currency_code: true,
          unallocated_amount: true,
          reference_number: true,
          narration: true,
          posted_at: true,
          allocations: {
            where: { deleted_at: null },
            select: {
              amount: true,
              invoice: {
                select: {
                  id: true,
                  invoice_number: true,
                  invoice_type: true,
                },
              },
            },
          },
        },
      });

      const proofLinks = await tx.paymentProof.findMany({
        where: {
          tenant_id: tenantId,
          deleted_at: null,
          linked_payment_id: { in: payments.map((p) => p.id) },
        },
        select: {
          id: true,
          linked_payment_id: true,
          file_name: true,
          file_url: true,
          status: true,
        },
      });
      const proofByPayment = new Map(
        proofLinks
          .filter((p) => p.linked_payment_id)
          .map((p) => [p.linked_payment_id!, p]),
      );

      const rows = payments.map((p) => {
        const proof = proofByPayment.get(p.id) ?? null;
        return {
          id: p.id,
          payment_number: p.payment_number,
          payment_date: p.payment_date,
          direction: p.direction,
          payment_method: p.payment_method,
          amount: p.amount,
          currency_code: p.currency_code,
          unallocated_amount: p.unallocated_amount,
          reference_number: p.reference_number,
          narration: p.narration,
          posted_at: p.posted_at,
          invoices: p.allocations.map((a) => ({
            invoice_id: a.invoice.id,
            invoice_number: a.invoice.invoice_number,
            invoice_type: a.invoice.invoice_type,
            allocated_amount: a.amount,
          })),
          proof: proof
            ? {
                id: proof.id,
                file_name: proof.file_name,
                file_url: proof.file_url,
                status: proof.status,
              }
            : null,
        };
      });

      const receipts = rows
        .filter((r) => r.direction === "RECEIPT")
        .reduce((s, r) => s + Number(r.amount), 0);
      const disbursements = rows
        .filter((r) => r.direction === "PAYMENT")
        .reduce((s, r) => s + Number(r.amount), 0);

      return {
        success: true,
        data: {
          party,
          payments: rows,
          totals: {
            receipt_total: receipts,
            payment_total: disbursements,
            count: rows.length,
          },
        },
      };
    });
  }

  private async buildAging(
    tenantId: string,
    query: AgingQueryDto,
    types: InvoiceType[],
    side: "AR" | "AP",
  ) {
    const asOf = query.as_of ? new Date(query.as_of) : new Date();
    asOf.setHours(0, 0, 0, 0);

    const invoices = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.invoice.findMany({
        where: {
          tenant_id: tenantId,
          deleted_at: null,
          invoice_type: { in: types },
          status: { in: ["POSTED", "SENT", "PARTIALLY_PAID"] },
          balance_due: { gt: 0 },
          ...(query.party_id ? { party_id: query.party_id } : {}),
          ...(query.company_id ? { company_id: query.company_id } : {}),
        },
        include: {
          party: { select: { id: true, code: true, name: true } },
        },
        orderBy: [{ party_id: "asc" }, { due_date: "asc" }],
      }),
    );

    type PartyRow = {
      party_id: string;
      party_code: string;
      party_name: string;
      currency_code: string;
      current: number;
      days_1_30: number;
      days_31_60: number;
      days_61_90: number;
      days_90_plus: number;
      total: number;
      invoices: Array<{
        invoice_id: string;
        invoice_number: string;
        invoice_date: string;
        due_date: string | null;
        balance_due: number;
        bucket: AgingBucket;
        days_overdue: number;
      }>;
    };

    const byParty = new Map<string, PartyRow>();

    for (const inv of invoices) {
      const due = inv.due_date ?? inv.invoice_date;
      const dueDate = new Date(due);
      dueDate.setHours(0, 0, 0, 0);
      const daysOverdue = Math.floor(
        (asOf.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24),
      );
      const bucket = this.bucketFor(daysOverdue);
      const balance = Number(inv.balance_due);

      const key = inv.party_id;
      if (!byParty.has(key)) {
        byParty.set(key, {
          party_id: inv.party_id,
          party_code: inv.party.code,
          party_name: inv.party.name,
          currency_code: inv.currency_code,
          current: 0,
          days_1_30: 0,
          days_31_60: 0,
          days_61_90: 0,
          days_90_plus: 0,
          total: 0,
          invoices: [],
        });
      }
      const row = byParty.get(key)!;
      row[bucket] += balance;
      row.total += balance;
      row.invoices.push({
        invoice_id: inv.id,
        invoice_number: inv.invoice_number,
        invoice_date: inv.invoice_date.toISOString().slice(0, 10),
        due_date: inv.due_date ? inv.due_date.toISOString().slice(0, 10) : null,
        balance_due: balance,
        bucket,
        days_overdue: Math.max(daysOverdue, 0),
      });
    }

    const parties = [...byParty.values()].sort((a, b) => b.total - a.total);
    const totals = parties.reduce(
      (acc, p) => ({
        current: acc.current + p.current,
        days_1_30: acc.days_1_30 + p.days_1_30,
        days_31_60: acc.days_31_60 + p.days_31_60,
        days_61_90: acc.days_61_90 + p.days_61_90,
        days_90_plus: acc.days_90_plus + p.days_90_plus,
        total: acc.total + p.total,
      }),
      {
        current: 0,
        days_1_30: 0,
        days_31_60: 0,
        days_61_90: 0,
        days_90_plus: 0,
        total: 0,
      },
    );

    return {
      side,
      as_of: asOf.toISOString().slice(0, 10),
      party_count: parties.length,
      totals,
      parties,
    };
  }

  async arOpenItems(
    tenantId: string,
    query: { party_id?: string; company_id?: string },
  ) {
    return this.listOpenItems(tenantId, query, "AR");
  }

  async apOpenItems(
    tenantId: string,
    query: { party_id?: string; company_id?: string },
  ) {
    return this.listOpenItems(tenantId, query, "AP");
  }

  private async listOpenItems(
    tenantId: string,
    query: { party_id?: string; company_id?: string },
    side: "AR" | "AP",
  ) {
    const types: InvoiceType[] =
      side === "AR" ? ["CUSTOMER_INVOICE", "DEBIT_NOTE"] : ["PURCHASE_INVOICE"];

    const rows = await this.prisma.runWithTenant(tenantId, (tx) =>
      tx.invoice.findMany({
        where: {
          tenant_id: tenantId,
          deleted_at: null,
          invoice_type: { in: types },
          status: { in: ["POSTED", "SENT", "PARTIALLY_PAID"] },
          balance_due: { gt: 0.0001 },
          ...(query.party_id ? { party_id: query.party_id } : {}),
          ...(query.company_id ? { company_id: query.company_id } : {}),
        },
        orderBy: [{ due_date: "asc" }, { invoice_date: "desc" }],
        include: {
          party: { select: { id: true, code: true, name: true } },
        },
      }),
    );

    const items = rows.map((inv) => ({
      invoice_id: inv.id,
      invoice_number: inv.invoice_number,
      invoice_type: inv.invoice_type,
      party_id: inv.party_id,
      party_code: inv.party.code,
      party_name: inv.party.name,
      total_amount: inv.total_amount,
      amount_paid: inv.amount_paid,
      balance_due: inv.balance_due,
      currency_code: inv.currency_code,
      due_date: inv.due_date,
      status: inv.status,
    }));

    return {
      success: true,
      side,
      data: items,
      meta: {
        count: items.length,
        total_outstanding: items.reduce(
          (sum, row) => sum + Number(row.balance_due),
          0,
        ),
        total_paid: items.reduce(
          (sum, row) => sum + Number(row.amount_paid),
          0,
        ),
      },
    };
  }

  private bucketFor(daysOverdue: number): AgingBucket {
    if (daysOverdue <= 0) return "current";
    if (daysOverdue <= 30) return "days_1_30";
    if (daysOverdue <= 60) return "days_31_60";
    if (daysOverdue <= 90) return "days_61_90";
    return "days_90_plus";
  }
}
