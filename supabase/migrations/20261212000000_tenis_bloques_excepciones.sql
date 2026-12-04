-- Migration: 20261212000000_tenis_bloques_excepciones
--
-- La gestora de tenis borra un bloque fijo (semanal) eligiendo el alcance, como en un calendario
-- (pedido 2026-12-04). Hasta acá "BORRAR BLOQUE" borraba la serie entera.
--
--   · tenis_bloques_excepciones (bloque_id, fecha): fechas en las que un bloque fijo NO rige.
--     RLS cerrada: sólo la leen las funciones security definer (y service_role, para
--     tenis-invitados). Se borran con el bloque (on delete cascade) y cuando cambia el día de la
--     semana de la serie (trigger: esas fechas ya no son de la serie).
--   · tenis_bloque_aplica(b, fecha): ¿el bloque rige esa fecha? Puntual de esa fecha, o fijo de
--     ese día de la semana dentro de su vigencia y sin excepción. Una sola regla para todo lo que
--     expande bloques en una fecha:
--       - tenis_bloques_dia (misma firma) → tenis_validar_turno, tenis_validar_hueco,
--         tenis_disponibilidad, tenis_grilla, tenis_disponibilidad_semana, los reportes de uso y
--         los caminos de socio, staff e invitado (todos pasan por tenis_validar_turno).
--       - tenis_resumen_mes (misma firma; contaba los bloques por su cuenta).
--     La web pública (Edge Function tenis-invitados) arma los bloques desde las filas: lee
--     también las excepciones del rango (service_role) y las saltea (_shared/tenisReglas.ts).
--   · tenis_bloque_cancelar(p_bloque_id, p_fecha, p_alcance) → jsonb. Sólo gestor
--     (es_gestor_tenis()); authenticated + service_role. Sólo bloques fijos activos:
--       'dia'        → excepción en p_fecha (repetirlo no falla). La serie sigue.
--       'siguientes' → la serie termina el día anterior (vigente_hasta = p_fecha − 1) y se van
--                      las excepciones posteriores. Si no queda ningún día (p_fecha es la
--                      primera vez que rige), se borra la fila.
--       'todos'      → se borra la serie (igual que tenis_bloque_borrar, que también borra la
--                      fila; las reservas no apuntan a bloques). p_fecha no hace falta.
--     Para 'dia' y 'siguientes', p_fecha tiene que ser un día de la serie: su día de la semana y
--     dentro de la vigencia. Un bloque de todas las canchas es una sola fila: el alcance vale
--     para todas. Uno cargado en varias canchas es una fila por cancha: actúa sólo sobre esa.
--     Devuelve {bloque_id, alcance, fecha, resultado: 'excepcion' | 'recortado' | 'borrado',
--     vigente_hasta}.
--
-- Códigos de error nuevos: bloque_no_recurrente (un puntual: se borra con tenis_bloque_borrar),
-- fecha_fuera_de_serie (la fecha no es un día de la serie). Además: no_autorizado, parametros,
-- bloque_inexistente (no existe o está inactivo).
--
-- Deploy: aplicar ANTES de deployar tenis-invitados (lee la tabla nueva) y antes de la OTA (la
-- app llama a tenis_bloque_cancelar). La app anterior sigue usando tenis_bloque_borrar.

-- ─── Tabla ────────────────────────────────────────────────────────────────────

create table if not exists tenis_bloques_excepciones (
  bloque_id  uuid        not null references tenis_bloques(id) on delete cascade,
  fecha      date        not null,
  creado_por uuid        references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (bloque_id, fecha)
);

create index if not exists tenis_bloques_excepciones_fecha_idx on tenis_bloques_excepciones (fecha);

alter table tenis_bloques_excepciones enable row level security;
revoke all on table tenis_bloques_excepciones from public, anon, authenticated;
grant all on table tenis_bloques_excepciones to service_role;

-- Cambiar el día de la semana de una serie (tenis_bloque_guardar) deja sus excepciones fuera de
-- la serie: se borran para que no reaparezcan si vuelve al día anterior.
create or replace function tenis_bloques_tg_excepciones()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.dia_semana is distinct from old.dia_semana then
    delete from tenis_bloques_excepciones where bloque_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists tenis_bloques_excepciones_dia on tenis_bloques;
create trigger tenis_bloques_excepciones_dia
  after update of dia_semana on tenis_bloques
  for each row execute function tenis_bloques_tg_excepciones();

revoke execute on function tenis_bloques_tg_excepciones() from public, anon, authenticated;

-- ─── ¿El bloque rige esa fecha? ───────────────────────────────────────────────

create or replace function tenis_bloque_aplica(b tenis_bloques, p_fecha date)
returns boolean
language sql
stable
set search_path = public
as $$
  select b.activo
     and (b.fecha = p_fecha
       or (b.dia_semana = extract(isodow from p_fecha)::int
           and (b.vigente_desde is null or p_fecha >= b.vigente_desde)
           and (b.vigente_hasta is null or p_fecha <= b.vigente_hasta)
           and not exists (select 1 from tenis_bloques_excepciones e
                            where e.bloque_id = b.id and e.fecha = p_fecha)))
$$;

revoke execute on function tenis_bloque_aplica(tenis_bloques, date) from public, anon, authenticated;

-- ─── Igual que en 20261112000000, salteando las excepciones ───────────────────

create or replace function tenis_bloques_dia(p_fecha date)
returns table (
  bloque_id  uuid,
  cancha_id  uuid,
  tipo       text,
  titulo     text,
  recurrente boolean,
  inicio     timestamptz,
  fin        timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select b.id, c.id, b.tipo, b.titulo, b.dia_semana is not null,
         tenis_ts(p_fecha, b.hora_desde),
         case when b.hora_hasta = '24:00'::time then tenis_ts(p_fecha + 1, '00:00')
              else tenis_ts(p_fecha, b.hora_hasta) end
  from tenis_bloques b
  join tenis_canchas c on c.activa and (b.cancha_id is null or b.cancha_id = c.id)
  where b.activo
    and (b.fecha = p_fecha or b.dia_semana = extract(isodow from p_fecha)::int)
    and tenis_bloque_aplica(b, p_fecha)
$$;

revoke execute on function tenis_bloques_dia(date) from public, anon, authenticated;

-- ─── Igual que en 20261207000000, salteando las excepciones ───────────────────

create or replace function tenis_resumen_mes(p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not es_canchero() then
    perform tenis_error('no_autorizado');
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 61 then
    perform tenis_error('parametros');
  end if;

  return coalesce((
    with dias as (
      select d::date as fecha from generate_series(p_desde::timestamp, p_hasta::timestamp, interval '1 day') d
    ),
    res as (
      select tenis_local(r.inicio)::date as fecha, count(*)::int as n
      from tenis_reservas r
      where r.estado in ('pendiente_confirmacion', 'pendiente_comprobante', 'confirmada', 'jugada', 'no_show')
        and r.inicio >= tenis_ts(p_desde, '00:00') and r.inicio < tenis_ts(p_hasta + 1, '00:00')
      group by 1
    )
    select jsonb_agg(jsonb_build_object(
             'fecha',    d.fecha,
             'reservas', coalesce(res.n, 0),
             'bloques',  (select count(*)::int from tenis_bloques b
                           where b.activo
                             and (b.cancha_id is null
                               or exists (select 1 from tenis_canchas c where c.id = b.cancha_id and c.activa))
                             and tenis_bloque_aplica(b, d.fecha)),
             'abierto',  coalesce(h.activo, true)
           ) order by d.fecha)
    from dias d
    left join res on res.fecha = d.fecha
    left join tenis_horarios h on h.dia_semana = extract(isodow from d.fecha)::int
  ), '[]'::jsonb);
end;
$$;

revoke execute on function tenis_resumen_mes(date, date) from public, anon;
grant  execute on function tenis_resumen_mes(date, date) to authenticated, service_role;

-- ─── Borrar un bloque fijo: este día, este y los siguientes, o todos ──────────

create or replace function tenis_bloque_cancelar(p_bloque_id uuid, p_fecha date, p_alcance text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_b     tenis_bloques%rowtype;
  v_hasta date;
begin
  if not es_gestor_tenis() then
    perform tenis_error('no_autorizado');
  end if;
  if p_bloque_id is null or p_alcance is null or p_alcance not in ('dia', 'siguientes', 'todos')
     or (p_alcance <> 'todos' and p_fecha is null) then
    perform tenis_error('parametros');
  end if;

  select * into v_b from tenis_bloques where id = p_bloque_id for update;
  if not found or not v_b.activo then
    perform tenis_error('bloque_inexistente');
  end if;
  if v_b.dia_semana is null then
    perform tenis_error('bloque_no_recurrente');
  end if;

  if p_alcance = 'todos' then
    delete from tenis_bloques where id = v_b.id;
    return jsonb_build_object('bloque_id', v_b.id, 'alcance', p_alcance, 'fecha', p_fecha,
                              'resultado', 'borrado', 'vigente_hasta', null);
  end if;

  if extract(isodow from p_fecha)::int <> v_b.dia_semana
     or (v_b.vigente_desde is not null and p_fecha < v_b.vigente_desde)
     or (v_b.vigente_hasta is not null and p_fecha > v_b.vigente_hasta) then
    perform tenis_error('fecha_fuera_de_serie');
  end if;

  if p_alcance = 'dia' then
    insert into tenis_bloques_excepciones (bloque_id, fecha, creado_por)
    values (v_b.id, p_fecha, auth.uid())
    on conflict (bloque_id, fecha) do nothing;
    return jsonb_build_object('bloque_id', v_b.id, 'alcance', p_alcance, 'fecha', p_fecha,
                              'resultado', 'excepcion', 'vigente_hasta', v_b.vigente_hasta);
  end if;

  -- 'siguientes': la vez anterior de la serie es p_fecha − 7. Si cae antes de vigente_desde,
  -- p_fecha era la primera vez que regía y no queda ningún día: se borra la fila.
  if v_b.vigente_desde is not null and p_fecha - 7 < v_b.vigente_desde then
    delete from tenis_bloques where id = v_b.id;
    return jsonb_build_object('bloque_id', v_b.id, 'alcance', p_alcance, 'fecha', p_fecha,
                              'resultado', 'borrado', 'vigente_hasta', null);
  end if;

  v_hasta := p_fecha - 1;
  update tenis_bloques set vigente_hasta = v_hasta where id = v_b.id;
  delete from tenis_bloques_excepciones where bloque_id = v_b.id and fecha > v_hasta;
  return jsonb_build_object('bloque_id', v_b.id, 'alcance', p_alcance, 'fecha', p_fecha,
                            'resultado', 'recortado', 'vigente_hasta', v_hasta);
end;
$$;

revoke execute on function tenis_bloque_cancelar(uuid, date, text) from public, anon;
grant  execute on function tenis_bloque_cancelar(uuid, date, text) to authenticated, service_role;
