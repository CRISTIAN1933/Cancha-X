-- Conserva el alias/CBU existente y admite varias opciones de transferencia.
-- Requiere migracion-pagos-reservas-manuales-supabase.sql.
begin;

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

commit;
