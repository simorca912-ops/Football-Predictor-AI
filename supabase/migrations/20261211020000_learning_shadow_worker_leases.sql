-- Dedicated atomic, expiring lease for the prospective self-learning shadow worker.
-- Requires the existing public.app_data table. Service role only.
create or replace function public.acquire_learning_shadow_lease(
  p_key text, p_owner text, p_lease_seconds integer
) returns boolean
language plpgsql security definer set search_path = public
as $$
declare acquired boolean := false;
begin
  if p_key is null or length(trim(p_key)) = 0 or
     p_owner is null or length(trim(p_owner)) = 0 or
     p_lease_seconds is null or p_lease_seconds < 1 or p_lease_seconds > 3600 then
    raise exception 'Invalid learning shadow lease arguments';
  end if;
  insert into public.app_data(bucket, key, value, updated_at)
  values ('learning_shadow_worker_leases', p_key,
    jsonb_build_object('owner', p_owner,
      'expiresAt', (clock_timestamp() + make_interval(secs => p_lease_seconds))::text),
    clock_timestamp())
  on conflict (bucket, key) do update
    set value = excluded.value, updated_at = excluded.updated_at
    where coalesce(nullif(public.app_data.value->>'expiresAt', '')::timestamptz,
      '-infinity'::timestamptz) <= clock_timestamp()
  returning true into acquired;
  return coalesce(acquired, false);
end;
$$;

create or replace function public.release_learning_shadow_lease(
  p_key text, p_owner text
) returns boolean
language plpgsql security definer set search_path = public
as $$
declare affected integer := 0;
begin
  delete from public.app_data
   where bucket = 'learning_shadow_worker_leases' and key = p_key
     and value->>'owner' = p_owner;
  get diagnostics affected = row_count;
  return affected > 0;
end;
$$;

revoke all on function public.acquire_learning_shadow_lease(text, text, integer) from public, anon, authenticated;
revoke all on function public.release_learning_shadow_lease(text, text) from public, anon, authenticated;
grant execute on function public.acquire_learning_shadow_lease(text, text, integer) to service_role;
grant execute on function public.release_learning_shadow_lease(text, text) to service_role;
notify pgrst, 'reload schema';
