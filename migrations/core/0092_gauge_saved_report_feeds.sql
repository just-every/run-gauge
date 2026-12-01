-- Feed credentials are installation authority and are excluded from business archives.
CREATE TABLE g_saved_report_feeds (
  id TEXT PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE CHECK(length(hash)=64),
  label TEXT NOT NULL,
  report_id TEXT NOT NULL,
  report_revision TEXT NOT NULL,
  operator_id TEXT NOT NULL,
  operator_version INTEGER NOT NULL,
  grant_version INTEGER,
  issued_by TEXT NOT NULL,
  issuer_version INTEGER NOT NULL,
  issued_at INTEGER NOT NULL,
  revoked_at INTEGER
);
