-- /withdraw: a consumer's withdrawal from a purchase, in the same queue as
-- /report (api/_lib/safety-reports.js). EU Directive 2011/83 Art. 11a has
-- required an online withdrawal function since 19 June 2026.
--
-- Widens the kind check only. Safe to run twice.

alter table safety_reports drop constraint if exists safety_reports_kind_check;
alter table safety_reports add constraint safety_reports_kind_check
	check (kind in ('intimate_image', 'child_safety', 'illegal', 'likeness', 'rules', 'privacy', 'withdrawal'));
