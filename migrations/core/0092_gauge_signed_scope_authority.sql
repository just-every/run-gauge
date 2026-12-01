-- A restored proposal can be released again, but its prior reviews remain evidence.
ALTER TABLE g_commercial_proposal_authority ADD COLUMN scope_context TEXT;
UPDATE g_commercial_proposal_authority SET scope_context=lower(hex(randomblob(16)));
