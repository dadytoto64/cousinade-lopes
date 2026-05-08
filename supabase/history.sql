-- ── Historique des actions ────────────────────────────────────
-- À exécuter dans Supabase Dashboard > SQL Editor

create table history (
  id        uuid primary key default uuid_generate_v4(),
  type      text not null,
  at        timestamptz not null default now(),
  label     text not null,
  before    jsonb,
  after     jsonb,
  snapshot  jsonb not null
);

create index on history(at desc);

alter table history disable row level security;
