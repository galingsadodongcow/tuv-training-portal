/**
 * The KPI dictionary. Each entry describes a figure exactly as the portal computes it today.
 * A figure that is not listed here is not reported.
 */
export type ReportView = 'summary' | 'sales' | 'training' | 'marketing' | 'finance'

export const REPORT_VIEWS: { key: ReportView; label: string }[] = [
  { key: 'summary', label: 'Summary' },
  { key: 'sales', label: 'Sales' },
  { key: 'training', label: 'Training' },
  { key: 'marketing', label: 'Marketing' },
  { key: 'finance', label: 'Finance' },
]

export function reportView(raw: string | undefined, allowFinance: boolean): ReportView {
  const found = REPORT_VIEWS.find((item) => item.key === raw)?.key ?? 'summary'
  return found === 'finance' && !allowFinance ? 'summary' : found
}

export interface Kpi {
  key: string
  name: string
  views: ReportView[]
  definition: string
  formula: string
  numerator: string
  denominator: string
  source: string
  includes: string
  excludes: string
  dateBasis: string
  currency: string
  refresh: string
  permissions: string
  owner: string
  validation: string
}

const LIVE = 'Computed when the page loads. No stored snapshot.'
const ROLE = 'The records the role sees under the database access rules.'
const OWNER_OPEN = 'To be named by the business'

export const KPIS: Kpi[] = [
  {
    key: 'committed_value', name: 'Committed value', views: ['summary'],
    definition: 'Value of orders that Sales has sent to Operations or that are further along. A booking figure. Not recognized revenue and not a forecast.',
    formula: 'Sum of participant count × unit price over the order lines of committed orders, in one currency.',
    numerator: 'Order line value', denominator: 'None',
    source: 'Orders and order lines', includes: 'Orders with status Pending Operations, With Operations, Fulfillment or Completed.', excludes: 'Draft, Returned and Cancelled orders. Lines in another currency. Quotations.',
    dateBasis: 'Order creation date in Asia/Manila', currency: 'One currency per view. Currencies are never added together.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN,
    validation: 'Compare with the order list filtered to the same statuses and dates.',
  },
  {
    key: 'committed_orders', name: 'Committed orders and average committed order value', views: ['summary'],
    definition: 'How many orders count toward committed value, and committed value divided by that count.',
    formula: 'Committed value ÷ committed orders.', numerator: 'Committed value', denominator: 'Orders with a committed status in the scope',
    source: 'Orders and order lines', includes: 'Same orders as committed value.', excludes: 'Same exclusions as committed value. Shown as a dash when no order is committed.',
    dateBasis: 'Order creation date in Asia/Manila', currency: 'Same currency as committed value.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN,
    validation: 'Divide the committed value by the count of orders in the order list.',
  },
  {
    key: 'active_orders', name: 'Active orders', views: ['summary'],
    definition: 'Orders that are not finished.', formula: 'Count of orders whose status is not Completed and not Cancelled.', numerator: 'Orders', denominator: 'None',
    source: 'Orders', includes: 'Draft, Pending Operations, Returned, With Operations, Fulfillment.', excludes: 'Completed and Cancelled.',
    dateBasis: 'Order creation date in Asia/Manila', currency: 'Not a money figure.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN, validation: 'Count the order list with the same filter.',
  },
  {
    key: 'order_pipeline', name: 'Orders by status', views: ['summary', 'sales'],
    definition: 'Order count and order line value per workflow status.', formula: 'Per status: count of orders, and sum of participant count × unit price.', numerator: 'Orders, order line value', denominator: 'None',
    source: 'Orders and order lines', includes: 'Every order in the scope, each status on its own line.', excludes: 'Lines in another currency.',
    dateBasis: 'Order creation date in Asia/Manila', currency: 'One currency per view.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN, validation: 'Compare each line with the order list filtered to that status.',
  },
  {
    key: 'lead_conversion', name: 'Lead conversion (win rate)', views: ['summary', 'sales', 'marketing'],
    definition: 'Share of closed leads that were won.', formula: 'Won leads ÷ (won leads + lost leads).', numerator: 'Leads with status Won', denominator: 'Leads with status Won or Lost',
    source: 'Leads (inquiries)', includes: 'Closed leads in the scope.', excludes: 'Open leads. Shown as a dash while no lead has closed.',
    dateBasis: 'Lead creation date in Asia/Manila', currency: 'Not a money figure.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN, validation: 'Count Won and Lost in the lead list for the same dates.',
  },
  // The two campaign figures are shown on the campaign pages, not in a report view. Those pages list them.
  {
    key: 'campaign_conversion', name: 'Campaign lead-to-customer conversion', views: [],
    definition: 'Share of the leads of a campaign that became a customer order. A lead with several orders counts once, so the figure never passes 100%.', formula: 'Distinct leads with a committed order ÷ leads of the campaign.', numerator: 'Leads whose first recorded campaign is this one and that hold at least one committed order', denominator: 'Leads whose first recorded campaign is this one',
    source: 'Campaigns, the campaign contacts of leads, orders', includes: 'Orders with status Sent to Operations, With Operations, In fulfilment or Completed.', excludes: 'Draft, returned and cancelled orders. Leads the campaign reached after another campaign: shown as influenced, never counted.',
    dateBasis: 'All dates. The campaign list has no date filter.', currency: 'Not a money figure.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN, validation: 'Open the leads of the campaign and count those with an order.',
  },
  {
    key: 'campaign_orders_per_lead', name: 'Campaign orders per lead', views: [],
    definition: 'Committed orders of a campaign for each of its leads. A count, not a conversion rate: one lead with three orders lifts it above 1.', formula: 'Committed orders of the campaign ÷ leads of the campaign.', numerator: 'Committed orders of leads whose first recorded campaign is this one', denominator: 'Leads whose first recorded campaign is this one',
    source: 'Campaigns, the campaign contacts of leads, orders', includes: 'Every committed order, also the second and third order of one lead.', excludes: 'Draft, returned and cancelled orders.',
    dateBasis: 'All dates.', currency: 'Not a money figure.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN, validation: 'Orders column ÷ Leads column of the campaign list.',
  },
  {
    key: 'lead_funnel', name: 'Leads by stage', views: ['sales'],
    definition: 'How many leads stand at each stage today.', formula: 'Count of leads per status: New, Qualified, Quoted, Won, Lost.', numerator: 'Leads', denominator: 'None',
    source: 'Leads (inquiries)', includes: 'Leads created in the date range.', excludes: 'Nothing. The stage is the current one, not a history of stages.',
    dateBasis: 'Lead creation date in Asia/Manila', currency: 'Not a money figure.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN, validation: 'Compare with the status counts on the lead list.',
  },
  {
    key: 'quotations', name: 'Quotations by status', views: ['sales'],
    definition: 'How many quotations stand at each status today.', formula: 'Count of quotations per status: Draft, Sent, Accepted, Declined, Expired. A sent quotation counts as Expired from the day after its validity date.', numerator: 'Quotations', denominator: 'None',
    source: 'Quotations', includes: 'Quotations created in the date range, for the chosen customer.', excludes: 'The course, trainer and venue filters do not apply to quotations.',
    dateBasis: 'Quotation creation date in Asia/Manila', currency: 'Not a money figure.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN, validation: 'Compare with the status counts on the quotation list.',
  },
  {
    key: 'leads_by_owner', name: 'Leads by sales owner', views: ['sales'],
    definition: 'Leads, open leads, won, lost and conversion per sales owner.', formula: 'Counts per owner. Conversion as in lead conversion.', numerator: 'Leads per owner', denominator: 'Closed leads per owner, for conversion',
    source: 'Leads (inquiries) and user profiles', includes: 'Leads in the scope. Leads without an owner form one line.', excludes: 'Nothing.',
    dateBasis: 'Lead creation date in Asia/Manila', currency: 'Not a money figure.', refresh: LIVE, permissions: 'A sales rep sees all leads with their owner. Managers and the Sales Supervisor see all.', owner: OWNER_OPEN, validation: 'Filter the lead list by owner.',
  },
  {
    key: 'leads_by_channel', name: 'Leads by channel', views: ['sales', 'marketing'],
    definition: 'Leads, open leads, won, lost and conversion per lead channel. The channel is the one recorded on the lead.', formula: 'Counts per channel. Conversion as in lead conversion.', numerator: 'Leads per channel', denominator: 'Closed leads per channel, for conversion',
    source: 'Leads (inquiries), field Channel', includes: 'Webshop, shared mailbox, referral, social media, and leads with no channel on record.', excludes: 'No campaign, no cost and no order value: the portal does not record them per channel.',
    dateBasis: 'Lead creation date in Asia/Manila', currency: 'Not a money figure.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN, validation: 'Count the lead list per channel.',
  },
  {
    key: 'active_sessions', name: 'Active sessions and sessions by status', views: ['summary', 'training'],
    definition: 'Sessions that are scheduled, open or in progress, and the count per status.', formula: 'Count of sessions per status.', numerator: 'Sessions', denominator: 'None',
    source: 'Training sessions', includes: 'Sessions whose first day falls in the date range.', excludes: 'Nothing. Cancelled sessions have their own line.',
    dateBasis: 'Session start date in Asia/Manila', currency: 'Not a money figure.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN, validation: 'Compare with the calendar list filtered by status.',
  },
  {
    key: 'seat_utilization', name: 'Seat utilization', views: ['summary', 'training'],
    definition: 'Share of seats that are taken.', formula: 'Enrolled participants ÷ capacity.', numerator: 'Participants with status Registered, Confirmed, Completed or No-show', denominator: 'Capacity of sessions that are not cancelled',
    source: 'Participants and training sessions', includes: 'Named participants on the roster.', excludes: 'Waitlisted, cancelled and transferred participants. Reserved seats without a named participant.',
    dateBasis: 'Session start date in Asia/Manila', currency: 'Not a money figure.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN, validation: 'Add the rosters and capacities of the sessions in the calendar list.',
  },
  {
    key: 'outcome_completion', name: 'Outcome completion', views: ['summary', 'training'],
    definition: 'Share of enrolled participants of started sessions whose attendance and assessment are both recorded.', formula: 'Participants with a final outcome ÷ enrolled participants of sessions in progress or completed.', numerator: 'Enrolled participants with attendance and assessment recorded', denominator: 'Enrolled participants of started sessions',
    source: 'Participants', includes: 'Sessions in progress and completed sessions.', excludes: 'Sessions that have not started. Waitlisted, cancelled and transferred participants.',
    dateBasis: 'Session start date in Asia/Manila', currency: 'Not a money figure.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN, validation: 'Compare with the attendance sheets of the sessions in scope.',
  },
  {
    key: 'certificates', name: 'Certificates issued', views: ['training'],
    definition: 'Participants who hold an issued certificate.', formula: 'Count of participants with certificate status Issued.', numerator: 'Participants', denominator: 'None',
    source: 'Participants', includes: 'Issued certificates.', excludes: 'Eligible, not eligible and revoked.',
    dateBasis: 'Session start date in Asia/Manila', currency: 'Not a money figure.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN, validation: 'Compare with the certificate list filtered to Issued.',
  },
  {
    key: 'trainer_hours', name: 'Scheduled trainer hours', views: ['training'],
    definition: 'Scheduled training hours of a trainer, from the schedule blocks of each session. A plan figure. Not attendance and not verified teaching time.', formula: 'Sum of (block end − block start) in hours over the blocks assigned to the trainer.', numerator: 'Schedule block duration', denominator: 'None',
    source: 'Training sessions and their schedule blocks', includes: 'Blocks of sessions that are not cancelled. A block without its own trainer counts for the session trainer. A session without blocks counts its own span when it fits inside one day, else the course duration. With a trainer filter and a venue filter together, only the blocks that have both that trainer and that venue count: two training days with different trainers in different venues give no hours for a trainer and venue that never met.', excludes: 'Nights and gaps between training days. Cancelled sessions. Elapsed session time is shown apart.',
    dateBasis: 'Session start date in Asia/Manila', currency: 'Not a money figure.', refresh: LIVE, permissions: ROLE, owner: OWNER_OPEN, validation: 'Compare with the schedule blocks on the session panel.',
  },
  {
    key: 'feedback', name: 'Participant feedback and NPS', views: ['training'],
    definition: 'Average rating per question on a 1 to 5 scale, and the net promoter score from the recommend question.', formula: 'Mean of each rating. NPS = share of scores 9 to 10 minus share of scores 0 to 6, in points.', numerator: 'Survey answers', denominator: 'Survey answers',
    source: 'Post-training survey answers', includes: 'Answers for sessions in the scope.', excludes: 'Sessions without answers.',
    dateBasis: 'Session start date in Asia/Manila', currency: 'Not a money figure.', refresh: LIVE, permissions: 'Roles that open Evaluations.', owner: OWNER_OPEN, validation: 'Compare with the Evaluations page of each session.',
  },
  {
    key: 'webshop_readiness', name: 'Webshop readiness', views: ['marketing'],
    definition: 'Public sessions on sale against the listing records Marketing keeps in the portal.', formula: 'Counts of sessions on sale, recorded live, and per kind of open webshop work.', numerator: 'Public sessions', denominator: 'None',
    source: 'Training sessions, Docebo and PIMCore records entered by Marketing', includes: 'Published public sessions that have not started.', excludes: 'The webshop itself. The portal does not read Docebo or PIMCore.',
    dateBasis: 'Today. The report filters do not apply.', currency: 'Not a money figure.', refresh: LIVE, permissions: 'Administrator and manager.', owner: 'Marketing', validation: 'Compare with the Marketing webshop list.',
  },
  {
    key: 'marketing_requests', name: 'Marketing requests', views: ['marketing'],
    definition: 'Requests to Marketing by status.', formula: 'Count per status, and open requests past their needed-by date.', numerator: 'Requests', denominator: 'None',
    source: 'Marketing requests', includes: 'Requests from colleagues and requests a session change created.', excludes: 'Nothing.',
    dateBasis: 'Today. The report filters do not apply.', currency: 'Not a money figure.', refresh: LIVE, permissions: 'Administrator and manager.', owner: 'Marketing', validation: 'Compare with the Marketing action queue.',
  },
  {
    key: 'pnl', name: 'Signed session PnL', views: ['finance'],
    definition: 'Revenue, direct cost and margin of sessions whose PnL is signed. Revenue here is the figure confirmed on the session PnL.', formula: 'Margin = revenue − (trainer + venue + materials + other cost). Margin % = margin ÷ revenue.', numerator: 'Margin', denominator: 'Revenue, for margin %',
    source: 'Session PnL', includes: 'PnLs with status Signed, for sessions in the scope.', excludes: 'Draft, returned and waiting PnLs. Their count is shown, their amounts are not added.',
    dateBasis: 'Session start date in Asia/Manila', currency: 'One line per currency. Currencies are never added together.', refresh: LIVE, permissions: 'Roles that open PnL.', owner: 'Business Owner and Operations Manager', validation: 'Add the signed PnLs on the PnL page.',
  },
]

export function kpisFor(view: ReportView): Kpi[] {
  return KPIS.filter((item) => item.views.includes(view))
}

/** Ready-made date ranges. They only fill the From and To fields. */
export function datePresets(today: string): { key: string; label: string; from: string; to: string }[] {
  const year = Number(today.slice(0, 4))
  const month = today.slice(0, 7)
  const lastDay = new Date(Date.UTC(year, Number(today.slice(5, 7)), 0)).getUTCDate()
  return [
    { key: 'all', label: 'All dates', from: '', to: '' },
    { key: 'month', label: 'This month', from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` },
    { key: 'ytd', label: 'This year to date', from: `${year}-01-01`, to: today },
    { key: 'year', label: 'This year', from: `${year}-01-01`, to: `${year}-12-31` },
    { key: 'last', label: 'Last year', from: `${year - 1}-01-01`, to: `${year - 1}-12-31` },
  ]
}
