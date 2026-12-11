// Verificación autocontenida de nombrePadron.ts (no hay runner de tests en app/).
//   npx tsx app/lib/nombrePadron.check.ts
// Sale con código distinto de 0 si algo falla.

import assert from 'node:assert/strict'
import { esColumnaInexistente, etiquetasFamilia, nombreCarnet, nombrePila } from './nombrePadron'

let casos = 0
function caso(nombre: string, fn: () => void) {
  fn()
  casos++
  console.log(`ok   - ${nombre}`)
}

caso('carnet: el nombre del padrón gana sobre el editado en Mi perfil', () => {
  assert.equal(nombreCarnet('PEREZ JUAN CARLOS', 'Juanca'), 'PEREZ JUAN CARLOS')
})

caso('carnet: sin nombre del padrón (null / vacío / espacios) → el del perfil', () => {
  assert.equal(nombreCarnet(null, 'Juan Pérez'), 'Juan Pérez')
  assert.equal(nombreCarnet(undefined, 'Juan Pérez'), 'Juan Pérez')
  assert.equal(nombreCarnet('   ', 'Juan Pérez'), 'Juan Pérez')
})

caso('carnet: sin ninguno → guion', () => {
  assert.equal(nombreCarnet(null, null), '—')
  assert.equal(nombreCarnet('', '  '), '—')
})

caso('carnet: recorta espacios', () => {
  assert.equal(nombreCarnet('  PEREZ JUAN  ', null), 'PEREZ JUAN')
})

caso('columna inexistente (migración sin aplicar) → 42703', () => {
  assert.equal(esColumnaInexistente({ code: '42703' }), true)
  assert.equal(esColumnaInexistente({ code: 'PGRST116' }), false)
  assert.equal(esColumnaInexistente(null), false)
})

caso('nombre de pila: dos palabras del padrón ("Apellido Nombre") → el nombre', () => {
  assert.equal(nombrePila('Muzi Agustin'), 'Agustin')
  assert.equal(nombrePila('  Olaechea   Paula '), 'Paula')
})

caso('nombre de pila: tres o más palabras es ambiguo → nombre completo', () => {
  assert.equal(nombrePila('Velez Juan Pablo'), 'Velez Juan Pablo')
  assert.equal(nombrePila('Paz Blanco Clara'), 'Paz Blanco Clara')
})

caso('nombre de pila: una palabra o vacío', () => {
  assert.equal(nombrePila('Agustin'), 'Agustin')
  assert.equal(nombrePila(''), '')
  assert.equal(nombrePila(null), '')
})

caso('familia: hermanos con el mismo apellido → sólo lo que los distingue', () => {
  assert.deepEqual(
    etiquetasFamilia(['Iglesias Violeta', 'Iglesias Milena']),
    ['Violeta', 'Milena'],
  )
  assert.deepEqual(
    etiquetasFamilia(['Martinez Peralta Fermin', 'Martinez Peralta Imanol']),
    ['Fermin', 'Imanol'],
  )
})

caso('familia: el prefijo común no distingue mayúsculas ni tildes', () => {
  assert.deepEqual(
    etiquetasFamilia(['IGLESIAS Violeta', 'Iglésias Milena']),
    ['Violeta', 'Milena'],
  )
})

caso('familia: un solo hijo → se le saca el apellido que comparte con el titular', () => {
  assert.deepEqual(etiquetasFamilia(['Iglesias Milena'], 'Iglesias Juan'), ['Milena'])
})

caso('familia: con dos o más hijos el titular no recorta (apellido compuesto)', () => {
  assert.deepEqual(
    etiquetasFamilia(['Martinez Peralta Fermin', 'Martinez Peralta Imanol'], 'Martinez Juan'),
    ['Fermin', 'Imanol'],
  )
})

caso('familia: sin apellido en común → nombre de pila de cada uno', () => {
  assert.deepEqual(
    etiquetasFamilia(['Perez Ana', 'Gomez Luis Maria']),
    ['Ana', 'Gomez Luis Maria'],
  )
  assert.deepEqual(etiquetasFamilia(['Rodriguez Belen'], 'Lopez Ana'), ['Belen'])
})

caso('familia: siempre queda al menos una palabra de cada nombre', () => {
  assert.deepEqual(
    etiquetasFamilia(['Perez Juan', 'Perez Juan Carlos']),
    ['Juan', 'Juan Carlos'],
  )
  assert.deepEqual(etiquetasFamilia(['Perez Juan', 'Perez Juan']), ['Juan', 'Juan'])
  assert.deepEqual(etiquetasFamilia(['Perez'], 'Perez Ana'), ['Perez'])
})

caso('familia: un solo hijo sin nombre del titular → nombre de pila', () => {
  assert.deepEqual(etiquetasFamilia(['Velez Juan Pablo']), ['Velez Juan Pablo'])
  assert.deepEqual(etiquetasFamilia(['Iglesias Milena'], null), ['Milena'])
  assert.deepEqual(etiquetasFamilia(['Iglesias Milena'], '  '), ['Milena'])
})

caso('familia: lista vacía', () => {
  assert.deepEqual(etiquetasFamilia([]), [])
})

console.log(`\n${casos} casos OK`)
