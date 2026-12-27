# Data model

## Target model

The approved target is 21 business tables in the exposed `academy_v2` schema. `auth.users` remains owned by
Supabase and is not counted. Reports, work queues, notifications, preferences,
and attention are queries over source records, not stored copies.

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : has
  PROFILES ||--o{ CUSTOMERS : owns
  CATEGORIES ||--o{ CATEGORIES : contains
  CATEGORIES ||--o{ COURSES : groups
  COURSES ||--o{ COURSE_PRICES : priced_as
  TRAINERS ||--o{ TRAINER_COURSES : qualified
  COURSES ||--o{ TRAINER_COURSES : competency
  COURSES ||--o{ SESSIONS : scheduled
  TRAINERS o|--o{ SESSIONS : teaches
  VENUES o|--o{ SESSIONS : hosts
  VENUES ||--o{ VENUE_ROOMS : contains
  TRAINERS ||--o{ TRAINER_UNAVAILABILITY : blocks
  SESSIONS ||--o| SESSION_PNL : closes_with
  SESSIONS ||--|{ SESSION_SCHEDULE_BLOCKS : schedules
  VENUE_ROOMS o|--o{ SESSION_SCHEDULE_BLOCKS : reserves
  CUSTOMERS ||--o{ CONTACTS : has
  CUSTOMERS ||--o{ INQUIRIES : raises
  INQUIRIES o|--o{ QUOTATIONS : becomes
  QUOTATIONS ||--o{ QUOTATION_LINES : contains
  CUSTOMERS ||--o{ ORDERS : places
  QUOTATIONS o|--o| ORDERS : converts
  ORDERS ||--o{ ORDER_LINES : contains
  ORDER_LINES ||--o{ SESSION_RESERVATIONS : purchases
  SESSIONS ||--o{ SESSION_RESERVATIONS : holds
  SESSIONS o|--o{ ORDER_LINES : selected_or_fulfils
  SESSIONS ||--o{ PARTICIPANTS : enrolls
  ORDER_LINES o|--o{ PARTICIPANTS : sponsors
  PROFILES ||--o{ AUDIT_EVENTS : acts
```

## Tables

| Table | Purpose and owner | Lifecycle/status | Key constraints and RLS |
|---|---|---|---|
| `profiles` | Identity, role, active state, optional team scope; Administrator-owned | Active/inactive | PK/FK Auth user; protected role; self safe-read, Admin manage |
| `audit_events` | Immutable material action trail; system-owned | Append-only | actor/action/entity/time/reason; Admin/Auditor read; no direct writes |
| `categories` | Two-level catalogue grouping; Operations | Active/inactive | unique sibling name; no cycles/depth > 2; authenticated read, Ops/Admin write |
| `courses` | Stable training definition; Operations | Active/inactive | unique uppercase code; positive duration/capacity; authenticated read, Ops/Admin write |
| `course_prices` | Current/historical standard fee by modality/currency; Operations | Active/inactive | nonnegative amount; one active key; authenticated read, Ops/Admin write |
| `trainers` | Scheduling resource; Operations | Active/inactive | stable record; safe read, Ops/Admin write |
| `trainer_courses` | Trainer competency; Operations | Active/inactive | unique trainer/course; qualification expiry optional |
| `venues` | Physical/virtual location; Operations | Active/inactive | physical capacity positive; safe read, Ops/Admin write |
| `venue_rooms` | Bookable room within physical venue; Operations | Active/inactive | venue/name unique; positive capacity; forced RLS |
| `trainer_unavailability` | Trainer blackout exception; Operations | Active/inactive | valid interval/reason; scheduling transaction checks overlap |
| `sessions` | Public/private/internal delivery aggregate; Operations | Scheduled/Open/In progress/Completed/Cancelled plus publication and Go state | minimum ≤ capacity; scoped read; RPC-only lifecycle writes |
| `session_schedule_blocks` | Dated trainer/venue/room reservations | Active while parent session is active | ordered blocks; qualification/blackout/resource conflict validation |
| `session_reservations` | Commercial seats held by an order line | Confirmed/Partial/Waitlisted/Released | confirmed + waitlisted = requested unless released; one line/session |
| `participants` | Roster, waitlist, transfer, attendance, assessment, certificate evidence; Operations | Registered/Waitlisted/Confirmed/Transferred/Cancelled/Completed/No show | unique session identity; atomic capacity promotion; masked oversight reads; RPC-only writes |
| `session_pnl` | Session revenue, four cost groups, and sign-off | Draft/Pending approval/Returned/Signed | one row per session; both teams confirm before sign-off; versioned; RPC-only writes; hidden from sales reps |
| `bid_requests` | Customer RFQ/RFP, priced response, approval, and outcome | Received/Drafting/Pending approval/Approved/Submitted/Won/Lost/No bid | one per inquiry; owner and customer come from the inquiry; versioned; RPC-only writes |
| `session_evaluations` | Survey link and Operations evaluation | Survey Open/Closed; completed when evaluated | one per session; RPC-only writes |
| `survey_responses` | Anonymous participant answers | — | no participant, no link, only a date; readable after the survey closes with at least 3 answers |
| `survey_invitations` | One single-use link per eligible participant | Unused, used | stores a hash of the link; no role reads the table; never holds an answer |
| `course_webshop` | Manual PIMCore product record | Live/Not live | one per course; RPC-only writes |
| `session_webshop` | Manual Docebo listing record | Live/Not live | one per session; keeps the listed start time to detect reschedules |
| `marketing_requests` | Sales and Operations requests to Marketing | New/In progress/Done/Declined/Cancelled | versioned; RPC-only writes |
| `customers` | Authoritative company record; Sales | Active/Archived/Merged | normalized identity search; unique SAP customer number, required before handoff; own/team write; fulfilment-safe read |
| `contacts` | Customer people; Sales | Active/inactive | belongs to one customer; contact method required when used |
| `inquiries` | Training opportunity; Sales | New/Qualified/Quoted/Won/Lost | customer required; channel recorded; owner required after New, assigned by `assign_inquiry`; loss reason for Lost; own/team write |
| `quotations` | Commercial offer header; Sales | Draft/Sent/Accepted/Declined/Expired | customer/owner/number; cannot send empty; terminal facts retained |
| `quotation_lines` | Course/quantity/price snapshot; Sales | Inherits quote | positive seats, nonnegative price; immutable outside Draft |
| `orders` | Commitment, owner, lifecycle, handoff facts; Sales then Operations | Draft/Ready for Handoff/With Operations/Fulfilment/Completed/Cancelled | unique number; atomic handoff facts; field-specific authority |
| `order_lines` | Purchased course/session/price snapshot | Active/Cancelled | positive seats/price; course matches session; capacity enforced |

Every mutable table uses UUID primary keys, `created_at timestamptz`, and
`updated_at timestamptz`. Money uses `numeric(14,2)` with ISO currency. Foreign
keys are indexed. Lifecycle values use concise check constraints. Deactivation,
archive, cancellation, soft removal, and audit replace destructive deletion.

## Relationships and invariants

1. Customer → inquiry → quote → order lineage is retained without requiring every step.
2. Quote/order lines retain course, description, modality, seats, currency, and price snapshots.
3. An order can contain multiple course lines; a line can reserve a public session or be fulfilled by a controlled private session.
4. Responsibility is derived from handoff facts, not duplicated across assignments, tasks, and notifications.
5. Attention reasons derive from dates, missing data, conflicts, capacity, and responsibility.
6. Ordinary edits use `updated_at` for optimistic concurrency; handoff, conflict, capacity, and completion transactions lock/recheck.
7. No sensitive cost/rate fields are added until an approved workflow and column-level exposure design exist.

## Privileged function budget

| Function | Justification |
|---|---|
| `create_order(...)` | Atomically create header and validated lines, optionally from a quote |
| `send_order_to_operations(order_id)` | Lock, validate completeness/scope, stamp, audit |
| `accept_order(order_id)` | Lock and transfer responsibility atomically |
| `return_order(order_id, reason)` | Controlled regression with mandatory reason and audit |
| `create_session(...)` / `reschedule_session(...)` | Recheck order lineage, qualification, modality, capacity, and conflicts atomically |
| `create_catalogue_session(...)` / schedule-block commands | Create public/internal delivery and enforce per-block resource rules |
| reservation allocation/rebalance helpers | Serialize commercial capacity, waitlist, transfer and release |
| `publish_session(...)` / `decide_session_go_no_go(...)` | Centralize public inventory and minimum-pax decisions |
| `transition_session(...)` | Enforce lifecycle and complete the order when all lines are delivered |
| `register/transition/transfer_participant(...)` | Keep capacity, waitlist promotion, and transfer history transactional |
| `record_participant_outcome(...)` | Update attendance, assessment, completion, and certificate eligibility together |
| `issue/revoke_certificate(...)` | Enforce eligibility/completion and preserve auditable certificate state |

Conflict lookup and completeness preview are ordinary RLS-safe queries. Trigger
functions that enforce timestamps/audit/category depth are database internals,
not application RPC endpoints.

## Existing entity decisions

This inventory covers major tables found in the base schema and later migrations.

| Existing entity | Decision | New destination/reason |
|---|---|---|
| `profiles` | Recreate | Smaller five-role identity and scope |
| `audit_log` | Recreate | `audit_events`, narrow immutable material changes |
| `approval` | Eliminate | Focused entity transactions, no approval engine |
| `assignment_log` | Merge | `audit_events` |
| `attribution` | Eliminate | No approved v1 workflow |
| `calendar_year` | Eliminate | Date filters, no rollover state |
| `client` | Recreate | `customers` |
| `organization` | Merge | `customers`, one company record |
| `contact` | Recreate | `contacts` nested in customer |
| `client_interaction` | Defer | Add only if next-action/notes prove insufficient |
| `conversion_rate` | Eliminate | No multi-currency reporting engine in v1 |
| `course` | Recreate | `courses` |
| `course_fee` | Recreate | `course_prices`, one standard-price model |
| `category` + `subcategory` | Merge | Self-referencing `categories` |
| `discount_rule` | Eliminate | No pricing rules engine |
| `duplicate_candidate` | Eliminate | Create-time normalized search; Admin repair |
| `normalization_lookup` | Eliminate | Explicit normalization functions/constraints |
| `import_exception` | Eliminate | Separate migration ETL rejects |
| `inquiry` | Recreate | `inquiries` |
| `quote` | Recreate | `quotations` |
| `quote_line` | Recreate | `quotation_lines` |
| `orders` | Recreate | `orders`, smaller lifecycle/handoff facts |
| `order_line` | Recreate | `order_lines` |
| `order_assignment` | Merge | `orders.sales_owner_id` + audit |
| `order_disposition` | Merge | Order lifecycle/cancellation facts |
| `order_handoff` | Merge | Endorse/accept/return facts on order + audit |
| `order_note` | Defer | One order notes field initially; table only if collaboration proves it |
| `participant` | Recreate | `participants` with soft removal/attendance |
| `salesperson` | Merge | `profiles` plus optional team scope |
| `schedule` | Recreate | `sessions` + `session_schedule_blocks` |
| `session_note` | Eliminate | Focused delivery notes on session |
| `trainer` | Recreate | `trainers` |
| `trainer_course` | Recreate | `trainer_courses` |
| `trainer_availability` | Recreate | `trainer_unavailability`, explicit blackout exceptions |
| `session_trainer` | Merge | One trainer on `sessions`; co-trainer deferred |
| `venue` | Recreate | `venues` |
| `webshop_product` | Reduced | `course_webshop` records the PIMCore product by hand; no integration |
| `staging_calendar` | Eliminate | Separate ETL, not app schema |
| `staging_order_booking` | Eliminate | Separate ETL, not app schema |
| `schema_migrations` | Eliminate | Supabase migration history owns this concern |
| `invoice` | Eliminate | Avoid accounting/ERP scope |
| `payment` | Defer | Optional eighteenth table after owner decision |
| `refund` + `credit_note` | Eliminate | External finance authority; no mini-ledger |
| `attachment` | Defer | Storage need unproven |
| `message_template` + `comms_log` | Eliminate | No outbound communications platform |
| `sla_policy` | Eliminate | Dates derive My Work; no SLA engine |
| `feedback` + `complaint` | Partly delivered | Feedback is `survey_responses`; complaints stay deferred |
| `saved_view` | Eliminate | Fixed defaults, no personalization data |
| notification/task tables | Eliminate | My Work is derived from source facts |

## Delivered migration scope

`0001_initial_schema.sql` implements identity/audit and the first catalogue/
resource slice only: eight tables (`profiles`, `audit_events`, `categories`,
`courses`, `course_prices`, `trainers`, `trainer_courses`, `venues`). This is
intentional vertical delivery, not an incomplete attempt to pre-create all 17
tables. `0005_sales_handoff_workflow.sql` adds the seven approved commercial
tables (`customers`, `contacts`, `inquiries`, `quotations`, `quotation_lines`,
`orders`, `order_lines`) together with their UI workflow, RLS, atomic transitions,
and audit evidence. `0008_training_delivery_and_participants.sql` adds the final
two approved v1 tables and their role-scoped workflow. The delivered schema is now
the original 17-table target; `0009` and `0010` add advisor and masking hardening.
`20260830195609_v2_5_integrated_rollout.sql` adds the four focused convergence
tables, backfills existing private delivery, and safely seeds public/block examples,
bringing the authoritative v2 model to 21 business tables.
