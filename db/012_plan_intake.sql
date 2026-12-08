-- Plat: adding a plan from a drawing. Run after 011_takeoff.sql. Idempotent.
--
-- /plans/new reads an uploaded DXF against the drawing standard, scores it like the library audit, compares its
-- floor plan with the library and calls plan_add() (secret key only) to store it: the template with its rooms,
-- facades, materials and options, the checks, the findings that send it to Needs review (a possible duplicate, or a
-- drawing short of the standard), the similarity rows, follow-up tasks (renderings, takeoff) and a Home feed entry.
-- The plan's preview images and uploaded files live in the renderings bucket under uploads/<code>/ and are listed in
-- templates.extra->'assets' (same shape as the bundled assets.json), which v_library now returns.

create or replace function plan_add(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_div uuid;
  v_col uuid;
  v_t uuid;
  v_job uuid;
  v_f uuid;
  f jsonb;
  v_review boolean := jsonb_array_length(coalesce(p -> 'findings', '[]')) > 0;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') <> 'service_role' then
    raise exception 'plan_add needs the secret key';
  end if;
  select id into v_div from divisions where code = p ->> 'division';
  if v_div is null then raise exception 'No division %', p ->> 'division'; end if;
  if exists (select 1 from templates where plan_code = p ->> 'plan_code' and status <> 'retired') then
    raise exception 'Plan code % is already in the library', p ->> 'plan_code';
  end if;
  if nullif(trim(p ->> 'collection'), '') is not null then
    select id into v_col from collections where division_id = v_div and lower(name) = lower(trim(p ->> 'collection'));
    if v_col is null then
      insert into collections (division_id, name) values (v_div, trim(p ->> 'collection')) returning id into v_col;
    end if;
  end if;

  insert into templates (division_id, collection_id, archetype_id, plan_code, plan_name, revision, status, product_type,
    stories, beds, baths_full, baths_half, garage_bays, garage_load, heated_sf, footprint_w_ft, footprint_d_ft,
    min_lot_width_ft, plate_height_ft, roof_pitch, swings_available, public_reference, extra, search_text)
  values (v_div, v_col, nullif(p ->> 'archetype', ''), p ->> 'plan_code', p ->> 'plan_name', coalesce((p ->> 'revision')::int, 1),
    case when v_review then 'in_review' else 'released' end::plan_status,
    coalesce(nullif(p ->> 'product_type', ''), 'single_family')::product_type,
    (p ->> 'stories')::numeric, (p ->> 'beds')::int, (p ->> 'baths_full')::int, coalesce((p ->> 'baths_half')::int, 0),
    nullif(p ->> 'garage_bays', '')::int, case when nullif(p ->> 'garage_bays', '') is null then null else 'front' end::garage_load,
    (p ->> 'heated_sf')::int, nullif(p ->> 'footprint_w_ft', '')::numeric, nullif(p ->> 'footprint_d_ft', '')::numeric,
    nullif(p ->> 'min_lot_width_ft', '')::numeric, nullif(p ->> 'plate_height_ft', '')::numeric, nullif(p ->> 'roof_pitch', ''),
    coalesce((select array_agg(s::swing) from jsonb_array_elements_text(p -> 'swings') s), '{L,R}'),
    p -> 'public_reference', jsonb_build_object('assets', p -> 'assets', 'intake', p -> 'intake'), p ->> 'search_text')
  returning id into v_t;

  insert into template_rooms (template_id, room_id, name, room_type, level, w_ft, d_ft, area_sf)
  select v_t, r ->> 'id', r ->> 'name', r ->> 'type', coalesce((r ->> 'level')::int, 1),
         nullif(r ->> 'w_ft', '')::numeric, nullif(r ->> 'd_ft', '')::numeric, (r ->> 'area_sf')::numeric
  from jsonb_array_elements(coalesce(p -> 'rooms', '[]')) r
  on conflict (template_id, room_id) do nothing;

  for f in select * from jsonb_array_elements(coalesce(p -> 'facades', '[]')) loop
    insert into facades (template_id, label, style, description, layout_name)
    values (v_t, f ->> 'label', coalesce(nullif(f ->> 'style', ''), 'Unnamed'), nullif(f ->> 'description', ''), nullif(f ->> 'layout', ''))
    returning id into v_f;
    insert into facade_materials (facade_id, material_code)
    select v_f, m from jsonb_array_elements_text(coalesce(f -> 'materials', '[]')) m
    where exists (select 1 from materials x where x.code = m)
    on conflict do nothing;
  end loop;

  insert into template_options (template_id, code, label, layer_name, sf_delta)
  select v_t, o ->> 'code', o ->> 'label', o ->> 'layer', coalesce((o ->> 'sf_delta')::int, 0)
  from jsonb_array_elements(coalesce(p -> 'options', '[]')) o
  on conflict (template_id, code) do nothing;

  insert into plan_checks (template_id, code, area, label, points, earned, detail)
  select v_t, c ->> 'code', c ->> 'area', c ->> 'label', (c ->> 'points')::numeric, (c ->> 'earned')::numeric, nullif(c ->> 'detail', '')
  from jsonb_array_elements(coalesce(p -> 'checks', '[]')) c;

  insert into jobs (kind, status, input, output, finished_at)
  values ('extract', 'succeeded', jsonb_build_object('plan', p ->> 'plan_code', 'file', p -> 'intake' ->> 'file'),
          jsonb_build_object('score', p -> 'score', 'route', case when v_review then 'review' else 'library' end), now())
  returning id into v_job;
  insert into audit_findings (job_id, template_id, rule_code, severity, message, details)
  select v_job, v_t, x ->> 'rule', (x ->> 'severity')::finding_severity, x ->> 'message', coalesce(x -> 'details', '{}')
  from jsonb_array_elements(coalesce(p -> 'findings', '[]')) x;
  -- the duplicate shows on the other plan too, as in the library audit
  insert into audit_findings (job_id, template_id, rule_code, severity, message, details)
  select v_job, o.id, 'DUP-CANDIDATE', 'warn',
         format('Possible duplicate of %s %s (%s): floor plan %s%% the same', p ->> 'plan_name', p ->> 'plan_code', p ->> 'division',
                round(((x -> 'details' -> 'parts' ->> 'plan')::numeric) * 100)),
         jsonb_build_object('other_code', p ->> 'plan_code', 'other_name', p ->> 'plan_name', 'other_division', p ->> 'division',
                            'score', x -> 'details' -> 'score', 'parts', x -> 'details' -> 'parts')
  from jsonb_array_elements(coalesce(p -> 'findings', '[]')) x
  join templates o on o.plan_code = x -> 'details' ->> 'other_code' and o.status <> 'retired'
  where x ->> 'rule' = 'DUP-CANDIDATE';

  insert into plan_similarity (template_a, template_b, score, parts)
  select least(v_t, o.id), greatest(v_t, o.id), (s ->> 'score')::numeric, s -> 'parts'
  from jsonb_array_elements(coalesce(p -> 'similar', '[]')) s
  join templates o on o.plan_code = s ->> 'code' and o.status <> 'retired'
  on conflict (template_a, template_b) do update set score = excluded.score, parts = excluded.parts;

  insert into plan_tasks (template_id, check_code, label, owner)
  select v_t, x ->> 'code', x ->> 'label', 'Library team' from jsonb_array_elements(coalesce(p -> 'tasks', '[]')) x;

  insert into activity (kind, title, detail, template_id, actor, href)
  values ('plan_added',
          case when v_review then format('%s %s added, waiting in Needs review', p ->> 'plan_name', p ->> 'plan_code')
               else format('%s %s added to the library', p ->> 'plan_name', p ->> 'plan_code') end,
          format('From %s; first score %s of 100', p -> 'intake' ->> 'file', p ->> 'score'),
          v_t, p -> 'intake' ->> 'by', case when v_review then '/plans/review' else '/plans/' || (p ->> 'plan_code') end);
  return jsonb_build_object('id', v_t, 'code', p ->> 'plan_code', 'route', case when v_review then 'review' else 'library' end);
end $$;
revoke all on function plan_add(jsonb) from public;

update plan_checks set label = 'Forma attributes complete' where code = 'META-ATTRS' and label <> 'Forma attributes complete';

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
    'assets', t.extra->'assets',                       -- images and files of a plan added through Plat (db/012)
    'intake', t.extra->'intake',                       -- who added it, from which file, when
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
alter view v_library set (security_invoker = true);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.plan_add(jsonb) from anon, authenticated;
  end if;
end $$;
