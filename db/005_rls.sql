-- Row level security. Supabase exposes the public schema through its Data API to the anon and authenticated
-- roles, so every table gets RLS: a role with no policy sees nothing, and the service role bypasses RLS.
-- The library catalog is readable (never writable) with the publishable key, which is all the web app needs
-- today. Views run as the caller so they can't be used to read around RLS. Safe to run on plain Postgres too
-- (the policy block skips itself when the Supabase roles don't exist). Run after 004_library_view.sql.

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

alter view v_template_cards         set (security_invoker = true);
alter view v_stale_community_models set (security_invoker = true);
alter view v_stale_lot_plans        set (security_invoker = true);
alter view v_duplicate_candidates   set (security_invoker = true);
alter view v_library                set (security_invoker = true);

do $$
declare t text;
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    return;
  end if;
  foreach t in array array['divisions', 'collections', 'archetypes', 'materials', 'template_rooms',
                           'template_options', 'facades', 'facade_materials'] loop
    execute format('drop policy if exists library_read on public.%I', t);
    execute format('create policy library_read on public.%I for select to anon, authenticated using (true)', t);
    execute format('grant select on public.%I to anon, authenticated', t);
  end loop;
  drop policy if exists library_read on public.templates;
  create policy library_read on public.templates for select to anon, authenticated using (status <> 'retired');
  grant select on public.templates to anon, authenticated;
  drop policy if exists library_read on public.renderings;
  create policy library_read on public.renderings for select to anon, authenticated using (status = 'approved');
  grant select on public.renderings to anon, authenticated;
  grant select on public.v_library, public.v_template_cards to anon, authenticated;
end $$;

-- Pin the trigger function's search_path (Supabase security advisor: function_search_path_mutable).
alter function public.touch_updated_at() set search_path = '';
