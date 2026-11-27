-- Limpieza automática: reservas, mensajes y comprobantes tras 7 días desde el fin.
-- Ejecutar antes de desplegar el Worker. No ejecuta la limpieza por sí sola.
begin;

create table if not exists public.booking_cleanup_queue (
  booking_id uuid primary key,
  object_keys text[] not null default '{}',
  object_prefixes text[] not null default '{}',
  created_at timestamptz not null default now()
);
alter table public.booking_cleanup_queue enable row level security;
revoke all on public.booking_cleanup_queue from public, anon, authenticated;
grant select, delete on public.booking_cleanup_queue to service_role;

create index if not exists bookings_cleanup_ends_at_idx on public.bookings (ends_at);

-- Una subida iniciada antes del vencimiento no puede registrar el comprobante después.
drop policy if exists "Comprobante dentro del plazo" on public.payment_receipts;
create policy "Comprobante dentro del plazo" on public.payment_receipts
  as restrictive for insert to anon, authenticated
  with check (exists (select 1 from public.bookings b
    where b.id = booking_id and b.ends_at > now() - interval '168 hours'));

create or replace function public.enqueue_expired_bookings(p_limit integer default 50)
returns integer language plpgsql security definer set search_path = '' as $$
declare b record; total integer := 0;
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'El lote debe contener entre 1 y 100 reservas.';
  end if;
  for b in
    select id, customer_id from public.bookings
    where ends_at <= now() - interval '168 hours'
    order by ends_at, id limit p_limit for update skip locked
  loop
    insert into public.booking_cleanup_queue (booking_id, object_keys, object_prefixes)
    select b.id,
      coalesce(array_agg(distinct r.storage_key) filter (where r.storage_key is not null), '{}'::text[]),
      coalesce(array(
        select distinct 'receipts/' || uid || '/' || b.id::text || '/'
        from (
          select b.customer_id as uid
          union
          select uploader_id from public.payment_receipts where booking_id = b.id
        ) u where uid ~ '^[A-Za-z0-9_-]{1,128}$'
      ), '{}'::text[])
    from public.payment_receipts r where r.booking_id = b.id;
    delete from public.bookings where id = b.id
      and ends_at <= now() - interval '168 hours';
    if not found then raise exception 'La reserva dejó de cumplir el plazo de limpieza.'; end if;
    total := total + 1;
  end loop;
  return total;
end; $$;

revoke all on function public.enqueue_expired_bookings(integer) from public, anon, authenticated;
grant execute on function public.enqueue_expired_bookings(integer) to service_role;

commit;
