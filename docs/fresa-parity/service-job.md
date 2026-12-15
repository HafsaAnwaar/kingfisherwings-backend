# Service Job (`job_type = SERVICE_JOB`) — backend

Standalone local-service jobs (customs, haulage, warehouse VAS, documentation / fumigation) on the shared jobs / costing / invoice spine.

## Numbering

`JOB_NUMBER` type segment **`SRV`** → `{prefix}/SRV/{yy}/{seq}` (jobs, quotations, shipments mint sites).

## Schema

| Piece | Notes |
|---|---|
| `jobs.client_reference_no` / `client_reference_type` | Customer PO / booking ref |
| `jobs.billed_at` | Set when a sale invoice (`CUSTOMER_INVOICE` / `DEBIT_NOTE`) is posted |
| `job_service_details` | 1:1 details: `service_category`, `job_date`, `linked_freight_job_id`, `package_type`, `payload` JSON |
| `job_charges.is_reimbursable` | Pass-through vs service-fee; P&L exposes split totals |

Migration: `20261215120000_service_job_module`.

## Endpoints

| Capability | Method | Path |
|---|---|---|
| Create | `POST` | `/jobs` with `job_type=SERVICE_JOB` + optional `service_job_details` (ports/ETD not required) |
| List | `GET` | `/jobs?job_type=SERVICE_JOB` (+ optional `service_category`) |
| Update / detail | `PATCH` / `GET` | `/jobs/:id` — round-trips `service_job_details`, client refs, `billed_at` |
| Costing | existing | Composite / charge CRUD with `is_reimbursable`; P&L: `reimbursable_*` + `service_fee_*` |
| Status | existing | `OPEN` → `IN_PROGRESS` → `COMPLETED` → `CLOSED` |
| Quote → job | existing convert | Seeds `JobServiceDetail`; booking form gate treats kind=`none` as complete |

## Workflow

| Stage | Behavior |
|---|---|
| Create / quote convert | Status `OPEN` |
| Vendor on details (or cost party) | Idempotent auto `IN_PROGRESS` while still `OPEN` |
| `COMPLETED` | Ops locked (`actions.can_edit=false`); finance notified “ready to invoice” |
| Sale invoice posted | Sets `billed_at` |
| `CLOSED` | Blocked while open AR (`balance_due > 0`) unless **Tenant Admin** `force` + reason |

Freight Air/Sea/D2D `COMPLETED` stays editable — lock is SERVICE_JOB-only.

## ACL

Matrix submodule: `operations.service_job` → `operations_service_job.see|read|write`.

Operations Manager / Executive presets include `operations.*` write plus explicit `operations.service_job` write. Tenant Admin sees all.

## Out of scope (v1)

Volumetric warehouse billing, WeBOC, mobile app, dedicated `DocumentNumberType`, `InvoiceLine.reimbursable` column.
