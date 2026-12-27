# Product definition

## Purpose and evidence

Academy Portal is the internal system of record for selling, scheduling, handing
off, and fulfilling training. It is not an ERP, general CRM, BI suite, LMS,
workflow builder, or accounting system.

The reference repository was inspected at commit
`b35dd075248e56933e95abed8ecefe2a52f4b2b1` (2026-08-22). It contains 44 route
files, eight roles, 69 migrations, roughly 5,030 migration SQL lines, a 61 KB
shared data hook, dozens of tables/views/functions, and five test files. Its code,
historical migrations, and routes are not copied. Confirmed business workflows,
security boundaries, and integrity safeguards are retained.

## Users and responsibilities

| User | Frequent responsibility | Authority that matters |
|---|---|---|
| Sales | Customers, inquiries, quotes, orders, follow-up, handoff preparation | Own records; optional team scope |
| Operations | Catalogue, resources, calendar, handoff decisions, roster, delivery | All operational records and required commercial context |
| Manager | Business oversight and rare explicit approvals | Read all approved summaries; no ordinary business writes |
| Administrator | User access, configuration, controlled repair | Audited elevated access |
| Auditor | Reconstruct material actions | Read-only, with sensitive fields limited |

Coordinator is a Sales responsibility, Sales Manager is Sales with team scope,
Business Owner and Management map to Manager, and Super Admin maps to
Administrator. Trainers and participants are records, not portal roles.

The delivered Sales Supervisor scope provides team visibility and lead assignment.
A Manager (the Business Owner) approves or rejects discounts above 10%.

## Version 1 workflows

### v2.5 convergence extension

The live workflow now supports public, private, and internal training offerings in the same delivery model. A quotation line chooses one of three explicit delivery intents: reserve a published public session, request a private session, or let Operations assign delivery. Accepted public selections reserve commercial seats atomically; named participants later allocate against that reservation without consuming capacity twice.

Operations schedules one or more dated blocks, with course qualification, trainer blackout, trainer overlap, venue/room overlap, modality, and capacity checks enforced transactionally. Each course and session has a configurable minimum; an explicit Go decision is required before opening/starting, while No-Go closes and cancels the session atomically.

### Training catalogue

Operations maintains a two-level category hierarchy, courses, allowed learning
types and standard prices, trainers and course qualifications, and venues.
Referenced records are deactivated instead of deleted. Sales reads active
sellable catalogue data.

### Scheduling and delivery

Operations creates a private session from an accepted order line or a public/internal
session directly from the calendar, selecting dated blocks, qualified trainer,
compatible venue/room, and capacity. The database rechecks trainer blackout and
resource conflicts, qualification, dates, ordered headcount, and capacity. Session
lifecycle is Scheduled, Open, In Progress, Completed, or Cancelled. Registration,
confirmation, automatic waitlist promotion, course-preserving transfer, attendance,
assessment, and certificate control live on the session record.

The Training Calendar is the primary delivery workspace. It provides Monday-first
month and week views plus a monthly list, with course, category, trainer, venue,
status, and offering filters.
Capacity states distinguish open, full, and waitlisted sessions, and every calendar
entry opens the authoritative session record.

### Lead to order

Every lead records its channel: webshop, shared mailbox, personal referral, or social
media. A Sales Supervisor or Administrator can record a lead without an owner and assign it
later. Ownership is fixed once a quotation exists.

Sales searches for a customer before creating one, records an inquiry and next
action, optionally creates a quote, and converts the inquiry or accepted quote
to an order without re-entering customer, owner, course, quantity, or pricing.
Commercial line snapshots do not change when catalogue data changes later.

### Sales-to-Operations handoff

The customer needs an SAP customer number before an order can leave Sales.

Sales prepares an order and selects **Send to Operations**. A database transaction
locks and validates the order, then records actor/time and makes Operations
responsible. Operations accepts or returns it with a required correction reason.
Returned work is derived into the Sales owner's My Work queue; there is no second
task or notification record to reconcile.

### Session PnL

A Sales Supervisor confirms revenue, starting from confirmed order seats. Operations
confirms trainer, venue, materials, and other costs. One Manager, the Business Owner or
the Operations Manager, signs or returns the PnL with a reason. Signed figures are locked
until a Manager returns them. SAP remains the financial system of record.

### RFQ and RFP

Sales records a customer's RFQ or RFP against an inquiry, which supplies the customer and
Sales owner. Sales prepares the scope, amount, and document link. One Manager approves or
returns the response, then Sales submits it and records Won or Lost. Changing an approved
response reopens it and needs a new approval. A won request continues to a quotation; a
lost or declined request closes its inquiry. Documents stay in the company file store.

### Participant survey and evaluation

Operations opens a survey once a session starts and makes one personal link per eligible participant.
A link needs no account and works once. A lost link gets a replacement. The use of a link and the
answers are stored apart: answers carry no name, no link and only a date. Results show after the
survey closes with at least 3 answers, and the survey then stays closed.
Operations then records a summary and follow-up, which closes the survey. Operations,
Managers, and Auditors read results. Sales does not. The portal sends no email itself.

### Marketing workspace

Administrators run marketing. They record by hand whether each course has a live PIMCore
product and each published public session has a live Docebo listing. The portal compares
these records with the calendar and flags missing listings, changed dates, and cancelled
sessions that still sell. It does not connect to either system. Sales and Operations send
Marketing requests with a needed-by date and follow their status.

### Customer 360

One customer record contains contacts, inquiries, quotes, orders, and training
history. There is no parallel organization directory. Duplicate prevention is
performed before creation; controlled merge remains an administrator repair.

## Business rules

1. A category name is unique among siblings and the UI supports at most two levels.
2. Course code is stable and unique. Course duration/capacity are positive.
3. One current standard price exists per course, modality, and currency.
4. Confirmed or running sessions cannot overlap for the same trainer or physical venue.
5. A physical venue is required for classroom/onsite delivery and must fit capacity.
6. Active participants cannot exceed session capacity. Participant history is soft-removed.
7. Inquiry lifecycle is New, Qualified, Quoted, Won, or Lost; loss requires a reason.
8. Quote lifecycle is Draft, Sent, Accepted, Declined, or Expired.
9. Order lifecycle is Draft, Ready for Handoff, With Operations, Fulfilment, Completed, or Cancelled.
10. Attention is derived only as OK, Risk, or Blocked with explicit reasons; it is not stored as a second lifecycle.
11. Order endorsement requires customer, owner, at least one valid line, seats, price, modality, and session when scheduled delivery requires it.
12. Sensitive cost, rate, margin, access, and audit data is protected by database authorization, not browser hiding.
13. Completed/cancelled sessions and commercial history are not destructively deleted.
14. Material access, handoff, cancellation, participant-removal, and financial changes are audited.

## Information architecture

| Area | Purpose |
|---|---|
| My Work | Only records that require the current user's action |
| Training Delivery | Primary Operations scheduling calendar and session workspace |
| Participants | Searchable cross-session registry; mutations remain on the session roster |
| Sales | Pipeline, Quotes, and Orders views; creation is contextual |
| Customers | Directory and authoritative Customer 360 |
| Administration | Catalogue, trainers, venues, users, permissions |
| Overview | Role-scoped Management Reporting plus immutable audit evidence |

Management Reporting expands Overview for Administrator, Manager, Auditor,
Operations, and Sales Supervisor. Live mode calculates role-scoped commercial,
delivery, capacity, participant-outcome, trainer, and course metrics directly from
source records. Simulation mode is an explicitly labeled fixture that changes no
database records. Neither mode sends reminders or other communications.

## Existing-to-new mapping

| Existing | Decision | New destination | Reason |
|---|---|---|---|
| My Work | Keep | My Work | Core action queue |
| Operations Today | Merge | My Work + Training Delivery | Duplicate aggregator |
| Worklist | Merge | My Work + Sales/Orders | Duplicate operational queue |
| Dashboard/Home | Merge | My Work or Overview | One role-appropriate start |
| Calendar | Keep | Training Delivery | Primary Operations workspace |
| Session create/edit/detail | Simplify | Delivery calendar + Session | Fewer route transitions |
| Training/Courses/Pricing | Merge | Administration | One low-frequency setup area |
| Resources | Merge | Administration + Training Delivery | Resources are setup and assignments |
| CRM/Inquiries/Quotations/Orders/Sales Entry | Merge | Sales | One commercial workspace |
| Clients + Organizations | Merge | Customers | One company model |
| Participants | Simplify | Participant registry + Session roster | Global search with contextual operations |
| Team | Merge | My Work + Sales scope | Scope is not a module |
| Approvals | Remove as module | Entity actions | No generic approval engine |
| Reports/Analytics/Financial | Simplify | Overview + workflow filters | Avoid embedded BI/ERP |
| Data Quality/Duplicates | Remove as modules | Constraints + create-time warnings | Prevention, not a workbench |
| Search/command palette/recent searches | Remove | Contextual search | Explicitly unnecessary |
| Communications/notifications/SLA tasks | Remove | Derived My Work | Avoid synchronized duplicate state |
| E-learning | Defer | None in launch | Portal is not an LMS |
| Quality/feedback/complaints | Partly delivered | Participant survey and evaluation | Complaints stay deferred |
| Certificates/assessments | Keep focused | Session participant outcome | Eligibility and issuance are auditable |
| Rollover/calendar year | Remove | Date filters | No copied annual configuration |
| Saved views/themes/density | Remove | Fixed useful defaults | Personalization has no v1 outcome |
| Attachments | Defer | External link if required | Storage/security cost unproven |
| Legacy redirects/fallbacks | Remove | None | Greenfield has one schema and route set |

## Version 1 scope

Included: authentication/access, catalogue/resources, Training Delivery/session safety,
customers/contacts, inquiries, quotes, orders, handoff, My Work, roster,
waitlist/transfer, attendance, assessment, certificate control, completion,
Customer 360, essential Overview, and audit.

Excluded unless separately approved: receivables/payments, trainer rates/margin,
cancellation reversal approval, e-learning provisioning, attachments, outbound email,
advanced reporting, automation, recurring sessions, drag-and-drop scheduling, and full historical
data migration.

## Current delivery boundary

The integrated 21-table workflow is live in `academy_v2`. Conspicuously labeled
sample records demonstrate commercial queues, public inventory, multi-block delivery,
configurable Go/No-Go and synthetic rosters. Training Delivery and Participant
Operations are integrated with quote delivery intent, accepted order lines,
reservations, My Work, Overview, and immutable audit events.

## Decisions still requiring the product owner

1. Whether receivable/payment references belong in launch and which system owns them.
2. Whether confirmed-session cancellation needs manager approval or only an audited reason.
3. Whether customer duplicates are blocked or warned for explicit confirmation.
4. Whether Operations sees all customer history or fulfilment-related context only.
5. Whether trainer rates or margin are required anywhere.
6. Whether legacy data is selectively migrated or retained read-only in the old portal.
