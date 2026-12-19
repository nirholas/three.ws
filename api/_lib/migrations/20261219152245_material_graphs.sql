begin;

-- Scene Studio material library (work order 038, roadmap row R4)
-- ===============================================================
-- The Nodes tab in Scene Studio builds TSL material graphs (typed node graphs
-- that compile to a three.js MeshStandardNodeMaterial; the document format is
-- src/scene-studio/tsl-graph-schema.js). This table is each signed-in user's
-- library of saved graphs: a name, tags, the graph document itself and a small
-- preview thumbnail rendered from the tab's live preview sphere. Read and
-- written only by api/material-library.js through
-- api/_lib/material-graph-store.js, always scoped to the owner.
--
-- The existing material_restyles table records GLB outputs of Material Studio
-- (a URL per restyled model); a graph document is a different thing (an
-- editable recipe, not a baked model), so it gets its own table.

create table if not exists material_graphs (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references users(id) on delete cascade,
    name text not null check (char_length(name) between 1 and 80),
    tags text[] not null default '{}',
    graph jsonb not null,
    thumbnail text check (thumbnail is null or char_length(thumbnail) <= 120000),
    node_count integer not null default 0,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- The library panel lists one user's materials, most recently edited first.
create index if not exists material_graphs_user_updated
    on material_graphs (user_id, updated_at desc);

comment on table material_graphs is
    'Scene Studio material library: one saved TSL material graph per row, owned '
    'by user_id. graph is a version-2 graph document (src/scene-studio/tsl-graph-schema.js); '
    'thumbnail is a small data: URL rendered from the Nodes tab preview.';

commit;
