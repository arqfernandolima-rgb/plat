-- 015: Forma is the source of the drawings. Run after 014. Idempotent.
--
-- - service_tokens: the Autodesk sign-in Plat uses when nobody is on the page (webhooks), sealed with AES-GCM by the
--   web app; only the secret key reads it.
-- - Drawings become real DWGs through cloud AutoCAD: forma_converted() records the new version and, since the
--   drawing did not change, moves community models and lot plans that were current along with it.
-- - A new version saved in Forma (AutoCAD, upload): forma_version_record() records who and when, takes the facts read
--   from the drawing (heated area, rooms, program, title block revision) into the plan or community model, notes what
--   changed and posts to the feed. Models and lot plans made from the previous version show as behind (v_communities,
--   v_community_health compare version numbers).
-- - community_models.customizations.featured_facade: the facade a community shows for that model.

create table if not exists service_tokens (
  id          text primary key,                   -- 'aps'
  sealed      text not null,                      -- AES-GCM sealed {access_token, refresh_token, expires_at, user}
  user_name   text,
  updated_at  timestamptz not null default now()
);
alter table service_tokens enable row level security;
revoke all on service_tokens from public;

alter table acc_files add column if not exists plat_write_at timestamptz;   -- Plat is writing a version of this file
alter table acc_files add column if not exists modified_by text;            -- who saved the version we have
alter table acc_files add column if not exists modified_at timestamptz;

alter type job_kind add value if not exists 'convert_dwg';
alter type job_kind add value if not exists 'sync_version';

-- Grand Magnolia's sample models were drawn from the library templates at their current version: tie them to the
-- library files so a new library version shows them as behind (the onboarding wizard does this for new communities).
update community_models cm set source_version_urn = a.version_urn, source_version_number = a.version_number
from templates t join acc_files a on a.id = t.dwg_file_id
where cm.template_id = t.id and coalesce(cm.source_version_urn, '') not like 'urn:%'
  and exists (select 1 from communities c where c.id = cm.community_id and c.acc_project_id is not null);

-- p: {item_urn, version_urn, version_number, file_name, size}
create or replace function forma_converted(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  f      acc_files%rowtype;
  v_new  int := (p ->> 'version_number')::int;
  v_mod  int := 0;
  v_lots int := 0;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') <> 'service_role' then
    raise exception 'forma_converted needs the secret key';
  end if;
  select * into f from acc_files where item_urn = p ->> 'item_urn';
  if f.id is null then raise exception 'No Forma file %', p ->> 'item_urn'; end if;
  update acc_files set version_urn = p ->> 'version_urn', version_number = v_new, file_name = p ->> 'file_name',
         size_bytes = nullif(p ->> 'size', '')::bigint, modified_by = 'Plat (saved as DWG)', modified_at = now(),
         plat_write_at = null, last_seen_at = now()
  where id = f.id;
  -- same drawing, new format: what was current stays current (directory communities too, which keep their
  -- plat:library/... source)
  update community_models cm set source_version_number = v_new,
         source_version_urn = case when cm.source_version_urn like 'urn:%' then p ->> 'version_urn' else cm.source_version_urn end
  from templates t
  where cm.template_id = t.id and t.dwg_file_id = f.id and cm.source_version_number = f.version_number;
  get diagnostics v_mod = row_count;
  update lot_plans lp set source_version_number = v_new
  from community_models cm
  where lp.community_model_id = cm.id and cm.dwg_file_id = f.id and lp.source_version_number = f.version_number;
  get diagnostics v_lots = row_count;
  insert into jobs (kind, status, input, output, finished_at)
  values ('convert_dwg', 'succeeded', jsonb_build_object('file', f.file_name, 'from_version', f.version_number),
          jsonb_build_object('file', p ->> 'file_name', 'version', v_new, 'models_kept_current', v_mod, 'lots_kept_current', v_lots),
          now());
  return jsonb_build_object('file', p ->> 'file_name', 'version', v_new, 'models', v_mod, 'lots', v_lots);
end $$;
revoke all on function forma_converted(jsonb) from public;

-- p: {item_urn, version_urn, version_number, file_name, size, by, at, source,
--     facts?: {heated_sf, beds, baths_full, baths_half, garage_bays, stories, footprint_w_ft, footprint_d_ft, revision,
--              rooms: [{id, name, type, level, w_ft, d_ft, area_sf}]},
--     read_error?}
create or replace function forma_version_record(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  f        acc_files%rowtype;
  t        templates%rowtype;
  cm       community_models%rowtype;
  x        jsonb := p -> 'facts';
  v_new    int := (p ->> 'version_number')::int;
  v_kind   text := 'other';
  changes  jsonb := '[]'::jsonb;
  v_behind int := 0;
  v_lots   int := 0;
  v_title  text;
  v_detail text;
  v_href   text;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') <> 'service_role' then
    raise exception 'forma_version_record needs the secret key';
  end if;
  select * into f from acc_files where item_urn = p ->> 'item_urn';
  if f.id is null then return jsonb_build_object('kind', 'unknown'); end if;
  if f.version_number >= v_new and f.version_urn = p ->> 'version_urn' then
    return jsonb_build_object('kind', 'seen', 'file', f.file_name, 'version', v_new);
  end if;
  update acc_files set version_urn = p ->> 'version_urn', version_number = v_new, file_name = coalesce(p ->> 'file_name', file_name),
         size_bytes = coalesce(nullif(p ->> 'size', '')::bigint, size_bytes), modified_by = p ->> 'by',
         modified_at = coalesce((p ->> 'at')::timestamptz, now()), plat_write_at = null, last_seen_at = now()
  where id = f.id;

  select * into t from templates where dwg_file_id = f.id;
  if t.id is not null then
    v_kind := 'template';
    if x is not null then
      if (x ->> 'heated_sf')::int is distinct from t.heated_sf then
        changes := changes || jsonb_build_object('field', 'Heated area', 'from', t.heated_sf, 'to', (x ->> 'heated_sf')::int, 'unit', 'sf');
      end if;
      if (x ->> 'beds')::int is distinct from t.beds then
        changes := changes || jsonb_build_object('field', 'Bedrooms', 'from', t.beds, 'to', (x ->> 'beds')::int);
      end if;
      if (x ->> 'baths_full')::int is distinct from t.baths_full or (x ->> 'baths_half')::int is distinct from t.baths_half then
        changes := changes || jsonb_build_object('field', 'Bathrooms', 'from', t.baths_full + 0.5 * t.baths_half,
                                                 'to', (x ->> 'baths_full')::int + 0.5 * (x ->> 'baths_half')::int);
      end if;
      if round((x ->> 'footprint_w_ft')::numeric, 1) is distinct from round(t.footprint_w_ft, 1)
         or round((x ->> 'footprint_d_ft')::numeric, 1) is distinct from round(t.footprint_d_ft, 1) then
        changes := changes || jsonb_build_object('field', 'Footprint',
          'from', round(t.footprint_w_ft, 1) || ' x ' || round(t.footprint_d_ft, 1),
          'to', round((x ->> 'footprint_w_ft')::numeric, 1) || ' x ' || round((x ->> 'footprint_d_ft')::numeric, 1), 'unit', 'ft');
      end if;
      if nullif(x ->> 'revision', '')::int > t.revision then
        changes := changes || jsonb_build_object('field', 'Revision', 'from', t.revision, 'to', (x ->> 'revision')::int);
      end if;
      update templates set
        heated_sf = coalesce((x ->> 'heated_sf')::int, heated_sf),
        beds = coalesce((x ->> 'beds')::int, beds),
        baths_full = coalesce((x ->> 'baths_full')::int, baths_full),
        baths_half = coalesce((x ->> 'baths_half')::int, baths_half),
        footprint_w_ft = coalesce((x ->> 'footprint_w_ft')::numeric, footprint_w_ft),
        footprint_d_ft = coalesce((x ->> 'footprint_d_ft')::numeric, footprint_d_ft),
        revision = greatest(revision, coalesce(nullif(x ->> 'revision', '')::int, revision)),
        updated_at = now()
      where id = t.id;
      if jsonb_array_length(coalesce(x -> 'rooms', '[]')) > 0 then
        delete from template_rooms where template_id = t.id;
        insert into template_rooms (template_id, room_id, name, room_type, level, w_ft, d_ft, area_sf)
        select t.id, r ->> 'id', r ->> 'name', r ->> 'type', coalesce((r ->> 'level')::int, 1),
               (r ->> 'w_ft')::numeric, (r ->> 'd_ft')::numeric, (r ->> 'area_sf')::numeric
        from jsonb_array_elements(x -> 'rooms') r
        on conflict (template_id, room_id) do nothing;
      end if;
    end if;
    select count(*) into v_behind from community_models c
    where c.template_id = t.id and c.source_version_urn like 'urn:%' and c.source_version_number < v_new;
    update templates set extra = coalesce(extra, '{}'::jsonb) || jsonb_build_object('forma_version', jsonb_build_object(
      'number', v_new, 'by', p ->> 'by', 'at', coalesce(p ->> 'at', now()::text), 'file', coalesce(p ->> 'file_name', f.file_name),
      'changes', changes, 'read', x is not null, 'read_error', p ->> 'read_error', 'models_behind', v_behind))
    where id = t.id;
    v_title := t.plan_name || ' ' || t.plan_code || ': version ' || v_new || ' saved in Forma';
    v_href := '/plans/' || t.plan_code;
  else
    select * into cm from community_models where dwg_file_id = f.id;
    if cm.id is not null then
      v_kind := 'model';
      if x is not null and (x ->> 'heated_sf')::int is distinct from coalesce(cm.heated_sf, -1) then
        changes := changes || jsonb_build_object('field', 'Heated area', 'from', cm.heated_sf, 'to', (x ->> 'heated_sf')::int, 'unit', 'sf');
        update community_models set heated_sf = (x ->> 'heated_sf')::int, updated_at = now() where id = cm.id;
      end if;
      select count(*) into v_lots from lot_plans lp where lp.community_model_id = cm.id and lp.source_version_number < v_new;
      update community_models set customizations = coalesce(customizations, '{}'::jsonb) || jsonb_build_object('forma_version',
        jsonb_build_object('number', v_new, 'by', p ->> 'by', 'at', coalesce(p ->> 'at', now()::text), 'changes', changes,
                           'lots_behind', v_lots))
      where id = cm.id;
      select c.name || ' ' || coalesce(cm.model_name, f.file_name), '/communities/' || c.slug into v_title, v_href
      from communities c where c.id = cm.community_id;
      v_title := v_title || ' model: version ' || v_new || ' saved in Forma';
    elsif f.lot_id is not null then
      v_kind := 'lot';
      select c.name || ' lot ' || l.block || '-' || l.lot_number || ': ' || f.file_name || ' version ' || v_new
             || ' saved in Forma', '/communities/' || c.slug
        into v_title, v_href
      from lots l join communities c on c.id = l.community_id where l.id = f.lot_id;
    end if;
  end if;

  if v_title is not null then
    v_detail := coalesce((select string_agg(c ->> 'field' || ' ' || case when c ->> 'unit' = 'sf'
                            then coalesce(to_char((c ->> 'from')::numeric, 'FM999,999'), '–') || ' → '
                                 || to_char((c ->> 'to')::numeric, 'FM999,999') || ' sf'
                            else coalesce(c ->> 'from', '–') || ' → ' || (c ->> 'to') || coalesce(' ' || (c ->> 'unit'), '') end, '; ')
                          from jsonb_array_elements(changes) c) || '.', '');
    if v_kind = 'template' and p ->> 'read_error' is null and jsonb_array_length(changes) = 0 and x is not null then
      v_detail := 'Area, rooms and program unchanged.';
    elsif p ->> 'read_error' is not null then
      v_detail := 'Not read: ' || (p ->> 'read_error');
    end if;
    if v_behind > 0 then
      v_detail := trim(v_detail || ' ' || v_behind || ' community model' || case when v_behind = 1 then '' else 's' end
                  || ' built from an earlier version.');
    end if;
    if v_lots > 0 then
      v_detail := trim(v_detail || ' ' || v_lots || ' lot plan' || case when v_lots = 1 then '' else 's' end
                  || ' made from an earlier version.');
    end if;
    insert into activity (kind, title, detail, template_id, actor, href)
    values ('forma_version', v_title, nullif(v_detail, ''), t.id, p ->> 'by', v_href);
  end if;
  insert into jobs (kind, status, input, output, error, finished_at)
  values ('sync_version', case when p ->> 'read_error' is null then 'succeeded' else 'failed' end::job_status,
          jsonb_build_object('file', coalesce(p ->> 'file_name', f.file_name), 'version', v_new, 'source', p ->> 'source'),
          jsonb_build_object('kind', v_kind, 'changes', changes, 'models_behind', v_behind, 'lots_behind', v_lots),
          p ->> 'read_error', now());
  return jsonb_build_object('kind', v_kind, 'file', coalesce(p ->> 'file_name', f.file_name), 'version', v_new,
                            'changes', changes, 'models_behind', v_behind, 'lots_behind', v_lots);
end $$;
revoke all on function forma_version_record(jsonb) from public;

-- Where each plan lives in Forma, plus who saved each file last and what the latest drawing version changed.
create or replace view v_forma as
select t.plan_code,
  (select jsonb_build_object('url', fo.web_url, 'path', fo.path) from acc_folders fo
    where fo.template_id = t.id and fo.path not like '% / Renderings' and fo.path not like '% / Takeoff'
    order by length(fo.path), fo.last_seen_at desc limit 1) as folder,
  coalesce((select jsonb_agg(jsonb_build_object('role', a.role, 'name', a.file_name, 'url', a.web_url,
      'version', a.version_number, 'by', a.modified_by, 'at', a.modified_at) order by a.role, a.file_name)
    from acc_files a where a.template_id = t.id and a.role <> 'rendering'), '[]'::jsonb) as files,
  coalesce((select jsonb_object_agg(f.label, jsonb_build_object('url', a.web_url, 'version', a.version_number))
    from facades f
    join renderings r on r.facade_id = f.id and r.status = 'approved' and r.community_model_id is null
    join acc_files a on a.id = r.image_file_id
    where f.template_id = t.id), '{}'::jsonb) as renderings,
  t.extra -> 'forma_version' as latest
from templates t
where t.status <> 'retired';
alter view v_forma set (security_invoker = true);

-- Communities, as in 013, plus each model's featured facade and its latest Forma version.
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
                  'featured_facade', cm.customizations ->> 'featured_facade',
                  'forma_version', cm.customizations -> 'forma_version',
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
  revoke all on public.service_tokens from anon, authenticated;
  revoke execute on function public.forma_converted(jsonb), public.forma_version_record(jsonb) from anon, authenticated;
  grant select on public.v_forma to anon, authenticated;
end $$;
