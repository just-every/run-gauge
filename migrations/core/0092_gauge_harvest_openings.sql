-- A Harvest invoice is adopted once per original account, even if imported
-- through multiple package namespaces or approved in concurrent requests.
CREATE UNIQUE INDEX g_harvest_opening_once ON g_invoices(
 json_extract(data,'$.harvestOpening.account'), json_extract(data,'$.harvestOpening.invoiceId')
) WHERE json_extract(data,'$.harvestOpening.account') IS NOT NULL;

-- Preserve the completed source provenance and the original finance artifacts
-- while Gauge owns an opening from that namespace.
CREATE TRIGGER g_harvest_opening_keeps_source BEFORE UPDATE OF state ON ik_jobs
WHEN OLD.destination='gauge' AND NEW.state IN ('undoing','rolling_back')
 AND EXISTS(SELECT 1 FROM g_invoices WHERE json_extract(data,'$.harvestOpening.namespace')=OLD.namespace)
BEGIN SELECT RAISE(ABORT,'SOURCE_RETAINED_FOR_HARVEST_OPENING'); END;
