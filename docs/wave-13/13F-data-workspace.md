# Data to complete (directive section 6)

`/data-quality/workspace` lists the business information the portal does not hold yet, the soonest training first.

| Priority | Sessions that start |
|---|---|
| 1 | Today to day 14 |
| 2 | Day 15 to 30 |
| 3 | Day 31 to 60 |
| 4 | After day 60 |

Days count from the current Philippine date, and the last day of a period belongs to the period.

## Four gaps per session

- No trainer assigned.
- No active trainer with a qualification that lasts to the last training day.
- No PIMCore product ID for the course. Public sessions only.
- No Docebo session ID. Public sessions only.

## Six work files

SAP customer numbers, trainer qualifications, session trainer assignments, PIMCore products, Docebo listings, non-working days.
Each file holds the records that miss a value. The value itself is empty. The columns are the ones the existing imports read,
and a file that comes back unfilled records nothing. Session trainers and non-working days have no import: a person enters them.

## Rules

- The page reads and never writes. No value is guessed.
- A record with the word "Sample" in its name or code is marked as a sample.
- When a read fails, the page says which one, and the file is refused instead of coming out short.
- Sales with Marketing access gets the PIMCore, Docebo and non-working day files. The other files need a role that reads
  customers and trainers.

No database change.
