-- Business evidence, keyed to the project invitation. Live project authority
-- is still required and is excluded from installation archives.
CREATE TABLE g_scopeReviews (
  id TEXT PRIMARY KEY,
  revision TEXT NOT NULL,
  data TEXT NOT NULL CHECK(json_valid(data))
);

-- Bind previously released change reviews to an existing eligible invitation.
-- Releases without one need a fresh owner release.
ALTER TABLE g_change_review_authority ADD COLUMN portal_id TEXT;
UPDATE g_change_review_authority AS change
SET portal_id=(
  SELECT portal.id FROM g_client_portal_authority portal
  JOIN g_projectScenarios scenario ON scenario.id=change.change_id
  JOIN g_engagements project ON project.id=portal.engagement_id
  JOIN oa_operators issuer ON issuer.id=portal.owner_id
  WHERE portal.recipient_id=change.recipient_id AND portal.contact=change.contact
    AND portal.engagement_id=json_extract(scenario.data,'$.engagementId')
    AND portal.client_id=json_extract(project.data,'$.clientId')
    AND portal.client_role='sponsor' AND portal.review_enabled=1
    AND portal.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER)
    AND issuer.status='active' AND issuer.role='owner' AND issuer.version=portal.owner_version
);
