CREATE TABLE g_client_status_reports (
 id TEXT PRIMARY KEY,
 revision TEXT NOT NULL,
 engagement_id TEXT NOT NULL REFERENCES g_engagements(id),
 client_id TEXT NOT NULL REFERENCES g_clients(id),
 report_date TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version > 0),
 published_at INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 UNIQUE(engagement_id,client_id,report_date,version)
);

CREATE TABLE g_client_status_replies (
 id TEXT PRIMARY KEY,
 revision TEXT NOT NULL,
 report_id TEXT NOT NULL REFERENCES g_client_status_reports(id),
 recipient_id TEXT NOT NULL,
 outcome TEXT NOT NULL CHECK(outcome IN ('acknowledged','comment','question')),
 replied_at INTEGER NOT NULL,
 milestone_id TEXT,
 message TEXT
);
CREATE INDEX g_client_status_replies_report ON g_client_status_replies(report_id,recipient_id);
CREATE UNIQUE INDEX g_client_status_one_acknowledgment ON g_client_status_replies(report_id,recipient_id) WHERE outcome='acknowledged';
