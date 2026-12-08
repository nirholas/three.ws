-- An owner-chosen name for a Forge model (forge-hardening order 144).
--
-- A model is named after the prompt it was made from until its maker renames it
-- from /mine or its model page. null means "never renamed": every reader falls
-- back to the prompt-derived name, so rows written before this column need no
-- backfill, and clearing the name (PATCH { title: "" }) restores the default.
-- api/_lib/creation-title.js normalizes the text before it is stored; the check
-- is the last line of defence against an empty or oversized value.

alter table forge_creations add column if not exists title text;

alter table forge_creations drop constraint if exists forge_creations_title_len;
alter table forge_creations add constraint forge_creations_title_len
	check (title is null or char_length(title) between 1 and 120);
