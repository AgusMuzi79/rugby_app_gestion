// Edge Function: tenis-invitados
//
// Reserva de canchas de tenis para NO socios, desde la página pública uncasapp.com/tenis (sin
// sesión). Feature reservas-tenis, migración 20261112000000_reservas_tenis.
//
// Actions (body.action), todas POST:
//   disponibilidad        — { fecha:'AAAA-MM-DD' } de hoy a hoy + dias_vista − 1, como el socio (fuera:
//                           fuera_de_vista). Devuelve canchas; `items`, la grilla pública: reservas como
//                           "Reservado" y bloques con su tipo y título, nunca nombres, DNI ni ids
//                           (itemsPublicos); `ocupados`, lo mismo sin tipo (para la web anterior);
//                           `reservable` (abierto, dentro de anticipacion_dias y con algún turno dentro de
//                           la ventana del invitado) y los turnos libres por modalidad, sólo si es
//                           reservable y sólo los que empiezan hasta ahora + anticipacion_invitado_horas
//                           (turnosLibresDia: solape, optimizador salvo hoy y plazo del invitado; los
//                           socios tienen prioridad, migración 20261211000000). Respeta el horario de ese día de semana
//                           (tenis_horarios; sin fila, el de tenis_config): `horario: {desde, hasta}`
//                           (null = cerrado). En `config`: la semana (`horarios`), la vista
//                           (`dias_vista`), la ventana del invitado (`anticipacion_invitado_horas`) y los
//                           tipos de bloque (`tipos_bloque`) para la leyenda.
//   semana                — { desde, dias? (1–31), modalidad } por día de la vista y por media hora,
//                           cuántas canchas se pueden reservar: [{fecha, reservable, horario:{desde,
//                           hasta, abierto}, slots:[{hora, libres, total, reservable}]}] (el formato de
//                           tenis_disponibilidad_semana del socio, con las reglas del invitado). Un slot
//                           después de la ventana del invitado muestra lo libre con reservable = false.
//                           Límite por IP (LIMITE_CONSULTA_IP).
//   reservar              — { cancha_id, inicio (ISO), modalidad, titular:{dni,nombre,apellido,email},
//                           jugadores:[{dni, nombre?, apellido?}], comentario? (hasta 280) } (singles 1,
//                           dobles 3, sin el titular). Fuera de la ventana del invitado:
//                           fuera_de_anticipacion_invitado (+ `horas`).
//                           Un jugador cuyo DNI es de un socio activo entra como socio (precio socio o
//                           carnet, lo resuelve la base); si no, como invitado y necesita nombre y
//                           apellido (si faltan: jugador_sin_nombre + dni). Guarda el turno 15 min
//                           (tenis_invitado_reservar) y manda el mail con el link de confirmación.
//                           => { reserva_id, hold_vence_at, total, jugadores:[{nombre,cargo,motivo}],
//                           email_enviado }.
//   confirmar             — { token } confirma el turno (tenis_invitado_confirmar, idempotente) =>
//                           { ya_confirmada, reserva:{cancha, inicio, fin, modalidad, comprobante_*,
//                           jugadores}, total, alias, comprobante_vence_at, titular_nombre,
//                           whatsapp }. Sirve para recargar la página del link. `whatsapp` =
//                           tenis_config.whatsapp_comprobantes (null = sin botón): la web arma el
//                           link para mandar el comprobante por WhatsApp (migración 20261208000000).
//                           La primera vez que pasa a esperar el comprobante, push a la gestión
//                           ("Nueva reserva de invitado", data.type tenis_invitado_reserva).
//   subir-comprobante     — { token, tipo ('jpg'|'png'|'pdf' o MIME), tamano (bytes) } URL firmada para
//                           subir el archivo a tenis-comprobantes/<reserva_id>/<uuid>.<ext>.
//   registrar-comprobante — { token, path } verifica el archivo subido y lo asocia a la reserva
//                           (tenis_invitado_comprobante): queda pendiente de aprobación. Push a la
//                           gestión ("Comprobante para revisar", data.type tenis_comprobante_subido).
//
// Push a la gestión (perfiles de tenis_perfil_gestor: admin y subcomisión de tenis): sale de acá,
// después de responder (EdgeRuntime.waitUntil) y sin reintentos; si falla, sólo se loguea y el
// pedido del invitado no se entera. Se manda directo y no por la outbox tenis_avisos_gestores
// porque tenis-cron sólo sabe armar el aviso de cancelación tardía y estos tienen que llegar en el
// momento (el cron pasa cada 5 minutos).
//
// Seguridad:
// - El token del mail son 32 bytes al azar (base64url). La base guarda sólo su SHA-256 y el token
//   nunca se loguea ni vuelve en una respuesta: sólo viaja en el mail.
// - Límite por DNI, mail e IP (cf-connecting-ip) en `reservar`, con claves HMAC en
//   tenis_invitados_intentos (la tabla nunca guarda DNIs, mails ni IPs en claro).
// - CORS sólo para uncasapp.com y el dev local.
//
// Contrato de errores: validación/negocio => HTTP 200 { ok:false, codigo, motivo };
// errores reales => 500 { error }. Éxito => { ok:true, ... }.
//
// Deploy: supabase functions deploy tenis-invitados --no-verify-jwt
// Opcional: supabase secrets set TENIS_HMAC_KEY=<valor al azar> (si falta, RECUPERO_HMAC_KEY o la
// service role key).

import { supabaseAdmin } from '../_shared/supabase-admin.ts'
import { enviarEmail, emailTemplate } from '../_shared/email.ts'
import { ipCliente } from '../_shared/recupero-intentos.ts'
import {
  COMPROBANTE_BUCKET,
  COMPROBANTE_MAX_BYTES,
  CONTENT_TYPE_COMPROBANTE,
  UUID_RE,
  clavesLimiteConsulta,
  clavesLimiteInvitado,
  codigoDeError,
  describirTurno,
  dentroDeAnticipacion,
  dentroDeAnticipacionInvitado,
  dentroDeVista,
  diaReservableInvitado,
  diasVistaInvitado,
  configDelDia,
  escapeHtml,
  fechaLocal,
  horarioDelDia,
  normalizarComentario,
  extensionComprobante,
  fechaValida,
  finTurno,
  formatoPesos,
  generarToken,
  hashToken,
  horaInicioReal,
  horasInvitado,
  horaLocal,
  instanteLocal,
  conExcepciones,
  itemsPublicos,
  jugadoresRequeridos,
  limiteInvitado,
  linkConfirmacion,
  motivoTenis,
  normalizarDni,
  normalizarEmail,
  normalizarNombre,
  parsearPedidoSemana,
  pathComprobanteValido,
  sumarDias,
  textoPushComprobanteSubido,
  textoAnticipacionInvitado,
  textoPushInvitadoReserva,
  tiposBloquePublicos,
  tokenConForma,
  turnosLibresDia,
  validarTurnoInvitado,
  type ClaveLimite,
  type HorarioSemana,
  type ItemPublico,
  type Modalidad,
  type TenisConfig,
  type TipoBloquePublico,
} from '../_shared/tenisReglas.ts'
import {
  cargarConfig,
  cargarHorarios,
  cargarInvitados,
  cargarReservas,
  perfilesSubcomisionTenis,
  pushAPerfilesDetalle,
} from '../_shared/tenisNotificar.ts'

const ESTADOS_ACTIVOS = ['pendiente_confirmacion', 'pendiente_comprobante', 'confirmada', 'jugada']

// ─── CORS propio: la página pública vive en uncasapp.com ──────────────────────

const ORIGENES = new Set([
  'https://uncasapp.com',
  'https://www.uncasapp.com',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
])

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? ''
  return {
    'Access-Control-Allow-Origin': ORIGENES.has(origin) ? origin : 'https://uncasapp.com',
    'Access-Control-Allow-Headers': 'authorization, content-type, x-client-info, apikey',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
}

// Los headers CORS se agregan en Deno.serve, por pedido (según su Origin).
function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}

function rechazo(codigo: string, extra: Record<string, unknown> = {}): Response {
  return json({ ok: false, codigo, motivo: motivoTenis(codigo), ...extra })
}

function errorInterno(contexto: string, err: unknown): Response {
  const detalle = err && typeof err === 'object' && 'message' in err ? (err as { message: string }).message : String(err)
  console.error(`tenis-invitados: ${contexto}:`, detalle)
  return json({ error: 'Error interno' }, 500)
}

/** Los socios tienen prioridad: el texto lleva las horas configuradas y `horas` va aparte. */
function rechazoAnticipacionInvitado(horas: number): Response {
  const n = horasInvitado(horas)
  return rechazo('fuera_de_anticipacion_invitado', { motivo: textoAnticipacionInvitado(n), horas: n })
}

/** Error de una RPC: código de negocio => rechazo; cualquier otro => 500. */
function errorRpc(contexto: string, err: { code?: string; message?: string; details?: string }): Response {
  const codigo = codigoDeError(err)
  if (codigo === 'fuera_de_anticipacion_invitado') return rechazoAnticipacionInvitado(Number(err.details))
  return codigo ? rechazo(codigo) : errorInterno(contexto, err)
}

// ─── Entrada ──────────────────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  const headers = cors(req)
  if (req.method === 'OPTIONS') return new Response('ok', { headers })
  const res = await atender(req)
  for (const [k, v] of Object.entries(headers)) res.headers.set(k, v)
  return res
})

async function atender(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405)

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Body inválido' }, 400)
  }

  try {
    switch (body.action) {
      case 'disponibilidad':        return await handleDisponibilidad(body)
      case 'semana':                return await handleSemana(body, ipCliente((n) => req.headers.get(n)))
      case 'reservar':              return await handleReservar(body, ipCliente((n) => req.headers.get(n)))
      case 'confirmar':             return await handleConfirmar(body)
      case 'subir-comprobante':     return await handleSubirComprobante(body)
      case 'registrar-comprobante': return await handleRegistrarComprobante(body)
      default:                      return json({ error: 'Acción desconocida' }, 400)
    }
  } catch (e) {
    return errorInterno(String(body.action), e)
  }
}

// ─── disponibilidad y semana ──────────────────────────────────────────────────

interface Ocupacion {
  canchaIds: string[]
  canchas: { id: string; nombre: string }[]
  reservas: unknown[]
  bloques: unknown[]
}

/**
 * Canchas activas, reservas vivas y bloques activos de [desde, hasta] (fechas locales), con las
 * excepciones de los fijos en ese rango (tenis_bloques_excepciones: días que la gestora liberó).
 * De las reservas sólo se lee cancha, inicio y fin: nada de personas sale de la base.
 */
async function cargarOcupacion(desde: string, hasta: string): Promise<Ocupacion | Response> {
  const desdeTs = instanteLocal(desde, '00:00').toISOString()
  const hastaTs = instanteLocal(sumarDias(hasta, 1), '00:00').toISOString()
  const [canchasRes, reservasRes, bloquesRes, excepcionesRes] = await Promise.all([
    supabaseAdmin.from('tenis_canchas').select('id, nombre, orden').eq('activa', true).order('orden'),
    supabaseAdmin
      .from('tenis_reservas')
      .select('cancha_id, inicio, fin')
      .in('estado', ESTADOS_ACTIVOS)
      .lt('inicio', hastaTs)
      .gt('fin', desdeTs),
    supabaseAdmin
      .from('tenis_bloques')
      .select('id, cancha_id, tipo, titulo, fecha, dia_semana, hora_desde, hora_hasta, vigente_desde, vigente_hasta')
      .eq('activo', true)
      .or(`and(fecha.gte.${desde},fecha.lte.${hasta}),dia_semana.not.is.null`),
    supabaseAdmin.from('tenis_bloques_excepciones').select('bloque_id, fecha').gte('fecha', desde).lte('fecha', hasta),
  ])
  if (canchasRes.error) return errorInterno('tenis_canchas', canchasRes.error)
  if (reservasRes.error) return errorInterno('tenis_reservas', reservasRes.error)
  if (bloquesRes.error) return errorInterno('tenis_bloques', bloquesRes.error)
  // Sin las excepciones, un día liberado se ve ocupado (del lado seguro: la reserva la valida
  // la base igual). No frena la página.
  if (excepcionesRes.error) {
    console.error('tenis-invitados: no se pudo leer tenis_bloques_excepciones:', excepcionesRes.error.message)
  }
  const canchas = (canchasRes.data ?? []).map((c) => ({ id: c.id as string, nombre: c.nombre as string }))
  const bloques = conExcepciones(bloquesRes.data ?? [], excepcionesRes.error ? [] : excepcionesRes.data ?? [])
  return { canchas, canchaIds: canchas.map((c) => c.id), reservas: reservasRes.data ?? [], bloques }
}

/** Tipos de bloque para la leyenda. Si no se pueden leer, la web usa los de sistema. */
async function cargarTiposBloque(): Promise<TipoBloquePublico[] | null> {
  const { data, error } = await supabaseAdmin.from('tenis_tipos_bloque').select('clave, nombre, color, activo, orden')
  if (error) {
    console.error('tenis-invitados: no se pudo leer tenis_tipos_bloque:', error.message)
    return null
  }
  return tiposBloquePublicos(data)
}

async function handleDisponibilidad(body: Record<string, unknown>): Promise<Response> {
  const fecha = body.fecha
  if (!fechaValida(fecha)) return rechazo('parametros')
  const [cfg, horarios, tipos] = await Promise.all([cargarConfig(), cargarHorarios(), cargarTiposBloque()])
  const ahora = new Date()
  // Se mira como el socio (dias_vista); se reserva sólo dentro de anticipacion_dias.
  if (!dentroDeVista(fecha, ahora, cfg)) return rechazo('fuera_de_vista')
  // Apertura y cierre de ese día: los turnos libres y el optimizador se miden contra ellos.
  const horario = horarioDelDia(fecha, horarios, cfg)
  const reservable = diaReservableInvitado(fecha, horario, ahora, cfg)

  const o = await cargarOcupacion(fecha, fecha)
  if (o instanceof Response) return o
  const items = itemsPublicos(fecha, o.reservas, o.bloques, o.canchaIds)

  return json({
    ok: true,
    fecha,
    config: configPublica(cfg, horarios, tipos),
    horario,
    reservable,
    canchas: o.canchas,
    items,
    // Web anterior (sin `items`): lo ocupado sin tipo.
    ocupados: items.map((i) => ({ cancha_id: i.cancha_id, inicio: i.inicio, fin: i.fin })),
    libres: {
      singles: reservable ? turnosLibres(fecha, 'singles', o.canchaIds, items, ahora, configDelDia(cfg, horario)) : [],
      dobles: reservable ? turnosLibres(fecha, 'dobles', o.canchaIds, items, ahora, configDelDia(cfg, horario)) : [],
    },
  })
}

function configPublica(cfg: TenisConfig, horarios: HorarioSemana[], tipos: TipoBloquePublico[] | null) {
  return {
    hora_desde: cfg.hora_desde,
    hora_hasta: cfg.hora_hasta,
    horarios,
    modulo_min: cfg.modulo_min,
    margen_inicio_min: cfg.margen_inicio_min,
    singles_min: cfg.singles_min,
    dobles_min: cfg.dobles_min,
    anticipacion_dias: cfg.anticipacion_dias,
    // Los no socios sólo reservan turnos que empiezan dentro de estas horas.
    anticipacion_invitado_horas: cfg.anticipacion_invitado_horas,
    // Until this date a no-show only gets a notice (shown in the pre-booking warning).
    sanciones_desde: cfg.sanciones_desde,
    dias_vista: diasVistaInvitado(cfg),
    hold_min: cfg.hold_min,
    comprobante_horas_antes: cfg.comprobante_horas_antes,
    alias_pago: cfg.alias_pago,
    precio_socio_single: cfg.precio_socio_single,
    precio_socio_dobles: cfg.precio_socio_dobles,
    precio_nosocio_single: cfg.precio_nosocio_single,
    precio_nosocio_dobles: cfg.precio_nosocio_dobles,
    // Número del club para mandar el comprobante por WhatsApp (null = sin botón).
    whatsapp_comprobantes: cfg.whatsapp_comprobantes,
    // Sin la tabla, no se manda: la web usa los tipos de sistema.
    ...(tipos ? { tipos_bloque: tipos } : {}),
  }
}

/**
 * Turnos libres de una modalidad, uno por cancha y hora (formato `libres` de siempre). Sólo los
 * que empiezan dentro de la ventana del invitado: los de más adelante se ven pero no se ofrecen.
 */
function turnosLibres(
  fecha: string,
  modalidad: Modalidad,
  canchaIds: string[],
  ocupados: ItemPublico[],
  ahora: Date,
  cfg: TenisConfig,
) {
  const libres: { cancha_id: string; inicio: string; hora: string; hora_real: string }[] = []
  for (const t of turnosLibresDia({ fecha, modalidad, canchaIds, ocupados, ahora, cfg })) {
    if (!dentroDeAnticipacionInvitado(t.inicio, ahora, cfg)) continue
    for (const cancha_id of t.canchas) {
      libres.push({ cancha_id, inicio: t.inicio.toISOString(), hora: horaLocal(t.inicio), hora_real: horaInicioReal(t.inicio, cfg) })
    }
  }
  return libres
}

async function handleSemana(body: Record<string, unknown>, ip: string | null): Promise<Response> {
  const [cfg, horarios] = await Promise.all([cargarConfig(), cargarHorarios()])
  const ahora = new Date()
  const pedido = parsearPedidoSemana(body, ahora, cfg)
  if (!pedido.ok) return rechazo(pedido.codigo)

  // Es la consulta más pesada: límite por IP antes de tocar reservas y bloques.
  const claveHmac = claveLimite()
  if (!claveHmac) return errorInterno('limite', 'sin clave HMAC')
  const limite = await limitarClaves(await clavesLimiteConsulta(ip, claveHmac))
  if (limite === 'error') return errorInterno('limite', 'tenis_invitados_intentos no respondió')
  if (limite === 'limitado') return rechazo('limitado')

  const { fechas, modalidad } = pedido
  const hastaInvitado = limiteInvitado(ahora, cfg)
  const o = await cargarOcupacion(fechas[0], fechas[fechas.length - 1])
  if (o instanceof Response) return o

  const dias = fechas.map((fecha) => {
    const horario = horarioDelDia(fecha, horarios, cfg)
    const items = itemsPublicos(fecha, o.reservas, o.bloques, o.canchaIds)
    const turnos = horario
      ? turnosLibresDia({ fecha, modalidad, canchaIds: o.canchaIds, ocupados: items, ahora, cfg: configDelDia(cfg, horario) })
      : []
    const enAnticipacion = dentroDeAnticipacion(fecha, ahora, cfg)
    return {
      fecha,
      reservable: diaReservableInvitado(fecha, horario, ahora, cfg),
      horario: horario
        ? { desde: horario.desde, hasta: horario.hasta, abierto: true }
        : { desde: cfg.hora_desde.slice(0, 5), hasta: cfg.hora_hasta.slice(0, 5), abierto: false },
      slots: turnos.map((t) => ({
        hora: horaLocal(t.inicio),
        libres: t.canchas.length,
        total: o.canchaIds.length,
        reservable: enAnticipacion && t.inicio.getTime() <= hastaInvitado.getTime(),
      })),
    }
  })
  return json({ ok: true, modalidad, dias })
}

// ─── reservar ─────────────────────────────────────────────────────────────────

type JugadorRpc = { dni: string } | { invitado: { dni: string; nombre: string; apellido: string } }

async function handleReservar(body: Record<string, unknown>, ip: string | null): Promise<Response> {
  const t = (body.titular ?? {}) as Record<string, unknown>
  const titular = {
    dni: normalizarDni(t.dni),
    nombre: normalizarNombre(t.nombre),
    apellido: normalizarNombre(t.apellido),
    email: normalizarEmail(t.email),
  }
  if (!titular.dni || !titular.nombre || !titular.apellido || !titular.email) return rechazo('parametros', { campo: 'titular' })

  const canchaId = body.cancha_id
  if (typeof canchaId !== 'string' || !UUID_RE.test(canchaId)) return rechazo('parametros', { campo: 'cancha_id' })
  const inicio = new Date(typeof body.inicio === 'string' ? body.inicio : '')
  const modalidad = body.modalidad
  const comentario = normalizarComentario(body.comentario)
  if (!comentario.ok) return rechazo('comentario_largo', { campo: 'comentario' })

  const [cfg, horarios] = await Promise.all([cargarConfig(), cargarHorarios()])
  // El turno se valida contra el horario de su día (la base lo vuelve a validar).
  const cfgDia = Number.isNaN(inicio.getTime())
    ? cfg
    : configDelDia(cfg, horarioDelDia(fechaLocal(inicio), horarios, cfg))
  const codigoTurno = validarTurnoInvitado(inicio, modalidad, new Date(), cfgDia)
  if (codigoTurno === 'fuera_de_anticipacion_invitado') return rechazoAnticipacionInvitado(cfg.anticipacion_invitado_horas)
  if (codigoTurno) return rechazo(codigoTurno)
  const mod = modalidad as Modalidad

  const crudos = Array.isArray(body.jugadores) ? body.jugadores : []
  if (crudos.length !== jugadoresRequeridos(mod)) return rechazo('cantidad_jugadores')
  const jugadores = crudos.map((j) => {
    const o = (j ?? {}) as Record<string, unknown>
    return { dni: normalizarDni(o.dni), nombre: normalizarNombre(o.nombre), apellido: normalizarNombre(o.apellido) }
  })
  if (jugadores.some((j) => !j.dni)) return rechazo('dni_invalido', { campo: 'jugadores' })
  const dnis = [titular.dni, ...jugadores.map((j) => j.dni as string)]
  if (new Set(dnis).size !== dnis.length) return rechazo('jugadores_duplicados')

  // El límite va antes de tocar el padrón: nada de lo que sigue se puede recorrer en loop.
  const limite = await limitar(titular.dni, titular.email, ip)
  if (limite === 'error') return errorInterno('limite', 'tenis_invitados_intentos no respondió')
  if (limite === 'limitado') return rechazo('limitado')

  // La base resuelve cada DNI (tenis_resolver_persona): {dni} = socio activo o invitado ya cargado;
  // {invitado:{...}} = socio activo si el DNI es de uno, si no alta del invitado. Un titular socio
  // da titular_es_socio. La web nunca manda socio_id (la base lo rechaza).
  const pJugadores: JugadorRpc[] = jugadores.map((j) =>
    j.nombre && j.apellido
      ? { invitado: { dni: j.dni as string, nombre: j.nombre, apellido: j.apellido } }
      : { dni: j.dni as string }
  )

  const token = generarToken()
  const { data, error } = await supabaseAdmin.rpc('tenis_invitado_reservar', {
    p_cancha_id: canchaId,
    p_inicio: inicio.toISOString(),
    p_modalidad: mod,
    p_titular: titular,
    p_jugadores: pJugadores,
    p_token_hash: await hashToken(token),
    // Sólo si hay comentario: sin él, la llamada es la misma que antes de 20261128000000.
    ...(comentario.comentario ? { p_comentario: comentario.comentario } : {}),
  })
  if (error) {
    // {dni} que no es de un socio ni de un invitado conocido: falta nombre y apellido. La base
    // manda el DNI normalizado en DETAIL (PostgREST: `details`); si no llegara, es el primer
    // jugador que se mandó sin nombre (los demás se resolvieron antes o tienen nombre).
    if (codigoDeError(error) === 'socio_no_encontrado') {
      const dni = normalizarDni((error as { details?: string }).details)
        ?? jugadores.find((j) => !(j.nombre && j.apellido))?.dni
        ?? null
      return rechazo('jugador_sin_nombre', { dni })
    }
    return errorRpc('tenis_invitado_reservar', error)
  }
  const r = (data ?? {}) as { reserva_id?: string; hold_vence_at?: string; total?: number; jugadores?: unknown }
  if (!r.reserva_id) return errorInterno('tenis_invitado_reservar', 'respuesta sin reserva_id')

  const total = Number(r.total ?? 0)
  const { data: cancha } = await supabaseAdmin.from('tenis_canchas').select('nombre').eq('id', canchaId).maybeSingle()
  const emailEnviado = await enviarEmail({
    to: titular.email,
    subject: 'Confirmá tu reserva de tenis — UNCAS',
    html: emailTemplate(`
      <p style="font-size:16px">Hola ${escapeHtml(titular.nombre)},</p>
      <p style="font-size:16px">Reservaste <strong>${escapeHtml(describirTurno(inicio, (cancha?.nombre as string) ?? null, cfg))}</strong>
        (${mod === 'singles' ? 'singles' : 'dobles'}). Total: <strong>${formatoPesos(total)}</strong>.</p>
      <p style="font-size:16px"><strong>Tenés ${cfg.hold_min} minutos para confirmarla.</strong> Si no, el turno se libera.</p>
      <p style="text-align:center;margin:28px 0">
        <a href="${linkConfirmacion(token)}" style="background:#F5B41C;color:#15110A;padding:14px 28px;text-decoration:none;font-weight:bold;border-radius:6px;display:inline-block">CONFIRMAR RESERVA</a>
      </p>
      <p style="font-size:14px;color:#555">Después de confirmar vas a tener que transferir a <strong>${escapeHtml(cfg.alias_pago)}</strong>
        y subir el comprobante hasta ${cfg.comprobante_horas_antes} horas antes del turno, o la reserva se cancela.</p>
      <p style="font-size:14px;color:#555">Si no la pediste vos, ignorá este mail.</p>
    `),
  })

  return json({
    ok: true,
    reserva_id: r.reserva_id,
    hold_vence_at: r.hold_vence_at ?? null,
    total,
    jugadores: jugadoresPublicos(r.jugadores),
    email_enviado: emailEnviado,
  })
}

/** Jugadores del resumen de la base, sólo lo que ve el invitado: nombre, cargo y motivo. */
function jugadoresPublicos(lista: unknown): { nombre: string; cargo: number; motivo: string | null; es_titular: boolean }[] {
  if (!Array.isArray(lista)) return []
  return lista.flatMap((j) => {
    if (!j || typeof j !== 'object') return []
    const o = j as Record<string, unknown>
    return [{
      nombre: typeof o.nombre === 'string' ? o.nombre : '',
      cargo: Number(o.cargo ?? 0),
      motivo: typeof o.motivo === 'string' ? o.motivo : null,
      es_titular: o.es_titular === true,
    }]
  })
}

// Cuenta pedidos por clave en la ventana; si alguna llegó al máximo no registra nada y rechaza.
// No es atómico entre pedidos simultáneos: como mucho deja pasar uno o dos de más.
async function limitar(dni: string, email: string, ip: string | null): Promise<'ok' | 'limitado' | 'error'> {
  const claveHmac = claveLimite()
  if (!claveHmac) return 'error'
  return await limitarClaves(await clavesLimiteInvitado({ dni, email, ip }, claveHmac))
}

function claveLimite(): string | undefined {
  return Deno.env.get('TENIS_HMAC_KEY') || Deno.env.get('RECUPERO_HMAC_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
}

async function limitarClaves(claves: ClaveLimite[]): Promise<'ok' | 'limitado' | 'error'> {
  if (claves.length === 0) return 'ok'
  for (const c of claves) {
    const desde = new Date(Date.now() - c.ventanaSegundos * 1000).toISOString()
    const { count, error } = await supabaseAdmin
      .from('tenis_invitados_intentos')
      .select('clave', { count: 'exact', head: true })
      .eq('clave', c.clave)
      .gte('created_at', desde)
    if (error) {
      console.error('tenis-invitados: conteo de intentos', error.code, error.message)
      return 'error'
    }
    if ((count ?? 0) >= c.maximo) {
      console.info(`tenis-invitados: limitado (clave=${c.clave}, ventana=${c.ventanaSegundos}s)`)
      return 'limitado'
    }
  }
  const { error } = await supabaseAdmin.from('tenis_invitados_intentos').insert(claves.map((c) => ({ clave: c.clave })))
  if (error) {
    console.error('tenis-invitados: registro de intentos', error.code, error.message)
    return 'error'
  }
  return 'ok'
}

// ─── confirmar ────────────────────────────────────────────────────────────────

interface ReservaToken {
  id: string
  cancha_id: string
  inicio: string
  fin: string
  modalidad: string
  estado: string
  comprobante_path: string | null
  comprobante_estado: string | null
  comprobante_motivo: string | null
  comprobante_vence_at: string | null
}

async function reservaPorToken(token: string): Promise<ReservaToken | null> {
  const { data, error } = await supabaseAdmin
    .from('tenis_reservas')
    .select('id, cancha_id, inicio, fin, modalidad, estado, comprobante_path, comprobante_estado, comprobante_motivo, comprobante_vence_at')
    .eq('confirmacion_token_hash', await hashToken(token))
    .eq('origen', 'invitado')
    .maybeSingle()
  if (error) throw new Error(`tenis_reservas por token: ${error.message}`)
  return (data as ReservaToken | null) ?? null
}

async function handleConfirmar(body: Record<string, unknown>): Promise<Response> {
  const token = body.token
  if (!tokenConForma(token)) return rechazo('token_invalido')

  // tenis_invitado_confirmar es idempotente: una recarga del link de una reserva ya confirmada
  // devuelve el mismo resumen. Se mira el estado de antes sólo para avisar "ya estaba confirmada".
  const antes = await reservaPorToken(token)
  const { data, error } = await supabaseAdmin.rpc('tenis_invitado_confirmar', { p_token_hash: await hashToken(token) })
  if (error) return errorRpc('tenis_invitado_confirmar', error)

  const cfg = await cargarConfig()
  // Resumen de la base (tenis_reserva_resumen + alias, comprobante_motivo, titular_nombre).
  const r = (data ?? {}) as Record<string, unknown>
  const inicio = new Date(String(r.inicio ?? antes?.inicio ?? ''))
  const fin = new Date(String(r.fin ?? antes?.fin ?? ''))
  const cancha = typeof r.cancha_nombre === 'string' ? r.cancha_nombre : null
  const valido = !Number.isNaN(inicio.getTime())
  const titularNombre = typeof r.titular_nombre === 'string' ? r.titular_nombre : null
  const reservaId = (r.reserva_id as string | undefined) ?? antes?.id ?? null

  // Sólo la confirmación que cambió el estado (una recarga del link no vuelve a avisar).
  if (antes?.estado === 'pendiente_confirmacion' && reservaId && valido) {
    await enSegundoPlano(avisarGestion('tenis_invitado_reserva', reservaId, textoPushInvitadoReserva({
      titular_nombre: titularNombre,
      cancha,
      inicio,
      faltaComprobante: r.estado === 'pendiente_comprobante',
    })))
  }

  return json({
    ok: true,
    ya_confirmada: !!antes && antes.estado !== 'pendiente_confirmacion',
    reserva: {
      id: (r.reserva_id as string | undefined) ?? antes?.id ?? null,
      cancha,
      inicio: valido ? inicio.toISOString() : null,
      fin: Number.isNaN(fin.getTime()) ? null : fin.toISOString(),
      hora_real: valido ? horaInicioReal(inicio, cfg) : null,
      descripcion: valido ? describirTurno(inicio, cancha, cfg) : null,
      modalidad: r.modalidad ?? null,
      estado: r.estado ?? null,
      comprobante_estado: r.comprobante_estado ?? null,
      comprobante_motivo: r.comprobante_motivo ?? null,
      comprobante_vence_at: r.comprobante_vence_at ?? null,
      jugadores: jugadoresPublicos(r.jugadores),
    },
    total: Number(r.total ?? 0),
    alias: typeof r.alias === 'string' ? r.alias : cfg.alias_pago,
    comprobante_vence_at: r.comprobante_vence_at ?? null,
    // Para el mensaje de WhatsApp ("Hola, soy …"): sólo lo ve quien tiene el link del mail.
    titular_nombre: titularNombre,
    whatsapp: cfg.whatsapp_comprobantes,
  })
}

// ─── comprobante ──────────────────────────────────────────────────────────────

/** La reserva del token, si todavía acepta un comprobante; si no, el código del rechazo. */
async function reservaParaComprobante(token: unknown): Promise<ReservaToken | string> {
  if (!tokenConForma(token)) return 'token_invalido'
  const r = await reservaPorToken(token)
  if (!r) return 'token_invalido'
  if (r.estado !== 'pendiente_comprobante' || r.comprobante_estado === 'aprobado') return 'estado_invalido'
  if (r.comprobante_vence_at && new Date(r.comprobante_vence_at).getTime() <= Date.now()) return 'comprobante_vencido'
  return r
}

async function handleSubirComprobante(body: Record<string, unknown>): Promise<Response> {
  const ext = extensionComprobante(body.tipo)
  const tamano = Number(body.tamano)
  if (!ext || !Number.isFinite(tamano) || tamano <= 0 || tamano > COMPROBANTE_MAX_BYTES) return rechazo('comprobante_invalido')

  const r = await reservaParaComprobante(body.token)
  if (typeof r === 'string') return rechazo(r)

  const path = `${r.id}/${crypto.randomUUID()}.${ext}`
  const { data, error } = await supabaseAdmin.storage.from(COMPROBANTE_BUCKET).createSignedUploadUrl(path)
  if (error || !data) return errorInterno('createSignedUploadUrl', error)

  return json({
    ok: true,
    path,
    signed_url: data.signedUrl,
    upload_token: data.token,
    content_type: CONTENT_TYPE_COMPROBANTE[ext],
    max_bytes: COMPROBANTE_MAX_BYTES,
  })
}

async function handleRegistrarComprobante(body: Record<string, unknown>): Promise<Response> {
  const r = await reservaParaComprobante(body.token)
  if (typeof r === 'string') return rechazo(r)
  const path = body.path
  if (!pathComprobanteValido(path, r.id)) return rechazo('comprobante_invalido')

  // La URL firmada no limita el tamaño: se mira el archivo real antes de aceptarlo.
  const [carpeta, archivo] = path.split('/')
  const { data: objetos, error: errList } = await supabaseAdmin.storage.from(COMPROBANTE_BUCKET).list(carpeta, { search: archivo })
  if (errList) return errorInterno('storage.list', errList)
  const objeto = (objetos ?? []).find((o) => o.name === archivo)
  if (!objeto) return rechazo('comprobante_no_subido')
  const bytes = Number((objeto.metadata as Record<string, unknown> | null)?.size ?? 0)
  if (!bytes || bytes > COMPROBANTE_MAX_BYTES) {
    await supabaseAdmin.storage.from(COMPROBANTE_BUCKET).remove([path])
    return rechazo('comprobante_invalido')
  }

  const { error } = await supabaseAdmin.rpc('tenis_invitado_comprobante', {
    p_reserva_id: r.id,
    p_token_hash: await hashToken(body.token as string),
    p_path: path,
  })
  if (error) return errorRpc('tenis_invitado_comprobante', error)

  // Un comprobante anterior (rechazado o reemplazado) ya no sirve.
  if (r.comprobante_path && r.comprobante_path !== path) {
    const { error: errRm } = await supabaseAdmin.storage.from(COMPROBANTE_BUCKET).remove([r.comprobante_path])
    if (errRm) console.error('tenis-invitados: no se pudo borrar el comprobante anterior:', errRm.message)
  }

  await enSegundoPlano(avisarComprobanteSubido(r.id))
  return json({ ok: true, comprobante_estado: 'pendiente' })
}

// ─── Push a la gestión ────────────────────────────────────────────────────────

type TipoAvisoGestion = 'tenis_invitado_reserva' | 'tenis_comprobante_subido'

/** Push a la subcomisión de tenis (sin admin). Nunca tira: un error sólo se loguea. */
async function avisarGestion(tipo: TipoAvisoGestion, reservaId: string, texto: { title: string; body: string }): Promise<void> {
  try {
    const perfiles = await perfilesSubcomisionTenis()
    if (!perfiles.length) {
      // Sin subcomisión de tenis activa el aviso no le llega a nadie (admin ya no lo recibe).
      console.warn(`tenis-invitados: aviso ${tipo} sin destinatarios (no hay subcomisión de tenis activa)`)
      return
    }
    const estados = await pushAPerfilesDetalle(perfiles.map((profileId) => ({
      clave: `${reservaId}:${tipo}`,
      profileId,
      ...texto,
      data: { type: tipo, reserva_id: reservaId },
    })))
    const cuenta = { entregado: 0, sin_dispositivo: 0, error: 0 }
    for (const e of estados.values()) cuenta[e]++
    console.info(`tenis-invitados: aviso ${tipo} a la gestión: ${JSON.stringify(cuenta)}`)
  } catch (e) {
    console.error(`tenis-invitados: aviso ${tipo} a la gestión:`, e instanceof Error ? e.message : String(e))
  }
}

/** "Juan Pérez subió el comprobante · cancha 03 · sáb 5/12 10:00." con los datos de la base. */
async function avisarComprobanteSubido(reservaId: string): Promise<void> {
  try {
    const [reserva] = await cargarReservas([reservaId])
    if (!reserva) return
    const invitados = reserva.titular_invitado_id ? await cargarInvitados([reserva.titular_invitado_id]) : new Map()
    const inv = reserva.titular_invitado_id ? invitados.get(reserva.titular_invitado_id) : undefined
    const nombre = inv ? `${inv.nombre ?? ''} ${inv.apellido ?? ''}`.trim() : null
    await avisarGestion('tenis_comprobante_subido', reservaId, textoPushComprobanteSubido({
      titular_nombre: nombre || null,
      cancha: reserva.cancha,
      inicio: reserva.inicio,
    }))
  } catch (e) {
    console.error('tenis-invitados: aviso de comprobante a la gestión:', e instanceof Error ? e.message : String(e))
  }
}

/**
 * Corre la tarea después de responder (EdgeRuntime.waitUntil), así el invitado no espera el
 * push. Sin EdgeRuntime (fuera de Supabase) se espera. Nunca tira.
 */
function enSegundoPlano(tarea: Promise<unknown>): Promise<void> {
  const segura = tarea.then(
    () => undefined,
    (e) => console.error('tenis-invitados: segundo plano:', e instanceof Error ? e.message : String(e)),
  )
  const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime
  if (typeof rt?.waitUntil === 'function') {
    rt.waitUntil(segura)
    return Promise.resolve()
  }
  return segura
}
