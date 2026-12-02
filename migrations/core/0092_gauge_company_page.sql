CREATE TABLE g_company_page (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 revision TEXT NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data))
);
