// Verificación autocontenida de bandeja.ts (filas de la bandeja de notificaciones y su guardado);
// no hay runner de tests en el repo ni Deno local. Desde la raíz del repo:
//   npx --yes tsx supabase/functions/_shared/bandeja.check.ts
// Sale con código distinto de 0 si algo falla. La base se simula, nunca sale a la red.

import assert from 'node:assert/strict'
import {
  BANDEJA_CHUNK_SIZE,
  CLAVE_MAX,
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

// Base simulada: registra cada insert / upsert y puede fallar (devolviendo error o lanzando) en el
// n-ésimo pedido. `tabla` guarda lo que quedaría en la tabla: el upsert con ignoreDuplicates no
// repite un (usuario_id, clave) que ya existe, igual que el índice único.
function dbFalsa(opts: { errorEn?: number; lanzaEn?: number } = {}) {
  const inserts: { tabla: string; filas: FilaBandeja[] }[] = []
  const upserts: { tabla: string; filas: FilaBandeja[]; opciones: unknown }[] = []
  const tabla: FilaBandeja[] = []
  let n = 0
  // `registrar` anota el pedido siempre; `aplicar` sólo si no hubo error (la tabla no cambia).
  const pedido = (registrar: () => void, aplicar: () => void) => {
    n++
    if (opts.lanzaEn === n) throw new Error('conexión caída')
    registrar()
    const error = opts.errorEn === n ? { message: 'violates foreign key' } : null
    if (!error) aplicar()
    return Promise.resolve({ error })
  }
  const db: DbBandeja = {
    from(t: string) {
      return {
        insert(filas: FilaBandeja[]) {
          return pedido(() => inserts.push({ tabla: t, filas }), () => tabla.push(...filas))
        },
        upsert(filas: FilaBandeja[], opciones: { onConflict: string; ignoreDuplicates: boolean }) {
          return pedido(() => upserts.push({ tabla: t, filas, opciones }), () => {
            for (const f of filas) {
              const existe = tabla.some((x) => x.usuario_id === f.usuario_id && x.clave !== null && x.clave === f.clave)
              if (!existe) tabla.push(f)
            }
          })
        },
      }
    },
  }
  return { db, inserts, upserts, tabla }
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

  await caso('filasBandeja: clave opcional, recortada a 200; sin clave queda null', () => {
    const filas = filasBandeja([
      { usuarioId: 'u1', titulo: 'T', cuerpo: 'C', clave: ` noticia:${'x'.repeat(300)} ` },
      { usuarioId: 'u2', titulo: 'T', cuerpo: 'C' },
      { usuarioId: 'u3', titulo: 'T', cuerpo: 'C', clave: '   ' },
    ])
    assert.equal(CLAVE_MAX, 200)
    assert.equal(filas[0].clave!.length, 200)
    assert.ok(filas[0].clave!.startsWith('noticia:'))
    assert.equal(filas[1].clave, null)
    assert.equal(filas[2].clave, null)
  })

  await caso('filasBandeja: con clave deduplica por (usuario, clave) aunque cambie el texto', () => {
    const filas = filasBandeja([
      { usuarioId: 'u1', titulo: 'A', cuerpo: 'x', clave: 'k1' },
      { usuarioId: 'u1', titulo: 'B', cuerpo: 'y', clave: 'k1' },
      { usuarioId: 'u2', titulo: 'A', cuerpo: 'x', clave: 'k1' },
      { usuarioId: 'u1', titulo: 'A', cuerpo: 'x', clave: 'k2' },
    ])
    assert.deepEqual(filas.map((f) => `${f.usuario_id}/${f.clave}/${f.titulo}`), ['u1/k1/A', 'u2/k1/A', 'u1/k2/A'])
  })

  await caso('guardarEnBandeja: filas con clave van por upsert ignorando duplicados; sin clave, por insert', async () => {
    const { db, inserts, upserts, tabla } = dbFalsa()
    await guardarEnBandeja(db, [
      { usuarioId: 'u1', titulo: 'Noticia', cuerpo: 'n', clave: 'noticia:1' },
      { usuarioId: 'u1', titulo: 'Noticia', cuerpo: 'n', clave: 'noticia:1' },
      { usuarioId: 'u2', titulo: 'Manual', cuerpo: 'm' },
    ], { log: silencio })
    assert.equal(upserts.length, 1)
    assert.equal(upserts[0].filas.length, 1, 'la misma clave dos veces viaja una sola vez')
    assert.deepEqual(upserts[0].opciones, { onConflict: 'usuario_id,clave', ignoreDuplicates: true })
    assert.equal(inserts.length, 1)
    assert.deepEqual(inserts[0].filas.map((f) => f.usuario_id), ['u2'])
    assert.equal(tabla.length, 2)
  })

  await caso('guardarEnBandeja: un reintento con la misma clave no duplica; sin clave sí se guarda de nuevo', async () => {
    const { db, tabla } = dbFalsa()
    const entradas = [
      { usuarioId: 'u1', titulo: 'Deuda', cuerpo: 'd', clave: 'deuda:2026-12' },
      { usuarioId: 'u2', titulo: 'Manual', cuerpo: 'm' },
    ]
    const r1 = await guardarEnBandeja(db, entradas, { log: silencio })
    const r2 = await guardarEnBandeja(db, entradas, { log: silencio })
    assert.deepEqual(r1, { guardadas: 2, fallidas: 0 })
    assert.deepEqual(r2, { guardadas: 2, fallidas: 0 }, 'el duplicado ignorado no es una falla')
    assert.equal(tabla.filter((f) => f.usuario_id === 'u1').length, 1)
    assert.equal(tabla.filter((f) => f.usuario_id === 'u2').length, 2)
  })

  console.log(`\n${casos} casos OK`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
