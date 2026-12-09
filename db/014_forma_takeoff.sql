-- 014: quantities measured in Forma Takeoff. Run after 013. Idempotent.
--
-- A plan's takeoff package lives in the plan library project (templates.takeoff: project, package, link). Reading it
-- back (takeoff_record) puts the measured quantities into template_quantities with source 'forma_takeoff': a measured
-- line replaces the generated one for the same facade, option and cost item, which keeps its generated value in
-- generated_qty so the plan page can show the difference. A line no longer measured goes back to its generated value
-- (or away, if it never had one). The cost check (COST-TAKEOFF) passes once the plan has quantities, and its takeoff
-- task is done.

alter table template_quantities add column if not exists source text not null default 'generated';
alter table template_quantities add column if not exists generated_qty numeric(12,2);
alter table templates add column if not exists takeoff jsonb not null default '{}'::jsonb;
  -- {project, package_id, package_name, url, classification, synced_at, items, types, by}

-- p: {plan_code, takeoff: {...merged into templates.takeoff}, rows?: [{item, facade, option, qty}], by}
-- rows absent = link only (package set up, nothing measured yet)
create or replace function takeoff_record(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_t     uuid;
  v_name  text;
  v_n     int := 0;
  v_back  int := 0;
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
  with gone as (
    select q.facade_label, q.option_code, q.item_code from template_quantities q
    where q.template_id = v_t and q.source = 'forma_takeoff'
      and not exists (select 1 from jsonb_array_elements(p -> 'rows') x
                      where x ->> 'item' = q.item_code and coalesce(x ->> 'facade', '') = q.facade_label
                        and coalesce(x ->> 'option', '') = q.option_code)
  )
  update template_quantities q set qty = q.generated_qty, source = 'generated', generated_qty = null
  from gone g where q.template_id = v_t and q.facade_label = g.facade_label and q.option_code = g.option_code
    and q.item_code = g.item_code and q.generated_qty is not null;
  get diagnostics v_back = row_count;
  delete from template_quantities q where q.template_id = v_t and q.source = 'forma_takeoff'
    and not exists (select 1 from jsonb_array_elements(p -> 'rows') x
                    where x ->> 'item' = q.item_code and coalesce(x ->> 'facade', '') = q.facade_label
                      and coalesce(x ->> 'option', '') = q.option_code);

  -- measured lines
  insert into template_quantities (template_id, facade_label, option_code, item_code, qty, source)
  select v_t, coalesce(x ->> 'facade', ''), coalesce(x ->> 'option', ''), x ->> 'item', round((x ->> 'qty')::numeric, 2),
         'forma_takeoff'
  from jsonb_array_elements(p -> 'rows') x
  where exists (select 1 from cost_items ci where ci.code = x ->> 'item')
  on conflict (template_id, facade_label, option_code, item_code) do update
    set generated_qty = case when template_quantities.source = 'generated' then template_quantities.qty
                             else template_quantities.generated_qty end,
        qty = excluded.qty, source = 'forma_takeoff';
  get diagnostics v_n = row_count;

  -- the cost check and the takeoff task
  update plan_checks set earned = points, detail = null, checked_at = now()
  where template_id = v_t and code = 'COST-TAKEOFF'
    and exists (select 1 from template_quantities q where q.template_id = v_t);
  update plan_tasks set status = 'done' where template_id = v_t and check_code = 'COST-TAKEOFF' and status = 'open';

  update templates set takeoff = takeoff || jsonb_build_object('synced_at', now(), 'rows', v_n) where id = v_t;
  if v_n > 0 and not exists (select 1 from activity a where a.kind = 'takeoff_measured' and a.template_id = v_t
                             and a.at > now() - interval '1 hour') then
    insert into activity (kind, title, detail, template_id, actor, href)
    values ('takeoff_measured', v_name || ' ' || (p ->> 'plan_code') || ': takeoff read from Forma Takeoff',
            v_n || ' measured quantities priced with the division''s unit costs.', v_t, p ->> 'by',
            '/plans/' || (p ->> 'plan_code') || '#cost');
  end if;
  return jsonb_build_object('plan', p ->> 'plan_code', 'rows', v_n, 'restored', v_back);
end $$;
revoke all on function takeoff_record(jsonb) from public;

-- What the plan page shows about the takeoff: the package in Forma and the measured lines next to the generated ones.
create or replace view v_takeoff as
select t.plan_code, t.takeoff,
  (select coalesce(jsonb_agg(jsonb_build_object(
            'item', q.item_code, 'description', ci.description, 'unit', ci.unit, 'facade', q.facade_label,
            'option', q.option_code, 'qty', q.qty, 'generated', q.generated_qty) order by ci.sort, q.facade_label, q.option_code),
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
