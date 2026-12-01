-- The daily ledger includes all events on the effective day. A bank return
-- frees capacity on that day, even if the invoice was paid the prior day.
DROP TRIGGER g_bank_payment_dates;
DROP TRIGGER g_bank_credit_dates_insert;
DROP TRIGGER g_bank_credit_dates_update;

CREATE TRIGGER g_bank_payment_dates BEFORE INSERT ON g_payments
WHEN NEW.amount_minor>0
 AND (json_extract(NEW.data,'$.source') IS 'bank-statement'
  OR EXISTS(SELECT 1 FROM g_payments p WHERE p.invoice_id=NEW.invoice_id AND p.amount_minor<0 AND json_extract(p.data,'$.source')='bank-statement'))
 AND EXISTS(SELECT 1 FROM g_invoice_settlement_running s JOIN g_invoices i ON i.id=s.invoice_id
  WHERE s.invoice_id=NEW.invoice_id AND (s.day>=json_extract(NEW.data,'$.date') OR s.day=(
   SELECT MAX(day) FROM g_invoice_settlement_days WHERE invoice_id=NEW.invoice_id AND day<=json_extract(NEW.data,'$.date'))) AND s.amount_minor+NEW.amount_minor>i.total_minor)
BEGIN SELECT RAISE(ABORT,'invalid_dated_invoice_payment'); END;

CREATE TRIGGER g_bank_credit_dates_insert BEFORE INSERT ON g_invoiceCorrections
WHEN NEW.status='issued' AND NEW.kind<>'void'
 AND EXISTS(SELECT 1 FROM g_payments p WHERE p.invoice_id=NEW.invoice_id AND p.amount_minor<0 AND json_extract(p.data,'$.source')='bank-statement')
 AND EXISTS(SELECT 1 FROM g_invoice_settlement_running s JOIN g_invoices i ON i.id=s.invoice_id
  WHERE s.invoice_id=NEW.invoice_id AND (s.day>=json_extract(NEW.data,'$.date') OR s.day=(
   SELECT MAX(day) FROM g_invoice_settlement_days WHERE invoice_id=NEW.invoice_id AND day<=json_extract(NEW.data,'$.date'))) AND s.amount_minor+NEW.amount_minor>i.total_minor)
BEGIN SELECT RAISE(ABORT,'invalid_dated_invoice_credit'); END;

CREATE TRIGGER g_bank_credit_dates_update BEFORE UPDATE ON g_invoiceCorrections
WHEN OLD.status<>'issued' AND NEW.status='issued' AND NEW.kind<>'void'
 AND EXISTS(SELECT 1 FROM g_payments p WHERE p.invoice_id=NEW.invoice_id AND p.amount_minor<0 AND json_extract(p.data,'$.source')='bank-statement')
 AND EXISTS(SELECT 1 FROM g_invoice_settlement_running s JOIN g_invoices i ON i.id=s.invoice_id
  WHERE s.invoice_id=NEW.invoice_id AND (s.day>=json_extract(NEW.data,'$.date') OR s.day=(
   SELECT MAX(day) FROM g_invoice_settlement_days WHERE invoice_id=NEW.invoice_id AND day<=json_extract(NEW.data,'$.date'))) AND s.amount_minor+NEW.amount_minor>i.total_minor)
BEGIN SELECT RAISE(ABORT,'invalid_dated_invoice_credit'); END;
