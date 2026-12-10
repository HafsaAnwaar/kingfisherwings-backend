import { DocumentType, JobType } from "@prisma/client";
import { BadRequestException } from "@nestjs/common";

const AIR_EXPORT_DOCUMENTS: DocumentType[] = [
  "HAWB",
  "MAWB",
  "E_AWB",
  "PRE_ALERT",
  "CARGO_MANIFEST",
  "FREIGHT_MANIFEST",
  "BARCODE_LABEL",
  "CONSIGNEE_LABEL",
  "JOB_CARD",
  "JOB_PNL",
  "JOB_PNL_CUSTOM_DUTY",
  "JOB_COSTING",
  "PROFORMA_INVOICE",
  "FREIGHT_CERTIFICATE",
  "BOOKING_CONFIRMATION",
  "PACKING_LIST",
  "COMMERCIAL_INVOICE",
  "ULD_REQUEST",
];

const AIR_IMPORT_DOCUMENTS: DocumentType[] = [
  "PRE_CAN",
  "CAN",
  "DELIVERY_ORDER",
  "PROOF_OF_DELIVERY",
  "FREIGHT_MANIFEST",
  "FREIGHT_CERTIFICATE",
  "PROFORMA_INVOICE",
  "JOB_CARD",
  "JOB_PNL",
  "JOB_PNL_CUSTOM_DUTY",
  "JOB_COSTING",
  "SHIPPING_ADVICE",
  "TRANSPORT_REQUEST",
  "BARCODE_LABEL",
];

const SEA_FCL_EXPORT_DOCUMENTS: DocumentType[] = [
  "HBL",
  "HBL_EXPRESS_RELEASE",
  "MBL",
  "FIATA_BL",
  "RIDER_BL",
  "SWITCH_BL",
  "PROXY_BL",
  "BACK_TO_BACK_BL",
  "SURRENDER_NOTICE",
  "SHIPPING_INSTRUCTION",
  "STUFFING_REPORT",
  "SAILING_CONFIRMATION",
  "TRANSHIPMENT_CONFIRMATION",
  "CARGO_MANIFEST",
  "FREIGHT_MANIFEST",
  "JOB_CARD",
  "JOB_PNL",
  "JOB_PNL_CUSTOM_DUTY",
  "JOB_COSTING",
  "PROFORMA_INVOICE",
  "PRE_ALERT",
  "BOOKING_CONFIRMATION",
  "BARCODE_LABEL",
];

const SEA_FCL_IMPORT_DOCUMENTS: DocumentType[] = [
  "PRE_CAN",
  "CAN",
  "EXCHANGE_LETTER",
  "UNDERTAKE_LETTER",
  "DELIVERY_ORDER",
  "TRANSPORT_REQUEST",
  "PROOF_OF_DELIVERY",
  "SHIPPING_ADVICE",
  "CARGO_MANIFEST",
  "FREIGHT_MANIFEST",
  "PROFORMA_INVOICE",
  "JOB_CARD",
  "JOB_PNL",
  "JOB_PNL_CUSTOM_DUTY",
  "JOB_COSTING",
  "ARRIVAL_NOTICE",
  "BARCODE_LABEL",
];

const SEA_LCL_EXPORT_DOCUMENTS: DocumentType[] = [
  "HBL",
  "MBL",
  "SHIPPING_INSTRUCTION",
  "STUFFING_REPORT",
  "CARGO_MANIFEST",
  "FREIGHT_MANIFEST",
  "PACKING_LIST",
  "PRE_ALERT",
  "BOOKING_CONFIRMATION",
  "JOB_CARD",
  "JOB_PNL",
  "JOB_PNL_CUSTOM_DUTY",
  "JOB_COSTING",
  "PROFORMA_INVOICE",
  "FREIGHT_CERTIFICATE",
  "SAILING_CONFIRMATION",
  "BARCODE_LABEL",
];

const SEA_LCL_IMPORT_DOCUMENTS: DocumentType[] = [
  "PRE_CAN",
  "CAN",
  "EXCHANGE_LETTER",
  "UNDERTAKE_LETTER",
  "DELIVERY_ORDER",
  "TRANSPORT_REQUEST",
  "PROOF_OF_DELIVERY",
  "SHIPPING_ADVICE",
  "CARGO_MANIFEST",
  "ARRIVAL_NOTICE",
  "JOB_CARD",
  "JOB_PNL",
  "JOB_PNL_CUSTOM_DUTY",
  "JOB_COSTING",
  "BARCODE_LABEL",
];

const LAND_DOCUMENTS: DocumentType[] = [
  "JOB_CARD",
  "JOB_PNL",
  "JOB_PNL_CUSTOM_DUTY",
  "JOB_COSTING",
  "TRANSPORT_REQUEST",
  "DELIVERY_ORDER",
  "PROOF_OF_DELIVERY",
  "CARGO_MANIFEST",
  "PROFORMA_INVOICE",
  "CUSTOMS_TRANSIT",
  "CROSS_BORDER_DECLARATION",
  "BARCODE_LABEL",
];

const ROAD_FREIGHT_DOCUMENTS: DocumentType[] = [
  ...LAND_DOCUMENTS,
  "BOOKING_CONFIRMATION",
];

const COURIER_DOCUMENTS: DocumentType[] = [
  "JOB_CARD",
  "JOB_COSTING",
  "BOOKING_CONFIRMATION",
  "BARCODE_LABEL",
  "DELIVERY_NOTE",
  "PROFORMA_INVOICE",
  "PROOF_OF_DELIVERY",
  "CUSTOMS_ENTRY",
  "COURIER_REPORT",
];

const NVOCC_DOCUMENTS: DocumentType[] = [
  "HBL",
  "HBL_EXPRESS_RELEASE",
  "MBL",
  "SURRENDER_NOTICE",
  "PRE_CAN",
  "CAN",
  "DELIVERY_ORDER",
  "PRE_ALERT",
  "BOOKING_CONFIRMATION",
  "NVOCC_LOAD_LIST",
  "CRO",
  "CONTAINER_REQUEST",
  "STUFFING_REPORT",
  "CARGO_MANIFEST",
  "JOB_CARD",
  "JOB_PNL",
  "JOB_PNL_CUSTOM_DUTY",
  "JOB_COSTING",
  "PROFORMA_INVOICE",
  "BARCODE_LABEL",
];

const CC_DOCUMENTS: DocumentType[] = [
  "COMMERCIAL_INVOICE",
  "PACKING_LIST",
  "CUSTOMS_ENTRY",
  "CUSTOMS_TRANSIT",
  "CROSS_BORDER_DECLARATION",
  "PROFORMA_INVOICE",
  "JOB_CARD",
  "JOB_PNL",
  "JOB_PNL_CUSTOM_DUTY",
  "JOB_COSTING",
  "BOOKING_CONFIRMATION",
  "BARCODE_LABEL",
];

const WAREHOUSE_DOCUMENTS: DocumentType[] = [
  "JOB_CARD",
  "JOB_COSTING",
  "PROFORMA_INVOICE",
  "BARCODE_LABEL",
  "PACKING_LIST",
  "COMMERCIAL_INVOICE",
  "GRN",
  "GDN",
];

const SERVICE_JOB_DOCUMENTS: DocumentType[] = [
  "JOB_CARD",
  "JOB_COSTING",
  "PROFORMA_INVOICE",
  "BARCODE_LABEL",
];

const ALLOWLIST: Partial<Record<JobType, DocumentType[]>> = {
  AIR_EXPORT: AIR_EXPORT_DOCUMENTS,
  AIR_IMPORT: AIR_IMPORT_DOCUMENTS,
  SEA_FCL_EXPORT: SEA_FCL_EXPORT_DOCUMENTS,
  SEA_FCL_IMPORT: SEA_FCL_IMPORT_DOCUMENTS,
  SEA_LCL_EXPORT: SEA_LCL_EXPORT_DOCUMENTS,
  SEA_LCL_IMPORT: SEA_LCL_IMPORT_DOCUMENTS,
  LAND: LAND_DOCUMENTS,
  ROAD_FREIGHT: ROAD_FREIGHT_DOCUMENTS,
  COURIER: COURIER_DOCUMENTS,
  NVOCC_EXPORT: NVOCC_DOCUMENTS,
  NVOCC_IMPORT: NVOCC_DOCUMENTS,
  CUSTOMS_CLEARANCE: CC_DOCUMENTS,
  WAREHOUSE: WAREHOUSE_DOCUMENTS,
  SERVICE_JOB: SERVICE_JOB_DOCUMENTS,
};

export function isNvoccDocumentType(documentType: DocumentType): boolean {
  return NVOCC_DOCUMENTS.includes(documentType);
}

/** Extra typed docs for door_to_door jobs. MSDS → upload as OTHER until enum exists. */
const D2D_EXTRA_DOCUMENTS: DocumentType[] = [
  "COMMERCIAL_INVOICE",
  "PACKING_LIST",
  "VGM",
  "CERTIFICATE_OF_ORIGIN",
  "HAWB",
  "HBL",
  "MBL",
  "OTHER",
];

export function assertDocumentAllowedForJobType(
  jobType: JobType,
  documentType: DocumentType,
  tags?: string[] | null,
): void {
  if (documentType === "GRN" || documentType === "GDN") {
    return;
  }
  const allowed = [...(ALLOWLIST[jobType] ?? [])];
  if (tags?.includes("door_to_door")) {
    for (const t of D2D_EXTRA_DOCUMENTS) {
      if (!allowed.includes(t)) allowed.push(t);
    }
  }
  if (!allowed.length) {
    throw new BadRequestException(
      `Document generation is not configured for job type ${jobType}.`,
    );
  }
  if (!allowed.includes(documentType)) {
    throw new BadRequestException(
      `Document type ${documentType} is not allowed for ${jobType} jobs.`,
    );
  }
}

export function isSeaLclDocumentType(documentType: DocumentType): boolean {
  return [
    "HBL",
    "MBL",
    "SHIPPING_INSTRUCTION",
    "STUFFING_REPORT",
    "CARGO_MANIFEST",
    "FREIGHT_MANIFEST",
    "PACKING_LIST",
    "PRE_ALERT",
    "BOOKING_CONFIRMATION",
    "SAILING_CONFIRMATION",
    "PRE_CAN",
    "CAN",
    "EXCHANGE_LETTER",
    "UNDERTAKE_LETTER",
    "DELIVERY_ORDER",
    "TRANSPORT_REQUEST",
    "PROOF_OF_DELIVERY",
    "SHIPPING_ADVICE",
    "ARRIVAL_NOTICE",
  ].includes(documentType);
}

export function isSeaFclDocumentType(documentType: DocumentType): boolean {
  return [
    "HBL",
    "HBL_EXPRESS_RELEASE",
    "MBL",
    "FIATA_BL",
    "RIDER_BL",
    "SWITCH_BL",
    "PROXY_BL",
    "BACK_TO_BACK_BL",
    "SURRENDER_NOTICE",
    "SHIPPING_INSTRUCTION",
    "STUFFING_REPORT",
    "SAILING_CONFIRMATION",
    "TRANSHIPMENT_CONFIRMATION",
    "PRE_CAN",
    "CAN",
    "EXCHANGE_LETTER",
    "UNDERTAKE_LETTER",
    "DELIVERY_ORDER",
    "TRANSPORT_REQUEST",
    "PROOF_OF_DELIVERY",
    "SHIPPING_ADVICE",
    "ARRIVAL_NOTICE",
  ].includes(documentType);
}
