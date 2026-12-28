# Wave 13M: Requests of the sales form in the portal

Customers fill in one online form, "Request a Proposal" or "Register for a Training". The form sends an alert email to a sales member. Until now the sales member typed the details into the portal and into an email to Finance. The portal now reads the alert, the sales member checks it once, and every later step uses the same details.

## Acceptance

| Step | Who | What the portal does |
| --- | --- | --- |
| Upload | Sales | "Import Outlook email" recognises an alert of the sales form next to webshop orders and enquiries |
| Check | Sales | Shows customer, contact, course, date, names, food, other requests and billing details for correction. The person picks classroom or onsite, because the form does not tell them apart |
| New or existing | Sales | A registration of a customer with an open order asks first: a new request, or names for that order. When a colleague holds the open order, the portal names the order and the colleague, and saves a new request only after a confirmation |
| Known customer | Sales | Billing details on record stay until a person who reads them decides. The choice is "Keep", which still fills empty details, or "Replace". A form with another TIN is another company, so "Keep" then takes nothing and "Replace" takes everything. Anyone else saves the request, the record stays, and the lead tells the sales owner which details differ |
| Owner | Portal | The code in the form link sets the owner. Without a known code the lead joins the open queue. Setup, Users holds the codes |
| Lead | Portal | Source "Sales form". The same alert is saved once |
| Quotation | Sales | A registration needs no Qualify step. Its quotation opens with the course, the seats, the approved list price and the matching public session. A proposal request stays a normal lead |
| SAP number | Sales | Billing details sit on the customer. "Copy for Finance" copies the text without training details and records who copied it and when. Missing details are listed first |
| Roster | Operations | One button on the order adds the checked names to the session. Names beyond the seats join the waiting list. A name that Operations entered by hand, or that an earlier form brought, is not added twice, and a note says when its email differs. The list shows the state of each person on the roster, and a note when the session starts on another day than the form asks for. When the session is cancelled and the order gets a new one, the same button adds the names there, except people for whom Operations recorded an outcome |

A roster holds each email address once. When colleagues share one address, the first person keeps it, the others join without it, and the message says so.

## Who reads what

| Data | Readers |
| --- | --- |
| Request: course, date, counts, source | Every role that opens leads |
| Participant names and emails, food, other requests | Sales owner of the lead and the cover, Sales Supervisor, Operations, Administrator |
| Billing details: registered name, TIN, branch, address, tax class, agency, certificate number | Sales owner of a lead of this customer and the cover, Sales Supervisor, Administrator |
| Address of a new customer | Every role. This address also becomes the company address, which the customer page shows and the audit trail holds |

The audit trail names the person, the time and the changed fields. It holds no tax number and no participant name of a form. The original email file is not stored.

## Database update

`20261228120000_sales_form_intake.sql`: four tables (`sales_form_requests`, `sales_form_participants`, `sales_form_notes`, `customer_billing`), the column `profiles.sales_form_code`, the lead source `sales_form`, the functions `import_sales_form_request`, `save_customer_billing`, `mark_billing_copied`, `register_sales_form_names` and `sales_form_roster`, and a new body for `create_quotation_from_inquiry`. No row changes.

The app works before the update. Until then the import page answers an alert of the form with "The portal needs a database update" and saves nothing. All other pages stay the same.

Release order: database update, then merge, then the codes in Setup.

Rollback: the steps are in the header of the file.

## Open

- The reader supports the default alert of Eloqua, which lists every field. It does not read the designed notification email of the form project.
- A real registration alert confirmed the layout on 28 December 2026. No alert of a proposal request was available. It comes from the same form and the same Eloqua layout.
- Eloqua drops the line breaks of the participant list. The reader separates people at numbers, bullets and email addresses. When it is not sure, the check page asks the person to check the names. A job title typed behind a name with only a comma stays in the name.
- The retention period of names and billing details waits for the Data Protection Officer.

## Tests

Rule test 0032, unit tests for the reader and the Finance text, `e2e/sales-form.spec.ts`.
