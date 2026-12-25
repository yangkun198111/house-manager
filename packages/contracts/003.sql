ALTER TABLE workspace_members ADD COLUMN rights TEXT NOT NULL DEFAULT '[]';
-- Preserve capabilities of existing accounts. New custom memberships default to view only.
UPDATE workspace_members SET rights='["houses","lease","collect","checkout","repairs","trash","export"]';
