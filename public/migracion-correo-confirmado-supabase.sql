-- Requiere el esquema unificado de CanchaX. No elimina perfiles ni datos existentes.
-- El perfil puede crearse antes de confirmar el correo, pero no leerse ni editarse.
begin;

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

commit;
