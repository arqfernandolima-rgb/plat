-- Library read model: one JSON document per template, shaped for the web app's library grid and detail page.
-- The web app reads it through PostgREST (GET /rest/v1/v_library?select=doc) or, without a database,
-- from web/src/data/library.json, which db/snapshot.sh exports from this same view.

create or replace view v_library as
select t.id, t.plan_code, t.plan_name, t.status,
  jsonb_build_object(
    'id', t.id,
    'plan_code', t.plan_code,
    'plan_name', t.plan_name,
    'revision', t.revision,
    'status', t.status,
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
                from template_options o where o.template_id = t.id)
  ) as doc
from templates t
join divisions d on d.id = t.division_id
left join collections c on c.id = t.collection_id
left join archetypes a on a.id = t.archetype_id;
