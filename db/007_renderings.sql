-- 007: AI renderings. A rendering is generated from a facade's elevation drawing (the house) plus a style reference
-- from the builder's public listing images (camera, light, landscaping), checked automatically against the drawing,
-- and approved by a person. Approved renderings earn the REND-FACADES points of the completeness score.
-- Safe to re-run.

alter table renderings add column if not exists variant      text not null default 'drawing'; -- drawing | photo
alter table renderings add column if not exists image_url    text;            -- public URL in the renderings bucket
alter table renderings add column if not exists reference_url text;           -- style reference used as input (not stored)
alter table renderings add column if not exists model        text;
alter table renderings add column if not exists check_result jsonb;           -- automatic check against the drawing
alter table renderings add column if not exists attempts     int not null default 1;
alter table renderings add column if not exists scene        text;            -- the touch of life asked for
alter table renderings add column if not exists decided_by   text;
alter table renderings add column if not exists note         text;
do $$ begin
  alter table renderings add constraint renderings_variant check (variant in ('drawing', 'photo'));
exception when duplicate_object then null; end $$;

-- Images live in a public storage bucket; only the service role writes to it.
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public) values ('renderings', 'renderings', true) on conflict (id) do nothing;
  end if;
end $$;

create or replace view v_renderings as
select r.id, t.plan_code, t.plan_name, d.code as division, f.label as facade, f.style, r.variant, r.status,
       r.image_url, r.reference_url, r.model, r.check_result, r.attempts, r.scene, r.prompt, r.decided_by,
       r.approved_at, r.note, r.created_at
from renderings r
join facades f   on f.id = r.facade_id
join templates t on t.id = f.template_id
join divisions d on d.id = t.division_id
where r.community_model_id is null;
alter view v_renderings set (security_invoker = true);  -- the public key sees approved renderings only (005 policy)

-- Approve or reject one rendering. Approving replaces an earlier approved rendering of the same facade, rescores
-- REND-FACADES (15 points spread over the plan's facades) and posts to the activity feed. Service role only.
create or replace function rendering_decide(p_id uuid, p_decision text, p_actor text default null, p_note text default null)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_facade uuid; v_template uuid; v_label text; v_code text; v_name text; v_total int; v_done int; v_pts numeric;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', 'service_role') <> 'service_role' then
    raise exception 'Rendering decisions need the service role';
  end if;
  if p_decision not in ('approve', 'reject') then raise exception 'Unknown decision %', p_decision; end if;
  select r.facade_id, f.template_id, f.label, t.plan_code, t.plan_name
    into v_facade, v_template, v_label, v_code, v_name
  from renderings r join facades f on f.id = r.facade_id join templates t on t.id = f.template_id
  where r.id = p_id and r.community_model_id is null;
  if v_facade is null then raise exception 'No rendering %', p_id; end if;

  if p_decision = 'approve' then
    update renderings set status = 'generated'
    where facade_id = v_facade and community_model_id is null and status = 'approved' and id <> p_id;
    update renderings set status = 'approved', decided_by = p_actor, approved_at = now(), note = p_note where id = p_id;
  else
    update renderings set status = 'rejected', decided_by = p_actor, approved_at = null, note = p_note where id = p_id;
  end if;

  select count(*) into v_total from facades where template_id = v_template;
  select count(distinct r.facade_id) into v_done
  from renderings r join facades f on f.id = r.facade_id
  where f.template_id = v_template and r.status = 'approved' and r.community_model_id is null;
  v_pts := round(15.0 * v_done / greatest(v_total, 1), 1);
  update plan_checks
     set earned = v_pts,
         detail = case when v_done < v_total then v_done || ' of ' || v_total || ' facades rendered' end,
         checked_at = now()
   where template_id = v_template and code = 'REND-FACADES';
  -- the "render the facades" task (opened when a plan is added) follows: done once every facade has one
  update plan_tasks set status = case when v_done >= v_total then 'done' else 'open' end
   where template_id = v_template and check_code = 'REND-FACADES' and status in ('open', 'done');

  if p_decision = 'approve' then
    insert into activity (kind, title, detail, template_id, actor, href)
    values ('rendering_approved', 'Rendering approved for ' || v_name || ', facade ' || v_label,
            v_done || ' of ' || v_total || ' facades rendered', v_template, p_actor, '/plans/' || v_code);
  end if;
  return jsonb_build_object('plan', v_code, 'facade', v_label, 'decision', p_decision,
                            'rendered', v_done, 'facades', v_total, 'points', v_pts);
end $$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    grant select on public.v_renderings to anon, authenticated;
    grant execute on function public.rendering_decide(uuid, text, text, text) to service_role;
    -- like review_decide, the role check inside the function keeps other callers out
  end if;
end $$;
