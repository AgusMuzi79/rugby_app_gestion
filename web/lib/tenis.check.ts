// Self-contained check for tenis.ts (the repo has no test runner).
//   npx --yes tsx web/lib/tenis.check.ts
// Exits with a non-zero code if anything fails.

import assert from 'node:assert/strict'
import {
  AVISO_SANCIONES, textoAvisoSanciones, normalizarDni, validarEmail, validarTitular, validarJugadores, jugadoresRequeridos,
  formatearPrecio, resumenPrecios, fechasReservables, hoyArgentina, horaArgentina,
  inicioIso, turnosDesdeLibres, vencimientoComprobante, formatearFechaHora, validarComprobante,
  mensajeTenis, mensajeRespuesta, pantallaConfirmar, jugadoresPayload, CODIGOS_TENIS, CONFIG_DEFAULT,
  configDesde, resultadoInvitados, mensajeFalloInvitados,
  horariosDisponibles, franjaDeHora, horariosPorFranja, etiquetaDia, diaCorto, duracionTexto, faltaParaReservar,
  COMENTARIO_MAX, validarComentario, horarioDesde, textoHorario,
  type JugadorForm,
} from './tenis'
import {
  CALOR_TENIS, COLOR_RESERVA, PALETA_BLOQUE, TIPOS_BLOQUE_DEFECTO, claveCelda, configDelDia, diasDeVista, diasVista,
  esAccionDesconocida, esDiaReservable, estiloItem, fechaLarga, filasGrilla, iniciosPorCelda, itemsPorCancha, leyendaTenis,
  lineaAhora, nivelCalor, paginar, parsearItems, parsearSemana, parsearTiposBloque, posicionItem, reservasPorCancha,
  textoDisponibles, textoItem, vecinosDia,
} from './tenis'
import { linkWhatsapp, mensajeWhatsappComprobante, normalizarWhatsapp } from './tenis'
import { avisoDiaInvitado, notaVentanaInvitado, textoAnticipacionInvitado } from './tenis'

let casos = 0
function caso(nombre: string, fn: () => void) {
  fn()
  casos++
  console.log(`ok   - ${nombre}`)
}

caso('DNI: strips dots and spaces, accepts 7 or 8 digits (same as tenis-invitados)', () => {
  assert.equal(normalizarDni('30.123.456'), '30123456')
  assert.equal(normalizarDni(' 7 110 123 '), '7110123')
  assert.equal(normalizarDni('123456'), null)
  assert.equal(normalizarDni('123456789'), null)
  assert.equal(normalizarDni('30a123456'), null)
  assert.equal(normalizarDni(''), null)
})

caso('email: basic shape, trimmed', () => {
  assert.equal(validarEmail(' ana@mail.com '), true)
  assert.equal(validarEmail('ana@mail'), false)
  assert.equal(validarEmail('ana mail.com'), false)
  assert.equal(validarEmail(''), false)
})

caso('titular: every field is required and reported by field', () => {
  assert.deepEqual(validarTitular({ dni: '30123456', nombre: 'Ana', apellido: 'Pérez', email: 'a@b.co' }), {})
  const e = validarTitular({ dni: '12', nombre: ' ', apellido: '', email: 'x' })
  assert.deepEqual(Object.keys(e).sort(), ['apellido', 'dni', 'email', 'nombre'])
})

caso('players: singles needs 1, doubles needs 3', () => {
  assert.equal(jugadoresRequeridos('singles'), 1)
  assert.equal(jugadoresRequeridos('dobles'), 3)
})

caso('players: member needs DNI only, guest needs DNI + name + surname, no repeated DNI', () => {
  const socio: JugadorForm = { tipo: 'socio', dni: '20111222', nombre: '', apellido: '' }
  const invitado: JugadorForm = { tipo: 'invitado', dni: '20333444', nombre: 'Juan', apellido: 'Gómez' }
  assert.deepEqual(validarJugadores([socio], '30123456'), [{}])
  assert.deepEqual(validarJugadores([invitado], '30123456'), [{}])
  const [e1] = validarJugadores([{ tipo: 'invitado', dni: '20333444', nombre: '', apellido: '' }], '30123456')
  assert.deepEqual(Object.keys(e1).sort(), ['apellido', 'nombre'])
  const [e2] = validarJugadores([{ ...socio, dni: '30.123.456' }], '30123456')
  assert.ok(e2.dni)
  const errs = validarJugadores([socio, { ...invitado, dni: '20111222' }, invitado], '30123456')
  assert.ok(errs[1].dni)
})

caso('reservar payload: players are exactly {dni, nombre?, apellido?} (no tipo)', () => {
  assert.deepEqual(jugadoresPayload([
    { tipo: 'socio', dni: '20.111.222', nombre: 'ignorado', apellido: 'x' },
    { tipo: 'invitado', dni: '20333444', nombre: ' Juan ', apellido: 'Gómez ' },
  ]), [
    { dni: '20111222' },
    { dni: '20333444', nombre: 'Juan', apellido: 'Gómez' },
  ])
})

caso('price: $ with thousands dot', () => {
  assert.equal(formatearPrecio(16000), '$16.000')
  assert.equal(formatearPrecio(0), '$0')
})

caso('price summary: titular and guests pay non-member price, members are pending', () => {
  const r = resumenPrecios('singles', [{ tipo: 'invitado', dni: '1', nombre: 'Juan', apellido: 'Gómez' }], CONFIG_DEFAULT)
  assert.deepEqual(r.lineas.map(l => l.precio), [16000, 16000])
  assert.equal(r.total, 32000)
  assert.equal(r.hayPendientes, false)
  const d = resumenPrecios('dobles', [
    { tipo: 'socio', dni: '2', nombre: '', apellido: '' },
    { tipo: 'invitado', dni: '3', nombre: 'Eva', apellido: 'Ruiz' },
    { tipo: 'invitado', dni: '4', nombre: 'Leo', apellido: 'Sosa' },
  ], CONFIG_DEFAULT)
  assert.deepEqual(d.lineas.map(l => l.precio), [18000, null, 18000, 18000])
  assert.equal(d.total, 54000)
  assert.equal(d.hayPendientes, true)
})

caso('dates: today plus two days in Argentina, across month end', () => {
  // 2026-11-30 23:30 in Argentina = 2026-12-01 02:30 UTC
  const ahora = new Date('2026-12-01T02:30:00Z')
  assert.equal(hoyArgentina(ahora), '2026-11-30')
  assert.deepEqual(fechasReservables(ahora, 2), ['2026-11-30', '2026-12-01', '2026-12-02'])
})

caso('dates: follow the server anticipacion_dias; bad values fall back to safe ones', () => {
  const ahora = new Date('2026-11-21T15:00:00Z')
  assert.deepEqual(fechasReservables(ahora, configDesde({ anticipacion_dias: 4 }).anticipacion_dias),
    ['2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25'])
  assert.deepEqual(fechasReservables(ahora, 0), ['2026-11-21'])
  assert.deepEqual(fechasReservables(ahora, -3), ['2026-11-21'])
  assert.deepEqual(fechasReservables(ahora, Number.NaN), ['2026-11-21', '2026-11-22', '2026-11-23'])
  // A page left open past midnight offers the new day first, never yesterday.
  assert.equal(fechasReservables(new Date('2026-11-22T03:01:00Z'), 2)[0], '2026-11-22')
})

caso('config: server values win, Postgres times are trimmed, bad numbers keep defaults', () => {
  assert.deepEqual(configDesde(null), CONFIG_DEFAULT)
  const c = configDesde({ hora_desde: '09:00:00', hora_hasta: '21:30:00', anticipacion_dias: 3, alias_pago: 'otro.alias' })
  assert.equal(c.hora_desde, '09:00')
  assert.equal(c.hora_hasta, '21:30')
  assert.equal(c.anticipacion_dias, 3)
  assert.equal(c.alias_pago, 'otro.alias')
  assert.equal(c.singles_min, 60)
  const raro = configDesde({ anticipacion_dias: '5', singles_min: 'x', hold_min: null } as unknown as Partial<typeof CONFIG_DEFAULT>)
  assert.equal(raro.anticipacion_dias, 5)
  assert.equal(raro.singles_min, 60)
  assert.equal(raro.hold_min, 15)
})

caso('API: ok bodies pass through; business and real errors become Spanish copy with the code', () => {
  const ok = resultadoInvitados<{ reserva_id: string }>(200, JSON.stringify({ reserva_id: 'r1' }))
  assert.equal(ok.ok, true)
  assert.equal(ok.ok && ok.data.reserva_id, 'r1')
  const negocio = resultadoInvitados(200, JSON.stringify({ ok: false, codigo: 'hueco_invalido', motivo: 'x' }))
  assert.equal(negocio.ok, false)
  assert.equal(!negocio.ok && negocio.codigo, 'hueco_invalido')
  assert.match(!negocio.ok ? negocio.error : '', /media hora libre/)
  const conDni = resultadoInvitados(200, JSON.stringify({ ok: false, codigo: 'jugador_sin_nombre', dni: '30111777' }))
  assert.equal(!conDni.ok && conDni.data?.dni, '30111777')
  const real = resultadoInvitados(500, JSON.stringify({ error: 'Error interno' }))
  assert.equal(!real.ok && real.error, 'Error interno')
  const html = resultadoInvitados(502, '<html>Bad gateway</html>')
  assert.equal(html.ok, false)
  assert.match(!html.ok ? html.error : '', /502/)
  assert.match(mensajeFalloInvitados(true), /tardó/)
  assert.match(mensajeFalloInvitados(false), /conexión/)
})

caso('times: Argentina wall clock from an ISO instant', () => {
  assert.equal(horaArgentina('2026-11-21T21:00:00Z'), '18:00')
  assert.equal(inicioIso('2026-11-21', '18:00'), '2026-11-21T18:00:00-03:00')
})

caso('free slots: grouped per court from the function `libres`, in court order, unknown courts dropped', () => {
  const canchas = [{ id: 'c1', nombre: '01' }, { id: 'c2', nombre: '02' }]
  const libres = [
    { cancha_id: 'c2', inicio: '2026-11-21T11:00:00.000Z', hora: '08:00', hora_real: '08:05' },
    { cancha_id: 'c1', inicio: '2026-11-21T13:00:00.000Z', hora: '10:00', hora_real: '10:05' },
    { cancha_id: 'c1', inicio: '2026-11-21T11:00:00.000Z', hora: '08:00', hora_real: '08:05' },
    { cancha_id: 'otra', inicio: '2026-11-21T11:00:00.000Z', hora: '08:00', hora_real: '08:05' },
    { basura: true },
  ]
  const r = turnosDesdeLibres(canchas, libres)
  assert.deepEqual(r.map(c => c.cancha.id), ['c1', 'c2'])
  assert.deepEqual(r[0].turnos.map(t => t.hora), ['08:00', '10:00'])
  assert.deepEqual(r[0].turnos[0], { hora: '08:00', empieza: '08:05', inicio: '2026-11-21T11:00:00.000Z' })
  assert.deepEqual(r[1].turnos.map(t => t.empieza), ['08:05'])
  assert.deepEqual(turnosDesdeLibres(canchas, undefined).map(c => c.turnos.length), [0, 0])
})

caso('time slots: one list of free start times, deduplicated across courts, with the courts free at each', () => {
  const canchas = [{ id: 'c1', nombre: '01' }, { id: 'c2', nombre: '02' }, { id: 'c3', nombre: '03' }]
  const libres = {
    singles: [
      { cancha_id: 'c3', inicio: '2026-11-26T21:00:00.000Z', hora: '18:00', hora_real: '18:05' },
      { cancha_id: 'c1', inicio: '2026-11-26T21:00:00.000Z', hora: '18:00', hora_real: '18:05' },
      { cancha_id: 'c2', inicio: '2026-11-26T11:00:00.000Z', hora: '08:00', hora_real: '08:05' },
      { cancha_id: 'otra', inicio: '2026-11-26T12:00:00.000Z', hora: '09:00', hora_real: '09:05' },
      { cancha_id: 'c1', inicio: '2026-11-26T16:30:00.000Z', hora: '13:30' },
      { basura: true },
    ],
    dobles: [{ cancha_id: 'c2', inicio: '2026-11-26T22:00:00.000Z', hora: '19:00', hora_real: '19:05' }],
  }
  const s = horariosDisponibles(canchas, libres, 'singles')
  assert.deepEqual(s.map(h => h.hora), ['08:00', '13:30', '18:00'])
  assert.deepEqual(s[2], {
    hora: '18:00', horaReal: '18:05', inicio: '2026-11-26T21:00:00.000Z', franja: 'noche',
    canchas: [{ id: 'c1', nombre: '01' }, { id: 'c3', nombre: '03' }],
  })
  assert.equal(s[1].horaReal, '13:30') // no hora_real → the booked time
  assert.deepEqual(horariosDisponibles(canchas, libres, 'dobles').map(h => [h.horaReal, h.canchas.length]), [['19:05', 1]])
  assert.deepEqual(horariosDisponibles(canchas, undefined, 'singles'), [])
  assert.deepEqual(horariosDisponibles(canchas, { singles: 'x' }, 'singles'), [])
})

caso('time bands: morning before 12, afternoon 12 to 18, night from 18; empty bands are dropped', () => {
  assert.equal(franjaDeHora('08:00'), 'manana')
  assert.equal(franjaDeHora('11:30'), 'manana')
  assert.equal(franjaDeHora('12:00'), 'tarde')
  assert.equal(franjaDeHora('17:30'), 'tarde')
  assert.equal(franjaDeHora('18:00'), 'noche')
  assert.equal(franjaDeHora('21:30'), 'noche')
  const canchas = [{ id: 'c1', nombre: '01' }]
  const h = horariosDisponibles(canchas, { singles: [
    { cancha_id: 'c1', inicio: '2026-11-26T22:00:00.000Z', hora: '19:00', hora_real: '19:05' },
    { cancha_id: 'c1', inicio: '2026-11-26T11:00:00.000Z', hora: '08:00', hora_real: '08:05' },
  ] }, 'singles')
  const g = horariosPorFranja(h)
  assert.deepEqual(g.map(x => [x.franja, x.titulo, x.horarios.length]), [['manana', 'Mañana', 1], ['noche', 'Noche', 1]])
})

caso('day labels: today and tomorrow are named, the rest show short weekday and day', () => {
  assert.equal(diaCorto('2026-11-25'), 'mié 25')
  assert.equal(diaCorto('2026-11-29'), 'dom 29')
  assert.equal(etiquetaDia('2026-11-25', '2026-11-25'), 'Hoy · mié 25')
  assert.equal(etiquetaDia('2026-11-26', '2026-11-25'), 'Mañana · jue 26')
  assert.equal(etiquetaDia('2026-11-27', '2026-11-25'), 'vie 27')
  assert.equal(etiquetaDia('2026-12-01', '2026-11-30'), 'Mañana · mar 01')
})

caso('durations: whole hours and hours with minutes', () => {
  assert.equal(duracionTexto(60), '1 h')
  assert.equal(duracionTexto(90), '1 h 30')
  assert.equal(duracionTexto(120), '2 h')
  assert.equal(duracionTexto(45), '45 min')
})

caso('booking bar: says the first thing still missing, in page order', () => {
  const base = { hayHorario: true, hayCancha: true, modalidad: 'singles' as const, erroresTitular: {}, erroresJugadores: [{}] }
  assert.equal(faltaParaReservar(base), null)
  assert.deepEqual(faltaParaReservar({ ...base, hayHorario: false, hayCancha: false, erroresTitular: { dni: 'x' } }),
    { paso: 'horario', mensaje: 'Elegí un horario' })
  assert.deepEqual(faltaParaReservar({ ...base, hayCancha: false }), { paso: 'cancha', mensaje: 'Elegí una cancha' })
  assert.deepEqual(faltaParaReservar({ ...base, erroresTitular: { email: 'x' }, erroresJugadores: [{ dni: 'x' }] }),
    { paso: 'titular', mensaje: 'Completá tus datos' })
  assert.deepEqual(faltaParaReservar({ ...base, erroresJugadores: [{ dni: 'x' }] }),
    { paso: 'jugadores', mensaje: 'Completá los datos de tu rival' })
  assert.deepEqual(faltaParaReservar({ ...base, modalidad: 'dobles', erroresJugadores: [{}, {}, { nombre: 'x' }] }),
    { paso: 'jugadores', mensaje: 'Completá los datos de los otros jugadores' })
})

caso('receipt deadline: 3 h before the turn, formatted in Argentina', () => {
  assert.equal(vencimientoComprobante('2026-11-21T21:00:00Z', 3), '2026-11-21T18:00:00.000Z')
  assert.equal(formatearFechaHora('2026-11-21T18:00:00.000Z'), 'sábado 21/11 15:00')
})

caso('receipt file: jpg/png/pdf up to 5 MB', () => {
  assert.equal(validarComprobante({ type: 'image/jpeg', size: 1000 }), null)
  assert.equal(validarComprobante({ type: 'application/pdf', size: 5 * 1024 * 1024 }), null)
  assert.ok(validarComprobante({ type: 'image/gif', size: 1000 }))
  assert.ok(validarComprobante({ type: 'image/png', size: 5 * 1024 * 1024 + 1 }))
})

// Codes the guest flow can get from tenis-invitados (DB codes it passes through + its own).
const CODIGOS_WEB = [
  'parametros', 'modalidad_invalida', 'cancha_inexistente', 'cancha_inactiva', 'horario_invalido',
  'fuera_de_horario', 'pasado', 'anticipacion', 'bloqueado', 'turno_ocupado', 'limite_dia', 'limite_activas',
  'cantidad_jugadores', 'jugadores_duplicados', 'jugador_ocupado', 'socio_no_encontrado', 'dni_invalido',
  'invitado_incompleto', 'email_invalido', 'titular_suspendido', 'jugador_no_habilitado', 'titular_es_socio',
  'plazo_invitado', 'estado_invalido', 'token_invalido', 'hold_vencido', 'reserva_cancelada',
  'comprobante_vencido', 'path_invalido', 'hueco_invalido',
  'limitado', 'jugador_sin_nombre', 'comprobante_invalido', 'comprobante_no_subido', 'comentario_largo',
  'turno_seguido', 'fuera_de_anticipacion_invitado',
]

caso('back-to-back turn: the name in detalle when the function sends it, generic otherwise', () => {
  assert.equal(mensajeRespuesta({ ok: false, codigo: 'turno_seguido', detalle: 'Gui Dni' }).mensaje,
    'Gui Dni ya juega en un turno pegado a este. No se pueden jugar dos turnos seguidos.')
  assert.equal(mensajeRespuesta({ ok: false, codigo: 'turno_seguido', motivo: 'x' }).mensaje,
    'Uno de los jugadores ya juega en un turno pegado a este. No se pueden jugar dos turnos seguidos.')
})

caso('comment: optional, up to 280 characters after trimming', () => {
  assert.equal(COMENTARIO_MAX, 280)
  assert.equal(validarComentario(''), undefined)
  assert.equal(validarComentario('   '), undefined)
  assert.equal(validarComentario('  ' + 'a'.repeat(280) + '  '), undefined)
  assert.match(validarComentario('a'.repeat(281)) ?? '', /280/)
})

caso('opening hours of the day: read from `disponibilidad.horario`; null = closed, missing = unknown', () => {
  assert.deepEqual(horarioDesde({ desde: '10:00:00', hasta: '17:00' }), { desde: '10:00', hasta: '17:00' })
  assert.equal(horarioDesde(null), null)
  assert.equal(horarioDesde({ desde: '10:00', hasta: '17:00', abierto: false }), null)
  assert.deepEqual(horarioDesde({ desde: '10:00', hasta: '17:00', abierto: true }), { desde: '10:00', hasta: '17:00' })
  assert.equal(horarioDesde(undefined), undefined)
  assert.equal(horarioDesde({ desde: 'x', hasta: '17:00' }), undefined)
  assert.equal(textoHorario({ desde: '10:00', hasta: '17:00' }), 'de 10 a 17 h')
  assert.equal(textoHorario({ desde: '08:30', hasta: '22:00' }), 'de 8:30 a 22 h')
})

caso('error codes: every code the function can return has its own Spanish copy', () => {
  const generico = mensajeTenis('codigo_que_no_existe')
  for (const c of CODIGOS_WEB) {
    assert.ok(CODIGOS_TENIS.includes(c), c)
    assert.notEqual(mensajeTenis(c), generico, c)
  }
  assert.match(mensajeTenis('token_invalido'), /enlace/i)
  assert.match(mensajeTenis('hueco_invalido'), /media hora libre/)
  assert.equal(mensajeTenis('Algo pasó'), 'Algo pasó')
  assert.match(mensajeTenis(undefined), /Probá de nuevo/)
})

caso('function answers: the code is read from `codigo`; unknown codes fall back to the function motivo', () => {
  assert.equal(mensajeRespuesta({ ok: false, codigo: 'turno_ocupado', motivo: 'x' }).codigo, 'turno_ocupado')
  assert.match(mensajeRespuesta({ ok: false, codigo: 'turno_ocupado', motivo: 'x' }).mensaje, /turno/i)
  assert.equal(mensajeRespuesta({ ok: false, codigo: 'nuevo_codigo', motivo: 'Texto de la función.' }).mensaje, 'Texto de la función.')
  assert.equal(mensajeRespuesta({ error: 'Error interno' }).codigo, undefined)
  assert.equal(mensajeRespuesta({ error: 'Error interno' }).mensaje, 'Error interno')
})

caso('confirm page: which screen each code shows', () => {
  assert.equal(pantallaConfirmar('token_invalido'), 'invalido')
  assert.equal(pantallaConfirmar('hold_vencido'), 'vencido')
  assert.equal(pantallaConfirmar('reserva_cancelada'), 'vencido')
  assert.equal(pantallaConfirmar('comprobante_vencido'), 'vencido')
  assert.equal(pantallaConfirmar('estado_invalido'), 'vencido')
  assert.equal(pantallaConfirmar(undefined), 'error')
  assert.equal(pantallaConfirmar('parametros'), 'error')
})

caso('AVISO_SANCIONES: warns about sanctions, suspension and that the holder pays', () => {
  assert.equal(AVISO_SANCIONES.titulo, 'Antes de confirmar')
  assert.match(AVISO_SANCIONES.texto, /sanciones/)
  assert.match(AVISO_SANCIONES.texto, /suspendido/)
  assert.match(AVISO_SANCIONES.texto, /titular/)
})

caso('sanciones_desde: before the date the warning adds when sanctions start and the QR reminder', () => {
  assert.equal(CONFIG_DEFAULT.sanciones_desde, '2027-03-01')
  assert.equal(configDesde({ sanciones_desde: '2027-04-10' }).sanciones_desde, '2027-04-10')
  assert.equal(configDesde({ sanciones_desde: '2027-02-30' }).sanciones_desde, '2027-03-01')
  assert.equal(configDesde({ sanciones_desde: 5 } as never).sanciones_desde, '2027-03-01')
  const linea = ' Las sanciones por no presentarse empiezan a aplicarse desde el 1 de marzo de 2027. ' +
    'Al llegar, pedile al canchero que te escanee el QR.'
  assert.equal(textoAvisoSanciones('2027-03-01', '2027-01-15'), AVISO_SANCIONES.texto + linea)
  assert.equal(textoAvisoSanciones('2027-03-01', '2027-02-28'), AVISO_SANCIONES.texto + linea)
  // From the date on (or without a valid date), the static text.
  assert.equal(textoAvisoSanciones('2027-03-01', '2027-03-01'), AVISO_SANCIONES.texto)
  assert.equal(textoAvisoSanciones(null, '2027-01-15'), AVISO_SANCIONES.texto)
  assert.equal(textoAvisoSanciones(undefined, '2027-01-15'), AVISO_SANCIONES.texto)
  assert.equal(textoAvisoSanciones('basura', '2027-01-15'), AVISO_SANCIONES.texto)
  assert.match(textoAvisoSanciones('2027-12-05', '2027-06-01'), /desde el 5 de diciembre de 2027\./)
})

// ---------- grid and week like the member view (P16) ----------

caso('grid palette: same hex as the app (reservations, system and manager block colors, heat)', () => {
  assert.deepEqual(COLOR_RESERVA, { fondo: '#10577D', texto: '#FFFFFF' })
  assert.deepEqual(PALETA_BLOQUE.coral, { fondo: '#F06B3A', texto: '#15110A' })
  assert.deepEqual(PALETA_BLOQUE.verde, { fondo: '#499A6B', texto: '#15110A' })
  assert.deepEqual(PALETA_BLOQUE.arena, { fondo: '#F5D580', texto: '#15110A' })
  assert.deepEqual(PALETA_BLOQUE.perla, { fondo: '#BABFC2', texto: '#15110A' })
  assert.deepEqual(PALETA_BLOQUE.hielo, { fondo: '#ACD2E7', texto: '#15110A' })
  assert.deepEqual(Object.keys(PALETA_BLOQUE).slice(5), [
    'azul', 'violeta', 'rosa', 'naranja', 'celeste', 'verde_agua', 'marron', 'gris', 'lila', 'amarillo',
  ])
  assert.deepEqual(PALETA_BLOQUE.violeta, { fondo: '#7B4FB8', texto: '#FFFFFF' })
  assert.deepEqual(CALOR_TENIS.alto, { fondo: '#1F7A3D', texto: '#FFFFFF' })
  assert.deepEqual(CALOR_TENIS.completo, { fondo: '#7A1F1F', texto: '#FFFFFF' })
})

caso('grid items: only time, court, type and title; never names, DNI or ids', () => {
  const items = parsearItems([
    { cancha_id: 'c1', inicio: '2026-12-02T12:00:00Z', fin: '2026-12-02T13:00:00Z', tipo: 'reserva', titulo: 'Reservado',
      jugadores: [{ nombre: 'PÉREZ, ANA', dni: '30123456' }], reserva_id: 'r1', recurrente: false },
    { cancha_id: 'c2', inicio: '2026-12-02T12:00:00Z', fin: '2026-12-02T13:30:00Z', tipo: 'escuelita', titulo: null, recurrente: true },
    { cancha_id: 'c2', inicio: 'x' },
    null,
  ])
  assert.deepEqual(items, [
    { cancha_id: 'c1', inicio: '2026-12-02T12:00:00Z', fin: '2026-12-02T13:00:00Z', tipo: 'reserva', titulo: 'Reservado', recurrente: false },
    { cancha_id: 'c2', inicio: '2026-12-02T12:00:00Z', fin: '2026-12-02T13:30:00Z', tipo: 'escuelita', titulo: null, recurrente: true },
  ])
  assert.equal(JSON.stringify(items).includes('PÉREZ'), false)
  // A reservation shows "Reservado" even if a title slipped through.
  assert.equal(textoItem({ ...items[0], titulo: 'PÉREZ, ANA' }, TIPOS_BLOQUE_DEFECTO), 'Reservado')
  // Older function: no `items`, only `ocupados` (no type).
  assert.deepEqual(parsearItems(undefined, [{ cancha_id: 'c1', inicio: '2026-12-02T12:00:00Z', fin: '2026-12-02T13:00:00Z' }]), [
    { cancha_id: 'c1', inicio: '2026-12-02T12:00:00Z', fin: '2026-12-02T13:00:00Z', tipo: 'ocupado', titulo: null, recurrente: false },
  ])
})

caso('grid styles: block type color and name from config.tipos_bloque, title wins in the block', () => {
  const tipos = parsearTiposBloque([
    { clave: 'torneo', nombre: 'Torneo', color: 'coral', activo: true, orden: 1 },
    { clave: 'escuelita', nombre: 'Escuelita', color: 'violeta', activo: true, orden: 6 },
    { clave: 'viejo', nombre: 'Viejo', color: 'gris', activo: false, orden: 7 },
  ])!
  const bloque = { cancha_id: 'c2', inicio: 'a', fin: 'b', tipo: 'escuelita', titulo: null, recurrente: true }
  assert.deepEqual(estiloItem(bloque, tipos), { fondo: '#7B4FB8', texto: '#FFFFFF', etiqueta: 'Escuelita' })
  assert.equal(textoItem(bloque, tipos), 'Escuelita')
  assert.equal(textoItem({ ...bloque, tipo: 'no_disponible', titulo: 'Lluvia' }, tipos), 'Lluvia')
  // Unknown type (or older server): grey "No disponible".
  assert.deepEqual(estiloItem({ ...bloque, tipo: 'raro' }, tipos), { ...PALETA_BLOQUE.perla, etiqueta: 'No disponible' })
  assert.deepEqual(estiloItem({ ...bloque, tipo: 'reserva' }, tipos), { ...COLOR_RESERVA, etiqueta: 'Reservado' })
  assert.deepEqual(estiloItem({ ...bloque, tipo: 'ocupado' }, tipos), { ...PALETA_BLOQUE.perla, etiqueta: 'Ocupado' })
  // Legend: reservations then the active types in order.
  assert.deepEqual(leyendaTenis(tipos).map(l => l.etiqueta), ['Reservado', 'Torneo', 'Escuelita'])
  assert.deepEqual(leyendaTenis(TIPOS_BLOQUE_DEFECTO).map(l => l.etiqueta),
    ['Reservado', 'Torneo', 'Clase / Escuelita', 'Entrenamiento', 'No disponible', 'En suspenso'])
  assert.equal(parsearTiposBloque(undefined), null)
})

caso('grid layout: rows, item position clipped to the hours, per court, counts', () => {
  const cfg = { hora_desde: '08:00', hora_hasta: '10:00', modulo_min: 30 }
  assert.deepEqual(filasGrilla(cfg), ['08:00', '08:30', '09:00', '09:30'])
  const r = { cancha_id: 'c1', inicio: '2026-12-02T11:30:00Z', fin: '2026-12-02T12:30:00Z', tipo: 'reserva', titulo: 'Reservado', recurrente: false }
  assert.deepEqual(posicionItem(r, '2026-12-02', cfg), { fila: 1, filas: 2 })
  // 07:00–08:30 is clipped to the opening; 10:00 onward is outside.
  assert.deepEqual(posicionItem({ ...r, inicio: '2026-12-02T10:00:00Z', fin: '2026-12-02T11:30:00Z' }, '2026-12-02', cfg), { fila: 0, filas: 1 })
  assert.equal(posicionItem({ ...r, inicio: '2026-12-02T13:00:00Z', fin: '2026-12-02T14:00:00Z' }, '2026-12-02', cfg), null)
  const todas = { ...r, cancha_id: null, tipo: 'no_disponible', inicio: '2026-12-02T12:30:00Z', fin: '2026-12-02T13:00:00Z' }
  const canchas = [{ id: 'c1', nombre: '1' }, { id: 'c2', nombre: '2' }]
  const por = itemsPorCancha([todas, r], canchas, '2026-12-02', cfg)
  assert.deepEqual(por.c1.map(i => [i.fila, i.filas, i.tipo]), [[1, 2, 'reserva'], [3, 1, 'no_disponible']])
  assert.deepEqual(por.c2.map(i => [i.fila, i.filas]), [[3, 1]])
  assert.deepEqual(reservasPorCancha([todas, r], canchas), { porCancha: { c1: 1, c2: 0 }, total: 1 })
  assert.deepEqual(configDelDia({ ...CONFIG_DEFAULT }, { desde: '10:00', hasta: '17:00' }).hora_desde, '10:00')
  assert.equal(configDelDia({ ...CONFIG_DEFAULT }, null).hora_desde, '08:00')
})

caso('grid now-line: rows from the top, only today and within the hours', () => {
  const cfg = { hora_desde: '08:00', hora_hasta: '22:00', modulo_min: 30 }
  assert.equal(lineaAhora('2026-12-02', Date.parse('2026-12-02T09:15:00-03:00'), cfg), 2.5)
  assert.equal(lineaAhora('2026-12-03', Date.parse('2026-12-02T09:15:00-03:00'), cfg), null)
  assert.equal(lineaAhora('2026-12-02', Date.parse('2026-12-02T07:00:00-03:00'), cfg), null)
  assert.equal(lineaAhora('2026-12-02', Date.parse('2026-12-02T23:00:00-03:00'), cfg), null)
})

caso('days: today .. today + dias_vista − 1, bookable up to anticipation, neighbours, long date', () => {
  assert.deepEqual(diasVista('2026-12-30', 3), ['2026-12-30', '2026-12-31', '2027-01-01'])
  assert.deepEqual(diasVista('2026-12-30', 0), ['2026-12-30'])
  // dias_vista from the function; an older one does not send it: anticipation + 1.
  assert.equal(diasDeVista(configDesde({ dias_vista: 7, anticipacion_dias: 2 })), 7)
  assert.equal(diasDeVista(configDesde({ anticipacion_dias: 2 })), 3)
  assert.equal(diasDeVista(configDesde({ dias_vista: 2, anticipacion_dias: 4 })), 5)
  assert.equal(esDiaReservable('2026-12-03', '2026-12-01', 2), true)
  assert.equal(esDiaReservable('2026-12-04', '2026-12-01', 2), false)
  assert.equal(esDiaReservable('2026-11-30', '2026-12-01', 2), false)
  const dias = ['2026-12-01', '2026-12-02', '2026-12-03']
  assert.deepEqual(vecinosDia('2026-12-01', dias), { anterior: null, siguiente: '2026-12-02' })
  assert.deepEqual(vecinosDia('2026-12-03', dias), { anterior: '2026-12-02', siguiente: null })
  assert.equal(fechaLarga('2026-12-01'), 'martes 1 de diciembre')
  assert.equal(fechaLarga('2027-01-03'), 'domingo 3 de enero')
  assert.equal(mensajeTenis('fuera_de_vista'), 'Ese día todavía no se puede ver. Elegí otro.')
})

caso('free cells: a tap maps to the function start of that court and time', () => {
  const libres = { singles: [
    { cancha_id: 'c1', inicio: '2026-12-02T11:00:00.000Z', hora: '08:00', hora_real: '08:05' },
    { cancha_id: 'c2', inicio: '2026-12-02T11:30:00.000Z', hora: '08:30', hora_real: '08:35' },
  ], dobles: [] }
  const celdas = iniciosPorCelda(libres, 'singles')
  assert.equal(celdas.get(claveCelda('c1', '2026-12-02', '08:00')), '2026-12-02T11:00:00.000Z')
  assert.equal(celdas.get(claveCelda('c2', '2026-12-02', '08:30')), '2026-12-02T11:30:00.000Z')
  assert.equal(celdas.get(claveCelda('c1', '2026-12-02', '08:30')), undefined)
  assert.equal(iniciosPorCelda(libres, 'dobles').size, 0)
  assert.equal(iniciosPorCelda(undefined, 'singles').size, 0)
})

caso('week: heat level, copy, parse and pages', () => {
  assert.equal(nivelCalor(4, 8), 'alto')
  assert.equal(nivelCalor(2, 8), 'medio')
  assert.equal(nivelCalor(1, 8), 'bajo')
  assert.equal(nivelCalor(0, 8), 'completo')
  assert.equal(nivelCalor(0, 0), 'completo')
  assert.equal(textoDisponibles(0), 'Completo')
  assert.equal(textoDisponibles(1), '1 disponible')
  assert.equal(textoDisponibles(5), '5 disponibles')
  assert.deepEqual(parsearSemana([
    { fecha: '2026-12-01', reservable: true, horario: { desde: '08:00', hasta: '22:00', abierto: true },
      slots: [{ hora: '08:00:00', libres: '3', total: 8 }, { hora: '20:00', libres: 2, total: 8, reservable: false }, { hora: 'x' }] },
    { fecha: '2026-12-07', reservable: false, horario: { abierto: false }, slots: [] },
    { fecha: 'mal' },
  ]), [
    { fecha: '2026-12-01', reservable: true, abierto: true, slots: [
      // Without `reservable` (older function) a slot is bookable as before.
      { hora: '08:00', libres: 3, total: 8, reservable: true },
      { hora: '20:00', libres: 2, total: 8, reservable: false },
    ] },
    { fecha: '2026-12-07', reservable: false, abierto: false, slots: [] },
  ])
  assert.deepEqual(parsearSemana(null), [])
  assert.deepEqual(paginar([1, 2, 3, 4, 5, 6, 7], 3), [[1, 2, 3], [4, 5, 6], [7]])
  assert.equal(esAccionDesconocida('Acción desconocida'), true)
  assert.equal(esAccionDesconocida('No hay conexión.'), false)
})

caso('WhatsApp for receipts: digits with country code (same rule as tenis-invitados)', () => {
  assert.equal(normalizarWhatsapp('5492494123456'), '5492494123456')
  assert.equal(normalizarWhatsapp('+54 9 2494 12-3456'), '5492494123456')
  assert.equal(normalizarWhatsapp(''), null)
  assert.equal(normalizarWhatsapp(null), null)
  assert.equal(normalizarWhatsapp('1234567'), null)
  assert.equal(normalizarWhatsapp('1234567890123456'), null)
  assert.equal(normalizarWhatsapp('54 9 abc'), null)
  assert.equal(CONFIG_DEFAULT.whatsapp_comprobantes, null)
  assert.equal(configDesde({ whatsapp_comprobantes: '+54 9 2494 123456' }).whatsapp_comprobantes, '5492494123456')
  assert.equal(configDesde({ whatsapp_comprobantes: 'nope' }).whatsapp_comprobantes, null)
})

caso('WhatsApp receipt message and wa.me link (no number = no link)', () => {
  const msg = mensajeWhatsappComprobante({
    nombre: 'Juan Pérez', cancha: '03', inicio: '2026-12-05T13:00:00.000Z', modalidad: 'singles', total: 32000,
  })
  assert.equal(msg, 'Hola, soy Juan Pérez. Reservé la cancha 03 el sábado 5/12 a las 10:00 (singles), total $32.000. Te mando el comprobante de la transferencia.')
  assert.equal(
    mensajeWhatsappComprobante({ nombre: '  ', cancha: null, inicio: null, modalidad: null, total: null }),
    'Hola. Reservé una cancha de tenis. Te mando el comprobante de la transferencia.',
  )
  // 22:30 in Argentina is already the next day in UTC.
  assert.equal(
    mensajeWhatsappComprobante({ nombre: 'Ana', cancha: '08', inicio: '2026-11-28T01:30:00Z', modalidad: 'dobles', total: 0 }),
    'Hola, soy Ana. Reservé la cancha 08 el viernes 27/11 a las 22:30 (dobles), total $0. Te mando el comprobante de la transferencia.',
  )
  assert.equal(linkWhatsapp('5492494123456', 'Hola, soy Juan & co?'),
    'https://wa.me/5492494123456?text=Hola%2C%20soy%20Juan%20%26%20co%3F')
  assert.equal(linkWhatsapp(null, 'x'), null)
  assert.equal(linkWhatsapp('123', 'x'), null)
})

caso('guests: only turns starting within the next anticipacion_invitado_horas (members first)', () => {
  assert.equal(CONFIG_DEFAULT.anticipacion_invitado_horas, 24)
  assert.equal(configDesde({ anticipacion_invitado_horas: 48 }).anticipacion_invitado_horas, 48)
  assert.equal(configDesde({}).anticipacion_invitado_horas, 24)
  assert.equal(textoAnticipacionInvitado(24),
    'Los no socios pueden reservar hasta 24 horas antes del turno. Los socios tienen prioridad.')
  assert.equal(textoAnticipacionInvitado(1),
    'Los no socios pueden reservar hasta 1 hora antes del turno. Los socios tienen prioridad.')
  assert.equal(textoAnticipacionInvitado(0), textoAnticipacionInvitado(24))
  assert.equal(notaVentanaInvitado(24),
    'Como no socio podés reservar turnos de las próximas 24 horas. Los socios reservan con más anticipación.')
  assert.equal(notaVentanaInvitado(Number.NaN), notaVentanaInvitado(24))
  assert.equal(mensajeTenis('fuera_de_anticipacion_invitado'), textoAnticipacionInvitado(24))
  assert.equal(mensajeRespuesta({ ok: false, codigo: 'fuera_de_anticipacion_invitado', horas: 48, motivo: 'x' }).mensaje,
    textoAnticipacionInvitado(48))
  assert.equal(mensajeRespuesta({ ok: false, codigo: 'fuera_de_anticipacion_invitado' }).mensaje, textoAnticipacionInvitado(24))
  const r = resultadoInvitados(200, JSON.stringify({ ok: false, codigo: 'fuera_de_anticipacion_invitado', motivo: 'x', horas: 12 }))
  assert.equal(r.ok, false)
  if (!r.ok) assert.deepEqual([r.codigo, r.error], ['fuera_de_anticipacion_invitado', textoAnticipacionInvitado(12)])

  // Day note: 'fuera' = nothing bookable yet, 'parcial' = later turns of the day are not offered.
  const ahora = Date.parse('2026-12-01T10:00:00-03:00')
  const horario = { desde: '08:00', hasta: '22:00' }
  assert.equal(avisoDiaInvitado('2026-12-01', horario, ahora, 24), null)
  assert.equal(avisoDiaInvitado('2026-12-02', horario, ahora, 24), 'parcial')
  assert.equal(avisoDiaInvitado('2026-12-02', { desde: '08:00', hasta: '10:00' }, ahora, 24), null)
  assert.equal(avisoDiaInvitado('2026-12-02', { desde: '10:30', hasta: '22:00' }, ahora, 24), 'fuera')
  assert.equal(avisoDiaInvitado('2026-12-03', horario, ahora, 24), 'fuera')
  assert.equal(avisoDiaInvitado('2026-12-03', horario, ahora, 48), 'parcial')
  assert.equal(avisoDiaInvitado('2026-12-03', null, ahora, 24), null)
  assert.equal(avisoDiaInvitado('2026-12-03', undefined, ahora, 24), null)
})

console.log(`\n${casos} casos ok`)
