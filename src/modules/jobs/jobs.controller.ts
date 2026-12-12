import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
  UsePipes,
  ValidationPipe,
} from "@nestjs/common";
import {
  FileFieldsInterceptor,
  FileInterceptor,
} from "@nestjs/platform-express";
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import type { Response } from "express";
import {
  JobChargeAttachmentSide,
  JobPartyRole,
  OpsUploaderSide,
} from "@prisma/client";
import "multer";

import { JobsService } from "./jobs.service";
import { JobsDashboardService } from "./jobs-dashboard.service";
import { JobDetailService } from "./job-detail.service";
import { JobReopenRequestService } from "./job-reopen-request.service";
import { D2dBookingService } from "./d2d-booking.service";
import {
  CreateJobReopenRequestDto,
  ListJobReopenRequestsQueryDto,
  ReviewJobReopenRequestDto,
} from "./dto/job-reopen-request.dto";
import {
  ChangeJobStatusDto,
  PatchShowAllDto,
  ReopenJobDto,
  ResumeJobDto,
  StaffConfirmPortTokenDto,
  StopJobDto,
  UpdateHoldDto,
} from "./dto/job-detail.dto";

/** FE often PATCHes the full show_all GET payload; strip extras, don't 400. */
const showAllPatchPipe = new ValidationPipe({
  whitelist: true,
  transform: true,
  forbidNonWhitelisted: false,
});
import { PatchJobClosedOverridesDto } from "./dto/job-closed-overrides.dto";
import {
  PatchJobDimensionsDto,
  UpsertJobPartyReferenceDto,
  UpsertTypedJobReferenceDto,
} from "./dto/job-organization.dto";
import {
  AddJobOrganizationDto,
  CopyJobOrganizationsDto,
  RefreshOrgPartySnapshotDto,
  ReplaceJobOrganizationDto,
} from "./dto/job-organization-tab.dto";
import {
  BulkJobDimensionsDto,
  ConfirmDimensionUploadDto,
  PasteDimensionUploadDto,
  SyncDimensionsToCargoDto,
  UpdateJobDimensionLineDto,
  UpsertJobDimensionLineDto,
} from "./dto/job-dimension.dto";
import { PutJobGpumDto } from "./dto/job-gpum.dto";
import {
  CalculateStorageChargesDto,
  ConfirmStorageChargesDto,
} from "./dto/job-storage-costing.dto";
import { CreateJobChargeAttachmentDto } from "./dto/job-charge-attachment.dto";
import { JobStatusCatalogService } from "./job-status-catalog.service";
import { ContainerStatusCatalogService } from "./container-status-catalog.service";
import { AirWaybillService } from "./air-waybill.service";
import {
  UpdateAirWaybillDto,
  UpsertAirWaybillDto,
} from "./dto/air-waybill.dto";
import { UpdateAirMawbDto } from "./dto/air-mawb.dto";
import {
  CreateStatusCatalogDto,
  UpdateStatusCatalogDto,
} from "./dto/status-catalog.dto";
import { JobGpumService } from "./job-gpum.service";
import { JobContainerStorageCostingService } from "./job-container-storage-costing.service";
import { JobChargeAttachmentService } from "./job-charge-attachment.service";
import { JobOrganizationService } from "./job-organization.service";
import { BlDraftFromBookingService } from "./bl-draft-from-booking.service";
import { AwbDraftFromBookingService } from "./awb-draft-from-booking.service";
import { JobDimensionService } from "./job-dimension.service";
import { JobContainerTabService } from "./job-container-tab.service";
import { JobCostingService } from "./job-costing.service";
import { JobProfitShareService } from "./job-profit-share.service";
import { JobEdiService } from "./job-edi.service";
import { JobTabPanelsService } from "./job-tab-panels.service";
import { GenerateJobEdiDto } from "./dto/job-edi.dto";
import {
  CompositeJobChargeDto,
  CostSectionDto,
  GenerateJobVoucherDto,
  GetJobChargesFromShipmentDto,
  JobChargesListResponseDto,
  JobInvoiceFormSaveDto,
  JobInvoiceFromChargesDto,
  ProfitShareAccountsQueryDto,
  ProfitShareAccountsResponseDto,
  ProfitShareAddDto,
  ProfitShareCalculatorResponseDto,
  ProfitSharePreviewDto,
  ProfitSharePreviewResponseDto,
  SaleSectionDto,
} from "./dto/job-costing.dto";
import {
  PassJobDepartmentDto,
  PatchJobDepartmentDto,
  PushRoutingToSubJobsDto,
  UpsertJobCustomsRefDto,
  UpsertJobExchangeRateDto,
  UpsertJobRoutingLegDto,
} from "./dto/job-tab-panels.dto";
import { JobsDashboardQueryDto } from "../../common/dto/dashboard-period-query.dto";

import { CreateJobDto, ScanJobBarcodeDto, UpdateJobDto } from "./dto/job.dto";
import { CreateHouseJobDto } from "./dto/create-house-job.dto";
import { UpdateAirJobDetailDto } from "./dto/air-job-detail.dto";
import {
  UpdateSeaFclJobDetailDto,
  SubmitSiDto,
  SubmitVgmDto,
} from "./dto/sea-fcl-job-detail.dto";
import {
  SubmitLclSiDto,
  UpdateSeaLclJobDetailDto,
} from "./dto/sea-lcl-job-detail.dto";
import {
  AttachLclHouseDto,
  LclCfsStorageCalculationDto,
  LinkLclTranshipmentDto,
  LinkLclWmsStorageDto,
} from "./dto/sea-lcl.dto";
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
  ListJobDocumentsQueryDto,
  PatchJobDocumentVisibilityDto,
} from "./dto/job-document.dto";
import { JobDocumentUploadService } from "./job-document-upload.service";
import { OpsSectionAttachmentsService } from "./ops-section-attachments.service";
import { DeliveryAcknowledgementService } from "./delivery-acknowledgement.service";
import {
  ReceiveDeliveryAcknowledgementDto,
  SendDeliveryAcknowledgementDto,
} from "./dto/delivery-acknowledgement.dto";
import { TrackService } from "../track/track.service";
import { LiveTransportTrackingService } from "../track/live-transport-tracking.service";
import { JobCreateDraftService } from "./job-create-draft.service";
import { JobTrackingProfileService } from "./job-tracking-profile.service";
import { UpsertJobCreateDraftDto } from "./dto/job-create-draft.dto";
import { UpsertJobTrackingProfileDto } from "./dto/job-tracking-profile.dto";
import {
  BulkJobContainersDto,
  ConfirmContainerUploadDto,
  CreateJobContainerDto,
  PasteContainerUploadDto,
  PushContainersToSubJobsDto,
  SyncContainersFromSubJobsDto,
  UpdateJobContainerDto,
  UpdateJobDetailsFromContainerTabDto,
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
import { JobQueryDto } from "./dto/job-query.dto";
import { AccountsJobsQueryDto } from "./dto/accounts-jobs-query.dto";
import {
  CreatePaymentRequestFromJobDto,
  CreateSubJobDto,
  SchedulePreAlertDto,
  SendWhatsAppStatusDto,
} from "./dto/week4-6-ops.dto";
import {
  AttachJobShipmentsDto,
  CancelJobDto,
  CancelProrateDto,
  CloseJobDto,
  CopyJobDto,
  JobShipmentsBodyDto,
  ProrateToShipmentsDto,
} from "./dto/job-console.dto";
import {
  UpsertD2dAirDetailsDto,
  UpsertD2dSeaDetailsDto,
} from "./dto/d2d-booking.dto";
import {
  CalculateCfsStorageDto,
  CreateDamageReportDto,
  CreateJobDepositDto,
  CreatePartDeliveryDto,
  CreateProofOfDeliveryDto,
  LinkTranshipmentDto,
  ReturnContainerDto,
  UpdateCustomsStatusDto,
  UpdateJobDepositDto,
  UpsertContainerFreeDaysDto,
} from "./dto/sea-fcl-import.dto";

import { RolesGuard } from "../users/guards/roles.guard";
import { PermissionsGuard } from "../users/guards/permissions.guard";
import { RequirePermissions } from "../users/decorators/permissions.decorator";
import { CurrentUser } from "../users/decorators/current-user.decorator";
import { JOBS_PERMISSIONS } from "./constants/jobs-permission.constants";
import { SendJobToVendorDto, VendorQuoteQueryDto } from "../vendor/dto/vendor-quote.dto";
import { VendorQuotesService } from "../vendor/vendor-quotes.service";
import { SeaFclImportService } from "./sea-fcl-import.service";
import { AirImportService } from "./air-import.service";
import { SeaLclService } from "./sea-lcl.service";
import { SeaLclImportService } from "./sea-lcl-import.service";
import { LandService } from "./land.service";
import { RoadFreightService } from "./road-freight.service";
import { CourierService } from "./courier.service";
import { TransportService } from "../transport/transport.service";
import {
  AssignLandTruckerDto,
  CreateLandPodDto,
  RecordLandBorderCrossingDto,
  RecordLandPickupDto,
  UpdateLandJobDetailDto,
} from "./dto/land-job-detail.dto";
import {
  AssignRoadFreightTruckerDto,
  CreateRoadFreightPodDto,
  RecordRoadFreightBorderCrossingDto,
  RecordRoadFreightPickupDto,
  UpdateRoadFreightJobDetailDto,
} from "./dto/road-freight-job-detail.dto";
import {
  ConfirmCourierBookingDto,
  CreateCourierPodDto,
  LinkCourierJobDto,
  ScanCourierCheckpointDto,
  UpdateCourierJobDetailDto,
} from "./dto/courier-job-detail.dto";
import { CreateTransportRequestDto } from "../transport/dto/transport-request.dto";
import {
  AirStorageCalculationQueryDto,
  CreateCustomsExaminationDto,
  LinkAirTranshipmentDto,
  SendImportNoticeDto,
} from "./dto/air-import.dto";

@ApiTags("Jobs")
@ApiBearerAuth()
@UseGuards(RolesGuard, PermissionsGuard)
@Controller("jobs")
export class JobsController {
  constructor(
    private readonly service: JobsService,
    private readonly dashboard: JobsDashboardService,
    private readonly detail: JobDetailService,
    private readonly statusCatalog: JobStatusCatalogService,
    private readonly containerStatuses: ContainerStatusCatalogService,
    private readonly airWaybills: AirWaybillService,
    private readonly gpum: JobGpumService,
    private readonly storageCosting: JobContainerStorageCostingService,
    private readonly chargeAttachments: JobChargeAttachmentService,
    private readonly organizations: JobOrganizationService,
    private readonly blDraftFromBooking: BlDraftFromBookingService,
    private readonly awbDraftFromBooking: AwbDraftFromBookingService,
    private readonly dimensions: JobDimensionService,
    private readonly containerTab: JobContainerTabService,
    private readonly costing: JobCostingService,
    private readonly profitShare: JobProfitShareService,
    private readonly jobEdi: JobEdiService,
    private readonly tabPanels: JobTabPanelsService,
    private readonly seaFclImport: SeaFclImportService,
    private readonly airImport: AirImportService,
    private readonly seaLcl: SeaLclService,
    private readonly seaLclImport: SeaLclImportService,
    private readonly land: LandService,
    private readonly roadFreight: RoadFreightService,
    private readonly courier: CourierService,
    private readonly transport: TransportService,
    private readonly vendorQuotes: VendorQuotesService,
    private readonly documentUpload: JobDocumentUploadService,
    private readonly sectionFiles: OpsSectionAttachmentsService,
    private readonly acknowledgement: DeliveryAcknowledgementService,
    private readonly track: TrackService,
    private readonly liveTransport: LiveTransportTrackingService,
    private readonly createDrafts: JobCreateDraftService,
    private readonly trackingProfile: JobTrackingProfileService,
    private readonly reopenRequests: JobReopenRequestService,
    private readonly d2dBookings: D2dBookingService,
  ) {}

  @Get("create-drafts")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List job-create wizard drafts for the current user" })
  listCreateDrafts(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") userId: string,
  ) {
    return this.createDrafts.list(tenantId, userId);
  }

  @Get("create-drafts/current")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Get the latest job-create wizard draft" })
  getCurrentCreateDraft(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") userId: string,
  ) {
    return this.createDrafts.getCurrent(tenantId, userId);
  }

  @Put("create-drafts/current")
  @RequirePermissions(JOBS_PERMISSIONS.CREATE)
  @ApiOperation({
    summary: "Upsert the current user's job-create wizard draft (progress save)",
  })
  upsertCurrentCreateDraft(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") userId: string,
    @Body() dto: UpsertJobCreateDraftDto,
  ) {
    return this.createDrafts.upsertCurrent(tenantId, userId, dto);
  }

  @Get("create-drafts/:id")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Get one job-create draft by id" })
  getCreateDraft(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") userId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.createDrafts.getOne(tenantId, userId, id);
  }

  @Put("create-drafts/:id")
  @RequirePermissions(JOBS_PERMISSIONS.CREATE)
  @ApiOperation({ summary: "Update a job-create draft" })
  updateCreateDraft(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") userId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpsertJobCreateDraftDto,
  ) {
    return this.createDrafts.update(tenantId, userId, id, dto);
  }

  @Delete("create-drafts/:id")
  @RequirePermissions(JOBS_PERMISSIONS.CREATE)
  @ApiOperation({ summary: "Soft-delete a job-create draft" })
  deleteCreateDraft(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") userId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.createDrafts.remove(tenantId, userId, id);
  }

  @Get()
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "List jobs",
    description:
      "Staff see every non-deleted job whose job_type is in their saved ops grants (any creator). meta.total matches GET /jobs/dashboard-counts job_count when branch_id and job_type match and no status/search/date filters are sent. meta.visible_job_types is the scope used (null for admin).",
  })
  findAll(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @CurrentUser("id") userId: string,
    @Query() query: JobQueryDto,
  ) {
    return this.service.findAll(tenantId, query, permissions, {
      role,
      permissions,
      userId,
    });
  }

  @Get("accounts")
  @RequirePermissions(JOBS_PERMISSIONS.ACCOUNTS_VIEW)
  @ApiOperation({
    summary: "Accounts jobs list (COMPLETED | DELIVERED | CLOSED)",
    description:
      "Finance/Accounts tab aggregate. Requires jobs.accounts.view. Not ops job_type-scoped — tenant RLS only. Filters: branch_id, from_date, to_date, search.",
  })
  findAccountsJobs(
    @CurrentUser("tenantId") tenantId: string,
    @Query() query: AccountsJobsQueryDto,
  ) {
    return this.service.findAccountsJobs(tenantId, query);
  }

  @Get("dashboard-counts")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "Job counts for the jobs this user can see",
    description:
      "job_count and total match the job list for this user (admin = every non-deleted job, staff = allowed job types only, any creator). open is only the open-status bucket and can be smaller than job_count. created_in_period is the only period-scoped number.",
  })
  dashboardCounts(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @CurrentUser("id") userId: string,
    @Query() query: JobsDashboardQueryDto,
  ) {
    return this.dashboard.dashboardCounts(
      tenantId,
      query,
      permissions ?? [],
      role,
      userId,
    );
  }

  @Get("team-workload")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "Per-user open jobs, capacity utilization, and milestone SLA %",
    description:
      "Capacity default is 25 open jobs per ops user. SLA uses milestones with planned_date in period.",
  })
  teamWorkload(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @CurrentUser("id") userId: string,
    @Query() query: JobsDashboardQueryDto,
  ) {
    return this.dashboard.teamWorkload(
      tenantId,
      query,
      permissions ?? [],
      role,
      userId,
    );
  }

  @Get("pending-quotations")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "Pending quotations relevant to jobs pipeline",
    description:
      "Returns quotations in DRAFT|SUBMITTED|INTERNALLY_APPROVED|SENT|NEGOTIATING|CUSTOMER_REVIEW|VERIFIED.",
  })
  pendingQuotations(@CurrentUser("tenantId") tenantId: string) {
    return this.dashboard.pendingQuotations(tenantId);
  }

  @Get("by-category/on_hold")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "Jobs currently on hold with customer-visible document summary",
  })
  listOnHoldByCategory(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @CurrentUser("id") userId: string,
  ) {
    return this.dashboard.listOnHoldWithDocs(
      tenantId,
      permissions ?? [],
      role,
      userId,
    );
  }

  @Get("status-options")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "Job status catalog (Completed and Closed are separate)",
  })
  statusOptions(
    @CurrentUser("tenantId") tenantId: string,
    @Query("job_id") jobId?: string,
  ) {
    return this.statusCatalog.listOptions(tenantId, jobId);
  }

  @Get("reopen-requests")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "List job reopen requests (Tenant Admin inbox)",
  })
  listReopenRequests(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("role") role: string,
    @Query() query: ListJobReopenRequestsQueryDto,
  ) {
    return this.reopenRequests.list(tenantId, query, role);
  }

  @Post("reopen-requests/:requestId/approve")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Approve a pending reopen request (Tenant Admin)" })
  approveReopenRequest(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("role") role: string,
    @Param("requestId", ParseUUIDPipe) requestId: string,
    @Body() dto: ReviewJobReopenRequestDto,
  ) {
    return this.reopenRequests.approve(tenantId, requestId, dto, {
      userId: actorId,
      role,
    });
  }

  @Post("reopen-requests/:requestId/reject")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Reject a pending reopen request (Tenant Admin)" })
  rejectReopenRequest(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("role") role: string,
    @Param("requestId", ParseUUIDPipe) requestId: string,
    @Body() dto: ReviewJobReopenRequestDto,
  ) {
    return this.reopenRequests.reject(tenantId, requestId, dto, {
      userId: actorId,
      role,
    });
  }

  @Post(":id/reopen-requests")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Staff: request reopen of a closed/terminal job (Tenant Admin decides)",
  })
  createReopenRequest(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("role") role: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateJobReopenRequestDto,
  ) {
    return this.reopenRequests.create(tenantId, id, dto, {
      userId: actorId,
      role,
    });
  }

  @Post("status-catalog")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Add a custom job status — send { label } (code/maps_to optional). Pass job_id to apply it to that job immediately.",
  })
  createStatusCatalog(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("role") role: string,
    @CurrentUser("permissions") permissions: string[],
    @Body() dto: CreateStatusCatalogDto,
  ) {
    return this.statusCatalog.createCustom(tenantId, dto, actorId, {
      role,
      permissions,
    });
  }

  @Patch("status-catalog/:catalogId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update a job status catalog row" })
  updateStatusCatalog(
    @CurrentUser("tenantId") tenantId: string,
    @Param("catalogId", ParseUUIDPipe) catalogId: string,
    @Body() dto: UpdateStatusCatalogDto,
  ) {
    return this.statusCatalog.updateCustom(tenantId, catalogId, dto);
  }

  @Get("container-statuses")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Container status catalog (system + custom)" })
  containerStatusOptions(@CurrentUser("tenantId") tenantId: string) {
    return this.containerStatuses.listOptions(tenantId);
  }

  @Post("container-statuses")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Add a custom container status" })
  createContainerStatus(
    @CurrentUser("tenantId") tenantId: string,
    @Body() dto: CreateStatusCatalogDto,
  ) {
    return this.containerStatuses.createCustom(tenantId, dto);
  }

  @Patch("container-statuses/:catalogId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Rename a container status" })
  updateContainerStatus(
    @CurrentUser("tenantId") tenantId: string,
    @Param("catalogId", ParseUUIDPipe) catalogId: string,
    @Body() dto: UpdateStatusCatalogDto,
  ) {
    return this.containerStatuses.updateCustom(tenantId, catalogId, dto);
  }

  @Delete("container-statuses/:catalogId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Deactivate a custom container status" })
  deactivateContainerStatus(
    @CurrentUser("tenantId") tenantId: string,
    @Param("catalogId", ParseUUIDPipe) catalogId: string,
  ) {
    return this.containerStatuses.deactivate(tenantId, catalogId);
  }

  @Delete("status-catalog/:catalogId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Deactivate a custom job status (soft)" })
  deactivateStatusCatalog(
    @CurrentUser("tenantId") tenantId: string,
    @Param("catalogId", ParseUUIDPipe) catalogId: string,
  ) {
    return this.statusCatalog.deactivate(tenantId, catalogId);
  }

  @Get("job-offers")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List vendor job offers (feature-detect path)" })
  listAllJobOffers(
    @CurrentUser("tenantId") tenantId: string,
    @Query() query: VendorQuoteQueryDto,
  ) {
    return this.vendorQuotes.listForTenant(tenantId, query);
  }

  @Post("job-offers")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Pass a job to a vendor (body.job_id required)" })
  createJobOffer(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Body() dto: SendJobToVendorDto,
  ) {
    if (!dto.job_id) {
      throw new BadRequestException("job_id is required.");
    }
    return this.vendorQuotes.sendJobToVendor(
      tenantId,
      dto.job_id,
      dto,
      actorId,
    );
  }

  @Get("by-barcode/:code")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Staff barcode lookup — full job card (ports, weight, CBM, parties)",
    description:
      "Tenant-authenticated only. Printed CODE128 encodes an opaque id; job details are never returned without staff JWT + tenant scope. Public /track does not resolve by barcode.",
  })
  findByBarcode(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @CurrentUser("id") userId: string,
    @Param("code") code: string,
  ) {
    return this.service.findByBarcode(tenantId, code, permissions, role, userId);
  }

  @Post("scan")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Staff in-system barcode scan — record event + return full job details",
    description:
      "For Tenant Admin / staff scanners inside the ERP. Requires jobs.update. Returns id, ports, origin/destination, weight, CBM, pieces, parties, mode refs, and the new scan_event. Outsiders scanning the printed label only see the CODE128 string — not this payload.",
  })
  scanBarcode(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("permissions") permissions: string[],
    @Body() dto: ScanJobBarcodeDto,
  ) {
    return this.service.scanBarcode(tenantId, dto, actorId, permissions);
  }

  @Get([":id/job-offers", ":id/vendor-quotes"])
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List vendor job offers for this job" })
  listVendorQuotes(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.vendorQuotes.listForJob(tenantId, id);
  }

  @Post([":id/job-offers", ":id/pass-to-vendor", ":id/send-to-vendor"])
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Pass this job to a vendor for pricing. Customer revenue/cost is not shared.",
  })
  sendToVendor(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SendJobToVendorDto,
  ) {
    return this.vendorQuotes.sendJobToVendor(tenantId, id, dto, actorId);
  }

  @Get(":id/detail/:tab")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Job detail tab (info, costing, history, booking_form, shipments, …)",
  })
  getDetailTab(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @CurrentUser("id") userId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("tab") tab: string,
  ) {
    return this.detail.getDetailTab(
      tenantId,
      id,
      tab,
      permissions,
      role,
      userId,
    );
  }

  @Put(":id/detail/mawb")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Update air MAWB fields (flight, status, MAWB/HAWB, pallet, dimensions, weight)",
  })
  updateAirMawb(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateAirMawbDto,
  ) {
    return this.detail.updateAirMawb(
      tenantId,
      id,
      dto,
      actorId,
      permissions,
      role,
    );
  }

  @Patch(":id/detail/show_all")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @UsePipes(showAllPatchPipe)
  @ApiOperation({
    summary:
      "Patch show_all / info header fields (ports & parties by name/code)",
  })
  patchShowAll(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("role") role: string,
    @CurrentUser("permissions") permissions: string[],
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: PatchShowAllDto,
  ) {
    return this.detail.patchShowAll(
      tenantId,
      id,
      dto,
      actorId,
      role,
      permissions,
    );
  }

  @Get(":id/detail")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "Fresa job detail — header, tabs, actions, links",
  })
  getDetail(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @CurrentUser("id") userId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.detail.getDetail(tenantId, id, permissions, role, userId);
  }

  @Patch(":id/closed-overrides")
  @RequirePermissions(JOBS_PERMISSIONS.CLOSED_DELIVERY_EDIT)
  @ApiOperation({
    summary:
      "Allowlisted closed-job edits (delivery dates, DO remarks, commodity note)",
  })
  patchClosedOverrides(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("permissions") permissions: string[],
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: PatchJobClosedOverridesDto,
  ) {
    return this.detail.patchClosedOverrides(
      tenantId,
      id,
      dto,
      actorId,
      permissions,
    );
  }

  @Post(":id/change-status")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Change job status (any catalog value, anytime)",
    description:
      "PASS_TO_TRANSPORT maps to IN_PROGRESS and requires branch_id|branch_name + user_id|user_name (same as department/pass; pass_* aliases OK) to auto-pass the job to the TRANSPORT org department.",
  })
  changeStatus(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ChangeJobStatusDto,
  ) {
    return this.detail.changeStatus(
      tenantId,
      id,
      dto,
      actorId,
      permissions,
      role,
    );
  }

  @Post(":id/reopen")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Reopen closed/cancelled/delivered job (Tenant Admin only — staff use reopen-requests)",
  })
  reopenJob(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("role") role: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ReopenJobDto,
  ) {
    return this.detail.reopen(tenantId, id, dto, actorId, role);
  }

  @Patch(":id/organization/client-reference")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Upsert client reference (e.g. PO Number, SABER, RA, ISF)" })
  patchClientReference(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpsertJobPartyReferenceDto,
  ) {
    return this.detail.patchOrganizationReference(tenantId, id, dto, actorId);
  }

  @Get(":id/references")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List party + ops typed references for a job" })
  listJobReferences(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.detail.listReferences(tenantId, id);
  }

  @Put(":id/references")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Upsert a typed job reference (body includes type)" })
  upsertJobReference(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpsertJobPartyReferenceDto,
  ) {
    return this.detail.patchOrganizationReference(tenantId, id, dto, actorId);
  }

  @Put(":id/references/:type")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Upsert typed job reference by type (SABER, RA_CODE, ISF, …)",
  })
  upsertJobReferenceByType(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("type") type: string,
    @Body() dto: UpsertTypedJobReferenceDto,
  ) {
    return this.detail.upsertTypedReference(tenantId, id, type, dto, actorId);
  }

  @Get(":id/organizations")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List job organizations (Organization tab)" })
  listOrganizations(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.organizations.list(tenantId, id);
  }

  @Get(":id/organizations/party-search")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Search parties by name/code for Organization tab (no UUID typing required)",
  })
  searchOrgParties(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) _id: string,
    @Query("q") q: string,
    @Query("party_type") partyType?: string,
  ) {
    return this.organizations.searchParties(tenantId, q ?? "", partyType);
  }

  @Post(":id/organizations")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Add organization — select existing party_id from party-search or create_party inline (do not type UUIDs manually)",
  })
  addOrganization(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("permissions") permissions: string[],
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AddJobOrganizationDto,
  ) {
    return this.organizations.add(tenantId, id, dto, actorId, permissions);
  }

  @Put(":id/organizations/:orgType")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Replace organization party for a type" })
  replaceOrganization(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("permissions") permissions: string[],
    @Param("id", ParseUUIDPipe) id: string,
    @Param("orgType") orgType: string,
    @Body() dto: ReplaceJobOrganizationDto,
  ) {
    const role = orgType.toUpperCase() as JobPartyRole;
    if (!Object.values(JobPartyRole).includes(role)) {
      throw new BadRequestException(`Invalid org_type: ${orgType}`);
    }
    return this.organizations.replace(
      tenantId,
      id,
      role,
      dto,
      actorId,
      permissions,
    );
  }

  @Delete(":id/organizations/:orgType")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Unlink organization type from job" })
  removeOrganization(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("orgType") orgType: string,
  ) {
    const role = orgType.toUpperCase() as JobPartyRole;
    if (!Object.values(JobPartyRole).includes(role)) {
      throw new BadRequestException(`Invalid org_type: ${orgType}`);
    }
    return this.organizations.remove(tenantId, id, role, actorId);
  }

  @Post(":id/organizations/copy-from")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Copy organizations from parent (or source_job_id)",
  })
  copyOrganizations(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CopyJobOrganizationsDto,
  ) {
    return this.organizations.copyFromSource(tenantId, id, dto, actorId);
  }

  @Post(":id/organizations/refresh-snapshots")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Re-freeze party address/name snapshots from current master party data",
  })
  refreshOrgSnapshots(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: RefreshOrgPartySnapshotDto,
  ) {
    return this.organizations.refreshPartySnapshots(
      tenantId,
      id,
      dto,
      actorId,
    );
  }

  @Patch(":id/dimensions")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Legacy: update job header commodity/hs on Dimension tab",
  })
  patchDimensions(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: PatchJobDimensionsDto,
  ) {
    return this.detail.patchDimensions(tenantId, id, dto, actorId);
  }

  @Get(":id/dimensions")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List dimension lines" })
  listDimensions(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.dimensions.list(tenantId, id);
  }

  @Post(":id/dimensions")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Add dimension line" })
  addDimension(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpsertJobDimensionLineDto,
  ) {
    return this.dimensions.add(tenantId, id, dto, actorId);
  }

  @Patch(":id/dimensions/:lineId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update dimension line" })
  updateDimension(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("lineId", ParseUUIDPipe) lineId: string,
    @Body() dto: UpdateJobDimensionLineDto,
  ) {
    return this.dimensions.update(tenantId, id, lineId, dto, actorId);
  }

  @Delete(":id/dimensions/:lineId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Soft-delete dimension line" })
  removeDimension(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("lineId", ParseUUIDPipe) lineId: string,
  ) {
    return this.dimensions.remove(tenantId, id, lineId, actorId);
  }

  @Put(":id/dimensions/bulk")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Multiple update dimension lines" })
  bulkDimensions(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: BulkJobDimensionsDto,
  ) {
    return this.dimensions.bulk(tenantId, id, dto, actorId);
  }

  @Get(":id/dimensions/upload-sample")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Download dimension upload sample Excel" })
  async dimensionUploadSample(@Res({ passthrough: true }) res: Response) {
    const file = await this.dimensions.downloadSample();
    res.setHeader("Content-Type", file.contentType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${file.filename}"`,
    );
    return new StreamableFile(file.buffer);
  }

  @Get(":id/dimensions/export")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Export dimension lines as CSV" })
  async exportDimensions(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.dimensions.exportCsv(tenantId, id);
    res.setHeader("Content-Type", file.contentType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${file.filename}"`,
    );
    return new StreamableFile(file.buffer);
  }

  @Post(":id/dimensions/upload")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      properties: {
        file: { type: "string", format: "binary" },
        confirm: { type: "boolean" },
        replace_all: { type: "boolean" },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  @ApiOperation({
    summary: "Upload dimensions Excel/CSV/text (preview unless confirm=true)",
  })
  uploadDimensions(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File,
    @Query("confirm") confirm?: string,
    @Query("replace_all") replaceAll?: string,
  ) {
    if (!file?.buffer?.length) {
      throw new BadRequestException("file is required.");
    }
    return this.dimensions.uploadFile(
      tenantId,
      id,
      file,
      confirm === "true" || confirm === "1",
      replaceAll === "true" || replaceAll === "1",
      actorId,
    );
  }

  @Post(":id/dimensions/upload/paste")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Paste EDI Format / CSV text (Fresa upload paste flow)",
  })
  pasteDimensions(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: PasteDimensionUploadDto,
  ) {
    return this.dimensions.uploadPaste(tenantId, id, dto, actorId);
  }

  @Post(":id/dimensions/upload/confirm")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Confirm previewed dimension upload rows" })
  confirmDimensionUpload(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ConfirmDimensionUploadDto,
  ) {
    return this.dimensions.confirmUpload(tenantId, id, dto, actorId);
  }

  @Post(":id/dimensions/sync-to-cargo")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Sync dimension lines into JobCargo (create/update linked rows)",
  })
  syncDimensionsToCargo(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SyncDimensionsToCargoDto,
  ) {
    return this.dimensions.syncToCargo(tenantId, id, dto, actorId);
  }

  @Patch(":id/department")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Patch job department tab (branch/company/department/salesperson)",
  })
  patchDepartment(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: PatchJobDepartmentDto,
  ) {
    return this.tabPanels.patchDepartment(tenantId, id, dto, actorId);
  }

  @Post(":id/department/pass")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Pass job to another org department + branch + assignee (ops_user)",
    description:
      "Allowed for Tenant Admin / Branch Manager (seesAllJobDepartments), or staff whose User.department_id matches the job's current department_id. Sets department_id, branch_id, ops_user_id; syncs linked shipments; audits JOB_DEPARTMENT_PASS; notifies assignee. Assignee should list jobs with ops_user_id=<me>.",
  })
  passDepartment(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("role") role: string,
    @CurrentUser("permissions") permissions: string[],
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: PassJobDepartmentDto,
  ) {
    return this.tabPanels.passDepartment(tenantId, id, dto, {
      userId: actorId,
      role,
      permissions,
    });
  }

  @Post(":id/exchange-rates")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Upsert job exchange rate (optional apply_to_charges)",
  })
  upsertExchangeRate(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpsertJobExchangeRateDto,
  ) {
    return this.tabPanels.upsertExchangeRate(tenantId, id, dto, actorId);
  }

  @Delete(":id/exchange-rates/:rateId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Soft-delete a job exchange rate row" })
  async deleteExchangeRate(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("rateId", ParseUUIDPipe) rateId: string,
  ) {
    await this.tabPanels.deleteExchangeRate(tenantId, id, rateId, actorId);
  }

  @Post(":id/routing-legs")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Add a job routing leg" })
  createRoutingLeg(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpsertJobRoutingLegDto,
  ) {
    return this.tabPanels.createRoutingLeg(tenantId, id, dto, actorId);
  }

  @Patch(":id/routing-legs/:legId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update a job routing leg" })
  updateRoutingLeg(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("legId", ParseUUIDPipe) legId: string,
    @Body() dto: UpsertJobRoutingLegDto,
  ) {
    return this.tabPanels.updateRoutingLeg(tenantId, id, legId, dto, actorId);
  }

  @Delete(":id/routing-legs/:legId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Soft-delete a job routing leg" })
  async deleteRoutingLeg(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("legId", ParseUUIDPipe) legId: string,
  ) {
    await this.tabPanels.deleteRoutingLeg(tenantId, id, legId, actorId);
  }

  @Post(":id/routing-legs/push-to-subjobs")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Push master routing legs onto house / sub-jobs (Fresa)",
  })
  pushRoutingToSubJobs(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: PushRoutingToSubJobsDto,
  ) {
    return this.tabPanels.pushRoutingToSubJobs(tenantId, id, dto, actorId);
  }

  @Post(":id/customs-refs")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Add customs / SB / BOE reference on job" })
  createCustomsRef(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpsertJobCustomsRefDto,
  ) {
    return this.tabPanels.createCustomsRef(tenantId, id, dto, actorId);
  }

  @Patch(":id/customs-refs/:refId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update customs / SB / BOE reference" })
  updateCustomsRef(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("refId", ParseUUIDPipe) refId: string,
    @Body() dto: UpsertJobCustomsRefDto,
  ) {
    return this.tabPanels.updateCustomsRef(tenantId, id, refId, dto, actorId);
  }

  @Delete(":id/customs-refs/:refId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Soft-delete customs / SB / BOE reference" })
  async deleteCustomsRef(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("refId", ParseUUIDPipe) refId: string,
  ) {
    await this.tabPanels.deleteCustomsRef(tenantId, id, refId, actorId);
  }

  @Get(":id/gpum")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW_GP)
  @ApiOperation({ summary: "GPUM allocations for job" })
  getGpum(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.gpum.get(tenantId, id);
  }

  @Put(":id/gpum")
  @RequirePermissions(JOBS_PERMISSIONS.GPUM_MANAGE)
  @ApiOperation({ summary: "Replace GPUM allocations (total must be 100%)" })
  putGpum(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: PutJobGpumDto,
  ) {
    return this.gpum.put(tenantId, id, dto, actorId);
  }

  @Post(":id/containers/storage-charges/calculate")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Calculate storage/detention from slabs" })
  calculateStorageCharges(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CalculateStorageChargesDto,
  ) {
    return this.storageCosting.calculate(tenantId, id, dto);
  }

  @Post(":id/containers/storage-charges/confirm-to-costing")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Confirm storage lines into job costing" })
  confirmStorageToCosting(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ConfirmStorageChargesDto,
  ) {
    return this.storageCosting.confirmToCosting(tenantId, id, dto, actorId);
  }

  @Get(":id/charges/:chargeId/attachments")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "List attachments on a costing line (optional ?side=SALE|COST|CHARGE)",
  })
  listChargeAttachments(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("chargeId", ParseUUIDPipe) chargeId: string,
    @Query("side") side?: JobChargeAttachmentSide,
  ) {
    return this.chargeAttachments.list(tenantId, id, chargeId, side);
  }

  @Post(":id/charges/:chargeId/attachments")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiConsumes("multipart/form-data", "application/json")
  @ApiBody({
    schema: {
      type: "object",
      properties: {
        file: { type: "string", format: "binary" },
        side: { type: "string", enum: ["SALE", "COST", "CHARGE"] },
        purpose: { type: "string", enum: ["GENERAL", "PAYMENT_PROOF"] },
        visible_to_customer: { type: "boolean" },
        visible_to_vendor: { type: "boolean" },
        downloadable_by_customer: { type: "boolean" },
        downloadable_by_vendor: { type: "boolean" },
        file_name: { type: "string" },
        file_url: { type: "string" },
        amount_claimed: { type: "string" },
        payment_date: { type: "string" },
        reference_number: { type: "string" },
        notes: { type: "string" },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  @ApiOperation({
    summary:
      "Attach file to costing line (SALE/COST). purpose=PAYMENT_PROOF + tenant auto-mark setting posts receipt for that party amount.",
  })
  addChargeAttachment(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("chargeId", ParseUUIDPipe) chargeId: string,
    @Body() dto: CreateJobChargeAttachmentDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.chargeAttachments.create(
      tenantId,
      id,
      chargeId,
      dto,
      actorId,
      file,
    );
  }

  @Post(":id/stop")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Stop / put job on hold (status → ON_HOLD)" })
  stopJob(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: StopJobDto,
  ) {
    return this.detail.stop(tenantId, id, dto, actorId);
  }

  @Patch(":id/hold")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Update hold reason / expected release while job is ON_HOLD (also accepts hold_reason alias)",
  })
  patchHold(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateHoldDto,
  ) {
    return this.detail.updateHold(tenantId, id, dto, actorId);
  }

  @Post(":id/resume")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Resume job from hold (status → IN_PROGRESS or dto.status)",
  })
  resumeJob(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ResumeJobDto,
  ) {
    return this.detail.resume(tenantId, id, dto, actorId);
  }

  @Get(":id")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Get a job with air details, charges, milestones, and its house jobs (if a master)",
  })
  findOne(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @CurrentUser("id") userId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.service.findOne(tenantId, id, permissions, {
      role,
      permissions,
      userId,
    });
  }

  @Get(":id/house-jobs")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "List the house jobs consolidated under this master job",
  })
  getHouseJobs(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.service.getHouseJobs(tenantId, id);
  }

  @Post(":id/house-jobs")
  @RequirePermissions(JOBS_PERMISSIONS.CREATE)
  @ApiOperation({
    summary:
      "Create a house job under this Sea LCL consolidation master (inherits shared transport)",
  })
  createHouseJob(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateHouseJobDto,
  ) {
    return this.service.createHouseJob(tenantId, id, dto, actorId);
  }

  @Get(":id/tracking/profile")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Staff tracking form — BL, ports, 1st/2nd leg, port of call, cut-off, cargo/customs/manifest/qty tables (seeded from job)",
  })
  getTrackingProfile(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.trackingProfile.getOrCreate(tenantId, id);
  }

  @Put(":id/tracking/profile")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Save tracking sections (BL, origin/dest, legs, POC eta/ata/etd/atd, terminal cut-off, cargo/pre-manifest/qty)",
  })
  putTrackingProfile(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpsertJobTrackingProfileDto,
  ) {
    return this.trackingProfile.upsert(tenantId, id, dto, actorId);
  }

  @Get(":id/tracking")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Track & trace (same payload as public /track) — route, timeline (milestones/containers only), cargo_info, pre_manifest, qty_gw_vol, live_tracking",
  })
  async getJobTracking(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("container") container?: string,
    @Query("live") live?: string,
  ) {
    const payload = await this.track.trackByJobId(tenantId, id, {
      includeNotes: true,
      focusContainerNumber: container,
    });
    const includeLive = live !== "0" && live !== "false";
    if (!includeLive) return payload;
    const live_tracking = await this.liveTransport.forJob(tenantId, id);
    return { ...payload, live_tracking };
  }

  @Get(":id/tracking/live")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Live vessel or flight card for this job (AIS / flight position + Google-style external links)",
  })
  liveJobTracking(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.liveTransport.forJob(tenantId, id);
  }

  @Get(":id/tracking/pdf")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Track & Trace PDF for a job (live data)" })
  @ApiProduces("application/pdf")
  async getJobTrackingPdf(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("container") container?: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const { buffer, filename } = await this.track.trackPdfByJobId(
      tenantId,
      id,
      { focusContainerNumber: container },
    );
    res!.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
    });
    return new StreamableFile(buffer);
  }

  @Get(":id/milestones")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Job milestones + unified track history (same timeline as Track & Trace)",
  })
  async getMilestones(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    const tracked = await this.track.trackByJobId(tenantId, id, {
      includeNotes: true,
    });
    return {
      success: true,
      data: tracked.data.milestones,
      history: tracked.data.history,
      moves: tracked.data.moves,
      events: tracked.data.events,
      summary: tracked.data.summary,
      status: tracked.data.status,
      status_label: tracked.data.status_label,
      current_status: tracked.data.current_status,
      container_number: tracked.data.container_number,
      container_type: tracked.data.container_type,
      iso_size: tracked.data.iso_size,
      progress_legs: tracked.data.progress_legs,
      route_legs: tracked.data.route_legs,
      ports: tracked.data.ports,
      vessel_name: tracked.data.vessel_name,
      voyage_number: tracked.data.voyage_number,
      containers: tracked.data.containers,
      public_url: tracked.data.public_url,
    };
  }

  @Get(":id/pnl")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW_GP)
  @ApiOperation({
    summary:
      "Job P&L breakdown — revenue lines, cost lines, GP summary (Ch.8.2)",
  })
  getPnl(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.service.getPnl(tenantId, id);
  }

  @Get(":id/ledger")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Job finance ledger — sale + purchase invoices and credit/debit notes for this job",
  })
  getJobLedger(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.detail.getJobLedger(tenantId, id);
  }

  @Get(":id/port-token")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Admin: view customer port-token form + containers (customer confirm appears here)",
  })
  getPortToken(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.detail.getPortToken(tenantId, id);
  }

  @Post(":id/port-token/confirm")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Admin: issue/record port token when customer did not (same body as portal confirm)",
  })
  @ApiBody({ type: StaffConfirmPortTokenDto })
  confirmPortTokenAdmin(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: StaffConfirmPortTokenDto,
  ) {
    return this.detail.confirmPortToken(tenantId, id, actorId, dto);
  }

  @Get(":id/notes")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List notes on a job" })
  listNotes(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.service.listNotes(tenantId, id);
  }

  @Get(":id/documents")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "List documents attached to a job (filter ?uploader_side=CUSTOMER|VENDOR|STAFF)",
  })
  listDocuments(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: ListJobDocumentsQueryDto,
  ) {
    return this.service.listDocuments(tenantId, id, query);
  }

  @Get(":id/email-recipients/suggest")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Suggest To/CC emails from job org party contacts (Fresa multi-email)",
  })
  suggestEmailRecipients(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.detail.suggestEmailRecipients(tenantId, id);
  }

  @Get(":id/containers/fill")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Container fill indicators — weight % and CBM % for all containers",
  })
  getContainersFill(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.service.getContainerFill(tenantId, id);
  }

  @Get(":id/containers/:containerKey/fill")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Container fill indicator for one container (UUID or container_number)",
  })
  getContainerFill(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("containerKey") containerKey: string,
  ) {
    return this.service.getContainerFill(
      tenantId,
      id,
      decodeURIComponent(containerKey),
    );
  }

  @Get(":id/cutoffs")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "SI / VGM / CY cutoff traffic-light status (green / amber ≤24h / red past)",
  })
  getCutoffStatus(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.service.getCutoffStatus(tenantId, id);
  }

  @Get(":id/cargo")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List cargo lines on a Sea FCL or Sea LCL job" })
  listCargo(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.service.listCargo(tenantId, id);
  }

  @Get(":id/bills-of-lading")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List bills of lading on a Sea FCL job" })
  async listBillsOfLading(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    const rows = await this.service.listBillsOfLading(tenantId, id);
    return this.sectionFiles.decorateList(
      tenantId,
      "JOB",
      id,
      "bills_of_lading",
      rows,
    );
  }

  @Get(":id/stuffing-records")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List stuffing records on a Sea FCL job" })
  async listStuffingRecords(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    const rows = await this.service.listStuffingRecords(tenantId, id);
    return this.sectionFiles.decorateList(
      tenantId,
      "JOB",
      id,
      "stuffing_records",
      rows,
    );
  }

  @Post()
  @RequirePermissions(JOBS_PERMISSIONS.CREATE)
  @ApiOperation({
    summary:
      "Create a job (booking). AIR_EXPORT auto-seeds 15 milestones; SEA_FCL_EXPORT auto-seeds 16 FCL milestones + sea_fcl_details. Set parent_job_id for a HOUSE job.",
  })
  create(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @Body() dto: CreateJobDto,
  ) {
    return this.service.create(tenantId, dto, actorId, permissions, role);
  }

  @Post(["vendor-quotes/:quoteId/approve", "job-offers/:quoteId/approve"])
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Approve a vendor-priced quote" })
  approveVendorQuote(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("quoteId", ParseUUIDPipe) quoteId: string,
  ) {
    return this.vendorQuotes.decide(tenantId, quoteId, true, actorId);
  }

  @Post(["vendor-quotes/:quoteId/disapprove", "job-offers/:quoteId/disapprove"])
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Disapprove a vendor-priced quote" })
  disapproveVendorQuote(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("quoteId", ParseUUIDPipe) quoteId: string,
  ) {
    return this.vendorQuotes.decide(tenantId, quoteId, false, actorId);
  }

  @Patch(":id")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Update a job (not allowed once COMPLETED, CLOSED, or CANCELLED)",
  })
  update(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateJobDto,
  ) {
    return this.service.update(tenantId, id, dto, actorId, {
      permissions,
      role,
    });
  }

  @Get(":id/close-checklist")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Close blockers: uninvoiced sale charges, unposted vouchers, open shipments",
  })
  getCloseChecklist(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.service.getCloseChecklist(tenantId, id);
  }

  @Post(":id/close")
  @RequirePermissions(JOBS_PERMISSIONS.CLOSE)
  @ApiOperation({
    summary:
      "Close a job (status -> CLOSED). Enforces close checklist unless force=true. COMPLETED remains a separate ops-finished status.",
  })
  closeJob(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CloseJobDto = {},
  ) {
    return this.service.closeJob(tenantId, id, actorId, dto, {
      permissions,
      role,
    });
  }

  @Post(":id/copy")
  @RequirePermissions(JOBS_PERMISSIONS.CREATE)
  @ApiOperation({
    summary:
      "Copy a job with selective flags (parties/route default on; containers/sale/cost/dimensions/department/vessel opt-in)",
  })
  copyJob(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CopyJobDto = {},
  ) {
    return this.service.copyJob(tenantId, id, dto, actorId);
  }

  @Get(":id/shipments")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List shipments attached to this job" })
  listJobShipments(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.service.listJobShipments(tenantId, id);
  }

  @Post(":id/shipments/attach")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Attach existing shipment(s) to this master job" })
  attachJobShipments(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AttachJobShipmentsDto,
  ) {
    return this.service.attachJobShipments(tenantId, id, dto, actorId);
  }

  @Post(":id/shipments")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Attach existing shipment(s) and/or create a new shipment on this job",
  })
  attachOrCreateJobShipments(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: JobShipmentsBodyDto,
  ) {
    return this.service.attachJobShipments(tenantId, id, dto, actorId);
  }

  @Post(":id/cancel")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Cancel a job (status -> CANCELLED)",
    description: "Body requires reason (min 3 characters).",
  })
  cancelJob(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CancelJobDto,
  ) {
    return this.service.cancelJob(
      tenantId,
      id,
      actorId,
      { permissions, role },
      dto,
    );
  }

  @Get(":id/d2d-air-details")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Get Door-to-Door air details for a job" })
  getD2dAirDetails(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.d2dBookings.getAirDetails(tenantId, id);
  }

  @Put(":id/d2d-air-details")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Upsert Door-to-Door air details (+ packages)" })
  putD2dAirDetails(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpsertD2dAirDetailsDto,
  ) {
    return this.d2dBookings.putAirDetails(tenantId, id, dto, actorId);
  }

  @Get(":id/d2d-sea-details")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Get Door-to-Door sea details for a job" })
  getD2dSeaDetails(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.d2dBookings.getSeaDetails(tenantId, id);
  }

  @Put(":id/d2d-sea-details")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Upsert Door-to-Door sea details (+ containers/packages)",
  })
  putD2dSeaDetails(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpsertD2dSeaDetailsDto,
  ) {
    return this.d2dBookings.putSeaDetails(tenantId, id, dto, actorId);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(JOBS_PERMISSIONS.DELETE)
  @ApiOperation({ summary: "Soft-delete a completed or cancelled job" })
  async remove(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    await this.service.softDelete(tenantId, id, actorId, {
      permissions,
      role,
    });
  }

  @Patch(":id/air-details")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update Air Export / Air Import booking fields" })
  updateAirDetails(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateAirJobDetailDto,
  ) {
    return this.service.updateAirDetails(tenantId, id, dto, actorId);
  }

  @Patch(":id/sea-fcl-details")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Update Sea FCL-specific booking fields (shipping line, BL numbers, cutoffs, VGM/SI)",
  })
  updateSeaFclDetails(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateSeaFclJobDetailDto,
  ) {
    return this.service.updateSeaFclDetails(tenantId, id, dto, actorId);
  }

  @Post(":id/sea-fcl-details/si-submission")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Record SI submission (date + version) and mark SI_SUBMITTED milestone",
  })
  submitSi(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SubmitSiDto,
  ) {
    return this.service.submitSi(tenantId, id, dto, actorId);
  }

  @Post(":id/sea-fcl-details/vgm-submission")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Record VGM submission (date + SM1/SM2) and mark VGM_SUBMITTED milestone",
  })
  submitVgm(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SubmitVgmDto,
  ) {
    return this.service.submitVgm(tenantId, id, dto, actorId);
  }

  @Patch(":id/sea-lcl-details")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Update Sea LCL-specific booking fields (CFS, consolidation, BL, customs, storage)",
  })
  updateSeaLclDetails(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateSeaLclJobDetailDto,
  ) {
    return this.service.updateSeaLclDetails(tenantId, id, dto, actorId);
  }

  @Post(":id/sea-lcl-details/si-submission")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Record LCL SI submission and mark SI_SUBMITTED milestone",
  })
  submitLclSi(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SubmitLclSiDto,
  ) {
    return this.service.submitLclSi(tenantId, id, dto, actorId);
  }

  @Get(":id/lcl-consolidation")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "LCL master consolidation summary — house totals by weight/CBM/pieces",
  })
  getLclConsolidation(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.seaLcl.getConsolidation(tenantId, id);
  }

  @Post(":id/lcl/attach-house")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Attach an existing house LCL job under this master MBL",
  })
  attachLclHouse(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AttachLclHouseDto,
  ) {
    return this.seaLcl.attachHouse(tenantId, id, dto, actorId);
  }

  @Post(":id/lcl/detach-house/:houseJobId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Detach a house LCL job from this master" })
  detachLclHouse(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("houseJobId", ParseUUIDPipe) houseJobId: string,
  ) {
    return this.seaLcl.detachHouse(tenantId, id, houseJobId, actorId);
  }

  @Post(":id/lcl/propagate-shared")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Push master shared transport (ports/carrier/vessel/MBL) onto all house jobs — does not overwrite HBL/parties/cargo",
  })
  propagateLclShared(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.seaLcl.propagateShared(tenantId, id, actorId);
  }

  @Post(":id/lcl/milestones/cargo-received-at-cfs")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Mark CARGO_RECEIVED_AT_CFS on LCL export house/master",
  })
  markLclCargoReceivedAtCfs(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.seaLcl.markCargoReceivedAtCfs(tenantId, id, actorId);
  }

  @Post(":id/lcl/milestones/consolidation-started")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Mark CONSOLIDATION_STARTED on LCL export master" })
  markLclConsolidationStarted(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.seaLcl.markConsolidationStarted(tenantId, id, actorId);
  }

  @Post(":id/lcl/milestones/cfs-stuffing-completed")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Mark CFS_STUFFING_COMPLETED on LCL export job" })
  markLclCfsStuffingCompleted(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.seaLcl.markCfsStuffingCompleted(tenantId, id, actorId);
  }

  @Post(":id/lcl/milestones/cfs-devanning-completed")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Mark CFS_DEVANNING_COMPLETED on LCL import job" })
  markLclCfsDevanningCompleted(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.seaLcl.markCfsDevanningCompleted(tenantId, id, actorId);
  }

  @Post(":id/lcl/transhipment-link")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Link LCL Import job to an outbound SEA_LCL_EXPORT or SEA_FCL_EXPORT job",
  })
  linkLclTranshipment(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: LinkLclTranshipmentDto,
  ) {
    return this.seaLclImport.linkTranshipment(tenantId, id, dto, actorId);
  }

  @Post(":id/lcl/wms-storage-link")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Link Week 17 WMS storage charge to LCL import job for CFS billing",
  })
  linkLclWmsStorage(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: LinkLclWmsStorageDto,
  ) {
    return this.seaLclImport.linkWmsStorageCharge(tenantId, id, dto, actorId);
  }

  @Post(":id/lcl/cfs-storage/calculate")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Calculate LCL CFS storage from sea-lcl-details or linked WMS charge",
  })
  calculateLclCfsStorage(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: LclCfsStorageCalculationDto,
  ) {
    return this.seaLclImport.calculateCfsStorage(tenantId, id, dto);
  }

  @Post(":id/lcl/cfs-storage-invoice")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Create DRAFT CFS storage invoice for LCL import job",
  })
  createLclCfsStorageInvoice(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.seaLclImport.createCfsStorageInvoice(tenantId, id, actorId);
  }

  @Patch(":id/land-details")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update Land / trucking booking fields" })
  updateLandDetails(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateLandJobDetailDto,
  ) {
    return this.land.updateDetails(tenantId, id, dto, actorId);
  }

  @Post(":id/land/assign-trucker")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Assign a trucker to a LAND job and mark PICKUP_SCHEDULED",
  })
  assignLandTrucker(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AssignLandTruckerDto,
  ) {
    return this.land.assignTrucker(tenantId, id, dto, actorId);
  }

  @Post(":id/land/pickup")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Record land cargo pickup" })
  recordLandPickup(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: RecordLandPickupDto,
  ) {
    return this.land.recordPickup(tenantId, id, dto, actorId);
  }

  @Post(":id/land/border-crossing")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Record land border crossing / customs cleared at border",
  })
  recordLandBorderCrossing(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: RecordLandBorderCrossingDto,
  ) {
    return this.land.recordBorderCrossing(tenantId, id, dto, actorId);
  }

  @Patch(":id/land/cross-border")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Upsert cross-border declaration fields on a LAND job",
  })
  upsertLandCrossBorder(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateLandJobDetailDto,
  ) {
    return this.land.upsertCrossBorder(tenantId, id, dto, actorId);
  }

  @Post(":id/land/pod")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Record LAND proof of delivery" })
  createLandPod(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateLandPodDto,
  ) {
    return this.land.createPod(tenantId, id, dto, actorId);
  }

  @Patch(":id/road-freight-details")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update Road Freight booking fields" })
  updateRoadFreightDetails(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoadFreightJobDetailDto,
  ) {
    return this.roadFreight.updateDetails(tenantId, id, dto, actorId);
  }

  @Post(":id/road-freight/assign-trucker")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Assign a trucker to a ROAD_FREIGHT job and mark PICKUP_SCHEDULED",
  })
  assignRoadFreightTrucker(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AssignRoadFreightTruckerDto,
  ) {
    return this.roadFreight.assignTrucker(tenantId, id, dto, actorId);
  }

  @Post(":id/road-freight/pickup")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Record road freight cargo pickup" })
  recordRoadFreightPickup(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: RecordRoadFreightPickupDto,
  ) {
    return this.roadFreight.recordPickup(tenantId, id, dto, actorId);
  }

  @Post(":id/road-freight/border-crossing")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Record road freight border crossing / customs cleared at border",
  })
  recordRoadFreightBorderCrossing(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: RecordRoadFreightBorderCrossingDto,
  ) {
    return this.roadFreight.recordBorderCrossing(tenantId, id, dto, actorId);
  }

  @Patch(":id/road-freight/cross-border")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Upsert cross-border declaration fields on a ROAD_FREIGHT job",
  })
  upsertRoadFreightCrossBorder(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoadFreightJobDetailDto,
  ) {
    return this.roadFreight.upsertCrossBorder(tenantId, id, dto, actorId);
  }

  @Post(":id/road-freight/pod")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Record ROAD_FREIGHT proof of delivery" })
  createRoadFreightPod(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateRoadFreightPodDto,
  ) {
    return this.roadFreight.createPod(tenantId, id, dto, actorId);
  }


  @Patch(":id/courier-details")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update Courier booking fields" })
  updateCourierDetails(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateCourierJobDetailDto,
  ) {
    return this.courier.updateDetails(tenantId, id, dto, actorId);
  }

  @Post(":id/courier/confirm-booking")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Confirm courier booking and generate tracking / barcode",
  })
  confirmCourierBooking(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ConfirmCourierBookingDto,
  ) {
    return this.courier.confirmBooking(tenantId, id, dto, actorId);
  }

  @Get(":id/courier/checkpoints")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List courier delivery checkpoints" })
  listCourierCheckpoints(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.courier.listCheckpoints(tenantId, id);
  }

  @Post(":id/courier/scan-checkpoint")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Scan a courier barcode / checkpoint and update milestones",
  })
  scanCourierCheckpoint(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ScanCourierCheckpointDto,
  ) {
    return this.courier.scanCheckpoint(tenantId, id, dto, actorId);
  }

  @Post(":id/courier/link-export")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Link this courier job to an outbound COURIER job" })
  linkCourierExport(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: LinkCourierJobDto,
  ) {
    return this.courier.linkExport(tenantId, id, dto, actorId);
  }

  @Post(":id/courier/link-import")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Link this courier job to an inbound COURIER job" })
  linkCourierImport(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: LinkCourierJobDto,
  ) {
    return this.courier.linkImport(tenantId, id, dto, actorId);
  }

  @Post(":id/courier/pod")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Record COURIER proof of delivery" })
  createCourierPod(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateCourierPodDto,
  ) {
    return this.courier.createPod(tenantId, id, dto, actorId);
  }

  @Post(":id/transport-requests")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Create a transport request on any job type" })
  createTransportRequest(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateTransportRequestDto,
  ) {
    return this.transport.createForJob(tenantId, id, dto, actorId);
  }

  @Get(":id/transport-requests")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List transport requests for a job" })
  listTransportRequests(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.transport.listForJob(tenantId, id);
  }

  @Patch(":id/milestones/:milestoneKey")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Update a milestone (code/name, not UUID). Set description for customer display; set actual_date/completed_at to mark complete with date+time.",
  })
  completeMilestone(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("milestoneKey") milestoneKey: string,
    @Body() dto: UpdateJobMilestoneDto,
  ) {
    return this.service.completeMilestone(
      tenantId,
      id,
      decodeURIComponent(milestoneKey),
      dto,
      actorId,
      { permissions, role },
    );
  }

  @Post(":id/milestones")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Add a custom milestone outside the standard taxonomy",
  })
  addCustomMilestone(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("permissions") permissions: string[],
    @CurrentUser("role") role: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateCustomMilestoneDto,
  ) {
    return this.service.addCustomMilestone(tenantId, id, dto, actorId, {
      permissions,
      role,
    });
  }

  @Get(":id/charges")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "List job charge lines (costing grid)",
    description:
      "Typed sale/cost sides with tax, Dr/Cr, GP, prorated_status, line_no, unit, pp_cc",
  })
  @ApiOkResponse({ type: JobChargesListResponseDto })
  listCharges(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.costing.listCharges(tenantId, id);
  }

  @Get(":id/charges/history")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Job costing revision history (all lines)" })
  chargeHistory(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.costing.getHistory(tenantId, id);
  }

  @Get(":id/charges/:chargeId/history")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Costing revision history for one charge line" })
  chargeLineHistory(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("chargeId", ParseUUIDPipe) chargeId: string,
  ) {
    return this.costing.getHistory(tenantId, id, chargeId);
  }

  @Post(":id/charges")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Add a charge line — Job P&L recalculates automatically",
  })
  addCharge(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateJobChargeDto,
  ) {
    return this.service.addCharge(tenantId, id, dto, actorId);
  }

  @Post(":id/charges/composite")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Add paired charge + sale + cost line (Fresa Costing Add)",
  })
  addCompositeCharge(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CompositeJobChargeDto,
  ) {
    return this.costing.addComposite(tenantId, id, dto, actorId);
  }

  @Patch(":id/charges/:chargeId/sale")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Patch sale side of a costing line" })
  patchChargeSale(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("role") role: string,
    @CurrentUser("permissions") permissions: string[],
    @Param("id", ParseUUIDPipe) id: string,
    @Param("chargeId", ParseUUIDPipe) chargeId: string,
    @Body() dto: SaleSectionDto,
  ) {
    return this.costing.patchSale(tenantId, id, chargeId, dto, actorId, {
      role,
      permissions,
    });
  }

  @Patch(":id/charges/:chargeId/cost")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Patch cost side of a costing line" })
  patchChargeCost(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("role") role: string,
    @CurrentUser("permissions") permissions: string[],
    @Param("id", ParseUUIDPipe) id: string,
    @Param("chargeId", ParseUUIDPipe) chargeId: string,
    @Body() dto: CostSectionDto,
  ) {
    return this.costing.patchCost(tenantId, id, chargeId, dto, actorId, {
      role,
      permissions,
    });
  }

  @Post(":id/get-charges")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Pull standard / quotation charges onto job (Fresa Get Charges)",
  })
  getCharges(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GetJobChargesDto,
  ) {
    return this.service.getCharges(tenantId, id, dto, actorId);
  }

  @Post(":id/get-job-charges")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Get Job Charges from shipment (preview when confirm=false; submit when true)",
  })
  getJobChargesFromShipment(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GetJobChargesFromShipmentDto,
  ) {
    return this.costing.getJobChargesFromShipment(tenantId, id, dto, actorId);
  }

  @Post(":id/copy-charges")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Copy charges from another job, shipment, or quotation (Fresa Copy Charges)",
  })
  copyCharges(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CopyJobChargesDto,
  ) {
    return this.service.copyCharges(tenantId, id, dto, actorId);
  }

  @Get(":id/edi/types")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Eligible EDI types for this job (Generate EDI picker)" })
  listJobEdiTypes(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.jobEdi.listTypes(tenantId, id);
  }

  @Post(":id/edi/generate")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Generate EDI file for this job" })
  generateJobEdi(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobEdiDto,
  ) {
    return this.jobEdi.generate(tenantId, id, dto, actorId);
  }

  @Get(":id/edi/submissions")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List EDI submissions for this job" })
  listJobEdiSubmissions(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.jobEdi.listSubmissions(tenantId, id);
  }

  @Get(":id/edi/submissions/:submissionId/download")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Download job EDI as PDF (authenticated stream). Do not fetch S3 URLs from the browser.",
  })
  downloadJobEdiSubmission(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("submissionId", ParseUUIDPipe) submissionId: string,
    @Res() res: Response,
  ) {
    return this.jobEdi.download(tenantId, id, submissionId, res);
  }

  @Get(":id/profit-share/calculator")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW_GP)
  @ApiOperation({
    summary: "Profit-share calculator header weights",
    description:
      "G.Weight / N.Weight (container rollup) / Volume / Chargeable Weight / pieces",
  })
  @ApiOkResponse({ type: ProfitShareCalculatorResponseDto })
  profitShareCalculator(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.profitShare.calculator(tenantId, id);
  }

  @Get(":id/profit-share/accounts")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "Profit Share A/C — Party Account (Chart of Accounts)",
    description:
      "Postable GL accounts for profit_share_account_id (not party UUIDs)",
  })
  @ApiOkResponse({ type: ProfitShareAccountsResponseDto })
  profitShareAccounts(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: ProfitShareAccountsQueryDto,
  ) {
    return this.profitShare.listAccounts(tenantId, id, query);
  }

  @Post(":id/profit-share/preview")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW_GP)
  @ApiOperation({
    summary: "Profit share calculator preview",
    description:
      "Declared Sale/Cost lines, Our Profit Share, Shipment No., calculator weights",
  })
  @ApiOkResponse({ type: ProfitSharePreviewResponseDto })
  profitSharePreview(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ProfitSharePreviewDto,
  ) {
    return this.profitShare.preview(tenantId, id, dto);
  }

  @Post(":id/profit-share/add")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Add profit share charge line from calculator" })
  profitShareAdd(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ProfitShareAddDto,
  ) {
    return this.profitShare.add(tenantId, id, dto, actorId);
  }

  @Get(":id/vouchers")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List vouchers linked to this job" })
  listJobVouchers(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.costing.listVouchers(tenantId, id);
  }

  @Post(":id/vouchers/generate")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Generate draft voucher from selected charge lines" })
  generateJobVoucher(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobVoucherDto,
  ) {
    return this.costing.generateVoucher(tenantId, id, dto, actorId);
  }

  @Get(":id/invoices/sale/form")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Sales invoice form preview — source=job (costing sale amounts) | quotation | auto",
    description:
      "Generate from job: ?source=job (needs_costing when empty). Generate from quotation: ?source=quotation. Default auto tries job then quotation.",
  })
  saleInvoiceForm(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("charge_ids") chargeIds?: string,
    @Query("source") source?: string,
  ) {
    const ids = chargeIds
      ? chargeIds.split(",").map((s) => s.trim()).filter(Boolean)
      : undefined;
    return this.costing.getSaleInvoiceForm(tenantId, id, ids, source);
  }

  @Post(":id/invoices/sale")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Save sales invoice or generate from job sale charges (source=job|JOB_COSTING; no quotation fallback)",
  })
  generateSaleInvoice(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("role") role: string,
    @CurrentUser("permissions") permissions: string[],
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: JobInvoiceFormSaveDto,
  ) {
    return this.costing.createSaleInvoice(
      tenantId,
      id,
      dto ?? {},
      actorId,
      undefined,
      { role, permissions },
    );
  }

  @Get(":id/invoices/purchase/bulk")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "Bulk PI preview — vouchers + pending cost lines by vendor",
    description:
      "Fresa Generate Bulk Purchase Invoice dialog payload (groups, totals, voucher list)",
  })
  previewBulkPurchaseInvoice(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.costing.previewBulkPurchaseInvoice(tenantId, id);
  }

  @Post(":id/invoices/purchase/bulk")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Generate bulk purchase invoices (one DRAFT PI per vendor + currency)",
  })
  generateBulkPurchaseInvoice(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: JobInvoiceFromChargesDto,
  ) {
    return this.costing.createBulkPurchaseInvoice(
      tenantId,
      id,
      dto ?? {},
      actorId,
    );
  }

  @Get(":id/invoices/purchase/form")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Purchase invoice form — cost amounts only (vendor offer → costing cost lines → empty)",
  })
  purchaseInvoiceForm(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("charge_ids") chargeIds?: string,
  ) {
    const ids = chargeIds
      ? chargeIds.split(",").map((s) => s.trim()).filter(Boolean)
      : undefined;
    return this.costing.getPurchaseInvoiceForm(tenantId, id, ids);
  }

  @Post(":id/invoices/purchase")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiConsumes("application/json", "multipart/form-data")
  @UseInterceptors(FileInterceptor("file"))
  @ApiOperation({
    summary:
      "Save purchase / vendor invoice form (DRAFT/CREATE); optional PDF upload field `file`",
  })
  generatePurchaseInvoice(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @CurrentUser("role") role: string,
    @CurrentUser("permissions") permissions: string[],
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: JobInvoiceFormSaveDto & { data?: string },
    @UploadedFile() file?: Express.Multer.File,
  ) {
    let body: JobInvoiceFormSaveDto = dto ?? {};
    if (typeof dto?.data === "string" && dto.data.trim()) {
      try {
        body = JSON.parse(dto.data) as JobInvoiceFormSaveDto;
      } catch {
        throw new BadRequestException(
          "multipart field `data` must be a JSON string of the invoice form.",
        );
      }
    }
    return this.costing.createPurchaseInvoice(
      tenantId,
      id,
      body,
      actorId,
      file,
      { role, permissions },
    );
  }

  @Get(":id/pnl/custom-duty")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW_GP)
  @ApiOperation({ summary: "Job profit sheet filtered for custom duty charges" })
  customDutyPnl(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.costing.getCustomDutyPnl(tenantId, id);
  }

  @Patch(":id/charges/:chargeId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update a charge line" })
  updateCharge(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("chargeId", ParseUUIDPipe) chargeId: string,
    @Body() dto: UpdateJobChargeDto,
  ) {
    return this.service.updateCharge(tenantId, id, chargeId, dto, actorId);
  }

  @Post(":id/charges/:chargeId/mark-paid")
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", format: "binary" },
        side: { type: "string", enum: ["SALE", "COST"] },
        amount_claimed: { type: "string" },
        payment_date: { type: "string", example: "2026-11-06" },
        reference_number: { type: "string" },
        notes: { type: "string" },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  @ApiOperation({
    summary:
      "Mark job costing line paid (proof required) — creates/posts invoice for that party amount then RECEIPT/PAYMENT",
  })
  markChargePaid(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("chargeId", ParseUUIDPipe) chargeId: string,
    @Body()
    body: {
      side?: "SALE" | "COST";
      amount_claimed?: string | number;
      payment_date?: string;
      reference_number?: string;
      notes?: string;
    },
    @UploadedFile() file?: Express.Multer.File,
  ) {
    const amount =
      body.amount_claimed != null && body.amount_claimed !== ""
        ? Number(body.amount_claimed)
        : undefined;
    return this.costing.markChargePaidWithProof(
      tenantId,
      id,
      chargeId,
      {
        side: body.side,
        amount_claimed: Number.isFinite(amount) ? amount : undefined,
        payment_date: body.payment_date,
        reference_number: body.reference_number,
        notes: body.notes,
      },
      file,
      actorId,
    );
  }

  @Post(":id/charges/:chargeId/mark-unpaid")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Mark job costing line unpaid — cancels linked RECEIPT/PAYMENT on the charge invoice",
  })
  markChargeUnpaid(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("chargeId", ParseUUIDPipe) chargeId: string,
    @Body()
    body: {
      side?: "SALE" | "COST";
      reason?: string;
    },
  ) {
    return this.costing.markChargeUnpaid(
      tenantId,
      id,
      chargeId,
      { side: body?.side, reason: body?.reason },
      actorId,
    );
  }

  @Delete(":id/charges/:chargeId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Remove a charge line" })
  async removeCharge(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("chargeId", ParseUUIDPipe) chargeId: string,
  ) {
    await this.service.removeCharge(tenantId, id, chargeId);
  }

  @Post(":id/prorate-cost/:chargeCodeId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Distribute a master job's cost line to house jobs (or attached shipments if no houses)",
  })
  prorateMasterCost(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("chargeCodeId", ParseUUIDPipe) chargeCodeId: string,
  ) {
    return this.service.prorateMasterCost(tenantId, id, chargeCodeId, actorId);
  }

  @Post(":id/prorate-to-shipments")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Prorate a master job cost line onto attached shipments (weight/CBM/kg) as ShipmentCharge",
  })
  prorateToShipments(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ProrateToShipmentsDto,
  ) {
    return this.service.prorateToShipments(tenantId, id, dto, actorId);
  }

  @Post(":id/cancel-prorate")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Cancel prorated ShipmentCharge lines written from this job's cost charges",
  })
  cancelProrate(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CancelProrateDto = {},
  ) {
    return this.service.cancelProrate(tenantId, id, dto, actorId);
  }

  @Post(":id/notes")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Add a note to a job" })
  addNote(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateJobNoteDto,
  ) {
    return this.service.addNote(tenantId, id, dto, actorId);
  }

  @Patch(":id/notes/:noteId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update a job note" })
  updateNote(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("noteId", ParseUUIDPipe) noteId: string,
    @Body() dto: UpdateJobNoteDto,
  ) {
    return this.service.updateNote(tenantId, id, noteId, dto, actorId);
  }

  @Delete(":id/notes/:noteId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Remove a job note" })
  async removeNote(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("noteId", ParseUUIDPipe) noteId: string,
  ) {
    await this.service.removeNote(tenantId, id, noteId, actorId);
  }

  @Post(":id/documents")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Register a document on a job (metadata + file URL)",
  })
  addDocument(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateJobDocumentDto,
  ) {
    return this.service.addDocument(tenantId, id, dto, actorId);
  }

  @Post(":id/documents/:documentType/upload")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: 25 * 1024 * 1024 } }),
  )
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", format: "binary" },
        visible_to_customer: { type: "boolean" },
        visible_to_vendor: { type: "boolean" },
        downloadable_by_customer: { type: "boolean" },
        downloadable_by_vendor: { type: "boolean" },
      },
    },
  })
  @ApiOperation({
    summary:
      "Multipart upload a typed job document (HAWB, MAWB, HBL, COMMERCIAL_INVOICE, …)",
  })
  uploadDocument(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("documentType") documentType: string,
    @UploadedFile() file: Express.Multer.File,
    @Body()
    body: {
      visible_to_customer?: string | boolean;
      visible_to_vendor?: string | boolean;
      downloadable_by_customer?: string | boolean;
      downloadable_by_vendor?: string | boolean;
    },
  ) {
    return this.documentUpload.uploadForJob(
      tenantId,
      id,
      documentType,
      file,
      { userId: actorId, side: OpsUploaderSide.STAFF },
      {
        visible_to_customer: multipartOptionalBool(body.visible_to_customer),
        visible_to_vendor: multipartOptionalBool(body.visible_to_vendor),
        downloadable_by_customer: multipartOptionalBool(
          body.downloadable_by_customer,
        ),
        downloadable_by_vendor: multipartOptionalBool(
          body.downloadable_by_vendor,
        ),
      },
    );
  }

  @Get(":id/documents/:documentId/download")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Download a job document file" })
  downloadDocument(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("documentId", ParseUUIDPipe) documentId: string,
    @Res() res: Response,
  ) {
    return this.documentUpload.download(
      tenantId,
      id,
      documentId,
      res,
      "STAFF",
    );
  }

  @Patch(":id/documents/:documentId/visibility")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Set customer/vendor visibility and downloadable flags on a job document",
  })
  patchDocumentVisibility(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("documentId", ParseUUIDPipe) documentId: string,
    @Body() dto: PatchJobDocumentVisibilityDto,
  ) {
    return this.documentUpload.patchVisibility(
      tenantId,
      id,
      documentId,
      dto,
      actorId,
    );
  }

  @Patch(":id/documents/:documentId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update a draft document metadata" })
  updateDocument(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("documentId", ParseUUIDPipe) documentId: string,
    @Body() dto: UpdateJobDocumentDto,
  ) {
    return this.service.updateDocument(tenantId, id, documentId, dto, actorId);
  }

  @Post(":id/documents/:documentId/finalize")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Finalize a document (DRAFT -> ORIGINAL, locked)" })
  finalizeDocument(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("documentId", ParseUUIDPipe) documentId: string,
    @Body() dto: FinalizeJobDocumentDto,
  ) {
    return this.service.finalizeDocument(
      tenantId,
      id,
      documentId,
      dto,
      actorId,
    );
  }

  @Delete(":id/documents/:documentId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Remove a draft document" })
  async removeDocument(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("documentId", ParseUUIDPipe) documentId: string,
  ) {
    await this.service.removeDocument(tenantId, id, documentId, actorId);
  }

  @Get(":id/documents/generation-status")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List async document generation tasks for a job" })
  getDocumentGenerationStatus(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.service.getDocumentGenerationStatus(tenantId, id);
  }

  @Post(":id/documents/hawb")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue HAWB PDF generation (Puppeteer + BullMQ)" })
  generateHawb(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(tenantId, id, "HAWB", dto, actorId);
  }

  @Post(":id/documents/mawb")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue MAWB PDF generation (Puppeteer + BullMQ)" })
  generateMawb(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(tenantId, id, "MAWB", dto, actorId);
  }

  @Post(":id/documents/pre-alert")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue pre-alert document PDF generation" })
  generatePreAlertDoc(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "PRE_ALERT",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/cargo-manifest")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue cargo manifest PDF generation" })
  generateCargoManifest(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "CARGO_MANIFEST",
      dto,
      actorId,
    );
  }

  // ── Week 8 — Sea FCL Export documents (Ch.10 / Ch.16) ──────────────────────

  @Get(":id/bl-draft/preview")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Preview HBL draft fields autofilled from booking form (parties, cargo, containers)",
  })
  blDraftPreview(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.blDraftFromBooking.previewForJob(tenantId, id);
  }

  @Post(":id/bl-draft/generate")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Generate downloadable HBL draft PDF using booking-form autofill (is_original=false)",
  })
  blDraftGenerate(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.blDraftFromBooking.generateDraftForJob(tenantId, id, actorId);
  }

  @Get(":id/hawb-draft/preview")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Preview HAWB draft fields autofilled from air booking form + air_details",
  })
  hawbDraftPreview(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.awbDraftFromBooking.previewForJob(tenantId, id, "HAWB");
  }

  @Get(":id/mawb-draft/preview")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Preview MAWB draft fields autofilled from air booking form + air_details",
  })
  mawbDraftPreview(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.awbDraftFromBooking.previewForJob(tenantId, id, "MAWB");
  }

  @Get(":id/awb-draft/preview")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "Shared AWB draft preview (HAWB-focused) — fallback for FE AWB Draft panel",
  })
  awbDraftPreview(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.awbDraftFromBooking.previewForJob(tenantId, id, "AWB");
  }

  @Post(":id/hawb-draft/generate")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Generate downloadable HAWB draft PDF from air booking form (client PDF remains SoT)",
  })
  hawbDraftGenerate(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.awbDraftFromBooking.generateDraftForJob(
      tenantId,
      id,
      "HAWB",
      actorId,
    );
  }

  @Post(":id/mawb-draft/generate")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Generate downloadable MAWB draft PDF from air booking form (client PDF remains SoT)",
  })
  mawbDraftGenerate(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.awbDraftFromBooking.generateDraftForJob(
      tenantId,
      id,
      "MAWB",
      actorId,
    );
  }

  @Post(":id/documents/hbl")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Queue HBL draft/original PDF (layout_variant: STANDARD | LAYOUT_A | LAYOUT_B)",
  })
  generateHbl(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(tenantId, id, "HBL", dto, actorId);
  }

  @Post(":id/documents/hbl-express-release")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Queue Non-Negotiable HBL Express/Telex Release PDF",
  })
  generateHblExpressRelease(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "HBL_EXPRESS_RELEASE",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/mbl")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Master BL / OBL PDF" })
  generateMbl(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(tenantId, id, "MBL", dto, actorId);
  }

  @Post(":id/documents/fiata-bl")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue FIATA FBL PDF" })
  generateFiataBl(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "FIATA_BL",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/rider-bl")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Queue Rider/Addendum to BL PDF (pass rider_terms)",
  })
  generateRiderBl(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "RIDER_BL",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/switch-bl")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Queue Switch BL PDF (switched_from_bl_number + switch consignee/notify)",
  })
  generateSwitchBl(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "SWITCH_BL",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/proxy-bl")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Queue Proxy BL PDF (proxy_forwarder_name / address)",
  })
  generateProxyBl(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "PROXY_BL",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/back-to-back-bl")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Back-to-Back BL PDF (master + house pair)" })
  generateBackToBackBl(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "BACK_TO_BACK_BL",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/surrender-notice")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue BL Surrender Notice PDF" })
  generateSurrenderNotice(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "SURRENDER_NOTICE",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/si")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Shipping Instruction (SI) PDF" })
  generateShippingInstruction(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "SHIPPING_INSTRUCTION",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/stuffing-report")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Queue Stuffing Report PDF from stuffing records + containers",
  })
  generateStuffingReport(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "STUFFING_REPORT",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/sailing-confirmation")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Queue Sailing Confirmation PDF (uses sailed_at / vessel sailed milestone)",
  })
  generateSailingConfirmation(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "SAILING_CONFIRMATION",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/transhipment-confirmation")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Transhipment Confirmation PDF" })
  generateTranshipmentConfirmation(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "TRANSHIPMENT_CONFIRMATION",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/freight-manifest")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Freight Manifest PDF (FCL)" })
  generateFreightManifest(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "FREIGHT_MANIFEST",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/booking-confirmation")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Booking Confirmation PDF" })
  generateBookingConfirmation(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "BOOKING_CONFIRMATION",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/job-card")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Job Card PDF" })
  generateJobCard(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "JOB_CARD",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/job-pnl")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW_GP)
  @ApiOperation({ summary: "Queue Job P&L Statement PDF" })
  generateJobPnl(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(tenantId, id, "JOB_PNL", dto, actorId);
  }

  @Post(":id/documents/job-pnl-custom-duty")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW_GP)
  @ApiOperation({ summary: "Queue Job P&L Custom Duty PDF" })
  generateJobPnlCustomDuty(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "JOB_PNL_CUSTOM_DUTY",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/proforma-invoice")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Proforma Invoice PDF for the job" })
  generateProformaInvoice(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "PROFORMA_INVOICE",
      dto,
      actorId,
    );
  }

  @Post(":id/pre-alert/send")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Send pre-alert and mark PRE_ALERT_SENT milestone complete",
  })
  sendPreAlert(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SendPreAlertDto,
  ) {
    return this.service.sendPreAlert(tenantId, id, dto, actorId);
  }

  @Post(":id/pre-alert/schedule")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Schedule a pre-alert email for a future UTC time (cron delivers it)",
  })
  schedulePreAlert(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SchedulePreAlertDto,
  ) {
    return this.service.schedulePreAlert(tenantId, id, dto, actorId);
  }

  @Post(":id/whatsapp/status")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Send WhatsApp job status update (Twilio when WHATSAPP_ENABLED=true + creds; else stub log)",
  })
  sendWhatsApp(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SendWhatsAppStatusDto,
  ) {
    return this.service.sendWhatsAppStatus(tenantId, id, dto, actorId);
  }

  @Get(":id/sub-jobs")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List operational sub-jobs under this parent" })
  async listSubJobs(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    const rows = await this.service.listSubJobs(tenantId, id);
    return this.sectionFiles.decorateList(
      tenantId,
      "JOB",
      id,
      "sub_jobs",
      rows,
    );
  }

  @Post(":id/sub-jobs")
  @RequirePermissions(JOBS_PERMISSIONS.CREATE)
  @ApiOperation({ summary: "Create an operational sub-job under this parent" })
  createSubJob(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateSubJobDto,
  ) {
    return this.service.createSubJob(tenantId, id, dto, actorId);
  }

  @Post(":id/payment-requests")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Create a payment request from job totals / parties",
  })
  createPaymentRequestFromJob(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreatePaymentRequestFromJobDto,
  ) {
    return this.service.createPaymentRequestFromJob(tenantId, id, dto, actorId);
  }

  @Post(":id/documents/e-awb")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue E-AWB PDF generation" })
  generateEawb(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(tenantId, id, "E_AWB", dto, actorId);
  }

  @Post(":id/documents/barcode-label")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue barcode label PDF" })
  generateBarcodeLabel(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "BARCODE_LABEL",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/cross-border-declaration")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Cross-Border Declaration PDF (LAND)" })
  generateCrossBorderDeclaration(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "CROSS_BORDER_DECLARATION",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/customs-transit")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Customs Transit Document PDF (LAND)" })
  generateCustomsTransit(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "CUSTOMS_TRANSIT",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/delivery-note")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Delivery Note PDF (COURIER)" })
  generateDeliveryNote(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "DELIVERY_NOTE",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/courier-report")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Courier Report PDF" })
  generateCourierReport(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "COURIER_REPORT",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/consignee-label")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue consignee label PDF" })
  generateConsigneeLabel(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "CONSIGNEE_LABEL",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/job-costing")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue job costing sheet PDF" })
  generateJobCosting(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "JOB_COSTING",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/freight-certificate")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue freight certificate PDF" })
  generateFreightCertificate(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "FREIGHT_CERTIFICATE",
      dto,
      actorId,
    );
  }

  @Get(":id/containers")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List job containers (all modes)" })
  listContainers(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("kind") kind?: string,
  ) {
    const k =
      kind?.toUpperCase() === "PLANNED"
        ? ("PLANNED" as const)
        : kind?.toUpperCase() === "ACTUAL"
          ? ("ACTUAL" as const)
          : undefined;
    return this.containerTab.list(tenantId, id, k);
  }

  @Get(":id/containers/upload-sample")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Download container upload sample Excel" })
  async containerUploadSample(@Res({ passthrough: true }) res: Response) {
    const file = await this.containerTab.downloadSample();
    res.setHeader("Content-Type", file.contentType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${file.filename}"`,
    );
    return new StreamableFile(file.buffer);
  }

  @Get(":id/containers/export")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Export containers as CSV" })
  async exportContainers(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.containerTab.exportCsv(tenantId, id);
    res.setHeader("Content-Type", file.contentType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${file.filename}"`,
    );
    return new StreamableFile(file.buffer);
  }

  @Post(":id/containers")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Add a container to a job (any mode)" })
  addContainer(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateJobContainerDto,
  ) {
    return this.containerTab.add(tenantId, id, dto, actorId);
  }

  @Post(":id/containers/generate-shipments")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Create one shipment per ACTUAL numbered container (containers count = shipments count)",
  })
  generateShipmentsFromContainers(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.containerTab.generateShipmentsFromContainers(
      tenantId,
      id,
      actorId,
    );
  }

  @Put(":id/containers/bulk")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Multiple update containers" })
  bulkContainers(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: BulkJobContainersDto,
  ) {
    return this.containerTab.bulk(tenantId, id, dto, actorId);
  }

  @Post(":id/containers/upload")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  @ApiOperation({
    summary: "Upload containers Excel/CSV (preview unless confirm=true)",
  })
  uploadContainers(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File,
    @Query("confirm") confirm?: string,
    @Query("replace_all") replaceAll?: string,
  ) {
    if (!file?.buffer?.length) {
      throw new BadRequestException("file is required.");
    }
    return this.containerTab.uploadFile(
      tenantId,
      id,
      file,
      confirm === "true" || confirm === "1",
      replaceAll === "true" || replaceAll === "1",
      actorId,
    );
  }

  @Post(":id/containers/upload/paste")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Paste CSV text for container upload" })
  pasteContainers(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: PasteContainerUploadDto,
  ) {
    return this.containerTab.uploadPaste(tenantId, id, dto, actorId);
  }

  @Post(":id/containers/upload/confirm")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Confirm previewed container upload rows" })
  confirmContainerUpload(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ConfirmContainerUploadDto,
  ) {
    return this.containerTab.confirmUpload(tenantId, id, dto, actorId);
  }

  @Patch(":id/containers/job-details")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update job details from Container tab" })
  updateJobDetailsFromContainerTab(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateJobDetailsFromContainerTabDto,
  ) {
    return this.containerTab.updateJobDetails(tenantId, id, dto, actorId);
  }

  @Post(":id/containers/sync-from-sub-jobs")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Update master containers from sub-job details (Fresa)",
  })
  syncContainersFromSubJobs(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SyncContainersFromSubJobsDto,
  ) {
    return this.containerTab.syncFromSubJobs(tenantId, id, dto, actorId);
  }

  @Post(":id/containers/push-to-sub-jobs")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Push master container seal/status onto house / sub-jobs",
  })
  pushContainersToSubJobs(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: PushContainersToSubJobsDto,
  ) {
    return this.containerTab.pushToSubJobs(tenantId, id, dto, actorId);
  }

  @Get(":id/containers/:containerKey")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "View a single container (UUID or container_number)",
  })
  getContainer(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("containerKey") containerKey: string,
  ) {
    return this.containerTab.getOne(
      tenantId,
      id,
      decodeURIComponent(containerKey),
    );
  }

  @Patch(":id/containers/:containerKey")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Update a container on a job (UUID or container_number)",
  })
  updateContainer(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("containerKey") containerKey: string,
    @Body() dto: UpdateJobContainerDto,
  ) {
    return this.containerTab.update(
      tenantId,
      id,
      decodeURIComponent(containerKey),
      dto,
      actorId,
    );
  }

  @Delete(":id/containers/:containerKey")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Remove a container from a job (UUID or container_number)",
  })
  async removeContainer(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("containerKey") containerKey: string,
  ) {
    return this.containerTab.remove(
      tenantId,
      id,
      decodeURIComponent(containerKey),
      actorId,
    );
  }

  @Post(":id/containers/:containerKey/cargo")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Assign an existing cargo line to a container (UUID or container_number)",
  })
  assignCargoToContainer(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("containerKey") containerKey: string,
    @Body() dto: AssignCargoToContainerDto,
  ) {
    return this.service.assignCargoToContainer(
      tenantId,
      id,
      decodeURIComponent(containerKey),
      dto,
      actorId,
    );
  }

  @Post(":id/containers/:containerKey/split")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Split one container across multiple house consignees (co-loading). Path accepts UUID or container_number.",
  })
  splitContainer(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("containerKey") containerKey: string,
    @Body() dto: SplitContainerDto,
  ) {
    return this.service.splitContainer(
      tenantId,
      id,
      decodeURIComponent(containerKey),
      dto,
      actorId,
    );
  }

  @Post(":id/cargo")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Add a cargo line on Sea FCL (optional container) or Sea LCL job",
  })
  addCargo(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateJobCargoDto,
  ) {
    return this.service.addCargo(tenantId, id, dto, actorId);
  }

  @Post(":id/cargo/:cargoId/documents/upload")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: 25 * 1024 * 1024 } }),
  )
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: ["file"],
      properties: {
        file: { type: "string", format: "binary" },
        document_type: {
          type: "string",
          description: "Optional DocumentType (default OTHER)",
        },
      },
    },
  })
  @ApiOperation({
    summary: "Upload a document attached to a cargo line (stored as job document)",
  })
  async uploadCargoDocument(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("cargoId", ParseUUIDPipe) cargoId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body("document_type") documentType?: string,
  ) {
    await this.service.assertCargoOnJob(tenantId, id, cargoId);
    return this.documentUpload.uploadForJob(
      tenantId,
      id,
      documentType?.trim() || "OTHER",
      file,
      { userId: actorId, side: OpsUploaderSide.STAFF },
      {
        skip_allowlist: true,
        reference_number: `CARGO:${cargoId}`,
        booking_form_kind: "cargo_line",
      },
    );
  }

  @Get(":id/cargo/:cargoId/documents")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List documents uploaded for a cargo line" })
  listCargoDocuments(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("cargoId", ParseUUIDPipe) cargoId: string,
  ) {
    return this.service.listCargoDocuments(tenantId, id, cargoId);
  }

  @Patch(":id/cargo/:cargoId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update an FCL cargo line" })
  updateCargo(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("cargoId", ParseUUIDPipe) cargoId: string,
    @Body() dto: UpdateJobCargoDto,
  ) {
    return this.service.updateCargo(tenantId, id, cargoId, dto, actorId);
  }

  @Delete(":id/cargo/:cargoId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Remove an FCL cargo line" })
  async removeCargo(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("cargoId", ParseUUIDPipe) cargoId: string,
  ) {
    await this.service.removeCargo(tenantId, id, cargoId, actorId);
  }

  @Get(":id/air-waybills")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List AWB records on an air job" })
  listAirWaybills(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.airWaybills.list(tenantId, id);
  }

  @Post(":id/air-waybills")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Create an AWB (MAWB or HAWB) on an air job" })
  createAirWaybill(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpsertAirWaybillDto,
  ) {
    return this.airWaybills.create(tenantId, id, dto, actorId);
  }

  @Patch(":id/air-waybills/:awbId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update an AWB record" })
  updateAirWaybill(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("awbId", ParseUUIDPipe) awbId: string,
    @Body() dto: UpdateAirWaybillDto,
  ) {
    return this.airWaybills.update(tenantId, id, awbId, dto, actorId);
  }

  @Delete(":id/air-waybills/:awbId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Soft-delete an AWB record" })
  async removeAirWaybill(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("awbId", ParseUUIDPipe) awbId: string,
  ) {
    await this.airWaybills.remove(tenantId, id, awbId, actorId);
  }

  @Post(":id/bills-of-lading")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Create a bill of lading data record (PDF variants are Week 8)",
  })
  createBillOfLading(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateBillOfLadingDto,
  ) {
    return this.service.createBillOfLading(tenantId, id, dto, actorId);
  }

  @Patch(":id/bills-of-lading/:blId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Update a bill of lading (draft → original / surrendered flags)",
  })
  updateBillOfLading(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("blId", ParseUUIDPipe) blId: string,
    @Body() dto: UpdateBillOfLadingDto,
  ) {
    return this.service.updateBillOfLading(tenantId, id, blId, dto, actorId);
  }

  @Delete(":id/bills-of-lading/:blId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Soft-delete a bill of lading" })
  async removeBillOfLading(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("blId", ParseUUIDPipe) blId: string,
  ) {
    await this.service.removeBillOfLading(tenantId, id, blId, actorId);
  }

  @Post(":id/stuffing-records")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Create a stuffing record and mark STUFFING_COMPLETED",
  })
  createStuffingRecord(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateStuffingRecordDto,
  ) {
    return this.service.createStuffingRecord(tenantId, id, dto, actorId);
  }

  @Patch(":id/stuffing-records/:recordId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update a stuffing record" })
  updateStuffingRecord(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("recordId", ParseUUIDPipe) recordId: string,
    @Body() dto: UpdateStuffingRecordDto,
  ) {
    return this.service.updateStuffingRecord(
      tenantId,
      id,
      recordId,
      dto,
      actorId,
    );
  }

  @Delete(":id/stuffing-records/:recordId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Soft-delete a stuffing record" })
  async removeStuffingRecord(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("recordId", ParseUUIDPipe) recordId: string,
  ) {
    await this.service.removeStuffingRecord(tenantId, id, recordId, actorId);
  }

  // ── Week 9 — Sea FCL Import (Ch.11) ────────────────────────────────────────

  @Get(":id/free-days")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "List per-container free days + demurrage/detention accrual (traffic light)",
  })
  async listFreeDays(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    const rows = await this.seaFclImport.listFreeDays(tenantId, id);
    return this.sectionFiles.decorateList(
      tenantId,
      "JOB",
      id,
      "free_days",
      rows,
    );
  }

  @Post(":id/free-days")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Upsert free-days / demurrage rates for a container",
  })
  upsertFreeDays(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpsertContainerFreeDaysDto,
  ) {
    return this.seaFclImport.upsertFreeDays(tenantId, id, dto, actorId);
  }

  @Post(":id/free-days/recalculate")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Recalculate demurrage + detention accruals for all containers on the job",
  })
  recalculateDemurrage(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.seaFclImport.recalculateDemurrage(tenantId, id);
  }

  @Get(":id/deposits")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "List customs / port deposits with expiry alert bands",
  })
  async listDeposits(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    const rows = await this.seaFclImport.listDeposits(tenantId, id);
    return this.sectionFiles.decorateList(
      tenantId,
      "JOB",
      id,
      "deposits",
      rows,
    );
  }

  @Post(":id/deposits")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Create a customs or port deposit record" })
  createDeposit(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateJobDepositDto,
  ) {
    return this.seaFclImport.createDeposit(tenantId, id, dto, actorId);
  }

  @Patch(":id/deposits/:depositId")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Update a deposit" })
  updateDeposit(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("depositId", ParseUUIDPipe) depositId: string,
    @Body() dto: UpdateJobDepositDto,
  ) {
    return this.seaFclImport.updateDeposit(
      tenantId,
      id,
      depositId,
      dto,
      actorId,
    );
  }

  @Delete(":id/deposits/:depositId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Soft-delete a deposit" })
  async removeDeposit(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("depositId", ParseUUIDPipe) depositId: string,
  ) {
    await this.seaFclImport.removeDeposit(tenantId, id, depositId, actorId);
  }

  @Patch(":id/customs-status")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Update customs clearance workflow (PENDING→FILED→QUERY→CLEARED→RELEASED)",
  })
  updateCustomsStatus(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateCustomsStatusDto,
  ) {
    return this.seaFclImport.updateCustomsStatus(tenantId, id, dto, actorId);
  }

  @Post(":id/containers/:containerKey/return")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Record container return to shipping line (UUID or container_number)",
  })
  returnContainer(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("containerKey") containerKey: string,
    @Body() dto: ReturnContainerDto,
  ) {
    return this.seaFclImport.returnContainer(
      tenantId,
      id,
      decodeURIComponent(containerKey),
      dto,
      actorId,
    );
  }

  @Get(":id/part-deliveries")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List part deliveries" })
  async listPartDeliveries(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    const rows = await this.seaFclImport.listPartDeliveries(tenantId, id);
    return this.sectionFiles.decorateList(
      tenantId,
      "JOB",
      id,
      "part_deliveries",
      rows,
    );
  }

  @Post(":id/part-deliveries")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Record a part delivery (remaining balance auto-calculated from job pieces)",
  })
  createPartDelivery(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreatePartDeliveryDto,
  ) {
    return this.seaFclImport.createPartDelivery(tenantId, id, dto, actorId);
  }

  @Get(":id/acknowledgement")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "Get delivery acknowledgement (formal goods receipt) for a job",
  })
  getAcknowledgement(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.acknowledgement.getForJob(tenantId, id);
  }

  @Get(":id/acknowledgement/attachments")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary:
      "List delivery acknowledgement attachments (pass container_id when job has containers)",
  })
  @ApiQuery({ name: "container_id", required: false })
  listAcknowledgementAttachments(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("container_id") containerId?: string,
  ) {
    return this.acknowledgement.listAttachments(tenantId, id, containerId);
  }

  @Post(":id/acknowledgement/attachments")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      properties: {
        file: {
          type: "string",
          format: "binary",
          description: "Single file (backward compatible)",
        },
        files: {
          type: "array",
          items: { type: "string", format: "binary" },
          description: "Up to 10 files × 25MB each",
        },
      },
    },
  })
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: "file", maxCount: 1 },
        { name: "files", maxCount: 10 },
      ],
      { limits: { fileSize: 25 * 1024 * 1024 } },
    ),
  )
  @ApiOperation({
    summary:
      "Upload delivery acknowledgement attachment(s) — multipart `files` (multi) or `file` (single); pass container_id when job has containers",
  })
  @ApiQuery({ name: "container_id", required: false })
  async uploadAcknowledgementAttachment(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("container_id") containerId?: string,
    @UploadedFiles()
    uploaded?: {
      file?: Express.Multer.File[];
      files?: Express.Multer.File[];
    },
  ) {
    const single = uploaded?.file?.[0];
    const multi = uploaded?.files ?? [];
    const result = await this.acknowledgement.uploadAttachments(
      tenantId,
      id,
      [...(single ? [single] : []), ...multi],
      actorId,
      containerId,
    );
    return {
      success: true,
      data:
        result.attachments.length === 1
          ? result.attachments[0]
          : undefined,
      attachments: result.attachments,
    };
  }

  @Get(":id/acknowledgement/attachments/:attachmentId/download")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "Download a delivery acknowledgement attachment" })
  downloadAcknowledgementAttachment(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("attachmentId", ParseUUIDPipe) attachmentId: string,
    @Res() res: Response,
  ) {
    return this.acknowledgement.downloadAttachment(
      tenantId,
      id,
      attachmentId,
      res,
    );
  }

  @Post(":id/acknowledgement/send")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiConsumes("application/json", "multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      properties: {
        message: {
          type: "string",
          description: "Written acknowledgement message for the customer",
        },
        remarks: {
          type: "string",
          description: "Alias for message",
        },
        container_id: { type: "string", format: "uuid" },
        file: {
          type: "string",
          format: "binary",
          description:
            "Optional single proof on first send. Required (or files) to re-send after send.",
        },
        files: {
          type: "array",
          items: { type: "string", format: "binary" },
          description: "Optional multi proof files (up to 10 × 25MB)",
        },
      },
    },
  })
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: "file", maxCount: 1 },
        { name: "files", maxCount: 10 },
      ],
      { limits: { fileSize: 25 * 1024 * 1024 } },
    ),
  )
  @ApiOperation({
    summary:
      "Admin sends delivery acknowledgement per container (optional file/files). container_id required when job has multiple containers. After send for that container, only proof attach/resend is allowed on that row.",
  })
  sendAcknowledgement(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SendDeliveryAcknowledgementDto,
    @UploadedFiles()
    uploaded?: {
      file?: Express.Multer.File[];
      files?: Express.Multer.File[];
    },
  ) {
    return this.acknowledgement.send(
      tenantId,
      id,
      dto,
      actorId,
      uploaded?.file?.[0],
      uploaded?.files,
    );
  }

  @Post(":id/acknowledgement/receive")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Mark customer delivery acknowledgement as received by admin",
  })
  receiveAcknowledgement(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ReceiveDeliveryAcknowledgementDto,
  ) {
    return this.acknowledgement.receive(tenantId, id, dto, actorId);
  }

  @Post(":id/acknowledgement/generate-pdf")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Generate formal acknowledgement PDF as JobDocument PROOF_OF_DELIVERY (visible to customer)",
  })
  @ApiQuery({ name: "container_id", required: false })
  generateAcknowledgementPdf(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("container_id") containerId?: string,
  ) {
    return this.acknowledgement.generateFormalPdf(
      tenantId,
      id,
      actorId,
      containerId,
    );
  }

  @Get(":id/pods")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List proofs of delivery" })
  async listPods(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    const rows = await this.seaFclImport.listPods(tenantId, id);
    return this.sectionFiles.decorateList(
      tenantId,
      "JOB",
      id,
      "pods",
      rows,
    );
  }

  @Post(":id/pods")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Record proof of delivery" })
  createPod(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateProofOfDeliveryDto,
  ) {
    return this.seaFclImport.createPod(tenantId, id, dto, actorId);
  }

  @Get(":id/damage-reports")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({ summary: "List damage reports" })
  async listDamageReports(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    const rows = await this.seaFclImport.listDamageReports(tenantId, id);
    return this.sectionFiles.decorateList(
      tenantId,
      "JOB",
      id,
      "damage_reports",
      rows,
    );
  }

  @Post(":id/damage-reports")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Create a damage report (description + photo URLs + survey #)",
  })
  createDamageReport(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateDamageReportDto,
  ) {
    return this.seaFclImport.createDamageReport(tenantId, id, dto, actorId);
  }

  @Post(":id/transhipment-link")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Link this FCL Import job to an outbound SEA_FCL_EXPORT job",
  })
  linkTranshipment(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: LinkTranshipmentDto,
  ) {
    return this.seaFclImport.linkTranshipment(tenantId, id, dto, actorId);
  }

  @Post(":id/cfs-storage/calculate")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "Calculate CFS storage: days × rate_per_day from sea-fcl-details",
  })
  calculateCfsStorage(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CalculateCfsStorageDto,
  ) {
    return this.seaFclImport.calculateCfsStorage(tenantId, id, dto);
  }

  @Post(":id/documents/pre-can")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Pre-CAN (pre-arrival notice) PDF" })
  generatePreCan(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(tenantId, id, "PRE_CAN", dto, actorId);
  }

  @Post(":id/documents/can")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Queue Cargo Arrival Notice (CAN) PDF and mark CAN_SENT",
  })
  generateCan(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateImportDocument(
      tenantId,
      id,
      "CAN",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/exchange-letter")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Exchange Letter PDF" })
  generateExchangeLetter(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "EXCHANGE_LETTER",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/undertake-letter")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Undertake Letter PDF" })
  generateUndertakeLetter(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "UNDERTAKE_LETTER",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/delivery-order")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Delivery Order PDF and mark DO_ISSUED" })
  generateDeliveryOrder(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateImportDocument(
      tenantId,
      id,
      "DELIVERY_ORDER",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/transport-request")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Transport Request PDF" })
  generateTransportRequest(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "TRANSPORT_REQUEST",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/shipping-advice")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Shipping Advice PDF" })
  generateShippingAdvice(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "SHIPPING_ADVICE",
      dto,
      actorId,
    );
  }

  @Post(":id/documents/proof-of-delivery")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Queue Proof of Delivery PDF" })
  generatePodDocument(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: GenerateJobDocumentDto,
  ) {
    return this.service.generateDocument(
      tenantId,
      id,
      "PROOF_OF_DELIVERY",
      dto,
      actorId,
    );
  }

  // ── Week 15 — Air Import (Ch.9) ───────────────────────────────────────────

  @Get(":id/customs-examinations")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "List customs examination records (AIR_IMPORT or CUSTOMS_CLEARANCE)",
  })
  listCustomsExaminations(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.airImport.listCustomsExaminations(tenantId, id);
  }

  @Post(":id/customs-examinations")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Record a customs examination (AIR_IMPORT or CUSTOMS_CLEARANCE)",
  })
  createCustomsExamination(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateCustomsExaminationDto,
  ) {
    return this.airImport.createCustomsExamination(tenantId, id, dto, actorId);
  }

  @Get(":id/storage-calculation")
  @RequirePermissions(JOBS_PERMISSIONS.VIEW)
  @ApiOperation({
    summary: "Calculate air import storage charges (AIR_IMPORT)",
  })
  calculateAirStorage(
    @CurrentUser("tenantId") tenantId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: AirStorageCalculationQueryDto,
  ) {
    return this.airImport.calculateStorage(tenantId, id, query);
  }

  @Post(":id/storage-invoice")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary:
      "Create DRAFT storage invoice from air import calculator (AIR_IMPORT)",
  })
  createAirStorageInvoice(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.airImport.createStorageInvoice(tenantId, id, actorId);
  }

  @Post(":id/air-transhipment-link")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Link AIR_IMPORT job to outbound AIR_EXPORT or SEA_FCL_EXPORT job",
  })
  linkAirTranshipment(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: LinkAirTranshipmentDto,
  ) {
    return this.airImport.linkTranshipment(tenantId, id, dto, actorId);
  }

  @Post(":id/import-notices/can/send")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({ summary: "Email CAN PDF to consignee (AIR_IMPORT)" })
  sendCanNotice(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SendImportNoticeDto,
  ) {
    return this.airImport.sendImportNotice(tenantId, id, "CAN", dto, actorId);
  }

  @Post(":id/import-notices/do/send")
  @RequirePermissions(JOBS_PERMISSIONS.UPDATE)
  @ApiOperation({
    summary: "Email Delivery Order PDF to consignee (AIR_IMPORT)",
  })
  sendDoNotice(
    @CurrentUser("tenantId") tenantId: string,
    @CurrentUser("id") actorId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SendImportNoticeDto,
  ) {
    return this.airImport.sendImportNotice(
      tenantId,
      id,
      "DELIVERY_ORDER",
      dto,
      actorId,
    );
  }
}

function multipartOptionalBool(
  v: string | boolean | undefined,
): boolean | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v === "boolean") return v;
  return v === "true" || v === "1";
}
