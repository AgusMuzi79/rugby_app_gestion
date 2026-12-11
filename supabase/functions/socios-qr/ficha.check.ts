// Verificación autocontenida de ficha.ts (no hay runner de tests).
//   npx --yes tsx@4.20.6 supabase/functions/socios-qr/ficha.check.ts
// Sale con código distinto de 0 si algo falla.

import assert from 'node:assert/strict'
import { fichaSocio, nombresServicios, respuestaDenegada, respuestaValida, type SocioFichaRow } from './ficha.ts'

let casos = 0
function caso(nombre: string, fn: () => void) {
  fn()
  casos++
  console.log(`ok   - ${nombre}`)
}

const row: SocioFichaRow = {
  numero_socio:     '1234',
  estado:           'activo',
  semaforo:         'rojo',
  foto_path:        'abc.jpg',
  foto_validada:    true,
  nombre_padron:    'PEREZ, ANA',
  categorias_socio: { nombre: 'Activo' },
  profiles:         { nombre: 'Ana' },
}

caso('nombresServicios: activos, sin repetir, ordenados; tolera objeto o arreglo embebido', () => {
  const filas = [
    { servicios_opcionales: { nombre: 'Pileta', activo: true } },
    { servicios_opcionales: [{ nombre: ' Gimnasio ', activo: true }] },
    { servicios_opcionales: { nombre: 'Rugby', activo: false } },
    { servicios_opcionales: { nombre: 'Pileta', activo: true } },
    { servicios_opcionales: null },
    { servicios_opcionales: { nombre: '', activo: true } },
  ]
  assert.deepEqual(nombresServicios(filas), ['Gimnasio', 'Pileta'])
})

caso('nombresServicios: null o forma inesperada → []', () => {
  assert.deepEqual(nombresServicios(null), [])
  assert.deepEqual(nombresServicios({}), [])
  assert.deepEqual(nombresServicios([42, 'x']), [])
})

caso('fichaSocio: los mismos campos que la respuesta válida de siempre + foto_url + servicios', () => {
  assert.deepEqual(fichaSocio(row, 'https://foto', ['Pileta']), {
    nombre:        'PEREZ, ANA',
    numero_socio:  '1234',
    estado:        'activo',
    semaforo:      'rojo',
    foto_path:     'abc.jpg',
    foto_validada: true,
    categoria:     'Activo',
    foto_url:      'https://foto',
    servicios:     ['Pileta'],
  })
})

caso('fichaSocio: sin padrón usa el nombre del perfil; sin categoría "—"', () => {
  const f = fichaSocio({ ...row, nombre_padron: null, categorias_socio: null }, null, [])
  assert.equal(f.nombre, 'Ana')
  assert.equal(f.categoria, '—')
  assert.equal(f.foto_url, null)
  assert.deepEqual(f.servicios, [])
})

caso('respuestaValida: valido true + ficha + extras (turno)', () => {
  const f = fichaSocio(row, null, [])
  const r = respuestaValida(f, { turno: null })
  assert.equal(r.valido, true)
  assert.equal(r.numero_socio, '1234')
  assert.equal(r.turno, null)
})

caso('respuestaDenegada: valido false + motivo + ficha completa (semáforo incluido) + extras', () => {
  const f = fichaSocio(row, 'https://foto', ['Gimnasio'])
  const r = respuestaDenegada(f, 'No tenés la temporada de Pileta habilitada. Consultá en Secretaría.')
  assert.equal(r.valido, false)
  assert.equal(r.motivo, 'No tenés la temporada de Pileta habilitada. Consultá en Secretaría.')
  assert.equal(r.semaforo, 'rojo')
  assert.equal(r.nombre, 'PEREZ, ANA')
  assert.deepEqual(r.servicios, ['Gimnasio'])
  const ya = respuestaDenegada(f, 'Este código ya se usó.', { codigo_ya_usado: true })
  assert.equal(ya.codigo_ya_usado, true)
  assert.equal(ya.valido, false)
})

caso('respuestaDenegada: los extras no pisan valido ni motivo', () => {
  const f = fichaSocio(row, null, [])
  const r = respuestaDenegada(f, 'motivo real', { valido: true, motivo: 'otro' } as Record<string, unknown>)
  assert.equal(r.valido, false)
  assert.equal(r.motivo, 'motivo real')
})

console.log(`\n${casos} casos ok`)
