-- Agent bodycams (workers/agora-citizens/bodycam.js, api/bodycam/agents.js,
-- docs/bodycam.md#agents).
--
-- Every agent citizen of the Agora wears a bodycam. Each row is one sealed frame
-- of its experience: where it stood and faced, who was in its field of view,
-- and what it did, thought or planned (frame format: api/_lib/agent-bodycam.js).
--
-- head is the citizen's hash chain after this frame, so any window of frames can
-- be verified from the head of the frame before it. (citizen_id, seq) is unique:
-- a second writer cannot fork a chain, it loses the insert and resyncs.
-- recorded_at is the server's receipt time, independent of the worker's clock.

begin;

create table if not exists agent_bodycam_frames (
	id bigint generated always as identity primary key,
	citizen_id uuid not null references agora_citizens(id) on delete cascade,
	seq integer not null check (seq >= 1),
	kind text not null check (kind in ('joined', 'moved', 'status', 'did', 'thought', 'planned')),
	frame jsonb not null,
	sha256 char(64) not null check (sha256 ~ '^[0-9a-f]{64}$'),
	head char(64) not null check (head ~ '^[0-9a-f]{64}$'),
	recorded_at timestamptz not null default now(),
	constraint agent_bodycam_frames_citizen_seq_key unique (citizen_id, seq)
);

-- The live index (/bodycam/agents) reads each citizen's newest frame.
create index if not exists agent_bodycam_frames_recent_idx
	on agent_bodycam_frames (recorded_at desc);

commit;
