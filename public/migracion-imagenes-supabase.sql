-- Imágenes de complejos y canchas (archivos en Cloudflare R2, datos en Supabase)
-- y bloqueo de disponibilidad en varios complejos a la vez.
-- Ejecutar en el SQL Editor de Supabase. Es seguro repetirlo.

begin;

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

commit;
