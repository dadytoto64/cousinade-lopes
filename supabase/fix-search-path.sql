-- ============================================================
--  FIX WARNING — search_path mutable sur set_updated_at
--  Supabase > Database > SQL Editor > Run
-- ============================================================

create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
