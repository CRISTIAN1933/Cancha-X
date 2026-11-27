-- Pagos informados por el jugador y reservas manuales del propietario.
-- Los comprobantes se guardan en el bucket público de R2 elegido por el usuario.
begin;

create table if not exists public.owner_payment_details (
  owner_id text primary key,
  transfer_account text not null default '' check (char_length(transfer_account) <= 100),
  recipient_name text not null default '' check (char_length(recipient_name) <= 120),
  payment_link text not null default '' check (char_length(payment_link) <= 500),
  check ((transfer_account = '') = (recipient_name = '')),
  check (payment_link = '' or payment_link ~* '^https://(([a-z0-9-]+\.)*mercadopago\.(com(\.[a-z]{2})?|[a-z]{2})|mpago\.la)(/|$)')
);
alter table public.owner_payment_details enable row level security;
revoke all on public.owner_payment_details from public, anon, authenticated;
grant select, insert, update, delete on public.owner_payment_details to anon, authenticated;
drop policy if exists "Datos de pago propios" on public.owner_payment_details;
create policy "Datos de pago propios" on public.owner_payment_details for all to anon, authenticated
  using (owner_id = (select auth.jwt()->>'sub') and public.account_type() = 'propietario')
  with check (owner_id = (select auth.jwt()->>'sub') and public.account_type() = 'propietario');
drop policy if exists "Datos de pago para reserva" on public.owner_payment_details;
create policy "Datos de pago para reserva" on public.owner_payment_details for select to anon, authenticated
  using (exists (select 1 from public.bookings b where b.owner_id = owner_payment_details.owner_id
    and b.customer_id = (select auth.jwt()->>'sub') and b.status <> 'cancelada'));
drop policy if exists "Solo proyecto Firebase" on public.owner_payment_details;
create policy "Solo proyecto Firebase" on public.owner_payment_details as restrictive for all to anon, authenticated
  using ((select auth.jwt()->>'iss') = 'https://securetoken.google.com/cancha-x'
    and (select auth.jwt()->>'aud') = 'cancha-x' and nullif((select auth.jwt()->>'sub'), '') is not null)
  with check ((select auth.jwt()->>'iss') = 'https://securetoken.google.com/cancha-x'
    and (select auth.jwt()->>'aud') = 'cancha-x' and nullif((select auth.jwt()->>'sub'), '') is not null);

alter table public.bookings add column if not exists is_manual boolean not null default false;
alter table public.bookings alter column customer_id drop not null;
alter table public.bookings drop constraint if exists bookings_manual_customer_check;
alter table public.bookings add constraint bookings_manual_customer_check
  check ((is_manual and customer_id is null and team_id is null) or (not is_manual and customer_id is not null));

create or replace function public.protect_booking_origin()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.is_manual is distinct from old.is_manual then
    raise exception 'No se puede cambiar el origen de la reserva.';
  end if;
  return new;
end; $$;
drop trigger if exists protect_booking_origin_trigger on public.bookings;
create trigger protect_booking_origin_trigger before update on public.bookings
  for each row execute function public.protect_booking_origin();

create or replace function public.prepare_booking_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare c record; p record; local_start timestamp; local_end timestamp; hours record;
begin
  select * into c from public.courts where id = new.court_id;
  if not found or not c.active then raise exception 'La cancha no está disponible.'; end if;
  if new.is_manual then
    if public.account_type() is distinct from 'propietario'
       or c.owner_id is distinct from (select auth.jwt()->>'sub')
       or new.customer_id is not null or new.team_id is not null
       or char_length(btrim(coalesce(new.customer_name, ''))) not between 1 and 100
       or char_length(coalesce(new.customer_phone, '')) > 25 then
      raise exception 'Datos o permisos inválidos para la reserva manual.';
    end if;
    new.customer_name := btrim(new.customer_name);
    new.customer_email := '';
  else
    if new.customer_id is distinct from (select auth.jwt()->>'sub')
       or public.account_type() is distinct from 'jugador' then
      raise exception 'Solo un jugador autenticado puede solicitar su reserva.';
    end if;
    if new.team_id is not null and not exists (select 1 from public.teams t
      where t.id = new.team_id and t.captain_id = (select auth.jwt()->>'sub')) then
      raise exception 'El equipo seleccionado no te pertenece.';
    end if;
    select full_name, phone into p from public.profiles where id = new.customer_id;
    if not found then raise exception 'No se encontró el perfil del jugador.'; end if;
    new.customer_name := p.full_name; new.customer_phone := p.phone;
    new.customer_email := auth.jwt()->>'email';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(c.complex_id::text, 0));
  if not exists (select 1 from public.complexes x where x.id = c.complex_id and x.active) then
    raise exception 'El complejo no está disponible.';
  end if;
  if new.starts_at <= now() then raise exception 'La reserva debe ser en el futuro.'; end if;
  new.owner_id := c.owner_id; new.complex_id := c.complex_id; new.price := c.price;
  new.ends_at := new.starts_at + make_interval(mins => c.duration_minutes); new.status := 'pendiente';
  local_start := new.starts_at at time zone 'America/Argentina/Buenos_Aires';
  local_end := new.ends_at at time zone 'America/Argentina/Buenos_Aires';
  select * into hours from public.opening_hours where complex_id = c.complex_id
    and weekday = extract(dow from local_start)::smallint;
  if not found or local_start::time < hours.opens_at or local_end > local_start::date + hours.closes_at then
    raise exception 'La cancha está fuera del horario de apertura.';
  end if;
  if mod(extract(epoch from (local_start - (local_start::date + hours.opens_at)))::numeric, 1800) <> 0 then
    raise exception 'Elegí un turno disponible de 30 minutos.';
  end if;
  if exists (select 1 from public.availability_blocks b where b.complex_id = c.complex_id
    and (b.court_id is null or b.court_id = c.id)
    and tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(new.starts_at, new.ends_at, '[)')) then
    raise exception 'La cancha está bloqueada en ese horario.';
  end if;
  return new;
end; $$;

create or replace function public.create_manual_booking(p_court_id uuid, p_starts_at timestamptz, p_name text, p_phone text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare booking_id uuid;
begin
  if public.account_type() is distinct from 'propietario' or not exists
    (select 1 from public.courts c where c.id = p_court_id and c.owner_id = (select auth.jwt()->>'sub')) then
    raise exception 'No tenés permiso para reservar esta cancha.';
  end if;
  insert into public.bookings (court_id, complex_id, owner_id, customer_id, customer_name,
    customer_email, customer_phone, starts_at, ends_at, price, is_manual)
  values (p_court_id, (select complex_id from public.courts where id = p_court_id),
    (select auth.jwt()->>'sub'), null, p_name, '', coalesce(p_phone, ''), p_starts_at,
    p_starts_at + interval '1 hour', 0, true)
  returning id into booking_id;
  return booking_id;
end; $$;
revoke all on function public.create_manual_booking(uuid, timestamptz, text, text) from public;
grant execute on function public.create_manual_booking(uuid, timestamptz, text, text) to anon, authenticated;

create or replace function public.manual_available_slots(p_court_id uuid, p_date date)
returns table (starts_at timestamptz) language plpgsql security definer set search_path = '' as $$
declare c record; h record;
begin
  if public.account_type() is distinct from 'propietario' then raise exception 'Solo un propietario puede consultar estos turnos.'; end if;
  select c1.* into c from public.courts c1 join public.complexes x on x.id = c1.complex_id
    where c1.id = p_court_id and c1.owner_id = (select auth.jwt()->>'sub') and c1.active and x.active;
  if not found then raise exception 'La cancha no está disponible o no te pertenece.'; end if;
  select * into h from public.opening_hours where complex_id = c.complex_id
    and weekday = extract(dow from p_date)::smallint;
  if not found then return; end if;
  return query select slot at time zone 'America/Argentina/Buenos_Aires'
    from pg_catalog.generate_series(p_date + h.opens_at, p_date + h.closes_at - make_interval(mins => c.duration_minutes), interval '30 minutes') slot
    where slot at time zone 'America/Argentina/Buenos_Aires' > now()
      and not exists (select 1 from public.bookings b where b.court_id = c.id and b.status <> 'cancelada'
        and tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(slot at time zone 'America/Argentina/Buenos_Aires',
          (slot at time zone 'America/Argentina/Buenos_Aires') + make_interval(mins => c.duration_minutes), '[)'))
      and not exists (select 1 from public.availability_blocks b where b.complex_id = c.complex_id
        and (b.court_id is null or b.court_id = c.id) and tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(
          slot at time zone 'America/Argentina/Buenos_Aires',
          (slot at time zone 'America/Argentina/Buenos_Aires') + make_interval(mins => c.duration_minutes), '[)'))
    order by 1;
end; $$;
revoke all on function public.manual_available_slots(uuid, date) from public;
grant execute on function public.manual_available_slots(uuid, date) to anon, authenticated;

create table if not exists public.payment_receipts (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  uploader_id text not null default (auth.jwt()->>'sub'),
  storage_key text not null unique,
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes integer not null check (size_bytes between 1 and 5242880),
  created_at timestamptz not null default now()
);
create index if not exists payment_receipts_booking_idx on public.payment_receipts (booking_id, created_at desc);
alter table public.payment_receipts enable row level security;
revoke all on public.payment_receipts from public, anon, authenticated;
grant select on public.payment_receipts to anon, authenticated;
grant insert (booking_id, storage_key, content_type, size_bytes) on public.payment_receipts to anon, authenticated;
drop policy if exists "Solo proyecto Firebase" on public.payment_receipts;
create policy "Solo proyecto Firebase" on public.payment_receipts as restrictive for all to anon, authenticated
  using ((select auth.jwt()->>'iss') = 'https://securetoken.google.com/cancha-x'
    and (select auth.jwt()->>'aud') = 'cancha-x' and nullif((select auth.jwt()->>'sub'), '') is not null)
  with check ((select auth.jwt()->>'iss') = 'https://securetoken.google.com/cancha-x'
    and (select auth.jwt()->>'aud') = 'cancha-x' and nullif((select auth.jwt()->>'sub'), '') is not null);
drop policy if exists "Leer comprobantes de reserva" on public.payment_receipts;
create policy "Leer comprobantes de reserva" on public.payment_receipts for select to anon, authenticated
  using (exists (select 1 from public.bookings b where b.id = booking_id
    and (b.owner_id = (select auth.jwt()->>'sub') or b.customer_id = (select auth.jwt()->>'sub'))));
drop policy if exists "Enviar comprobante propio" on public.payment_receipts;
create policy "Enviar comprobante propio" on public.payment_receipts for insert to anon, authenticated
  with check (uploader_id = (select auth.jwt()->>'sub')
    and storage_key like 'receipts/' || (select auth.jwt()->>'sub') || '/' || booking_id::text || '/%'
    and exists (select 1 from public.bookings b where b.id = booking_id
      and b.customer_id = (select auth.jwt()->>'sub') and b.status <> 'cancelada'));

-- Requiere migracion-pagos-reservas-manuales-supabase.sql.
-- Un comprobante marca la reserva como pagada, sin verificar la transferencia.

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
