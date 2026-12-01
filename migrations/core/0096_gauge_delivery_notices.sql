-- Portal notices require the exact installation-local invitation they were posted to.
ALTER TABLE g_milestone_review_authority ADD COLUMN portal_invitation_id TEXT;
CREATE INDEX g_milestone_review_portal_recipient ON g_milestone_review_authority(recipient_id,portal_invitation_id);
