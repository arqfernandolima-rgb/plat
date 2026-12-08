-- Plat: the quantity takeoff lives in Forma. Run after 010_community_files.sql. Idempotent.
--
-- /admin step 7 publishes each plan's takeoff workbook (<code>_<Name>_takeoff.xlsx, built by web/src/lib/takeoff.ts)
-- into 01 - Templates / <Division> / <code> <Name> / Takeoff, recorded with the file role 'takeoff'; the plan page
-- links to it there. v_forma's plan folder is the plan's own folder, never its Renderings or Takeoff subfolder.

alter type file_role add value if not exists 'takeoff';

create or replace view v_forma as
select t.plan_code,
  (select jsonb_build_object('url', fo.web_url, 'path', fo.path) from acc_folders fo
    where fo.template_id = t.id and fo.path not like '% / Renderings' and fo.path not like '% / Takeoff'
    order by length(fo.path), fo.last_seen_at desc limit 1) as folder,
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
