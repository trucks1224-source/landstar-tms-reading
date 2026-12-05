-- Loads one per row (Daniel 2026-12-05, "save loads one at a time", step 1 of 4: save both ways).
-- Run once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
--
-- Each user's load list is saved as one big text value (app_data key landstar_customerOrdersMap,
-- several MB, rewritten on every save). Shared customers already keep one row per load
-- (shared_loads). This keeps a copy of every personal load in its own row too, made by the
-- database whenever the list is saved, so nothing in the TMS changes yet:
--   step 1 (this file)  save both ways; check after a day that the rows match the list
--   step 2              the email bot, assistant, driver texts and check-ins read the rows
--   step 3              backups and restore work from the rows
--   step 4              the TMS saves only the loads that changed, and stops saving the big list
-- Only loads whose data or place changed are written. A problem making the copy never stops
-- the save itself: the list is saved, the copy is skipped and a warning is logged.

begin;

create table if not exists public.personal_loads (
  user_id uuid not null references auth.users (id) on delete cascade,
  customer text not null,
  load_id text not null,
  position integer not null,   -- place in the customer's list (0 = first), so the order is kept
  data jsonb not null,         -- the load exactly as the TMS saved it
  updated_at timestamptz not null default now(),
  primary key (user_id, customer, load_id)
);
alter table public.personal_loads enable row level security;

-- Users read their own rows. Only the database writes them (the copy below), for now.
drop policy if exists "owner reads personal_loads" on public.personal_loads;
create policy "owner reads personal_loads" on public.personal_loads
  for select to authenticated using (user_id = (select auth.uid()));

-- Brings one user's rows in line with their saved list. Returns how many rows changed.
create or replace function public.personal_loads_sync(p_user uuid, list text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  parsed jsonb;
  changed integer := 0;
begin
  begin
    parsed := list::jsonb;
  exception when others then
    return 0;
  end;
  if parsed is null or jsonb_typeof(parsed) <> 'object' then
    return 0;
  end if;

  with incoming as (
    select distinct on (customer.key, item.value->>'id')
      customer.key as customer, item.value->>'id' as load_id, (item.ordinality - 1)::integer as position, item.value as data
    from jsonb_each(parsed) as customer
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(customer.value) = 'array' then customer.value else '[]'::jsonb end
    ) with ordinality as item
    where item.value->>'id' is not null
    order by customer.key, item.value->>'id', item.ordinality
  ),
  upserted as (
    insert into public.personal_loads as p (user_id, customer, load_id, position, data, updated_at)
    select p_user, customer, load_id, position, data, now() from incoming
    on conflict (user_id, customer, load_id) do update
      set position = excluded.position, data = excluded.data, updated_at = now()
      where p.data is distinct from excluded.data or p.position is distinct from excluded.position
    returning 1
  ),
  removed as (
    delete from public.personal_loads p
    where p.user_id = p_user
      and not exists (select 1 from incoming i where i.customer = p.customer and i.load_id = p.load_id)
    returning 1
  )
  select (select count(*) from upserted) + (select count(*) from removed) into changed;
  return changed;
end;
$$;

revoke execute on function public.personal_loads_sync(uuid, text) from public, anon, authenticated;

-- Runs after every save of a load list. Never lets a problem stop the save.
create or replace function public.personal_loads_copy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.key <> 'landstar_customerOrdersMap' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.value is not distinct from new.value then
    return new;
  end if;
  begin
    perform public.personal_loads_sync(new.user_id, new.value);
  exception when others then
    raise warning 'personal_loads copy skipped for %: %', new.user_id, sqlerrm;
  end;
  return new;
end;
$$;

revoke execute on function public.personal_loads_copy() from public, anon, authenticated;

drop trigger if exists personal_loads_copy on public.app_data;
create trigger personal_loads_copy
  after insert or update on public.app_data
  for each row execute function public.personal_loads_copy();

-- The check for step 1: per user, loads in the saved list vs. rows, and how many differ.
-- All zeros in the last three columns means the rows match the list exactly.
create or replace function public.personal_loads_check()
returns table (user_id uuid, list_loads bigint, row_loads bigint, missing bigint, extra bigint, different bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with lists as (
    select a.user_id, customer.key as customer, item.value->>'id' as load_id, (item.ordinality - 1)::integer as position, item.value as data
    from public.app_data a
    cross join lateral jsonb_each(case when a.value ~ '^\s*\{' then a.value::jsonb else '{}'::jsonb end) as customer
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(customer.value) = 'array' then customer.value else '[]'::jsonb end
    ) with ordinality as item
    where a.key = 'landstar_customerOrdersMap' and item.value->>'id' is not null
  ),
  users as (select distinct a.user_id from public.app_data a where a.key = 'landstar_customerOrdersMap')
  select u.user_id,
    (select count(*) from lists l where l.user_id = u.user_id),
    (select count(*) from public.personal_loads p where p.user_id = u.user_id),
    (select count(*) from lists l where l.user_id = u.user_id and not exists (
      select 1 from public.personal_loads p where p.user_id = l.user_id and p.customer = l.customer and p.load_id = l.load_id)),
    (select count(*) from public.personal_loads p where p.user_id = u.user_id and not exists (
      select 1 from lists l where l.user_id = p.user_id and l.customer = p.customer and l.load_id = p.load_id)),
    (select count(*) from lists l join public.personal_loads p
       on p.user_id = l.user_id and p.customer = l.customer and p.load_id = l.load_id
     where l.user_id = u.user_id and (p.data is distinct from l.data or p.position <> l.position))
  from users u;
$$;

revoke execute on function public.personal_loads_check() from public, anon, authenticated;

-- Fill the rows from the lists saved so far.
select public.personal_loads_sync(a.user_id, a.value)
from public.app_data a
where a.key = 'landstar_customerOrdersMap';

commit;
