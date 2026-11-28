-- Calendario anual de la gestora de tenis (odd/tasks/tenis-paridad.md, P14).
--
-- La gestora (y el canchero) navegan cualquier día del año, no sólo la ventana de `dias_vista`
-- del socio. tenis_grilla y tenis_disponibilidad_semana ya aceptan cualquier fecha para el staff
-- (la ventana se aplica sólo al socio); falta el resumen del mes para el calendario "ELEGIR FECHA".
--
-- tenis_resumen_mes(p_desde, p_hasta) → [{fecha, reservas, bloques, abierto}], un elemento por día
-- de [p_desde, p_hasta] (hasta 62 días), en orden:
--   reservas: reservas vivas que empiezan ese día (hora argentina): pendiente_confirmacion,
--             pendiente_comprobante, confirmada, jugada y no_show.
--   bloques:  bloques activos que rigen ese día: los fijos de ese día de la semana dentro de su
--             vigencia y los puntuales de esa fecha. Un bloque de todas las canchas cuenta uno;
--             el de una cancha inactiva no cuenta (igual que tenis_bloques_dia).
--   abierto:  tenis_horarios de ese día de la semana (sin fila, abierto).
-- Sólo staff (es_canchero(), que incluye a la gestora y a admin). Códigos: no_autorizado,
-- parametros.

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
                             and (b.fecha = d.fecha
                               or (b.dia_semana = extract(isodow from d.fecha)::int
                                   and (b.vigente_desde is null or d.fecha >= b.vigente_desde)
                                   and (b.vigente_hasta is null or d.fecha <= b.vigente_hasta)))),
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
