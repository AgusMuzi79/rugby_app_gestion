-- Migration: 20261213000000_tenis_sanciones_desde
--
-- Las reservas de tenis se empiezan a usar en enero de 2027 (decisión de Agus, 2026-12-10).
-- En enero y febrero un no-show (el turno terminó sin que el canchero registre el ingreso) NO
-- cobra ni suma infracción: la reserva igual queda 'no_show' (estado, historial y reportes
-- siguen igual) y al titular sólo le llega un aviso para que se acuerde de escanear el QR.
-- Desde tenis_config.sanciones_desde vuelven las reglas de siempre: el titular paga por todos
-- y suma una infracción (la primera queda como advertencia).
--
--   · tenis_config.sanciones_desde (date, 2027-03-01 por defecto). La edita la gestora en
--     Reglas (tenis_config_guardar, sin la clave se conserva: app anterior; vacía o inválida →
--     config_invalida). Sale sola en tenis_config_json() (to_jsonb de la fila).
--   · tenis_procesar: el corte es la fecha LOCAL del turno (inicio en hora argentina). Antes
--     de la fecha, un no-show pone en 0 el cargo de los jugadores que no pagaron (lo ya
--     cobrado no se toca; motivo_cargo y cargo_no_show quedan como estaban), no registra
--     infracción y el aviso del cron sale con sancion = false. Cada aviso de no-show trae
--     además `sancion` y `sanciones_desde` (para el texto).
--
-- Deploy: aplicar ANTES de tenis-cron (que sin `sancion` en el aviso asume sanción, como hasta
-- ahora) y del OTA (la app manda la clave; la base anterior la ignora).

-- ─── Columna ──────────────────────────────────────────────────────────────────

alter table tenis_config add column if not exists sanciones_desde date not null default date '2027-03-01';

-- ─── Cron: igual que en 20261128000000 más el corte de sanciones ──────────────

create or replace function tenis_procesar()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ahora   timestamptz := tenis_ahora();
  v_desde   date := (select c.sanciones_desde from tenis_config c where c.id);
  v_holds   jsonb := '[]'::jsonb;
  v_comp    jsonb := '[]'::jsonb;
  v_jugadas jsonb := '[]'::jsonb;
  v_noshows jsonb := '[]'::jsonb;
  v_sinrev  jsonb := '[]'::jsonb;
  v_res     text;
  v_r       record;
  v_total   int;
  v_inf     jsonb;
  v_sancion boolean;
begin
  for v_r in
    select * from tenis_reservas
    where estado = 'pendiente_confirmacion' and hold_vence_at <= v_ahora
    for update skip locked
  loop
    update tenis_reservas set estado = 'vencida' where id = v_r.id;
    v_holds := v_holds || jsonb_build_array(tenis_aviso(v_r.id));
  end loop;

  for v_r in
    select * from tenis_reservas
    where estado = 'pendiente_comprobante'
      and comprobante_vence_at <= v_ahora
      and comprobante_estado is distinct from 'pendiente'
    for update skip locked
  loop
    update tenis_reservas
       set estado = 'cancelada', cancelada_at = v_ahora,
           cancelacion_motivo = 'No se recibió el comprobante a tiempo'
     where id = v_r.id;
    v_comp := v_comp || jsonb_build_array(tenis_aviso(v_r.id));
  end loop;

  for v_r in
    select * from tenis_reservas
    where estado = 'pendiente_comprobante'
      and comprobante_estado = 'pendiente'
      and fin <= v_ahora
    for update skip locked
  loop
    v_res := case when exists (select 1 from tenis_reserva_jugadores j
                                where j.reserva_id = v_r.id and j.check_in_at is not null)
                  then 'jugada' else 'no_show' end;
    update tenis_reservas set estado = v_res where id = v_r.id;
    v_sinrev := v_sinrev || jsonb_build_array(tenis_aviso(v_r.id) || jsonb_build_object('resultado', v_res));
  end loop;

  for v_r in
    select * from tenis_reservas
    where estado = 'confirmada' and fin <= v_ahora
    for update skip locked
  loop
    if exists (select 1 from tenis_reserva_jugadores j
                where j.reserva_id = v_r.id and j.check_in_at is not null) then
      update tenis_reservas set estado = 'jugada' where id = v_r.id;
      v_jugadas := v_jugadas || jsonb_build_array(v_r.id);
    else
      -- Sin fecha (no debería pasar: la columna es not null) se sanciona, como antes.
      v_sancion := v_desde is null or tenis_local(v_r.inicio)::date >= v_desde;

      if v_sancion then
        select coalesce(sum(tenis_precio(j.socio_id is not null or j.a_designar, v_r.modalidad)), 0)::int into v_total
        from tenis_reserva_jugadores j
        where j.reserva_id = v_r.id and not j.cobrado;

        update tenis_reserva_jugadores
           set cargo = 0, motivo_cargo = 'no_show'
         where reserva_id = v_r.id and not es_titular and not cobrado;

        update tenis_reserva_jugadores
           set cargo         = case when cobrado then cargo else v_total end,
               motivo_cargo  = case when cobrado then motivo_cargo else 'no_show' end,
               cargo_no_show = case when cobrado then v_total else 0 end,
               cargo_no_show_cobrado = false
         where reserva_id = v_r.id and es_titular;

        update tenis_reservas set estado = 'no_show' where id = v_r.id;

        v_inf := tenis_registrar_infraccion(v_r.titular_socio_id, v_r.titular_invitado_id, v_r.id,
                                            'no_show', 'Ausencia sin aviso (automática)', null);
      else
        -- Período de aviso: nadie paga el turno que no se registró; lo ya cobrado queda.
        v_total := 0;
        update tenis_reserva_jugadores
           set cargo = 0
         where reserva_id = v_r.id and not cobrado and cargo <> 0;

        update tenis_reservas set estado = 'no_show' where id = v_r.id;

        v_inf := jsonb_build_object('infraccion_id', null, 'advertencia', false);
      end if;

      v_noshows := v_noshows || jsonb_build_array(
        tenis_aviso(v_r.id) || jsonb_build_object(
          'cargo_titular',   v_total,
          'infraccion_id',   v_inf->'infraccion_id',
          'advertencia',     v_inf->'advertencia',
          'sancion',         v_sancion,
          'sanciones_desde', v_desde
        ));
    end if;
  end loop;

  delete from tenis_invitados_intentos where created_at < v_ahora - interval '24 hours';

  return jsonb_build_object(
    'ahora',                 v_ahora,
    'holds_vencidos',        v_holds,
    'comprobantes_vencidos', v_comp,
    'jugadas',               v_jugadas,
    'no_shows',              v_noshows,
    'comprobantes_sin_revisar', v_sinrev
  );
end;
$$;

-- ─── Guardar la config: igual que en 20261211000000 más sanciones_desde ──────

create or replace function tenis_config_guardar(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg tenis_config%rowtype;
begin
  if not es_gestor_tenis() then
    perform tenis_error('no_autorizado');
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    perform tenis_error('parametros');
  end if;

  begin
    update tenis_config c set
      hora_desde              = coalesce((p->>'hora_desde')::time, c.hora_desde),
      hora_hasta              = coalesce((p->>'hora_hasta')::time, c.hora_hasta),
      modulo_min              = coalesce((p->>'modulo_min')::int, c.modulo_min),
      margen_inicio_min       = coalesce((p->>'margen_inicio_min')::int, c.margen_inicio_min),
      singles_min             = coalesce((p->>'singles_min')::int, c.singles_min),
      dobles_min              = coalesce((p->>'dobles_min')::int, c.dobles_min),
      max_reservas_dia        = coalesce((p->>'max_reservas_dia')::int, c.max_reservas_dia),
      max_activas             = coalesce((p->>'max_activas')::int, c.max_activas),
      anticipacion_dias       = coalesce((p->>'anticipacion_dias')::int, c.anticipacion_dias),
      anticipacion_invitado_horas = coalesce((p->>'anticipacion_invitado_horas')::int, c.anticipacion_invitado_horas),
      dias_vista              = coalesce((p->>'dias_vista')::int, c.dias_vista),
      cancelacion_horas       = coalesce((p->>'cancelacion_horas')::int, c.cancelacion_horas),
      aviso_cancelacion_horas = coalesce((p->>'aviso_cancelacion_horas')::int, c.aviso_cancelacion_horas),
      comprobante_horas_antes = coalesce((p->>'comprobante_horas_antes')::int, c.comprobante_horas_antes),
      hold_min                = coalesce((p->>'hold_min')::int, c.hold_min),
      alias_pago              = coalesce(nullif(btrim(p->>'alias_pago'), ''), c.alias_pago),
      precio_socio_single     = coalesce((p->>'precio_socio_single')::int, c.precio_socio_single),
      precio_socio_dobles     = coalesce((p->>'precio_socio_dobles')::int, c.precio_socio_dobles),
      precio_nosocio_single   = coalesce((p->>'precio_nosocio_single')::int, c.precio_nosocio_single),
      precio_nosocio_dobles   = coalesce((p->>'precio_nosocio_dobles')::int, c.precio_nosocio_dobles),
      bloquear_morosos        = coalesce((p->>'bloquear_morosos')::boolean, c.bloquear_morosos),
      -- Sin la clave (app anterior) se conserva; vacío o null lo borra; algo que no son 8 a
      -- 15 dígitos rompe el check → config_invalida.
      whatsapp_comprobantes   = case when p ? 'whatsapp_comprobantes'
                                  then nullif(regexp_replace(regexp_replace(btrim(coalesce(p->>'whatsapp_comprobantes', '')),
                                                                            '^\+', ''), '[\s()-]', '', 'g'), '')
                                  else c.whatsapp_comprobantes end,
      -- Sin la clave (app anterior) se conserva; vacía o que no es una fecha → config_invalida.
      sanciones_desde         = case when p ? 'sanciones_desde'
                                  then (p->>'sanciones_desde')::date
                                  else c.sanciones_desde end,
      updated_by              = auth.uid()
    where c.id
    returning * into v_cfg;
  exception
    when check_violation or invalid_text_representation or invalid_datetime_format
         or datetime_field_overflow or numeric_value_out_of_range or not_null_violation then
      perform tenis_error('config_invalida');
  end;

  return (to_jsonb(v_cfg) - 'id') || jsonb_build_object('horarios', tenis_horarios_json());
end;
$$;

-- ─── Permisos (los mismos de antes; create or replace ya los conserva) ────────

revoke execute on function tenis_procesar() from public, anon, authenticated;
grant  execute on function tenis_procesar() to service_role;
revoke execute on function tenis_config_guardar(jsonb) from public, anon;
grant  execute on function tenis_config_guardar(jsonb) to authenticated, service_role;
