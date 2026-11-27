-- Habilita los cambios de reservas y mensajes para Supabase Realtime.
-- Conserva las políticas RLS existentes; ejecutar en Supabase SQL Editor.
begin;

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

commit;
