-- Atomic, expiring work lease for the Simou Hybrid prospective worker.
-- The worker uses service-role credentials only; browser roles cannot call these RPCs.
create or replace function public.acquire_simou_hybrid_lease(
  p_key text,
  p_owner text,
  p_lease_seconds integer
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  acquired boolean := false;
begin
  if p_key is null or length(trim(p_key)) = 0 or
     p_owner is null or length(trim(p_owner)) = 0 or
     p_lease_seconds is null or p_lease_seconds < 1 or p_lease_seconds > 3600 then
    raise exception 'Invalid Simou Hybrid lease arguments';
  end if;

  insert into public.app_data(bucket, key, value, updated_at)
  values (
    'simou_hybrid_leases',
    p_key,
    jsonb_build_object(
      'owner', p_owner,
      'expiresAt', (clock_timestamp() + make_interval(secs => p_lease_seconds))::text
    ),
    clock_timestamp()
  )
  on conflict (bucket, key) do update
    set value = excluded.value,
        updated_at = excluded.updated_at
    where coalesce(
      nullif(public.app_data.value->>'expiresAt', '')::timestamptz,
      '-infinity'::timestamptz
    ) <= clock_timestamp()
  returning true into acquired;

  return coalesce(acquired, false);
end;
$$;

create or replace function public.release_simou_hybrid_lease(
  p_key text,
  p_owner text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  released boolean := false;
begin
  delete from public.app_data
   where bucket = 'simou_hybrid_leases'
     and key = p_key
     and value->>'owner' = p_owner;
  get diagnostics released = row_count;
  return released;
end;
$$;

revoke all on function public.acquire_simou_hybrid_lease(text, text, integer) from public, anon, authenticated;
revoke all on function public.release_simou_hybrid_lease(text, text) from public, anon, authenticated;
grant execute on function public.acquire_simou_hybrid_lease(text, text, integer) to service_role;
grant execute on function public.release_simou_hybrid_lease(text, text) to service_role;

notify pgrst, 'reload schema';
