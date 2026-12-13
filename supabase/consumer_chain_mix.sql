begin;

-- Keep existing term/guidance rows separate from the consumer traffic allocation.
alter table public.prompt_chain_mix add column if not exists is_consumer_route boolean not null default false;
create unique index if not exists prompt_chain_mix_one_consumer_weight
  on public.prompt_chain_mix (prompt_chain_id) where is_consumer_route;
alter table public.generation_requests add column if not exists source text;
alter table public.llm_responses add column if not exists step_title text;

create or replace function public.get_consumer_chain_mix()
returns table (id uuid, name text, is_active boolean, has_steps boolean, weight integer)
language sql stable set search_path = public as $$
  select c.id, c.name, c.is_active,
    exists (select 1 from prompt_chain_steps s where s.prompt_chain_id = c.id),
    coalesce(m.weight, 0)
  from prompt_chains c left join prompt_chain_mix m on m.prompt_chain_id = c.id and m.is_consumer_route
  where c.is_active or m.weight > 0
  order by c.is_active desc, c.name, c.id;
$$;

create or replace function public.save_consumer_chain_mix(weights jsonb)
returns void language plpgsql set search_path = public as $$
begin
  if jsonb_typeof(weights) is distinct from 'array' then raise exception 'Expected an array of chain weights.'; end if;
  lock table public.prompt_chain_mix in share row exclusive mode;

  if exists (
    select 1
    from jsonb_to_recordset(weights) w(id uuid, weight integer)
    left join get_consumer_chain_mix() c on c.id = w.id
    where c.id is null or w.weight is null or w.weight not between 0 and 100
      or (w.weight > 0 and (not c.is_active or not c.has_steps))
  ) then raise exception 'Assign positive weights only to active chains with steps. Weights must be between 0 and 100.'; end if;

  insert into prompt_chain_mix (prompt_chain_id, label, weight, is_consumer_route)
    select id, 'Consumer generation', weight, true from jsonb_to_recordset(weights) w(id uuid, weight integer)
  on conflict (prompt_chain_id) where is_consumer_route
    do update set weight = excluded.weight, updated_at = now();

  if (select coalesce(sum(weight), 0) from prompt_chain_mix where is_consumer_route) > 100
    then raise exception 'The total consumer weight cannot exceed 100 percent.';
  end if;
end;
$$;

create or replace function public.choose_consumer_prompt_chain()
returns uuid language sql volatile set search_path = public as $$
  with draw as materialized (select random() * 100 as ticket),
  ranges as (
    select id, weight, sum(weight) over (order by id) as upper_bound
    from get_consumer_chain_mix()
    where is_active and has_steps and weight > 0
  )
  select id from ranges cross join draw where ticket >= upper_bound - weight and ticket < upper_bound;
$$;

create or replace function public.has_consumer_chain_mix()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from get_consumer_chain_mix() where is_active and has_steps and weight > 0);
$$;

revoke all on function public.get_consumer_chain_mix(), public.save_consumer_chain_mix(jsonb),
  public.choose_consumer_prompt_chain() from public, anon, authenticated;
grant execute on function public.get_consumer_chain_mix(), public.save_consumer_chain_mix(jsonb),
  public.choose_consumer_prompt_chain() to service_role;
revoke all on function public.has_consumer_chain_mix() from public, anon;
grant execute on function public.has_consumer_chain_mix() to authenticated;

commit;
