CREATE TABLE g_clockify_requests (
  request_key TEXT PRIMARY KEY,
  principal_id TEXT NOT NULL,
  job_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('resume', 'rollback', 'undo')),
  start_fence INTEGER NOT NULL,
  end_fence INTEGER NOT NULL,
  result TEXT CHECK (result IS NULL OR json_valid(result))
);

CREATE UNIQUE INDEX g_clockify_pending_request
  ON g_clockify_requests(job_id) WHERE result IS NULL;

-- Store the original outcome in the same transaction as the native batch.
-- Starting reversal consumes one additional fence for the durable intent.
CREATE TRIGGER g_clockify_request_receipt AFTER UPDATE OF fence ON ik_jobs
WHEN NEW.destination='gauge-clockify' AND NEW.fence>OLD.fence
BEGIN
  UPDATE g_clockify_requests SET result=json_object(
    'id', NEW.id, 'fingerprint', NEW.fingerprint, 'destination', NEW.destination,
    'namespace', NEW.namespace, 'mappingVersion', NEW.mapping_version, 'principalId', NEW.principal_id,
    'state', NEW.state, 'checkpoint', NEW.checkpoint, 'total', NEW.total, 'fence', NEW.fence, 'error', NEW.error
  )
  WHERE job_id=NEW.id AND principal_id=NEW.principal_id AND end_fence=NEW.fence AND result IS NULL;
END;
