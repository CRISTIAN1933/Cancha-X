-- Ejecutar después de migracion-supabase.sql. Conserva las reservas existentes.
begin;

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

commit;
