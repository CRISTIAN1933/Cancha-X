-- Requiere migracion-pagos-reservas-manuales-supabase.sql.
-- Un comprobante marca la reserva como pagada, sin verificar la transferencia.
begin;

lock table public.bookings, public.payment_receipts in share row exclusive mode;
alter table public.bookings add column if not exists has_receipt boolean not null default false;

-- Sincronizar los comprobantes anteriores antes de activar la nueva regla.
alter table public.bookings disable trigger protect_booking_payment_trigger;
update public.bookings b
set has_receipt = true, payment_status = 'pagado'
where (not b.has_receipt or b.payment_status <> 'pagado')
  and exists (select 1 from public.payment_receipts r where r.booking_id = b.id);
alter table public.bookings enable trigger protect_booking_payment_trigger;

create or replace function public.protect_booking_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.payment_status := 'no_pagado';
    new.has_receipt := false;
  elsif new.has_receipt is distinct from old.has_receipt then
    if old.has_receipt or not new.has_receipt or new.payment_status <> 'pagado'
       or (select auth.jwt()->>'sub') is distinct from old.customer_id
       or public.account_type() is distinct from 'jugador'
       or not exists (select 1 from public.payment_receipts r where r.booking_id = old.id) then
      raise exception 'El comprobante solo puede marcarse desde la reserva del jugador.';
    end if;
  elsif new.payment_status is distinct from old.payment_status then
    if old.has_receipt then
      raise exception 'El pago no se puede cambiar porque la reserva tiene un comprobante.';
    end if;
    if (select auth.jwt()->>'sub') is distinct from old.owner_id
       or public.account_type() is distinct from 'propietario' then
      raise exception 'Solo el propietario de la reserva puede cambiar el estado de pago.';
    end if;
  end if;
  return new;
end; $$;

create or replace function public.mark_booking_paid_on_receipt()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.bookings
  set has_receipt = true, payment_status = 'pagado'
  where id = new.booking_id and (not has_receipt or payment_status <> 'pagado');
  return new;
end; $$;
drop trigger if exists mark_booking_paid_on_receipt_trigger on public.payment_receipts;
create trigger mark_booking_paid_on_receipt_trigger after insert on public.payment_receipts
  for each row execute function public.mark_booking_paid_on_receipt();

commit;
