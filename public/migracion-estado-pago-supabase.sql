-- Para una base CanchaX ya migrada a Firebase. Respaldá la base antes de ejecutar.
-- Los estados de pago existentes se conservan; las reservas anteriores sin estado
-- y las nuevas comienzan como no pagadas. No se procesan cobros.
begin;

alter table public.bookings
  add column if not exists payment_status text not null default 'no_pagado';
alter table public.bookings alter column payment_status set default 'no_pagado';
alter table public.bookings alter column payment_status set not null;
alter table public.bookings drop constraint if exists bookings_payment_status_check;
alter table public.bookings add constraint bookings_payment_status_check
  check (payment_status in ('no_pagado', 'pagado'));

create or replace function public.protect_booking_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.payment_status := 'no_pagado';
  elsif new.payment_status is distinct from old.payment_status then
    if (select auth.jwt()->>'sub') is distinct from old.owner_id
       or public.account_type() is distinct from 'propietario' then
      raise exception 'Solo el propietario de la reserva puede cambiar el estado de pago.';
    end if;
  end if;
  return new;
end; $$;

drop trigger if exists protect_booking_payment_trigger on public.bookings;
create trigger protect_booking_payment_trigger before insert or update on public.bookings
  for each row execute function public.protect_booking_payment();

commit;
