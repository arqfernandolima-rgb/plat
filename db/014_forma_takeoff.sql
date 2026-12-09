-- 014: quantities measured in Forma Takeoff. Run after 013. Idempotent.
--
-- A plan's takeoff package lives in the plan library project (templates.takeoff: project, package, link). Reading it
-- back (takeoff_record) puts the measured quantities into template_quantities with source 'forma_takeoff'. Two scopes:
--   all    measured on the floor plan (or any sheet that shows the whole item): the measured value replaces the line.
--   front  measured on a facade's elevation sheet, which shows the front only: the measured front replaces the line's
--          generated front part (front_qty) and the generated sides and rear stay. A line without a generated front part
--          is skipped, since there is nothing to compare it with.
-- The line keeps its generated value in generated_qty so the plan page can show the difference; a line no longer
-- measured goes back to its generated value (or away, if it never had one). Once the plan has quantities the cost
-- check (COST-TAKEOFF) passes and its takeoff task is done.

alter table template_quantities add column if not exists source text not null default 'generated';
alter table template_quantities add column if not exists generated_qty numeric(12,2);  -- generated total, when measured
alter table template_quantities add column if not exists front_qty numeric(12,2);      -- generated front part (facade lines)
alter table template_quantities add column if not exists measured_qty numeric(12,2);   -- what was measured in Forma
alter table template_quantities add column if not exists scope text;                   -- all | front, when measured
alter table templates add column if not exists takeoff jsonb not null default '{}'::jsonb;
  -- {project, package_id, package_name, url, classification, set_up_at, read_at, synced_at, items, types, rows, skipped}

-- p: {plan_code, takeoff: {...merged into templates.takeoff}, rows?: [{item, facade, option, qty, scope}], by}
-- rows absent = link only (package set up, nothing measured yet)
create or replace function takeoff_record(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_t       uuid;
  v_name    text;
  v_n       int := 0;
  v_back    int := 0;
  v_skipped jsonb := '[]'::jsonb;
  r         jsonb;
  q         template_quantities%rowtype;
  v_gen     numeric;
  v_meas    numeric;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') <> 'service_role' then
    raise exception 'takeoff_record needs the secret key';
  end if;
  select id, plan_name into v_t, v_name from templates where plan_code = p ->> 'plan_code' and status <> 'retired';
  if v_t is null then raise exception 'No plan %', p ->> 'plan_code'; end if;
  update templates set takeoff = takeoff || coalesce(p -> 'takeoff', '{}'::jsonb) where id = v_t;
  if p -> 'rows' is null then
    return jsonb_build_object('plan', p ->> 'plan_code', 'rows', 0);
  end if;

  -- lines no longer measured: back to the generated value, or away
  update template_quantities t set qty = t.generated_qty, source = 'generated', generated_qty = null,
         measured_qty = null, scope = null
  where t.template_id = v_t and t.source = 'forma_takeoff' and t.generated_qty is not null
    and not exists (select 1 from jsonb_array_elements(p -> 'rows') x
                    where x ->> 'item' = t.item_code and coalesce(x ->> 'facade', '') = t.facade_label
                      and coalesce(x ->> 'option', '') = t.option_code);
  get diagnostics v_back = row_count;
  delete from template_quantities t where t.template_id = v_t and t.source = 'forma_takeoff'
    and not exists (select 1 from jsonb_array_elements(p -> 'rows') x
                    where x ->> 'item' = t.item_code and coalesce(x ->> 'facade', '') = t.facade_label
                      and coalesce(x ->> 'option', '') = t.option_code);

  -- measured lines
  for r in select * from jsonb_array_elements(p -> 'rows') loop
    if not exists (select 1 from cost_items ci where ci.code = r ->> 'item') then
      v_skipped := v_skipped || jsonb_build_object('item', r ->> 'item', 'facade', r ->> 'facade', 'why', 'not a cost item');
      continue;
    end if;
    v_meas := round((r ->> 'qty')::numeric, 2);
    select * into q from template_quantities t
    where t.template_id = v_t and t.facade_label = coalesce(r ->> 'facade', '') and t.option_code = coalesce(r ->> 'option', '')
      and t.item_code = r ->> 'item';
    v_gen := case when q.template_id is null then null when q.source = 'generated' then q.qty else q.generated_qty end;
    if coalesce(r ->> 'scope', 'all') = 'front' then
      if q.template_id is null or q.front_qty is null then
        v_skipped := v_skipped || jsonb_build_object('item', r ->> 'item', 'facade', r ->> 'facade',
                                                     'why', 'no generated front area to compare with');
        continue;
      end if;
      update template_quantities t set qty = v_meas + greatest(v_gen - q.front_qty, 0), generated_qty = v_gen,
             measured_qty = v_meas, scope = 'front', source = 'forma_takeoff'
      where t.template_id = v_t and t.facade_label = q.facade_label and t.option_code = q.option_code
        and t.item_code = q.item_code;
    elsif q.template_id is null then
      insert into template_quantities (template_id, facade_label, option_code, item_code, qty, source, measured_qty, scope)
      values (v_t, coalesce(r ->> 'facade', ''), coalesce(r ->> 'option', ''), r ->> 'item', v_meas, 'forma_takeoff',
              v_meas, 'all');
    else
      update template_quantities t set qty = v_meas, generated_qty = v_gen, measured_qty = v_meas, scope = 'all',
             source = 'forma_takeoff'
      where t.template_id = v_t and t.facade_label = q.facade_label and t.option_code = q.option_code
        and t.item_code = q.item_code;
    end if;
    v_n := v_n + 1;
  end loop;

  -- the cost check and the takeoff task
  update plan_checks set earned = points, detail = null, checked_at = now()
  where template_id = v_t and code = 'COST-TAKEOFF'
    and exists (select 1 from template_quantities t where t.template_id = v_t);
  update plan_tasks set status = 'done' where template_id = v_t and check_code = 'COST-TAKEOFF' and status = 'open';

  update templates set takeoff = takeoff || jsonb_build_object('synced_at', now(), 'rows', v_n, 'skipped', v_skipped)
  where id = v_t;
  if v_n > 0 and not exists (select 1 from activity a where a.kind = 'takeoff_measured' and a.template_id = v_t
                             and a.at > now() - interval '1 hour') then
    insert into activity (kind, title, detail, template_id, actor, href)
    values ('takeoff_measured', v_name || ' ' || (p ->> 'plan_code') || ': takeoff read from Forma Takeoff',
            v_n || ' measured quantities priced with the division''s unit costs.', v_t, p ->> 'by',
            '/plans/' || (p ->> 'plan_code') || '#takeoff');
  end if;
  return jsonb_build_object('plan', p ->> 'plan_code', 'rows', v_n, 'restored', v_back, 'skipped', v_skipped);
end $$;
revoke all on function takeoff_record(jsonb) from public;

-- What the plan page shows about the takeoff: the package in Forma and each measured line next to what Plat generated
-- for the same scope (the whole line, or the front part for a facade measured on its elevation).
create or replace view v_takeoff as
select t.plan_code, t.takeoff,
  (select coalesce(jsonb_agg(jsonb_build_object(
            'item', q.item_code, 'description', ci.description, 'unit', ci.unit, 'facade', q.facade_label,
            'option', q.option_code, 'scope', q.scope, 'measured', q.measured_qty,
            'compare', case when q.scope = 'front' then q.front_qty else q.generated_qty end,
            'qty', q.qty, 'generated', q.generated_qty) order by ci.sort, q.facade_label, q.option_code),
          '[]'::jsonb)
   from template_quantities q join cost_items ci on ci.code = q.item_code
   where q.template_id = t.id and q.source = 'forma_takeoff') as measured
from templates t
where t.takeoff <> '{}'::jsonb;
alter view v_takeoff set (security_invoker = true);

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    return;
  end if;
  grant select on public.v_takeoff to anon, authenticated;
  revoke execute on function public.takeoff_record(jsonb) from anon, authenticated;
end $$;
