-- One DAT sign-in shared by every copy of the TMS (Daniel 2026-12-07: DAT production asked
-- that we never make several authentication calls at once). The TMS server on the bot PC and
-- every website (Vercel) instance read the DAT user token from here. Only the copy that wins
-- claim_dat_signin signs in to DAT; the others wait and reuse the token it saves.
-- Service role only: RLS is on and there are no policies.
create table if not exists public.dat_tokens (
  id text primary key,
  user_token text,
  expires_at timestamptz,
  lease_owner text,
  lease_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.dat_tokens enable row level security;

insert into public.dat_tokens (id) values ('dat') on conflict (id) do nothing;

-- True when the caller may sign in now: no other sign-in is under way (or it ran past its lease)
-- and there is no token that is still good for more than a minute.
create or replace function public.claim_dat_signin(p_owner text, p_lease_seconds integer)
returns boolean
language sql
security definer
set search_path = public
as $$
  with claimed as (
    update public.dat_tokens
       set lease_owner = p_owner,
           lease_until = now() + make_interval(secs => greatest(5, least(p_lease_seconds, 120))),
           updated_at = now()
     where id = 'dat'
       and (lease_until is null or lease_until < now())
       and (user_token is null or expires_at is null or expires_at < now() + interval '60 seconds')
    returning 1
  )
  select exists (select 1 from claimed);
$$;

revoke all on function public.claim_dat_signin(text, integer) from public, anon, authenticated;
grant execute on function public.claim_dat_signin(text, integer) to service_role;

-- A second DAT user for postings (Daniel 2026-12-08: postings show daniel.gomez@landstarmail.com):
-- its own row, its own single sign-in, the same rules as claim_dat_signin.
insert into public.dat_tokens (id) values ('dat-post') on conflict (id) do nothing;

create or replace function public.claim_dat_signin_row(p_id text, p_owner text, p_lease_seconds integer)
returns boolean
language sql
security definer
set search_path = public
as $$
  with claimed as (
    update public.dat_tokens
       set lease_owner = p_owner,
           lease_until = now() + make_interval(secs => greatest(5, least(p_lease_seconds, 120))),
           updated_at = now()
     where id = p_id
       and (lease_until is null or lease_until < now())
       and (user_token is null or expires_at is null or expires_at < now() + interval '60 seconds')
    returning 1
  )
  select exists (select 1 from claimed);
$$;

revoke all on function public.claim_dat_signin_row(text, text, integer) from public, anon, authenticated;
grant execute on function public.claim_dat_signin_row(text, text, integer) to service_role;
