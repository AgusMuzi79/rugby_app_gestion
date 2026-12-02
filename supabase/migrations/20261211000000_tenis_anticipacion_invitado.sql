-- Migration: 20261211000000_tenis_anticipacion_invitado
--
-- Los socios tienen prioridad (decisión de Agus, 2026-12-02): los no socios que reservan desde la
-- web pública sólo pueden tomar turnos que EMPIEZAN dentro de las próximas N horas. Los socios
-- siguen reservando hasta anticipacion_dias y la gestión (telefónicas, bloques) no tiene límite
-- nuevo.
--
--   · tenis_config.anticipacion_invitado_horas (int, 24 por defecto, de 1 a 168). La edita la
--     gestora en Reglas (tenis_config_guardar, sin la clave se conserva: app anterior). Va en
--     tenis_config_json() (sale sola de la fila) y en la config pública de tenis-invitados.
--   · tenis_invitado_reservar: un turno que empieza después de ahora + N horas corta con el código
--     nuevo `fuera_de_anticipacion_invitado` (detail = N, para el texto). El plazo del comprobante
--     (plazo_invitado) sigue igual, así que la ventana del invitado es
--     (inicio − comprobante_horas_antes > ahora + hold_min) y (inicio ≤ ahora + N horas).
--     Es el único camino de un invitado a una reserva (el hold): no hay cotización aparte.
--
-- Códigos de error nuevos: fuera_de_anticipacion_invitado.
--
-- Deploy: aplicar ANTES de tenis-invitados (que ya ofrece sólo la ventana y lee la config con
-- default 24 si la columna falta) y del OTA (la app manda la clave; la base anterior la ignora).

-- ─── Columna ──────────────────────────────────────────────────────────────────

alter table tenis_config add column anticipacion_invitado_horas int not null default 24
  check (anticipacion_invitado_horas between 1 and 168);

-- ─── Invitado: igual que en 20261128000000 más la ventana de N horas ─────────

create or replace function tenis_invitado_reservar(
  p_cancha_id  uuid,
  p_inicio     timestamptz,
  p_modalidad  text,
  p_titular    jsonb,
  p_jugadores  jsonb,
  p_token_hash text,
  p_comentario text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg   tenis_config%rowtype;
  v_ahora timestamptz := tenis_ahora();
  v_dni   text;
  v_mail  text;
  v_t     record;
  v_hold  timestamptz;
  v_res   jsonb;
begin
  select * into v_cfg from tenis_config where id;
  if p_titular is null or jsonb_typeof(p_titular) <> 'object'
     or p_token_hash is null or length(p_token_hash) < 32 or p_inicio is null then
    perform tenis_error('parametros');
  end if;

  v_dni  := tenis_norm_dni(p_titular->>'dni');
  v_mail := nullif(lower(btrim(p_titular->>'email')), '');
  if v_dni is null or v_dni !~ '^[0-9A-Z]{5,12}$' then
    perform tenis_error('dni_invalido');
  end if;
  if nullif(btrim(p_titular->>'nombre'), '') is null or nullif(btrim(p_titular->>'apellido'), '') is null then
    perform tenis_error('invitado_incompleto');
  end if;
  if v_mail is null or v_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    perform tenis_error('email_invalido');
  end if;
  if tenis_socio_activo_por_dni(v_dni) is not null then
    perform tenis_error('titular_es_socio');
  end if;
  if p_jugadores is not null and jsonb_typeof(p_jugadores) = 'array' and exists (
    select 1 from jsonb_array_elements(p_jugadores) e
    where jsonb_typeof(e) = 'object' and (e ? 'socio_id' or e ? 'a_designar' or e ? 'invitado_id')
  ) then
    perform tenis_error('parametros');
  end if;
  if p_inicio - make_interval(hours => v_cfg.comprobante_horas_antes)
     <= v_ahora + make_interval(mins => v_cfg.hold_min) then
    perform tenis_error('plazo_invitado');
  end if;
  -- Los socios primero: un no socio sólo toma turnos de las próximas N horas.
  if p_inicio > v_ahora + make_interval(hours => v_cfg.anticipacion_invitado_horas) then
    perform tenis_error('fuera_de_anticipacion_invitado', v_cfg.anticipacion_invitado_horas::text);
  end if;

  select * into v_t from tenis_resolver_persona(jsonb_build_object('invitado', p_titular), true);
  v_hold := v_ahora + make_interval(mins => v_cfg.hold_min);

  v_res := tenis_crear_reserva(p_cancha_id, p_inicio, p_modalidad, null, v_t.invitado_id, p_jugadores,
                               'invitado', 'pendiente_confirmacion', true, null, v_hold, p_token_hash,
                               p_comentario, false);

  return v_res || jsonb_build_object('hold_vence_at', v_hold);
end;
$$;

-- ─── Guardar la config: igual que en 20261208000000 más anticipacion_invitado_horas ─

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

-- ─── Permisos (los mismos de antes; create or replace ya los conserva) ────────

revoke execute on function tenis_invitado_reservar(uuid, timestamptz, text, jsonb, jsonb, text, text) from public, anon, authenticated;
grant  execute on function tenis_invitado_reservar(uuid, timestamptz, text, jsonb, jsonb, text, text) to service_role;
revoke execute on function tenis_config_guardar(jsonb) from public, anon;
grant  execute on function tenis_config_guardar(jsonb) to authenticated, service_role;
