-- Security fix (Supabase advisor: rls_disabled_in_public / policy_exists_rls_disabled).
--
-- Both tables already had RLS *policies* defined but RLS itself was never enabled,
-- so the policies were not enforced and the tables were fully readable/writable by
-- anyone holding the anon key. Every other table in the project already has RLS on;
-- these two were an accidental gap (likely a table rebuild that dropped the flag).
--
-- Enabling RLS activates the existing policies:
--   players:        read_all (public SELECT) keeps anonymous reads working for the
--                   app; write_auth (ALL, authenticated) keeps app writes working.
--                   Anonymous insert/update/delete is now blocked.
--   practice_stats: team/staff-scoped policies, matching every sibling table.
alter table public.players enable row level security;
alter table public.practice_stats enable row level security;
