-- Plat - onboarding communities into Forma, and the community snapshot. Run after 008_forma.sql. Idempotent.
-- The wizard on /communities/new saves the community and its chosen models, creates its Forma (ACC) project from the
-- community template, sets up folders and custom attributes, copies each model's template drawing from the plan
-- library project, then records it all here through community_onboard(). A directory community (from the public
-- listings) keeps its row: onboarding turns it into a Plat community.

alter table communities add column if not exists address_line text;
alter table communities add column if not exists postal_code  text;
alter table communities add column if not exists latitude     numeric;
alter table communities add column if not exists longitude    numeric;
alter table communities add column if not exists timezone     text;
alter table communities add column if not exists lots_planned int;
alter table communities add column if not exists picture_url  text;        -- made-up aerial picture (AI), bucket renderings
alter table communities add column if not exists forma_url    text;        -- the project's Docs page in Forma
alter table communities add column if not exists onboarding   jsonb;       -- wizard progress: stage, models, log
alter table communities add column if not exists onboarded_at timestamptz;

alter table acc_files add column if not exists community_model_id uuid references community_models(id) on delete set null;
create index if not exists acc_files_community_model on acc_files (community_model_id);

-- One write path for the wizard, called with the secret key. p.action picks the step:
--   save     {name, code, division, address_line, city, state, postal_code, latitude, longitude, timezone,
--             lots_planned, models: [plan codes], project_name, id?}   -> {id, slug}
--   project  {id, hub, project, forma_url, from_template}             Forma project created
--   stage    {id, stage, note}                                         progress line
--   models   {id, hub, project, models: [{plan_code, version_urn, version_number, files: [acc file]}]}
--   picture  {id, url}
--   done     {id, actor}                                               community live in Plat
create or replace function community_onboard(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_div uuid;
  v_slug text;
  v_name text;
  v_log jsonb;
  m jsonb;
  f jsonb;
  v_t uuid;
  v_cm uuid;
  v_file uuid;
  v_keep text[];
  n int := 0;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') <> 'service_role' then
    raise exception 'community_onboard needs the secret key';
  end if;
  v_log := jsonb_build_object('at', now(), 'stage', coalesce(p ->> 'stage', p ->> 'action'), 'note', p ->> 'note');

  if p ->> 'action' = 'save' then
    select id into v_div from divisions where code = p ->> 'division';
    if v_div is null then raise exception 'No division %', p ->> 'division'; end if;
    if v_id is null then
      select id into v_id from communities where division_id = v_div and lower(name) = lower(p ->> 'name');
    end if;
    if v_id is null then
      insert into communities (division_id, name, source, status) values (v_div, p ->> 'name', 'plat', 'planned')
      returning id into v_id;
    end if;
    update communities set
      division_id = v_div, name = p ->> 'name', code = upper(nullif(p ->> 'code', '')),
      address_line = nullif(p ->> 'address_line', ''), city = nullif(p ->> 'city', ''), state = nullif(p ->> 'state', ''),
      postal_code = nullif(p ->> 'postal_code', ''), latitude = nullif(p ->> 'latitude', '')::numeric,
      longitude = nullif(p ->> 'longitude', '')::numeric, timezone = nullif(p ->> 'timezone', ''),
      lots_planned = nullif(p ->> 'lots_planned', '')::int,
      onboarding = coalesce(onboarding, '{}'::jsonb) || jsonb_build_object('stage', 'saved', 'models', p -> 'models',
        'project_name', p ->> 'project_name', 'log', coalesce(onboarding -> 'log', '[]'::jsonb) || v_log)
    where id = v_id
    returning slug into v_slug;
    return jsonb_build_object('id', v_id, 'slug', v_slug);
  end if;

  if v_id is null or not exists (select 1 from communities where id = v_id) then
    raise exception 'No community %', p ->> 'id';
  end if;

  if p ->> 'action' = 'project' then
    update communities set acc_hub_id = p ->> 'hub', acc_project_id = p ->> 'project', forma_url = p ->> 'forma_url',
      onboarding = coalesce(onboarding, '{}'::jsonb) || jsonb_build_object('stage', 'project',
        'from_template', p -> 'from_template', 'log', coalesce(onboarding -> 'log', '[]'::jsonb) || v_log)
    where id = v_id;

  elsif p ->> 'action' = 'stage' then
    update communities set onboarding = coalesce(onboarding, '{}'::jsonb) || jsonb_build_object('stage', p ->> 'stage',
      'log', coalesce(onboarding -> 'log', '[]'::jsonb) || v_log)
    where id = v_id;

  elsif p ->> 'action' = 'models' then
    v_keep := array(select jsonb_array_elements(p -> 'models') ->> 'plan_code');
    for m in select * from jsonb_array_elements(p -> 'models') loop
      select id into v_t from templates where plan_code = m ->> 'plan_code' and status <> 'retired' order by revision desc limit 1;
      if v_t is null then continue; end if;
      -- a directory row for the same plan becomes the adopted model
      update community_models cm set model_name = t.plan_code || ' ' || t.plan_name
      from templates t where cm.community_id = v_id and cm.template_id = v_t and t.id = v_t;
      insert into community_models (community_id, template_id, source_version_urn, source_version_number, model_name, status)
      select v_id, v_t, m ->> 'version_urn', (m ->> 'version_number')::int, t.plan_code || ' ' || t.plan_name, 'released'
      from templates t where t.id = v_t
      on conflict (community_id, model_name) do update set source_version_urn = excluded.source_version_urn,
        source_version_number = excluded.source_version_number, status = 'released', listing_url = null
      returning id into v_cm;
      for f in select * from jsonb_array_elements(coalesce(m -> 'files', '[]')) loop
        insert into acc_files (hub_id, project_id, folder_urn, item_urn, version_urn, version_number, file_name, role,
                               web_url, size_bytes, community_model_id, last_seen_at)
        values (p ->> 'hub', p ->> 'project', f ->> 'folder_urn', f ->> 'item_urn', f ->> 'version_urn',
                (f ->> 'version_number')::int, f ->> 'file_name', (f ->> 'role')::file_role, f ->> 'web_url',
                (f ->> 'size')::bigint, v_cm, now())
        on conflict (item_urn) do update set version_urn = excluded.version_urn, version_number = excluded.version_number,
          web_url = excluded.web_url, size_bytes = excluded.size_bytes, community_model_id = v_cm, last_seen_at = now()
        returning id into v_file;
        if f ->> 'role' = 'plan_dwg' then update community_models set dwg_file_id = v_file where id = v_cm; end if;
      end loop;
      n := n + 1;
    end loop;
    -- plans offered in the directory but not picked, with no lot built on them, are not models here
    delete from community_models cm using templates t
    where cm.community_id = v_id and t.id = cm.template_id and not (t.plan_code = any(v_keep))
      and not exists (select 1 from lot_plans lp where lp.community_model_id = cm.id);
    select name into v_name from communities where id = v_id;
    insert into activity (kind, title, detail, community_id, actor, href)
    select 'models_adopted', format('%s adopted %s %s', v_name, n, case when n = 1 then 'model' else 'models' end),
      (select string_agg(t.plan_name, ', ' order by t.plan_code) from community_models cm join templates t on t.id = cm.template_id
        where cm.community_id = v_id), v_id, coalesce(p ->> 'actor', 'Plat'), '/communities/' || slug
    from communities where id = v_id;
    update communities set onboarding = coalesce(onboarding, '{}'::jsonb) || jsonb_build_object('stage', 'models',
      'log', coalesce(onboarding -> 'log', '[]'::jsonb) || v_log)
    where id = v_id;

  elsif p ->> 'action' = 'picture' then
    update communities set picture_url = p ->> 'url' where id = v_id;

  elsif p ->> 'action' = 'done' then
    update communities set source = 'plat', status = 'active', provisioned_at = coalesce(provisioned_at, now()),
      onboarded_at = coalesce(onboarded_at, now()),
      onboarding = coalesce(onboarding, '{}'::jsonb) || jsonb_build_object('stage', 'done',
        'log', coalesce(onboarding -> 'log', '[]'::jsonb) || v_log)
    where id = v_id;
    insert into activity (kind, title, detail, community_id, actor, href)
    select 'community_added', name || ' onboarded into Forma',
      concat_ws(', ', nullif(concat_ws(', ', city, state), ''),
        (select case when count(*) = 1 then '1 model' else count(*) || ' models' end from community_models where community_id = v_id),
        case when lots_planned is not null then lots_planned || ' lots planned' end),
      id, coalesce(p ->> 'actor', 'Plat'), '/communities/' || slug
    from communities where id = v_id
      and not exists (select 1 from activity a where a.community_id = v_id and a.kind = 'community_added');
    insert into jobs (kind, status, input, output, finished_at)
    values ('provision_community', 'succeeded', jsonb_build_object('community', v_id), p -> 'summary', now());
  else
    raise exception 'Unknown action %', p ->> 'action';
  end if;

  return jsonb_build_object('id', v_id, 'slug', (select slug from communities where id = v_id));
end $$;
revoke all on function community_onboard(jsonb) from public;

-- The community read model, now with the onboarding fields, the snapshot numbers and Forma links per model.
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
    'models', (select coalesce(jsonb_agg(jsonb_build_object(
                  'plan_code', t.plan_code, 'plan_name', t.plan_name, 'model_name', cm.model_name,
                  'collection', cm.collection, 'status', cm.status, 'url', cm.listing_url,
                  'source_version', cm.source_version_number, 'template_revision', t.revision,
                  'adopted', cm.created_at, 'heated_sf', coalesce(cm.heated_sf, t.heated_sf), 'beds', t.beds,
                  'stories', t.stories, 'template_status', t.status,
                  'forma_url', (select a.web_url from acc_files a where a.id = cm.dwg_file_id),
                  'library_version', (select a.version_number from acc_files a where a.id = t.dwg_file_id),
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

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    return;
  end if;
  drop policy if exists library_read on public.acc_files;
  create policy library_read on public.acc_files for select to anon, authenticated
    using (template_id is not null or community_model_id is not null);
  revoke execute on function public.community_onboard(jsonb) from anon, authenticated;
end $$;
