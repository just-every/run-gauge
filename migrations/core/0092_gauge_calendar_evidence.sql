-- Private inbox content is kept outside the shared record and history projections.
CREATE TABLE g_calendar_evidence (
 id TEXT PRIMARY KEY, revision TEXT NOT NULL,
 operator_id TEXT NOT NULL, person_id TEXT NOT NULL REFERENCES g_people(id),
 name TEXT NOT NULL, digest TEXT NOT NULL, created_at INTEGER NOT NULL,
 events TEXT NOT NULL CHECK(json_valid(events)), skipped INTEGER NOT NULL
);
CREATE INDEX g_calendar_evidence_person ON g_calendar_evidence(person_id,operator_id,created_at);
CREATE UNIQUE INDEX g_calendar_evidence_file ON g_calendar_evidence(person_id,operator_id,digest);
