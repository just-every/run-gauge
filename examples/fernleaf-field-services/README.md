# Fernleaf Field Services

Fernleaf is a fictional 40-person landscaping company in Portland, Oregon.
Its North Portland and Eastside crews service recurring maintenance routes.
Its Enhancements crew handles seasonal planting, irrigation repairs and
one-off cleanups. The office assigns each client a primary service crew so
dispatch can group client accounts by route.

## 1. Apply the brand

In a fresh local checkout, copy the example branding before the first launch:

```sh
cp examples/fernleaf-field-services/branding.json src/branding.json
rer dev
```

Open the private owner entry from your terminal. Complete **Finish setup** with
USD and `America/Los_Angeles`. The Lobby at `/` and workspace at `/app`
show Fernleaf's name and forest green accent. An invited client opening
`/app/client-projects` sees **Your grounds maintenance projects** and a short
introduction about their Portland service projects. Project details require a
current invitation. The portal uses native sessions, so for a local copy
check, stop dev and run `rer preview`, then open its one-time native owner
entry and visit `/app/client-projects`. The owner sees the branded list even
when it is empty. Stop preview with `rer preview --stop`.

## 2. Add a service crew to client accounts

In **Access → Custom fields → Define custom field**, enter the following:

| Setting | Value |
| --- | --- |
| Field name | Service crew |
| Records | clients |
| Type | single-select |
| Visible to | finance-only |
| Required on creation | unchecked |
| Definition change reason | Group Portland client accounts for dispatch. |

Paste these lines into **Select options** and save:

```text
north-portland | North Portland
eastside | Eastside
enhancements | Enhancements
```

Go to **Engagements → Add or change → Client**. Enter a client name and pick
a crew, then save. **Clients** displays the crew in its own column. Enter
`North Portland` in **Find a client** to find accounts with that crew.
**Download all active clients (CSV)** includes a Service crew column with the
option labels. Use a whole-installation archive to move exact crew assignments
and their field definition. Leaving the field optional lets the office assign
a crew after intake and leaves existing accounts valid.

## 3. Move the weekly timesheet deadline

In **Time → Set timesheet policy**, set **Weekly due weekday** to Monday and
**Weekly due time** to `07:00`. Leave the other settings as they are, enter
`Review last week's crew time before Monday dispatch.` as the reason and save.
Set each crew member’s timezone to `America/Los_Angeles` on their person record so the review queue uses Portland time. The queue marks
unapproved entries from the prior week overdue after Monday at 7:00 a.m.
Those entries can still be submitted and reviewed.

The example creates no clients, workers or work records. The owner saves the
field and policy as ordinary, audited Gauge settings.
