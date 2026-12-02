// Verificación autocontenida de bandeja.ts (filas de la bandeja de notificaciones y su guardado);
// no hay runner de tests en el repo ni Deno local. Desde la raíz del repo:
//   npx --yes tsx supabase/functions/_shared/bandeja.check.ts
// Sale con código distinto de 0 si algo falla. La base se simula, nunca sale a la red.

import assert from 'node:assert/strict'
import {
  BANDEJA_CHUNK_SIZE,
  CUERPO_MAX,
  TITULO_MAX,
  entradasParaUsuarios,
  filasBandeja,
  guardarEnBandeja,
  type DbBandeja,
  type FilaBandeja,
} from './bandeja.ts'

let casos = 0
async function caso(nombre: string, fn: () => void | Promise<void>) {
  await fn()
  casos++
  console.log(`ok   - ${nombre}`)
}

const silencio = () => {}

// Base simulada: registra cada insert y puede fallar (devolviendo error o lanzando) en el n-ésimo.
function dbFalsa(opts: { errorEn?: number; lanzaEn?: number } = {}) {
  const inserts: { tabla: string; filas: FilaBandeja[] }[] = []
  let n = 0
  const db: DbBandeja = {
    from(tabla: string) {
      return {
        insert(filas: FilaBandeja[]) {
          n++
          if (opts.lanzaEn === n) throw new Error('conexión caída')
          inserts.push({ tabla, filas })
          return Promise.resolve({ error: opts.errorEn === n ? { message: 'violates foreign key' } : null })
        },
      }
    },
  }
  return { db, inserts }
}

async function main() {
  await caso('filasBandeja: tipo sale de data.type, o "general"', () => {
    const filas = filasBandeja([
      { usuarioId: 'u1', titulo: 'Hola', cuerpo: 'b', data: { type: 'noticia_publicada', noticia_id: 'n1' } },
      { usuarioId: 'u2', titulo: 'Hola', cuerpo: 'b' },
      { usuarioId: 'u3', titulo: 'Hola', cuerpo: 'b', data: { type: 42 } },
      { usuarioId: 'u4', titulo: 'Hola', cuerpo: 'b', data: { type: '  ' } },
    ])
    assert.deepEqual(filas.map((f) => f.tipo), ['noticia_publicada', 'general', 'general', 'general'])
    assert.deepEqual(filas[0].data, { type: 'noticia_publicada', noticia_id: 'n1' })
    assert.deepEqual(filas[1].data, {})
    assert.equal(filas[0].usuario_id, 'u1')
  })

  await caso('filasBandeja: descarta usuarioId vacío o no string', () => {
    const filas = filasBandeja([
      { usuarioId: '', titulo: 't', cuerpo: 'c' },
      { usuarioId: '   ', titulo: 't', cuerpo: 'c' },
      { usuarioId: null as unknown as string, titulo: 't', cuerpo: 'c' },
      { usuarioId: 'u1', titulo: 't', cuerpo: 'c' },
    ])
    assert.deepEqual(filas.map((f) => f.usuario_id), ['u1'])
  })

  await caso('filasBandeja: deduplica (usuario, título, cuerpo, tipo) iguales en la misma llamada', () => {
    const filas = filasBandeja([
      { usuarioId: 'u1', titulo: 'A', cuerpo: 'x', data: { type: 't1' } },
      { usuarioId: 'u1', titulo: ' A ', cuerpo: 'x ', data: { type: 't1', otro: 1 } },
      { usuarioId: 'u1', titulo: 'A', cuerpo: 'x', data: { type: 't2' } },
      { usuarioId: 'u2', titulo: 'A', cuerpo: 'x', data: { type: 't1' } },
      { usuarioId: 'u1', titulo: 'A', cuerpo: 'y', data: { type: 't1' } },
    ])
    assert.equal(filas.length, 4)
    assert.deepEqual(filas[0].data, { type: 't1' }, 'se queda con la primera')
  })

  await caso('filasBandeja: recorta espacios y corta título a 200 y cuerpo a 1000', () => {
    const [f] = filasBandeja([{ usuarioId: ' u1 ', titulo: `  ${'T'.repeat(300)}`, cuerpo: `${'C'.repeat(1500)}  ` }])
    assert.equal(TITULO_MAX, 200)
    assert.equal(CUERPO_MAX, 1000)
    assert.equal(f.usuario_id, 'u1')
    assert.equal(f.titulo.length, 200)
    assert.equal(f.cuerpo.length, 1000)
    const [g] = filasBandeja([{ usuarioId: 'u1', titulo: ' Hola ', cuerpo: ' chau ' }])
    assert.equal(g.titulo, 'Hola')
    assert.equal(g.cuerpo, 'chau')
  })

  await caso('filasBandeja: cuerpo ausente queda vacío; título vacío descarta la fila', () => {
    const filas = filasBandeja([
      { usuarioId: 'u1', titulo: 'T', cuerpo: undefined as unknown as string },
      { usuarioId: 'u2', titulo: '  ', cuerpo: 'c' },
    ])
    assert.equal(filas.length, 1)
    assert.equal(filas[0].cuerpo, '')
  })

  await caso('entradasParaUsuarios: una entrada por id distinto, mismo mensaje', () => {
    const e = entradasParaUsuarios(new Set(['a', 'b']), { titulo: 'T', cuerpo: 'C', data: { type: 'x' } })
    assert.deepEqual(e, [
      { usuarioId: 'a', titulo: 'T', cuerpo: 'C', data: { type: 'x' } },
      { usuarioId: 'b', titulo: 'T', cuerpo: 'C', data: { type: 'x' } },
    ])
    assert.equal(entradasParaUsuarios(['a', 'a', '', 'b'], { titulo: 'T', cuerpo: 'C' }).length, 2)
  })

  await caso('guardarEnBandeja: inserta en bandeja_notificaciones en chunks de 500', async () => {
    const { db, inserts } = dbFalsa()
    const entradas = Array.from({ length: 1200 }, (_, i) => ({ usuarioId: `u${i}`, titulo: 'T', cuerpo: 'C' }))
    const r = await guardarEnBandeja(db, entradas, { log: silencio })
    assert.equal(BANDEJA_CHUNK_SIZE, 500)
    assert.deepEqual(inserts.map((i) => i.filas.length), [500, 500, 200])
    assert.ok(inserts.every((i) => i.tabla === 'bandeja_notificaciones'))
    assert.deepEqual(r, { guardadas: 1200, fallidas: 0 })
  })

  await caso('guardarEnBandeja: sin filas válidas no toca la base', async () => {
    const { db, inserts } = dbFalsa()
    const r = await guardarEnBandeja(db, [{ usuarioId: '', titulo: 'T', cuerpo: 'C' }], { log: silencio })
    assert.equal(inserts.length, 0)
    assert.deepEqual(r, { guardadas: 0, fallidas: 0 })
  })

  await caso('guardarEnBandeja: un chunk con error cuenta como fallido y sigue con los demás', async () => {
    const { db, inserts } = dbFalsa({ errorEn: 1 })
    const logs: unknown[][] = []
    const entradas = Array.from({ length: 3 }, (_, i) => ({ usuarioId: `u${i}`, titulo: 'T', cuerpo: 'C' }))
    const r = await guardarEnBandeja(db, entradas, { chunkSize: 2, log: (...a) => logs.push(a) })
    assert.equal(inserts.length, 2)
    assert.deepEqual(r, { guardadas: 1, fallidas: 2 })
    assert.equal(logs.length, 1)
  })

  await caso('guardarEnBandeja: nunca lanza (insert que tira excepción, db rota)', async () => {
    const { db } = dbFalsa({ lanzaEn: 1 })
    const r = await guardarEnBandeja(db, [{ usuarioId: 'u1', titulo: 'T', cuerpo: 'C' }], { log: silencio })
    assert.deepEqual(r, { guardadas: 0, fallidas: 1 })

    const rota = { from() { throw new Error('sin cliente') } } as unknown as DbBandeja
    const r2 = await guardarEnBandeja(rota, [{ usuarioId: 'u1', titulo: 'T', cuerpo: 'C' }], { log: silencio })
    assert.deepEqual(r2, { guardadas: 0, fallidas: 1 })

    const r3 = await guardarEnBandeja(db, null as never, { log: silencio })
    assert.deepEqual(r3, { guardadas: 0, fallidas: 0 })
  })

  console.log(`\n${casos} casos OK`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
