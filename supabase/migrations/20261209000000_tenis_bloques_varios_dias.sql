-- Migration: 20261209000000_tenis_bloques_varios_dias
--
-- La gestora de tenis carga bloques en varios días a la vez (además de varias canchas):
--   · Fijo (semanal): varios días de la semana × las canchas elegidas.
--   · Puntual: un rango de fechas "desde"–"hasta" (inclusive, hasta 62 días) × las canchas
--     elegidas; cancela las reservas que pisa y las devuelve para avisar.
-- Todo o nada: si una combinación falla, no se crea ningún bloque ni se cancela ninguna reserva.
-- Editar un bloque existente sigue siendo de a uno (tenis_bloque_guardar /
-- tenis_bloqueo_puntual_editar).
--
-- Qué hay acá (sólo gestor, es_gestor_tenis(); authenticated + service_role):
--   · tenis_bloques_fijos_crear(p jsonb) → {creados, bloques:[ids]}
--       p = {canchas: uuid[] | null (null = todas → una fila con cancha_id null por día),
--            dias_semana: int[] (ISO 1 = lunes … 7 = domingo), tipo, titulo, hora_desde,
--            hora_hasta, vigente_desde?, vigente_hasta?}
--     Cada fila pasa por tenis_bloque_guardar: mismas validaciones (bloque_invalido,
--     cancha_inexistente, tipo_bloque_invalido por el trigger de 20261205000000).
--   · tenis_bloqueos_puntuales_crear(p jsonb) → {creados, bloques:[ids],
--       reservas_canceladas:[ids], reservas:[tenis_aviso]}
--       p = {canchas: uuid[] | null, desde: date, hasta: date, hora_desde, hora_hasta, tipo, titulo}
--     Cada (fecha × cancha) pasa por tenis_bloqueo_puntual: mismo lock por cancha (todas las
--     canchas involucradas se toman al principio, en orden), misma cancelación y mismo aviso.
--     Una reserva cancelada aparece una sola vez (la segunda vez ya no está viva).
--
-- Sin códigos de error nuevos: un rango de fechas invertido o de más de 62 días responde
-- rango_invalido (el mismo de los reportes, 20261128000000).
--
-- No redefine ninguna función existente. Deploy: aplicar ANTES de deployar la tenis-gestion
-- nueva (acción bloqueos-puntuales) y antes de la OTA. La app vieja sigue andando: usa
-- tenis_bloque_guardar y bloqueo-puntual, que no cambian.

-- ─── Helpers ──────────────────────────────────────────────────────────────────

-- canchas del payload: null / ausente = [null] (todas, una sola fila). Si no, uuid[] sin
-- repetir (1..50). No es un arreglo o viene vacío → parametros; un id mal formado →
-- parametros; una cancha que no existe → cancha_inexistente.
create or replace function tenis_bloques_canchas(p jsonb)
returns uuid[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v uuid[];
begin
  if p is null or jsonb_typeof(p) = 'null' then
    return array[null::uuid];
  end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) = 0 or jsonb_array_length(p) > 50 then
    perform tenis_error('parametros');
  end if;
  begin
    select array_agg(distinct x::uuid) into v from jsonb_array_elements_text(p) x;
  exception when invalid_text_representation then
    perform tenis_error('parametros');
  end;
  if exists (select 1 from unnest(v) c where c is null) then
    perform tenis_error('parametros');
  end if;
  if exists (select 1 from unnest(v) c where not exists (select 1 from tenis_canchas t where t.id = c)) then
    perform tenis_error('cancha_inexistente');
  end if;
  return v;
end;
$$;

-- ─── Bloques fijos en varios días ─────────────────────────────────────────────

create or replace function tenis_bloques_fijos_crear(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_canchas uuid[];
  v_dias    int[];
  v_c       uuid;
  v_d       int;
  v_ids     uuid[] := '{}';
begin
  if not es_gestor_tenis() then
    perform tenis_error('no_autorizado');
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    perform tenis_error('parametros');
  end if;

  v_canchas := tenis_bloques_canchas(p->'canchas');

  if jsonb_typeof(p->'dias_semana') is distinct from 'array' or jsonb_array_length(p->'dias_semana') = 0 then
    perform tenis_error('parametros');
  end if;
  begin
    select array_agg(distinct x::int order by x::int) into v_dias from jsonb_array_elements_text(p->'dias_semana') x;
  exception when invalid_text_representation then
    perform tenis_error('bloque_invalido');
  end;
  if exists (select 1 from unnest(v_dias) d where d is null or d not between 1 and 7) then
    perform tenis_error('bloque_invalido');
  end if;

  -- Cada fila con las validaciones de siempre. Un error corta todo: la llamada es una sola
  -- sentencia, así que las filas ya creadas se deshacen con ella.
  foreach v_c in array v_canchas loop
    foreach v_d in array v_dias loop
      v_ids := v_ids || tenis_bloque_guardar(jsonb_build_object(
        'cancha_id',     v_c,
        'tipo',          p->'tipo',
        'titulo',        p->'titulo',
        'dia_semana',    v_d,
        'hora_desde',    p->'hora_desde',
        'hora_hasta',    p->'hora_hasta',
        'vigente_desde', p->'vigente_desde',
        'vigente_hasta', p->'vigente_hasta'));
    end loop;
  end loop;

  return jsonb_build_object('creados', cardinality(v_ids), 'bloques', to_jsonb(v_ids));
end;
$$;

-- ─── Bloqueos puntuales en un rango de fechas ─────────────────────────────────

create or replace function tenis_bloqueos_puntuales_crear(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_canchas    uuid[];
  v_desde      date;
  v_hasta      date;
  v_hora_desde time;
  v_hora_hasta time;
  v_fecha      date;
  v_c          uuid;
  v_r          jsonb;
  v_bloques    uuid[] := '{}';
  v_ids        jsonb  := '[]';
  v_avisos     jsonb  := '[]';
begin
  if not es_gestor_tenis() then
    perform tenis_error('no_autorizado');
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    perform tenis_error('parametros');
  end if;

  v_canchas := tenis_bloques_canchas(p->'canchas');

  begin
    v_desde      := (p->>'desde')::date;
    v_hasta      := (p->>'hasta')::date;
    v_hora_desde := (p->>'hora_desde')::time;
    v_hora_hasta := (p->>'hora_hasta')::time;
  exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    perform tenis_error('bloque_invalido');
  end;
  if v_desde is null or v_hasta is null or v_hora_desde is null or v_hora_hasta is null then
    perform tenis_error('bloque_invalido');
  end if;
  if v_hasta < v_desde or v_hasta - v_desde + 1 > 62 then
    perform tenis_error('rango_invalido');
  end if;

  -- Todas las canchas involucradas, en orden, antes de empezar (mismo lock que toma una reserva
  -- en curso). tenis_bloqueo_puntual vuelve a pedirlas por día: ya son nuestras.
  for v_c in select c.id from tenis_canchas c
              where v_canchas[1] is null or c.id = any(v_canchas) order by c.id loop
    perform tenis_lock('cancha:' || v_c::text);
  end loop;

  for v_fecha in select d::date from generate_series(v_desde, v_hasta, interval '1 day') d loop
    foreach v_c in array v_canchas loop
      v_r := tenis_bloqueo_puntual(v_c, tenis_ts(v_fecha, v_hora_desde), tenis_ts(v_fecha, v_hora_hasta),
                                   p->>'tipo', p->>'titulo');
      v_bloques := v_bloques || (v_r->>'bloque_id')::uuid;
      v_ids     := v_ids || coalesce(v_r->'reservas_canceladas', '[]');
      v_avisos  := v_avisos || coalesce(v_r->'reservas', '[]');
    end loop;
  end loop;

  return jsonb_build_object(
    'creados',             cardinality(v_bloques),
    'bloques',             to_jsonb(v_bloques),
    'reservas_canceladas', v_ids,
    'reservas',            v_avisos
  );
end;
$$;

-- ─── Permisos ─────────────────────────────────────────────────────────────────

revoke execute on function tenis_bloques_canchas(jsonb)           from public, anon, authenticated;
revoke execute on function tenis_bloques_fijos_crear(jsonb)       from public, anon;
revoke execute on function tenis_bloqueos_puntuales_crear(jsonb)  from public, anon;
grant  execute on function tenis_bloques_fijos_crear(jsonb)       to authenticated, service_role;
grant  execute on function tenis_bloqueos_puntuales_crear(jsonb)  to authenticated, service_role;
