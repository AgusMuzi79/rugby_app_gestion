// Gestión de tenis (odd/tasks/tenis-paridad.md, contrato
// 8–13): listado de reservas, historial, canceladas, reportes, cartelera y
// horarios por día. Lógica pura, sin React; verificada en tenisGestion.check.ts.
// Los RPC son de la migración 20261128000000: se parsean de forma tolerante.

import {
  codigoErrorTenis, diaSemanaIso, esBloque, esFechaValida, esHoraValida, etiquetaDiaCorta, fechaArgentina, horaArgentina,
  isoArgentina, mensajeErrorTenis, minutosDeHora, normalizarHora,
  type HorarioDia, type HorarioFecha, type ItemGrilla, type TipoBloque,
} from './tenis'

// ─── Parseo ───────────────────────────────────────────────────────────────────

function esObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
function texto(v: unknown): string | null {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null
}
function numero(v: unknown, def = 0): number {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : def
}
function numeroONull(v: unknown): number | null {
  if (v === null || v === undefined) return null
  const n = numero(v, NaN)
  return Number.isNaN(n) ? null : n
}
function lista(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw
  if (esObjeto(raw) && Array.isArray(raw.items)) return raw.items
  return []
}

// ─── CSV (Excel en español: separador ";" y BOM UTF-8) ────────────────────────

export type CeldaCsv = string | number | null | undefined

function celdaCsv(v: CeldaCsv): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
  // Un texto que empieza con = + - @ lo abre Excel como fórmula.
  const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[";\r\n,]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
}

export function armarCsv(encabezados: string[], filas: CeldaCsv[][]): string {
  return '﻿' + [encabezados, ...filas].map(f => f.map(celdaCsv).join(';')).join('\r\n')
}

// ─── Fechas ───────────────────────────────────────────────────────────────────

export function sumarDias(fecha: string, dias: number): string {
  const [y, m, d] = fecha.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10)
}

// Hoy (Argentina) a hoy + dias; con dias negativo, de hoy − |dias| a hoy.
export function rangoPorDefecto(ahoraMs: number, dias = 7): { desde: string; hasta: string } {
  const hoy = fechaArgentina(ahoraMs)
  const otro = sumarDias(hoy, dias)
  return dias >= 0 ? { desde: hoy, hasta: otro } : { desde: otro, hasta: hoy }
}

export function validarRango(desde: string, hasta: string): string | null {
  if (!esFechaValida(desde) || !esFechaValida(hasta)) return 'Revisá las fechas (AAAA-MM-DD).'
  if (hasta < desde) return 'La fecha "desde" tiene que ser antes que "hasta".'
  if (sumarDias(desde, 366) < hasta) return 'Elegí un rango de hasta un año.'
  return null
}

export function paginas(total: number, limite: number): number {
  return Math.max(1, Math.ceil(total / Math.max(1, limite)))
}

// 'HH:MM[:SS]' o un timestamptz → 'HH:MM' de Argentina.
export function horaSnapshot(v: string | null): string {
  if (!v) return '—'
  if (v.includes('T')) return horaArgentina(v)
  return v.slice(0, 5)
}

// ─── Reservas (tenis_reservas_listar) ─────────────────────────────────────────

export interface JugadorListado {
  nombre:       string
  es_titular:   boolean
  numero_socio: string | null
  dni:          string | null
}

export interface ReservaListada {
  reserva_id:    string
  cancha_id:     string | null
  cancha_nombre: string
  inicio:        string
  fin:           string
  modalidad:     string | null
  origen:        string | null
  estado:        string | null
  comentario:    string | null
  total:         number
  jugadores:     JugadorListado[]
}

function parsearReserva(raw: unknown): ReservaListada | null {
  if (!esObjeto(raw)) return null
  const id = texto(raw.reserva_id) ?? texto(raw.id)
  const inicio = texto(raw.inicio)
  const fin = texto(raw.fin)
  if (!id || !inicio || !fin) return null
  return {
    reserva_id:    id,
    cancha_id:     texto(raw.cancha_id),
    cancha_nombre: texto(raw.cancha_nombre) ?? texto(raw.cancha) ?? '',
    inicio,
    fin,
    modalidad:     texto(raw.modalidad),
    origen:        texto(raw.origen),
    estado:        texto(raw.estado),
    comentario:    texto(raw.comentario),
    total:         numero(raw.total),
    jugadores:     (Array.isArray(raw.jugadores) ? raw.jugadores : []).filter(esObjeto).map(j => ({
      nombre:       texto(j.nombre) ?? '—',
      es_titular:   j.es_titular === true,
      numero_socio: texto(j.numero_socio),
      dni:          texto(j.dni),
    })),
  }
}

export function parsearListado(raw: unknown): { total: number; items: ReservaListada[] } {
  const items = lista(raw).map(parsearReserva).filter((r): r is ReservaListada => r !== null)
  return { total: esObjeto(raw) ? numero(raw.total, items.length) : items.length, items }
}

export function nombreCancha(nombre: string): string {
  return `Cancha ${/^\d$/.test(nombre) ? nombre.padStart(2, '0') : nombre}`
}

// "Cancha 02 · JUE 26/11 · 14:00–15:30 · PÉREZ, JUAN, GÓMEZ, ANA"
export function lineaReserva(r: Pick<ReservaListada, 'cancha_nombre' | 'inicio' | 'fin' | 'jugadores'>): string {
  const partes = [
    nombreCancha(r.cancha_nombre),
    etiquetaDiaCorta(fechaArgentina(r.inicio)),
    `${horaArgentina(r.inicio)}–${horaArgentina(r.fin)}`,
  ]
  const nombres = r.jugadores.map(j => j.nombre).join(', ')
  if (nombres) partes.push(nombres)
  return partes.join(' · ')
}

export const ORIGENES: Record<string, string> = {
  socio:      'Web socio',
  telefonica: 'Telefónica',
  invitado:   'Invitado',
  extension:  'Extensión',
}

export const TIPOS_RESERVA: Record<string, string> = {
  reserva_web:        'Web socio',
  reserva_telefonica: 'Telefónica',
  reserva_invitado:   'Invitado',
  extension:          'Extensión',
  ...ORIGENES,
}

export function csvReservas(items: ReservaListada[]): string {
  return armarCsv(
    ['Fecha', 'Desde', 'Hasta', 'Cancha', 'Modalidad', 'Origen', 'Estado', 'Jugadores', 'Socio / DNI', 'Total', 'Comentario'],
    items.map(r => [
      fechaArgentina(r.inicio), horaArgentina(r.inicio), horaArgentina(r.fin), r.cancha_nombre,
      r.modalidad === 'dobles' ? 'Dobles' : r.modalidad === 'singles' ? 'Singles' : r.modalidad,
      (r.origen && ORIGENES[r.origen]) || r.origen, r.estado,
      r.jugadores.map(j => j.nombre).join(' / '),
      r.jugadores.map(j => j.numero_socio ?? j.dni ?? '').join(' / '),
      r.total, r.comentario,
    ]),
  )
}

// ─── Canceladas (tenis_canceladas_listar) ─────────────────────────────────────

export type CanceladoPor = 'titular' | 'staff' | 'sistema'

export const CANCELADO_POR: Record<CanceladoPor, string> = {
  titular: 'El titular',
  staff:   'La gestora / canchero',
  sistema: 'El sistema',
}

export interface ReservaCancelada extends ReservaListada {
  motivo:              string | null
  cancelado_por:       string | null
  cancelado_por_tipo:  CanceladoPor | null
  anticipacion_min:    number | null
}

export function parsearCanceladas(raw: unknown): { total: number; items: ReservaCancelada[] } {
  const items: ReservaCancelada[] = []
  for (const x of lista(raw)) {
    const r = parsearReserva(x)
    if (!r || !esObjeto(x)) continue
    const tipo = texto(x.cancelado_por_tipo)
    items.push({
      ...r,
      motivo:             texto(x.cancelacion_motivo),
      cancelado_por:      texto(x.cancelado_por_nombre),
      cancelado_por_tipo: tipo === 'titular' || tipo === 'staff' || tipo === 'sistema' ? tipo : null,
      anticipacion_min:   numeroONull(x.cancelacion_anticipacion_min),
    })
  }
  return { total: esObjeto(raw) ? numero(raw.total, items.length) : items.length, items }
}

// Cuánto antes del inicio se canceló: "45 min antes", "3 h antes", "2 días
// antes" o "Después del inicio".
export function etiquetaAnticipacion(min: number | null): string {
  if (min === null) return '—'
  if (min < 0) return 'Después del inicio'
  if (min === 0) return 'Al inicio'
  if (min < 60) return `${min} min antes`
  if (min < 1440) return `${Math.floor(min / 60)} h antes`
  const d = Math.floor(min / 1440)
  return d === 1 ? '1 día antes' : `${d} días antes`
}

export function csvCanceladas(items: ReservaCancelada[]): string {
  return armarCsv(
    ['Fecha', 'Desde', 'Hasta', 'Cancha', 'Jugadores', 'Motivo', 'Canceló', 'Quién', 'Anticipación'],
    items.map(r => [
      fechaArgentina(r.inicio), horaArgentina(r.inicio), horaArgentina(r.fin), r.cancha_nombre,
      r.jugadores.map(j => j.nombre).join(' / '), r.motivo,
      r.cancelado_por_tipo ? CANCELADO_POR[r.cancelado_por_tipo] : null, r.cancelado_por,
      etiquetaAnticipacion(r.anticipacion_min),
    ]),
  )
}

// ─── Historial (tenis_reserva_historial) ──────────────────────────────────────

export interface SnapshotReserva {
  fecha:      string | null
  inicio:     string | null
  fin:        string | null
  cancha:     string | null
  modalidad:  string | null
  estado:     string | null
  comentario: string | null
  jugadores:  { nombre: string; cobrado: boolean }[]
}

export interface VersionReserva {
  version:   number
  accion:    string
  snapshot:  SnapshotReserva | null
  hecho_por: string | null
  hecho_at:  string | null
}

export interface HistorialReserva {
  tipo:       string | null
  creada_at:  string | null
  creada_por: string | null
  versiones:  VersionReserva[]
}

export const ACCIONES_HISTORIAL: Record<string, string> = {
  creada:    'Creada',
  editada:   'Editada',
  jugadores: 'Cambio de jugadores',
  cancelada: 'Cancelada',
  estado:    'Cambio de estado',
  cobro:     'Cobro',
}

function parsearSnapshot(raw: unknown): SnapshotReserva | null {
  if (!esObjeto(raw)) return null
  return {
    fecha:      texto(raw.fecha),
    inicio:     texto(raw.inicio),
    fin:        texto(raw.fin),
    cancha:     texto(raw.cancha) ?? texto(raw.cancha_nombre),
    modalidad:  texto(raw.modalidad),
    estado:     texto(raw.estado),
    comentario: texto(raw.comentario),
    jugadores:  (Array.isArray(raw.jugadores) ? raw.jugadores : []).filter(esObjeto)
      .map(j => ({ nombre: texto(j.nombre) ?? '—', cobrado: j.cobrado === true })),
  }
}

export function parsearHistorial(raw: unknown): HistorialReserva | null {
  if (!esObjeto(raw)) return null
  const r = esObjeto(raw.reserva) ? raw.reserva : {}
  const versiones = (Array.isArray(raw.versiones) ? raw.versiones : []).filter(esObjeto).map(v => ({
    version:   numero(v.version),
    accion:    texto(v.accion) ?? '',
    snapshot:  parsearSnapshot(v.snapshot),
    hecho_por: texto(v.hecho_por_nombre),
    hecho_at:  texto(v.hecho_at),
  }))
  return { tipo: texto(r.tipo), creada_at: texto(r.creada_at), creada_por: texto(r.creada_por_nombre), versiones }
}

// ─── Reportes (tenis_reporte) ─────────────────────────────────────────────────

export type TipoReporte =
  | 'uso_mensual' | 'uso_diario' | 'uso_hora' | 'uso_general' | 'uso_tipo' | 'ranking_reservas' | 'ranking_cancelaciones'

export const REPORTES: { tipo: TipoReporte; label: string }[] = [
  { tipo: 'uso_mensual', label: 'Uso por mes' },
  { tipo: 'uso_diario', label: 'Uso por día de la semana' },
  { tipo: 'uso_hora', label: 'Uso por hora' },
  { tipo: 'uso_general', label: 'Uso general' },
  { tipo: 'uso_tipo', label: 'Por tipo de reserva' },
  { tipo: 'ranking_reservas', label: 'Ranking de reservas' },
  { tipo: 'ranking_cancelaciones', label: 'Ranking de cancelaciones' },
]

export type FilaReporte = Record<string, string | number | null>

export function parsearReporte(raw: unknown): { tipo: string; filas: FilaReporte[] } {
  if (!esObjeto(raw)) return { tipo: '', filas: [] }
  const filas = (Array.isArray(raw.filas) ? raw.filas : []).filter(esObjeto).map(f => {
    const fila: FilaReporte = {}
    for (const [k, v] of Object.entries(f)) {
      fila[k] = typeof v === 'number' || typeof v === 'string' || v === null ? v : v === undefined ? null : JSON.stringify(v)
    }
    return fila
  })
  return { tipo: texto(raw.tipo) ?? '', filas }
}

const ORDEN_COLUMNAS = [
  'mes', 'dia_semana', 'dia', 'hora', 'tipo', 'nombre', 'numero_socio',
  'reservas', 'cancelaciones', 'no_shows', 'total', 'cumplimiento',
  'minutos', 'minutos_reservados', 'minutos_disponibles', 'porcentaje',
]

export function columnasReporte(filas: FilaReporte[]): string[] {
  const todas: string[] = []
  for (const f of filas) for (const k of Object.keys(f)) if (!todas.includes(k)) todas.push(k)
  const conocidas = ORDEN_COLUMNAS.filter(k => todas.includes(k))
  return [...conocidas, ...todas.filter(k => !ORDEN_COLUMNAS.includes(k))]
}

const ETIQUETAS_COLUMNA: Record<string, string> = {
  mes: 'Mes', dia_semana: 'Día', dia: 'Día', hora: 'Hora', tipo: 'Tipo', nombre: 'Nombre', numero_socio: 'Nº socio',
  reservas: 'Reservas', cancelaciones: 'Cancelaciones', no_shows: 'No se presentó', total: 'Total',
  cumplimiento: '% cumplimiento', minutos: 'Minutos', minutos_reservados: 'Min. reservados',
  minutos_disponibles: 'Min. disponibles', porcentaje: '% uso',
}

export function etiquetaColumna(k: string): string {
  if (ETIQUETAS_COLUMNA[k]) return ETIQUETAS_COLUMNA[k]
  const t = k.replace(/_/g, ' ')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

// Columna numérica que se dibuja como barra, o null si no hay.
export function metricaReporte(tipo: string, filas: FilaReporte[]): string | null {
  const candidatas = tipo === 'uso_tipo' ? ['minutos', 'porcentaje']
    : tipo === 'ranking_reservas' ? ['reservas', 'total']
      : tipo === 'ranking_cancelaciones' ? ['cancelaciones']
        : ['porcentaje', 'uso']
  return candidatas.find(k => filas.some(f => typeof f[k] === 'number')) ?? null
}

export function csvReporte(filas: FilaReporte[]): string {
  const cols = columnasReporte(filas)
  return armarCsv(cols.map(etiquetaColumna), filas.map(f => cols.map(c => f[c])))
}

// ─── Cartelera (tenis_novedades) ──────────────────────────────────────────────

export interface NovedadTenis {
  id:             string
  titulo:         string
  texto:          string
  destacada:      boolean
  created_at:     string | null
  enviada_at:     string | null
  push_enviados:  number
  mails_enviados: number
  // false: el envío empezó y no terminó (la función se cortó); se puede reintentar.
  envio_completo: boolean
}

export function parsearNovedades(raw: unknown): NovedadTenis[] {
  const out: NovedadTenis[] = []
  for (const n of lista(raw)) {
    if (!esObjeto(n)) continue
    const id = texto(n.id)
    if (!id) continue
    out.push({
      id,
      titulo:         texto(n.titulo) ?? '',
      texto:          texto(n.texto) ?? '',
      destacada:      n.destacada === true,
      created_at:     texto(n.created_at),
      enviada_at:     texto(n.enviada_at),
      push_enviados:  numero(n.push_enviados),
      mails_enviados: numero(n.mails_enviados),
      // Servidor sin el campo: lo enviado se da por completo.
      envio_completo: n.envio_completo === undefined ? !!texto(n.enviada_at) : n.envio_completo === true,
    })
  }
  return out
}

// ─── Horarios por día (tenis_horarios) ────────────────────────────────────────

// La fila vive en lib/tenis.ts (config.horarios); se reexporta acá.
export type { HorarioDia }

export const DIAS_SEMANA = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']

// Siempre 7 filas (lunes a domingo); un día que falta toma el horario general.
export function parsearHorarios(raw: unknown, desdeDef: string, hastaDef: string): HorarioDia[] {
  const filas = Array.isArray(raw) ? raw.filter(esObjeto) : []
  return DIAS_SEMANA.map((_, i) => {
    const f = filas.find(x => numero(x.dia_semana) === i + 1)
    const desde = f ? texto(f.hora_desde) : null
    const hasta = f ? texto(f.hora_hasta) : null
    return {
      dia_semana: i + 1,
      hora_desde: desde ? desde.slice(0, 5) : desdeDef,
      hora_hasta: hasta ? hasta.slice(0, 5) : hastaDef,
      activo:     f ? f.activo !== false : true,
    }
  })
}

export function validarHorarios(h: HorarioDia[]): string | null {
  for (const d of h) {
    if (!d.activo) continue
    const nombre = DIAS_SEMANA[d.dia_semana - 1] ?? `Día ${d.dia_semana}`
    if (!esHoraValida(d.hora_desde) || !esHoraValida(d.hora_hasta) || minutosDeHora(d.hora_hasta) <= minutosDeHora(d.hora_desde)) {
      return `Revisá el horario del ${nombre.toLowerCase()} (HH:MM, cierre después de la apertura).`
    }
  }
  return null
}

// Cuánto espera tenis-gestion antes de dejar reintentar un envío sin terminar.
export const REINTENTO_NOVEDAD_MIN = 15

export type EstadoNovedad = 'sin_enviar' | 'enviada' | 'enviando' | 'incompleta'

export function estadoNovedad(n: Pick<NovedadTenis, 'enviada_at' | 'envio_completo'>, ahoraMs: number): EstadoNovedad {
  if (!n.enviada_at) return 'sin_enviar'
  if (n.envio_completo) return 'enviada'
  const desde = Date.parse(n.enviada_at)
  return Number.isFinite(desde) && ahoraMs - desde < REINTENTO_NOVEDAD_MIN * 60_000 ? 'enviando' : 'incompleta'
}

// ─── Exportar ─────────────────────────────────────────────────────────────────

// Tope de filas de una exportación (cada RPC devuelve hasta 500 por pedido).
export const TOPE_EXPORTAR = 2000

// Aviso cuando la exportación no trae todo lo que hay con esos filtros.
export function avisoExportacion(exportadas: number, total: number, cosa: string): string | null {
  if (total <= exportadas) return null
  return `Se exportaron las primeras ${exportadas} de ${total} ${cosa}. Achicá el rango de fechas para exportar el resto.`
}

// ─── Bloques en varias canchas ────────────────────────────────────────────────

// ─── Bloques del gestor ───────────────────────────────────────────────────────

// Fijo: todas las semanas (dia_semana + vigencia). Puntual: un rato de un día (fecha).
export type ModoBloque = 'fijo' | 'puntual'

export interface BloqueEditable {
  id?:           string
  cancha_id:     string | null
  tipo:          TipoBloque
  titulo:        string
  dia_semana:    number        // ISO 1 = lunes … 7 = domingo
  hora_desde:    string        // HH:MM
  hora_hasta:    string
  vigente_desde: string        // YYYY-MM-DD
  vigente_hasta: string | null
  // Sólo el puntual: el día del bloque (YYYY-MM-DD).
  fecha?:        string | null
}

export function modoBloqueItem(item: Pick<ItemGrilla, 'recurrente'>): ModoBloque {
  return item.recurrente ? 'fijo' : 'puntual'
}

// Valores iniciales para editar un bloque (fijo o puntual) tocado en la grilla.
export function bloqueDesdeItem(item: ItemGrilla, fecha: string): BloqueEditable {
  const modo = modoBloqueItem(item)
  return {
    id:            item.bloque_id ?? undefined,
    // La grilla repite un bloque de todas las canchas en cada una: se edita el bloque entero.
    cancha_id:     item.bloque_todas ? null : item.cancha_id,
    tipo:          esBloque(item) && item.tipo ? item.tipo : modo === 'fijo' ? 'clase' : 'no_disponible',
    titulo:        item.titulo ?? '',
    dia_semana:    item.dia_semana ?? diaSemanaIso(fecha),
    fecha:         modo === 'puntual' ? fechaArgentina(item.inicio) : null,
    hora_desde:    horaArgentina(item.inicio),
    hora_hasta:    horaArgentina(item.fin),
    vigente_desde: item.vigente_desde ?? fecha,
    vigente_hasta: item.vigente_hasta ?? null,
  }
}

// ─── Borrar un bloque ─────────────────────────────────────────────────────────
// Fijo: la gestora elige el alcance (tenis_bloque_cancelar, migración 20261212000000): sólo ese
// día, ese y los siguientes, o todos. Un bloque de todas las canchas es una fila: vale para todas.
// Uno cargado en varias canchas es una fila por cancha: se borra sólo el de la cancha tocada.
// Puntual: una sola confirmación (tenis_bloque_borrar).

export type AlcanceBorrarBloque = 'dia' | 'siguientes' | 'todos'

export interface DialogoBorrarBloque {
  serie:    boolean
  fecha:    string   // día del ítem tocado, en Argentina (YYYY-MM-DD)
  texto:    string
  opciones: { alcance: AlcanceBorrarBloque; texto: string }[]  // vacío en un puntual
}

export function dialogoBorrarBloque(
  item: Pick<ItemGrilla, 'titulo' | 'recurrente' | 'inicio'> & { bloque_todas?: boolean },
  etiqueta: string,
): DialogoBorrarBloque {
  const nombre = `"${item.titulo ?? etiqueta}"`
  const fecha = fechaArgentina(item.inicio)
  if (!item.recurrente) {
    return { serie: false, fecha, texto: `Se borra ${nombre}. ¿Confirmás?`, opciones: [] }
  }
  const canchas = item.bloque_todas
    ? 'Es de todas las canchas: se borra en todas.'
    : 'Se borra sólo en esta cancha: si el bloque está en otras canchas, ahí sigue.'
  return {
    serie: true,
    fecha,
    texto: `${nombre} se repite todas las semanas. ¿Qué querés borrar? ${canchas}`,
    opciones: [
      { alcance: 'dia',        texto: `SÓLO ESTE DÍA (${etiquetaDiaCorta(fecha)})` },
      { alcance: 'siguientes', texto: 'ESTE Y LOS SIGUIENTES' },
      { alcance: 'todos',      texto: 'TODOS LOS DÍAS' },
    ],
  }
}

// Canchas donde se crea un bloque: [null] (= todas, una sola fila) si no se
// eligió ninguna o se eligieron todas; si no, una por cancha, en el orden de la grilla.
export function canchasDestino(elegidas: readonly string[], canchas: readonly { id: string }[]): (string | null)[] {
  const set = new Set(elegidas)
  const enOrden = canchas.filter(c => set.has(c.id)).map(c => c.id)
  if (enOrden.length === 0 || enOrden.length === canchas.length) return [null]
  return enOrden
}

// ─── Bloques nuevos en varios días ────────────────────────────────────────────
// Un bloque nuevo se crea en varios días a la vez, en una sola llamada que crea todo o nada:
// fijo = días de la semana × canchas (RPC tenis_bloques_fijos_crear); puntual = rango de fechas ×
// canchas (tenis-gestion bloqueos-puntuales, cancela las reservas que pisan). Migración
// 20261209000000. Editar un bloque sigue siendo de a uno.

export const DIAS_SEMANA_CORTOS = ['LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB', 'DOM']
export const MAX_DIAS_BLOQUEO = 62

export type AtajoDias = 'lun_vie' | 'todos'

export function diasAtajo(atajo: AtajoDias): number[] {
  return atajo === 'lun_vie' ? [1, 2, 3, 4, 5] : [1, 2, 3, 4, 5, 6, 7]
}

// Prende o apaga un día ISO (1 = lunes … 7 = domingo); siempre ordenados y sin repetir.
export function alternarDia(dias: readonly number[], dia: number): number[] {
  if (!Number.isInteger(dia) || dia < 1 || dia > 7) return [...dias]
  const set = new Set(dias)
  if (set.has(dia)) set.delete(dia)
  else set.add(dia)
  return [...set].sort((a, b) => a - b)
}

// El atajo que coincide con los días elegidos (para marcar su chip), o null.
export function atajoActivo(dias: readonly number[]): AtajoDias | null {
  const clave = [...new Set(dias)].sort((a, b) => a - b).join(',')
  if (clave === diasAtajo('todos').join(',')) return 'todos'
  if (clave === diasAtajo('lun_vie').join(',')) return 'lun_vie'
  return null
}

// "LUN a VIE", "todos los días", "SÁB y DOM", "LUN, MIÉ y VIE".
export function textoDias(dias: readonly number[]): string {
  const d = [...new Set(dias)].filter(x => x >= 1 && x <= 7).sort((a, b) => a - b)
  if (d.length === 0) return ''
  if (d.length === 7) return 'todos los días'
  const nombre = (x: number) => DIAS_SEMANA_CORTOS[x - 1]
  if (d.length >= 3 && d[d.length - 1] - d[0] === d.length - 1) return `${nombre(d[0])} a ${nombre(d[d.length - 1])}`
  if (d.length === 1) return nombre(d[0])
  return `${d.slice(0, -1).map(nombre).join(', ')} y ${nombre(d[d.length - 1])}`
}

// Fechas de desde a hasta, inclusive (como mucho MAX_DIAS_BLOQUEO + 1). [] si alguna no es válida o hasta es anterior.
export function fechasRango(desde: string, hasta: string): string[] {
  if (!esFechaValida(desde) || !esFechaValida(hasta) || hasta < desde) return []
  const out: string[] = []
  // Capped one past the limit: enough for validarRangoBloqueo to flag it, cheap on every keystroke.
  for (let f = desde; f <= hasta && out.length <= MAX_DIAS_BLOQUEO; f = sumarDias(f, 1)) out.push(f)
  return out
}

export function validarRangoBloqueo(desde: string, hasta: string): string | null {
  if (!esFechaValida(desde) || !esFechaValida(hasta)) return 'Revisá las fechas (AAAA-MM-DD).'
  if (hasta < desde) return 'La fecha "hasta" no puede ser anterior a "desde".'
  if (sumarDias(desde, MAX_DIAS_BLOQUEO - 1) < hasta) return `Elegí un rango de hasta ${MAX_DIAS_BLOQUEO} días.`
  return null
}

function seCrean(n: number): string {
  return n === 1 ? 'Se crea 1 bloque' : `Se crean ${n} bloques`
}

// Canchas: null = todas (una fila por día). Fijo: "Se crean 10 bloques: canchas 04, 05 · LUN a VIE".
export function resumenBloquesFijos(canchas: readonly string[] | null, dias: readonly number[]): { cantidad: number; texto: string } {
  const nDias = new Set(dias).size
  if (nDias === 0) return { cantidad: 0, texto: 'Elegí al menos un día.' }
  const cantidad = (canchas?.length ?? 1) * nDias
  const donde = canchas === null ? 'todas las canchas'
    : canchas.length === 1 ? `cancha ${canchas[0]}` : `canchas ${canchas.join(', ')}`
  return { cantidad, texto: `${seCrean(cantidad)}: ${donde} · ${textoDias(dias)}` }
}

// Puntual: "Se crean 16 bloques: 2 canchas × 8 días"; un solo día: "… · SÁB 05/12".
export function resumenBloqueosPuntuales(
  canchas: readonly string[] | null, desde: string, hasta: string,
): { cantidad: number; dias: number; texto: string } {
  const dias = fechasRango(desde, hasta).length
  if (dias === 0) return { cantidad: 0, dias: 0, texto: '' }
  const cantidad = (canchas?.length ?? 1) * dias
  const donde = canchas === null ? 'todas las canchas'
    : canchas.length === 1 ? `cancha ${canchas[0]}` : `${canchas.length} canchas`
  const cuando = dias === 1 ? ` · ${etiquetaDiaCorta(desde)}` : ` × ${dias} días`
  return { cantidad, dias, texto: `${seCrean(cantidad)}: ${donde}${cuando}` }
}

// Bloqueos puntuales de más de un día: se confirma antes (cancelan reservas y avisan).
export function pideConfirmarBloqueos(dias: number): boolean {
  return dias > 1
}

export function textoConfirmarBloqueos(resumen: string): string {
  return `${resumen}.\n\nLas reservas que pisen se cancelan y se avisa a los jugadores.`
}

// canchasDestino() da [null] para todas: el servidor lo recibe como canchas = null.
function canchasPayload(destinos: readonly (string | null)[]): string[] | null {
  return destinos.includes(null) ? null : destinos.filter((c): c is string => c !== null)
}

export interface PayloadBloquesFijos {
  canchas: string[] | null; dias_semana: number[]; tipo: TipoBloque; titulo: string
  hora_desde: string; hora_hasta: string; vigente_desde: string; vigente_hasta: string | null
}

export function payloadBloquesFijos(destinos: readonly (string | null)[], b: {
  tipo: TipoBloque; titulo: string; dias: readonly number[]; hora_desde: string; hora_hasta: string
  vigente_desde: string; vigente_hasta: string
}): PayloadBloquesFijos {
  return {
    canchas: canchasPayload(destinos), dias_semana: [...new Set(b.dias)].sort((x, y) => x - y),
    tipo: b.tipo, titulo: b.titulo.trim(), hora_desde: b.hora_desde, hora_hasta: b.hora_hasta,
    vigente_desde: b.vigente_desde, vigente_hasta: b.vigente_hasta.trim() || null,
  }
}

export interface PayloadBloqueosPuntuales {
  canchas: string[] | null; desde: string; hasta: string; tipo: TipoBloque; titulo: string
  hora_desde: string; hora_hasta: string
}

export function payloadBloqueosPuntuales(destinos: readonly (string | null)[], b: {
  tipo: TipoBloque; titulo: string; desde: string; hasta: string; hora_desde: string; hora_hasta: string
}): PayloadBloqueosPuntuales {
  return {
    canchas: canchasPayload(destinos), desde: b.desde, hasta: b.hasta,
    tipo: b.tipo, titulo: b.titulo.trim(), hora_desde: b.hora_desde, hora_hasta: b.hora_hasta,
  }
}

// ─── Cambiar horario o cancha (gestora) ───────────────────────────────────────
// tenis_reserva_cambiar_horario (migración 20261206000000): la gestora mueve una reserva viva a
// otra fecha, cancha u horario, o la alarga / acorta en pasos de 30 min. El servidor vuelve a
// validar todo (ocupación, bloques, jugadores, horario del día).

export interface CambioHorario {
  fecha:     string // YYYY-MM-DD
  cancha_id: string | null
  desde:     string // HH:MM
  hasta:     string
}

type ReservaCambio = Pick<ItemGrilla, 'cancha_id' | 'inicio' | 'fin'>

export function cambioInicial(item: ReservaCambio): CambioHorario {
  return {
    fecha:     fechaArgentina(item.inicio),
    cancha_id: item.cancha_id,
    desde:     horaArgentina(item.inicio),
    hasta:     horaArgentina(item.fin),
  }
}

export type TurnoCambio = { ok: true; inicio: string; fin: string; minutos: number } | { ok: false; mensaje: string }

// Horas como las escribe la gestora ("9", "9:00", "18.30"). `horario` = el del día elegido
// (null mientras carga: sólo se valida la grilla).
export function validarCambioHorario(
  c: Pick<CambioHorario, 'fecha' | 'desde' | 'hasta'>,
  horario: HorarioFecha | null,
  moduloMin: number,
): TurnoCambio {
  if (!esFechaValida(c.fecha)) return { ok: false, mensaje: 'Elegí una fecha válida.' }
  const desde = normalizarHora(c.desde)
  const hasta = normalizarHora(c.hasta)
  if (!desde || !hasta) return { ok: false, mensaje: 'Usá horas como 9:00 o 18:30.' }
  const a = minutosDeHora(desde)
  const b = minutosDeHora(hasta)
  if (a % moduloMin !== 0 || b % moduloMin !== 0) {
    return { ok: false, mensaje: `Los turnos van en punto o y media (pasos de ${moduloMin} minutos).` }
  }
  if (b <= a) return { ok: false, mensaje: 'La hora de fin tiene que ser posterior a la de inicio.' }
  if (horario) {
    if (!horario.abierto) return { ok: false, mensaje: 'Ese día las canchas no abren.' }
    if (a < minutosDeHora(horario.desde) || b > minutosDeHora(horario.hasta)) {
      return { ok: false, mensaje: `Ese día las canchas abren de ${horario.desde} a ${horario.hasta}.` }
    }
  }
  return { ok: true, inicio: isoArgentina(c.fecha, desde), fin: isoArgentina(c.fecha, hasta), minutos: b - a }
}

// ¿Cambia algo? Sólo la cancha ya es un cambio.
export function hayCambioHorario(item: ReservaCambio, canchaId: string, inicio: string, fin: string): boolean {
  return canchaId !== item.cancha_id
    || Date.parse(inicio) !== Date.parse(item.inicio)
    || Date.parse(fin) !== Date.parse(item.fin)
}

const NO_OCUPAN = ['cancelada', 'vencida']

// Canchas con otra reserva viva o un bloque en [inicio, fin) del día cargado, sin contar la
// reserva que se mueve. '*' = un bloque de todas las canchas (ocupa todas).
export function canchasOcupadasCambio(
  items: Pick<ItemGrilla, 'reserva_id' | 'cancha_id' | 'inicio' | 'fin' | 'estado'>[],
  reservaId: string | null | undefined,
  inicio: string,
  fin: string,
): Set<string> {
  const a = Date.parse(inicio)
  const b = Date.parse(fin)
  const ocupadas = new Set<string>()
  for (const i of items) {
    if (reservaId && i.reserva_id === reservaId) continue
    if (NO_OCUPAN.includes(i.estado ?? '')) continue
    if (Date.parse(i.inicio) < b && a < Date.parse(i.fin)) ocupadas.add(i.cancha_id ?? '*')
  }
  return ocupadas
}

// Errores del RPC con el texto para la gestora (el genérico de reserva_no_editable es para el
// socio; jugador_ocupado trae el nombre en el DETAIL).
export function mensajeCambioHorario(err: unknown, porDefecto: string): string {
  const codigo = codigoErrorTenis(err)
  if (codigo === 'reserva_no_editable') return 'Esta reserva ya no se puede mover: está cancelada, vencida o el turno ya terminó.'
  if (codigo === 'jugador_ocupado') {
    const det = typeof err === 'object' && err !== null && typeof (err as { details?: unknown }).details === 'string'
      ? ((err as { details: string }).details).trim() : ''
    return `${det || 'Uno de los jugadores'} ya tiene otro turno a esa hora.`
  }
  return mensajeErrorTenis(err, porDefecto)
}

// ─── Comprobantes por WhatsApp (migración 20261208000000) ─────────────────────

// WhatsApp del club para los comprobantes de invitados: sólo dígitos con código
// de país, de 8 a 15 (como el check de tenis_config.whatsapp_comprobantes). Se
// aceptan espacios, guiones, paréntesis y un "+" adelante. Vacío = sin botón.
export function validarWhatsapp(textoIngresado: string): { ok: true; valor: string | null } | { ok: false; mensaje: string } {
  const t = textoIngresado.trim()
  if (!t) return { ok: true, valor: null }
  const digitos = t.replace(/^\+/, '').replace(/[\s\-()]/g, '')
  if (!/^\d{8,15}$/.test(digitos)) {
    return { ok: false, mensaje: 'El WhatsApp va con código de país y sólo números, ej. 5492494123456.' }
  }
  return { ok: true, valor: digitos }
}

// La gestora puede dar por recibido un comprobante que le llegó por WhatsApp
// mientras la reserva espera el comprobante y no hay uno subido para revisar
// (igual que tenis_comprobante_whatsapp en la base, que es quien decide).
export function puedeConfirmarPorWhatsapp(r: { estado: string | null | undefined; comprobante_estado: string | null | undefined }): boolean {
  return r.estado === 'pendiente_comprobante' && (r.comprobante_estado == null || r.comprobante_estado === 'rechazado')
}
