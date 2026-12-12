import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { RolesGuard } from "../users/guards/roles.guard";
import { PermissionsGuard } from "../users/guards/permissions.guard";
import { CurrentUser } from "../users/decorators/current-user.decorator";
import { DocumentShareEmailDto } from "../../shared/email/dto/document-share-email.dto";
import { ArApService } from "./ar-ap.service";
import { AgingQueryDto } from "./dto/ar-ap.dto";
import { PartyOpeningBalanceDto } from "./dto/opening-balance.dto";
import { GlDocumentShareService } from "./gl-document-share.service";
import { OpeningBalanceService } from "./opening-balance.service";
import { RequireGlAgingAccess } from "./guards/gl-aging-access.decorator";
import { GlAgingAccessGuard } from "./guards/gl-aging-access.guard";

const AGING_AUTH_DOC =
  "Authorized by gl.view_aging or gl.post, Tenant Admin, can_see_ar_ap, or side-specific can_see_* flags " +
  "(AP: can_see_purchase_invoices / can_see_cost; AR: can_see_sale_invoices / can_see_sales). " +
  "Does not grant Chart of Accounts or voucher access.";

const OPENING_BALANCE_AUTH_DOC =
  "Authorized by gl.post or gl.view_aging, Tenant Admin, can_see_ar_ap, or side-specific can_see_* flags " +
  "(AP: can_see_purchase_invoices / can_see_cost; AR: can_see_sale_invoices / can_see_sales). " +
  "Does not require gl.manage_coa.";

@ApiTags("GL — AR / AP Aging")
@ApiBearerAuth()
@UseGuards(RolesGuard, PermissionsGuard)
@Controller("gl")
export class ArApController {
  constructor(
    private readonly service: ArApService,
    private readonly share: GlDocumentShareService,
    private readonly openingBalance: OpeningBalanceService,
  ) {}

  @Get("ar/aging")
  @UseGuards(GlAgingAccessGuard)
  @RequireGlAgingAccess("AR")
  @ApiOperation({
    summary: "Accounts Receivable aging buckets (Ch.19.1)",
    description: AGING_AUTH_DOC,
  })
  arAging(
    @CurrentUser("tenantId") tenantId: string,
    @Query() query: AgingQueryDto,
  ) {
    return this.service.arAging(tenantId, query);
  }

  @Get("ap/aging")
  @UseGuards(GlAgingAccessGuard)
  @RequireGlAgingAccess("AP")
  @ApiOperation({
    summary: "Accounts Payable aging buckets (Ch.19.2)",
    description: AGING_AUTH_DOC,
  })
  apAging(
    @CurrentUser("tenantId") tenantId: string,
    @Query() query: AgingQueryDto,
  ) {
    return this.service.apAging(tenantId, query);
  }

  @Get("ar/statement/:partyId")
  @UseGuards(GlAgingAccessGuard)
  @RequireGlAgingAccess("AR")
  @ApiOperation({
    summary:
      "Party AR statement — invoices, receipts, plus job costing sale/cost amounts linked to this party (exact amounts; mark-paid via pending_job_charges[].mark_paid)",
    description: AGING_AUTH_DOC,
  })
  arStatement(
    @CurrentUser("tenantId") tenantId: string,
    @Param("partyId", ParseUUIDPipe) partyId: string,
    @Query() query: AgingQueryDto,
  ) {
    return this.service.partyStatement(tenantId, partyId, query, "AR");
  }

  @Post("ar/statement/:partyId/send-email")
  @UseGuards(GlAgingAccessGuard)
  @RequireGlAgingAccess("AR")
  @ApiOperation({
    summary: "Email customer AR statement PDF to party / portal contacts",
    description: AGING_AUTH_DOC,
  })
  sendArStatement(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("partyId", ParseUUIDPipe) partyId: string,
    @Query() query: AgingQueryDto,
    @Body() dto: DocumentShareEmailDto,
  ) {
    return this.share.sendArStatement(tenantId, partyId, dto, query, actorId);
  }

  @Get("ap/statement/:partyId")
  @UseGuards(GlAgingAccessGuard)
  @RequireGlAgingAccess("AP")
  @ApiOperation({
    summary:
      "Party AP statement — purchase invoices, payments, plus job costing sale/cost amounts linked to this party (exact amounts)",
    description: AGING_AUTH_DOC,
  })
  apStatement(
    @CurrentUser("tenantId") tenantId: string,
    @Param("partyId", ParseUUIDPipe) partyId: string,
    @Query() query: AgingQueryDto,
  ) {
    return this.service.partyStatement(tenantId, partyId, query, "AP");
  }

  @Post("ap/statement/:partyId/send-email")
  @UseGuards(GlAgingAccessGuard)
  @RequireGlAgingAccess("AP")
  @ApiOperation({
    summary: "Email vendor AP statement PDF to party / vendor contacts",
    description: AGING_AUTH_DOC,
  })
  sendApStatement(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("partyId", ParseUUIDPipe) partyId: string,
    @Query() query: AgingQueryDto,
    @Body() dto: DocumentShareEmailDto,
  ) {
    return this.share.sendApStatement(tenantId, partyId, dto, query, actorId);
  }

  @Post("ar/opening-balance")
  @UseGuards(GlAgingAccessGuard)
  @RequireGlAgingAccess("AR")
  @ApiOperation({
    summary:
      "Party AR opening balance — optional manual CUSTOMER_INVOICE + GL link",
    description: OPENING_BALANCE_AUTH_DOC,
  })
  arOpeningBalance(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Body() dto: PartyOpeningBalanceDto,
  ) {
    return this.openingBalance.createPartyOpeningBalance(
      tenantId,
      "AR",
      dto,
      actorId,
    );
  }

  @Post("ap/opening-balance")
  @UseGuards(GlAgingAccessGuard)
  @RequireGlAgingAccess("AP")
  @ApiOperation({
    summary:
      "Party AP opening balance — optional manual PURCHASE_INVOICE + GL link",
    description: OPENING_BALANCE_AUTH_DOC,
  })
  apOpeningBalance(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Body() dto: PartyOpeningBalanceDto,
  ) {
    return this.openingBalance.createPartyOpeningBalance(
      tenantId,
      "AP",
      dto,
      actorId,
    );
  }

  @Get("ar/open-items")
  @UseGuards(GlAgingAccessGuard)
  @RequireGlAgingAccess("AR")
  @ApiOperation({
    summary:
      "Customer invoices with outstanding balance (amount paid vs pending)",
    description: AGING_AUTH_DOC,
  })
  arOpenItems(
    @CurrentUser("tenantId") tenantId: string,
    @Query("party_id") partyId?: string,
    @Query("company_id") companyId?: string,
  ) {
    return this.service.arOpenItems(tenantId, {
      party_id: partyId,
      company_id: companyId,
    });
  }

  @Get("ap/open-items")
  @UseGuards(GlAgingAccessGuard)
  @RequireGlAgingAccess("AP")
  @ApiOperation({
    summary:
      "Vendor purchase invoices with outstanding balance (tenant owes vs paid)",
    description: AGING_AUTH_DOC,
  })
  apOpenItems(
    @CurrentUser("tenantId") tenantId: string,
    @Query("party_id") partyId?: string,
    @Query("company_id") companyId?: string,
  ) {
    return this.service.apOpenItems(tenantId, {
      party_id: partyId,
      company_id: companyId,
    });
  }
}
