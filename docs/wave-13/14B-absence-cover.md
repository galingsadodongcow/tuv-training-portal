# Wave 14B: absence and cover

## What changed

A person names a colleague for a kind of work and a period, on `/absence`. The page opens from the name at the top right
(Your preferences) and from the notes on My Work and Approvals.

| Work | Who covers | Effect |
|---|---|---|
| Sales | A Sales member | Works on the leads, quotations and orders of the absent person, on the days of the cover |
| Operations | An Operations member | The queue is shared already. Shows who watches it |
| Approvals | A manager | Each manager signs already. Shows who watches the inbox |
| Marketing | A person with Marketing access | Requests are shared already. Shows who watches them |

## Acceptance criteria

- A cover never gives a right that the covering person's role does not hold. Approvals go from manager to manager only.
- A Sales cover opens the records of that one person. It gives no team scope, no lead assignment and no revenue confirmation.
- The first and the last day count, in Philippine time. After the last day the cover ends by itself.
- One colleague per person, kind of work and day. A person who is absent does not cover. A cover does not pass on.
- The person plans the own absence. The Administrator plans for anyone, the Sales Supervisor for Sales.
- The owner of a record stays the same. The audit trail names the person who acted.
- The reasons are Leave, Business travel, Training and Other. The portal stores no health detail.

## Proposals to confirm

- A cover lasts three months at most.
- Colleagues in Sales and Operations see planned and running covers with the reason.

## Database change

`20261227210000_delegations.sql`. One table, new functions, and one replaced body: `can_manage_sales`. No row changes.
Without the update the page says that it waits.

Rollback: the header of the file holds the earlier body of `can_manage_sales`. Restore it first, then drop
`create_delegation`, `end_delegation`, `holds_scope`, `manila_today` (public and private copies) and the table `delegations`.
