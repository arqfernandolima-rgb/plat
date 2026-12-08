-- Plat: where a community's files live in Forma, so the community page links straight to them.
-- Run after 009_onboarding.sql. Idempotent.
--
-- acc_folders and acc_files learn which community, model and lot they belong to; community_files_record() stores a
-- listing of a community project (from /admin step 6, or any later sync) and sets the drawing file of each community
-- model and lot plan. v_communities gains per model the Forma folder, and per lot the Forma folder and its files.

alter table acc_folders add column if not exists community_id uuid references communities(id) on delete cascade;
alter table acc_folders add column if not exists community_model_id uuid references community_models(id) on delete set null;
alter table acc_folders add column if not exists lot_id uuid references lots(id) on delete set null;
alter table acc_files add column if not exists lot_id uuid references lots(id) on delete set null;
create index if not exists acc_folders_lot on acc_folders (lot_id);
create index if not exists acc_files_lot on acc_files (lot_id);

-- p: {community: slug, hub, project,
--     folders: [{urn, path, web_url, plan_code?, lot?}],                       lot = "P<phase>-<block>-<lot>"
--     files:   [{folder_urn, item_urn, version_urn, version_number, file_name, role, web_url, size, plan_code?, lot?}]}
-- Never sets template_id: these are community copies, not plan library files.
create or replace function community_files_record(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_co uuid;
  v_folders int;
  v_files int;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') <> 'service_role' then
    raise exception 'community_files_record needs the secret key';
  end if;
  select id into v_co from communities where slug = p ->> 'community';
  if v_co is null then raise exception 'No community %', p ->> 'community'; end if;

  with src as (
    select f, (select cm.id from community_models cm join templates t on t.id = cm.template_id
               where cm.community_id = v_co and t.plan_code = f ->> 'plan_code' limit 1) as cm,
              (select l.id from lots l where l.community_id = v_co
               and 'P' || l.phase || '-' || l.block || '-' || l.lot_number = f ->> 'lot') as lot
    from jsonb_array_elements(coalesce(p -> 'folders', '[]')) f
  )
  insert into acc_folders (folder_urn, hub_id, project_id, path, web_url, community_id, community_model_id, lot_id, last_seen_at)
  select f ->> 'urn', p ->> 'hub', p ->> 'project', f ->> 'path', f ->> 'web_url', v_co, cm, lot, now() from src
  on conflict (folder_urn) do update set path = excluded.path, web_url = coalesce(excluded.web_url, acc_folders.web_url),
    community_id = excluded.community_id, community_model_id = excluded.community_model_id, lot_id = excluded.lot_id,
    last_seen_at = now();
  get diagnostics v_folders = row_count;

  with src as (
    select x, (select cm.id from community_models cm join templates t on t.id = cm.template_id
               where cm.community_id = v_co and t.plan_code = x ->> 'plan_code' limit 1) as cm,
              (select l.id from lots l where l.community_id = v_co
               and 'P' || l.phase || '-' || l.block || '-' || l.lot_number = x ->> 'lot') as lot
    from jsonb_array_elements(coalesce(p -> 'files', '[]')) x
  )
  insert into acc_files (hub_id, project_id, folder_urn, item_urn, version_urn, version_number, file_name, role,
                         web_url, size_bytes, community_model_id, lot_id, last_seen_at)
  select p ->> 'hub', p ->> 'project', x ->> 'folder_urn', x ->> 'item_urn', x ->> 'version_urn',
         (x ->> 'version_number')::int, x ->> 'file_name', (x ->> 'role')::file_role, x ->> 'web_url',
         (x ->> 'size')::bigint, case when lot is null then cm end, lot, now()
  from src
  on conflict (item_urn) do update set folder_urn = excluded.folder_urn, version_urn = excluded.version_urn,
    version_number = excluded.version_number, file_name = excluded.file_name, role = excluded.role,
    web_url = coalesce(excluded.web_url, acc_files.web_url), size_bytes = excluded.size_bytes,
    community_model_id = excluded.community_model_id, lot_id = excluded.lot_id, last_seen_at = now();
  get diagnostics v_files = row_count;

  -- the drawing of each community model and each lot plan
  update community_models cm set dwg_file_id = a.id
  from acc_files a
  where a.community_model_id = cm.id and a.lot_id is null and a.role = 'plan_dwg' and cm.community_id = v_co
    and a.project_id = p ->> 'project' and cm.dwg_file_id is distinct from a.id;
  update lot_plans lp set dwg_file_id = a.id
  from acc_files a
  where a.lot_id = lp.lot_id and a.role = 'plan_dwg' and a.project_id = p ->> 'project'
    and lp.dwg_file_id is distinct from a.id;

  insert into jobs (kind, status, input, output, finished_at)
  values ('reconcile', 'succeeded', jsonb_build_object('community', p ->> 'community', 'project', p ->> 'project'),
          jsonb_build_object('folders', v_folders, 'files', v_files), now());
  return jsonb_build_object('folders', v_folders, 'files', v_files);
end $$;
revoke all on function community_files_record(jsonb) from public;

-- The community read model: as in 009, plus Forma folders per model and per lot, and each lot's files.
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
                  'folder_url', (select f.web_url from acc_folders f where f.community_model_id = cm.id
                                 order by length(f.path) limit 1),
                  'library_version', (select a.version_number from acc_files a where a.id = t.dwg_file_id),
                  -- copied from a plan library file by the onboarding wizard (source = a Forma version, not a revision)
                  'from_file', cm.source_version_urn like 'urn:%',
                  'lots', (select count(*) from lot_plans lp where lp.community_model_id = cm.id))
                  order by t.plan_code), '[]'::jsonb)
               from community_models cm join templates t on t.id = cm.template_id where cm.community_id = co.id),
    'lots', (select coalesce(jsonb_agg(jsonb_build_object(
                'phase', l.phase, 'block', l.block, 'lot', l.lot_number, 'address', l.address, 'status', l.status,
                'sold_at', l.sold_at, 'plan_code', t.plan_code, 'plan_name', t.plan_name, 'facade', lp.facade_label,
                'swing', lp.swing, 'options', lp.options, 'generated_at', lp.created_at,
                'model_url', (select a.web_url from acc_files a where a.id = cm.dwg_file_id),
                'folder_url', (select f.web_url from acc_folders f where f.lot_id = l.id order by length(f.path) limit 1),
                'files', (select coalesce(jsonb_agg(jsonb_build_object('name', a.file_name, 'role', a.role, 'url', a.web_url)
                                                    order by a.file_name), '[]'::jsonb)
                          from acc_files a where a.lot_id = l.id))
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
    using (template_id is not null or community_model_id is not null or lot_id is not null);
  revoke execute on function public.community_files_record(jsonb) from anon, authenticated;
end $$;
