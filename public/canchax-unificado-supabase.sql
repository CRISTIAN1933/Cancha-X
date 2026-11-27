-- CANCHAX: instalación y actualización unificadas para Firebase Auth y Supabase.
-- Configurar Firebase Third-Party Auth en Supabase antes de usar la aplicación.
-- Para bases nuevas o bases compatibles de CanchaX; respaldar los datos existentes.
-- No convierte cuentas Supabase Auth con datos a identidades Firebase.
-- Todo el script se ejecuta en una única transacción.

begin;

create extension if not exists pgcrypto;
create extension if not exists btree_gist;

create table if not exists public.complexes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 100),
  city text not null,
  address text not null,
  phone text not null default '',
  description text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.courts (
  id uuid primary key default gen_random_uuid(),
  complex_id uuid not null references public.complexes(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  type text not null check (type in ('Fútbol 5','Fútbol 7','Fútbol 8','Fútbol 11','Futsal','Indoor')),
  price numeric(12,2) not null check (price >= 0),
  duration_minutes integer not null default 60 check (duration_minutes in (30,60,90,120)),
  surface text not null default 'Césped sintético',
  active boolean not null default true,
  details text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  captain_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 80),
  category text not null default 'Fútbol 5',
  shirt_color text not null default '',
  members jsonb not null default '[]'::jsonb check (jsonb_typeof(members) = 'array'),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  court_id uuid not null references public.courts(id) on delete restrict,
  complex_id uuid not null references public.complexes(id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete cascade,
  customer_id uuid not null references auth.users(id) on delete cascade,
  customer_name text not null,
  customer_email text not null,
  team_id uuid references public.teams(id) on delete set null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  price numeric(12,2) not null check (price >= 0),
  status text not null default 'pendiente' check (status in ('pendiente','confirmada','cancelada')),
  note text not null default '',
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  constraint no_overlapping_active_bookings exclude using gist (
    court_id with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  ) where (status <> 'cancelada')
);

create index if not exists complexes_owner_idx on public.complexes(owner_id);
create index if not exists courts_owner_idx on public.courts(owner_id);
create index if not exists courts_complex_idx on public.courts(complex_id);
create index if not exists bookings_owner_start_idx on public.bookings(owner_id, starts_at);
create index if not exists bookings_customer_start_idx on public.bookings(customer_id, starts_at);
create index if not exists bookings_court_start_idx on public.bookings(court_id, starts_at);
create index if not exists teams_captain_idx on public.teams(captain_id);

alter table public.complexes enable row level security;
alter table public.courts enable row level security;
alter table public.bookings enable row level security;
alter table public.teams enable row level security;


-- Firebase Auth, perfiles, catálogo, reservas y horarios.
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

-- Conversaciones por reserva y acceso al equipo asociado.
create table if not exists public.booking_messages (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  sender_id text not null default (auth.jwt()->>'sub'),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists booking_messages_booking_created_idx
  on public.booking_messages (booking_id, created_at, id);
alter table public.booking_messages enable row level security;

revoke all on public.booking_messages from public, anon, authenticated;
grant select on public.booking_messages to anon, authenticated;
grant insert (booking_id, body) on public.booking_messages to anon, authenticated;

drop policy if exists "Solo proyecto Firebase" on public.booking_messages;
create policy "Solo proyecto Firebase" on public.booking_messages as restrictive for all to anon, authenticated
  using ((select auth.jwt()->>'iss') = 'https://securetoken.google.com/cancha-x'
    and (select auth.jwt()->>'aud') = 'cancha-x'
    and nullif((select auth.jwt()->>'sub'), '') is not null)
  with check ((select auth.jwt()->>'iss') = 'https://securetoken.google.com/cancha-x'
    and (select auth.jwt()->>'aud') = 'cancha-x'
    and nullif((select auth.jwt()->>'sub'), '') is not null);

drop policy if exists "Leer mensajes de reserva propia" on public.booking_messages;
create policy "Leer mensajes de reserva propia" on public.booking_messages for select to anon, authenticated
  using (exists (select 1 from public.bookings b where b.id = booking_id
    and (b.owner_id = (select auth.jwt()->>'sub') or b.customer_id = (select auth.jwt()->>'sub'))));

drop policy if exists "Enviar mensajes en reserva propia" on public.booking_messages;
create policy "Enviar mensajes en reserva propia" on public.booking_messages for insert to anon, authenticated
  with check (sender_id = (select auth.jwt()->>'sub') and exists
    (select 1 from public.bookings b where b.id = booking_id
      and (b.owner_id = (select auth.jwt()->>'sub') or b.customer_id = (select auth.jwt()->>'sub'))));

drop policy if exists "Ver equipo de reserva propia" on public.teams;
create policy "Ver equipo de reserva propia" on public.teams for select to anon, authenticated
  using (exists (select 1 from public.bookings b
    where b.team_id = teams.id and b.customer_id = teams.captain_id
      and b.owner_id = (select auth.jwt()->>'sub')));

-- Estado de pago declarado por el propietario; no procesa cobros.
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

-- Imágenes de complejos y canchas (archivos en Cloudflare R2) y bloqueo en varios complejos.
create table if not exists public.catalog_images (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  complex_id uuid references public.complexes(id) on delete cascade,
  court_id uuid references public.courts(id) on delete cascade,
  storage_key text not null unique,
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 5242880),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((complex_id is null) <> (court_id is null))
);
create unique index if not exists catalog_images_complex_uidx on public.catalog_images (complex_id) where complex_id is not null;
create unique index if not exists catalog_images_court_uidx on public.catalog_images (court_id) where court_id is not null;

alter table public.catalog_images enable row level security;
revoke all on public.catalog_images from public, anon, authenticated;
grant select, insert, update, delete on public.catalog_images to anon, authenticated;

drop policy if exists "Solo proyecto Firebase" on public.catalog_images;
create policy "Solo proyecto Firebase" on public.catalog_images as restrictive for all to anon, authenticated
  using ((select auth.jwt()->>'iss') = 'https://securetoken.google.com/cancha-x'
    and (select auth.jwt()->>'aud') = 'cancha-x'
    and nullif((select auth.jwt()->>'sub'), '') is not null)
  with check ((select auth.jwt()->>'iss') = 'https://securetoken.google.com/cancha-x'
    and (select auth.jwt()->>'aud') = 'cancha-x'
    and nullif((select auth.jwt()->>'sub'), '') is not null);

-- Se ven las imágenes de complejos y canchas visibles (las políticas de esas tablas aplican dentro del exists).
drop policy if exists "Ver imágenes visibles" on public.catalog_images;
create policy "Ver imágenes visibles" on public.catalog_images for select to anon, authenticated
  using (owner_id = (select auth.jwt()->>'sub')
    or exists (select 1 from public.complexes x where x.id = complex_id and x.active)
    or exists (select 1 from public.courts c join public.complexes x on x.id = c.complex_id
      where c.id = court_id and c.active and x.active));

drop policy if exists "Crear imagen propia" on public.catalog_images;
create policy "Crear imagen propia" on public.catalog_images for insert to anon, authenticated
  with check (owner_id = (select auth.jwt()->>'sub') and public.account_type() = 'propietario'
    and storage_key like 'images/' || (select auth.jwt()->>'sub') || '/%'
    and (complex_id is null or exists (select 1 from public.complexes x
      where x.id = complex_id and x.owner_id = (select auth.jwt()->>'sub')))
    and (court_id is null or exists (select 1 from public.courts c
      where c.id = court_id and c.owner_id = (select auth.jwt()->>'sub'))));

drop policy if exists "Reemplazar imagen propia" on public.catalog_images;
create policy "Reemplazar imagen propia" on public.catalog_images for update to anon, authenticated
  using (owner_id = (select auth.jwt()->>'sub') and public.account_type() = 'propietario')
  with check (owner_id = (select auth.jwt()->>'sub') and public.account_type() = 'propietario'
    and storage_key like 'images/' || (select auth.jwt()->>'sub') || '/%');

drop policy if exists "Eliminar imagen propia" on public.catalog_images;
create policy "Eliminar imagen propia" on public.catalog_images for delete to anon, authenticated
  using (owner_id = (select auth.jwt()->>'sub') and public.account_type() = 'propietario');

-- El reemplazo no puede cambiar el destino de la imagen.
create or replace function public.protect_catalog_image()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.owner_id is distinct from old.owner_id or new.complex_id is distinct from old.complex_id
     or new.court_id is distinct from old.court_id then
    raise exception 'No se puede cambiar el destino de una imagen.';
  end if;
  new.updated_at := now();
  return new;
end; $$;
drop trigger if exists protect_catalog_image_trigger on public.catalog_images;
create trigger protect_catalog_image_trigger before update on public.catalog_images
  for each row execute function public.protect_catalog_image();

-- Bloqueo atómico en uno o varios complejos. Con varios complejos solo se admite "todo el complejo".
create or replace function public.create_availability_blocks(
  p_complex_ids uuid[], p_court_id uuid, p_starts_local timestamp, p_ends_local timestamp, p_reason text
) returns void language plpgsql set search_path = '' as $$
declare cid uuid;
begin
  if p_complex_ids is null or cardinality(p_complex_ids) = 0 then
    raise exception 'Elegí al menos un complejo.';
  end if;
  if cardinality(p_complex_ids) > 1 and p_court_id is not null then
    raise exception 'Para bloquear varios complejos elegí "Todo el complejo".';
  end if;
  foreach cid in array array(select distinct u from unnest(p_complex_ids) as t(u)) loop
    insert into public.availability_blocks (complex_id, court_id, starts_at, ends_at, reason)
    values (cid, p_court_id, p_starts_local at time zone 'America/Argentina/Buenos_Aires',
      p_ends_local at time zone 'America/Argentina/Buenos_Aires', coalesce(p_reason, ''));
  end loop;
end; $$;
revoke all on function public.create_availability_blocks(uuid[], uuid, timestamp, timestamp, text) from public;
grant execute on function public.create_availability_blocks(uuid[], uuid, timestamp, timestamp, text) to anon, authenticated;

-- Bloquea varios complejos seleccionando el complejo completo o canchas específicas por cada uno.
create or replace function public.create_availability_blocks_by_court(
  p_selections jsonb, p_starts_local timestamp, p_ends_local timestamp, p_reason text
) returns void language plpgsql set search_path = '' as $$
declare
  selection jsonb;
  complex_id uuid;
  court_id uuid;
  all_courts boolean;
  court_ids jsonb;
  selected_complexes uuid[] := array[]::uuid[];
begin
  if p_selections is null or pg_catalog.jsonb_typeof(p_selections) <> 'array' then
    raise exception 'Elegí al menos un complejo.';
  end if;
  if pg_catalog.jsonb_array_length(p_selections) = 0 then
    raise exception 'Elegí al menos un complejo.';
  end if;
  if pg_catalog.jsonb_array_length(p_selections) > 100 then
    raise exception 'No se pueden bloquear más de 100 complejos en una operación.';
  end if;
  if p_starts_local is null or p_ends_local is null or p_starts_local >= p_ends_local then
    raise exception 'La fecha y hora de Hasta debe ser posterior a Desde.';
  end if;

  for selection in
    select item from pg_catalog.jsonb_array_elements(p_selections) as items(item)
  loop
    if pg_catalog.jsonb_typeof(selection) is distinct from 'object'
       or pg_catalog.jsonb_typeof(selection->'all_courts') is distinct from 'boolean' then
      raise exception 'La selección de bloqueo no es válida.';
    end if;

    complex_id := nullif(selection->>'complex_id', '')::uuid;
    if complex_id is null then
      raise exception 'La selección contiene un complejo inválido.';
    end if;
    if complex_id = any(selected_complexes) then
      raise exception 'No repitas un complejo en la selección de bloqueos.';
    end if;
    selected_complexes := pg_catalog.array_append(selected_complexes, complex_id);
    all_courts := (selection->>'all_courts')::boolean;
    court_ids := selection->'court_ids';

    if all_courts then
      if court_ids is not null and court_ids <> '[]'::jsonb then
        raise exception 'Una selección de complejo completo no debe incluir canchas.';
      end if;
      insert into public.availability_blocks (complex_id, court_id, starts_at, ends_at, reason)
      values (complex_id, null,
        p_starts_local at time zone 'America/Argentina/Buenos_Aires',
        p_ends_local at time zone 'America/Argentina/Buenos_Aires',
        coalesce(p_reason, ''));
    else
      if pg_catalog.jsonb_typeof(court_ids) is distinct from 'array' then
        raise exception 'Elegí al menos una cancha o bloqueá todo el complejo.';
      end if;
      if pg_catalog.jsonb_array_length(court_ids) = 0 then
        raise exception 'Elegí al menos una cancha o bloqueá todo el complejo.';
      end if;

      for court_id in
        select distinct value::uuid
        from pg_catalog.jsonb_array_elements_text(court_ids) as courts(value)
      loop
        insert into public.availability_blocks (complex_id, court_id, starts_at, ends_at, reason)
        values (complex_id, court_id,
          p_starts_local at time zone 'America/Argentina/Buenos_Aires',
          p_ends_local at time zone 'America/Argentina/Buenos_Aires',
          coalesce(p_reason, ''));
      end loop;
    end if;
  end loop;
end; $$;
revoke all on function public.create_availability_blocks_by_court(jsonb, timestamp, timestamp, text) from public;
grant execute on function public.create_availability_blocks_by_court(jsonb, timestamp, timestamp, text) to anon, authenticated;

-- Publicar las reservas y conversaciones para Supabase Realtime.
create or replace view public.public_catalog_images with (security_barrier = true) as
  select i.complex_id, i.court_id, i.storage_key
  from public.catalog_images i
  where (i.complex_id is not null and exists (
    select 1 from public.complexes x where x.id = i.complex_id and x.active
  )) or (i.court_id is not null and exists (
    select 1 from public.courts c join public.complexes x on x.id = c.complex_id
    where c.id = i.court_id and c.active and x.active
  ));
revoke all on public.public_catalog_images from public;
grant select on public.public_catalog_images to anon, authenticated;

do $$
declare table_name text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise exception 'No existe la publicación supabase_realtime. Revisá la configuración de Realtime en Supabase.';
  end if;
  foreach table_name in array array['bookings', 'booking_messages'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = table_name
    ) then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end; $$;

-- Pagos informados por el jugador y reservas manuales del propietario.
-- Los comprobantes se guardan en el bucket público de R2 elegido por el usuario.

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

-- Conserva el alias/CBU existente y admite varias opciones de transferencia.
-- Requiere migracion-pagos-reservas-manuales-supabase.sql.

alter table public.owner_payment_details add column if not exists transfer_options jsonb;

update public.owner_payment_details
set transfer_options = case
  when transfer_account <> '' and recipient_name <> ''
    then jsonb_build_array(jsonb_build_object('account', transfer_account, 'recipient', recipient_name))
  else '[]'::jsonb
end
where transfer_options is null;

alter table public.owner_payment_details alter column transfer_options set default '[]'::jsonb;
alter table public.owner_payment_details alter column transfer_options set not null;

create or replace function public.valid_transfer_options(options jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(options) is distinct from 'array' then return false; end if;
  return not exists (
    select 1 from jsonb_array_elements(options) option
    where jsonb_typeof(option) is distinct from 'object'
       or jsonb_typeof(option->'account') is distinct from 'string'
       or jsonb_typeof(option->'recipient') is distinct from 'string'
       or char_length(btrim(option->>'account')) not between 1 and 100
       or char_length(btrim(option->>'recipient')) not between 1 and 120
  );
end; $$;

alter table public.owner_payment_details drop constraint if exists owner_payment_details_transfer_options_check;
alter table public.owner_payment_details add constraint owner_payment_details_transfer_options_check
  check (public.valid_transfer_options(transfer_options));

-- Exigir un correo confirmado sin impedir la creación inicial del perfil.
create or replace function public.account_type()
returns text language sql stable security definer set search_path = ''
as $$
  select account_type from public.profiles
  where id = (select auth.jwt()->>'sub')
    and (select auth.jwt()->>'iss') = 'https://securetoken.google.com/cancha-x'
    and (select auth.jwt()->>'aud') = 'cancha-x'
    and (select auth.jwt()->>'email_verified') = 'true'
$$;
revoke all on function public.account_type() from public;
grant execute on function public.account_type() to anon, authenticated;

drop policy if exists "Firebase correo confirmado" on public.profiles;
drop policy if exists "Correo confirmado para leer perfil" on public.profiles;
create policy "Correo confirmado para leer perfil" on public.profiles as restrictive
  for select to anon, authenticated using ((select auth.jwt()->>'email_verified') = 'true');
drop policy if exists "Correo confirmado para editar perfil" on public.profiles;
create policy "Correo confirmado para editar perfil" on public.profiles as restrictive
  for update to anon, authenticated
  using ((select auth.jwt()->>'email_verified') = 'true')
  with check ((select auth.jwt()->>'email_verified') = 'true');

do $$
declare t text;
begin
  foreach t in array array['complexes', 'courts', 'teams', 'bookings', 'opening_hours',
    'availability_blocks', 'booking_messages', 'catalog_images', 'owner_payment_details', 'payment_receipts'] loop
    execute format('drop policy if exists %I on public.%I', 'Firebase correo confirmado', t);
    execute format(
      'create policy %I on public.%I as restrictive for all to anon, authenticated using ((select auth.jwt()->>''email_verified'') = ''true'') with check ((select auth.jwt()->>''email_verified'') = ''true'')',
      'Firebase correo confirmado', t);
  end loop;
end; $$;

-- Limpieza automática de reservas: la cola conserva las rutas hasta limpiar R2.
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
