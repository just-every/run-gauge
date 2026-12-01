An engagement is the work a client agreed to: who leads it, who works on it, the agreed scope, its terms and its tasks. Finance and the owner create clients, people and engagements; a lead manages the terms, tasks and milestones of the engagements they lead.

## Clients and people

Add each **Client** by name. Finance can also keep its legal name, billing and project contacts, addresses, a tax ID reference and exemption certificates, whether invoices need a PO and the PO numbers, tags and external IDs such as `hubspot:5001`, beside its payment terms. **Find a client** searches by name, PO number or external ID. Opening a client offers a form to merge it into another client: its engagements and opportunities move to the client you keep, which also takes its PO numbers and external IDs; when the two clients' payment terms differ you choose which to keep. Add each **Person** with their **Work timezone** (for example `America/Los_Angeles`) and tick **Contractor** for contractors. A person is a record of who does the work; giving them a sign-in is a separate step on **Access**.

## Engagements

New engagements use the agency currency saved during setup. Existing engagements keep their stored currency. Terms, milestones, approved time economics, expenses and billing packets must use the same currency; Gauge refuses mismatches without converting amounts.

An **Engagement** has a name, a client, a **Responsible lead**, **Assigned people**, the **Agreed scope** and a work timezone. The list on **Engagements** shows each one with its approved hours on the estimate. Open an engagement to see its facts, scope, terms, tasks, milestones and economics on one page.

## Terms and change orders

**New terms / change order** drafts a version of the engagement's terms: hourly or fixed fee, the budget or fee, the estimated effort, how billable time is rounded, and the reason. **Approve terms** fixes that exact version. An approved version never changes: when the client agrees more work, add a change order as a new version beside it, and approve that.

## Tasks and milestones

Each task carries its estimated remaining effort, which feeds the engagement's economics. A fixed-fee engagement has milestones with a due date and a fee; **Approve delivered milestone** approves one once it is delivered, as long as the approved milestones stay within the agreed fee. An approved milestone can then go into a billing packet.

## Search and export the engagement register

In **Engagements**, search by engagement name, client name or a visible active custom-field value. Searches ignore case and match part of a value. Select fields use their displayed option labels. An owner can define fields in **Access → Custom fields**, using **Engagements** for the record type. Active fields appear on the create form and in the list according to the viewer's field visibility.

Owners and finance can choose **Download engagements CSV** for the current search. It includes the engagement ID and one column per active engagement field. Clear the search to download the full register. Use the [installation archive](/docs/backup-and-restore) to recover definitions, history and settings.
