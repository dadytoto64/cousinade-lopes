-- ============================================================
--  PHOTOS MULTIPLES PAR MEMBRE
--  Exécuter dans Supabase Dashboard > SQL Editor
-- ============================================================

create table if not exists member_photos (
  id          uuid primary key default uuid_generate_v4(),
  member_id   uuid references members(id) on delete cascade,
  photo_url   text not null,
  thumb_url   text not null,
  created_at  timestamptz not null default now()
);

create index if not exists member_photos_member_id_idx on member_photos(member_id, created_at desc);

alter table member_photos disable row level security;

-- Migration des photos existantes (à exécuter après la création de la table)
-- Insère les photos déjà présentes dans members vers la nouvelle table
insert into member_photos (member_id, photo_url, thumb_url, created_at)
select id, photo_url, thumb_url, updated_at
from members
where photo_url is not null
  and not exists (
    select 1 from member_photos where member_id = members.id
  );
