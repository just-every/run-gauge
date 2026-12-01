-- Reminder drafts are immutable preparation evidence. Review derives whether a draft is still current.
CREATE TABLE g_invoiceReminderDrafts (
 id TEXT PRIMARY KEY, revision TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
 invoice_id TEXT GENERATED ALWAYS AS (json_extract(data,'$.invoiceId')) STORED NOT NULL REFERENCES g_invoices(id),
 basis TEXT GENERATED ALWAYS AS (json_extract(data,'$.fingerprint')) STORED NOT NULL,
 UNIQUE(invoice_id,basis)
);
CREATE TRIGGER g_invoice_reminder_draft_immutable BEFORE UPDATE ON g_invoiceReminderDrafts BEGIN SELECT RAISE(ABORT,'immutable_invoice_reminder_draft'); END;
CREATE TRIGGER g_invoice_reminder_draft_no_delete BEFORE DELETE ON g_invoiceReminderDrafts BEGIN SELECT RAISE(ABORT,'immutable_invoice_reminder_draft'); END;
