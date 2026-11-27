begin;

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

commit;
