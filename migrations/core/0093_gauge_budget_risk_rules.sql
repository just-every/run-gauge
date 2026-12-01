CREATE TABLE g_budgetRiskRules(
 id TEXT PRIMARY KEY,
 revision TEXT NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 engagement_id TEXT GENERATED ALWAYS AS (json_extract(data,'$.engagementId')) STORED NOT NULL UNIQUE REFERENCES g_engagements(id)
);
CREATE TABLE g_budget_risk_authority(
 rule_id TEXT PRIMARY KEY REFERENCES g_budgetRiskRules(id),
 revision TEXT NOT NULL,
 operator_id TEXT NOT NULL REFERENCES oa_operators(id),
 operator_version INTEGER NOT NULL
);
CREATE UNIQUE INDEX g_budget_risk_case_once ON g_operationalCases(
 json_extract(data,'$.budgetRisk.ruleId'), json_extract(data,'$.source.revision')
) WHERE json_extract(data,'$.budgetRisk.ruleId') IS NOT NULL;
