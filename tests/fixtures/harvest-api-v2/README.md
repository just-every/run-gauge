# Synthetic Harvest API v2 capture

München & Co. is one of six fictional clients of a 24-person agency. Every
address uses example.com or example.test. The source owner matches the local test owner. Each numbered JSON file is a synthetic response body
in the documented Harvest API v2 shape, including the pagination envelope. The
manifest is an independent import control, outside the Harvest response.

The time responses model an overlapping page boundary and two distinct logs
with equal quantities. They include Unicode, a long multiline note, rounded
versus raw time, a running timer, an invoice link and a retired external link.
The roster and projects contain archived records. An expense includes a receipt
URL without file bytes. There are no provider requests in the fixture or test.

The time controls are calculated from 360 distinct source IDs using the
fixture’s 60 USD cost rate and 120 USD billable rate. Invoice 800 starts at
270 USD, with a 100 USD payment in the next month and 170 USD still due.
One repeated row accounts for the 361 response rows.

- [Harvest API v2](https://help.getharvest.com/api-v2/)
- [Harvest pagination](https://help.getharvest.com/api-v2/introduction/overview/pagination/)
- [Harvest time entries](https://help.getharvest.com/api-v2/timesheets-api/timesheets/time-entries/)
- [Harvest project user assignments](https://help.getharvest.com/api-v2/projects-api/projects/user-assignments/)
- [Harvest invoice payments](https://help.getharvest.com/api-v2/invoices-api/invoices/invoice-payments/)
