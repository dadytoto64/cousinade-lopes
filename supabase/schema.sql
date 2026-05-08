-- ============================================================
--  ARBRE GÉNÉALOGIQUE — Schema Supabase
--  Exécuter dans l'éditeur SQL de Supabase (Database > SQL Editor)
-- ============================================================

-- Extension UUID
create extension if not exists "uuid-ossp";

-- ── Membres ──────────────────────────────────────────────────
create table members (
  id          uuid primary key default uuid_generate_v4(),
  name        text not null default 'Nouveau',
  gen         integer not null default 0,
  offset_x    float not null default 0,
  photo_url   text,          -- URL photo originale (Supabase Storage)
  thumb_url   text,          -- URL miniature pixelisée
  birth_date  date,          -- Date de naissance (optionnelle)
  deleted     boolean not null default false,  -- soft delete
  deleted_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ── Unions ───────────────────────────────────────────────────
create table unions (
  id          uuid primary key default uuid_generate_v4(),
  deleted     boolean not null default false,
  created_at  timestamptz not null default now()
);

-- ── Conjoints d'une union ────────────────────────────────────
create table union_spouses (
  union_id    uuid references unions(id) on delete cascade,
  member_id   uuid references members(id) on delete cascade,
  primary key (union_id, member_id)
);

-- ── Enfants d'une union ──────────────────────────────────────
create table union_children (
  union_id    uuid references unions(id) on delete cascade,
  member_id   uuid references members(id) on delete cascade,
  primary key (union_id, member_id)
);

-- ── Trigger updated_at ───────────────────────────────────────
create or replace function set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger members_updated_at
  before update on members
  for each row execute function set_updated_at();

-- ── Storage bucket "photos" ──────────────────────────────────
-- À créer dans Supabase Dashboard > Storage > New bucket
-- Nom : "photos", Public : oui
-- Puis ajouter cette policy :

-- Policy lecture publique (à coller dans Storage > photos > Policies)
-- create policy "Public read"
--   on storage.objects for select
--   using ( bucket_id = 'photos' );

-- Policy upload authentifié via service_role (géré côté fonction Netlify)

-- ── Row Level Security ───────────────────────────────────────
-- On désactive RLS car l'accès est contrôlé par le mot de passe
-- côté Netlify Functions (service_role key jamais exposée au client)
alter table members      disable row level security;
alter table unions       disable row level security;
alter table union_spouses disable row level security;
alter table union_children disable row level security;

-- ── Indexes ──────────────────────────────────────────────────
create index on members(deleted);
create index on members(gen);
create index on union_spouses(union_id);
create index on union_spouses(member_id);
create index on union_children(union_id);
create index on union_children(member_id);
