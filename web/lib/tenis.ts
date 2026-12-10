// Pure helpers for the public tennis booking pages (web/app/tenis/).
// No React, no fetch: checked with `npx --yes tsx web/lib/tenis.check.ts`.
// Argentina has no DST, so local time is always UTC-3 (same as tenis_ahora()).

import { interpretarRespuesta, type EdgeResponse } from './edgeFunctionRespuesta'

export type Modalidad = 'singles' | 'dobles'

export type TenisConfig = {
  hora_desde: string
  hora_hasta: string
  modulo_min: number
  margen_inicio_min: number
  singles_min: number
  dobles_min: number
  anticipacion_dias: number
  // Guests (non-members) only book turns starting within the next N hours;
  // members book earlier (migration 20261211000000).
  anticipacion_invitado_horas: number
  hold_min: number
  comprobante_horas_antes: number
  alias_pago: string
  precio_nosocio_single: number
  precio_nosocio_dobles: number
  // Days shown in the grid (today .. today + n − 1). 0 = the function did not
  // send it (older one): diasDeVista falls back to anticipacion_dias + 1.
  dias_vista: number
  // Club WhatsApp that receives transfer receipts (digits with country code).
  // null = no "send by WhatsApp" button.
  whatsapp_comprobantes: string | null
  // From this date (YYYY-MM-DD) a no-show charges the holder and adds an
  // infraction; before it, only a notice (migration 20261213000000).
  sanciones_desde: string
}

// Defaults of tenis_config (shared contract). The function's `config` wins.
export const CONFIG_DEFAULT: TenisConfig = {
  hora_desde: '08:00',
  hora_hasta: '22:00',
  modulo_min: 30,
  margen_inicio_min: 5,
  singles_min: 60,
  dobles_min: 90,
  anticipacion_dias: 2,
  anticipacion_invitado_horas: 24,
  hold_min: 15,
  comprobante_horas_antes: 3,
  alias_pago: 'uncas.tenis.macro',
  precio_nosocio_single: 16000,
  precio_nosocio_dobles: 18000,
  dias_vista: 0,
  whatsapp_comprobantes: null,
  sanciones_desde: '2027-03-01',
}

const MESES_AVISO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

// 'YYYY-MM-DD' that exists in the calendar.
function esFechaAviso(f: unknown): f is string {
  if (typeof f !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(f)) return false
  const d = new Date(`${f}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f
}

// Each server value replaces the default only when it has the right type
// (numbers may come as numeric strings); anything else keeps the default.
export function configDesde(parcial: Partial<TenisConfig> | null | undefined): TenisConfig {
  const c = { ...CONFIG_DEFAULT }
  if (!parcial) return c
  const destino = c as Record<string, unknown>
  for (const k of Object.keys(c) as (keyof TenisConfig)[]) {
    const v: unknown = parcial[k]
    if (v === undefined || v === null) continue
    if (typeof CONFIG_DEFAULT[k] === 'number') {
      const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
      if (typeof n === 'number' && Number.isFinite(n)) destino[k] = n
    } else if (typeof v === 'string') {
      destino[k] = v
    }
  }
  // Postgres `time` comes as "08:00:00".
  c.hora_desde = c.hora_desde.slice(0, 5)
  c.hora_hasta = c.hora_hasta.slice(0, 5)
  c.whatsapp_comprobantes = normalizarWhatsapp(c.whatsapp_comprobantes)
  if (!esFechaAviso(c.sanciones_desde)) c.sanciones_desde = CONFIG_DEFAULT.sanciones_desde
  return c
}

// ---------- validation ----------

// Same rule as tenis-invitados (normalizarDni in _shared/tenisReglas.ts): 7 or 8 digits.
export function normalizarDni(valor: string): string | null {
  const limpio = valor.replace(/[.\s-]/g, '')
  return /^\d{7,8}$/.test(limpio) ? limpio : null
}

export function validarEmail(valor: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor.trim())
}

export type Titular = { dni: string; nombre: string; apellido: string; email: string }
export type Errores<K extends string> = Partial<Record<K, string>>

function nombreValido(v: string) {
  const t = v.trim()
  return t.length >= 2 && t.length <= 60
}

export function validarTitular(t: Titular): Errores<keyof Titular> {
  const e: Errores<keyof Titular> = {}
  if (!normalizarDni(t.dni)) e.dni = 'El DNI tiene que tener 7 u 8 números.'
  if (!nombreValido(t.nombre)) e.nombre = 'Escribí tu nombre (al menos 2 letras).'
  if (!nombreValido(t.apellido)) e.apellido = 'Escribí tu apellido (al menos 2 letras).'
  if (!validarEmail(t.email)) e.email = 'Revisá el email: tiene que ser como nombre@mail.com.'
  return e
}

export type JugadorForm = { tipo: 'socio' | 'invitado'; dni: string; nombre: string; apellido: string }

export function jugadoresRequeridos(m: Modalidad): number {
  return m === 'singles' ? 1 : 3
}

export function jugadorVacio(): JugadorForm {
  return { tipo: 'invitado', dni: '', nombre: '', apellido: '' }
}

export function validarJugadores(jugadores: JugadorForm[], dniTitular: string): Errores<'dni' | 'nombre' | 'apellido'>[] {
  const vistos = new Set<string>()
  const titular = normalizarDni(dniTitular)
  if (titular) vistos.add(titular)
  return jugadores.map(j => {
    const e: Errores<'dni' | 'nombre' | 'apellido'> = {}
    const dni = normalizarDni(j.dni)
    if (!dni) e.dni = 'El DNI tiene que tener 7 u 8 números.'
    else if (vistos.has(dni)) e.dni = 'Este DNI ya está en la reserva: cada jugador lleva el suyo.'
    else vistos.add(dni)
    if (j.tipo === 'invitado') {
      if (!nombreValido(j.nombre)) e.nombre = 'Escribí el nombre (al menos 2 letras).'
      if (!nombreValido(j.apellido)) e.apellido = 'Escribí el apellido (al menos 2 letras).'
    }
    return e
  })
}

// Optional booking comment (tenis_reservas.comentario): trimmed, up to 280.
export const COMENTARIO_MAX = 280

export function validarComentario(valor: string): string | undefined {
  return valor.trim().length > COMENTARIO_MAX ? `El comentario puede tener hasta ${COMENTARIO_MAX} caracteres.` : undefined
}

export function sinErrores(e: object | object[]): boolean {
  return Array.isArray(e) ? e.every(x => Object.keys(x).length === 0) : Object.keys(e).length === 0
}

// Body of the `reservar` action's players: `{ dni, nombre?, apellido? }`. A DNI
// alone is a member (or a guest the club already has); with name and surname
// the DB still resolves it to a member when the DNI belongs to one.
export function jugadoresPayload(jugadores: JugadorForm[]): { dni: string; nombre?: string; apellido?: string }[] {
  return jugadores.map(j => j.tipo === 'socio'
    ? { dni: normalizarDni(j.dni) ?? j.dni }
    : { dni: normalizarDni(j.dni) ?? j.dni, nombre: j.nombre.trim(), apellido: j.apellido.trim() })
}

// ---------- prices ----------

export function formatearPrecio(n: number): string {
  return '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

export type LineaPrecio = { etiqueta: string; precio: number | null }

// The web titular is a non-member. Members' prices depend on their carnet, so
// they stay as "precio según socio" until the function answers.
export function resumenPrecios(m: Modalidad, jugadores: JugadorForm[], cfg: TenisConfig) {
  const precio = m === 'singles' ? cfg.precio_nosocio_single : cfg.precio_nosocio_dobles
  const lineas: LineaPrecio[] = [{ etiqueta: 'Vos (no socio)', precio }]
  jugadores.forEach((j, i) => {
    const nombre = j.tipo === 'invitado' && j.nombre.trim() ? `${j.nombre.trim()} ${j.apellido.trim()}`.trim() : `Jugador ${i + 2}`
    lineas.push(j.tipo === 'socio'
      ? { etiqueta: `${nombre} (socio)`, precio: null }
      : { etiqueta: `${nombre} (no socio)`, precio })
  })
  const total = lineas.reduce((s, l) => s + (l.precio ?? 0), 0)
  return { lineas, total, hayPendientes: lineas.some(l => l.precio === null) }
}

// ---------- dates and times (Argentina, UTC-3) ----------

const OFFSET_MS = 3 * 60 * 60 * 1000

function local(d: Date) {
  return new Date(d.getTime() - OFFSET_MS)
}

export function hoyArgentina(ahora: Date = new Date()): string {
  return local(ahora).toISOString().slice(0, 10)
}

// Today (Argentina) and the next `dias` days. `dias` is the server
// `anticipacion_dias`; a missing or invalid value uses the default.
export function fechasReservables(ahora: Date = new Date(), dias = CONFIG_DEFAULT.anticipacion_dias): string[] {
  const base = new Date(hoyArgentina(ahora) + 'T00:00:00Z')
  const n = Number.isFinite(dias) ? Math.max(0, Math.floor(dias)) : CONFIG_DEFAULT.anticipacion_dias
  return Array.from({ length: n + 1 }, (_, i) =>
    new Date(base.getTime() + i * 86_400_000).toISOString().slice(0, 10))
}

export function horaArgentina(iso: string): string {
  return local(new Date(iso)).toISOString().slice(11, 16)
}

export function inicioIso(fecha: string, hora: string): string {
  return `${fecha}T${hora}:00-03:00`
}

export type Cancha = { id: string; nombre: string }
// `hora` = booked module (sent as `inicio`); `empieza` = real start after court sweeping.
export type Turno = { hora: string; empieza: string; inicio: string }
// One entry of `disponibilidad.libres.singles|dobles` (computed by tenis-invitados).
export type Libre = { cancha_id: string; inicio: string; hora: string; hora_real: string }

// Groups the function's free starts per court, in the order of `canchas`.
export function turnosDesdeLibres(canchas: Cancha[], libres: unknown): { cancha: Cancha; turnos: Turno[] }[] {
  const lista = Array.isArray(libres) ? libres : []
  const porCancha = new Map<string, Turno[]>(canchas.map(c => [c.id, []]))
  for (const x of lista) {
    if (!x || typeof x !== 'object') continue
    const l = x as Partial<Libre>
    if (typeof l.cancha_id !== 'string' || typeof l.inicio !== 'string' || typeof l.hora !== 'string') continue
    porCancha.get(l.cancha_id)?.push({ hora: l.hora, empieza: typeof l.hora_real === 'string' ? l.hora_real : l.hora, inicio: l.inicio })
  }
  return canchas.map(cancha => ({
    cancha,
    turnos: (porCancha.get(cancha.id) ?? []).sort((a, b) => a.inicio.localeCompare(b.inicio)),
  }))
}

// ---------- opening hours of the day ----------

// Courts open and close per weekday (tenis_horarios, e.g. Sunday 10 to 17).
export type HorarioDia = { desde: string; hasta: string }

const HORA_RE = /^\d{2}:\d{2}(:\d{2})?$/

// `disponibilidad.horario`: the hours of the requested day, null when the
// courts are closed that day (also `{ abierto: false }`, the database shape),
// undefined when the function did not send it.
export function horarioDesde(x: unknown): HorarioDia | null | undefined {
  if (x === null) return null
  if (!x || typeof x !== 'object') return undefined
  const o = x as Record<string, unknown>
  if (o.abierto === false) return null
  if (typeof o.desde !== 'string' || typeof o.hasta !== 'string') return undefined
  if (!HORA_RE.test(o.desde) || !HORA_RE.test(o.hasta)) return undefined
  return { desde: o.desde.slice(0, 5), hasta: o.hasta.slice(0, 5) }
}

// "08:30" → "8:30", "17:00" → "17".
function horaCorta(hora: string): string {
  const [h, m] = hora.split(':')
  return m === '00' ? String(Number(h)) : `${Number(h)}:${m}`
}

// "de 10 a 17 h"
export function textoHorario(h: HorarioDia): string {
  return `de ${horaCorta(h.desde)} a ${horaCorta(h.hasta)} h`
}

// ---------- time-first picker ----------

export type Franja = 'manana' | 'tarde' | 'noche'
// One start time free in at least one court. `hora` = booked module (`inicio`
// is what the booking sends); `horaReal` = real start after court sweeping.
export type Horario = { hora: string; horaReal: string; inicio: string; franja: Franja; canchas: Cancha[] }

const FRANJAS: { franja: Franja; titulo: string }[] = [
  { franja: 'manana', titulo: 'Mañana' },
  { franja: 'tarde', titulo: 'Tarde' },
  { franja: 'noche', titulo: 'Noche' },
]

// Morning before 12, afternoon 12 to 18, night from 18 ("HH:MM", Argentina).
export function franjaDeHora(hora: string): Franja {
  const h = Number(hora.slice(0, 2))
  return h < 12 ? 'manana' : h < 18 ? 'tarde' : 'noche'
}

// The function's free starts (`disponibilidad.libres`) for one match type,
// deduplicated by start: each time lists the courts free then, in `canchas`
// order. The server already applied every rule (incl. the no-gap optimizer).
export function horariosDisponibles(canchas: Cancha[], libres: unknown, modalidad: Modalidad): Horario[] {
  const porModalidad = libres && typeof libres === 'object' ? (libres as Record<string, unknown>)[modalidad] : undefined
  const orden = new Map(canchas.map((c, i) => [c.id, i]))
  const porInicio = new Map<string, Horario>()
  for (const { cancha, turnos } of turnosDesdeLibres(canchas, porModalidad)) {
    for (const t of turnos) {
      let h = porInicio.get(t.inicio)
      if (!h) {
        h = { hora: t.hora, horaReal: t.empieza, inicio: t.inicio, franja: franjaDeHora(t.hora), canchas: [] }
        porInicio.set(t.inicio, h)
      }
      h.canchas.push(cancha)
    }
  }
  return [...porInicio.values()]
    .map(h => ({ ...h, canchas: h.canchas.sort((a, b) => (orden.get(a.id) ?? 0) - (orden.get(b.id) ?? 0)) }))
    .sort((a, b) => a.inicio.localeCompare(b.inicio))
}

// Times grouped by band, in day order; bands without times are left out.
export function horariosPorFranja(horarios: Horario[]): { franja: Franja; titulo: string; horarios: Horario[] }[] {
  return FRANJAS
    .map(f => ({ ...f, horarios: horarios.filter(h => h.franja === f.franja) }))
    .filter(f => f.horarios.length > 0)
}

const DIAS_CORTOS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']

// "mié 25"
export function diaCorto(fecha: string): string {
  return `${DIAS_CORTOS[new Date(fecha + 'T12:00:00Z').getUTCDay()]} ${fecha.slice(8, 10)}`
}

// Day chip: "Hoy · mié 25", "Mañana · jue 26", then "vie 27". `hoy` is the Argentina date.
export function etiquetaDia(fecha: string, hoy: string): string {
  const dias = Math.round((Date.parse(fecha + 'T12:00:00Z') - Date.parse(hoy + 'T12:00:00Z')) / 86_400_000)
  if (dias === 0) return `Hoy · ${diaCorto(fecha)}`
  if (dias === 1) return `Mañana · ${diaCorto(fecha)}`
  return diaCorto(fecha)
}

// 60 → "1 h", 90 → "1 h 30", 45 → "45 min".
export function duracionTexto(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m}`
}

export type PasoFaltante = 'horario' | 'cancha' | 'titular' | 'jugadores'

// First thing still missing before the booking can be sent, in page order
// (null when everything is ready). Shown in the sticky booking bar.
export function faltaParaReservar(p: {
  hayHorario: boolean
  hayCancha: boolean
  modalidad: Modalidad
  erroresTitular: object
  erroresJugadores: object[]
}): { paso: PasoFaltante; mensaje: string } | null {
  if (!p.hayHorario) return { paso: 'horario', mensaje: 'Elegí un horario' }
  if (!p.hayCancha) return { paso: 'cancha', mensaje: 'Elegí una cancha' }
  if (!sinErrores(p.erroresTitular)) return { paso: 'titular', mensaje: 'Completá tus datos' }
  if (!sinErrores(p.erroresJugadores)) {
    return {
      paso: 'jugadores',
      mensaje: p.modalidad === 'singles' ? 'Completá los datos de tu rival' : 'Completá los datos de los otros jugadores',
    }
  }
  return null
}

export function vencimientoComprobante(inicio: string, horasAntes = CONFIG_DEFAULT.comprobante_horas_antes): string {
  return new Date(new Date(inicio).getTime() - horasAntes * 3_600_000).toISOString()
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

export function formatearFecha(fecha: string): string {
  const d = new Date(fecha + 'T12:00:00Z')
  return `${DIAS[d.getUTCDay()]} ${fecha.slice(8, 10)}/${fecha.slice(5, 7)}`
}

export function formatearFechaHora(iso: string): string {
  const l = local(new Date(iso)).toISOString()
  return `${formatearFecha(l.slice(0, 10))} ${l.slice(11, 16)}`
}

// ---------- receipt ----------

export const COMPROBANTE_TIPOS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/pdf': 'pdf',
}
export const COMPROBANTE_MAX_BYTES = 5 * 1024 * 1024

export function validarComprobante(f: { type: string; size: number }): string | null {
  if (!COMPROBANTE_TIPOS[f.type]) return 'El comprobante tiene que ser una foto (JPG o PNG) o un PDF.'
  if (f.size > COMPROBANTE_MAX_BYTES) return 'El archivo pesa más de 5 MB.'
  return null
}

// ---------- receipt by WhatsApp ----------

// Same rule as normalizarWhatsapp in tenis-invitados (_shared/tenisReglas.ts):
// digits only with country code, 8 to 15; spaces, dashes, parentheses and a
// leading "+" are dropped. Anything else is null (no button).
export function normalizarWhatsapp(x: unknown): string | null {
  if (typeof x !== 'string') return null
  const digitos = x.trim().replace(/^\+/, '').replace(/[\s\-()]/g, '')
  return /^\d{8,15}$/.test(digitos) ? digitos : null
}

// Prefilled message so the club can match the receipt with the booking.
// Day and time are the booked grid slot (Argentina), as the manager sees it.
export function mensajeWhatsappComprobante(r: {
  nombre: string | null
  cancha: string | null
  inicio: string | null
  modalidad: Modalidad | null
  total: number | null
}): string {
  const nombre = r.nombre?.trim()
  const partes = [nombre ? `Hola, soy ${nombre}.` : 'Hola.']
  let reserva = r.cancha ? `Reservé la cancha ${r.cancha}` : 'Reservé una cancha de tenis'
  const inicio = r.inicio ? new Date(r.inicio) : null
  if (inicio && !Number.isNaN(inicio.getTime())) {
    const l = local(inicio).toISOString()
    const fecha = l.slice(0, 10)
    const dia = DIAS[new Date(fecha + 'T12:00:00Z').getUTCDay()]
    reserva += ` el ${dia} ${Number(fecha.slice(8, 10))}/${Number(fecha.slice(5, 7))} a las ${l.slice(11, 16)}`
  }
  if (r.modalidad) reserva += ` (${r.modalidad})`
  if (typeof r.total === 'number' && Number.isFinite(r.total)) reserva += `, total ${formatearPrecio(r.total)}`
  partes.push(`${reserva}.`, 'Te mando el comprobante de la transferencia.')
  return partes.join(' ')
}

// https://wa.me/<number>?text=<message>; null without a valid number.
export function linkWhatsapp(numero: string | null | undefined, mensaje: string): string | null {
  const n = normalizarWhatsapp(numero)
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(mensaje)}` : null
}

// ---------- error copy ----------

// Codes of tenis-invitados: the DB ones it passes through (migration
// 20261112000000 header) and its own (limitado, jugador_sin_nombre,
// comprobante_invalido, comprobante_no_subido).
const MENSAJES: Record<string, string> = {
  parametros: 'Faltan datos o hay datos inválidos. Revisá el formulario.',
  modalidad_invalida: 'Elegí singles o dobles.',
  cancha_inexistente: 'Esa cancha no existe. Elegí otra.',
  cancha_inactiva: 'Esa cancha no está disponible. Elegí otra.',
  horario_invalido: 'Los turnos arrancan en punto o y media.',
  fuera_de_horario: 'Ese turno está fuera del horario de reservas.',
  pasado: 'Ese horario ya pasó. Elegí otro.',
  anticipacion: 'Sólo se puede reservar hasta 2 días antes.',
  bloqueado: 'Ese horario no está disponible. Elegí otro.',
  turno_ocupado: 'Ese turno ya no está disponible. Elegí otro.',
  hueco_invalido: 'Ese horario dejaría media hora libre que nadie puede usar. Elegí uno pegado a otra reserva.',
  limite_dia: 'Ya tenés una reserva ese día.',
  limite_activas: 'Ya tenés 2 reservas activas.',
  cantidad_jugadores: 'Singles lleva 1 jugador además de vos y dobles 3.',
  jugadores_duplicados: 'Hay un DNI repetido en la reserva.',
  jugador_ocupado: 'Uno de los jugadores ya tiene otro turno a esa hora.',
  turno_seguido: textoTurnoSeguido(null),
  socio_no_encontrado: 'No encontramos un socio activo con ese DNI. Cargalo como no socio.',
  dni_invalido: 'Revisá los DNI: sólo números, 7 u 8 dígitos.',
  invitado_incompleto: 'Completá nombre y apellido de los no socios.',
  email_invalido: 'Revisá tu email.',
  titular_suspendido: 'Estás suspendido y no podés reservar por ahora.',
  jugador_no_habilitado: 'Uno de los jugadores no está habilitado para jugar. Consultá en el club.',
  titular_es_socio: 'Tu DNI es de un socio del club: reservá desde la app de UNCAS.',
  plazo_invitado: 'Ese turno está muy cerca: no da el tiempo para confirmar y pagar. Elegí uno más adelante.',
  estado_invalido: 'Esta reserva ya no admite cambios.',
  token_invalido: 'El enlace no es válido. Revisá que lo hayas abierto completo desde el mail.',
  hold_vencido: 'Pasaron los 15 minutos y la reserva se liberó. Podés volver a reservar.',
  reserva_cancelada: 'Esta reserva fue cancelada.',
  comprobante_vencido: 'Venció el plazo para subir el comprobante y la reserva se canceló.',
  path_invalido: 'No pudimos registrar el archivo. Subilo de nuevo.',
  limitado: 'Hiciste demasiados intentos. Esperá un rato y probá de nuevo.',
  jugador_sin_nombre: 'Uno de los DNI no es de un socio: marcalo como no socio y completá nombre y apellido.',
  comprobante_invalido: 'El comprobante tiene que ser una foto (JPG o PNG) o un PDF de hasta 5 MB.',
  comprobante_no_subido: 'No encontramos el archivo subido. Probá de nuevo.',
  comentario_largo: 'El comentario puede tener hasta 280 caracteres.',
  fuera_de_vista: 'Ese día todavía no se puede ver. Elegí otro.',
  fuera_de_anticipacion_invitado: textoAnticipacionInvitado(CONFIG_DEFAULT.anticipacion_invitado_horas),
}

export const CODIGOS_TENIS: readonly string[] = Object.keys(MENSAJES)

// turno_seguido (migration 20261130000000): the DB sends the person's name as DETAIL;
// tenis-invitados may forward it as `detalle`.
function textoTurnoSeguido(nombre: string | null): string {
  return `${nombre || 'Uno de los jugadores'} ya juega en un turno pegado a este. No se pueden jugar dos turnos seguidos.`
}

// Hours of the guest window; a broken value (not an integer in 1–168) uses the default.
function horasInvitado(horas: number): number {
  return Number.isInteger(horas) && horas >= 1 && horas <= 168 ? horas : CONFIG_DEFAULT.anticipacion_invitado_horas
}

function textoHoras(horas: number): string {
  const n = horasInvitado(horas)
  return `${n} ${n === 1 ? 'hora' : 'horas'}`
}

// fuera_de_anticipacion_invitado, with the configured hours (same copy as tenis-invitados).
export function textoAnticipacionInvitado(horas: number): string {
  return `Los no socios pueden reservar hasta ${textoHoras(horas)} antes del turno. Los socios tienen prioridad.`
}

// Note on a day (or the part of it) a guest can see but not book yet.
export function notaVentanaInvitado(horas: number): string {
  return `Como no socio podés reservar turnos de las próximas ${textoHoras(horas)}. Los socios reservan con más anticipación.`
}

// Where the guest window cuts a day: 'fuera' = it opens after the limit (only
// to look at), 'parcial' = it closes after the limit (later turns are not
// offered), null = no cut or no opening hours. Booking days (anticipacion_dias)
// are checked apart (esDiaReservable).
export function avisoDiaInvitado(
  fecha: string,
  horario: HorarioDia | null | undefined,
  ahoraMs: number,
  horas: number,
): 'fuera' | 'parcial' | null {
  if (!horario) return null
  const limite = ahoraMs + horasInvitado(horas) * 3_600_000
  if (Date.parse(inicioIso(fecha, horario.desde)) > limite) return 'fuera'
  return Date.parse(inicioIso(fecha, horario.hasta)) > limite ? 'parcial' : null
}

export function mensajeTenis(codigo: string | undefined | null): string {
  if (!codigo) return 'Algo salió mal. Probá de nuevo.'
  if (MENSAJES[codigo]) return MENSAJES[codigo]
  // An unknown stable code (snake_case) is not user copy.
  if (/^[a-z0-9_]+$/.test(codigo)) return 'Algo salió mal. Probá de nuevo.'
  return codigo
}

// tenis-invitados answers business errors as 200 { ok:false, codigo, motivo }
// (motivo = the function's Spanish copy) and real errors as { error }.
export function mensajeRespuesta(r: { ok?: unknown; codigo?: unknown; motivo?: unknown; error?: unknown; detalle?: unknown; horas?: unknown }): { codigo?: string; mensaje: string } {
  const codigo = typeof r.codigo === 'string' ? r.codigo : undefined
  if (codigo === 'fuera_de_anticipacion_invitado') {
    return { codigo, mensaje: textoAnticipacionInvitado(typeof r.horas === 'number' ? r.horas : Number.NaN) }
  }
  if (codigo === 'turno_seguido') {
    return { codigo, mensaje: textoTurnoSeguido(typeof r.detalle === 'string' ? r.detalle.trim() || null : null) }
  }
  if (codigo && MENSAJES[codigo]) return { codigo, mensaje: MENSAJES[codigo] }
  const texto = typeof r.motivo === 'string' && r.motivo ? r.motivo : typeof r.error === 'string' ? r.error : undefined
  return { codigo, mensaje: texto ? mensajeTenis(texto) : mensajeTenis(codigo) }
}

// Result of a `tenis-invitados` call. On a failure `data` keeps the raw body
// (e.g. `dni` of jugador_sin_nombre).
export type ResultadoInvitados<T> =
  | { ok: true; data: EdgeResponse<T> }
  | { ok: false; error: string; codigo?: string; data?: Record<string, unknown> }

// Maps the HTTP status + body text of `tenis-invitados` to a result.
// Business failures: 200 { ok:false, codigo, motivo }; real errors: { error }.
export function resultadoInvitados<T = Record<string, unknown>>(status: number, texto: string): ResultadoInvitados<T> {
  const r = interpretarRespuesta<T>(status, texto)
  if (r.error || r.ok === false) {
    const { codigo, mensaje } = mensajeRespuesta(r as { codigo?: unknown; motivo?: unknown; error?: unknown })
    return { ok: false, error: mensaje, codigo, data: r as unknown as Record<string, unknown> }
  }
  return { ok: true, data: r }
}

// The request never got an answer: timed out (`abortado`) or no network.
export function mensajeFalloInvitados(abortado: boolean): string {
  return abortado
    ? 'El servidor tardó demasiado. Probá de nuevo en un momento.'
    : 'No hay conexión. Revisá internet y probá de nuevo.'
}

// Screen of the confirm page for a failed `confirmar`.
export function pantallaConfirmar(codigo: string | undefined): 'invalido' | 'vencido' | 'error' {
  if (codigo === 'token_invalido') return 'invalido'
  if (codigo === 'hold_vencido' || codigo === 'reserva_cancelada' || codigo === 'comprobante_vencido' || codigo === 'estado_invalido') {
    return 'vencido'
  }
  return 'error'
}

// Notice shown before a guest booking is sent. Same copy as app/lib/tenis.ts.
export const AVISO_SANCIONES = {
  titulo: 'Antes de confirmar',
  texto:  'Si no cumplís con la reserva (no te presentás o los jugadores no están bien cargados), se aplican sanciones: la primera vez es un aviso y después podés quedar suspendido para reservar. Si no se presentan, el titular paga el turno de todos.',
} as const

// Notice copy: while today (YYYY-MM-DD, Argentina) is before
// config.sanciones_desde, adds when sanctions start and the QR reminder.
// Without a valid date, the static text. Same copy as app/lib/tenis.ts.
export function textoAvisoSanciones(sancionesDesde: string | null | undefined, hoy: string): string {
  if (!esFechaAviso(sancionesDesde) || hoy >= sancionesDesde) return AVISO_SANCIONES.texto
  const [anio, mes, dia] = sancionesDesde.split('-')
  return `${AVISO_SANCIONES.texto} Las sanciones por no presentarse empiezan a aplicarse desde el ${Number(dia)} de ` +
    `${MESES_AVISO[Number(mes) - 1]} de ${anio}. Al llegar, pedile al canchero que te escanee el QR.`
}

// ---------- grid and week like the member view (P16) ----------
// Mirror of app/lib/tenis.ts + app/lib/tenisGrilla.ts for the public page.
// The page is public: items carry court, times, type and title only. The
// function already strips people; parsing rebuilds each item field by field
// and a reservation always reads "Reservado", whatever else arrives.

export type Color = { fondo: string; texto: string }

// Same hex as app/constants/theme.ts (`tenis.web`, `tenis.*`, `tenisBloque`,
// `calorTenis`), already AA-checked there.
export const COLOR_RESERVA: Color = { fondo: '#10577D', texto: '#FFFFFF' }

// Block type color key (tenis_tipos_bloque.color) → colors. The first five
// are the system types; the rest, the ones the manager can pick.
export const PALETA_BLOQUE: Record<string, Color> = {
  coral: { fondo: '#F06B3A', texto: '#15110A' },
  verde: { fondo: '#499A6B', texto: '#15110A' },
  arena: { fondo: '#F5D580', texto: '#15110A' },
  perla: { fondo: '#BABFC2', texto: '#15110A' },
  hielo: { fondo: '#ACD2E7', texto: '#15110A' },
  azul: { fondo: '#2F4FA8', texto: '#FFFFFF' },
  violeta: { fondo: '#7B4FB8', texto: '#FFFFFF' },
  rosa: { fondo: '#F29CC4', texto: '#15110A' },
  naranja: { fondo: '#F5A04A', texto: '#15110A' },
  celeste: { fondo: '#5FC9E0', texto: '#15110A' },
  verde_agua: { fondo: '#4FBFA5', texto: '#15110A' },
  marron: { fondo: '#8A5A3B', texto: '#FFFFFF' },
  gris: { fondo: '#5F6469', texto: '#FFFFFF' },
  lila: { fondo: '#C9B3F0', texto: '#15110A' },
  amarillo: { fondo: '#FFF3A8', texto: '#15110A' },
}

export type NivelCalor = 'alto' | 'medio' | 'bajo' | 'completo'

export const CALOR_TENIS: Record<NivelCalor, Color> = {
  alto: { fondo: '#1F7A3D', texto: '#FFFFFF' },
  medio: { fondo: '#E3B341', texto: '#15110A' },
  bajo: { fondo: '#E8742F', texto: '#15110A' },
  completo: { fondo: '#7A1F1F', texto: '#FFFFFF' },
}

export type TipoBloque = { clave: string; nombre: string; color: string; activo: boolean; orden: number }

// The system types, used when the function does not send config.tipos_bloque.
export const TIPOS_BLOQUE_DEFECTO: TipoBloque[] = [
  { clave: 'torneo', nombre: 'Torneo', color: 'coral', activo: true, orden: 1 },
  { clave: 'clase', nombre: 'Clase / Escuelita', color: 'verde', activo: true, orden: 2 },
  { clave: 'entrenamiento', nombre: 'Entrenamiento', color: 'arena', activo: true, orden: 3 },
  { clave: 'no_disponible', nombre: 'No disponible', color: 'perla', activo: true, orden: 4 },
  { clave: 'en_suspenso', nombre: 'En suspenso', color: 'hielo', activo: true, orden: 5 },
]

// config.tipos_bloque; null when it is not a list (older function).
export function parsearTiposBloque(raw: unknown): TipoBloque[] | null {
  if (!Array.isArray(raw)) return null
  return raw.flatMap((x): TipoBloque[] => {
    if (!x || typeof x !== 'object') return []
    const t = x as Record<string, unknown>
    if (typeof t.clave !== 'string' || !t.clave) return []
    return [{
      clave: t.clave,
      nombre: typeof t.nombre === 'string' && t.nombre.trim() ? t.nombre.trim() : t.clave,
      color: typeof t.color === 'string' ? t.color : '',
      activo: t.activo !== false,
      orden: Number.isFinite(Number(t.orden)) ? Number(t.orden) : 0,
    }]
  }).sort((a, b) => a.orden - b.orden)
}

// One taken slot of the grid. `tipo`: 'reserva' (any booking), 'ocupado'
// (older function, no type) or a block type key.
export type ItemGrilla = {
  cancha_id: string | null
  inicio: string
  fin: string
  tipo: string
  titulo: string | null
  recurrente: boolean
}

const TIPO_RESERVA = 'reserva'
const TIPO_OCUPADO = 'ocupado'

function itemDesde(x: unknown, tipoFijo?: string): ItemGrilla | null {
  if (!x || typeof x !== 'object') return null
  const o = x as Record<string, unknown>
  if (typeof o.inicio !== 'string' || typeof o.fin !== 'string') return null
  if (Number.isNaN(Date.parse(o.inicio)) || Number.isNaN(Date.parse(o.fin))) return null
  const tipo = tipoFijo ?? (typeof o.tipo === 'string' && o.tipo ? o.tipo : TIPO_OCUPADO)
  return {
    cancha_id: typeof o.cancha_id === 'string' ? o.cancha_id : null,
    inicio: o.inicio,
    fin: o.fin,
    tipo,
    titulo: tipoFijo || typeof o.titulo !== 'string' || !o.titulo.trim() ? null : o.titulo.trim(),
    recurrente: o.recurrente === true,
  }
}

// `disponibilidad.items`; an older function only sends `ocupados` (no type).
export function parsearItems(items: unknown, ocupados?: unknown): ItemGrilla[] {
  const lista = Array.isArray(items) ? items : Array.isArray(ocupados) ? ocupados : []
  const tipoFijo = Array.isArray(items) ? undefined : TIPO_OCUPADO
  return lista.map(x => itemDesde(x, tipoFijo)).filter((i): i is ItemGrilla => i !== null)
}

export function esReserva(item: Pick<ItemGrilla, 'tipo'>): boolean {
  return item.tipo === TIPO_RESERVA
}

function esBloque(item: Pick<ItemGrilla, 'tipo'>): boolean {
  return item.tipo !== TIPO_RESERVA && item.tipo !== TIPO_OCUPADO
}

export type EstiloItem = Color & { etiqueta: string }

export function estiloItem(item: Pick<ItemGrilla, 'tipo'>, tipos: TipoBloque[]): EstiloItem {
  if (item.tipo === TIPO_RESERVA) return { ...COLOR_RESERVA, etiqueta: 'Reservado' }
  if (item.tipo === TIPO_OCUPADO) return { ...PALETA_BLOQUE.perla, etiqueta: 'Ocupado' }
  const t = tipos.find(x => x.clave === item.tipo) ?? TIPOS_BLOQUE_DEFECTO.find(x => x.clave === item.tipo)
  if (!t) return { ...PALETA_BLOQUE.perla, etiqueta: 'No disponible' }
  return { ...(PALETA_BLOQUE[t.color] ?? PALETA_BLOQUE.perla), etiqueta: t.nombre }
}

// What a block reads: "Reservado" for any booking (never who plays), the
// title of a block, or its type name.
export function textoItem(item: ItemGrilla, tipos: TipoBloque[]): string {
  if (!esBloque(item)) return estiloItem(item, tipos).etiqueta
  return item.titulo || estiloItem(item, tipos).etiqueta
}

// Legend: bookings, then the active block types in order.
export function leyendaTenis(tipos: TipoBloque[]): EstiloItem[] {
  return [
    { ...COLOR_RESERVA, etiqueta: 'Reservado' },
    ...tipos.filter(t => t.activo).map(t => ({ ...(PALETA_BLOQUE[t.color] ?? PALETA_BLOQUE.perla), etiqueta: t.nombre })),
  ]
}

type ConfigFilas = Pick<TenisConfig, 'hora_desde' | 'hora_hasta' | 'modulo_min'>

function minutos(hora: string): number {
  const [h, m] = hora.slice(0, 5).split(':').map(Number)
  return h * 60 + m
}

function horaDeMinutos(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
}

// The config with that day's hours; closed or invalid hours keep the general ones.
export function configDelDia<T extends ConfigFilas>(config: T, horario: HorarioDia | null | undefined): T {
  if (!horario || !(minutos(horario.hasta) > minutos(horario.desde))) return config
  return { ...config, hora_desde: horario.desde, hora_hasta: horario.hasta }
}

// Start of each row: 08:00, 08:30 … 21:30.
export function filasGrilla(cfg: ConfigFilas): string[] {
  const paso = Math.max(5, cfg.modulo_min)
  const filas: string[] = []
  for (let t = minutos(cfg.hora_desde); t < minutos(cfg.hora_hasta); t += paso) filas.push(horaDeMinutos(t))
  return filas
}

function inicioDelDia(fecha: string): number {
  return Date.parse(`${fecha}T00:00:00-03:00`)
}

export type Posicion = { fila: number; filas: number }

// Where an item goes in the grid of `fecha`, clipped to the hours; null if it
// does not fall inside them.
export function posicionItem(item: Pick<ItemGrilla, 'inicio' | 'fin'>, fecha: string, cfg: ConfigFilas): Posicion | null {
  const base = inicioDelDia(fecha)
  const desde = minutos(cfg.hora_desde)
  const paso = Math.max(5, cfg.modulo_min)
  const ini = Math.max(desde, (Date.parse(item.inicio) - base) / 60_000)
  const fin = Math.min(minutos(cfg.hora_hasta), (Date.parse(item.fin) - base) / 60_000)
  if (!(fin > ini)) return null
  const fila = Math.floor((ini - desde) / paso)
  return { fila, filas: Math.max(1, Math.ceil((fin - desde) / paso) - fila) }
}

// Items of each court with their position; one without court goes to all.
export function itemsPorCancha(
  items: ItemGrilla[],
  canchas: Cancha[],
  fecha: string,
  cfg: ConfigFilas,
): Record<string, (ItemGrilla & Posicion)[]> {
  const r: Record<string, (ItemGrilla & Posicion)[]> = {}
  for (const c of canchas) r[c.id] = []
  for (const it of items) {
    const pos = posicionItem(it, fecha, cfg)
    if (!pos) continue
    for (const id of it.cancha_id === null ? canchas.map(c => c.id) : [it.cancha_id]) r[id]?.push({ ...it, ...pos })
  }
  for (const id of Object.keys(r)) r[id].sort((a, b) => a.fila - b.fila)
  return r
}

// Bookings (not blocks) per court and for the day, for the headers.
export function reservasPorCancha(items: ItemGrilla[], canchas: Cancha[]): { porCancha: Record<string, number>; total: number } {
  const porCancha: Record<string, number> = Object.fromEntries(canchas.map(c => [c.id, 0]))
  let total = 0
  for (const it of items) {
    if (!esReserva(it) || it.cancha_id === null || !(it.cancha_id in porCancha)) continue
    porCancha[it.cancha_id]++
    total++
  }
  return { porCancha, total }
}

// Rows (may be fractional) from the top of the grid to the current time; null
// when `fecha` is not today or the time is outside the hours.
export function lineaAhora(fecha: string, ahoraMs: number, cfg: ConfigFilas): number | null {
  if (hoyArgentina(new Date(ahoraMs)) !== fecha) return null
  const min = (ahoraMs - inicioDelDia(fecha)) / 60_000
  const desde = minutos(cfg.hora_desde)
  if (min < desde || min > minutos(cfg.hora_hasta)) return null
  return (min - desde) / Math.max(5, cfg.modulo_min)
}

// "AAAA-MM-DD" + n days.
function sumarDiasFecha(fecha: string, n: number): string {
  const [y, m, d] = fecha.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

// Today .. today + n − 1; at least today.
export function diasVista(hoy: string, n: number): string[] {
  return Array.from({ length: Math.max(1, Math.floor(n) || 1) }, (_, i) => sumarDiasFecha(hoy, i))
}

// Days that can be seen, as tenis_dias_vista(): at least the bookable ones.
export function diasDeVista(cfg: Pick<TenisConfig, 'dias_vista' | 'anticipacion_dias'>): number {
  return Math.max(cfg.dias_vista, cfg.anticipacion_dias + 1)
}

export function esDiaReservable(fecha: string, hoy: string, anticipacion: number): boolean {
  return fecha >= hoy && fecha <= sumarDiasFecha(hoy, anticipacion)
}

export function vecinosDia(fecha: string, dias: string[]): { anterior: string | null; siguiente: string | null } {
  const i = dias.indexOf(fecha)
  return {
    anterior: i > 0 ? dias[i - 1] : null,
    siguiente: i >= 0 && i < dias.length - 1 ? dias[i + 1] : null,
  }
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

// "martes 1 de diciembre"
export function fechaLarga(fecha: string): string {
  const [, m, d] = fecha.split('-').map(Number)
  return `${DIAS[new Date(fecha + 'T12:00:00Z').getUTCDay()]} ${d} de ${MESES[m - 1] ?? ''}`
}

// Key of one grid cell (court + local start).
export function claveCelda(canchaId: string, fecha: string, hora: string): string {
  return `${canchaId}|${Date.parse(inicioIso(fecha, hora))}`
}

// Free starts of the function (`disponibilidad.libres[modalidad]`) by cell:
// a tap on a cell books exactly the start the function offered.
export function iniciosPorCelda(libres: unknown, modalidad: Modalidad): Map<string, string> {
  const r = new Map<string, string>()
  const lista = libres && typeof libres === 'object' ? (libres as Record<string, unknown>)[modalidad] : undefined
  if (!Array.isArray(lista)) return r
  for (const x of lista) {
    if (!x || typeof x !== 'object') continue
    const l = x as Partial<Libre>
    if (typeof l.cancha_id !== 'string' || typeof l.inicio !== 'string') continue
    const ms = Date.parse(l.inicio)
    if (!Number.isNaN(ms)) r.set(`${l.cancha_id}|${ms}`, l.inicio)
  }
  return r
}

// Half or more free: high; a quarter or more: medium; any: low.
export function nivelCalor(libres: number, total: number): NivelCalor {
  if (total <= 0 || libres <= 0) return 'completo'
  const r = libres / total
  return r >= 0.5 ? 'alto' : r >= 0.25 ? 'medio' : 'bajo'
}

export function textoDisponibles(libres: number): string {
  if (libres <= 0) return 'Completo'
  return libres === 1 ? '1 disponible' : `${libres} disponibles`
}

// reservable = false: the slot is after the guest window (seen, not offered).
export type SlotSemana = { hora: string; libres: number; total: number; reservable: boolean }
export type DiaSemana = { fecha: string; reservable: boolean; abierto: boolean; slots: SlotSemana[] }

function num(v: unknown): number {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : 0
}

// `semana.dias` → [{fecha, reservable, abierto, slots:[{hora, libres, total, reservable}]}].
export function parsearSemana(raw: unknown): DiaSemana[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((d): DiaSemana[] => {
    if (!d || typeof d !== 'object') return []
    const o = d as Record<string, unknown>
    if (typeof o.fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.fecha)) return []
    const slots = Array.isArray(o.slots) ? o.slots.flatMap((s): SlotSemana[] => {
      if (!s || typeof s !== 'object') return []
      const x = s as Record<string, unknown>
      if (typeof x.hora !== 'string' || !/^\d{2}:\d{2}/.test(x.hora)) return []
      return [{ hora: x.hora.slice(0, 5), libres: num(x.libres), total: num(x.total), reservable: x.reservable !== false }]
    }) : []
    const h = o.horario && typeof o.horario === 'object' ? o.horario as Record<string, unknown> : null
    return [{ fecha: o.fecha, reservable: o.reservable === true, abierto: h?.abierto !== false, slots }]
  })
}

export function paginar<T>(lista: T[], porPagina: number): T[][] {
  const n = Math.max(1, Math.floor(porPagina) || 1)
  const r: T[][] = []
  for (let i = 0; i < lista.length; i += n) r.push(lista.slice(i, i + n))
  return r
}

// An older function answers an unknown action with { error: 'Acción desconocida' }.
export function esAccionDesconocida(error: string): boolean {
  return error === 'Acción desconocida'
}
