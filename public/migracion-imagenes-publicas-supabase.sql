-- Expone únicamente las fotos del catálogo activo, sin datos de propietarios.
begin;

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

commit;
ah