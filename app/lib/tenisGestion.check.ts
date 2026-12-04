// Verificación autocontenida de tenisGestion.ts (no hay runner de tests en app/).
//   npx tsx app/lib/tenisGestion.check.ts
// Sale con código distinto de 0 si algo falla.

import assert from 'node:assert/strict'
import {
  armarCsv,
  avisoExportacion,
  bloqueDesdeItem,
  dialogoBorrarBloque,
  modoBloqueItem,
  canchasDestino,
  alternarDia,
  atajoActivo,
  diasAtajo,
  fechasRango,
  MAX_DIAS_BLOQUEO,
  payloadBloquesFijos,
  payloadBloqueosPuntuales,
  pideConfirmarBloqueos,
  resumenBloquesFijos,
  resumenBloqueosPuntuales,
  textoConfirmarBloqueos,
  textoDias,
  validarRangoBloqueo,
  estadoNovedad,
  columnasReporte,
  etiquetaAnticipacion,
  etiquetaColumna,
  lineaReserva,
  metricaReporte,
  nombreCancha,
  paginas,
  parsearCanceladas,
  parsearHistorial,
  parsearHorarios,
  parsearListado,
  parsearNovedades,
  parsearReporte,
  rangoPorDefecto,
  sumarDias,
  validarHorarios,
  validarRango,
  horaSnapshot,
  REPORTES,
  cambioInicial,
  canchasOcupadasCambio,
  hayCambioHorario,
  mensajeCambioHorario,
  validarCambioHorario,
  puedeConfirmarPorWhatsapp,
  validarWhatsapp,
} from './tenisGestion'

let casos = 0
function caso(nombre: string, fn: () => void) {
  fn()
  casos++
  void nombre
}

// ─── CSV ──────────────────────────────────────────────────────────────────────

caso('csv con BOM, separador ; y escapes', () => {
  const csv = armarCsv(['Nombre', 'Monto'], [['PÉREZ, Juan', 9000], ['Dice "hola"', null], ['a;b', -5]])
  assert.equal(csv, '﻿Nombre;Monto\r\n"PÉREZ, Juan";9000\r\n"Dice ""hola""";\r\n"a;b";-5')
})

caso('csv neutraliza fórmulas en textos (no en números)', () => {
  const csv = armarCsv(['x'], [['=HYPERLINK("a")'], ['+1'], ['@x'], ['-2']])
  assert.equal(csv.split('\r\n')[1], `"'=HYPERLINK(""a"")"`)
  assert.equal(csv.split('\r\n')[2], "'+1")
  assert.equal(csv.split('\r\n')[3], "'@x")
  assert.equal(csv.split('\r\n')[4], "'-2")
})

caso('csv con saltos de línea entre comillas', () => {
  assert.equal(armarCsv(['t'], [['a\nb']]).split('\r\n')[1], '"a\nb"')
})

// ─── Anticipación ─────────────────────────────────────────────────────────────

caso('anticipación de la cancelación', () => {
  assert.equal(etiquetaAnticipacion(null), '—')
  assert.equal(etiquetaAnticipacion(-15), 'Después del inicio')
  assert.equal(etiquetaAnticipacion(0), 'Al inicio')
  assert.equal(etiquetaAnticipacion(45), '45 min antes')
  assert.equal(etiquetaAnticipacion(180), '3 h antes')
  assert.equal(etiquetaAnticipacion(200), '3 h antes')
  assert.equal(etiquetaAnticipacion(1440), '1 día antes')
  assert.equal(etiquetaAnticipacion(3000), '2 días antes')
})

// ─── Fechas y rangos ──────────────────────────────────────────────────────────

caso('sumar días cruzando mes y año', () => {
  assert.equal(sumarDias('2026-11-28', 7), '2026-12-05')
  assert.equal(sumarDias('2026-12-31', 1), '2027-01-01')
  assert.equal(sumarDias('2026-03-01', -1), '2026-02-28')
})

caso('rango por defecto: hoy (Argentina) a +7', () => {
  // 2026-11-27 01:00 UTC = 2026-11-26 22:00 en Argentina.
  assert.deepEqual(rangoPorDefecto(Date.parse('2026-11-27T01:00:00Z')), { desde: '2026-11-26', hasta: '2026-12-03' })
  assert.deepEqual(rangoPorDefecto(Date.parse('2026-11-27T01:00:00Z'), -30), { desde: '2026-10-27', hasta: '2026-11-26' })
})

caso('validar rango', () => {
  assert.equal(validarRango('2026-11-26', '2026-12-03'), null)
  assert.equal(validarRango('2026-11-26', '2026-11-26'), null)
  assert.match(validarRango('2026-11-31', '2026-12-03') ?? '', /fecha/i)
  assert.match(validarRango('2026-12-03', '2026-11-26') ?? '', /antes/i)
  assert.match(validarRango('2025-01-01', '2026-12-03') ?? '', /año/i)
})

caso('páginas', () => {
  assert.equal(paginas(0, 50), 1)
  assert.equal(paginas(50, 50), 1)
  assert.equal(paginas(51, 50), 2)
})

// ─── Línea de una reserva ─────────────────────────────────────────────────────

caso('nombre de cancha con dos dígitos', () => {
  assert.equal(nombreCancha('2'), 'Cancha 02')
  assert.equal(nombreCancha('Central'), 'Cancha Central')
})

caso('línea de reserva del listado', () => {
  const r = parsearListado({
    total: 1,
    items: [{
      reserva_id: 'r1', cancha_nombre: '2', inicio: '2026-11-26T17:00:00Z', fin: '2026-11-26T18:30:00Z',
      modalidad: 'dobles', origen: 'telefonica', estado: 'confirmada', comentario: 'Traen pelotas',
      jugadores: [{ nombre: 'PÉREZ, JUAN', es_titular: true, dni: '30111222' }, { nombre: 'GÓMEZ, ANA' }],
      total: 40000,
    }],
  })
  assert.equal(r.total, 1)
  const it = r.items[0]
  assert.equal(it.comentario, 'Traen pelotas')
  assert.equal(it.origen, 'telefonica')
  assert.equal(lineaReserva(it), 'Cancha 02 · JUE 26/11 · 14:00–15:30 · PÉREZ, JUAN, GÓMEZ, ANA')
})

caso('listado tolera payload roto', () => {
  assert.deepEqual(parsearListado(null), { total: 0, items: [] })
  assert.deepEqual(parsearListado({ items: [{ sin: 'id' }, 3] }), { total: 0, items: [] })
})

// ─── Canceladas ───────────────────────────────────────────────────────────────

caso('canceladas', () => {
  const r = parsearCanceladas({
    total: 3,
    items: [{
      reserva_id: 'r2', cancha_nombre: '5', inicio: '2026-11-26T13:00:00Z', fin: '2026-11-26T14:00:00Z',
      jugadores: [], cancelacion_motivo: 'Lluvia', cancelado_por_nombre: 'Caro Demaría',
      cancelado_por_tipo: 'staff', cancelacion_anticipacion_min: 180,
    }],
  })
  assert.equal(r.total, 3)
  assert.equal(r.items[0].motivo, 'Lluvia')
  assert.equal(r.items[0].cancelado_por_tipo, 'staff')
  assert.equal(r.items[0].anticipacion_min, 180)
})

// ─── Historial ────────────────────────────────────────────────────────────────

caso('historial de una reserva', () => {
  const h = parsearHistorial({
    reserva: { tipo: 'reserva_web', creada_at: '2026-11-25T12:00:00Z', creada_por_nombre: 'PÉREZ, JUAN' },
    versiones: [
      { version: 1, accion: 'creada', hecho_por_nombre: 'PÉREZ, JUAN', hecho_at: '2026-11-25T12:00:00Z',
        snapshot: { fecha: '2026-11-26', inicio: '14:00:00', fin: '15:00', cancha: '2', modalidad: 'singles',
          estado: 'confirmada', comentario: null, jugadores: [{ nombre: 'PÉREZ, JUAN', cobrado: false }] } },
      { version: 2, accion: 'cancelada', hecho_por_nombre: null, hecho_at: '2026-11-25T13:00:00Z', snapshot: null },
    ],
  })
  assert.ok(h)
  assert.equal(h.tipo, 'reserva_web')
  assert.equal(h.versiones.length, 2)
  assert.equal(h.versiones[0].snapshot?.jugadores[0].nombre, 'PÉREZ, JUAN')
  assert.equal(h.versiones[1].snapshot, null)
  assert.equal(parsearHistorial('x'), null)
})

caso('hora de un snapshot: HH:MM o timestamptz', () => {
  assert.equal(horaSnapshot('14:00:00'), '14:00')
  assert.equal(horaSnapshot('2026-11-26T17:00:00Z'), '14:00')
  assert.equal(horaSnapshot(null), '—')
})

// ─── Reportes ─────────────────────────────────────────────────────────────────

caso('los 7 reportes', () => {
  assert.deepEqual(REPORTES.map(r => r.tipo), [
    'uso_mensual', 'uso_diario', 'uso_hora', 'uso_general', 'uso_tipo', 'ranking_reservas', 'ranking_cancelaciones',
  ])
})

caso('reporte: columnas en orden conocido y métrica para barras', () => {
  const r = parsearReporte({ tipo: 'ranking_reservas', filas: [
    { cumplimiento: 90, nombre: 'PÉREZ, JUAN', reservas: 10, extra: 'x', numero_socio: '123', cancelaciones: 1 },
  ] })
  assert.equal(r.tipo, 'ranking_reservas')
  assert.deepEqual(columnasReporte(r.filas), ['nombre', 'numero_socio', 'reservas', 'cancelaciones', 'cumplimiento', 'extra'])
  assert.equal(metricaReporte('ranking_reservas', r.filas), 'reservas')
  assert.equal(metricaReporte('uso_mensual', [{ mes: '2026-11', porcentaje: 40 }]), 'porcentaje')
  assert.equal(metricaReporte('uso_mensual', [{ mes: '2026-11' }]), null)
  assert.equal(etiquetaColumna('cumplimiento'), '% cumplimiento')
  assert.equal(etiquetaColumna('algo_raro'), 'Algo raro')
  assert.deepEqual(parsearReporte(null), { tipo: '', filas: [] })
})

// ─── Cartelera ────────────────────────────────────────────────────────────────

caso('novedades (array o {items})', () => {
  const n = parsearNovedades([{ id: 'n1', titulo: 'Torneo', texto: 'Inscripción abierta', destacada: true,
    created_at: '2026-11-26T12:00:00Z', enviada_at: null, push_enviados: 0, mails_enviados: 0 }, { titulo: 'sin id' }])
  assert.equal(n.length, 1)
  assert.equal(n[0].destacada, true)
  assert.equal(n[0].enviada_at, null)
  assert.equal(parsearNovedades({ items: [{ id: 'n2', titulo: 'x', texto: 'y' }] }).length, 1)
})

// ─── Horarios ─────────────────────────────────────────────────────────────────

caso('horarios: completa los 7 días con el horario por defecto', () => {
  const h = parsearHorarios([{ dia_semana: 6, hora_desde: '09:00:00', hora_hasta: '22:00:00', activo: true }], '08:00', '22:00')
  assert.equal(h.length, 7)
  assert.deepEqual(h[5], { dia_semana: 6, hora_desde: '09:00', hora_hasta: '22:00', activo: true })
  assert.deepEqual(h[0], { dia_semana: 1, hora_desde: '08:00', hora_hasta: '22:00', activo: true })
})

caso('validar horarios', () => {
  const base = parsearHorarios([], '08:00', '22:00')
  assert.equal(validarHorarios(base), null)
  const mal = base.map(x => x.dia_semana === 7 ? { ...x, hora_hasta: '07:00' } : x)
  assert.match(validarHorarios(mal) ?? '', /domingo/i)
  const cerrado = base.map(x => x.dia_semana === 7 ? { ...x, hora_hasta: 'xx', activo: false } : x)
  assert.equal(validarHorarios(cerrado), null)
})

caso('estado de una novedad (envío cortado se reintenta a los 15 min)', () => {
  const t = Date.parse('2026-11-26T12:00:00Z')
  assert.equal(estadoNovedad({ enviada_at: null, envio_completo: false }, t), 'sin_enviar')
  assert.equal(estadoNovedad({ enviada_at: '2026-11-26T12:00:00Z', envio_completo: true }, t), 'enviada')
  assert.equal(estadoNovedad({ enviada_at: '2026-11-26T11:50:00Z', envio_completo: false }, t), 'enviando')
  assert.equal(estadoNovedad({ enviada_at: '2026-11-26T11:45:00Z', envio_completo: false }, t), 'incompleta')
  assert.equal(parsearNovedades([{ id: 'a', enviada_at: '2026-11-26T12:00:00Z' }])[0].envio_completo, true)
  assert.equal(parsearNovedades([{ id: 'a', enviada_at: '2026-11-26T12:00:00Z', envio_completo: false }])[0].envio_completo, false)
  assert.equal(parsearNovedades([{ id: 'a', enviada_at: null }])[0].envio_completo, false)
})

caso('aviso de exportación truncada', () => {
  assert.equal(avisoExportacion(120, 120, 'reservas'), null)
  assert.equal(avisoExportacion(0, 0, 'reservas'), null)
  assert.match(avisoExportacion(2000, 2345, 'reservas') ?? '', /primeras 2000 de 2345 reservas/)
})

caso('bloques en varias canchas', () => {
  const canchas = [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }]
  assert.deepEqual(canchasDestino([], canchas), [null])
  assert.deepEqual(canchasDestino(['c3', 'c1'], canchas), ['c1', 'c3'])
  assert.deepEqual(canchasDestino(['c1', 'c2', 'c3'], canchas), [null])
  assert.deepEqual(canchasDestino(['zz'], canchas), [null])
})

caso('bloques fijos en varios días: chips, atajos y texto de los días', () => {
  assert.deepEqual(alternarDia([3, 1], 2), [1, 2, 3])
  assert.deepEqual(alternarDia([1, 2, 3], 2), [1, 3])
  assert.deepEqual(alternarDia([], 7), [7])
  assert.deepEqual(alternarDia([1], 9), [1])
  assert.deepEqual(diasAtajo('lun_vie'), [1, 2, 3, 4, 5])
  assert.deepEqual(diasAtajo('todos'), [1, 2, 3, 4, 5, 6, 7])
  assert.equal(atajoActivo([1, 2, 3, 4, 5]), 'lun_vie')
  assert.equal(atajoActivo([7, 6, 5, 4, 3, 2, 1]), 'todos')
  assert.equal(atajoActivo([1, 2, 3]), null)
  assert.equal(atajoActivo([]), null)
  assert.equal(textoDias([1, 2, 3, 4, 5]), 'LUN a VIE')
  assert.equal(textoDias([1, 2, 3, 4, 5, 6, 7]), 'todos los días')
  assert.equal(textoDias([6, 7]), 'SÁB y DOM')
  assert.equal(textoDias([5, 1, 3]), 'LUN, MIÉ y VIE')
  assert.equal(textoDias([2]), 'MAR')
  assert.equal(textoDias([2, 3, 4, 6]), 'MAR, MIÉ, JUE y SÁB')
  assert.equal(textoDias([]), '')
})

caso('bloqueos puntuales en varios días: rango de fechas', () => {
  assert.deepEqual(fechasRango('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
  assert.deepEqual(fechasRango('2026-12-01', '2026-12-01'), ['2026-12-01'])
  assert.deepEqual(fechasRango('2026-12-02', '2026-12-01'), [])
  assert.deepEqual(fechasRango('2026-02-30', '2026-03-02'), [])
  assert.equal(fechasRango('2026-12-01', '2027-01-31').length, 62)
  // A far 'hasta' typed by mistake must not build millions of dates (the summary runs on every keystroke).
  assert.equal(fechasRango('2026-12-01', '9999-12-31').length, MAX_DIAS_BLOQUEO + 1)
  assert.equal(validarRangoBloqueo('2026-12-01', '2026-12-01'), null)
  assert.equal(validarRangoBloqueo('2026-12-01', '2027-01-31'), null)
  assert.equal(validarRangoBloqueo('2026-12-01', '2027-02-01'), 'Elegí un rango de hasta 62 días.')
  assert.equal(validarRangoBloqueo('2026-12-02', '2026-12-01'), 'La fecha "hasta" no puede ser anterior a "desde".')
  assert.equal(validarRangoBloqueo('2026-12-1', '2026-12-01'), 'Revisá las fechas (AAAA-MM-DD).')
  assert.equal(validarRangoBloqueo('2026-12-01', ''), 'Revisá las fechas (AAAA-MM-DD).')
  assert.equal(MAX_DIAS_BLOQUEO, 62)
})

caso('bloques en varios días: resumen de lo que se crea', () => {
  assert.deepEqual(resumenBloquesFijos(['04', '05'], [1, 2, 3, 4, 5]),
    { cantidad: 10, texto: 'Se crean 10 bloques: canchas 04, 05 · LUN a VIE' })
  assert.deepEqual(resumenBloquesFijos(null, [6, 7]), { cantidad: 2, texto: 'Se crean 2 bloques: todas las canchas · SÁB y DOM' })
  assert.deepEqual(resumenBloquesFijos(['03'], [2]), { cantidad: 1, texto: 'Se crea 1 bloque: cancha 03 · MAR' })
  assert.deepEqual(resumenBloquesFijos(['03'], []), { cantidad: 0, texto: 'Elegí al menos un día.' })
  assert.deepEqual(resumenBloqueosPuntuales(['01', '02'], '2026-12-01', '2026-12-08'),
    { cantidad: 16, dias: 8, texto: 'Se crean 16 bloques: 2 canchas × 8 días' })
  assert.deepEqual(resumenBloqueosPuntuales(null, '2026-12-01', '2026-12-03'),
    { cantidad: 3, dias: 3, texto: 'Se crean 3 bloques: todas las canchas × 3 días' })
  assert.deepEqual(resumenBloqueosPuntuales(['05'], '2026-12-01', '2026-12-02'),
    { cantidad: 2, dias: 2, texto: 'Se crean 2 bloques: cancha 05 × 2 días' })
  assert.deepEqual(resumenBloqueosPuntuales(['05'], '2026-12-05', '2026-12-05'),
    { cantidad: 1, dias: 1, texto: 'Se crea 1 bloque: cancha 05 · SÁB 05/12' })
  assert.deepEqual(resumenBloqueosPuntuales(['01', '02'], '2026-12-05', '2026-12-05'),
    { cantidad: 2, dias: 1, texto: 'Se crean 2 bloques: 2 canchas · SÁB 05/12' })
  assert.deepEqual(resumenBloqueosPuntuales(['01'], '2026-12-05', '2026-12-01'), { cantidad: 0, dias: 0, texto: '' })
  assert.equal(pideConfirmarBloqueos(1), false)
  assert.equal(pideConfirmarBloqueos(2), true)
  assert.equal(textoConfirmarBloqueos('Se crean 16 bloques: 2 canchas × 8 días'),
    'Se crean 16 bloques: 2 canchas × 8 días.\n\nLas reservas que pisen se cancelan y se avisa a los jugadores.')
})

caso('bloques en varios días: lo que se manda al servidor', () => {
  const base = { tipo: 'clase', titulo: '  Academia ', hora_desde: '18:00', hora_hasta: '20:00' }
  assert.deepEqual(payloadBloquesFijos(['c1', 'c2'], { ...base, dias: [5, 1, 5], vigente_desde: '2026-12-01', vigente_hasta: '' }), {
    canchas: ['c1', 'c2'], dias_semana: [1, 5], tipo: 'clase', titulo: 'Academia',
    hora_desde: '18:00', hora_hasta: '20:00', vigente_desde: '2026-12-01', vigente_hasta: null,
  })
  assert.equal(payloadBloquesFijos([null], { ...base, dias: [1], vigente_desde: '2026-12-01', vigente_hasta: '2026-12-31' }).canchas, null)
  assert.equal(payloadBloquesFijos([null], { ...base, dias: [1], vigente_desde: '2026-12-01', vigente_hasta: ' 2026-12-31 ' }).vigente_hasta, '2026-12-31')
  assert.deepEqual(payloadBloqueosPuntuales(['c2'], { ...base, desde: '2026-12-01', hasta: '2026-12-08' }), {
    canchas: ['c2'], desde: '2026-12-01', hasta: '2026-12-08', tipo: 'clase', titulo: 'Academia', hora_desde: '18:00', hora_hasta: '20:00',
  })
  assert.equal(payloadBloqueosPuntuales([null], { ...base, desde: '2026-12-01', hasta: '2026-12-01' }).canchas, null)
})

caso('editar bloque desde la grilla: fijo y puntual', () => {
  const base = {
    cancha_id: 'c2', inicio: '2026-11-21T18:00:00.000Z', fin: '2026-11-21T19:30:00.000Z',
    titulo: 'Torneo', mio: false, bloque_id: 'b1',
  }
  // Fijo: día de la semana y vigencia, sin fecha.
  const fijo = { ...base, tipo: 'clase', recurrente: true, dia_semana: 1, vigente_desde: '2026-11-01', vigente_hasta: null }
  assert.equal(modoBloqueItem(fijo), 'fijo')
  assert.deepEqual(bloqueDesdeItem(fijo, '2026-11-23'), {
    id: 'b1', cancha_id: 'c2', tipo: 'clase', titulo: 'Torneo', dia_semana: 1, fecha: null,
    hora_desde: '15:00', hora_hasta: '16:30', vigente_desde: '2026-11-01', vigente_hasta: null,
  })
  // Puntual: la fecha sale del inicio del bloque (hora argentina), no del día que se mira.
  const puntual = { ...base, tipo: 'torneo', recurrente: false, dia_semana: null, vigente_desde: null, vigente_hasta: null }
  assert.equal(modoBloqueItem(puntual), 'puntual')
  const p = bloqueDesdeItem(puntual, '2026-11-25')
  assert.equal(p.id, 'b1')
  assert.equal(p.fecha, '2026-11-21')
  assert.equal(p.tipo, 'torneo')
  assert.equal(p.cancha_id, 'c2')
  assert.equal(p.hora_desde, '15:00')
  assert.equal(p.hora_hasta, '16:30')
  // Bloque de todas las canchas: se edita entero (cancha null).
  assert.equal(bloqueDesdeItem({ ...puntual, bloque_todas: true }, '2026-11-21').cancha_id, null)
  // A type outside the 5 system ones is a manager-defined type (20261205000000): it is kept.
  assert.equal(bloqueDesdeItem({ ...puntual, tipo: 'academia_juan' }, '2026-11-21').tipo, 'academia_juan')
  assert.equal(bloqueDesdeItem({ ...fijo, tipo: 'academia_juan' }, '2026-11-21').tipo, 'academia_juan')
  // Not a block (a reservation type): falls back to each mode's default.
  assert.equal(bloqueDesdeItem({ ...puntual, tipo: 'reserva_web' }, '2026-11-21').tipo, 'no_disponible')
  assert.equal(bloqueDesdeItem({ ...fijo, tipo: 'reserva_web' }, '2026-11-21').tipo, 'clase')
  // Sin título: vacío para que la gestora lo complete.
  assert.equal(bloqueDesdeItem({ ...puntual, titulo: null }, '2026-11-21').titulo, '')
})

// ─── Cambiar horario o cancha (gestora) ───────────────────────────────────────

const reservaCambio = {
  reserva_id: 'r1', cancha_id: 'c1', estado: 'confirmada',
  inicio: '2026-11-21T20:00:00.000Z', fin: '2026-11-21T21:00:00.000Z',
}

caso('cambio de horario: arranca con la fecha, la cancha y el turno actuales', () => {
  assert.deepEqual(cambioInicial(reservaCambio), { fecha: '2026-11-21', cancha_id: 'c1', desde: '17:00', hasta: '18:00' })
})

caso('cambio de horario: valida y arma el turno nuevo', () => {
  const abierto = { desde: '09:00', hasta: '22:00', abierto: true }
  assert.deepEqual(validarCambioHorario({ fecha: '2026-11-21', desde: '9', hasta: '10:30' }, abierto, 30), {
    ok: true, inicio: '2026-11-21T09:00:00-03:00', fin: '2026-11-21T10:30:00-03:00', minutos: 90,
  })
  // Alargar o acortar en pasos de 30: media hora es lo mínimo.
  assert.equal(validarCambioHorario({ fecha: '2026-11-21', desde: '21:30', hasta: '22' }, abierto, 30).ok, true)
  const error = (desde: string, hasta: string, h: typeof abierto | null = abierto) => {
    const r = validarCambioHorario({ fecha: '2026-11-21', desde, hasta }, h, 30)
    return r.ok ? null : r.mensaje
  }
  assert.equal(error('x', '10'), 'Usá horas como 9:00 o 18:30.')
  assert.equal(error('9:15', '10:15'), 'Los turnos van en punto o y media (pasos de 30 minutos).')
  assert.equal(error('10', '10'), 'La hora de fin tiene que ser posterior a la de inicio.')
  assert.equal(error('11', '10'), 'La hora de fin tiene que ser posterior a la de inicio.')
  assert.equal(error('8:30', '9:30'), 'Ese día las canchas abren de 09:00 a 22:00.')
  assert.equal(error('21:30', '22:30'), 'Ese día las canchas abren de 09:00 a 22:00.')
  assert.equal(error('10', '11', { desde: '09:00', hasta: '22:00', abierto: false }), 'Ese día las canchas no abren.')
  // Sin horario del día (todavía cargando o el servidor no lo mandó): sólo valida la grilla.
  assert.equal(error('7', '8', null), null)
  assert.equal(validarCambioHorario({ fecha: '21/11', desde: '9', hasta: '10' }, abierto, 30).ok, false)
})

caso('cambio de horario: detecta si cambió algo (sólo la cancha cuenta)', () => {
  const r = { inicio: '2026-11-21T17:00:00-03:00', fin: '2026-11-21T18:00:00-03:00' }
  assert.equal(hayCambioHorario(reservaCambio, 'c1', r.inicio, r.fin), false)
  assert.equal(hayCambioHorario(reservaCambio, 'c2', r.inicio, r.fin), true)
  assert.equal(hayCambioHorario(reservaCambio, 'c1', r.inicio, '2026-11-21T18:30:00-03:00'), true)
})

caso('cambio de horario: canchas ocupadas en el turno nuevo (sin contar la misma reserva)', () => {
  const items = [
    reservaCambio,
    { reserva_id: 'r2', cancha_id: 'c2', estado: 'confirmada', inicio: '2026-11-21T20:30:00.000Z', fin: '2026-11-21T21:30:00.000Z' },
    { reserva_id: 'r3', cancha_id: 'c3', estado: 'cancelada', inicio: '2026-11-21T20:00:00.000Z', fin: '2026-11-21T21:00:00.000Z' },
    { reserva_id: null, cancha_id: 'c4', estado: null, inicio: '2026-11-21T21:00:00.000Z', fin: '2026-11-21T22:00:00.000Z' },
  ]
  const ocupadas = canchasOcupadasCambio(items, 'r1', '2026-11-21T17:00:00-03:00', '2026-11-21T18:00:00-03:00')
  assert.deepEqual([...ocupadas].sort(), ['c2'])
  // Bloque de todas las canchas: ocupa todas (marca '*').
  const todas = canchasOcupadasCambio([{ reserva_id: null, cancha_id: null, estado: null,
    inicio: '2026-11-21T20:00:00.000Z', fin: '2026-11-21T20:30:00.000Z' }], 'r1', '2026-11-21T17:00:00-03:00', '2026-11-21T18:00:00-03:00')
  assert.equal(todas.has('*'), true)
})

caso('cambio de horario: mensajes de error para la gestora', () => {
  const pg = (codigo: string, details?: string) => ({ code: 'P0001', message: codigo, details })
  assert.equal(mensajeCambioHorario(pg('reserva_no_editable'), 'x'),
    'Esta reserva ya no se puede mover: está cancelada, vencida o el turno ya terminó.')
  assert.equal(mensajeCambioHorario(pg('jugador_ocupado', 'Pérez Juan'), 'x'), 'Pérez Juan ya tiene otro turno a esa hora.')
  assert.equal(mensajeCambioHorario(pg('jugador_ocupado'), 'x'), 'Uno de los jugadores ya tiene otro turno a esa hora.')
  assert.equal(mensajeCambioHorario(pg('turno_ocupado'), 'x'), 'Ese horario ya está ocupado. Elegí otro.')
  assert.equal(mensajeCambioHorario(pg('bloqueado'), 'x'), 'La cancha no está disponible en ese horario.')
  assert.equal(mensajeCambioHorario(null, 'x'), 'x')
})

caso('WhatsApp para comprobantes: dígitos con código de país; vacío = sin botón', () => {
  assert.deepEqual(validarWhatsapp(''), { ok: true, valor: null })
  assert.deepEqual(validarWhatsapp('   '), { ok: true, valor: null })
  assert.deepEqual(validarWhatsapp('5492494123456'), { ok: true, valor: '5492494123456' })
  assert.deepEqual(validarWhatsapp('+54 9 2494 12-3456'), { ok: true, valor: '5492494123456' })
  const malo = validarWhatsapp('2494123')
  assert.equal(malo.ok, false)
  assert.equal(!malo.ok && malo.mensaje, 'El WhatsApp va con código de país y sólo números, ej. 5492494123456.')
  assert.equal(validarWhatsapp('54 9 abc').ok, false)
  assert.equal(validarWhatsapp('1234567890123456').ok, false)
})

caso('confirmar comprobante por WhatsApp: esperando comprobante y sin uno subido para revisar', () => {
  assert.equal(puedeConfirmarPorWhatsapp({ estado: 'pendiente_comprobante', comprobante_estado: null }), true)
  assert.equal(puedeConfirmarPorWhatsapp({ estado: 'pendiente_comprobante', comprobante_estado: 'rechazado' }), true)
  assert.equal(puedeConfirmarPorWhatsapp({ estado: 'pendiente_comprobante', comprobante_estado: 'pendiente' }), false)
  assert.equal(puedeConfirmarPorWhatsapp({ estado: 'pendiente_comprobante', comprobante_estado: 'aprobado' }), false)
  assert.equal(puedeConfirmarPorWhatsapp({ estado: 'confirmada', comprobante_estado: null }), false)
  assert.equal(puedeConfirmarPorWhatsapp({ estado: null, comprobante_estado: null }), false)
})

caso('borrar bloque fijo: elegir este día, este y los siguientes o todos (con la fecha del ítem)', () => {
  // Sábado 2026-11-21 18:00 en Argentina.
  const base = { titulo: 'Clase', inicio: '2026-11-21T21:00:00.000Z' }
  const d = dialogoBorrarBloque({ ...base, recurrente: true, bloque_todas: false }, 'Clase')
  assert.equal(d.serie, true)
  assert.equal(d.fecha, '2026-11-21')
  assert.deepEqual(d.opciones.map(o => o.alcance), ['dia', 'siguientes', 'todos'])
  assert.deepEqual(d.opciones.map(o => o.texto), ['SÓLO ESTE DÍA (SÁB 21/11)', 'ESTE Y LOS SIGUIENTES', 'TODOS LOS DÍAS'])
  assert.equal(d.texto,
    '"Clase" se repite todas las semanas. ¿Qué querés borrar? Se borra sólo en esta cancha: si el bloque está en otras canchas, ahí sigue.')
  const todas = dialogoBorrarBloque({ ...base, recurrente: true, bloque_todas: true }, 'Clase')
  assert.equal(todas.texto, '"Clase" se repite todas las semanas. ¿Qué querés borrar? Es de todas las canchas: se borra en todas.')
  // Sin título usa la etiqueta del tipo.
  assert.ok(dialogoBorrarBloque({ ...base, titulo: null, recurrente: true }, 'Entrenamiento').texto.startsWith('"Entrenamiento" se repite'))
  // Cerca de la medianoche la fecha es la de Argentina, no la UTC.
  assert.equal(dialogoBorrarBloque({ ...base, inicio: '2026-11-22T02:30:00.000Z', recurrente: true }, 'x').fecha, '2026-11-21')
})

caso('borrar bloque puntual: una sola confirmación, sin opciones', () => {
  const d = dialogoBorrarBloque({ titulo: 'Lluvia', inicio: '2026-11-21T21:00:00.000Z', recurrente: false }, 'No disponible')
  assert.equal(d.serie, false)
  assert.deepEqual(d.opciones, [])
  assert.equal(d.texto, 'Se borra "Lluvia". ¿Confirmás?')
})

console.log(`tenisGestion.check.ts: ${casos} casos OK`)
