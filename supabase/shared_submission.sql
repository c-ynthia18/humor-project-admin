begin;

-- Run after the consumer and Week 7 migrations in the shared project.
alter table public.profiles add column if not exists is_superadmin boolean not null default false;
revoke insert, update on public.profiles from public, anon, authenticated;
revoke insert (is_superadmin), update (is_superadmin) on public.profiles from public, anon, authenticated;
grant insert (id, first_name, last_name, avatar_path), update (first_name, last_name, avatar_path)
  on public.profiles to authenticated;

alter table public.prompt_chain_steps add column if not exists title text;
alter table public.prompt_chain_steps add column if not exists input_type text;
alter table public.prompt_chain_steps add column if not exists output_type text not null default 'text';
alter table public.prompt_chain_steps add column if not exists model_id uuid references public.llm_models(id) on delete set null;
alter table public.generations add column if not exists prompt_chain_id uuid references public.prompt_chains(id) on delete set null;
alter table public.generations add column if not exists generation_request_id uuid references public.generation_requests(id) on delete set null;
alter table public.generation_requests add column if not exists finished_at timestamptz;
alter table public.generation_requests add column if not exists error_message text;
alter table public.llm_responses add column if not exists step_order integer;
alter table public.llm_responses add column if not exists provider_id uuid references public.llm_providers(id) on delete set null;
create index if not exists generations_prompt_chain_idx on public.generations (prompt_chain_id, created_at desc);
create index if not exists generations_image_path_idx on public.generations (image_path);
create index if not exists llm_responses_request_idx on public.llm_responses (generation_request_id);

create or replace function public.check_generation_image()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.image_path is null then return new; end if;
  if tg_op = 'UPDATE' and new.image_path is not distinct from old.image_path then return new; end if;
  perform 1 from storage.objects where bucket_id = 'memes' and name = new.image_path for share;
  if not found then
    raise exception 'The selected image does not exist in the memes bucket';
  end if;
  return new;
end;
$$;
revoke all on function public.check_generation_image() from public, anon, authenticated;
drop trigger if exists check_generation_image on public.generations;
create trigger check_generation_image before insert or update of image_path on public.generations
  for each row execute function public.check_generation_image();

-- Reject removal or renaming through Storage while the path is referenced.
create or replace function public.guard_referenced_meme()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.bucket_id = old.bucket_id and new.name = old.name then return new; end if;
  if old.bucket_id = 'memes' and exists (select 1 from generations where image_path = old.name) then
    raise exception 'Detach this image from generated media before removing it';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.guard_referenced_meme() from public, anon, authenticated;
drop trigger if exists guard_referenced_meme on storage.objects;
create trigger guard_referenced_meme before delete or update of bucket_id, name on storage.objects
  for each row execute function public.guard_referenced_meme();

drop policy if exists "users delete own memes" on storage.objects;
create policy "users delete own memes" on storage.objects for delete to authenticated
  using (bucket_id = 'memes' and (storage.foldername(name))[1] = (select auth.uid())::text
    and not exists (select 1 from public.generations g where g.image_path = name));
drop policy if exists "users update own memes" on storage.objects;
create policy "users update own memes" on storage.objects for update to authenticated
  using (bucket_id = 'memes' and (storage.foldername(name))[1] = (select auth.uid())::text
    and not exists (select 1 from public.generations g where g.image_path = name))
  with check (bucket_id = 'memes' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Existing legacy steps without a declared input type accept the preceding output.
create or replace function public.edit_prompt_chain_steps(
  chain_id uuid, action text, step_id uuid, fields jsonb, desired_order uuid[], expected_order uuid[]
) returns void language plpgsql set search_path = public as $$
declare current_order uuid[];
begin
  perform 1 from prompt_chains where id = chain_id for update;
  if not found then raise exception 'Prompt chain not found'; end if;

  if action = 'add' then
    insert into prompt_chain_steps (prompt_chain_id, step_order, title, role, template, input_type, output_type, model_id)
    values (chain_id, coalesce((select max(step_order) from prompt_chain_steps where prompt_chain_id = chain_id), 0) + 1,
      fields->>'title', fields->>'role', fields->>'template', fields->>'input_type', fields->>'output_type', (fields->>'model_id')::uuid);
  elsif action = 'edit' then
    update prompt_chain_steps set title = fields->>'title', role = fields->>'role', template = fields->>'template',
      input_type = fields->>'input_type', output_type = fields->>'output_type', model_id = (fields->>'model_id')::uuid
      where id = step_id and prompt_chain_id = chain_id;
    if not found then raise exception 'Prompt step not found'; end if;
  elsif action = 'delete' then
    delete from prompt_chain_steps where id = step_id and prompt_chain_id = chain_id;
    if not found then raise exception 'Prompt step not found'; end if;
  elsif action = 'reorder' then
    select coalesce(array_agg(id order by step_order), '{}'::uuid[]) into current_order
      from prompt_chain_steps where prompt_chain_id = chain_id;
    if current_order is distinct from expected_order then raise exception 'Steps changed. Reload the chain and try again'; end if;
    if desired_order is null or cardinality(current_order) <> cardinality(desired_order)
      or not (current_order @> desired_order and current_order <@ desired_order) then
      raise exception 'Order must contain every step exactly once';
    end if;
    -- Move all positions above both the current and final ranges before assigning the new order.
    update prompt_chain_steps set step_order = step_order + (
      select greatest(0, max(step_order)) - least(0, min(step_order)) + cardinality(current_order) + 1
      from prompt_chain_steps where prompt_chain_id = chain_id
    ) where prompt_chain_id = chain_id;
    update prompt_chain_steps s set step_order = sorted.position
      from unnest(desired_order) with ordinality sorted(id, position)
      where s.id = sorted.id and s.prompt_chain_id = chain_id;
  else raise exception 'Unknown step action';
  end if;
  update prompt_chains set updated_at = now() where id = chain_id;
end;
$$;
revoke all on function public.edit_prompt_chain_steps(uuid,text,uuid,jsonb,uuid[],uuid[]) from public, anon, authenticated;
grant execute on function public.edit_prompt_chain_steps(uuid,text,uuid,jsonb,uuid[],uuid[]) to service_role;

create or replace function public.complete_prompt_chain_request(request_id uuid, image_path_value text, captions text[], model_name text)
returns void language plpgsql set search_path = public as $$
declare run generation_requests%rowtype;
begin
  update generation_requests set status = 'completed', finished_at = now()
    where id = request_id and status = 'processing' and prompt_chain_id is not null returning * into run;
  if not found then raise exception 'Generation request is no longer processing or its chain was deleted'; end if;
  insert into generations (creator_id, prompt, caption, model, image_path, prompt_chain_id, generation_request_id)
    select run.requester_id, rpad(left(run.prompt, 280), greatest(8, char_length(left(run.prompt, 280))), ' '),
      left(caption, 500), model_name, image_path_value, run.prompt_chain_id, run.id
    from unnest(captions) caption;
  if not found then raise exception 'No output to save'; end if;
end;
$$;
revoke all on function public.complete_prompt_chain_request(uuid,text,text[],text) from public, anon, authenticated;
grant execute on function public.complete_prompt_chain_request(uuid,text,text[],text) to service_role;

create or replace function public.humor_admin_metrics()
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'profiles', (select count(*) from profiles),
    'media', (select count(*) from generations),
    'upvotes', (select count(*) from votes where value = 1),
    'downvotes', (select count(*) from votes where value = -1),
    'popular', (select coalesce(jsonb_agg(to_jsonb(p) order by p.score desc, p.ratings desc, p.id), '[]') from (
      select g.id, g.caption, sum(v.value) as score, count(*) as ratings
      from generations g join votes v on v.generation_id = g.id
      group by g.id order by score desc, ratings desc, g.id limit 5
    ) p),
    'activity', (select coalesce(jsonb_agg(to_jsonb(a) order by a.label), '[]') from (
      select to_char(day, 'YYYY-MM-DD') as label, count(g.id) as total
      from generate_series(date_trunc('day', now() at time zone 'UTC') - interval '13 days',
        date_trunc('day', now() at time zone 'UTC'), interval '1 day') day
      left join generations g on g.created_at >= (day at time zone 'UTC')
        and g.created_at < ((day + interval '1 day') at time zone 'UTC') group by day
    ) a),
    'outcomes', (select coalesce(jsonb_agg(to_jsonb(o) order by o.label), '[]') from (
      select status as label, count(*) as total from generation_requests group by status
    ) o),
    'models', (select coalesce(jsonb_agg(to_jsonb(m) order by m.total desc, m.label), '[]') from (
      select model as label, count(*) as total from generations group by model
    ) m),
    'providers', (select coalesce(jsonb_agg(to_jsonb(p) order by p.total desc, p.label), '[]') from (
      select coalesce(p.name, 'Unknown provider') as label, count(*) as total
      from llm_responses r left join llm_models m on m.id = r.model_id
      left join llm_providers p on p.id = coalesce(r.provider_id, m.provider_id) group by 1
    ) p),
    'chains', (select coalesce(jsonb_agg(to_jsonb(c) order by c.total desc, c.label), '[]') from (
      select coalesce(c.name, 'Unassigned') as label, count(*) as total
      from generation_requests r left join prompt_chains c on c.id = r.prompt_chain_id group by 1
    ) c)
  );
$$;
revoke all on function public.humor_admin_metrics() from public, anon, authenticated;
grant execute on function public.humor_admin_metrics() to service_role;

create or replace function public.humor_before_user_created(event jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare signup_email text := lower(trim(event #>> '{user,email}'));
begin
  if not exists (select 1 from allowed_signup_domains) and not exists (select 1 from whitelisted_email_addresses)
    or exists (select 1 from whitelisted_email_addresses where lower(email) = signup_email)
    or exists (select 1 from allowed_signup_domains where is_active and lower(domain) = split_part(signup_email, '@', 2))
  then return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'This email address is not eligible to sign up.'));
end;
$$;
revoke all on function public.humor_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.humor_before_user_created(jsonb) to supabase_auth_admin;

-- Only Google's public Gemini endpoint may receive this project's Google API credential.
create or replace function public.get_active_llm_model()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((
    select m.name from llm_models m join llm_providers p on p.id = m.provider_id
    where m.is_active and p.is_active and lower(p.name) = 'google'
      and coalesce(nullif(rtrim(p.api_base_url, '/'), ''), 'https://generativelanguage.googleapis.com') = 'https://generativelanguage.googleapis.com'
      and m.name ~ '^gemini-[A-Za-z0-9._-]+$' and m.name !~* '(image|live|tts|transcribe)'
    order by m.created_at desc, m.id limit 1
  ), '');
$$;
revoke all on function public.get_active_llm_model() from public, anon;
grant execute on function public.get_active_llm_model() to authenticated, service_role;

commit;
