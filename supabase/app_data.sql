-- Persistent storage for Simo Kora.
-- Run this once in Supabase Dashboard > SQL Editor.
create table if not exists public.app_data (
  bucket text not null,
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  constraint app_data_pkey primary key (bucket, key)
);

alter table public.app_data enable row level security;

-- Intentionally create no anon/authenticated policies.
-- The server accesses this table only with SUPABASE_SECRET_KEY (server-side secret),
-- which bypasses RLS. Never place that key in browser code.
