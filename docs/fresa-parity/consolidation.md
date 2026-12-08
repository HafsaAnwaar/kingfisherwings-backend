# Consolidation (Sea LCL) — P0 + P1 backend

Master → house jobs under one shared transport unit. **Children = house jobs only** (`parent_job_id`). Logistics `is_sub_job` rows stay separate.

## Rules

| Rule | Behavior |
|------|----------|
| Master flag | `Job.is_consolidation = true` (backfilled for existing house parents / LCL with `consolidation_number`) |
| Hierarchy | Depth 1 only; house cannot parent another house |
| Shared fields | POL/POD, carrier/line, vessel/voyage, MBL owned by master — house PATCH returns 400 |
| CBM capacity | Soft `warnings[]` on attach / create-house / consol GET — never hard 400 |
| Close master | Blocked while any house is not COMPLETED / CANCELLED / CLOSED |
| Sub-jobs | `POST …/routing-legs/push-to-subjobs` and container push remain continuum tools; consol uses `…/lcl/propagate-shared` for houses |

## Endpoints shipped

| Capability | Method | Path |
|---|---|---|
| List masters | GET | `/jobs?masters_only=true&is_consolidation=true` |
| List houses (enriched) | GET | `/jobs/:id/house-jobs` |
| Create house (inherit) | POST | `/jobs/:id/house-jobs` |
| Create via parent | POST | `/jobs` with `parent_job_id` (inherits shared fields; marks master consol) |
| Consol summary | GET | `/jobs/:id/lcl-consolidation` |
| Attach house | POST | `/jobs/:id/lcl/attach-house` |
| Detach house | POST | `/jobs/:id/lcl/detach-house/:houseJobId` |
| Propagate shared | POST | `/jobs/:id/lcl/propagate-shared` |
| Party copy | POST | `/jobs/:childId/organizations/copy-from` (existing; defaults to parent) |
| Create master | POST | `/jobs` with `is_consolidation: true` (no `parent_job_id`) |

## Deferred

- Air consol attach/detach + MAWB/HAWB board APIs (P4)
- House-prorate cancel integrity / new charge link column (P2) — house prorate still writes description only
- FCL multi-house / NVOCC groupage
- Hard CBM capacity reject
- FE consolidation panel / wizards

## Migration

`prisma/migrations/20261208120000_job_is_consolidation`
