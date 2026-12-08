-- Teammates' email record (teammate tracking step 3, Daniel 2026-12-08): one row per real email a
-- teammate's TMS sends from their own Gmail (key = the TMS draft id, e.g.
-- "R X O 2429200 - SNB|24900001|departed"). Every send claims its row first, so the same email
-- never goes out twice, even with two TMS windows open. Same states as Daniel's bot/email-record.js:
--   sending  claimed, Gmail call in progress (after 10 minutes: unknown)
--   sent     Gmail accepted it
--   skipped  the teammate clicked "Don't send"
--   unknown  a send started but never finished: never sent again automatically
-- Service role only: RLS is on and there are no policies.
create table if not exists public.user_email_record (
  user_id uuid not null references auth.users(id) on delete cascade,
  key text not null,
  state text not null check (state in ('sending', 'sent', 'skipped', 'unknown')),
  at timestamptz not null default now(),
  meta jsonb not null default '{}'::jsonb,
  primary key (user_id, key)
);

alter table public.user_email_record enable row level security;
