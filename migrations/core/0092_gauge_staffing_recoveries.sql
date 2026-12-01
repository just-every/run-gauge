CREATE TABLE g_staffingRecoveries (
 id TEXT PRIMARY KEY,
 revision TEXT NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 booking_id TEXT GENERATED ALWAYS AS (json_extract(data,'$.bookingId')) STORED NOT NULL REFERENCES g_staffing(id),
 status TEXT GENERATED ALWAYS AS (json_extract(data,'$.status')) STORED NOT NULL
   CHECK(status IN ('offered','confirmed','refused','withdrawn','applied'))
);
CREATE UNIQUE INDEX g_staffing_recovery_open ON g_staffingRecoveries(booking_id)
 WHERE status IN ('offered','confirmed');
CREATE INDEX g_staffing_recovery_history ON g_staffingRecoveries(booking_id,status);
CREATE TRIGGER g_staffing_recovery_decided BEFORE UPDATE ON g_staffingRecoveries
 WHEN OLD.status IN ('refused','withdrawn','applied')
 BEGIN SELECT RAISE(ABORT,'immutable_staffing_recovery'); END;
