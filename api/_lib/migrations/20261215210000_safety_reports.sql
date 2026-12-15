-- Reports and privacy requests from the public form at /report
-- (api/_lib/safety-reports.js). One queue for: intimate images shared without
-- consent (48 hour removal), child safety, illegal content, likeness and
-- impersonation, rule breaking, and privacy requests from people with or
-- without an account.
--
-- No foreign key to users and no account id: a person never needs an account to
-- file, and the row is the record that a legal duty was met, so it must outlive
-- whatever it describes. Closed rows are deleted 24 months after the decision
-- (api/_lib/privacy-retention.js).

create table if not exists safety_reports (
	id            uuid primary key default gen_random_uuid(),
	-- What the reporter keeps to look the report up. Random, never sequential.
	ref           text not null unique,
	kind          text not null
		check (kind in ('intimate_image', 'child_safety', 'illegal', 'likeness', 'rules', 'privacy')),
	-- For kind = 'privacy': what is being asked for.
	request       text
		check (request in ('access', 'delete', 'correct', 'opt_out', 'complaint')),
	urls          text[] not null default '{}',
	details       text not null default '' check (char_length(details) <= 4000),
	contact       text check (char_length(contact) <= 200),
	signed_name   text check (char_length(signed_name) <= 200),
	on_behalf     boolean not null default false,
	good_faith    boolean not null default false,
	country       text check (country ~ '^[A-Z]{2}$'),
	reporter_key  text not null,
	status        text not null default 'open'
		check (status in ('open', 'actioned', 'declined')),
	-- The reason sent to the reporter, in plain words.
	decision      text check (char_length(decision) <= 2000),
	reviewed_by   text,
	reviewed_at   timestamptz,
	due_at        timestamptz not null,
	-- Last time the operator was warned that due_at is close or past.
	warned_at     timestamptz,
	created_at    timestamptz not null default now(),
	check ((kind = 'privacy') = (request is not null)),
	check (kind <> 'intimate_image' or (signed_name is not null and good_faith and contact is not null))
);

create index if not exists safety_reports_open_due on safety_reports (due_at) where status = 'open';
create index if not exists safety_reports_created on safety_reports (created_at desc);
