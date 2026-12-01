Every hour in Gauge is recorded against an engagement, a task and a service, in an explicit work timezone, and approved as an exact revision.

## Record time

On **Time**, **Manual time** records an interval: the engagement, the person, the task, the service, the **Start** and **End** date and time (read in the work timezone), the work timezone, notes and whether it is billable.

**Start persistent timer** starts a timer that keeps running until you stop it, even if you close the page. Choose **Stop timer** on the entry when you finish. Gauge refuses overlapping entries and a second running timer for the same person.

## Use the desktop timer

In your Gauge company's **Time** page, download the **Gauge Timer source package** for macOS or Windows. Extract it, install Node.js 22.12 or later, and run these commands from the extracted `gauge-desktop-timer` directory in Terminal or PowerShell.

```sh
npm ci
npm start
```

The owner issues a credential in **Access → App credentials** with **Desktop timer on assigned projects** for your staff account and its exact projects. Enter your company address and that credential in the app. The macOS menu bar or Windows tray can start a timer from a selected project and task, or from a saved shortcut.

Desktop and web share one running timer. After five minutes of device idle time you can keep the time, end the entry at the start of idle time or choose an exact end. A confirmed stop made offline is queued on that device and retried when Gauge is reachable. Open **Time** to review and submit the resulting draft.

## Submit, return and approve

1. The person chooses **Submit exact revision**.
2. The engagement's lead (or finance) chooses **Approve exact revision**, or **Return for correction** with a reason.
3. A returned entry goes back to its person, who corrects it and submits again.

Approval fixes the rate and rounding that applied on the day the work was done, so adding a new rate later never rewrites approved work.

## Correct approved time

Approved time changes only through an audited correction. The lead chooses **Reopen with audited correction** and gives a reason; the entry returns to its person, who corrects it and submits it for approval again. **Review revision history** shows every earlier revision, who changed it and when. Time that is already in a billing packet cannot be reopened; correct it with an adjustment packet instead (see [Billing packets](/docs/billing)).
