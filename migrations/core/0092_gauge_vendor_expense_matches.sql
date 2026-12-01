-- A match reserves an approved expense once while preserving its original revision.
CREATE TABLE g_vendorExpenseMatches (
 id TEXT PRIMARY KEY REFERENCES g_expenses(id),
 revision TEXT NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data))
);
