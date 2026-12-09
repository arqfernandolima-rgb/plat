-- Takeoff workbooks edited in Forma come back into Plat.
-- Each plan's quantity takeoff is an Excel workbook in its Takeoff folder in the plan library project (db/011). When
-- someone saves a new version (Excel through Desktop Connector, or an upload), the Forma webhook hands it to Plat, which
-- reads the Takeoff sheet and calls takeoff_workbook_record():
-- - a unit cost that differs from the division's price changes that price for the whole division (unit_costs), so every
--   plan in the division that uses the item is repriced;
-- - a quantity that differs changes that plan's takeoff line (template_quantities).
-- It records the version, posts a "Cost update" to the feed and puts a note on every repriced plan (extra.cost_update);
-- the app then publishes a new version of each repriced plan's workbook, so Forma and the site agree. Service role only.
-- Run after 015. Idempotent.

alter table unit_costs add column if not exists edited_at timestamptz;
alter table unit_costs add column if not exists edited_by text;

create or replace function takeoff_workbook_record(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  f        acc_files%rowtype;
  t        templates%rowtype;
  v_div    text;
  v_new    int := (p ->> 'version_number')::int;
  v_item   text;
  v_desc   text;
  v_unit   text;
  v_low    numeric;
  v_high   numeric;
  u_low    numeric;
  u_high   numeric;
  l        jsonb;
  v_fac    text;
  v_opt    text;
  v_qty    numeric;
  q        numeric;
  prices   jsonb := '[]'::jsonb;
  qtys     jsonb := '[]'::jsonb;
  skipped  jsonb := '[]'::jsonb;
  affected text[];
  upd      jsonb;
  v_title  text;
  v_detail text;
  money    text := 'FM$999,990.00';
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') <> 'service_role' then
    raise exception 'takeoff_workbook_record needs the secret key';
  end if;
  select * into f from acc_files where item_urn = p ->> 'item_urn';
  if f.id is null or f.template_id is null then return jsonb_build_object('kind', 'unknown'); end if;
  if f.version_number >= v_new then return jsonb_build_object('kind', 'seen', 'file', f.file_name, 'version', v_new); end if;
  select * into t from templates where id = f.template_id;
  select d.name into v_div from divisions d where d.id = t.division_id;

  -- prices: per item, the first line whose unit costs differ from the division's
  for v_item in select distinct x ->> 'item' from jsonb_array_elements(coalesce(p -> 'lines', '[]'::jsonb)) x loop
    select u.low, u.high, ci.description, ci.unit into u_low, u_high, v_desc, v_unit
    from unit_costs u join cost_items ci on ci.code = u.item_code
    where u.division_id = t.division_id and u.item_code = v_item;
    if u_low is null then continue; end if;
    select round((x ->> 'low')::numeric, 2), round((x ->> 'high')::numeric, 2) into v_low, v_high
    from jsonb_array_elements(p -> 'lines') x
    where x ->> 'item' = v_item and jsonb_typeof(x -> 'low') = 'number' and jsonb_typeof(x -> 'high') = 'number'
      and (round((x ->> 'low')::numeric, 2) <> u_low or round((x ->> 'high')::numeric, 2) <> u_high)
    limit 1;
    if v_low is null then continue; end if;
    if v_low < 0 or v_high < v_low then
      skipped := skipped || jsonb_build_object('item', v_item, 'why', 'unit cost high is below low');
      continue;
    end if;
    update unit_costs set low = v_low, high = v_high, edited_at = now(), edited_by = p ->> 'by'
    where division_id = t.division_id and item_code = v_item;
    prices := prices || jsonb_build_object('item', v_item, 'description', v_desc, 'unit', v_unit,
                                           'from', jsonb_build_array(u_low, u_high), 'to', jsonb_build_array(v_low, v_high));
  end loop;

  -- quantities: this plan's lines that changed
  for l in select * from jsonb_array_elements(coalesce(p -> 'lines', '[]'::jsonb)) loop
    if jsonb_typeof(l -> 'qty') <> 'number' then continue; end if;
    v_fac := coalesce(l ->> 'facade', '');
    v_opt := coalesce(l ->> 'option', '');
    v_qty := round((l ->> 'qty')::numeric, 2);
    select qy.qty into q from template_quantities qy
    where qy.template_id = t.id and qy.facade_label = v_fac and qy.option_code = v_opt and qy.item_code = l ->> 'item';
    if q is null or q = v_qty or v_qty < 0 then continue; end if;
    update template_quantities set qty = v_qty
    where template_id = t.id and facade_label = v_fac and option_code = v_opt and item_code = l ->> 'item';
    select ci.description, ci.unit into v_desc, v_unit from cost_items ci where ci.code = l ->> 'item';
    qtys := qtys || jsonb_build_object('item', l ->> 'item', 'description', v_desc, 'unit', v_unit,
                                       'facade', v_fac, 'option', v_opt, 'from', q, 'to', v_qty);
  end loop;

  update acc_files set version_urn = p ->> 'version_urn', version_number = v_new,
         file_name = coalesce(p ->> 'file_name', file_name), size_bytes = coalesce(nullif(p ->> 'size', '')::bigint, size_bytes),
         modified_by = coalesce(p ->> 'by', modified_by), modified_at = coalesce(nullif(p ->> 'at', '')::timestamptz, now()),
         last_seen_at = now()
  where id = f.id;

  if jsonb_array_length(prices) = 0 and jsonb_array_length(qtys) = 0 then
    insert into jobs (kind, status, input, output, finished_at)
    values ('sync_version', 'succeeded', jsonb_build_object('file', f.file_name, 'version', v_new),
            jsonb_build_object('takeoff', 'no changes'), now());
    return jsonb_build_object('kind', 'takeoff', 'plan', t.plan_code, 'changes', 0, 'skipped', skipped, 'affected', '[]'::jsonb);
  end if;

  -- every plan this repriced: the division's plans using a repriced item, and this one
  select array_agg(distinct x.code order by x.code) into affected from (
    select t2.plan_code as code from templates t2
    join template_quantities q2 on q2.template_id = t2.id
    where t2.division_id = t.division_id and t2.status <> 'retired'
      and q2.item_code in (select pr ->> 'item' from jsonb_array_elements(prices) pr)
    union select t.plan_code) x;

  upd := jsonb_build_object('number', v_new, 'by', p ->> 'by', 'at', coalesce(p ->> 'at', now()::text), 'file', f.file_name,
                            'division', v_div, 'plan', t.plan_code || ' ' || t.plan_name, 'prices', prices,
                            'plans', cardinality(affected));
  update templates set extra = coalesce(extra, '{}'::jsonb)
    || jsonb_build_object('cost_update', upd || jsonb_build_object('source', templates.id = t.id,
                                                                   'quantities', case when templates.id = t.id then qtys else '[]'::jsonb end))
  where plan_code = any(affected) and status <> 'retired';

  if jsonb_array_length(prices) = 1 then
    v_title := (prices -> 0 ->> 'description') || ' repriced in ' || v_div;
    v_detail := to_char((prices -> 0 -> 'from' ->> 0)::numeric, money) || '–' || ltrim(to_char((prices -> 0 -> 'from' ->> 1)::numeric, money))
      || ' → ' || to_char((prices -> 0 -> 'to' ->> 0)::numeric, money) || '–' || ltrim(to_char((prices -> 0 -> 'to' ->> 1)::numeric, money))
      || ' per ' || (prices -> 0 ->> 'unit') || ', from ' || t.plan_name || ' ' || t.plan_code || '''s takeoff in Forma; '
      || cardinality(affected) || case when cardinality(affected) = 1 then ' plan repriced.' else ' plans repriced.' end;
  elsif jsonb_array_length(prices) > 1 then
    v_title := jsonb_array_length(prices) || ' unit costs repriced in ' || v_div;
    v_detail := (select string_agg(x ->> 'description', ', ') from jsonb_array_elements(prices) x)
      || ', from ' || t.plan_name || ' ' || t.plan_code || '''s takeoff in Forma; ' || cardinality(affected) || ' plans repriced.';
  else
    v_title := t.plan_name || ' ' || t.plan_code || ': takeoff quantities edited in Forma';
    v_detail := (select string_agg((x ->> 'description') || ' ' || to_char((x ->> 'from')::numeric, 'FM999,990.##') || ' → '
                                   || to_char((x ->> 'to')::numeric, 'FM999,990.##') || ' ' || (x ->> 'unit'), '; ')
                 from jsonb_array_elements(qtys) x) || '.';
  end if;
  v_title := regexp_replace(v_title, '\s+$', '');
  insert into activity (kind, title, detail, template_id, actor, href)
  values ('cost_update', v_title, replace(v_detail, ' .', '.'), t.id, p ->> 'by', '/plans/' || t.plan_code);
  insert into jobs (kind, status, input, output, finished_at)
  values ('sync_version', 'succeeded', jsonb_build_object('file', f.file_name, 'version', v_new),
          jsonb_build_object('prices', prices, 'quantities', qtys, 'repriced', to_jsonb(affected)), now());
  return jsonb_build_object('kind', 'takeoff', 'plan', t.plan_code, 'changes', jsonb_array_length(prices) + jsonb_array_length(qtys),
                            'prices', prices, 'quantities', qtys, 'skipped', skipped, 'affected', to_jsonb(affected));
end $$;
revoke all on function takeoff_workbook_record(jsonb) from public;

-- v_forma as in 015, plus the plan's latest cost update from Forma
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
  t.extra -> 'forma_version' as latest,
  t.extra -> 'cost_update' as cost_update
from templates t
where t.status <> 'retired';
alter view v_forma set (security_invoker = true);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.takeoff_workbook_record(jsonb) from anon, authenticated;
    grant select on public.v_forma to anon, authenticated;
  end if;
end $$;
