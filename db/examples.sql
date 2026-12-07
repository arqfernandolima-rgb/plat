-- Example queries the web app runs. The self-test block at the bottom inserts demo rows and rolls back.

-- 1) Search: Claude turns "single story 3 bed with a stone front under 1,500 sf that fits a 45' lot"
--    into {stories: 1, beds_min: 3, heated_sf_max: 1500, lot_width_max: 45, text: "stone"}; the API runs:
--    (parameters shown inline; the API binds them)
select c.plan_code, c.plan_name, c.division, c.collection, c.beds, c.baths_full, c.heated_sf,
       c.min_lot_width_ft, c.styles,
       ts_rank(t.search_tsv, websearch_to_tsquery('english', 'stone')) as text_rank
from v_template_cards c
join templates t on t.id = c.id
where c.status = 'released'
  and c.stories = 1
  and c.beds >= 3
  and c.heated_sf <= 1500
  and c.min_lot_width_ft <= 45
  and t.search_tsv @@ websearch_to_tsquery('english', 'stone')
order by text_rank desc, c.heated_sf;

-- 2) Community models whose template has a newer version (flag, never auto-update)
select * from v_stale_community_models;

-- 3) Lot plans behind their community model, excluding lots already under construction
select * from v_stale_lot_plans;

-- 4) Duplicate candidates across divisions (same mirror-invariant fingerprint)
select * from v_duplicate_candidates;

-- 5) ACC write-through backlog for the sync worker
select f.file_name, s.acc_name, s.db_value, s.acc_value, s.status
from attribute_sync s join acc_files f on f.id = s.acc_file_id
where s.status in ('pending', 'drift', 'error')
order by s.updated_at;

-- ---------------------------------------------------------------- self-test (rolls back)
begin;
-- template file at ACC version 3
insert into acc_files (hub_id, project_id, folder_urn, item_urn, version_urn, version_number, file_name, role)
values ('b.hub', 'b.lib', 'urn:folder:masters', 'urn:item:beckman', 'urn:item:beckman?version=3', 3, '1318_Beckman_L.dwg', 'plan_dwg');
update templates set dwg_file_id = (select id from acc_files where item_urn = 'urn:item:beckman'),
       fingerprint = 'fp-a1-35x51-v1' where plan_code = '1318';
-- community model saved from version 2, then its own file at version 1
insert into acc_files (hub_id, project_id, folder_urn, item_urn, version_urn, version_number, file_name, role)
values ('b.hub', 'b.gm', 'urn:folder:models', 'urn:item:gm-beckman', 'urn:item:gm-beckman?version=1', 1, 'GM_Beckman.dwg', 'plan_dwg');
insert into community_models (community_id, template_id, source_version_urn, source_version_number, model_name, dwg_file_id)
select co.id, t.id, 'urn:item:beckman?version=2', 2, 'Beckman', f.id
from communities co, templates t, acc_files f
where co.name = 'Grand Magnolia' and t.plan_code = '1318' and f.item_urn = 'urn:item:gm-beckman';
-- a sold lot generated from model version 1, then the model moves to version 2
insert into lots (community_id, lot_number, status) select id, '14', 'plans_generated' from communities where name = 'Grand Magnolia';
insert into lot_plans (lot_id, community_model_id, source_version_urn, source_version_number, facade_label, swing)
select l.id, cm.id, 'urn:item:gm-beckman?version=1', 1, 'Q', 'R' from lots l, community_models cm
where l.lot_number = '14' and cm.model_name = 'Beckman';
update acc_files set version_number = 2, version_urn = 'urn:item:gm-beckman?version=2' where item_urn = 'urn:item:gm-beckman';
-- a Charlotte copy of the same geometry under another name
insert into templates (division_id, plan_code, plan_name, stories, beds, baths_full, heated_sf, fingerprint)
select id, '2205', 'Ashby', 1, 3, 2, 1317, 'fp-a1-35x51-v1' from divisions where code = 'CLT';

select 'stale models' as check, count(*) from v_stale_community_models
union all select 'stale lot plans', count(*) from v_stale_lot_plans
union all select 'duplicate pairs', count(*) from v_duplicate_candidates
union all select 'search hits', count(*) from templates t
  where t.stories = 1 and t.beds >= 3 and t.search_tsv @@ websearch_to_tsquery('english', 'stone');
rollback;
