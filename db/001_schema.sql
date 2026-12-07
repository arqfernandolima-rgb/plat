-- Plat - database schema v1 (Postgres 15+ / Supabase)
-- ACC/Forma is the system of record for files, versions, permissions and locks.
-- This database is the system of record for the plan model, lineage, search and renderings.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- enums
create type plan_status      as enum ('draft', 'in_review', 'released', 'retired');
create type product_type     as enum ('single_family', 'townhome', 'paired_villa', 'condo');
create type garage_load      as enum ('front', 'side', 'rear', 'tandem', 'none');
create type swing            as enum ('L', 'R');
create type rendering_status as enum ('queued', 'generated', 'approved', 'rejected');
create type lot_status       as enum ('available', 'sold', 'plans_generated', 'permitted', 'started', 'closed');
create type finding_severity as enum ('info', 'warn', 'fail');
create type finding_status   as enum ('open', 'fixed', 'waived');
create type app_role         as enum ('viewer', 'architect', 'librarian', 'admin');
create type file_role        as enum ('plan_dwg', 'sheets_pdf', 'render_input', 'rendering', 'meta_json', 'other');
create type job_kind         as enum ('extract', 'audit', 'render', 'generate_lot_plan', 'provision_community', 'reconcile');
create type job_status       as enum ('queued', 'running', 'succeeded', 'failed');
create type sync_status      as enum ('in_sync', 'pending', 'drift', 'error');
create type attr_type        as enum ('string', 'date', 'array');   -- ACC custom attribute types

create function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ---------------------------------------------------------------- people
create table app_users (
  id               uuid primary key default gen_random_uuid(),
  autodesk_user_id text not null unique,        -- from the 3-legged token (users/@me)
  email            text,
  name             text,
  created_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------- reference data
create table divisions (
  id             uuid primary key default gen_random_uuid(),
  code           text not null unique,           -- HOU, TPA, CLT
  name           text not null,
  state          text,
  code_confirmed boolean not null default false, -- true once the builder confirms its market code
  created_at     timestamptz not null default now()
);

create table user_roles (                        -- metadata permissions; file permissions stay in ACC
  user_id     uuid not null references app_users(id) on delete cascade,
  role        app_role not null,
  division_id uuid references divisions(id)       -- null = all divisions
);
create unique index user_roles_unique
  on user_roles (user_id, role, coalesce(division_id, '00000000-0000-0000-0000-000000000000'::uuid));

create table collections (
  id          uuid primary key default gen_random_uuid(),
  division_id uuid not null references divisions(id),
  name        text not null,                     -- names mean different things in different divisions
  description text,
  unique (division_id, name)
);

create table archetypes (
  id               text primary key,             -- A1..A8
  name             text not null,
  stories          numeric(2,1) not null,
  lot_width_min_ft numeric(5,1),
  lot_width_max_ft numeric(5,1),
  sf_min           int,
  sf_max           int,
  rules            jsonb not null default '{}'::jsonb
);

create table materials (
  code        text primary key,                  -- BRK-01, the value in the MATL_TAG CODE attribute
  description text not null,                     -- the callout text
  category    text not null check (category in ('roof', 'wall', 'trim', 'opening', 'porch', 'site', 'note')),
  source_url  text,
  active      boolean not null default true
);

-- ---------------------------------------------------------------- ACC file references
create table acc_files (
  id             uuid primary key default gen_random_uuid(),
  hub_id         text not null,
  project_id     text not null,
  folder_urn     text not null,
  item_urn       text not null unique,          -- lineage URN, stable across versions
  version_urn    text not null,                 -- latest version we have seen
  version_number int  not null,
  file_name      text not null,
  role           file_role not null default 'other',
  reserved_by    text,                          -- ACC lock holder (dm.lineage.reserved)
  reserved_at    timestamptz,
  last_seen_at   timestamptz not null default now()
);
create index acc_files_folder on acc_files (project_id, folder_urn);

-- ---------------------------------------------------------------- jobs (Automation API work items, sync runs)
create table jobs (
  id          uuid primary key default gen_random_uuid(),
  kind        job_kind not null,
  status      job_status not null default 'queued',
  workitem_id text,                             -- Automation API work item id, when applicable
  input       jsonb not null default '{}'::jsonb,
  output      jsonb,
  error       text,
  created_by  uuid references app_users(id),
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);
create index jobs_open on jobs (kind, status) where status in ('queued', 'running');

-- ---------------------------------------------------------------- template library
create table templates (
  id                uuid primary key default gen_random_uuid(),
  division_id       uuid not null references divisions(id),
  collection_id     uuid references collections(id),
  archetype_id      text references archetypes(id),
  plan_code         text not null,
  plan_name         text not null,               -- same name can exist in several divisions
  revision          int  not null default 1,
  status            plan_status  not null default 'draft',
  product_type      product_type not null default 'single_family',
  stories           numeric(2,1) not null,
  beds              int  not null,
  beds_max          int,                          -- with options
  baths_full        int  not null,
  baths_half        int  not null default 0,
  garage_bays       int,
  garage_load       garage_load,
  heated_sf         int  not null,
  footprint_w_ft    numeric(6,2),
  footprint_d_ft    numeric(6,2),
  min_lot_width_ft  numeric(5,1),
  foundation        text,
  owner_suite       text,
  next_gen          boolean not null default false,
  flex_room         boolean not null default false,
  plate_height_ft   numeric(4,1),
  roof_pitch        text,
  swings_available  swing[] not null default '{L,R}',
  fingerprint       text,                         -- mirror-invariant geometry signature (duplicate detection)
  revision_of       uuid references templates(id), -- e.g. Harrisburg II -> Harrisburg
  duplicate_of      uuid references templates(id), -- confirmed duplicate across divisions
  public_reference  jsonb,                        -- name, community, sf, url of the public listing
  extra             jsonb not null default '{}'::jsonb,
  dwg_file_id       uuid references acc_files(id),
  search_text       text,                         -- maintained by the app: names, styles, materials, captions
  search_tsv        tsvector generated always as (to_tsvector('english', coalesce(search_text, ''))) stored,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (division_id, plan_code, revision),
  check (beds_max is null or beds_max >= beds)
);
create index templates_filters     on templates (status, stories, beds, baths_full, garage_bays, min_lot_width_ft, heated_sf);
create index templates_search      on templates using gin (search_tsv);
create index templates_name        on templates (lower(plan_name));
create index templates_fingerprint on templates (fingerprint) where fingerprint is not null;
create trigger templates_touch before update on templates for each row execute function touch_updated_at();

create table template_rooms (                     -- mirrors the A-AREA polylines (zone id, type, area)
  template_id uuid not null references templates(id) on delete cascade,
  room_id     text not null,
  name        text not null,
  room_type   text not null,                      -- secondary, owner, living, service, wet, uncond
  level       int  not null default 1,
  w_ft        numeric(6,2),
  d_ft        numeric(6,2),
  area_sf     numeric(8,1) not null,
  primary key (template_id, room_id)
);

create table facades (
  id          uuid primary key default gen_random_uuid(),
  template_id uuid not null references templates(id) on delete cascade,
  label       text not null,                      -- division's native label: P/Q/S, D/E/AI, A/B/C
  style       text not null,                      -- normalized style used by search
  description text,
  layout_name text,                               -- DWG layout that shows this facade
  unique (template_id, label)
);

create table facade_materials (
  facade_id     uuid not null references facades(id) on delete cascade,
  material_code text not null references materials(code),
  primary key (facade_id, material_code)
);

create table template_options (                   -- options stay layer-based for the POC
  id          uuid primary key default gen_random_uuid(),
  template_id uuid not null references templates(id) on delete cascade,
  code        text not null,                      -- OPT-PATIO-EXT
  label       text not null,
  layer_name  text not null,
  sf_delta    int  not null default 0,
  unique (template_id, code)
);

-- ---------------------------------------------------------------- communities, models, lots
create table communities (
  id             uuid primary key default gen_random_uuid(),
  division_id    uuid not null references divisions(id),
  name           text not null,
  city           text,
  state          text,
  acc_hub_id     text,
  acc_project_id text unique,                     -- one ACC project per community
  provisioned_at timestamptz,
  unique (division_id, name)
);

create table community_models (
  id                    uuid primary key default gen_random_uuid(),
  community_id          uuid not null references communities(id) on delete cascade,
  template_id           uuid not null references templates(id),
  source_version_urn    text not null,            -- exact template version it was saved from
  source_version_number int  not null,
  model_name            text not null,
  status                plan_status not null default 'draft',
  heated_sf             int,                      -- re-extracted on save; can drift from the template
  customizations        jsonb not null default '{}'::jsonb,
  dwg_file_id           uuid references acc_files(id),
  created_by            uuid references app_users(id),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (community_id, model_name)
);
create trigger community_models_touch before update on community_models for each row execute function touch_updated_at();

create table lots (
  id             uuid primary key default gen_random_uuid(),
  community_id   uuid not null references communities(id) on delete cascade,
  phase          text not null default '1',
  block          text not null default 'A',
  lot_number     text not null,
  address        text,
  acc_location_id text,                           -- ACC Locations node for RFIs, issues, photos
  status         lot_status not null default 'available',
  sold_at        timestamptz,
  unique (community_id, phase, block, lot_number)
);

create table lot_plans (
  id                    uuid primary key default gen_random_uuid(),
  lot_id                uuid not null unique references lots(id) on delete cascade,
  community_model_id    uuid not null references community_models(id),
  source_version_urn    text not null,
  source_version_number int  not null,
  facade_label          text not null,
  swing                 swing not null,
  options               text[] not null default '{}',
  dwg_file_id           uuid references acc_files(id),
  job_id                uuid references jobs(id),
  created_at            timestamptz not null default now()
);

-- ---------------------------------------------------------------- renderings
create table renderings (
  id                 uuid primary key default gen_random_uuid(),
  facade_id          uuid not null references facades(id) on delete cascade,
  community_model_id uuid references community_models(id) on delete cascade,  -- null = template rendering
  rendering_key      text not null,               -- hash(elevation version + facade + material set)
  status             rendering_status not null default 'queued',
  provider           text,
  prompt             text,
  caption            text,                        -- Claude caption, indexed into search_text
  image_file_id      uuid references acc_files(id),
  job_id             uuid references jobs(id),
  approved_by        uuid references app_users(id),
  approved_at        timestamptz,
  created_at         timestamptz not null default now()
);
create index renderings_key on renderings (rendering_key);
create unique index renderings_one_approved
  on renderings (facade_id, coalesce(community_model_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where status = 'approved';

-- ---------------------------------------------------------------- audit
create table audit_findings (
  id          uuid primary key default gen_random_uuid(),
  job_id      uuid references jobs(id),
  acc_file_id uuid references acc_files(id) on delete cascade,
  template_id uuid references templates(id) on delete cascade,
  rule_code   text not null,                      -- LAYER-UNKNOWN, MATL-LOOSE-TEXT, AREA-MISMATCH, DUP-CANDIDATE...
  severity    finding_severity not null,
  message     text not null,
  details     jsonb not null default '{}'::jsonb,
  status      finding_status not null default 'open',
  created_at  timestamptz not null default now()
);
create index audit_open on audit_findings (template_id, severity) where status = 'open';

-- ---------------------------------------------------------------- ACC custom attribute write-through
create table attribute_map (                      -- which DB fields become ACC custom attributes
  field          text primary key,
  acc_name       text not null unique,
  acc_type       attr_type not null,
  applies_to     text[] not null,                 -- template, community_model, lot_plan
  allowed_values text[],                          -- dropdown values (array type)
  stable_vocab   boolean not null default true,   -- definitions can't be edited via API; volatile vocab stays text
  check (acc_type <> 'array' or allowed_values is not null)
);

create table acc_attribute_definitions (          -- per ACC project, filled by provisioning
  project_id  text not null,
  acc_name    text not null references attribute_map(acc_name),
  acc_attr_id bigint not null,
  primary key (project_id, acc_name)
);

create table attribute_sync (                     -- per file, per attribute: what we wrote vs what ACC has
  acc_file_id uuid not null references acc_files(id) on delete cascade,
  acc_name    text not null references attribute_map(acc_name),
  db_value    text,
  acc_value   text,
  status      sync_status not null default 'pending',
  updated_at  timestamptz not null default now(),
  primary key (acc_file_id, acc_name)
);
create index attribute_sync_attention on attribute_sync (status) where status in ('pending', 'drift', 'error');

create table webhook_events (                     -- idempotency for APS webhooks
  event_id     text primary key,
  hook_event   text not null,                     -- dm.version.added, dm.lineage.reserved, ...
  resource_urn text,
  payload      jsonb not null,
  received_at  timestamptz not null default now(),
  processed_at timestamptz
);

-- ---------------------------------------------------------------- views
create view v_template_cards as                   -- what the library grid and search results render
select t.id, t.plan_code, t.plan_name, d.code as division, c.name as collection, t.archetype_id,
       t.status, t.stories, t.beds, t.beds_max, t.baths_full, t.baths_half, t.garage_bays, t.garage_load,
       t.heated_sf, t.min_lot_width_ft, t.next_gen,
       coalesce(array_agg(distinct f.label) filter (where f.label is not null), '{}') as facade_labels,
       coalesce(array_agg(distinct f.style) filter (where f.style is not null), '{}') as styles,
       coalesce(array_agg(distinct fm.material_code) filter (where fm.material_code is not null), '{}') as materials,
       count(distinct r.id) filter (where r.status = 'approved' and r.community_model_id is null) as approved_renderings
from templates t
join divisions d on d.id = t.division_id
left join collections c on c.id = t.collection_id
left join facades f on f.template_id = t.id
left join facade_materials fm on fm.facade_id = f.id
left join renderings r on r.facade_id = f.id
group by t.id, d.code, c.name;

create view v_stale_community_models as           -- template moved on since the community copied it
select cm.id, cm.model_name, co.name as community, t.plan_name,
       cm.source_version_number, f.version_number as template_version_number
from community_models cm
join communities co on co.id = cm.community_id
join templates t    on t.id = cm.template_id
join acc_files f    on f.id = t.dwg_file_id
where cm.source_version_number < f.version_number;

create view v_stale_lot_plans as                  -- only lots not yet under construction are flagged
select lp.id, l.lot_number, l.status as lot_status, cm.model_name,
       lp.source_version_number, f.version_number as model_version_number
from lot_plans lp
join lots l              on l.id = lp.lot_id
join community_models cm on cm.id = lp.community_model_id
join acc_files f         on f.id = cm.dwg_file_id
where lp.source_version_number < f.version_number
  and l.status not in ('started', 'closed');

create view v_duplicate_candidates as             -- same geometry signature, different template records
select a.id as template_a, b.id as template_b, a.plan_name as name_a, b.plan_name as name_b,
       da.code as division_a, db.code as division_b, a.heated_sf as sf_a, b.heated_sf as sf_b
from templates a
join templates b  on a.fingerprint = b.fingerprint and a.id < b.id
join divisions da on da.id = a.division_id
join divisions db on db.id = b.division_id
where a.fingerprint is not null;

-- Supabase: the backend uses the service role; enable RLS before exposing tables to the browser.
