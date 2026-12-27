An engagement is the work a client agreed to: who leads it, who works on it, the agreed scope, its terms and its tasks. Finance and the owner create clients, people and engagements; a lead manages the terms, tasks and milestones of the engagements they lead.

## Clients and people

Add each **Client** by name. Finance can also keep its legal name, billing and project contacts, addresses, a tax ID reference and exemption certificates, whether invoices need a PO and the PO numbers, tags and external IDs such as `hubspot:5001`, beside its payment terms. **Find a client** searches by name, PO number or external ID. Opening a client offers a form to merge it into another client: its engagements and opportunities move to the client you keep, which also takes its PO numbers and external IDs; when the two clients' payment terms differ you choose which to keep. Add each **Person** with their **Work timezone** (for example `America/Los_Angeles`) and tick **Contractor** for contractors. A person is a record of who does the work; giving them a sign-in is a separate step on **Access**.

## Engagements

New engagements use the agency currency saved during setup. Existing engagements keep their stored currency. Terms, milestones, approved time economics, expenses and billing packets must use the same currency; Gauge refuses mismatches without converting amounts.

An **Engagement** has a name, a client, a **Responsible lead**, **Assigned people**, the **Agreed scope** and a work timezone. The list on **Engagements** shows each one with its approved hours on the estimate. Open an engagement to see its facts, scope, terms, tasks, milestones and economics on one page.

## Check a delivery date

On **Engagements**, open the project by name and choose **Delivery schedule** beside its title. Start with the approved baseline number, reason and finish. Check the project's working days and holidays here. A Saturday can be a working day on one project and a day off on another.

The highest baseline number on this project governs, even if it finishes earlier. **Baseline history** lists plans by number and marks the one in use **Current**. If numbers match, Gauge orders those records by ID and uses the last one. Follow a linked baseline number to its exact saved plan, then expand **Inspect baseline** to see the dates and dependencies.

### Try a delay without changing the plan

1. Choose **Preview a delay**, match the item by name and **start** date, then enter the number of working days it will slip. Numbers beside repeated names distinguish the items. Choose **Preview delay**. Count forward from the start in the latest approved baseline, even if there was an earlier delay.
2. Check which plan the preview used. If the preview is **out of date**, the finish marked **Current** governs. Follow the baseline links to inspect the plans. Even plans with the same number and finish can have different starts or dependencies. Choose **Reopen the saved schedule**, check the item's saved start and preview the delay again before using the proposed dates or staffing effects.
3. On a fresh preview, compare the proposed finish with the current and original baselines. A change from Thursday to Monday in a Monday–Friday week with no holidays is two working days and four calendar days. The gap excludes Thursday. A task **lasting** Thursday through Monday counts Thursday too, so it takes three working days. When the two calendars differ, Gauge shows the gap in calendar days only.
4. Find the affected work in **Dependency dates**. Follow **Waits for** to each predecessor. The last to finish sets the first possible working day after them all. A later minimum start can absorb some or all of the delay. Slack counts the working days an item can slip without extending the project finish. Two items on one path may share that slack. Critical work has zero slack. That includes independent work finishing on the last day, which can extend the project while a milestone stays put.
5. Check current task progress and any promises still outstanding. The schedule shows planned dates, even for work already in progress or marked done. Choose **Date effects** to compare proposed dates with the records at preview time. A phase can move without appearing there. A preview leaves every commitment unchanged.
6. Use **Back to saved schedule** to try a different delay. Reopening discards the preview. For a handover, note the project, current baseline number and reason, the item's saved start and how many **additional** working days to try. Check those details against **Current** after reopening and run the preview again. Delays from separate previews do not add up.

For example, a one-day proof moves from Thursday to Friday in the revised plan. Handover waits for the proof. With a Monday–Friday week and Monday declared a holiday, the saved handover moves from Friday to Tuesday. One more working day of delay would move the proof to Tuesday and handover to Wednesday. Reopening still shows Tuesday's saved handover.

### Preview a first plan

Choose **Plan a new baseline**. Pick the working weekdays and enter any holidays as comma-separated YYYY-MM-DD dates. Include the items to schedule. For each one, enter its earliest possible start and working-day duration. Under **Finish after**, select all the work that must finish before this item can start. Include those predecessors too. A milestone takes one working day. If the preview refuses a dependency, check for an excluded predecessor or a chain that leads back to itself.

Choose **Preview baseline** to see the requested earliest starts alongside the effective dates. A non-working start rolls forward. A predecessor can push it further. Saved plans keep effective dates only, and those become the starting values when planning again. Use **Back to project** to discard this first preview.

## How much effort remains?

**Left on estimate** subtracts approved actual time on all dates from the effort in the latest approved terms. A 40-hour estimate with two hours approved leaves 38 hours, even if part of the work was nonbillable. Excess appears as **over estimate**. If no approved estimate is visible, check the terms before quoting a balance.

**Remaining task effort** adds the remaining work on each task and subtask. This forecast changes when the team revises its plan. Recording an hour leaves the forecast unchanged. Select a task's **Recorded time** to check work linked directly to that task across all dates. Subtasks have their own entries. Use [Week in review](/docs/week-in-review) for the week-by-week change.

## Terms and change orders

**New terms / change order** drafts a version of the engagement's terms: hourly or fixed fee, the budget or fee, the estimated effort, how billable time is rounded, and the reason. **Approve terms** fixes that exact version. An approved version never changes: when the client agrees more work, add a change order as a new version beside it, and approve that.

## Tasks and milestones

Each task carries its estimated remaining effort, which feeds the engagement's economics. A fixed-fee engagement has milestones with a due date and a fee; **Approve delivered milestone** approves one once it is delivered, as long as the approved milestones stay within the agreed fee. An approved milestone can then go into a billing packet.
