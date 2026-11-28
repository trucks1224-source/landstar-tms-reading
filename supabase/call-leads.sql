-- 📞 Calls the AI phone helper answered (api/voice.js, Daniel 2026-11-28): the driver's number,
-- what they said, the lanes they want, their truck/MC and any offer on a load. Written only by
-- the phone line (service key); only the TMS owner (src/lib/teamAdmin.js) reads and marks them seen.
create table if not exists public.call_leads (
  call_sid text primary key,
  from_number text not null default '',
  transcript jsonb not null default '[]'::jsonb,
  driver_name text not null default '',
  company text not null default '',
  truck text not null default '',
  mc text not null default '',
  callback_number text not null default '',
  lanes jsonb not null default '[]'::jsonb,
  offers jsonb not null default '[]'::jsonb,
  summary text not null default '',
  status text not null default 'in_progress',
  seen boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.call_leads enable row level security;

drop policy if exists "owner reads call_leads" on public.call_leads;
create policy "owner reads call_leads" on public.call_leads
  for select to authenticated using ((select auth.uid()) = '1ad2f272-4490-4fe8-9c7d-bd692e107f8a'::uuid);

drop policy if exists "owner marks call_leads seen" on public.call_leads;
create policy "owner marks call_leads seen" on public.call_leads
  for update to authenticated
  using ((select auth.uid()) = '1ad2f272-4490-4fe8-9c7d-bd692e107f8a'::uuid)
  with check ((select auth.uid()) = '1ad2f272-4490-4fe8-9c7d-bd692e107f8a'::uuid);

-- Driver issues (Daniel 2026-11-28): what kind of call it was, whether it is urgent (alerts even at
-- night), the issue details, which booked load the caller is on (matched by their phone), and
-- whether the TMS added a note to that load.
alter table public.call_leads
  add column if not exists call_type text not null default 'lane',
  add column if not exists urgent boolean not null default false,
  add column if not exists issue jsonb not null default '{}'::jsonb,
  add column if not exists known_load jsonb not null default '{}'::jsonb,
  add column if not exists noted boolean not null default false;
