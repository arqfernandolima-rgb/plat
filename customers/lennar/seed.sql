-- Lennar demo dataset for Plat (run after db/001-003). Public Lennar names; generated geometry.
begin;

insert into divisions (code, name, state, code_confirmed) values ('HOU', 'Houston', 'TX', true);
insert into divisions (code, name, state, code_confirmed) values ('TPA', 'Tampa', 'FL', false);
insert into divisions (code, name, state, code_confirmed) values ('CLT', 'Charlotte', 'NC', false);

insert into collections (division_id, name) select id, 'Watermill' from divisions where code = 'HOU';
insert into collections (division_id, name) select id, 'Wildflower' from divisions where code = 'HOU';
insert into collections (division_id, name) select id, 'Icon' from divisions where code = 'HOU';
insert into collections (division_id, name) select id, 'The Manors' from divisions where code = 'TPA';
insert into collections (division_id, name) select id, 'The Estates' from divisions where code = 'TPA';
insert into collections (division_id, name) select id, 'The Executives' from divisions where code = 'TPA';
insert into collections (division_id, name) select id, 'The Vines - Chase' from divisions where code = 'CLT';
insert into collections (division_id, name) select id, 'Legends' from divisions where code = 'CLT';

insert into archetypes (id, name, stories, lot_width_min_ft, lot_width_max_ft, sf_min, sf_max, rules) values ('A1', 'Single-story starter', 1, 40, 45, 1300, 1750, '{"secondary_bedrooms": "matched size, 11'' x 12'' (flex 10''-12'' wide)", "owner_bedroom": "one step up from secondary: 12'' x 14'', capped at 13'' x 15''", "wet_core": "Bath 2 and owner''s bath back-to-back on one wall; kitchen sink backs onto owner''s bath; laundry adjacent", "baths": "Bath 2 standard 5'' x 8''; owner''s bath 6'' x 8'' (shower, single vanity, WC)", "rear_depth": "22'' base; extra depth goes to family room first"}'::jsonb);
insert into archetypes (id, name, stories, lot_width_min_ft, lot_width_max_ft, sf_min, sf_max, rules) values ('A2', 'Two-story, owner''s suite down', 2, 40, 45, 1950, 2500, '{"zoning": "owner''s suite in a private first-floor corner; game room or loft and secondary bedrooms up"}'::jsonb);
insert into archetypes (id, name, stories, lot_width_min_ft, lot_width_max_ft, sf_min, sf_max, rules) values ('A3', 'Two-story, bedrooms up', 2, 45, 45, 1850, 2600, '{"zoning": "open living down, optional guest bedroom down; owner''s suite, bedrooms, loft up"}'::jsonb);
insert into archetypes (id, name, stories, lot_width_min_ft, lot_width_max_ft, sf_min, sf_max, rules) values ('A4', 'Single-story split bedroom', 1, 50, 50, 1800, 1950, '{"zoning": "secondary wing on one side, living center, owner''s suite rear corner, optional flex"}'::jsonb);
insert into archetypes (id, name, stories, lot_width_min_ft, lot_width_max_ft, sf_min, sf_max, rules) values ('A5', 'Single-story move-up', 1, 60, 60, 2300, 2700, '{"zoning": "secondary bedrooms off entry, den at front, living onto covered patio, owner''s suite rear"}'::jsonb);
insert into archetypes (id, name, stories, lot_width_min_ft, lot_width_max_ft, sf_min, sf_max, rules) values ('A6', 'Next Gen single-story', 1, 60, 60, 2500, 3050, '{"zoning": "main home plus attached suite with own entry, kitchenette, bedroom, bath"}'::jsonb);
insert into archetypes (id, name, stories, lot_width_min_ft, lot_width_max_ft, sf_min, sf_max, rules) values ('A7', 'Next Gen two-story', 2, 60, 70, 3400, 3900, '{"zoning": "suite with own garage down; owner''s suite, bedrooms, loft up"}'::jsonb);
insert into archetypes (id, name, stories, lot_width_min_ft, lot_width_max_ft, sf_min, sf_max, rules) values ('A8', 'Townhome, owner''s suite down', 2, 20, 24, 1800, 2000, '{"zoning": "open living and owner''s suite down; loft and two bedrooms up; interior and end units"}'::jsonb);

insert into materials (code, description, category, source_url) values ('ROF-01', 'Dimensional asphalt shingle roof', 'roof', 'https://www.lennar.com/new-homes/florida/treasure-coast/stuart/pepperwood/beachstone');
insert into materials (code, description, category, source_url) values ('ROF-02', '3-tab asphalt shingle roof, installed per manufacturer''s specifications', 'roof', 'https://archives.ci.zephyrhills.fl.us/WebLink/0/doc/269400/Page4.aspx');
insert into materials (code, description, category, source_url) values ('ROF-03', 'Concrete tile roof', 'roof', null);
insert into materials (code, description, category, source_url) values ('ROF-04', 'Standing seam metal roof at porch', 'roof', null);
insert into materials (code, description, category, source_url) values ('STC-01', 'Textured cementitious finish (stucco) on CMU', 'wall', 'https://archives.ci.zephyrhills.fl.us/WebLink/0/doc/269400/Page4.aspx');
insert into materials (code, description, category, source_url) values ('BRK-01', 'Brick veneer', 'wall', 'https://www.lennar.com/new-homes/texas/houston/hockley/the-grand-prairie/watermill-collection/littleton/22620895219');
insert into materials (code, description, category, source_url) values ('STN-01', 'Manufactured stone veneer accent', 'wall', 'https://jome.com/new-home/nc/2420759-13017-cinnamon-fern-ln-mint-hill-nc-28227');
insert into materials (code, description, category, source_url) values ('SID-01', 'Fiber cement horizontal lap siding', 'wall', 'https://jome.com/new-home/nc/2420759-13017-cinnamon-fern-ln-mint-hill-nc-28227');
insert into materials (code, description, category, source_url) values ('SID-02', 'Fiber cement board-and-batten siding', 'wall', 'https://www.lennar.com/new-homes/texas/houston/hockley/the-grand-prairie/watermill-collection/littleton/22620895219');
insert into materials (code, description, category, source_url) values ('TRM-01', '6" fascia, typical', 'trim', 'https://archives.ci.zephyrhills.fl.us/WebLink/0/doc/269400/Page4.aspx');
insert into materials (code, description, category, source_url) values ('TRM-02', 'Stucco bands and horizontal accents', 'trim', null);
insert into materials (code, description, category, source_url) values ('TRM-03', 'Exposed rafter tails and decorative brackets', 'trim', null);
insert into materials (code, description, category, source_url) values ('SHT-01', 'Louvered vinyl shutters', 'trim', null);
insert into materials (code, description, category, source_url) values ('POR-01', 'Covered front porch', 'porch', null);
insert into materials (code, description, category, source_url) values ('WIN-01', 'Low-E insulated vinyl windows', 'opening', 'https://www.lennar.com/new-homes/texas/houston/conroe/spring-branch-crossing/idlewood/included');
insert into materials (code, description, category, source_url) values ('WIN-02', 'Impact-resistant windows', 'opening', null);
insert into materials (code, description, category, source_url) values ('DOR-01', 'Insulated fiberglass front door', 'opening', 'https://www.lennar.com/new-homes/texas/houston/conroe/spring-branch-crossing/idlewood/included');
insert into materials (code, description, category, source_url) values ('GAR-01', 'Sectional garage door with opener', 'opening', null);
insert into materials (code, description, category, source_url) values ('DRV-01', 'Brick paver driveway and walkway', 'site', null);
insert into materials (code, description, category, source_url) values ('ELV-01', 'Roof pitch 5:12 U.N.O., 12" overhang U.N.O.', 'note', 'https://archives.ci.zephyrhills.fl.us/WebLink/0/doc/269400/Page4.aspx');

insert into communities (division_id, name, city, state) select id, 'Grand Magnolia', 'Magnolia', 'TX' from divisions where code = 'HOU';
insert into communities (division_id, name, city, state) select id, 'Connerton', 'Land O'' Lakes', 'FL' from divisions where code = 'TPA';
insert into communities (division_id, name, city, state) select id, 'The Vines', 'Charlotte', 'NC' from divisions where code = 'CLT';


-- first template: Beckman (A1), generated package 1318_Beckman_L
insert into templates (division_id, collection_id, archetype_id, plan_code, plan_name, revision, status, product_type, stories, beds, baths_full, baths_half, garage_bays, garage_load, heated_sf, footprint_w_ft, footprint_d_ft, min_lot_width_ft, foundation, owner_suite, next_gen, flex_room, plate_height_ft, roof_pitch, public_reference, extra, search_text)
select d.id, c.id, 'A1', '1318', 'Beckman', 2, 'released', 'single_family', 1, 3, 2, 0, 2, 'front', 1317, 35, 51, 45, 'slab', 'main floor, rear corner', false, false, 9, '5:12 main, 8:12 front gables', '{"name": "Beckman", "community": "Grand Magnolia", "beds": 3, "baths": 2, "garage": 2, "sf": 1318, "url": "https://www.lennar.com/new-homes/texas/houston/magnolia/grand-magnolia/watermill-collection/beckman"}'::jsonb, '{"wet_rooms_sf": 130, "variant": "A1-45-3BR-compact", "generated": true}'::jsonb, 'Beckman 1318 Watermill Houston single-story one story ranch 3 bedroom 2 bath 2-car front-load garage owner''s suite main floor, rear corner starter Traditional Dutch gable Brick and stone Brick veneer Insulated fiberglass front door Sectional garage door with opener Covered front porch Dimensional asphalt shingle roof Louvered vinyl shutters Fiber cement horizontal lap siding Fiber cement board-and-batten siding Manufactured stone veneer accent 6" fascia, typical Low-E insulated vinyl windows'
from divisions d join collections c on c.division_id = d.id and c.name = 'Watermill' where d.code = 'HOU';
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'garage', 'Garage', 'uncond', 20, 22, 440);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'porch', 'Porch', 'uncond', 4, 7, 28);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'hall', 'Entry', 'service', 4, 22, 88);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'bed2', 'Bed 2', 'secondary', 11, 12, 132);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'bed3', 'Bed 3', 'secondary', 11, 12, 132);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'bath2', 'Bath 2', 'wet', 8, 5, 40);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'linen', 'Linen', 'service', 3, 5, 15);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'pantry', 'Pantry', 'service', 6, 7, 42);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'drop', 'Drop Zone', 'service', 8, 7, 56);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'laundry', 'Laundry', 'wet', 6, 7, 42);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'kitchen', 'Kitchen', 'living', 23, 9, 207);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'dining', 'Dining', 'living', 23, 6, 138);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'family', 'Family', 'living', 23, 7, 161);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'ownbath', 'Owner''s Bath', 'wet', 6, 8, 48);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'wic', 'WIC', 'owner', 6, 8, 48);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'ownbed', 'Owner''s Bedroom', 'owner', 12, 14, 168);
insert into template_rooms (template_id, room_id, name, room_type, w_ft, d_ft, area_sf) values ((select id from templates where plan_code = '1318' and revision = 2), 'patio', 'Covered Patio', 'uncond', 16, 10, 160);
insert into facades (template_id, label, style, description, layout_name) values ((select id from templates where plan_code = '1318' and revision = 2), 'P', 'Traditional', 'Brick front, louvered shutters, recessed covered porch, front gable over garage', 'A2.1 Elevation - Facade P');
insert into facade_materials (facade_id, material_code) select id, 'BRK-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'P';
insert into facade_materials (facade_id, material_code) select id, 'DOR-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'P';
insert into facade_materials (facade_id, material_code) select id, 'GAR-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'P';
insert into facade_materials (facade_id, material_code) select id, 'POR-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'P';
insert into facade_materials (facade_id, material_code) select id, 'ROF-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'P';
insert into facade_materials (facade_id, material_code) select id, 'SHT-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'P';
insert into facade_materials (facade_id, material_code) select id, 'SID-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'P';
insert into facade_materials (facade_id, material_code) select id, 'TRM-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'P';
insert into facade_materials (facade_id, material_code) select id, 'WIN-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'P';
insert into facades (template_id, label, style, description, layout_name) values ((select id from templates where plan_code = '1318' and revision = 2), 'Q', 'Dutch gable', 'Brick wainscot, lap siding above, shutters, Dutch-gable roof peak', 'A2.2 Elevation - Facade Q');
insert into facade_materials (facade_id, material_code) select id, 'BRK-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'Q';
insert into facade_materials (facade_id, material_code) select id, 'DOR-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'Q';
insert into facade_materials (facade_id, material_code) select id, 'GAR-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'Q';
insert into facade_materials (facade_id, material_code) select id, 'POR-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'Q';
insert into facade_materials (facade_id, material_code) select id, 'ROF-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'Q';
insert into facade_materials (facade_id, material_code) select id, 'SHT-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'Q';
insert into facade_materials (facade_id, material_code) select id, 'SID-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'Q';
insert into facade_materials (facade_id, material_code) select id, 'TRM-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'Q';
insert into facade_materials (facade_id, material_code) select id, 'WIN-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'Q';
insert into facades (template_id, label, style, description, layout_name) values ((select id from templates where plan_code = '1318' and revision = 2), 'S', 'Brick and stone', 'Stone wainscot, brick above, shutters, Dutch-gable peak and bedroom gable with batten', 'A2.3 Elevation - Facade S');
insert into facade_materials (facade_id, material_code) select id, 'BRK-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'S';
insert into facade_materials (facade_id, material_code) select id, 'DOR-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'S';
insert into facade_materials (facade_id, material_code) select id, 'GAR-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'S';
insert into facade_materials (facade_id, material_code) select id, 'POR-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'S';
insert into facade_materials (facade_id, material_code) select id, 'ROF-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'S';
insert into facade_materials (facade_id, material_code) select id, 'SHT-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'S';
insert into facade_materials (facade_id, material_code) select id, 'SID-02' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'S';
insert into facade_materials (facade_id, material_code) select id, 'STN-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'S';
insert into facade_materials (facade_id, material_code) select id, 'TRM-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'S';
insert into facade_materials (facade_id, material_code) select id, 'WIN-01' from facades where template_id = (select id from templates where plan_code = '1318' and revision = 2) and label = 'S';
insert into template_options (template_id, code, label, layer_name) values ((select id from templates where plan_code = '1318' and revision = 2), 'OPT-PATIO-EXT', 'Extended covered patio +6''', 'OPT-PATIO-EXT');

commit;
