-- 013: selling a lot, Forma Build links, field items (issues, RFIs) and community health. Run after 012.
--
-- A community gets its site layout (blocks with street, lot size and house numbering, setbacks) and the ids of its
-- Forma Build setup (lot locations, the Homes asset category, statuses, custom attributes). A lot sold in Plat gets
-- its lot plan from the generator (lot_sell()), then a location and a home asset in Forma Build (build_record()).
-- field_record() stores what Forma Build says about the community: each home's status, open issues and RFIs; an
-- issue of the "Plan template" type becomes a finding on the plan it is about. v_community_health sums it up for the
-- community page and the Forma Insights card. Idempotent.

alter table communities add column if not exists site jsonb not null default '{}'::jsonb;
  -- {blocks: {A: {phase, street, lot_width, lot_depth, lots, first_number, step}}, setbacks_ft: {front, side, rear}}
alter table communities add column if not exists build jsonb not null default '{}'::jsonb;
  -- Forma Build setup: {root, locations: {"P1": id, "P1-A": id}, category, model_categories: {code: id},
  --                     status_set, statuses: {lot status: id}, attributes: {name: id}, connected_at, synced_at}
alter table lots add column if not exists asset_id text;               -- the home asset in Forma Build
alter table lots add column if not exists build_status text;           -- its status there, as Forma Build says
alter table lots add column if not exists build_synced_at timestamptz;
alter table lots add column if not exists lot_width_ft numeric(6,1);
alter table lots add column if not exists lot_depth_ft numeric(6,1);
alter table lots add column if not exists extra jsonb not null default '{}'::jsonb;  -- {plot_png, files: [{name, url}]}

create table if not exists field_items (
  id           text primary key,                   -- the Forma issue or RFI id
  kind         text not null check (kind in ('issue', 'rfi')),
  community_id uuid not null references communities(id) on delete cascade,
  lot_id       uuid references lots(id) on delete set null,
  template_id  uuid references templates(id) on delete set null,   -- a "Plan template" issue: the plan it is about
  number       text,                               -- the number Forma shows (#12)
  title        text not null,
  status       text not null,                      -- as Forma says: open, answered, closed ...
  is_open      boolean not null,
  priority     text,                               -- RFI priority, or high when an issue is marked so
  type         text,                               -- issue type / subtype, or the RFI type
  due          date,
  created_at   timestamptz,
  updated_at   timestamptz,
  web_url      text,
  location_id  text,
  synced_at    timestamptz not null default now()
);
create index if not exists field_items_community on field_items (community_id, is_open);
alter table field_items enable row level security;

-- ---------------------------------------------------------------- selling a lot
-- p: {community: slug, phase, block, lot, address, lot_width, lot_depth, plan_code, facade, swing, options: [],
--     meta: {...generator sidecar}, files: [{name, url}], plot_png, by}
create or replace function lot_sell(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_co   uuid;
  v_name text;
  v_lot  uuid;
  v_cm   uuid;
  v_ver  int;
  v_job  uuid;
  v_key  text := 'P' || (p ->> 'phase') || '-' || (p ->> 'block') || '-' || (p ->> 'lot');
  v_plan text;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') <> 'service_role' then
    raise exception 'lot_sell needs the secret key';
  end if;
  select id, name into v_co, v_name from communities where slug = p ->> 'community';
  if v_co is null then raise exception 'No community %', p ->> 'community'; end if;
  select cm.id, coalesce((select a.version_number from acc_files a where a.id = cm.dwg_file_id), cm.source_version_number),
         t.plan_name
    into v_cm, v_ver, v_plan
  from community_models cm join templates t on t.id = cm.template_id
  where cm.community_id = v_co and t.plan_code = p ->> 'plan_code';
  if v_cm is null then raise exception 'Plan % is not a model in this community', p ->> 'plan_code'; end if;

  select id into v_lot from lots where community_id = v_co and phase = p ->> 'phase' and block = p ->> 'block'
    and lot_number = p ->> 'lot';
  if v_lot is not null and exists (select 1 from lots where id = v_lot and status <> 'available') then
    raise exception 'Lot % is already sold', v_key;
  end if;
  insert into lots (community_id, phase, block, lot_number, address, status, sold_at, lot_width_ft, lot_depth_ft, extra)
  values (v_co, p ->> 'phase', p ->> 'block', p ->> 'lot', p ->> 'address', 'plans_generated', now(),
          nullif(p ->> 'lot_width', '')::numeric, nullif(p ->> 'lot_depth', '')::numeric,
          jsonb_build_object('plot_png', p ->> 'plot_png', 'files', coalesce(p -> 'files', '[]'::jsonb)))
  on conflict (community_id, phase, block, lot_number) do update set address = excluded.address,
    status = 'plans_generated', sold_at = now(), lot_width_ft = coalesce(excluded.lot_width_ft, lots.lot_width_ft),
    lot_depth_ft = coalesce(excluded.lot_depth_ft, lots.lot_depth_ft), extra = excluded.extra
  returning id into v_lot;

  insert into jobs (kind, status, input, output, finished_at)
  values ('generate_lot_plan', 'succeeded',
          jsonb_build_object('community', v_name, 'lot_key', v_key, 'model', (p ->> 'plan_code') || ' ' || v_plan,
                             'facade', p ->> 'facade', 'swing', p ->> 'swing', 'options', p -> 'options', 'by', p ->> 'by'),
          coalesce(p -> 'meta', '{}'::jsonb), now())
  returning id into v_job;
  insert into lot_plans (lot_id, community_model_id, source_version_urn, source_version_number, facade_label, swing,
                         options, job_id)
  values (v_lot, v_cm, 'plat:' || (p ->> 'community') || '/models/' || (p ->> 'plan_code') || '@v' || v_ver, v_ver,
          p ->> 'facade', (p ->> 'swing')::swing,
          coalesce(array(select jsonb_array_elements_text(p -> 'options')), '{}'), v_job)
  on conflict (lot_id) do update set community_model_id = excluded.community_model_id,
    source_version_urn = excluded.source_version_urn, source_version_number = excluded.source_version_number,
    facade_label = excluded.facade_label, swing = excluded.swing, options = excluded.options, job_id = excluded.job_id,
    created_at = now();

  insert into activity (kind, title, detail, community_id, actor, href)
  values ('lot_sold', v_name || ' lot ' || (p ->> 'block') || '-' || (p ->> 'lot') || ' sold',
          v_plan || ', facade ' || (p ->> 'facade') || ', swing ' || (p ->> 'swing') || '. Lot plan generated.',
          v_co, p ->> 'by', '/communities/' || (p ->> 'community'));
  return jsonb_build_object('lot', v_lot, 'key', v_key, 'job', v_job);
end $$;
revoke all on function lot_sell(jsonb) from public;

-- ---------------------------------------------------------------- Forma Build links
-- p: {community: slug, build: {...setup ids, merged}, lots: [{key, location_id, asset_id, build_status}]}
create or replace function build_record(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_co uuid;
  v_n  int;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') <> 'service_role' then
    raise exception 'build_record needs the secret key';
  end if;
  select id into v_co from communities where slug = p ->> 'community';
  if v_co is null then raise exception 'No community %', p ->> 'community'; end if;
  update communities set build = build || coalesce(p -> 'build', '{}'::jsonb) where id = v_co;
  update lots l set acc_location_id = coalesce(x ->> 'location_id', l.acc_location_id),
                    asset_id = coalesce(x ->> 'asset_id', l.asset_id),
                    build_status = coalesce(x ->> 'build_status', l.build_status),
                    build_synced_at = now()
  from jsonb_array_elements(coalesce(p -> 'lots', '[]')) x
  where l.community_id = v_co and 'P' || l.phase || '-' || l.block || '-' || l.lot_number = x ->> 'key';
  get diagnostics v_n = row_count;
  return jsonb_build_object('lots', v_n);
end $$;
revoke all on function build_record(jsonb) from public;

-- ---------------------------------------------------------------- what Forma Build says
-- p: {community: slug, items: [{id, kind, number, title, status, is_open, priority, type, due, created_at, updated_at,
--     web_url, location_id, plan_code?}], lots: [{key, build_status, status?}]}
-- Items gone from Forma are dropped. A "Plan template" issue (plan_code set) is a finding on that plan: open while the
-- issue is open, fixed once it is closed.
create or replace function field_record(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_co   uuid;
  v_name text;
  v_n    int;
  v_new  int;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') <> 'service_role' then
    raise exception 'field_record needs the secret key';
  end if;
  select id, name into v_co, v_name from communities where slug = p ->> 'community';
  if v_co is null then raise exception 'No community %', p ->> 'community'; end if;

  delete from field_items f where f.community_id = v_co
    and f.id not in (select x ->> 'id' from jsonb_array_elements(coalesce(p -> 'items', '[]')) x);
  insert into field_items (id, kind, community_id, lot_id, template_id, number, title, status, is_open, priority, type,
                           due, created_at, updated_at, web_url, location_id, synced_at)
  select x ->> 'id', x ->> 'kind', v_co,
         (select l.id from lots l where l.community_id = v_co and l.acc_location_id = x ->> 'location_id' limit 1),
         (select t.id from templates t where t.plan_code = x ->> 'plan_code' limit 1),
         x ->> 'number', x ->> 'title', x ->> 'status', (x ->> 'is_open')::boolean, x ->> 'priority', x ->> 'type',
         nullif(x ->> 'due', '')::date, nullif(x ->> 'created_at', '')::timestamptz,
         nullif(x ->> 'updated_at', '')::timestamptz, x ->> 'web_url', x ->> 'location_id', now()
  from jsonb_array_elements(coalesce(p -> 'items', '[]')) x
  on conflict (id) do update set lot_id = excluded.lot_id, template_id = excluded.template_id, number = excluded.number,
    title = excluded.title, status = excluded.status, is_open = excluded.is_open, priority = excluded.priority,
    type = excluded.type, due = excluded.due, updated_at = excluded.updated_at, web_url = excluded.web_url,
    location_id = excluded.location_id, synced_at = now();
  get diagnostics v_n = row_count;

  -- home status from Forma Build; the lot status follows it when it maps onto one
  update lots l set build_status = x ->> 'build_status', build_synced_at = now(),
                    status = coalesce(nullif(x ->> 'status', '')::lot_status, l.status)
  from jsonb_array_elements(coalesce(p -> 'lots', '[]')) x
  where l.community_id = v_co and 'P' || l.phase || '-' || l.block || '-' || l.lot_number = x ->> 'key';

  -- field problems in a template come back to the library as findings
  insert into audit_findings (template_id, rule_code, severity, message, details, status)
  select f.template_id, 'FIELD-ISSUE', 'warn',
         'Reported from the field in ' || v_name || ': ' || f.title,
         jsonb_build_object('item', f.id, 'number', f.number, 'url', f.web_url, 'community', p ->> 'community',
                            'lot', (select l.block || '-' || l.lot_number from lots l where l.id = f.lot_id)),
         'open'
  from field_items f
  where f.community_id = v_co and f.template_id is not null and f.is_open
    and not exists (select 1 from audit_findings a where a.rule_code = 'FIELD-ISSUE' and a.details ->> 'item' = f.id);
  get diagnostics v_new = row_count;
  update audit_findings a set status = case when f.is_open then 'open' else 'fixed' end::finding_status
  from field_items f
  where a.rule_code = 'FIELD-ISSUE' and a.details ->> 'item' = f.id
    and a.status <> case when f.is_open then 'open' else 'fixed' end::finding_status;
  if v_new > 0 then
    insert into activity (kind, title, detail, template_id, community_id, href)
    select 'field_issue', t.plan_name || ' ' || t.plan_code || ': reported from the field', f.title, t.id, v_co,
           '/plans/' || t.plan_code
    from field_items f join templates t on t.id = f.template_id
    where f.community_id = v_co and f.is_open and f.synced_at > now() - interval '1 minute'
      and not exists (select 1 from activity a where a.kind = 'field_issue' and a.detail = f.title and a.template_id = t.id);
  end if;

  update communities set build = build || jsonb_build_object('synced_at', now()) where id = v_co;
  return jsonb_build_object('items', v_n, 'new_findings', v_new);
end $$;
revoke all on function field_record(jsonb) from public;

-- ---------------------------------------------------------------- community health (page and Forma Insights card)
create or replace view v_community_health as
select co.id, co.slug,
  jsonb_build_object(
    'slug', co.slug, 'name', co.name, 'code', co.code, 'city', co.city, 'state', co.state,
    'forma_url', co.forma_url, 'lots_planned', co.lots_planned,
    'sold', (select count(*) from lots l where l.community_id = co.id and l.status <> 'available'),
    'by_status', (select coalesce(jsonb_object_agg(s, n), '{}'::jsonb) from (
                    select l.status::text as s, count(*) as n from lots l
                    where l.community_id = co.id and l.status <> 'available' group by l.status) x),
    'issues_open', (select count(*) from field_items f where f.community_id = co.id and f.kind = 'issue' and f.is_open),
    'issues_overdue', (select count(*) from field_items f where f.community_id = co.id and f.kind = 'issue' and f.is_open
                       and f.due < current_date),
    'rfis_open', (select count(*) from field_items f where f.community_id = co.id and f.kind = 'rfi' and f.is_open),
    'rfis_overdue', (select count(*) from field_items f where f.community_id = co.id and f.kind = 'rfi' and f.is_open
                     and f.due < current_date),
    'template_issues', (select count(*) from field_items f where f.community_id = co.id and f.is_open
                        and f.template_id is not null),
    'important', (select coalesce(jsonb_agg(j order by rank, due nulls last), '[]'::jsonb) from (
                    select jsonb_build_object('kind', f.kind, 'number', f.number, 'title', f.title, 'status', f.status,
                             'priority', f.priority, 'due', f.due, 'url', f.web_url,
                             'lot', (select l.block || '-' || l.lot_number from lots l where l.id = f.lot_id),
                             'plan_code', (select t.plan_code from templates t where t.id = f.template_id),
                             'overdue', f.due < current_date) as j,
                           case when f.due < current_date then 0 when f.priority in ('critical', 'high') then 1
                                when f.template_id is not null then 2 else 3 end as rank, f.due
                    from field_items f where f.community_id = co.id and f.is_open
                    order by rank, f.due nulls last limit 5) x),
    'models_behind', (select count(*) from community_models cm join templates t on t.id = cm.template_id
                      left join acc_files a on a.id = t.dwg_file_id
                      where cm.community_id = co.id and (
                        (cm.source_version_urn like 'urn:%' and a.version_number > cm.source_version_number)
                        or (cm.source_version_urn not like 'urn:%' and cm.source_version_number < t.revision))),
    'lot_plans_behind', (select count(*) from lot_plans lp join lots l on l.id = lp.lot_id
                         join community_models cm on cm.id = lp.community_model_id
                         left join acc_files a on a.id = cm.dwg_file_id
                         where l.community_id = co.id and l.status not in ('started', 'closed')
                           and lp.source_version_number < coalesce(a.version_number, lp.source_version_number)),
    'synced_at', co.build ->> 'synced_at', 'build_connected', co.build ? 'category'
  ) as doc
from communities co
where co.acc_project_id is not null or co.source = 'plat';
alter view v_community_health set (security_invoker = true);

-- ---------------------------------------------------------------- the community read model, with Build and site
create or replace view v_communities as
select co.id, co.slug, co.name, co.source,
  jsonb_build_object(
    'id', co.id, 'slug', co.slug, 'name', co.name, 'code', co.code, 'city', co.city, 'state', co.state,
    'metro', co.metro, 'source', co.source, 'status', co.status, 'listing_url', co.listing_url,
    'division', jsonb_build_object('code', d.code, 'name', d.name),
    'acc_project_id', co.acc_project_id, 'provisioned_at', co.provisioned_at, 'created_at', co.created_at,
    'address_line', co.address_line, 'postal_code', co.postal_code, 'latitude', co.latitude, 'longitude', co.longitude,
    'timezone', co.timezone, 'lots_planned', co.lots_planned, 'picture_url', co.picture_url, 'forma_url', co.forma_url,
    'onboarded_at', co.onboarded_at, 'onboarding_stage', co.onboarding ->> 'stage',
    'site', co.site,
    'build', jsonb_build_object('connected', co.build ? 'category', 'synced_at', co.build ->> 'synced_at',
                                'connected_at', co.build ->> 'connected_at'),
    'models', (select coalesce(jsonb_agg(jsonb_build_object(
                  'plan_code', t.plan_code, 'plan_name', t.plan_name, 'model_name', cm.model_name,
                  'collection', cm.collection, 'status', cm.status, 'url', cm.listing_url,
                  'source_version', cm.source_version_number, 'template_revision', t.revision,
                  'adopted', cm.created_at, 'heated_sf', coalesce(cm.heated_sf, t.heated_sf), 'beds', t.beds,
                  'stories', t.stories, 'template_status', t.status, 'min_lot_width', t.min_lot_width_ft,
                  'facades', (select coalesce(jsonb_agg(f.label order by f.label), '[]'::jsonb) from facades f
                              where f.template_id = t.id),
                  'options', (select coalesce(jsonb_agg(jsonb_build_object('code', o.code, 'label', o.label)
                                                        order by o.code), '[]'::jsonb)
                              from template_options o where o.template_id = t.id),
                  'forma_url', (select a.web_url from acc_files a where a.id = cm.dwg_file_id),
                  'folder_url', (select f.web_url from acc_folders f where f.community_model_id = cm.id
                                 order by length(f.path) limit 1),
                  'library_version', (select a.version_number from acc_files a where a.id = t.dwg_file_id),
                  'from_file', cm.source_version_urn like 'urn:%',
                  'lots', (select count(*) from lot_plans lp where lp.community_model_id = cm.id))
                  order by t.plan_code), '[]'::jsonb)
               from community_models cm join templates t on t.id = cm.template_id where cm.community_id = co.id),
    -- sold lots (anything but available); open lots are listed apart, with their size, for selling
    'lots', (select coalesce(jsonb_agg(jsonb_build_object(
                'phase', l.phase, 'block', l.block, 'lot', l.lot_number, 'address', l.address, 'status', l.status,
                'sold_at', l.sold_at, 'plan_code', t.plan_code, 'plan_name', t.plan_name, 'facade', lp.facade_label,
                'swing', lp.swing, 'options', lp.options, 'generated_at', lp.created_at,
                'model_url', (select a.web_url from acc_files a where a.id = cm.dwg_file_id),
                'folder_url', (select f.web_url from acc_folders f where f.lot_id = l.id order by length(f.path) limit 1),
                'files', (select coalesce(jsonb_agg(jsonb_build_object('name', a.file_name, 'role', a.role, 'url', a.web_url)
                                                    order by a.file_name), '[]'::jsonb)
                          from acc_files a where a.lot_id = l.id),
                'plot_png', l.extra ->> 'plot_png', 'location_id', l.acc_location_id, 'asset_id', l.asset_id,
                'build_status', l.build_status,
                'issues_open', (select count(*) from field_items fi where fi.lot_id = l.id and fi.kind = 'issue' and fi.is_open),
                'rfis_open', (select count(*) from field_items fi where fi.lot_id = l.id and fi.kind = 'rfi' and fi.is_open),
                'behind', lp.source_version_number < coalesce((select a.version_number from acc_files a
                                                               where a.id = cm.dwg_file_id), lp.source_version_number))
                order by l.phase, l.block, l.lot_number), '[]'::jsonb)
             from lots l
             left join lot_plans lp on lp.lot_id = l.id
             left join community_models cm on cm.id = lp.community_model_id
             left join templates t on t.id = cm.template_id
             where l.community_id = co.id and l.status <> 'available'),
    'open_lots', (select coalesce(jsonb_agg(jsonb_build_object(
                     'phase', l.phase, 'block', l.block, 'lot', l.lot_number, 'address', l.address,
                     'lot_width', l.lot_width_ft, 'lot_depth', l.lot_depth_ft, 'location_id', l.acc_location_id)
                     order by l.phase, l.block, l.lot_number), '[]'::jsonb)
                  from lots l where l.community_id = co.id and l.status = 'available')
  ) as doc
from communities co
join divisions d on d.id = co.division_id;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    return;
  end if;
  drop policy if exists library_read on public.field_items;
  create policy library_read on public.field_items for select to anon, authenticated using (true);
  grant select on public.field_items to anon, authenticated;
  grant select on public.v_community_health to anon, authenticated;
  revoke execute on function public.lot_sell(jsonb), public.build_record(jsonb), public.field_record(jsonb)
    from anon, authenticated;
end $$;
