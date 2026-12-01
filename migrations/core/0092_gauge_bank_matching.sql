-- Preserve existing invoice payment history while allowing an immutable, dated bank reversal.
DROP TRIGGER g_immutable_payment;
DROP TRIGGER g_no_payment_delete;
DROP TRIGGER g_payment_allocation;
DROP TRIGGER g_receipt_allocation;
DROP TRIGGER g_stripe_allocation_insert;
DROP TRIGGER g_correction_issue;
DROP TRIGGER g_correction_approve;
CREATE TABLE g_payments_bank (
 id TEXT PRIMARY KEY, revision TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
 invoice_id TEXT GENERATED ALWAYS AS (json_extract(data,'$.invoiceId')) STORED NOT NULL REFERENCES g_invoices(id),
 engagement_id TEXT GENERATED ALWAYS AS (json_extract(data,'$.engagementId')) STORED NOT NULL REFERENCES g_engagements(id),
 currency TEXT GENERATED ALWAYS AS (json_extract(data,'$.currency')) STORED NOT NULL,
 amount_minor INTEGER GENERATED ALWAYS AS (json_extract(data,'$.amountMinor')) STORED NOT NULL CHECK(typeof(amount_minor)='integer' AND (amount_minor>0
  OR (json_extract(data,'$.source') IS 'stripe' AND json_extract(data,'$.processorPaymentId') IS NOT NULL)
  OR (amount_minor<0 AND json_extract(data,'$.source') IS 'bank-statement' AND json_extract(data,'$.reversesPaymentId') IS NOT NULL))),
 reference TEXT GENERATED ALWAYS AS (json_extract(data,'$.reference')) STORED NOT NULL
);
INSERT INTO g_payments_bank(id,revision,data) SELECT id,revision,data FROM g_payments;
DROP TABLE g_payments;
ALTER TABLE g_payments_bank RENAME TO g_payments;
CREATE UNIQUE INDEX g_payment_receipt_once ON g_payments(invoice_id,reference);
CREATE INDEX g_stripe_allocation_entries ON g_payments(json_extract(data,'$.processorPaymentId')) WHERE json_extract(data,'$.source')='stripe';
CREATE TRIGGER g_immutable_payment BEFORE UPDATE ON g_payments BEGIN SELECT RAISE(ABORT,'immutable_payment'); END;
CREATE TRIGGER g_no_payment_delete BEFORE DELETE ON g_payments BEGIN SELECT RAISE(ABORT,'immutable_payment'); END;
CREATE TRIGGER g_stripe_allocation_insert BEFORE INSERT ON g_payments
WHEN json_extract(NEW.data,'$.source')='stripe' AND NOT EXISTS(
 SELECT 1 FROM g_processorPayments p WHERE p.id=json_extract(NEW.data,'$.processorPaymentId')
 AND json_extract(p.data,'$.invoiceId')=NEW.invoice_id AND json_extract(p.data,'$.currency')=NEW.currency
 AND json_extract(p.data,'$.allocatedMinor')=COALESCE((SELECT SUM(prior.amount_minor) FROM g_payments prior WHERE json_extract(prior.data,'$.processorPaymentId')=p.id),0)+NEW.amount_minor)
BEGIN SELECT RAISE(ABORT,'invalid_stripe_allocation'); END;
CREATE TRIGGER g_correction_issue BEFORE INSERT ON g_invoiceCorrections WHEN NEW.status='issued' AND NOT EXISTS(SELECT 1 FROM g_invoices i WHERE i.id=NEW.invoice_id AND i.currency=NEW.currency
 AND NOT EXISTS(SELECT 1 FROM g_invoiceCorrections v WHERE v.invoice_id=i.id AND v.kind='void' AND v.status='issued')
 AND CASE WHEN NEW.kind='void' THEN NEW.amount_minor=i.total_minor AND NOT EXISTS(SELECT 1 FROM g_payments p WHERE p.invoice_id=i.id) AND NOT EXISTS(SELECT 1 FROM g_invoiceCorrections c WHERE c.invoice_id=i.id AND c.kind<>'void' AND c.status='issued')
  ELSE COALESCE((SELECT SUM(p.amount_minor) FROM g_payments p WHERE p.invoice_id=i.id),0)+COALESCE((SELECT SUM(c.amount_minor) FROM g_invoiceCorrections c WHERE c.invoice_id=i.id AND c.kind<>'void' AND c.status='issued'),0)+NEW.amount_minor<=i.total_minor END)
BEGIN SELECT RAISE(ABORT,'invalid_invoice_correction'); END;
CREATE TRIGGER g_correction_approve BEFORE UPDATE ON g_invoiceCorrections WHEN NEW.status='issued' AND NOT EXISTS(SELECT 1 FROM g_invoices i WHERE i.id=NEW.invoice_id AND i.currency=NEW.currency
 AND NOT EXISTS(SELECT 1 FROM g_invoiceCorrections v WHERE v.invoice_id=i.id AND v.kind='void' AND v.status='issued')
 AND CASE WHEN NEW.kind='void' THEN NEW.amount_minor=i.total_minor AND NOT EXISTS(SELECT 1 FROM g_payments p WHERE p.invoice_id=i.id) AND NOT EXISTS(SELECT 1 FROM g_invoiceCorrections c WHERE c.invoice_id=i.id AND c.kind<>'void' AND c.status='issued')
  ELSE COALESCE((SELECT SUM(p.amount_minor) FROM g_payments p WHERE p.invoice_id=i.id),0)+COALESCE((SELECT SUM(c.amount_minor) FROM g_invoiceCorrections c WHERE c.invoice_id=i.id AND c.kind<>'void' AND c.status='issued'),0)+NEW.amount_minor<=i.total_minor END)
BEGIN SELECT RAISE(ABORT,'invalid_invoice_correction'); END;
CREATE TRIGGER g_payment_allocation BEFORE INSERT ON g_payments
WHEN NOT EXISTS(SELECT 1 FROM g_invoices i WHERE i.id=NEW.invoice_id AND i.engagement_id=NEW.engagement_id AND i.currency=NEW.currency AND json_extract(NEW.data,'$.date')>=json_extract(i.data,'$.issueDate')
 AND NOT EXISTS(SELECT 1 FROM g_invoiceCorrections v WHERE v.invoice_id=i.id AND v.kind='void' AND v.status='issued')
 AND COALESCE((SELECT SUM(p.amount_minor) FROM g_payments p WHERE p.invoice_id=i.id),0)+NEW.amount_minor>=0
 AND COALESCE((SELECT SUM(p.amount_minor) FROM g_payments p WHERE p.invoice_id=i.id),0)+COALESCE((SELECT SUM(c.amount_minor) FROM g_invoiceCorrections c WHERE c.invoice_id=i.id AND c.kind<>'void' AND c.status='issued'),0)+NEW.amount_minor<=i.total_minor)
BEGIN SELECT RAISE(ABORT,'invalid_invoice_payment'); END;
CREATE UNIQUE INDEX g_bank_match_once ON g_payments(json_extract(data,'$.receiptId'))
 WHERE json_extract(data,'$.source')='bank-statement' AND amount_minor>0;
CREATE UNIQUE INDEX g_bank_reversal_once ON g_payments(json_extract(data,'$.reversesPaymentId'))
 WHERE json_extract(data,'$.source')='bank-statement' AND amount_minor<0;
CREATE UNIQUE INDEX g_bank_reversal_reference ON g_payments(reference)
 WHERE json_extract(data,'$.reversesPaymentId') IS NOT NULL;
CREATE TRIGGER g_receipt_allocation BEFORE INSERT ON g_payments
WHEN (json_extract(NEW.data,'$.receiptId') IS NOT NULL OR json_extract(NEW.data,'$.source') IS 'bank-statement')
 AND NOT EXISTS(
 SELECT 1 FROM g_clientReceipts r JOIN g_invoices i ON i.id=NEW.invoice_id
 WHERE r.id=json_extract(NEW.data,'$.receiptId') AND r.client_id=i.client_id AND r.currency=NEW.currency
 AND json_extract(r.data,'$.date')<=json_extract(NEW.data,'$.date')
 AND (json_extract(r.data,'$.source') IS 'bank-statement')=(json_extract(NEW.data,'$.source') IS 'bank-statement')
 AND ((NEW.amount_minor>0 AND r.reference=NEW.reference AND json_extract(NEW.data,'$.reversesPaymentId') IS NULL
       AND COALESCE((SELECT SUM(p.amount_minor) FROM g_payments p WHERE json_extract(p.data,'$.receiptId')=r.id),0)+NEW.amount_minor<=r.amount_minor)
  OR (NEW.amount_minor<0 AND json_extract(NEW.data,'$.source') IS 'bank-statement'
       AND EXISTS(SELECT 1 FROM g_payments p WHERE p.id=json_extract(NEW.data,'$.reversesPaymentId') AND p.invoice_id=i.id
        AND json_extract(p.data,'$.source')='bank-statement' AND json_extract(p.data,'$.receiptId')=r.id
        AND p.amount_minor=-NEW.amount_minor AND json_extract(p.data,'$.date')<=json_extract(NEW.data,'$.date')))))
BEGIN SELECT RAISE(ABORT,'invalid_receipt_allocation'); END;

-- A future reversal frees capacity only from its date onward. Check the affected
-- dated balances when a match, payment or issued credit adds to an invoice.
CREATE VIEW g_invoice_settlement_days AS
 SELECT invoice_id,json_extract(data,'$.date') AS day,amount_minor FROM g_payments
 UNION ALL
 SELECT invoice_id,json_extract(data,'$.date'),amount_minor FROM g_invoiceCorrections WHERE kind<>'void' AND status='issued';
CREATE VIEW g_invoice_settlement_running AS
 SELECT invoice_id,day,SUM(SUM(amount_minor)) OVER (PARTITION BY invoice_id ORDER BY day) AS amount_minor
 FROM g_invoice_settlement_days GROUP BY invoice_id,day;
CREATE TRIGGER g_bank_payment_dates BEFORE INSERT ON g_payments
WHEN NEW.amount_minor>0
 AND (json_extract(NEW.data,'$.source') IS 'bank-statement'
  OR EXISTS(SELECT 1 FROM g_payments p WHERE p.invoice_id=NEW.invoice_id AND p.amount_minor<0 AND json_extract(p.data,'$.source')='bank-statement'))
 AND EXISTS(SELECT 1 FROM g_invoice_settlement_running s JOIN g_invoices i ON i.id=s.invoice_id
  WHERE s.invoice_id=NEW.invoice_id AND (s.day>=json_extract(NEW.data,'$.date') OR s.day=(
   SELECT MAX(day) FROM g_invoice_settlement_days WHERE invoice_id=NEW.invoice_id AND day<json_extract(NEW.data,'$.date'))) AND s.amount_minor+NEW.amount_minor>i.total_minor)
BEGIN SELECT RAISE(ABORT,'invalid_dated_invoice_payment'); END;
CREATE TRIGGER g_bank_credit_dates_insert BEFORE INSERT ON g_invoiceCorrections
WHEN NEW.status='issued' AND NEW.kind<>'void'
 AND EXISTS(SELECT 1 FROM g_payments p WHERE p.invoice_id=NEW.invoice_id AND p.amount_minor<0 AND json_extract(p.data,'$.source')='bank-statement')
 AND EXISTS(SELECT 1 FROM g_invoice_settlement_running s JOIN g_invoices i ON i.id=s.invoice_id
  WHERE s.invoice_id=NEW.invoice_id AND (s.day>=json_extract(NEW.data,'$.date') OR s.day=(
   SELECT MAX(day) FROM g_invoice_settlement_days WHERE invoice_id=NEW.invoice_id AND day<json_extract(NEW.data,'$.date'))) AND s.amount_minor+NEW.amount_minor>i.total_minor)
BEGIN SELECT RAISE(ABORT,'invalid_dated_invoice_credit'); END;
CREATE TRIGGER g_bank_credit_dates_update BEFORE UPDATE ON g_invoiceCorrections
WHEN OLD.status<>'issued' AND NEW.status='issued' AND NEW.kind<>'void'
 AND EXISTS(SELECT 1 FROM g_payments p WHERE p.invoice_id=NEW.invoice_id AND p.amount_minor<0 AND json_extract(p.data,'$.source')='bank-statement')
 AND EXISTS(SELECT 1 FROM g_invoice_settlement_running s JOIN g_invoices i ON i.id=s.invoice_id
  WHERE s.invoice_id=NEW.invoice_id AND (s.day>=json_extract(NEW.data,'$.date') OR s.day=(
   SELECT MAX(day) FROM g_invoice_settlement_days WHERE invoice_id=NEW.invoice_id AND day<json_extract(NEW.data,'$.date'))) AND s.amount_minor+NEW.amount_minor>i.total_minor)
BEGIN SELECT RAISE(ABORT,'invalid_dated_invoice_credit'); END;
