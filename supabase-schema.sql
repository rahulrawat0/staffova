-- STAFFOVA database schema. Run once in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key,
  email text,
  name text,
  is_admin boolean default false,
  terms_accepted_at timestamptz,
  created_at timestamptz default now()
);
create table if not exists public.applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz default now()
);
create table if not exists public.agents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  name text,
  role text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz default now()
);
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  sender text not null,
  body text not null,
  created_at timestamptz default now()
);
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  package text,
  amount int,
  status text default 'demo',
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz default now()
);
create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  name text, email text, message text,
  created_at timestamptz default now()
);
create table if not exists public.newsletter (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  created_at timestamptz default now()
);

alter table public.profiles enable row level security;
alter table public.applications enable row level security;
alter table public.agents enable row level security;
alter table public.messages enable row level security;
alter table public.orders enable row level security;
alter table public.leads enable row level security;
alter table public.newsletter enable row level security;

create or replace function public.is_admin() returns boolean
language sql security definer stable as
$$ select coalesce((select is_admin from public.profiles where id = auth.uid()), false) $$;

-- own-row access for customers, full read for admin
do $$
declare t text;
begin
  foreach t in array array['applications','agents','messages','orders'] loop
    execute format('drop policy if exists own_all on public.%I', t);
    execute format('create policy own_all on public.%I for all using (auth.uid() = user_id or public.is_admin()) with check (auth.uid() = user_id)', t);
  end loop;
end $$;

drop policy if exists profile_own on public.profiles;
create policy profile_own on public.profiles for all
  using (auth.uid() = id or public.is_admin())
  with check (auth.uid() = id);

drop policy if exists leads_insert on public.leads;
create policy leads_insert on public.leads for insert with check (true);
drop policy if exists leads_admin on public.leads;
create policy leads_admin on public.leads for select using (public.is_admin());

drop policy if exists news_insert on public.newsletter;
create policy news_insert on public.newsletter for insert with check (true);
drop policy if exists news_admin on public.newsletter;
create policy news_admin on public.newsletter for select using (public.is_admin());

grant usage on schema public to anon, authenticated;
grant insert on public.leads, public.newsletter to anon, authenticated;
grant select, insert, update, delete on public.profiles, public.applications, public.agents, public.messages, public.orders to authenticated;
grant select on public.leads, public.newsletter to authenticated;
