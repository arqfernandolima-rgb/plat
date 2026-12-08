-- Plat app areas: community directory, activity feed, library health (completeness, duplicates, review
-- decisions), and the cost model (quantity takeoff x regional unit costs). Builder-neutral. Run after 005_rls.sql;
-- safe to re-run (everything is "if not exists" or "create or replace").

-- ---------------------------------------------------------------- communities: directory fields
alter table communities add column if not exists slug        text generated always as
                                                 (trim(both '-' from lower(regexp_replace(name, '[^A-Za-z0-9]+', '-', 'g')))) stored;
alter table communities add column if not exists metro       text;
alter table communities add column if not exists source      text not null default 'plat'
                                                 check (source in ('plat', 'public_listing', 'sample'));
alter table communities add column if not exists listing_url text;      -- the builder's public community page
alter table communities add column if not exists status      text not null default 'active'
                                                 check (status in ('planned', 'active', 'closed_out'));
alter table communities add column if not exists code        text;      -- short code used in file names (GMAG)
alter table communities add column if not exists created_at  timestamptz not null default now();
alter table community_models add column if not exists collection  text;  -- the builder's collection name there
alter table community_models add column if not exists listing_url text;  -- public plan page in that community

-- ---------------------------------------------------------------- activity feed
create table if not exists activity (
  id           uuid primary key default gen_random_uuid(),
  at           timestamptz not null default now(),
  kind         text not null,          -- plan_added, plan_revised, plan_submitted, plan_released, community_added,
                                       -- models_adopted, lot_sold, lot_plan_generated, audit_run, review_decided
  title        text not null,
  detail       text,
  template_id  uuid references templates(id) on delete cascade,
  community_id uuid references communities(id) on delete cascade,
  actor        text,
  href         text
);
create index if not exists activity_at on activity (at desc);

-- ---------------------------------------------------------------- library health
-- One row per check per plan, written by the audit job. A plan's completeness score is the sum of earned points
-- (100 in all): drawings 30, drawing standard 25, metadata 20, renderings 15, cost 10.
create table if not exists plan_checks (
  template_id uuid not null references templates(id) on delete cascade,
  code        text not null,                    -- DRW-PLANS, STD-LAYERS, META-ATTRS, REND-FACADES, COST-TAKEOFF ...
  area        text not null check (area in ('drawings', 'standard', 'metadata', 'renderings', 'cost')),
  label       text not null,                    -- what is checked, in plain words
  points      numeric(5,1) not null,
  earned      numeric(5,1) not null,
  detail      text,                             -- what is missing when earned < points
  checked_at  timestamptz not null default now(),
  primary key (template_id, code),
  check (earned >= 0 and earned <= points)
);

-- Pairwise similarity, 0..1, from footprint, heated area, program, rooms, front elevations and materials.
create table if not exists plan_similarity (
  template_a uuid not null references templates(id) on delete cascade,
  template_b uuid not null references templates(id) on delete cascade,
  score      numeric(4,3) not null,
  parts      jsonb not null default '{}'::jsonb, -- per-component similarity
  primary key (template_a, template_b),
  check (template_a < template_b)
);

do $$ begin
  create type review_decision as enum ('complete', 'keep_both', 'merge', 'retire');
exception when duplicate_object then null; end $$;

create table if not exists review_decisions (
  id                uuid primary key default gen_random_uuid(),
  template_id       uuid not null references templates(id) on delete cascade,
  other_template_id uuid references templates(id) on delete set null,
  decision          review_decision not null,
  note              text,
  decided_by        text,
  decided_at        timestamptz not null default now()
);

create table if not exists plan_tasks (                 -- what "complete" turns the missing checks into
  id          uuid primary key default gen_random_uuid(),
  template_id uuid not null references templates(id) on delete cascade,
  check_code  text,
  label       text not null,
  owner       text,
  due         date,
  status      text not null default 'open' check (status in ('open', 'done')),
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------- cost model
create table if not exists cost_items (
  code        text primary key,                 -- SLAB, FRAME-EXT, CLAD-BRICK, ROOF-SHINGLE ...
  description text not null,
  unit        text not null,                    -- sf, lf, ea, sq (roofing square)
  category    text not null,                    -- sitework, structure, envelope, openings, interiors, systems
  sort        int  not null default 0
);
create table if not exists unit_costs (            -- installed cost per unit, low and high, per division
  division_id uuid not null references divisions(id) on delete cascade,
  item_code   text not null references cost_items(code) on delete cascade,
  low         numeric(10,2) not null,
  high        numeric(10,2) not null,
  basis       text not null default 'simulated',  -- simulated until a builder's estimating data replaces it
  primary key (division_id, item_code),
  check (high >= low)
);
create table if not exists template_quantities (   -- the takeoff; facade_label '' = every facade, option '' = base
  template_id  uuid not null references templates(id) on delete cascade,
  facade_label text not null default '',
  option_code  text not null default '',
  item_code    text not null references cost_items(code) on delete cascade,
  qty          numeric(12,2) not null,
  primary key (template_id, facade_label, option_code, item_code)
);

create or replace view v_cost_parts as             -- low/high per template, facade and option at its division's prices
select q.template_id, q.facade_label, q.option_code,
       sum(q.qty * u.low) as low, sum(q.qty * u.high) as high
from template_quantities q
join templates t  on t.id = q.template_id
join unit_costs u on u.division_id = t.division_id and u.item_code = q.item_code
group by q.template_id, q.facade_label, q.option_code;

create or replace view v_plan_health as
with areas as (
  select template_id, area, sum(points) as points, sum(earned) as earned, max(checked_at) as checked_at
  from plan_checks group by template_id, area
)
select a.template_id,
       round(sum(a.earned))::int as score,
       case when sum(a.earned) >= 85 then 'complete' when sum(a.earned) >= 60 then 'gaps' else 'incomplete' end as band,
       jsonb_agg(jsonb_build_object('area', a.area, 'points', a.points, 'earned', a.earned)
                 order by array_position(array['drawings', 'standard', 'metadata', 'renderings', 'cost'], a.area)) as areas,
       (select coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'area', c.area, 'label', c.label,
                                                     'missing', c.points - c.earned, 'detail', c.detail)
                                  order by c.points - c.earned desc), '[]'::jsonb)
          from plan_checks c where c.template_id = a.template_id and c.earned < c.points) as missing,
       max(a.checked_at) as checked_at
from areas a
group by a.template_id;

-- ---------------------------------------------------------------- read models for the web app
-- v_library: the library document per plan, now with where it is used, its health, cost and similar plans.
create or replace view v_library as
select t.id, t.plan_code, t.plan_name, t.status,
  jsonb_build_object(
    'id', t.id,
    'plan_code', t.plan_code,
    'plan_name', t.plan_name,
    'revision', t.revision,
    'status', t.status,
    'updated_at', t.updated_at,
    'division', jsonb_build_object('code', d.code, 'name', d.name, 'state', d.state),
    'collection', c.name,
    'archetype', t.archetype_id,
    'archetype_name', a.name,
    'product_type', t.product_type,
    'stories', t.stories,
    'beds', t.beds,
    'beds_max', t.beds_max,
    'baths_full', t.baths_full,
    'baths_half', t.baths_half,
    'garage_bays', t.garage_bays,
    'garage_load', t.garage_load,
    'heated_sf', t.heated_sf,
    'footprint_ft', jsonb_build_object('w', t.footprint_w_ft, 'd', t.footprint_d_ft),
    'min_lot_width_ft', t.min_lot_width_ft,
    'foundation', t.foundation,
    'owner_suite', t.owner_suite,
    'next_gen', t.next_gen,
    'flex_room', t.flex_room,
    'plate_height_ft', t.plate_height_ft,
    'roof_pitch', t.roof_pitch,
    'swings', t.swings_available,
    'public_reference', t.public_reference,
    'search_text', t.search_text,
    'legacy', coalesce((t.extra->>'legacy')::boolean, false),
    'revision_of', (select r.plan_code from templates r where r.id = t.revision_of),
    'rooms', (select coalesce(jsonb_agg(jsonb_build_object(
                 'id', r.room_id, 'name', r.name, 'type', r.room_type, 'level', r.level,
                 'w_ft', r.w_ft, 'd_ft', r.d_ft, 'area_sf', r.area_sf) order by r.level, r.area_sf desc), '[]'::jsonb)
              from template_rooms r where r.template_id = t.id),
    'facades', (select coalesce(jsonb_agg(jsonb_build_object(
                   'label', f.label, 'style', f.style, 'description', f.description,
                   'materials', (select coalesce(jsonb_agg(jsonb_build_object(
                                    'code', m.code, 'description', m.description, 'category', m.category)
                                    order by m.code), '[]'::jsonb)
                                 from facade_materials fm join materials m on m.code = fm.material_code
                                 where fm.facade_id = f.id)) order by f.label), '[]'::jsonb)
                from facades f where f.template_id = t.id),
    'options', (select coalesce(jsonb_agg(jsonb_build_object(
                   'code', o.code, 'label', o.label, 'layer', o.layer_name, 'sf_delta', o.sf_delta) order by o.code), '[]'::jsonb)
                from template_options o where o.template_id = t.id),
    'usage', (select coalesce(jsonb_agg(jsonb_build_object(
                 'community', co.name, 'slug', co.slug, 'city', co.city, 'state', co.state, 'metro', co.metro,
                 'source', co.source, 'collection', cm.collection, 'url', cm.listing_url,
                 'acc', co.acc_project_id is not null,
                 'lots', (select count(*) from lot_plans lp where lp.community_model_id = cm.id))
                 order by co.source = 'plat' desc, co.state, co.name), '[]'::jsonb)
              from community_models cm join communities co on co.id = cm.community_id
              where cm.template_id = t.id),
    'health', (select jsonb_build_object('score', h.score, 'band', h.band, 'areas', h.areas, 'missing', h.missing,
                                         'checked_at', h.checked_at)
               from v_plan_health h where h.template_id = t.id),
    'findings', (select coalesce(jsonb_agg(jsonb_build_object(
                    'rule', af.rule_code, 'severity', af.severity, 'message', af.message, 'details', af.details,
                    'created_at', af.created_at) order by af.severity desc, af.created_at), '[]'::jsonb)
                 from audit_findings af where af.template_id = t.id and af.status = 'open'),
    'decisions', (select coalesce(jsonb_agg(jsonb_build_object(
                     'decision', rd.decision, 'note', rd.note, 'by', rd.decided_by, 'at', rd.decided_at,
                     'other', (select o.plan_code || ' ' || o.plan_name from templates o where o.id = rd.other_template_id))
                     order by rd.decided_at desc), '[]'::jsonb)
                  from review_decisions rd where rd.template_id = t.id or rd.other_template_id = t.id),
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object('label', pt.label, 'owner', pt.owner, 'due', pt.due,
                                                           'status', pt.status) order by pt.status, pt.due), '[]'::jsonb)
              from plan_tasks pt where pt.template_id = t.id),
    'similar', (select coalesce(jsonb_agg(x.j order by x.rank desc), '[]'::jsonb) from (
                  select jsonb_build_object('code', o.plan_code, 'name', o.plan_name, 'division', od.code,
                                            'score', s.score, 'parts', s.parts) as j,
                         greatest((s.parts->>'plan')::numeric, (s.parts->>'elevation')::numeric) as rank
                  from plan_similarity s
                  join templates o on o.id = case when s.template_a = t.id then s.template_b else s.template_a end
                  join divisions od on od.id = o.division_id
                  where (s.template_a = t.id or s.template_b = t.id) and o.status <> 'retired'
                    and greatest((s.parts->>'plan')::numeric, (s.parts->>'elevation')::numeric) >= 0.6
                  order by greatest((s.parts->>'plan')::numeric, (s.parts->>'elevation')::numeric) desc limit 5) x),
    'cost', (select jsonb_build_object(
               'basis', d.name,
               'facades', coalesce((select jsonb_agg(jsonb_build_object(
                             'label', f.facade_label, 'low', round(b.low + f.low), 'high', round(b.high + f.high))
                             order by f.facade_label)
                           from v_cost_parts f where f.template_id = t.id and f.option_code = '' and f.facade_label <> ''),
                           '[]'::jsonb),
               'options', coalesce((select jsonb_agg(jsonb_build_object(
                             'code', o.option_code, 'low', round(o.low), 'high', round(o.high)) order by o.option_code)
                           from v_cost_parts o where o.template_id = t.id and o.option_code <> ''), '[]'::jsonb),
               'unit_costs', (select coalesce(min(u.basis), 'simulated') from unit_costs u where u.division_id = t.division_id),
               'lines', (select coalesce(jsonb_agg(jsonb_build_object(
                            'item', qy.item_code, 'description', ci.description, 'unit', ci.unit, 'category', ci.category,
                            'facade', qy.facade_label, 'option', qy.option_code, 'qty', qy.qty, 'low', u.low, 'high', u.high)
                            order by ci.sort, qy.facade_label, qy.option_code), '[]'::jsonb)
                         from template_quantities qy
                         join cost_items ci on ci.code = qy.item_code
                         join unit_costs u on u.item_code = qy.item_code and u.division_id = t.division_id
                         where qy.template_id = t.id))
             from v_cost_parts b where b.template_id = t.id and b.facade_label = '' and b.option_code = '')
  ) as doc
from templates t
join divisions d on d.id = t.division_id
left join collections c on c.id = t.collection_id
left join archetypes a on a.id = t.archetype_id;

-- v_communities: one document per community with its models and (for communities Plat manages) its lots.
create or replace view v_communities as
select co.id, co.slug, co.name, co.source,
  jsonb_build_object(
    'id', co.id, 'slug', co.slug, 'name', co.name, 'code', co.code, 'city', co.city, 'state', co.state,
    'metro', co.metro, 'source', co.source, 'status', co.status, 'listing_url', co.listing_url,
    'division', jsonb_build_object('code', d.code, 'name', d.name),
    'acc_project_id', co.acc_project_id, 'provisioned_at', co.provisioned_at, 'created_at', co.created_at,
    'models', (select coalesce(jsonb_agg(jsonb_build_object(
                  'plan_code', t.plan_code, 'plan_name', t.plan_name, 'model_name', cm.model_name,
                  'collection', cm.collection, 'status', cm.status, 'url', cm.listing_url,
                  'source_version', cm.source_version_number, 'template_revision', t.revision,
                  'adopted', cm.created_at, 'heated_sf', coalesce(cm.heated_sf, t.heated_sf), 'beds', t.beds,
                  'stories', t.stories, 'template_status', t.status,
                  'lots', (select count(*) from lot_plans lp where lp.community_model_id = cm.id))
                  order by t.plan_code), '[]'::jsonb)
               from community_models cm join templates t on t.id = cm.template_id where cm.community_id = co.id),
    'lots', (select coalesce(jsonb_agg(jsonb_build_object(
                'phase', l.phase, 'block', l.block, 'lot', l.lot_number, 'address', l.address, 'status', l.status,
                'sold_at', l.sold_at, 'plan_code', t.plan_code, 'plan_name', t.plan_name, 'facade', lp.facade_label,
                'swing', lp.swing, 'options', lp.options, 'generated_at', lp.created_at)
                order by l.phase, l.block, l.lot_number), '[]'::jsonb)
             from lots l
             left join lot_plans lp on lp.lot_id = l.id
             left join community_models cm on cm.id = lp.community_model_id
             left join templates t on t.id = cm.template_id
             where l.community_id = co.id)
  ) as doc
from communities co
join divisions d on d.id = co.division_id;

create or replace view v_activity as
select a.id, a.at, a.kind, a.title, a.detail, a.actor, a.href,
       t.plan_code, t.plan_name, co.slug as community_slug, co.name as community
from activity a
left join templates t    on t.id = a.template_id
left join communities co on co.id = a.community_id;

-- ---------------------------------------------------------------- review decisions
-- The only write path the web app uses, called with the server's secret key (service role). It runs as the caller
-- (security invoker), so row level security keeps the publishable key out; the role check says so explicitly.
-- p_plan_code is the plan the decision is about; for merge it is the plan that stays and p_other_code is retired.
create or replace function review_decide(p_plan_code text, p_decision review_decision, p_other_code text default null,
                                         p_note text default null, p_actor text default null)
returns jsonb language plpgsql set search_path = public as $$
declare
  t record; o_id uuid; o_code text; o_name text; n_tasks int := 0; n_moved int := 0; n_findings int := 0; v_title text;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', 'service_role') <> 'service_role' then
    raise exception 'Review decisions need the service role';
  end if;
  select * into t from templates where plan_code = p_plan_code and status <> 'retired' order by revision desc limit 1;
  if t.id is null then raise exception 'No active plan %', p_plan_code; end if;
  if p_other_code is not null then
    select id, plan_code, plan_name into o_id, o_code, o_name from templates
    where plan_code = p_other_code and status <> 'retired' order by revision desc limit 1;
    if o_id is null then raise exception 'No active plan %', p_other_code; end if;
  end if;
  if p_decision = 'merge' and o_id is null then raise exception 'Merge needs the plan to retire'; end if;

  insert into review_decisions (template_id, other_template_id, decision, note, decided_by)
  values (t.id, o_id, p_decision, p_note, p_actor);

  if p_decision = 'complete' then
    insert into plan_tasks (template_id, check_code, label, owner, due)
    select t.id, c.code, c.label || coalesce(': ' || c.detail, ''), p_actor, current_date + 14
    from plan_checks c
    where c.template_id = t.id and c.earned < c.points and c.area <> 'renderings'
      and not exists (select 1 from plan_tasks x where x.template_id = t.id and x.check_code = c.code and x.status = 'open');
    get diagnostics n_tasks = row_count;
    v_title := format('%s %s: completing (%s tasks)', t.plan_code, t.plan_name, n_tasks);
  elsif p_decision = 'keep_both' then
    update audit_findings set status = 'waived'
    where status = 'open' and rule_code in ('DUP-CANDIDATE', 'ELEV-LOOKALIKE')
      and ((template_id = t.id and details->>'other_code' = o_code)
        or (template_id = o_id and details->>'other_code' = t.plan_code));
    get diagnostics n_findings = row_count;
    v_title := format('%s %s and %s %s: kept both', t.plan_code, t.plan_name, o_code, o_name);
  elsif p_decision = 'merge' then
    update templates set status = 'retired', duplicate_of = t.id where id = o_id;
    update community_models cm set template_id = t.id
    where cm.template_id = o_id
      and not exists (select 1 from community_models x where x.community_id = cm.community_id and x.template_id = t.id);
    get diagnostics n_moved = row_count;
    update audit_findings set status = 'fixed'
    where status = 'open' and rule_code in ('DUP-CANDIDATE', 'ELEV-LOOKALIKE')
      and (template_id = o_id or details->>'other_code' = o_code);   -- every pair the retired plan was part of
    v_title := format('%s %s merged into %s %s', o_code, o_name, t.plan_code, t.plan_name);
  elsif p_decision = 'retire' then
    update templates set status = 'retired' where id = t.id;
    update audit_findings set status = 'fixed'
    where status = 'open' and (template_id = t.id
      or (rule_code in ('DUP-CANDIDATE', 'ELEV-LOOKALIKE') and details->>'other_code' = t.plan_code));
    get diagnostics n_findings = row_count;
    select count(*) into n_moved from community_models where template_id = t.id;
    v_title := format('%s %s retired', t.plan_code, t.plan_name);
  end if;

  insert into activity (kind, title, detail, template_id, actor, href)
  values ('review_decided', v_title, p_note, t.id, p_actor, '/plans/' || t.plan_code);
  return jsonb_build_object('decision', p_decision, 'plan', t.plan_code, 'other', o_code, 'tasks', n_tasks,
                            'models_moved', n_moved, 'findings', n_findings);
end $$;

-- ---------------------------------------------------------------- row level security for the new data
do $$
declare t text;
begin
  foreach t in array array['activity', 'plan_checks', 'plan_similarity', 'review_decisions', 'plan_tasks',
                           'cost_items', 'unit_costs', 'template_quantities'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
alter view v_cost_parts   set (security_invoker = true);
alter view v_plan_health  set (security_invoker = true);
alter view v_library      set (security_invoker = true);
alter view v_communities  set (security_invoker = true);
alter view v_activity     set (security_invoker = true);

do $$
declare t text;
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    return;
  end if;
  -- The demo's community, lot and health data is readable like the catalog (read only). Jobs, users, ACC file
  -- records and sync state stay private.
  foreach t in array array['communities', 'community_models', 'lots', 'lot_plans', 'activity', 'plan_checks',
                           'plan_similarity', 'audit_findings', 'review_decisions', 'plan_tasks', 'cost_items',
                           'unit_costs', 'template_quantities'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'app_read') then
      execute format('create policy app_read on public.%I for select to anon, authenticated using (true)', t);
    end if;
    execute format('grant select on public.%I to anon, authenticated', t);
  end loop;
  grant select on public.v_library, public.v_communities, public.v_activity, public.v_plan_health,
                  public.v_cost_parts to anon, authenticated;
  grant execute on function public.review_decide(text, review_decision, text, text, text) to service_role;
end $$;
