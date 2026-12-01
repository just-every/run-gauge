-- Keep a carried-forward review only when the audited invitation predates the
-- release and the reviewed project revision belongs to that invitation's client.
UPDATE g_change_review_authority AS authority
SET portal_id=NULL
WHERE authority.portal_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM g_projectScenarios scenario
  JOIN g_client_portal_authority portal
    ON portal.id=authority.portal_id
    AND portal.engagement_id=json_extract(scenario.data,'$.engagementId')
  JOIN g_audit invitation ON invitation.kind='engagements'
    AND invitation.record_id=portal.engagement_id AND invitation.action='client:invite-project'
    AND json_extract(invitation.data,'$.id')=portal.id
  JOIN g_audit release ON release.kind='projectScenarios'
    AND release.record_id=scenario.id AND release.action='change:release-review'
    AND json_extract(release.data,'$.clientReview.id')=authority.review_id
    AND release.seq>invitation.seq
  JOIN json_each(scenario.data,'$.changes') alternative
    ON json_extract(alternative.value,'$.type')='scope'
    AND json_extract(alternative.value,'$.id')=portal.engagement_id
  WHERE scenario.id=authority.change_id AND (
    EXISTS (
      SELECT 1 FROM g_engagements project WHERE project.id=portal.engagement_id
        AND project.revision=json_extract(alternative.value,'$.revision')
        AND json_extract(project.data,'$.clientId')=portal.client_id
    ) OR EXISTS (
      SELECT 1 FROM g_history project WHERE project.kind='engagements'
        AND project.record_id=portal.engagement_id AND project.revision=json_extract(alternative.value,'$.revision')
        AND json_extract(project.data,'$.clientId')=portal.client_id
    )
  )
);
