CREATE TABLE g_retainerOverageReviews (
 id TEXT PRIMARY KEY,
 revision TEXT NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 period_id TEXT GENERATED ALWAYS AS (json_extract(data,'$.periodId')) STORED NOT NULL UNIQUE REFERENCES g_retainerPeriods(id)
);
