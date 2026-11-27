-- CANCHAX · Esquema inicial heredado. Ejecutar únicamente seguido por migracion-supabase.sql.
-- Por sí solo usa Supabase Auth y no es compatible con el cliente Firebase.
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
