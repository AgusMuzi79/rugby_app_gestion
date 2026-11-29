// Verificación autocontenida de tenisGrilla.ts (no hay runner de tests en app/).
//   npx tsx app/lib/tenisGrilla.check.ts
// Sale con código distinto de 0 si algo falla.

import assert from 'node:assert/strict'
import { calorTenis, colors } from '../constants/theme'
import { CONTRASTE_TEXTO_AA, contraste } from './contraste'
import { CONFIG_DEFECTO, parsearDisponibilidad, type ItemGrilla } from './tenis'
import {
  BARRA_PANTALLA_COMPLETA_H, COL_MIN_W, FILA_H, FILA_H_COMPACTA, HORA_W, anchoColumna, configDelDia, diasVista, esDiaReservable, fechaLarga, lineaAhora,
  layoutPantallaCompleta, nivelCalor, nombresBloque, paginar, parsearSemana, reservasPorCancha, sumarDias, textoDisponibles,
  diaIsoSemana, etiquetaSemana, mesDe, parsearResumenMes, rangoMes, semanasDelMes, sumarMeses, textoResumenDia, tituloMes, vecinosDia,
} from './tenisGrilla'

let fallas = 0
function caso(nombre: string, fn: () => void) {
  try { fn(); console.log(`ok   ${nombre}`) } catch (e) { fallas++; console.error(`FAIL ${nombre}\n  ${(e as Error).message}`) }
}

const FECHA = '2026-11-26' // jueves
const item = (p: Partial<ItemGrilla>): ItemGrilla => ({
  cancha_id: 'c1', inicio: `${FECHA}T18:00:00-03:00`, fin: `${FECHA}T19:00:00-03:00`,
  tipo: 'reserva_web', titulo: null, recurrente: false, mio: false, ...p,
})

caso('ancho de columna: 8 canchas entran en 390 px sin scroll', () => {
  const w = anchoColumna(350, 8)
  assert.equal(w, Math.floor((350 - HORA_W) / 8))
  assert.ok(HORA_W + w * 8 <= 350)
  assert.equal(anchoColumna(100, 8), COL_MIN_W)
  assert.equal(anchoColumna(350, 0), 0)
})

caso('horario del día: el payload pisa al de la config; sin él queda la config', () => {
  const c = configDelDia(CONFIG_DEFECTO, { desde: '10:00', hasta: '17:00' })
  assert.equal(c.hora_desde, '10:00')
  assert.equal(c.hora_hasta, '17:00')
  assert.equal(configDelDia(CONFIG_DEFECTO, null).hora_desde, '08:00')
  // Un horario vacío o al revés se ignora.
  assert.equal(configDelDia(CONFIG_DEFECTO, { desde: '18:00', hasta: '09:00' }).hora_desde, '08:00')
})

caso('línea de la hora actual: sólo hoy y dentro del horario', () => {
  const ahora = Date.parse(`${FECHA}T09:15:00-03:00`)
  // 08:00 → 09:15 = 75 min = 2.5 filas de 30 min.
  assert.equal(lineaAhora(FECHA, ahora, CONFIG_DEFECTO, 64), 2.5 * 64)
  assert.equal(lineaAhora('2026-11-27', ahora, CONFIG_DEFECTO, 64), null)
  assert.equal(lineaAhora(FECHA, Date.parse(`${FECHA}T07:00:00-03:00`), CONFIG_DEFECTO, 64), null)
  assert.equal(lineaAhora(FECHA, Date.parse(`${FECHA}T22:30:00-03:00`), CONFIG_DEFECTO, 64), null)
})

caso('ventana de días: hoy + dias_vista − 1, reservables hasta la anticipación', () => {
  const ahora = Date.parse('2026-11-26T02:30:00Z') // 25/11 23:30 en Argentina
  const dias = diasVista(ahora, 7)
  assert.equal(dias.length, 7)
  assert.equal(dias[0], '2026-11-25')
  assert.equal(dias[6], '2026-12-01')
  assert.equal(diasVista(ahora, 0).length, 1)
  assert.equal(esDiaReservable('2026-11-27', ahora, 2), true)
  assert.equal(esDiaReservable('2026-11-28', ahora, 2), false)
  assert.equal(esDiaReservable('2026-11-24', ahora, 2), false)
})

caso('fechas: sumar días y fecha larga en castellano', () => {
  assert.equal(sumarDias('2026-11-30', 1), '2026-12-01')
  assert.equal(sumarDias('2026-01-01', -1), '2025-12-31')
  assert.equal(fechaLarga(FECHA), 'jueves 26 de noviembre')
  assert.equal(fechaLarga('2026-03-01'), 'domingo 1 de marzo')
})

caso('nivel de calor y texto de disponibles', () => {
  assert.equal(nivelCalor(8, 8), 'alto')
  assert.equal(nivelCalor(4, 8), 'alto')
  assert.equal(nivelCalor(3, 8), 'medio')
  assert.equal(nivelCalor(2, 8), 'medio')
  assert.equal(nivelCalor(1, 8), 'bajo')
  assert.equal(nivelCalor(0, 8), 'completo')
  assert.equal(nivelCalor(0, 0), 'completo')
  assert.equal(textoDisponibles(0), 'Completo')
  assert.equal(textoDisponibles(1), '1 disponible')
  assert.equal(textoDisponibles(5), '5 disponibles')
})

caso('colores de calor con texto AA', () => {
  for (const [k, v] of Object.entries(calorTenis)) {
    assert.ok(contraste(v.fondo, v.texto) >= CONTRASTE_TEXTO_AA, `${k}: ${contraste(v.fondo, v.texto).toFixed(2)}`)
  }
})

caso('paginar de a 3', () => {
  assert.deepEqual(paginar([1, 2, 3, 4, 5, 6, 7], 3), [[1, 2, 3], [4, 5, 6], [7]])
  assert.deepEqual(paginar([], 3), [])
  // Un tamaño inválido pagina de a 1 (no páginas vacías).
  assert.deepEqual(paginar([1, 2], 0), [[1], [2]])
  assert.deepEqual(paginar([1, 2], -4), [[1], [2]])
  assert.deepEqual(paginar([1, 2, 3], 2.7), [[1, 2], [3]])
})

caso('pantalla completa acostada: medidas intercambiadas y márgenes girados', () => {
  // iPhone 14 en vertical: 390 × 844, notch arriba (47) y barra de inicio abajo (34).
  const l = layoutPantallaCompleta({ width: 390, height: 844 }, { top: 47, right: 0, bottom: 34, left: 0 })
  assert.deepEqual(l.vista, { width: 844, height: 390, top: 227, left: -227 })
  assert.deepEqual(l.relleno, { top: 0, right: 34, bottom: 0, left: 47 })
  assert.equal(l.ancho, 844 - 47 - 34)
  assert.equal(l.alto, 390 - BARRA_PANTALLA_COMPLETA_H)
  // Las 8 canchas entran a lo ancho con columnas mucho más anchas que en vertical.
  assert.ok(anchoColumna(l.ancho, 8) >= 2 * anchoColumna(390 - 40, 8))
  // Y se ven más horas que en vertical (70 % de 844 con filas de FILA_H).
  assert.ok(l.alto / FILA_H_COMPACTA > (844 * 0.7) / FILA_H)
  assert.equal(layoutPantallaCompleta({ width: 0, height: 0 }, { top: 10, right: 0, bottom: 10, left: 0 }).ancho, 0)
})

caso('nombres del bloque: todos los jugadores en mayúsculas; bloques con su título', () => {
  const r = item({ jugadores: [
    { nombre: 'Pérez, Juan' }, { nombre: 'Socio a designar' },
  ].map(j => ({ ...j, id: '', es_titular: false, cargo: 0, motivo: null, cobrado: false, monto_cobrado: null, diferencia: 0, cargo_no_show: 0, cargo_no_show_cobrado: false, a_designar: false, check_in_at: null, socio_id: null, invitado_id: null, numero_socio: null, dni: null })) })
  assert.deepEqual(nombresBloque(r), ['PÉREZ, JUAN', 'SOCIO A DESIGNAR'])
  assert.deepEqual(nombresBloque(item({ tipo: 'entrenamiento', titulo: 'Academia' })), ['ACADEMIA'])
  assert.deepEqual(nombresBloque(item({ tipo: 'no_disponible' })), ['NO DISPONIBLE'])
  assert.deepEqual(nombresBloque(item({ mio: true })), ['TU RESERVA'])
  assert.deepEqual(nombresBloque(item({ tipo: 'reserva_telefonica' })), ['RESERVA TELEFÓNICA'])
})

caso('reservas por cancha: cuenta reservas, no bloques', () => {
  const canchas = [{ id: 'c1' }, { id: 'c2' }]
  const r = reservasPorCancha([
    item({}), item({ inicio: `${FECHA}T20:00:00-03:00`, fin: `${FECHA}T21:00:00-03:00` }),
    item({ cancha_id: 'c2', tipo: 'reserva_telefonica' }),
    item({ cancha_id: null, tipo: 'no_disponible' }), item({ cancha_id: 'c2', tipo: 'clase' }),
  ], canchas)
  assert.deepEqual(r.porCancha, { c1: 2, c2: 1 })
  assert.equal(r.total, 3)
})

caso('disponibilidad: horario y reservable del payload', () => {
  const d = parsearDisponibilidad({ horario: { desde: '09:00:00', hasta: '22:00:00' }, reservable: false, config: { dias_vista: 14 } })
  assert.deepEqual(d.horario, { desde: '09:00', hasta: '22:00', abierto: true })
  const cerrado = parsearDisponibilidad({ horario: { desde: '10:00', hasta: '17:00', abierto: false } })
  assert.deepEqual(cerrado.horario, { desde: '10:00', hasta: '17:00', abierto: false })
  assert.equal(d.reservable, false)
  assert.equal(d.config.dias_vista, 14)
  const v = parsearDisponibilidad(null)
  assert.equal(v.horario, null)
  assert.equal(v.reservable, true)
  assert.equal(v.config.dias_vista, 7)
})

caso('semana: parseo tolerante de tenis_disponibilidad_semana', () => {
  const s = parsearSemana([
    { fecha: FECHA, reservable: true, slots: [{ hora: '08:00:00', libres: 8, total: 8 }, { hora: 'x' }, 'y'] },
    { fecha: 'mal' }, null,
    { fecha: '2026-11-27', slots: [{ hora: '10:00', libres: '3', total: 8 }] },
  ])
  assert.equal(s.length, 2)
  assert.deepEqual(s[0].slots, [{ hora: '08:00', libres: 8, total: 8 }])
  assert.equal(s[1].reservable, false)
  assert.equal(s[1].slots[0].libres, 3)
  assert.equal(s[0].abierto, true)
  assert.deepEqual(parsearSemana(null), [])
  const c = parsearSemana([{ fecha: FECHA, reservable: true, horario: { desde: '10:00', hasta: '17:00', abierto: false }, slots: [] }])
  assert.equal(c[0].abierto, false)
})

// ─── Calendario anual de la gestora (P14) ─────────────────────────────────────

caso('vecinos del día: con ventana se corta en los bordes, sin ventana no hay límite', () => {
  const dias = ['2026-11-26', '2026-11-27', '2026-11-28']
  assert.deepEqual(vecinosDia('2026-11-26', dias), { anterior: null, siguiente: '2026-11-27' })
  assert.deepEqual(vecinosDia('2026-11-28', dias), { anterior: '2026-11-27', siguiente: null })
  // Un día fuera de la ventana no tiene vecinos.
  assert.deepEqual(vecinosDia('2026-12-10', dias), { anterior: null, siguiente: null })
  // Sin ventana (gestora): cualquier día, cruzando meses y años.
  assert.deepEqual(vecinosDia('2026-01-01', null), { anterior: '2025-12-31', siguiente: '2026-01-02' })
  assert.deepEqual(vecinosDia('2028-02-28', null), { anterior: '2028-02-27', siguiente: '2028-02-29' })
})

caso('día ISO de la semana: lunes 1 … domingo 7', () => {
  assert.equal(diaIsoSemana('2026-11-23'), 1) // lunes
  assert.equal(diaIsoSemana(FECHA), 4)        // jueves
  assert.equal(diaIsoSemana('2026-11-29'), 7) // domingo
})

caso('meses: mes de una fecha, sumar meses y rango', () => {
  assert.equal(mesDe(FECHA), '2026-11')
  assert.equal(sumarMeses('2026-11', 1), '2026-12')
  assert.equal(sumarMeses('2026-12', 1), '2027-01')
  assert.equal(sumarMeses('2026-01', -1), '2025-12')
  assert.equal(sumarMeses('2026-03', -14), '2025-01')
  assert.equal(sumarMeses('2026-03', 24), '2028-03')
  assert.deepEqual(rangoMes('2026-02'), { desde: '2026-02-01', hasta: '2026-02-28' })
  assert.deepEqual(rangoMes('2028-02'), { desde: '2028-02-01', hasta: '2028-02-29' })
  assert.deepEqual(rangoMes('2026-12'), { desde: '2026-12-01', hasta: '2026-12-31' })
  assert.equal(tituloMes('2026-11'), 'Noviembre 2026')
  assert.equal(tituloMes('2027-01'), 'Enero 2027')
})

caso('grilla del mes: semanas de lunes a domingo, huecos en null', () => {
  // Noviembre 2026 arranca domingo: 6 huecos antes del 1.
  const nov = semanasDelMes('2026-11')
  assert.ok(nov.every(w => w.length === 7))
  assert.deepEqual(nov[0], [null, null, null, null, null, null, '2026-11-01'])
  assert.equal(nov[1][0], '2026-11-02')
  assert.equal(nov.length, 6)
  assert.deepEqual(nov[5], ['2026-11-30', null, null, null, null, null, null])
  // Febrero 2027 arranca lunes y tiene 28 días: 4 semanas justas.
  const feb = semanasDelMes('2027-02')
  assert.equal(feb.length, 4)
  assert.equal(feb[0][0], '2027-02-01')
  assert.equal(feb[3][6], '2027-02-28')
  // Todos los días del mes aparecen una vez, en orden.
  const dias = nov.flat().filter((d): d is string => d !== null)
  assert.equal(dias.length, 30)
  assert.equal(dias[29], '2026-11-30')
})

caso('resumen del mes: parseo tolerante de tenis_resumen_mes', () => {
  const r = parsearResumenMes([
    { fecha: '2027-03-10', reservas: 5, bloques: 2, abierto: true },
    { fecha: '2027-03-07', reservas: '0', bloques: 0, abierto: false },
    { fecha: 'mal' }, null, 'x',
    { fecha: '2027-03-11' },
  ])
  assert.deepEqual(r['2027-03-10'], { reservas: 5, bloques: 2, abierto: true })
  assert.deepEqual(r['2027-03-07'], { reservas: 0, bloques: 0, abierto: false })
  assert.deepEqual(r['2027-03-11'], { reservas: 0, bloques: 0, abierto: true })
  assert.equal(Object.keys(r).length, 3)
  assert.deepEqual(parsearResumenMes(null), {})
})

caso('texto del día en el calendario (lector de pantalla y celda)', () => {
  assert.equal(textoResumenDia(undefined), '')
  assert.equal(textoResumenDia({ reservas: 0, bloques: 0, abierto: false }), 'cerrado')
  assert.equal(textoResumenDia({ reservas: 0, bloques: 0, abierto: true }), 'sin reservas')
  assert.equal(textoResumenDia({ reservas: 1, bloques: 0, abierto: true }), '1 reserva')
  assert.equal(textoResumenDia({ reservas: 3, bloques: 1, abierto: true }), '3 reservas, 1 bloque')
  assert.equal(textoResumenDia({ reservas: 0, bloques: 2, abierto: true }), '2 bloques')
})

caso('etiqueta de la semana: del día al día', () => {
  assert.equal(etiquetaSemana('2026-11-26', 7), '26 nov – 2 dic')
  assert.equal(etiquetaSemana('2026-12-28', 7), '28 dic – 3 ene 2027')
  assert.equal(etiquetaSemana('2026-11-26', 1), '26 nov')
})

caso('día cerrado en el calendario: texto apagado con contraste AA', () => {
  // Celdas sobre `card`: número apagado (cerrado), reservas en oro, bloques en gris.
  for (const [k, c] of Object.entries({ muted: colors.muted, oro: colors.oro, textoSecundario: colors.textoSecundario })) {
    assert.ok(contraste(colors.card, c) >= CONTRASTE_TEXTO_AA, `${k}: ${contraste(colors.card, c).toFixed(2)}`)
  }
  // Día elegido: fondo oro con texto sobreOro.
  assert.ok(contraste(colors.oro, colors.sobreOro) >= CONTRASTE_TEXTO_AA)
})

if (fallas > 0) { console.error(`\n${fallas} caso(s) fallaron`); process.exit(1) }
console.log('\ntenisGrilla: todo ok')
