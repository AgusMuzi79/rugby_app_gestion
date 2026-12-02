-- Migration: 20261208000000_tenis_comprobante_whatsapp
--
-- Comprobantes de invitados por WhatsApp (decisión de Agus, 2026-12-01). El invitado sigue
-- pudiendo subir el comprobante en la web; además puede mandarlo por WhatsApp al número del
-- club y la gestora lo da por recibido desde la app.
--
--   · tenis_config.whatsapp_comprobantes (text, null = sin botón): dígitos con código de país,
--     de 8 a 15. Lo edita la gestora en Reglas (tenis_config_guardar: acepta espacios, guiones,
--     paréntesis y un "+" adelante; vacío o null lo borra). Va en tenis_config_json() (sale
--     solo de la fila) y en la config pública de tenis-invitados.
--   · tenis_reservas.comprobante_via: 'whatsapp' cuando la gestora confirmó un comprobante que
--     le llegó por WhatsApp; null = el comprobante (si hay) se subió en la web. Queda también
--     en el historial (tenis_historial_snapshot).
--   · tenis_comprobante_whatsapp(p_reserva_id): sólo gestora (es_gestor_tenis(): admin o
--     subcomisión de tenis; el canchero no). Reserva de invitado esperando el comprobante
--     (pendiente_comprobante) sin uno subido para revisar (comprobante_estado null o
--     rechazado). Hace lo mismo que aprobar un comprobante subido (tenis_comprobante_resolver):
--     confirmada (o jugada si el turno ya terminó), comprobante aprobado, todos los cargos
--     cobrados; con eso tenis_procesar ya no la cancela por plazo vencido. Devuelve el mismo
--     aviso que tenis_comprobante_resolver, así tenis-gestion le manda el mismo mail.
--   · tenis_comprobantes_sin_subir(): sólo gestora. Las reservas de invitados esperando el
--     comprobante sin uno subido para revisar, con el formato de tenis_comprobantes_pendientes()
--     (más comprobante_motivo), para confirmarlas desde la pantalla de comprobantes.
--
-- Deploy: aplicar ANTES de tenis-gestion (action comprobante-whatsapp) y del OTA. Con la app
-- vieja no cambia nada: configGuardar manda la config sin whatsapp_comprobantes y se conserva.

-- ─── Columnas ─────────────────────────────────────────────────────────────────

alter table tenis_config add column whatsapp_comprobantes text
  check (whatsapp_comprobantes ~ '^[0-9]{8,15}$');

alter table tenis_reservas add column comprobante_via text
  check (comprobante_via = 'whatsapp');

-- ─── Historial: igual que en 20261128000000 más comprobante_via ──────────────

create or replace function tenis_historial_snapshot(p_reserva_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'fecha',              tenis_local(r.inicio)::date,
    'inicio',             r.inicio,
    'fin',                r.fin,
    'cancha',             c.nombre,
    'cancha_id',          r.cancha_id,
    'modalidad',          r.modalidad,
    'estado',             r.estado,
    'comentario',         r.comentario,
    'comprobante_estado', r.comprobante_estado,
    'comprobante_via',    r.comprobante_via,
    'jugadores', coalesce((
      select jsonb_agg(jsonb_build_object(
               'nombre',     tenis_nombre_persona(j.socio_id, j.invitado_id),
               'cobrado',    j.cobrado,
               'cargo',      j.cargo,
               'es_titular', j.es_titular,
               'a_designar', j.a_designar)
             order by j.es_titular desc, j.a_designar, tenis_nombre_persona(j.socio_id, j.invitado_id), j.id)
      from tenis_reserva_jugadores j where j.reserva_id = r.id), '[]'::jsonb))
  from tenis_reservas r
  join tenis_canchas c on c.id = r.cancha_id
  where r.id = p_reserva_id
$$;

-- ─── Gestora: confirmar un comprobante que llegó por WhatsApp ─────────────────

create or replace function tenis_comprobante_whatsapp(p_reserva_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r         tenis_reservas%rowtype;
  v_terminado boolean;
begin
  if not es_gestor_tenis() then
    perform tenis_error('no_autorizado');
  end if;
  select * into v_r from tenis_reservas where id = p_reserva_id for update;
  if not found then
    perform tenis_error('reserva_inexistente');
  end if;
  -- Uno subido y sin revisar se aprueba mirándolo (tenis_comprobante_resolver).
  if v_r.origen <> 'invitado'
     or v_r.estado <> 'pendiente_comprobante'
     or v_r.comprobante_estado is not distinct from 'pendiente'
     or v_r.comprobante_estado is not distinct from 'aprobado' then
    perform tenis_error('estado_invalido');
  end if;
  v_terminado := v_r.fin <= tenis_ahora();

  -- Mismo cambio que aprobar en tenis_comprobante_resolver.
  update tenis_reservas
     set estado = case when v_terminado then 'jugada' else 'confirmada' end,
         comprobante_estado = 'aprobado', comprobante_motivo = null, comprobante_via = 'whatsapp'
   where id = p_reserva_id;
  update tenis_reserva_jugadores
     set cobrado = true, cobrado_por = auth.uid(), cobrado_at = tenis_ahora()
   where reserva_id = p_reserva_id and not cobrado;

  return tenis_aviso(p_reserva_id) || jsonb_build_object(
    'aprobado',             true,
    'comprobante_estado',   'aprobado',
    'comprobante_motivo',   null,
    'comprobante_via',      'whatsapp',
    'comprobante_vence_at', v_r.comprobante_vence_at
  );
end;
$$;

-- Reservas de invitados esperando el comprobante sin uno subido para revisar (gestora).
create or replace function tenis_comprobantes_sin_subir()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not es_gestor_tenis() then
    perform tenis_error('no_autorizado');
  end if;

  return coalesce((
    select jsonb_agg(
      tenis_reserva_resumen(r.id, true) || jsonb_build_object(
        'comprobante_path',   r.comprobante_path,
        'comprobante_motivo', r.comprobante_motivo,
        'titular', jsonb_build_object(
          'invitado_id', i.id,
          'nombre',      btrim(coalesce(i.nombre, '') || ' ' || coalesce(i.apellido, '')),
          'dni',         i.dni,
          'email',       i.email
        )
      ) order by r.comprobante_vence_at nulls last, r.inicio)
    from tenis_reservas r
    left join tenis_invitados i on i.id = r.titular_invitado_id
    where r.origen = 'invitado'
      and r.estado = 'pendiente_comprobante'
      and (r.comprobante_estado is null or r.comprobante_estado = 'rechazado')
  ), '[]'::jsonb);
end;
$$;

-- ─── Guardar la config: igual que en 20261201000000 más whatsapp_comprobantes ─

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
      updated_by              = auth.uid()
    where c.id
    returning * into v_cfg;
  exception
    when check_violation or invalid_text_representation or invalid_datetime_format
         or datetime_field_overflow or numeric_value_out_of_range then
      perform tenis_error('config_invalida');
  end;

  return (to_jsonb(v_cfg) - 'id') || jsonb_build_object('horarios', tenis_horarios_json());
end;
$$;

-- ─── Permisos ─────────────────────────────────────────────────────────────────

revoke execute on function tenis_comprobante_whatsapp(uuid)  from public, anon;
revoke execute on function tenis_comprobantes_sin_subir()    from public, anon;
grant  execute on function tenis_comprobante_whatsapp(uuid)  to authenticated, service_role;
grant  execute on function tenis_comprobantes_sin_subir()    to authenticated, service_role;
-- tenis_config_guardar y tenis_historial_snapshot conservan sus permisos (create or replace).
