CREATE TABLE g_timesheet_nudges (
 person_id TEXT NOT NULL REFERENCES g_people(id) ON DELETE CASCADE,
 week_start TEXT NOT NULL,
 first_reminded_at INTEGER NOT NULL,
 PRIMARY KEY (person_id, week_start)
);
