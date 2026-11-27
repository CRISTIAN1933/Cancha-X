-- Firebase Auth: ejecutar después de schema.sql, únicamente con datos CanchaX vacíos.
-- Configurar primero Firebase como proveedor externo en Supabase.
begin;

-- La conversión de identidades no vincula usuarios anteriores. Detenerse si hay datos.
do $$
declare t text; has_rows boolean;
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public'
             and table_name = 'complexes' and column_name = 'owner_id' and data_type = 'uuid') then
    foreach t in array array['complexes', 'courts', 'teams', 'bookings', 'profiles'] loop
      if to_regclass('public.' || t) is not null then
        execute format('select exists (select 1 from public.%I)', t) into has_rows;
        if has_rows then
          raise exception 'La tabla % contiene datos. Esta migración no vincula identidades anteriores; no se modificó nada.', t;
        end if;
      end if;
    end loop;
  end if;
end; $$;

-- Retirar las políticas conocidas antes de cambiar los tipos de identidad.
do $$
declare p record;
begin
  for p in select schemaname, tablename, policyname from pg_policies
    where schemaname = 'public' and policyname = any (array[
      'Ver complejos activos', 'Crear complejo propio', 'Editar complejo propio', 'Eliminar complejo propio',
      'Ver canchas disponibles', 'Crear cancha propia', 'Editar cancha propia', 'Eliminar cancha propia',
      'Leer equipo propio', 'Ver equipo de reserva propia', 'Crear equipo propio', 'Editar equipo propio', 'Eliminar equipo propio',
      'Ver reservas propias', 'Solicitar reserva propia', 'Actualizar estado de reserva propia', 'Eliminar reserva propia',
      'Leer perfil propio', 'Actualizar perfil propio', 'Crear perfil propio',
      'Gestionar horarios propios', 'Gestionar bloqueos propios',
      'Firebase correo confirmado', 'Solo proyecto Firebase'
    ]) and tablename = any (array['complexes', 'courts', 'teams', 'bookings', 'profiles', 'opening_hours', 'availability_blocks'])
  loop
    execute format('drop policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
  end loop;
end; $$;

drop trigger if exists on_auth_user_created on auth.users;
do $$
declare c record;
begin
  for c in select n.nspname, t.relname, con.conname from pg_constraint con
    join pg_class t on t.oid = con.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where con.contype = 'f' and con.confrelid = 'auth.users'::regclass
      and n.nspname = 'public' and t.relname = any (array['complexes', 'courts', 'teams', 'bookings', 'profiles'])
  loop
    execute format('alter table %I.%I drop constraint %I', c.nspname, c.relname, c.conname);
  end loop;
end; $$;

do $$
declare c record;
begin
  for c in select * from (values
    ('complexes', 'owner_id'), ('courts', 'owner_id'), ('teams', 'captain_id'),
    ('bookings', 'owner_id'), ('bookings', 'customer_id')
  ) as cols(table_name, column_name)
  loop
    if exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = c.table_name
        and column_name = c.column_name and data_type <> 'text') then
      execute format('alter table public.%I alter column %I type text using %I::text',
        c.table_name, c.column_name, c.column_name);
    end if;
  end loop;
end; $$;

alter table public.complexes add column if not exists latitude double precision;
alter table public.complexes add column if not exists longitude double precision;
alter table public.bookings add column if not exists customer_phone text;

create table if not exists public.profiles (
  id text primary key,
  full_name text not null default '',
  account_type text not null default 'jugador' check (account_type in ('jugador', 'propietario')),
  created_at timestamptz not null default now()
);
alter table public.profiles add column if not exists phone text not null default '';
alter table public.profiles alter column id type text using id::text;
alter table public.profiles enable row level security;

drop policy if exists "Leer perfil propio" on public.profiles;
create policy "Leer perfil propio" on public.profiles for select to anon, authenticated using (id = (select auth.jwt()->>'sub'));
create policy "Crear perfil propio" on public.profiles for insert to anon, authenticated
  with check (id = (select auth.jwt()->>'sub'));
drop policy if exists "Actualizar perfil propio" on public.profiles;
create policy "Actualizar perfil propio" on public.profiles for update to anon, authenticated
  using (id = (select auth.jwt()->>'sub')) with check (id = (select auth.jwt()->>'sub'));
grant select, insert, update on public.profiles to anon, authenticated;

create or replace function public.protect_profile_role()
returns trigger language plpgsql set search_path = '' as $$
begin
  if auth.jwt()->>'sub' is not null and
     (new.account_type is distinct from old.account_type or new.id is distinct from old.id
      or new.created_at is distinct from old.created_at) then
    raise exception 'El tipo de cuenta solo puede cambiarlo un administrador.';
  end if;
  return new;
end; $$;
drop trigger if exists protect_profile_role_trigger on public.profiles;
create trigger protect_profile_role_trigger before update on public.profiles
  for each row execute function public.protect_profile_role();

create or replace function public.account_type()
returns text language sql stable security definer set search_path = ''
as $$
  select account_type from public.profiles
  where id = (select auth.jwt()->>'sub')
    and (select auth.jwt()->>'iss') = 'https://securetoken.google.com/cancha-x'
    and (select auth.jwt()->>'aud') = 'cancha-x'
$$;
revoke all on function public.account_type() from public;
grant execute on function public.account_type() to anon, authenticated;

create policy "Ver complejos activos" on public.complexes for select to anon, authenticated
  using (active = true or owner_id = (select auth.jwt()->>'sub'));
create policy "Ver canchas disponibles" on public.courts for select to anon, authenticated
  using ((active = true and exists (select 1 from public.complexes x where x.id = complex_id and x.active = true))
    or owner_id = (select auth.jwt()->>'sub'));
create policy "Leer equipo propio" on public.teams for select to anon, authenticated
  using (captain_id = (select auth.jwt()->>'sub'));
create policy "Ver equipo de reserva propia" on public.teams for select to anon, authenticated
  using (exists (select 1 from public.bookings b
    where b.team_id = teams.id and b.customer_id = teams.captain_id
      and b.owner_id = (select auth.jwt()->>'sub')));
create policy "Ver reservas propias" on public.bookings for select to anon, authenticated
  using (customer_id = (select auth.jwt()->>'sub') or owner_id = (select auth.jwt()->>'sub'));
create policy "Actualizar estado de reserva propia" on public.bookings for update to anon, authenticated
  using (customer_id = (select auth.jwt()->>'sub') or owner_id = (select auth.jwt()->>'sub'))
  with check (customer_id = (select auth.jwt()->>'sub') or owner_id = (select auth.jwt()->>'sub'));

-- El catálogo público expone solamente las columnas necesarias.
drop policy if exists "Catálogo público de complejos activos" on public.complexes;
drop policy if exists "Catálogo público de canchas activas" on public.courts;
revoke select on public.complexes, public.courts from public, anon;
grant select on public.complexes, public.courts to anon, authenticated;
grant insert, update, delete on public.complexes, public.courts to anon, authenticated;
grant select, insert, update, delete on public.teams, public.bookings to anon, authenticated;
create or replace view public.public_complexes with (security_barrier = true) as
  select id, name, city, address, latitude, longitude, description, active
  from public.complexes where active;
create or replace view public.public_courts with (security_barrier = true) as
  select c.id, c.complex_id, c.name, c.type, c.price, c.duration_minutes, c.active
  from public.courts c join public.complexes x on x.id = c.complex_id
  where c.active and x.active;
grant select on public.public_complexes, public.public_courts to anon, authenticated;

drop policy if exists "Crear complejo propio" on public.complexes;
create policy "Crear complejo propio" on public.complexes for insert to anon, authenticated
  with check (owner_id = (select auth.jwt()->>'sub') and public.account_type() = 'propietario');
drop policy if exists "Editar complejo propio" on public.complexes;
create policy "Editar complejo propio" on public.complexes for update to anon, authenticated
  using (owner_id = (select auth.jwt()->>'sub') and public.account_type() = 'propietario')
  with check (owner_id = (select auth.jwt()->>'sub') and public.account_type() = 'propietario');
drop policy if exists "Eliminar complejo propio" on public.complexes;
create policy "Eliminar complejo propio" on public.complexes for delete to anon, authenticated
  using (owner_id = (select auth.jwt()->>'sub') and public.account_type() = 'propietario');

drop policy if exists "Crear cancha propia" on public.courts;
create policy "Crear cancha propia" on public.courts for insert to anon, authenticated
  with check (owner_id = (select auth.jwt()->>'sub') and public.account_type() = 'propietario'
    and exists (select 1 from public.complexes x where x.id = complex_id and x.owner_id = (select auth.jwt()->>'sub')));
drop policy if exists "Editar cancha propia" on public.courts;
create policy "Editar cancha propia" on public.courts for update to anon, authenticated
  using (owner_id = (select auth.jwt()->>'sub') and public.account_type() = 'propietario')
  with check (owner_id = (select auth.jwt()->>'sub') and public.account_type() = 'propietario'
    and exists (select 1 from public.complexes x where x.id = complex_id and x.owner_id = (select auth.jwt()->>'sub')));
drop policy if exists "Eliminar cancha propia" on public.courts;
create policy "Eliminar cancha propia" on public.courts for delete to anon, authenticated
  using (owner_id = (select auth.jwt()->>'sub') and public.account_type() = 'propietario');

drop policy if exists "Crear equipo propio" on public.teams;
create policy "Crear equipo propio" on public.teams for insert to anon, authenticated
  with check (captain_id = (select auth.jwt()->>'sub') and public.account_type() = 'jugador');
drop policy if exists "Editar equipo propio" on public.teams;
create policy "Editar equipo propio" on public.teams for update to anon, authenticated
  using (captain_id = (select auth.jwt()->>'sub') and public.account_type() = 'jugador')
  with check (captain_id = (select auth.jwt()->>'sub') and public.account_type() = 'jugador');
drop policy if exists "Eliminar equipo propio" on public.teams;
create policy "Eliminar equipo propio" on public.teams for delete to anon, authenticated
  using (captain_id = (select auth.jwt()->>'sub') and public.account_type() = 'jugador');

create table if not exists public.opening_hours (
  complex_id uuid not null references public.complexes(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  opens_at time not null,
  closes_at time not null,
  primary key (complex_id, weekday),
  check (opens_at < closes_at)
);
create table if not exists public.availability_blocks (
  id uuid primary key default gen_random_uuid(),
  complex_id uuid not null references public.complexes(id) on delete cascade,
  court_id uuid references public.courts(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text not null default '',
  check (starts_at < ends_at)
);
create index if not exists availability_blocks_complex_idx on public.availability_blocks(complex_id, starts_at);
alter table public.opening_hours enable row level security;
alter table public.availability_blocks enable row level security;
grant select, insert, update, delete on public.opening_hours, public.availability_blocks to anon, authenticated;

drop policy if exists "Gestionar horarios propios" on public.opening_hours;
create policy "Gestionar horarios propios" on public.opening_hours for all to anon, authenticated
  using (public.account_type() = 'propietario' and exists
    (select 1 from public.complexes c where c.id = complex_id and c.owner_id = (select auth.jwt()->>'sub')))
  with check (public.account_type() = 'propietario' and exists
    (select 1 from public.complexes c where c.id = complex_id and c.owner_id = (select auth.jwt()->>'sub')));
drop policy if exists "Gestionar bloqueos propios" on public.availability_blocks;
create policy "Gestionar bloqueos propios" on public.availability_blocks for all to anon, authenticated
  using (public.account_type() = 'propietario' and exists
    (select 1 from public.complexes c where c.id = complex_id and c.owner_id = (select auth.jwt()->>'sub')))
  with check (public.account_type() = 'propietario' and exists
    (select 1 from public.complexes c where c.id = complex_id and c.owner_id = (select auth.jwt()->>'sub'))
    and (court_id is null or exists (select 1 from public.courts c
      where c.id = court_id and c.complex_id = availability_blocks.complex_id)));

-- Los cambios de disponibilidad y las reservas de un complejo se serializan.
create or replace function public.guard_opening_hours()
returns trigger language plpgsql security definer set search_path = '' as $$
declare cid uuid; day_number smallint;
begin
  cid := coalesce(new.complex_id, old.complex_id);
  day_number := coalesce(new.weekday, old.weekday);
  if tg_op = 'UPDATE' and (new.complex_id, new.weekday) is distinct from (old.complex_id, old.weekday) then
    raise exception 'No se puede cambiar el complejo o día de un horario.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(cid::text, 0));
  if exists (
    select 1 from public.bookings b
    where b.complex_id = cid and b.status <> 'cancelada' and b.ends_at > now()
      and extract(dow from b.starts_at at time zone 'America/Argentina/Buenos_Aires') = day_number
      and (tg_op = 'DELETE' or
        (b.starts_at at time zone 'America/Argentina/Buenos_Aires')::time < new.opens_at or
        (b.ends_at at time zone 'America/Argentina/Buenos_Aires') >
          (b.starts_at at time zone 'America/Argentina/Buenos_Aires')::date + new.closes_at)
  ) then raise exception 'El cambio afecta reservas activas; resolvelas antes de modificar el horario.'; end if;
  return coalesce(new, old);
end; $$;
drop trigger if exists guard_opening_hours_trigger on public.opening_hours;
create trigger guard_opening_hours_trigger before insert or update or delete on public.opening_hours
  for each row execute function public.guard_opening_hours();

create or replace function public.guard_availability_block()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.complex_id is distinct from old.complex_id then
    raise exception 'No se puede cambiar el complejo de un bloqueo.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.complex_id::text, 0));
  if new.court_id is not null and not exists
     (select 1 from public.courts c where c.id = new.court_id and c.complex_id = new.complex_id) then
    raise exception 'La cancha no pertenece al complejo.';
  end if;
  if exists (select 1 from public.bookings b where b.complex_id = new.complex_id
    and (new.court_id is null or b.court_id = new.court_id) and b.status <> 'cancelada'
    and tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(new.starts_at, new.ends_at, '[)')) then
    raise exception 'El bloqueo coincide con una reserva activa.';
  end if;
  return new;
end; $$;
drop trigger if exists guard_availability_block_trigger on public.availability_blocks;
create trigger guard_availability_block_trigger before insert or update on public.availability_blocks
  for each row execute function public.guard_availability_block();

create or replace function public.create_availability_block(
  p_complex_id uuid, p_court_id uuid, p_starts_local timestamp, p_ends_local timestamp, p_reason text
) returns void language sql set search_path = '' as $$
  insert into public.availability_blocks (complex_id, court_id, starts_at, ends_at, reason)
  values (p_complex_id, p_court_id, p_starts_local at time zone 'America/Argentina/Buenos_Aires',
    p_ends_local at time zone 'America/Argentina/Buenos_Aires', coalesce(p_reason, ''));
$$;
revoke all on function public.create_availability_block(uuid, uuid, timestamp, timestamp, text) from public;
grant execute on function public.create_availability_block(uuid, uuid, timestamp, timestamp, text) to anon, authenticated;

create or replace function public.prepare_booking_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare c record; p record; local_start timestamp; local_end timestamp; hours record;
begin
  if new.customer_id is distinct from (select auth.jwt()->>'sub') or public.account_type() is distinct from 'jugador' then
    raise exception 'Solo un jugador autenticado puede solicitar su reserva.';
  end if;
  select * into c from public.courts where id = new.court_id;
  if not found or not c.active then raise exception 'La cancha no está disponible.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(c.complex_id::text, 0));
  if not exists (select 1 from public.complexes x where x.id = c.complex_id and x.active) then
    raise exception 'El complejo no está disponible.';
  end if;
  if new.starts_at <= now() then raise exception 'La reserva debe ser en el futuro.'; end if;
  if new.team_id is not null and not exists (select 1 from public.teams t
    where t.id = new.team_id and t.captain_id = (select auth.jwt()->>'sub')) then
    raise exception 'El equipo seleccionado no te pertenece.';
  end if;
  new.owner_id := c.owner_id; new.complex_id := c.complex_id; new.price := c.price;
  new.ends_at := new.starts_at + make_interval(mins => c.duration_minutes); new.status := 'pendiente';
  local_start := new.starts_at at time zone 'America/Argentina/Buenos_Aires';
  local_end := new.ends_at at time zone 'America/Argentina/Buenos_Aires';
  select * into hours from public.opening_hours where complex_id = c.complex_id
    and weekday = extract(dow from local_start)::smallint;
  if not found or local_start::time < hours.opens_at or
     local_end > local_start::date + hours.closes_at then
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
  select full_name, phone into p from public.profiles where id = new.customer_id;
  if not found then raise exception 'No se encontró el perfil del jugador.'; end if;
  new.customer_name := p.full_name; new.customer_phone := p.phone;
  new.customer_email := auth.jwt()->>'email';
  return new;
end; $$;
drop trigger if exists prepare_booking_insert_trigger on public.bookings;
create trigger prepare_booking_insert_trigger before insert on public.bookings
  for each row execute function public.prepare_booking_insert();

create or replace function public.protect_booking_fields()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(old.complex_id::text, 0));
  if new.court_id is distinct from old.court_id or new.complex_id is distinct from old.complex_id or
     new.owner_id is distinct from old.owner_id or new.customer_id is distinct from old.customer_id or
     new.customer_name is distinct from old.customer_name or new.customer_email is distinct from old.customer_email or
     new.customer_phone is distinct from old.customer_phone or new.team_id is distinct from old.team_id or
     new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at or
     new.price is distinct from old.price or new.note is distinct from old.note or
     new.created_at is distinct from old.created_at then
    raise exception 'Los datos de la reserva no se pueden modificar.';
  end if;
  if new.status is distinct from old.status then
    if old.status = 'cancelada' then raise exception 'Una reserva cancelada no se puede reactivar.'; end if;
    if (select auth.jwt()->>'sub') = old.customer_id and public.account_type() = 'jugador' then
      if new.status <> 'cancelada' then raise exception 'El jugador solo puede cancelar.'; end if;
    elsif (select auth.jwt()->>'sub') = old.owner_id and public.account_type() = 'propietario' then
      if new.status not in ('pendiente', 'confirmada', 'cancelada') then raise exception 'Estado inválido.'; end if;
    else raise exception 'No tenés permiso para cambiar la reserva.';
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists protect_booking_fields_trigger on public.bookings;
create trigger protect_booking_fields_trigger before update on public.bookings
  for each row execute function public.protect_booking_fields();
drop policy if exists "Solicitar reserva propia" on public.bookings;
create policy "Solicitar reserva propia" on public.bookings for insert to anon, authenticated
  with check (customer_id = (select auth.jwt()->>'sub') and public.account_type() = 'jugador' and status = 'pendiente'
    and exists (select 1 from public.courts c join public.complexes x on x.id = c.complex_id
      where c.id = court_id and c.complex_id = bookings.complex_id and c.owner_id = bookings.owner_id and c.active and x.active));
drop policy if exists "Eliminar reserva propia" on public.bookings;

-- Solo devuelve horarios libres, sin datos de otras reservas.
create or replace function public.available_slots(p_court_id uuid, p_date date)
returns table (starts_at timestamptz) language plpgsql security definer set search_path = '' as $$
declare c record; h record; local_begin timestamp; local_last timestamp;
begin
  if nullif((select auth.jwt()->>'sub'), '') is null
     or (select auth.jwt()->>'iss') is distinct from 'https://securetoken.google.com/cancha-x'
     or (select auth.jwt()->>'aud') is distinct from 'cancha-x'
     or public.account_type() is distinct from 'jugador' then
    raise exception 'Solo un jugador autenticado puede consultar turnos.';
  end if;
  select c1.* into c from public.courts c1 join public.complexes x on x.id = c1.complex_id
    where c1.id = p_court_id and c1.active and x.active;
  if not found then raise exception 'La cancha no está disponible.'; end if;
  select * into h from public.opening_hours where complex_id = c.complex_id
    and weekday = extract(dow from p_date)::smallint;
  if not found then return; end if;
  local_begin := p_date + h.opens_at;
  local_last := p_date + h.closes_at - make_interval(mins => c.duration_minutes);
  return query
    select slot at time zone 'America/Argentina/Buenos_Aires'
    from pg_catalog.generate_series(local_begin, local_last, interval '30 minutes') slot
    where slot at time zone 'America/Argentina/Buenos_Aires' > now()
      and not exists (select 1 from public.bookings b where b.court_id = c.id and b.status <> 'cancelada'
        and tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(
          slot at time zone 'America/Argentina/Buenos_Aires',
          (slot at time zone 'America/Argentina/Buenos_Aires') + make_interval(mins => c.duration_minutes), '[)'))
      and not exists (select 1 from public.availability_blocks b where b.complex_id = c.complex_id
        and (b.court_id is null or b.court_id = c.id) and tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(
          slot at time zone 'America/Argentina/Buenos_Aires',
          (slot at time zone 'America/Argentina/Buenos_Aires') + make_interval(mins => c.duration_minutes), '[)'))
    order by 1;
end; $$;
revoke all on function public.available_slots(uuid, date) from public;
grant execute on function public.available_slots(uuid, date) to anon, authenticated;

-- Los tokens Firebase sin claim role usan el rol anon. Las políticas restrictivas
-- impiden que una solicitud pública o un token de otro proveedor acceda a las tablas.
do $$
declare t text;
begin
  foreach t in array array['complexes', 'courts', 'teams', 'bookings', 'profiles', 'opening_hours', 'availability_blocks'] loop
    execute format('drop policy if exists %I on public.%I', 'Solo proyecto Firebase', t);
    execute format(
      'create policy %I on public.%I as restrictive for all to anon, authenticated using ((select auth.jwt()->>''iss'') = ''https://securetoken.google.com/cancha-x'' and (select auth.jwt()->>''aud'') = ''cancha-x'' and nullif((select auth.jwt()->>''sub''), '''') is not null) with check ((select auth.jwt()->>''iss'') = ''https://securetoken.google.com/cancha-x'' and (select auth.jwt()->>''aud'') = ''cancha-x'' and nullif((select auth.jwt()->>''sub''), '''') is not null)',
      'Solo proyecto Firebase', t);
  end loop;
end; $$;

commit;
