-- INSTALADOR LEGADO PARA SUPABASE AUTH. No usar con el cliente Firebase.
-- Para Firebase, ejecutar schema.sql y luego migracion-supabase.sql.
-- CANCHAX: instalación completa para un proyecto Supabase NUEVO y vacío.
-- No ejecutar sobre una base existente: usar migracion-supabase.sql después de
-- respaldar y revisar la compatibilidad del esquema.
-- Auth, SMTP y las URLs de redirección se configuran en el panel de Supabase.
-- Todo el esquema se crea en una única transacción.
begin;

do $$
begin
  if exists (select 1 from auth.users) then
    raise exception 'Este instalador requiere un proyecto Supabase nuevo sin usuarios de Auth. No borres usuarios existentes para usarlo.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('profiles', 'complexes', 'courts', 'teams', 'bookings',
                        'opening_hours', 'availability_blocks', 'public_complexes', 'public_courts')
  ) then
    raise exception 'Ya existen objetos de CanchaX. No ejecutes este instalador en una base existente.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('handle_new_user', 'protect_profile_role', 'account_type',
                        'prepare_booking_insert', 'protect_booking_fields', 'guard_opening_hours',
                        'guard_availability_block', 'create_availability_block', 'available_slots')
  ) or exists (
    select 1 from pg_catalog.pg_trigger
    where tgrelid = 'auth.users'::regclass and tgname = 'on_auth_user_created' and not tgisinternal
  ) then
    raise exception 'Ya existen funciones o un trigger de autenticación con nombres usados por CanchaX. Revisá la base antes de continuar.';
  end if;
end; $$;

-- CANCHAX · Esquema inicial para Supabase. Ejecutar una sola vez en SQL Editor.
-- Antes de producción, revisar las políticas de acuerdo con las reglas comerciales del complejo.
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

-- Complejos: cualquiera autenticado puede descubrir los activos; solo el dueño los gestiona.
drop policy if exists "Ver complejos activos" on public.complexes;
create policy "Ver complejos activos" on public.complexes for select to authenticated using (active = true or owner_id = (select auth.uid()));
drop policy if exists "Crear complejo propio" on public.complexes;
create policy "Crear complejo propio" on public.complexes for insert to authenticated with check (owner_id = (select auth.uid()));
drop policy if exists "Editar complejo propio" on public.complexes;
create policy "Editar complejo propio" on public.complexes for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "Eliminar complejo propio" on public.complexes;
create policy "Eliminar complejo propio" on public.complexes for delete to authenticated using (owner_id = (select auth.uid()));

-- Canchas: los jugadores solo ven canchas activas de complejos activos.
drop policy if exists "Ver canchas disponibles" on public.courts;
create policy "Ver canchas disponibles" on public.courts for select to authenticated using ((active = true and exists (select 1 from public.complexes x where x.id = complex_id and x.active = true)) or owner_id = (select auth.uid()));
drop policy if exists "Crear cancha propia" on public.courts;
create policy "Crear cancha propia" on public.courts for insert to authenticated with check (owner_id = (select auth.uid()) and exists (select 1 from public.complexes x where x.id = complex_id and x.owner_id = (select auth.uid())));
drop policy if exists "Editar cancha propia" on public.courts;
create policy "Editar cancha propia" on public.courts for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()) and exists (select 1 from public.complexes x where x.id = complex_id and x.owner_id = (select auth.uid())));
drop policy if exists "Eliminar cancha propia" on public.courts;
create policy "Eliminar cancha propia" on public.courts for delete to authenticated using (owner_id = (select auth.uid()));

-- Equipos: solo su capitán puede leerlos y administrarlos.
drop policy if exists "Leer equipo propio" on public.teams;
create policy "Leer equipo propio" on public.teams for select to authenticated using (captain_id = (select auth.uid()));
drop policy if exists "Crear equipo propio" on public.teams;
create policy "Crear equipo propio" on public.teams for insert to authenticated with check (captain_id = (select auth.uid()));
drop policy if exists "Editar equipo propio" on public.teams;
create policy "Editar equipo propio" on public.teams for update to authenticated using (captain_id = (select auth.uid())) with check (captain_id = (select auth.uid()));
drop policy if exists "Eliminar equipo propio" on public.teams;
create policy "Eliminar equipo propio" on public.teams for delete to authenticated using (captain_id = (select auth.uid()));

-- Reservas: jugador y propietario pueden consultar sus propias reservas.
drop policy if exists "Ver reservas propias" on public.bookings;
create policy "Ver reservas propias" on public.bookings for select to authenticated using (customer_id = (select auth.uid()) or owner_id = (select auth.uid()));
drop policy if exists "Solicitar reserva propia" on public.bookings;
create policy "Solicitar reserva propia" on public.bookings for insert to authenticated with check (
  customer_id = (select auth.uid()) and status = 'pendiente' and
  exists (select 1 from public.courts c join public.complexes x on x.id = c.complex_id
    where c.id = bookings.court_id and c.complex_id = bookings.complex_id and c.owner_id = bookings.owner_id and c.active = true and x.active = true)
);
drop policy if exists "Actualizar estado de reserva propia" on public.bookings;
create policy "Actualizar estado de reserva propia" on public.bookings for update to authenticated
using (customer_id = (select auth.uid()) or owner_id = (select auth.uid()))
with check (customer_id = (select auth.uid()) or owner_id = (select auth.uid()));
drop policy if exists "Eliminar reserva propia" on public.bookings;
create policy "Eliminar reserva propia" on public.bookings for delete to authenticated using (customer_id = (select auth.uid()) or owner_id = (select auth.uid()));

-- El servidor decide propietario, complejo, precio y duración a partir de la cancha real.
create or replace function public.prepare_booking_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare c record;
begin
  if new.customer_id is distinct from (select auth.uid()) then
    raise exception 'La reserva debe pertenecer al usuario autenticado.';
  end if;
  select id, complex_id, owner_id, price, duration_minutes, active
    into c from public.courts where id = new.court_id;
  if not found or c.active is not true then
    raise exception 'La cancha no está disponible.';
  end if;
  if not exists (select 1 from public.complexes x where x.id = c.complex_id and x.active = true) then
    raise exception 'El complejo no está disponible.';
  end if;
  if new.starts_at <= now() then
    raise exception 'La reserva debe ser en el futuro.';
  end if;
  if new.team_id is not null and not exists (select 1 from public.teams t where t.id = new.team_id and t.captain_id = (select auth.uid())) then
    raise exception 'El equipo seleccionado no te pertenece.';
  end if;
  new.owner_id := c.owner_id;
  new.complex_id := c.complex_id;
  new.price := c.price;
  new.ends_at := new.starts_at + make_interval(mins => c.duration_minutes);
  new.status := 'pendiente';
  return new;
end; $$;
drop trigger if exists prepare_booking_insert_trigger on public.bookings;
create trigger prepare_booking_insert_trigger before insert on public.bookings for each row execute function public.prepare_booking_insert();

-- Evita que un usuario modifique datos económicos o la identidad/horario de una reserva ya creada.
create or replace function public.protect_booking_fields()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (select auth.uid()) = old.customer_id and new.status not in ('pendiente','cancelada') then
    raise exception 'El jugador solo puede cancelar su reserva; la confirmación corresponde al complejo.';
  end if;
  if new.court_id is distinct from old.court_id or
     new.complex_id is distinct from old.complex_id or
     new.owner_id is distinct from old.owner_id or
     new.customer_id is distinct from old.customer_id or
     new.customer_name is distinct from old.customer_name or
     new.customer_email is distinct from old.customer_email or
     new.team_id is distinct from old.team_id or
     new.starts_at is distinct from old.starts_at or
     new.ends_at is distinct from old.ends_at or
     new.price is distinct from old.price then
    raise exception 'Los datos principales de una reserva no se pueden modificar.';
  end if;
  return new;
end; $$;
drop trigger if exists protect_booking_fields_trigger on public.bookings;
create trigger protect_booking_fields_trigger before update on public.bookings for each row execute function public.protect_booking_fields();

-- IMPORTANTE: no habilites acceso anon a tablas con información personal. Las páginas requieren sesión.

-- Permisos de tabla; las políticas RLS restringen las filas y operaciones.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.complexes, public.courts,
  public.teams, public.bookings to authenticated;

-- Ejecutar después del esquema inicial en el SQL Editor de Supabase.
-- Los complejos comienzan cerrados: el propietario debe configurar cada día.

alter table public.complexes add column if not exists latitude double precision;
alter table public.complexes add column if not exists longitude double precision;
alter table public.bookings add column if not exists customer_phone text;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  account_type text not null default 'jugador' check (account_type in ('jugador', 'propietario')),
  created_at timestamptz not null default now()
);
alter table public.profiles add column if not exists phone text not null default '';
alter table public.profiles enable row level security;

insert into public.profiles (id, full_name, phone, account_type)
select id, coalesce(raw_user_meta_data->>'full_name', ''),
       coalesce(raw_user_meta_data->>'phone', ''),
       case when raw_user_meta_data->>'account_type' = 'propietario'
            or exists (select 1 from public.complexes c where c.owner_id = auth.users.id)
            then 'propietario' else 'jugador' end
from auth.users
on conflict (id) do nothing;

update public.profiles p set phone = coalesce(u.raw_user_meta_data->>'phone', '')
from auth.users u where p.id = u.id and p.phone = '';

-- No convertir silenciosamente propietarios existentes en jugadores.
do $$
begin
  if exists (select 1 from public.complexes c join public.profiles p on p.id = c.owner_id
             where p.account_type <> 'propietario') then
    raise exception 'Hay propietarios de complejos con perfil jugador. Corregí sus perfiles antes de aplicar la migración.';
  end if;
end; $$;

drop policy if exists "Leer perfil propio" on public.profiles;
create policy "Leer perfil propio" on public.profiles for select to authenticated using (id = (select auth.uid()));
drop policy if exists "Actualizar perfil propio" on public.profiles;
create policy "Actualizar perfil propio" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
grant select, update on public.profiles to authenticated;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name, phone, account_type)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', ''),
          coalesce(new.raw_user_meta_data->>'phone', ''),
          case when new.raw_user_meta_data->>'account_type' = 'propietario'
               then 'propietario' else 'jugador' end);
  return new;
end; $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.protect_profile_role()
returns trigger language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null and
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
as $$ select account_type from public.profiles where id = (select auth.uid()) $$;
revoke all on function public.account_type() from public;
grant execute on function public.account_type() to authenticated;

-- El catálogo público expone solamente las columnas necesarias.
drop policy if exists "Catálogo público de complejos activos" on public.complexes;
drop policy if exists "Catálogo público de canchas activas" on public.courts;
revoke select on public.complexes, public.courts from public, anon;
grant select on public.complexes, public.courts to authenticated;
create or replace view public.public_complexes with (security_barrier = true) as
  select id, name, city, address, latitude, longitude, description, active
  from public.complexes where active;
create or replace view public.public_courts with (security_barrier = true) as
  select c.id, c.complex_id, c.name, c.type, c.price, c.duration_minutes, c.active
  from public.courts c join public.complexes x on x.id = c.complex_id
  where c.active and x.active;
grant select on public.public_complexes, public.public_courts to anon, authenticated;

drop policy if exists "Crear complejo propio" on public.complexes;
create policy "Crear complejo propio" on public.complexes for insert to authenticated
  with check (owner_id = (select auth.uid()) and public.account_type() = 'propietario');
drop policy if exists "Editar complejo propio" on public.complexes;
create policy "Editar complejo propio" on public.complexes for update to authenticated
  using (owner_id = (select auth.uid()) and public.account_type() = 'propietario')
  with check (owner_id = (select auth.uid()) and public.account_type() = 'propietario');
drop policy if exists "Eliminar complejo propio" on public.complexes;
create policy "Eliminar complejo propio" on public.complexes for delete to authenticated
  using (owner_id = (select auth.uid()) and public.account_type() = 'propietario');

drop policy if exists "Crear cancha propia" on public.courts;
create policy "Crear cancha propia" on public.courts for insert to authenticated
  with check (owner_id = (select auth.uid()) and public.account_type() = 'propietario'
    and exists (select 1 from public.complexes x where x.id = complex_id and x.owner_id = (select auth.uid())));
drop policy if exists "Editar cancha propia" on public.courts;
create policy "Editar cancha propia" on public.courts for update to authenticated
  using (owner_id = (select auth.uid()) and public.account_type() = 'propietario')
  with check (owner_id = (select auth.uid()) and public.account_type() = 'propietario'
    and exists (select 1 from public.complexes x where x.id = complex_id and x.owner_id = (select auth.uid())));
drop policy if exists "Eliminar cancha propia" on public.courts;
create policy "Eliminar cancha propia" on public.courts for delete to authenticated
  using (owner_id = (select auth.uid()) and public.account_type() = 'propietario');

drop policy if exists "Crear equipo propio" on public.teams;
create policy "Crear equipo propio" on public.teams for insert to authenticated
  with check (captain_id = (select auth.uid()) and public.account_type() = 'jugador');
drop policy if exists "Editar equipo propio" on public.teams;
create policy "Editar equipo propio" on public.teams for update to authenticated
  using (captain_id = (select auth.uid()) and public.account_type() = 'jugador')
  with check (captain_id = (select auth.uid()) and public.account_type() = 'jugador');
drop policy if exists "Eliminar equipo propio" on public.teams;
create policy "Eliminar equipo propio" on public.teams for delete to authenticated
  using (captain_id = (select auth.uid()) and public.account_type() = 'jugador');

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
grant select, insert, update, delete on public.opening_hours, public.availability_blocks to authenticated;

drop policy if exists "Gestionar horarios propios" on public.opening_hours;
create policy "Gestionar horarios propios" on public.opening_hours for all to authenticated
  using (public.account_type() = 'propietario' and exists
    (select 1 from public.complexes c where c.id = complex_id and c.owner_id = (select auth.uid())))
  with check (public.account_type() = 'propietario' and exists
    (select 1 from public.complexes c where c.id = complex_id and c.owner_id = (select auth.uid())));
drop policy if exists "Gestionar bloqueos propios" on public.availability_blocks;
create policy "Gestionar bloqueos propios" on public.availability_blocks for all to authenticated
  using (public.account_type() = 'propietario' and exists
    (select 1 from public.complexes c where c.id = complex_id and c.owner_id = (select auth.uid())))
  with check (public.account_type() = 'propietario' and exists
    (select 1 from public.complexes c where c.id = complex_id and c.owner_id = (select auth.uid()))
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
grant execute on function public.create_availability_block(uuid, uuid, timestamp, timestamp, text) to authenticated;

create or replace function public.prepare_booking_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare c record; p record; local_start timestamp; local_end timestamp; hours record;
begin
  if new.customer_id is distinct from (select auth.uid()) or public.account_type() is distinct from 'jugador' then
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
    where t.id = new.team_id and t.captain_id = (select auth.uid())) then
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
  select email into new.customer_email from auth.users where id = new.customer_id;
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
    if (select auth.uid()) = old.customer_id and public.account_type() = 'jugador' then
      if new.status <> 'cancelada' then raise exception 'El jugador solo puede cancelar.'; end if;
    elsif (select auth.uid()) = old.owner_id and public.account_type() = 'propietario' then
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
create policy "Solicitar reserva propia" on public.bookings for insert to authenticated
  with check (customer_id = (select auth.uid()) and public.account_type() = 'jugador' and status = 'pendiente'
    and exists (select 1 from public.courts c join public.complexes x on x.id = c.complex_id
      where c.id = court_id and c.complex_id = bookings.complex_id and c.owner_id = bookings.owner_id and c.active and x.active));
drop policy if exists "Eliminar reserva propia" on public.bookings;

-- Solo devuelve horarios libres, sin datos de otras reservas.
create or replace function public.available_slots(p_court_id uuid, p_date date)
returns table (starts_at timestamptz) language plpgsql security definer set search_path = '' as $$
declare c record; h record; local_begin timestamp; local_last timestamp;
begin
  if (select auth.uid()) is null or public.account_type() is distinct from 'jugador' then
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
grant execute on function public.available_slots(uuid, date) to authenticated;

commit;
