-- Plat - the plan library in Autodesk Forma (ACC Docs). Run after 007_renderings.sql. Idempotent.
-- Publishing (web /admin, lib/aps/library.ts) mirrors the library into one ACC project: a folder per plan with the
-- template drawing, sheets and plot style, a Renderings folder with the approved renderings, and the custom
-- attributes from attribute_map. It records what it found or uploaded here, so the app can link to each file and
-- folder in Forma, and so a new file version flags what was built from the old one (v_stale_community_models).

alter type job_kind add value if not exists 'publish_library';

alter table acc_files add column if not exists template_id uuid references templates(id) on delete set null;
alter table acc_files add column if not exists web_url text;          -- Forma (ACC Docs) page of the file
alter table acc_files add column if not exists size_bytes bigint;     -- storage size of the version we saw
create index if not exists acc_files_template on acc_files (template_id);

create table if not exists acc_folders (
  folder_urn   text primary key,
  hub_id       text not null,
  project_id   text not null,
  path         text not null,                      -- below Project Files, e.g. "01 - Templates / Houston / 1474 Newlin"
  web_url      text,                               -- Forma (ACC Docs) page of the folder
  template_id  uuid references templates(id) on delete set null,
  last_seen_at timestamptz not null default now()
);
create index if not exists acc_folders_template on acc_folders (template_id);

-- New and widened attributes (attribute_map is rebuilt from the customer's make_seed.py for fresh loads).
insert into attribute_map (field, acc_name, acc_type, applies_to, allowed_values, stable_vocab) values
  ('plan_code', 'Plan Code', 'string', array['template', 'community_model', 'lot_plan', 'rendering'], null, true),
  ('plan_name', 'Plan Name', 'string', array['template', 'community_model', 'lot_plan', 'rendering'], null, true),
  ('division', 'Division', 'string', array['template', 'community_model', 'lot_plan', 'rendering'], null, false),
  ('facade', 'Facade', 'string', array['lot_plan', 'rendering'], null, false),
  ('facades', 'Facades', 'string', array['template'], null, false),
  ('revision', 'Revision', 'string', array['template'], null, true),
  ('style', 'Style', 'string', array['rendering'], null, false),
  ('plat_link', 'Plat Link', 'string', array['template', 'rendering'], null, true)
on conflict (field) do update set applies_to = excluded.applies_to, acc_type = excluded.acc_type,
  allowed_values = excluded.allowed_values, stable_vocab = excluded.stable_vocab;

-- One call per publishing run: folders, files (new versions included), file links on templates and renderings,
-- the project's attribute definition ids, and a job row. Runs with the secret key only.
create or replace function forma_record(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_folders int;
  v_files int;
begin
  if coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', 'service_role') <> 'service_role' then
    raise exception 'forma_record needs the secret key';
  end if;

  insert into acc_folders (folder_urn, hub_id, project_id, path, web_url, template_id, last_seen_at)
  select f ->> 'urn', p ->> 'hub', p ->> 'project', f ->> 'path', f ->> 'web_url',
         (select t.id from templates t where t.plan_code = f ->> 'plan_code' and t.status <> 'retired'
           order by t.revision desc limit 1), now()
  from jsonb_array_elements(coalesce(p -> 'folders', '[]')) f
  on conflict (folder_urn) do update set path = excluded.path, web_url = coalesce(excluded.web_url, acc_folders.web_url),
    template_id = excluded.template_id, last_seen_at = now();
  get diagnostics v_folders = row_count;

  insert into acc_files (hub_id, project_id, folder_urn, item_urn, version_urn, version_number, file_name, role,
                         web_url, size_bytes, template_id, last_seen_at)
  select p ->> 'hub', p ->> 'project', x ->> 'folder_urn', x ->> 'item_urn', x ->> 'version_urn',
         (x ->> 'version_number')::int, x ->> 'file_name', (x ->> 'role')::file_role, x ->> 'web_url',
         (x ->> 'size')::bigint,
         (select t.id from templates t where t.plan_code = x ->> 'plan_code' and t.status <> 'retired'
           order by t.revision desc limit 1), now()
  from jsonb_array_elements(coalesce(p -> 'files', '[]')) x
  on conflict (item_urn) do update set folder_urn = excluded.folder_urn, version_urn = excluded.version_urn,
    version_number = excluded.version_number, file_name = excluded.file_name, role = excluded.role,
    web_url = coalesce(excluded.web_url, acc_files.web_url), size_bytes = excluded.size_bytes,
    template_id = excluded.template_id, last_seen_at = now();
  get diagnostics v_files = row_count;

  update templates t set dwg_file_id = a.id
  from acc_files a
  where a.template_id = t.id and a.role = 'plan_dwg' and a.project_id = p ->> 'project'
    and t.dwg_file_id is distinct from a.id;

  update renderings r set image_file_id = a.id
  from jsonb_array_elements(coalesce(p -> 'files', '[]')) x
  join acc_files a on a.item_urn = x ->> 'item_urn'
  where x ->> 'rendering_id' is not null and r.id = (x ->> 'rendering_id')::uuid
    and r.image_file_id is distinct from a.id;

  insert into acc_attribute_definitions (project_id, acc_name, acc_attr_id)
  select p ->> 'project', d ->> 'name', (d ->> 'id')::bigint
  from jsonb_array_elements(coalesce(p -> 'definitions', '[]')) d
  where exists (select 1 from attribute_map m where m.acc_name = d ->> 'name')
  on conflict (project_id, acc_name) do update set acc_attr_id = excluded.acc_attr_id;

  insert into jobs (kind, status, input, output, error, finished_at)
  values ('publish_library', coalesce(p ->> 'job_status', 'succeeded')::job_status, coalesce(p -> 'job_input', '{}'),
          p -> 'job_output', p ->> 'job_error', now());

  return jsonb_build_object('folders', v_folders, 'files', v_files);
end $$;
revoke all on function forma_record(jsonb) from public;

-- Where each plan lives in Forma: its folder, its files (drawing, sheets, plot style) and the approved renderings.
create or replace view v_forma as
select t.plan_code,
  (select jsonb_build_object('url', fo.web_url, 'path', fo.path) from acc_folders fo
    where fo.template_id = t.id and fo.path not like '%/ Renderings' order by fo.last_seen_at desc limit 1) as folder,
  coalesce((select jsonb_agg(jsonb_build_object('role', a.role, 'name', a.file_name, 'url', a.web_url,
      'version', a.version_number) order by a.role, a.file_name)
    from acc_files a where a.template_id = t.id and a.role <> 'rendering'), '[]'::jsonb) as files,
  coalesce((select jsonb_object_agg(f.label, jsonb_build_object('url', a.web_url, 'version', a.version_number))
    from facades f
    join renderings r on r.facade_id = f.id and r.status = 'approved' and r.community_model_id is null
    join acc_files a on a.id = r.image_file_id
    where f.template_id = t.id), '{}'::jsonb) as renderings
from templates t
where t.status <> 'retired';
alter view v_forma set (security_invoker = true);

alter table acc_folders enable row level security;
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    return;
  end if;
  -- Forma links are no secret (opening them needs an Autodesk sign-in with access to the project).
  drop policy if exists library_read on public.acc_files;
  create policy library_read on public.acc_files for select to anon, authenticated using (template_id is not null);
  grant select on public.acc_files to anon, authenticated;
  drop policy if exists library_read on public.acc_folders;
  create policy library_read on public.acc_folders for select to anon, authenticated using (true);
  grant select on public.acc_folders to anon, authenticated;
  grant select on public.v_forma to anon, authenticated;
  revoke execute on function public.forma_record(jsonb) from anon, authenticated;
end $$;
