-- Migration: 20261206000000_tenis_staff_cambiar_horario
--
-- Tenis: la gestora cambia el horario o la cancha de cualquier reserva viva (pedido del
-- 2026-11-28). Reemplaza a las extensiones en la vista de la gestora: para alargar o acortar un
-- turno, cambia el fin. Va sobre 20261128000000 … 20261203000000 (no las toca: sólo se suma una
-- función y se vuelve a crear el trigger del aviso de cambio con el fin incluido).
--
--  · tenis_reserva_cambiar_horario(p_reserva_id, p_cancha_id, p_inicio, p_fin, p_motivo)
--    → el resumen de la reserva (tenis_reserva_resumen, el mismo de las demás RPC).
--  · Sólo gestor (es_gestor_tenis(): subcomisión de tenis o admin). El canchero no.
--  · Estados: pendiente_comprobante y confirmada, y el turno no terminó. Cualquier origen.
--  · Nuevo turno: fecha, cancha, inicio y fin libres, en pasos del módulo (30 min, mínimo uno),
--    dentro del horario de ese día (tenis_validar_turno: cancha activa, grilla, horario, bloques).
--    El inicio no puede quedar en el pasado salvo que no cambie (alargar un turno en juego);
--    el fin tiene que ser futuro.
--  · Sin los límites del socio: ni reservas por día, ni activas, ni anticipación, ni
--    optimizador de huecos, ni turnos seguidos. Sí se rechaza pisar otra reserva viva de la
--    cancha (turno_ocupado, por el exclude de tenis_reservas), un bloque (bloqueado) y un
--    jugador que ya juega a esa hora en otra cancha (jugador_ocupado, detail = nombre).
--  · Cobros: no cambian. El precio es por turno y por modalidad (tenis_cargo_jugador) y esta
--    RPC no cambia la modalidad ni los jugadores, así que cada cargo, lo cobrado
--    (cobrado / monto_cobrado) y los ajustes quedan como están. El beneficio del carnet
--    (primer turno del día gratis) no se vuelve a evaluar al mover de día: si hace falta, se
--    corrige desde "Corregir jugadores". El vencimiento del comprobante tampoco cambia.
--  · Check-in: se borra sólo si cambia el inicio (alargar o cambiar de cancha un turno en juego
--    no obliga a registrar de nuevo el ingreso).
--  · Historial: los triggers de tenis_reservas_historial guardan la versión ('editada'); el
--    motivo, si viene, queda en el snapshot de esa versión (snapshot.motivo).
--  · Aviso a los jugadores: el trigger tenis_avisos_jugadores_cambio ahora también reacciona
--    al fin (antes: inicio, cancha y modalidad), así que alargar o acortar también avisa a los
--    jugadores socio (no al titular, igual que en la edición del socio). En la edición del
--    socio el fin cambia siempre junto con el inicio o la modalidad: no cambia nada para ella.
--  · Locks: los de cancha (origen y destino, ordenados) y los de cada jugador, como
--    tenis_editar_reserva.
--
-- Códigos que puede devolver: no_autorizado, parametros, reserva_inexistente, reintentar,
-- reserva_no_editable, pasado, horario_invalido, fuera_de_horario, bloqueado, cancha_inexistente,
-- cancha_inactiva, turno_ocupado, jugador_ocupado. Ninguno es nuevo.
--
-- Deploy: aplicar antes de la app que muestra "CAMBIAR HORARIO O CANCHA". Sin la migración, el
-- botón devuelve el error genérico; nada se rompe.

create or replace function tenis_reserva_cambiar_horario(
  p_reserva_id uuid,
  p_cancha_id  uuid,
  p_inicio     timestamptz,
  p_fin        timestamptz,
  p_motivo     text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ahora   timestamptz := tenis_ahora();
  v_r       tenis_reservas%rowtype;
  v_cancha0 uuid;
  v_clave   text;
  v_j       record;
  v_motivo  text := left(nullif(btrim(coalesce(p_motivo, '')), ''), 280);
begin
  if not es_gestor_tenis() then
    perform tenis_error('no_autorizado');
  end if;
  if p_reserva_id is null or p_cancha_id is null or p_inicio is null or p_fin is null then
    perform tenis_error('parametros');
  end if;

  select r.cancha_id into v_cancha0 from tenis_reservas r where r.id = p_reserva_id;
  if not found then
    perform tenis_error('reserva_inexistente');
  end if;
  for v_clave in
    select distinct k from unnest(array['cancha:' || v_cancha0::text, 'cancha:' || p_cancha_id::text]) k
    order by k
  loop
    perform tenis_lock(v_clave);
  end loop;

  select * into v_r from tenis_reservas where id = p_reserva_id for update;
  if not found then
    perform tenis_error('reserva_inexistente');
  end if;
  if v_r.cancha_id not in (v_cancha0, p_cancha_id) then
    perform tenis_error('reintentar');
  end if;

  if v_r.estado not in ('pendiente_comprobante', 'confirmada') or v_r.fin <= v_ahora then
    perform tenis_error('reserva_no_editable');
  end if;

  if p_fin <= v_ahora or (p_inicio <> v_r.inicio and p_inicio < v_ahora) then
    perform tenis_error('pasado');
  end if;
  perform tenis_validar_turno(p_cancha_id, p_inicio, p_fin);

  if p_cancha_id = v_r.cancha_id and p_inicio = v_r.inicio and p_fin = v_r.fin then
    return tenis_reserva_resumen(p_reserva_id);
  end if;

  for v_clave in
    select distinct coalesce('s:' || j.socio_id::text, 'i:' || j.invitado_id::text) k
    from tenis_reserva_jugadores j
    where j.reserva_id = p_reserva_id and (j.socio_id is not null or j.invitado_id is not null)
    order by k
  loop
    perform tenis_lock(v_clave);
  end loop;

  for v_j in
    select j.socio_id, j.invitado_id
    from tenis_reserva_jugadores j
    where j.reserva_id = p_reserva_id and (j.socio_id is not null or j.invitado_id is not null)
    order by j.es_titular desc, j.id
  loop
    if exists (
      select 1
      from tenis_reserva_jugadores o
      join tenis_reservas r on r.id = o.reserva_id
      where r.id <> p_reserva_id
        and r.estado in ('pendiente_confirmacion', 'pendiente_comprobante', 'confirmada', 'jugada')
        and r.rango && tstzrange(p_inicio, p_fin, '[)')
        and ((v_j.socio_id is not null and o.socio_id = v_j.socio_id)
          or (v_j.invitado_id is not null and o.invitado_id = v_j.invitado_id))
    ) then
      perform tenis_error('jugador_ocupado', tenis_nombre_persona(v_j.socio_id, v_j.invitado_id));
    end if;
  end loop;

  begin
    update tenis_reservas
       set cancha_id = p_cancha_id, inicio = p_inicio, fin = p_fin
     where id = p_reserva_id;
  exception when exclusion_violation then
    perform tenis_error('turno_ocupado');
  end;

  if p_inicio <> v_r.inicio then
    update tenis_reserva_jugadores
       set check_in_at = null, check_in_por = null
     where reserva_id = p_reserva_id and check_in_at is not null;
  end if;

  -- El motivo va en la versión del historial que acaba de dejar esta sentencia.
  if v_motivo is not null then
    update tenis_reservas_historial h
       set snapshot = h.snapshot || jsonb_build_object('motivo', v_motivo)
     where h.reserva_id = p_reserva_id and h.tx_id = txid_current() and h.tx_stmt_at = statement_timestamp();
  end if;

  return tenis_reserva_resumen(p_reserva_id);
exception
  when deadlock_detected then
    perform tenis_error('reintentar');
end;
$$;

-- El aviso de "cambió tu turno" también cuando cambia el fin (alargar o acortar).
drop trigger if exists tenis_avisos_jugadores_cambio on tenis_reservas;
create trigger tenis_avisos_jugadores_cambio
  after update of inicio, fin, cancha_id, modalidad on tenis_reservas
  for each row
  when (old.inicio is distinct from new.inicio
        or old.fin is distinct from new.fin
        or old.cancha_id is distinct from new.cancha_id
        or old.modalidad is distinct from new.modalidad)
  execute function tenis_avisos_jugadores_tg_cambio();

-- ─── Permisos ─────────────────────────────────────────────────────────────────

revoke execute on function tenis_reserva_cambiar_horario(uuid, uuid, timestamptz, timestamptz, text) from public, anon;
grant  execute on function tenis_reserva_cambiar_horario(uuid, uuid, timestamptz, timestamptz, text) to authenticated, service_role;
