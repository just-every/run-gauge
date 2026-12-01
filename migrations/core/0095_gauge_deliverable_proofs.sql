CREATE TABLE g_deliverableProofs (
 id TEXT PRIMARY KEY REFERENCES g_milestones(id),
 revision TEXT NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data))
);
CREATE INDEX g_deliverable_proof_engagement ON g_deliverableProofs(json_extract(data,'$.engagementId'));
CREATE TABLE g_deliverable_proof_images (
 id TEXT PRIMARY KEY,
 proof_id TEXT NOT NULL REFERENCES g_deliverableProofs(id),
 bytes BLOB NOT NULL CHECK(length(bytes) BETWEEN 1 AND 524288)
);
