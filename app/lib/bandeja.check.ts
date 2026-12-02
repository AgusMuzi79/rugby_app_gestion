// Verificación autocontenida de bandeja.ts (no hay runner de tests en app/).
//   npx --yes tsx lib/bandeja.check.ts   (desde app/)
// Sale con código distinto de 0 si algo falla.

import assert from 'node:assert/strict'
import {
  etiquetaBadge, fechaRelativa, contarNoLeidas, marcarLeidasLocal, debeRecargar,
  rutaLibreDelGuard, esDestinoDeRol, LIMITE_BANDEJA, RECARGA_MIN_MS, RUTA_BANDEJA,
  type ItemBandeja,
} from './bandeja'

let casos = 0
function caso(nombre: string, fn: () => void) {
  fn()
  casos++
  console.log(`ok   - ${nombre}`)
}

function item(id: string, leida: boolean): ItemBandeja {
  return {
    id, tipo: 'general', titulo: `Aviso ${id}`, cuerpo: '', data: {},
    leida_at: leida ? '2026-12-01T10:00:00.000Z' : null,
    created_at: '2026-12-01T09:00:00.000Z',
  }
}

// Fechas en hora local: los casos no dependen del huso del equipo.
function local(y: number, m: number, d: number, h = 0, min = 0): Date {
  return new Date(y, m - 1, d, h, min)
}

// ─── Badge ────────────────────────────────────────────────────────────────────

caso('badge: 0 no muestra nada', () => {
  assert.equal(etiquetaBadge(0), '')
})

caso('badge: negativo o NaN no muestra nada', () => {
  assert.equal(etiquetaBadge(-3), '')
  assert.equal(etiquetaBadge(Number.NaN), '')
})

caso('badge: de 1 a 9 muestra el número', () => {
  assert.equal(etiquetaBadge(1), '1')
  assert.equal(etiquetaBadge(9), '9')
})

caso('badge: más de 9 muestra 9+', () => {
  assert.equal(etiquetaBadge(10), '9+')
  assert.equal(etiquetaBadge(250), '9+')
})

// ─── Fecha relativa ───────────────────────────────────────────────────────────

const ahora = local(2026, 12, 1, 20, 30)

caso('fecha: menos de un minuto es Recién', () => {
  assert.equal(fechaRelativa(new Date(ahora.getTime() - 30_000).toISOString(), ahora), 'Recién')
})

caso('fecha: en el futuro (reloj corrido) es Recién', () => {
  assert.equal(fechaRelativa(new Date(ahora.getTime() + 120_000).toISOString(), ahora), 'Recién')
})

caso('fecha: minutos', () => {
  assert.equal(fechaRelativa(local(2026, 12, 1, 20, 25).toISOString(), ahora), 'Hace 5 min')
  assert.equal(fechaRelativa(local(2026, 12, 1, 19, 31).toISOString(), ahora), 'Hace 59 min')
})

caso('fecha: horas dentro de las 24 h', () => {
  assert.equal(fechaRelativa(local(2026, 12, 1, 17, 30).toISOString(), ahora), 'Hace 3 h')
  assert.equal(fechaRelativa(local(2026, 11, 30, 22, 0).toISOString(), ahora), 'Hace 22 h')
})

caso('fecha: ayer con más de 24 h es Ayer', () => {
  assert.equal(fechaRelativa(local(2026, 11, 30, 8, 0).toISOString(), ahora), 'Ayer')
})

caso('fecha: antes de ayer es dd/mm', () => {
  assert.equal(fechaRelativa(local(2026, 11, 29, 23, 0).toISOString(), ahora), '29/11')
  assert.equal(fechaRelativa(local(2026, 9, 5, 12, 0).toISOString(), ahora), '05/09')
})

caso('fecha: otro año suma el año', () => {
  const enero = local(2027, 1, 3, 10, 0)
  assert.equal(fechaRelativa(local(2026, 12, 28, 10, 0).toISOString(), enero), '28/12/2026')
})

caso('fecha: ayer cruzando el año', () => {
  const primero = local(2027, 1, 1, 9, 0)
  assert.equal(fechaRelativa(local(2026, 12, 31, 7, 0).toISOString(), primero), 'Ayer')
})

caso('fecha: inválida devuelve vacío', () => {
  assert.equal(fechaRelativa('no es fecha', ahora), '')
})

// ─── No leídas ────────────────────────────────────────────────────────────────

caso('no leídas: cuenta las que no tienen leida_at', () => {
  assert.equal(contarNoLeidas([item('a', false), item('b', true), item('c', false)]), 2)
  assert.equal(contarNoLeidas([]), 0)
})

caso('marcar local: todas quedan leídas, las ya leídas no cambian', () => {
  const antes = [item('a', false), item('b', true)]
  const despues = marcarLeidasLocal(antes, '2026-12-01T21:00:00.000Z')
  assert.equal(contarNoLeidas(despues), 0)
  assert.equal(despues[0].leida_at, '2026-12-01T21:00:00.000Z')
  assert.equal(despues[1].leida_at, antes[1].leida_at)
  // no muta el original
  assert.equal(antes[0].leida_at, null)
})

// ─── Recarga ──────────────────────────────────────────────────────────────────

caso('recarga: sin carga previa siempre carga', () => {
  assert.equal(debeRecargar(null, 1_000_000, false), true)
})

caso('recarga: dentro del mínimo no carga, salvo forzada', () => {
  const t = 1_000_000
  assert.equal(debeRecargar(t, t + RECARGA_MIN_MS - 1, false), false)
  assert.equal(debeRecargar(t, t + 1, true), true)
})

caso('recarga: pasado el mínimo carga', () => {
  const t = 1_000_000
  assert.equal(debeRecargar(t, t + RECARGA_MIN_MS, false), true)
})

caso('límite: la bandeja trae 50', () => {
  assert.equal(LIMITE_BANDEJA, 50)
})

// ─── Guard raíz ───────────────────────────────────────────────────────────────

caso('destino de rol: grupos de rol sí, auth y vacío no', () => {
  assert.equal(esDestinoDeRol('/(socio)/carnet'), true)
  assert.equal(esDestinoDeRol('/(subcomision)/diario'), true)
  assert.equal(esDestinoDeRol('/(auth)/terminos'), false)
  assert.equal(esDestinoDeRol('/(auth)/login'), false)
  assert.equal(esDestinoDeRol(null), false)
})

caso('guard: en la bandeja con destino de rol no se redirige', () => {
  assert.equal(RUTA_BANDEJA, '/bandeja')
  assert.equal(rutaLibreDelGuard('/(socio)/carnet', ['bandeja']), true)
})

caso('guard: en la bandeja con un paso de auth pendiente sí se redirige', () => {
  assert.equal(rutaLibreDelGuard('/(auth)/terminos', ['bandeja']), false)
  assert.equal(rutaLibreDelGuard('/(auth)/login', ['bandeja']), false)
})

caso('guard: fuera de la bandeja no cambia nada', () => {
  assert.equal(rutaLibreDelGuard('/(socio)/carnet', ['(porteria)', 'scanner']), false)
  assert.equal(rutaLibreDelGuard('/(socio)/carnet', []), false)
})

console.log(`\n${casos} casos OK`)
