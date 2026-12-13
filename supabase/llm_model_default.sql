begin;

-- Apply after shared_submission.sql. Keep the existing catalog and history rows.
alter table public.llm_models add column if not exists is_default boolean not null default false;
alter table public.generation_requests add column if not exists model_name text;
alter table public.llm_responses add column if not exists model_name text;

create unique index if not exists llm_models_one_default
  on public.llm_models (is_default) where is_default;

create or replace view public.generation_default_candidates as
  select m.id, m.name, m.is_default, m.created_at, p.id as provider_id, p.name as provider_name
  from public.llm_models m join public.llm_providers p on p.id = m.provider_id
  where m.is_active and p.is_active and lower(p.name) = 'google'
    and coalesce(nullif(rtrim(p.api_base_url, '/'), ''), 'https://generativelanguage.googleapis.com') = 'https://generativelanguage.googleapis.com'
    and m.name ~ '^gemini-[A-Za-z0-9._-]+$' and m.name !~* '(embedding|image|live|tts|transcribe)';
revoke all on public.generation_default_candidates from public, anon, authenticated;
grant select on public.generation_default_candidates to service_role;

do $$
declare
  previous_model uuid;
  google_provider uuid;
begin
  -- Preserve the effective choice under the previous newest-eligible rule.
  select id into previous_model from public.generation_default_candidates order by created_at desc, id limit 1;

  if exists (select 1 from public.llm_models where provider_id is null and name ~ '^gemini-[A-Za-z0-9._-]+$') then
    select id into google_provider from public.llm_providers
      where lower(name) = 'google' order by is_active desc, id limit 1;
    if google_provider is null then
      insert into public.llm_providers (name, api_base_url)
        values ('Google', 'https://generativelanguage.googleapis.com')
        returning id into google_provider;
    end if;

    -- If a model already exists under Google, preserve the orphaned duplicate
    -- for manual reassignment without merging or deleting referenced records.
    with linkable as (
      select distinct on (m.name) m.id
      from public.llm_models m
      where m.provider_id is null and m.name ~ '^gemini-[A-Za-z0-9._-]+$'
        and not exists (
          select 1 from public.llm_models linked join public.llm_providers p on p.id = linked.provider_id
          where linked.name = m.name and lower(p.name) = 'google'
        )
      order by m.name, m.is_active desc, m.created_at desc, m.id
    )
    update public.llm_models m set provider_id = google_provider from linkable where m.id = linkable.id;
  end if;

  if not exists (select 1 from public.llm_models where is_default) then
    if previous_model is null then
      select id into previous_model from public.generation_default_candidates order by created_at desc, id limit 1;
    end if;
    update public.llm_models set is_default = true where id = previous_model;
  end if;
end;
$$;

create or replace function public.get_default_generation_model()
returns table (id uuid, name text, provider_id uuid, provider_name text)
language sql stable set search_path = public as $$
  select c.id, c.name, c.provider_id, c.provider_name
  from public.generation_default_candidates c where c.is_default;
$$;
revoke all on function public.get_default_generation_model() from public, anon, authenticated;
grant execute on function public.get_default_generation_model() to service_role;

create or replace function public.get_active_llm_model()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select name from public.get_default_generation_model()), '');
$$;
revoke all on function public.get_active_llm_model() from public, anon;
grant execute on function public.get_active_llm_model() to authenticated, service_role;

create or replace function public.set_default_generation_model(model_id uuid)
returns void language plpgsql set search_path = public as $$
begin
  lock table public.llm_models in share row exclusive mode;
  if not exists (select 1 from public.generation_default_candidates where id = model_id) then
    raise exception 'Choose an active text-capable Gemini model with an active Google provider.';
  end if;
  update public.llm_models set is_default = false where is_default and id <> model_id;
  update public.llm_models set is_default = true where id = model_id;
end;
$$;
revoke all on function public.set_default_generation_model(uuid) from public, anon, authenticated;
grant execute on function public.set_default_generation_model(uuid) to service_role;

commit;
