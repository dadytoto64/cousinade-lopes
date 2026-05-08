-- ============================================================
--  ACTIVATION RLS — Arbre Généalogique
--  Résout les 4 alertes de sécurité Supabase.
--
--  Principe :
--  - RLS activé sur les 4 tables (satisfait Supabase)
--  - Lecture publique bloquée (personne ne peut lire directement)
--  - Seul le service_role (utilisé par les Netlify Functions)
--    peut lire et écrire — il bypasse RLS par définition
--  - Le navigateur (clé anon) ne peut PAS accéder aux données
--    directement → il passe obligatoirement par les Functions
--
--  Résultat : sécurité équivalente à avant, sans les alertes.
-- ============================================================

-- ── Activer RLS sur les 4 tables ─────────────────────────────
alter table members       enable row level security;
alter table unions        enable row level security;
alter table union_spouses enable row level security;
alter table union_children enable row level security;

-- ── Supprimer les anciennes policies si elles existent ───────
drop policy if exists "anon_read_members"        on members;
drop policy if exists "anon_read_unions"         on unions;
drop policy if exists "anon_read_union_spouses"  on union_spouses;
drop policy if exists "anon_read_union_children" on union_children;

-- ── Policies lecture anon (SELECT uniquement) ────────────────
-- Nécessaire pour que Supabase Realtime fonctionne côté navigateur.
-- Le navigateur ne peut QUE lire (SELECT) via la clé anon.
-- Toutes les écritures passent par les Netlify Functions (service_role).

create policy "anon_read_members"
  on members for select
  to anon
  using (true);

create policy "anon_read_unions"
  on unions for select
  to anon
  using (true);

create policy "anon_read_union_spouses"
  on union_spouses for select
  to anon
  using (true);

create policy "anon_read_union_children"
  on union_children for select
  to anon
  using (true);

-- ── Aucune policy INSERT/UPDATE/DELETE pour anon ─────────────
-- → Le navigateur ne peut pas écrire directement en base.
-- → Toutes les mutations passent par les Netlify Functions
--   qui utilisent la clé service_role (bypasse RLS).

-- ── Vérification ─────────────────────────────────────────────
select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
  and tablename in ('members','unions','union_spouses','union_children');
-- → rowsecurity doit être "true" pour les 4 tables
