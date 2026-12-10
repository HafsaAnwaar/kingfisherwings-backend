# Door-to-Door (D2D) — backend

Door-to-Door creates **core** `AIR_EXPORT` / `SEA_FCL_EXPORT` / `SEA_LCL_EXPORT` jobs with `service_scope: DOOR_TO_DOOR` and tags `door_to_door` (+ `d2d_fcl` / `d2d_lcl`). No separate `JobType` enum this pass.

## Mapping

| FE input | Stored `job_type` | Mid-code |
|---|---|---|
| `DOOR_TO_DOOR_AIR` or nested `d2d_air_details` | `AIR_EXPORT` | `DDA` |
| `DOOR_TO_DOOR_SEA` + `load_type` FCL (default) | `SEA_FCL_EXPORT` | `DDS` |
| `DOOR_TO_DOOR_SEA` + `load_type` LCL | `SEA_LCL_EXPORT` | `DDS` |

## Endpoints

| Capability | Method | Path |
|---|---|---|
| Nested create | POST | `/jobs` (`d2d_air_details` / `d2d_sea_details`) |
| Air details | GET/PUT | `/jobs/:id/d2d-air-details` |
| Sea details | GET/PUT | `/jobs/:id/d2d-sea-details` |
| D2D list | GET | `/jobs?door_to_door=true` |
| Classic lists | GET | `/jobs` — **excludes** `door_to_door` tagged rows unless `include_door_to_door=true` |

## ACL

- Matrix submodule: `operations.door_to_door` → codes `operations_door_to_door.see|read|write`
- Users with D2D see get underlying AIR/SEA export types in visibility, but untagged classic lists still hide D2D rows
- Create/update of D2D jobs allowed with `operations_door_to_door.write` **or** underlying mode write

## Schema

`d2d_bookings` (1:1 job) + `d2d_air_details` / `d2d_air_packages` + `d2d_sea_details` / `d2d_sea_containers` / `d2d_sea_packages`.

Migration: `20261210100000_d2d_bookings_and_close_reason`.

## Close / cancel reason

| Endpoint | Body | Persisted |
|---|---|---|
| `POST /jobs/:id/close` | `{ reason, force? }` — reason required unless force | `close_reason`, `closed_at` |
| `POST /jobs/:id/cancel` | `{ reason }` required | `cancel_reason`, `cancelled_at`, `status_code=CANCELLED` |

Staff locks: CLOSED/CANCELLED → `can_edit` / `can_change_status` / `can_cancel` false; reopen via existing reopen-request / Tenant Admin reopen. Mutations from CANCELLED/CLOSED blocked except reopen / closed-delivery overrides (CLOSED only).

## Documents

D2D-tagged jobs allowlist unions mode docs with Commercial Invoice, Packing List, VGM, Certificate of Origin, HAWB/HBL/MBL, OTHER (MSDS until enum exists).

## Deferred

- Dedicated `JobType` DOOR_TO_DOOR_*
- MSDS as first-class `DocumentType`
- Import-direction D2D variants
