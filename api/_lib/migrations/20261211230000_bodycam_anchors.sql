-- Bodycam chain-head receipts (api/bodycam/anchor.js, docs/bodycam.md).
--
-- A recording in the walk world or on any page seals its footage with a SHA-256
-- hash chain in the browser and posts the running head here every 15 seconds
-- and once more when it stops. Each row is the server's receipt that it saw that
-- head, covering that many chunks, at received_at. The footage itself never
-- reaches three.ws: a head is 32 bytes and reveals nothing about the video.
--
-- head is unique: the same head can only describe the same bytes, so a repeat
-- post returns the original receipt and its original time.

begin;

create table if not exists bodycam_anchors (
	id bigint generated always as identity primary key,
	recording_id text not null check (recording_id ~ '^bc_[0-9a-z]{6,12}[0-9a-f]{12}$'),
	head char(64) not null check (head ~ '^[0-9a-f]{64}$'),
	chunks integer not null check (chunks >= 0 and chunks <= 7200),
	bytes bigint not null check (bytes >= 0),
	unit text not null check (char_length(unit) <= 40),
	source text not null check (source in ('world', 'site')),
	started_at timestamptz not null,
	final boolean not null default false,
	received_at timestamptz not null default now(),
	constraint bodycam_anchors_head_key unique (head)
);

create index if not exists bodycam_anchors_recording_idx
	on bodycam_anchors (recording_id, chunks);

commit;
