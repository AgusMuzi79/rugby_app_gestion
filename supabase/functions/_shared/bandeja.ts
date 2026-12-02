// Bandeja de notificaciones: cada push que manda la app queda guardado por destinatario en
// `bandeja_notificaciones` (migración 20261210000000), para leerlo después desde la campana del
// Header. Se escribe una fila por perfil destinatario, tenga o no token de push.
//
// TypeScript puro: sin globals de Deno ni imports de Supabase. La base se recibe con un tipo
// estructural mínimo (`from(tabla).insert(filas)`), así que lo puede importar tanto una Edge
// Function (con el cliente service_role) como un check con tsx (ver bandeja.check.ts).
//
// Idempotencia: un envío que se puede reintentar (noticia republicada, recordatorio de deuda del
// mes, avisos de la outbox de tenis, aviso de inactividad) pasa una `clave` estable. Las filas con
// clave se guardan con upsert ON CONFLICT (usuario_id, clave) DO NOTHING, así el reintento no
// duplica; las filas sin clave van con insert común (el índice único trata los NULL como
// distintos, así que nunca chocarían, pero se separan para no depender de eso).
//
// Guardar en la bandeja NUNCA debe frenar ni hacer fallar el push: guardarEnBandeja no lanza,
// registra el error y devuelve cuántas filas se guardaron y cuántas fallaron.

export const BANDEJA_TABLA = 'bandeja_notificaciones'
export const BANDEJA_CHUNK_SIZE = 500
export const TITULO_MAX = 200
export const CUERPO_MAX = 1000
export const CLAVE_MAX = 200
export const BANDEJA_ON_CONFLICT = 'usuario_id,clave'
/**
 * Si las primeras filas sueltas de un chunk que falló fallan todas, se asume que la base está
 * caída: se deja de reintentar ese chunk y no se intentan los que faltan (los que llaman esperan
 * a guardarEnBandeja antes de mandar el push).
 */
export const REINTENTOS_FILA_MAX = 3

export interface EntradaBandeja {
  /** profiles.id del destinatario (= auth.uid()). */
  usuarioId: string
  titulo: string
  cuerpo: string
  /** Mismo `data` que lleva el push; `data.type` es el tipo de la fila. */
  data?: Record<string, unknown>
  /** Identifica el aviso entre reintentos: (usuario, clave) se guarda una sola vez. */
  clave?: string
}

export interface FilaBandeja {
  usuario_id: string
  tipo: string
  titulo: string
  cuerpo: string
  data: Record<string, unknown>
  clave: string | null
}

export interface MensajeBandeja {
  titulo: string
  cuerpo: string
  data?: Record<string, unknown>
  clave?: string
}

/** Cliente mínimo que necesita guardarEnBandeja (lo cumple el SupabaseClient). */
export interface DbBandeja {
  from(tabla: string): {
    insert(filas: FilaBandeja[]): PromiseLike<{ error: { message?: string } | null }>
    upsert(
      filas: FilaBandeja[],
      opciones: { onConflict: string; ignoreDuplicates: boolean },
    ): PromiseLike<{ error: { message?: string } | null }>
  }
}

export interface OpcionesBandeja {
  chunkSize?: number
  log?: (...args: unknown[]) => void
}

export interface ResultadoBandeja {
  guardadas: number
  fallidas: number
}

function texto(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

/**
 * Convierte entradas en filas listas para insertar: descarta las que no tienen destinatario o
 * título, toma el tipo de `data.type` (o 'general'), recorta espacios, corta título y cuerpo a
 * su largo máximo y deduplica en la misma llamada (p. ej. un perfil con varios dispositivos),
 * quedándose con la primera: por (usuario, clave) si hay clave, si no por (usuario, título,
 * cuerpo, tipo).
 */
export function filasBandeja(entradas: Iterable<EntradaBandeja>): FilaBandeja[] {
  const filas: FilaBandeja[] = []
  const vistas = new Set<string>()
  for (const e of entradas) {
    const usuario_id = texto(e?.usuarioId)
    const titulo = texto(e?.titulo).slice(0, TITULO_MAX)
    if (!usuario_id || !titulo) continue
    const cuerpo = texto(e.cuerpo).slice(0, CUERPO_MAX)
    const data = e.data && typeof e.data === 'object' ? e.data : {}
    const tipo = texto(data.type) || 'general'
    const clave = texto(e.clave).slice(0, CLAVE_MAX) || null
    const llave = clave !== null
      ? JSON.stringify(['clave', usuario_id, clave])
      : JSON.stringify(['texto', usuario_id, titulo, cuerpo, tipo])
    if (vistas.has(llave)) continue
    vistas.add(llave)
    filas.push({ usuario_id, tipo, titulo, cuerpo, data, clave })
  }
  return filas
}

/** Una entrada por destinatario distinto con el mismo mensaje (y la misma clave, si la hay). */
export function entradasParaUsuarios(ids: Iterable<string>, msg: MensajeBandeja): EntradaBandeja[] {
  const out: EntradaBandeja[] = []
  const vistos = new Set<string>()
  for (const id of ids) {
    if (!id || vistos.has(id)) continue
    vistos.add(id)
    out.push({
      usuarioId: id,
      titulo: msg.titulo,
      cuerpo: msg.cuerpo,
      ...(msg.data ? { data: msg.data } : {}),
      ...(msg.clave ? { clave: msg.clave } : {}),
    })
  }
  return out
}

/** Inserta las entradas en la bandeja en chunks. Nunca lanza. */
export async function guardarEnBandeja(
  db: DbBandeja,
  entradas: Iterable<EntradaBandeja>,
  opciones: OpcionesBandeja = {},
): Promise<ResultadoBandeja> {
  const log = opciones.log ?? ((...args: unknown[]) => console.error(...args))
  const tamano = opciones.chunkSize && opciones.chunkSize > 0 ? opciones.chunkSize : BANDEJA_CHUNK_SIZE
  let filas: FilaBandeja[]
  try {
    filas = filasBandeja(entradas ?? [])
  } catch (e) {
    log('bandeja: entradas inválidas:', e)
    return { guardadas: 0, fallidas: 0 }
  }

  // Las filas con clave van por upsert sin pisar (un duplicado ignorado no es una falla).
  const lotes: { chunk: FilaBandeja[]; conClave: boolean }[] = []
  for (const conClave of [true, false]) {
    const grupo = filas.filter((f) => (f.clave !== null) === conClave)
    for (let i = 0; i < grupo.length; i += tamano) lotes.push({ chunk: grupo.slice(i, i + tamano), conClave })
  }

  // Un pedido: null si salió bien, si no el motivo (error devuelto o excepción). Nunca lanza.
  const escribir = async (filasPedido: FilaBandeja[], conClave: boolean): Promise<unknown> => {
    try {
      const tabla = db.from(BANDEJA_TABLA)
      const { error } = conClave
        ? await tabla.upsert(filasPedido, { onConflict: BANDEJA_ON_CONFLICT, ignoreDuplicates: true })
        : await tabla.insert(filasPedido)
      return error ? (error.message ?? error) : null
    } catch (e) {
      return e
    }
  }

  let guardadas = 0
  let fallidas = 0
  for (let l = 0; l < lotes.length; l++) {
    const { chunk, conClave } = lotes[l]
    const motivo = await escribir(chunk, conClave)
    if (motivo === null) {
      guardadas += chunk.length
      continue
    }
    log('bandeja: error guardando', chunk.length, 'filas:', motivo)
    if (chunk.length === 1) {
      fallidas++
      continue
    }
    // Una fila mala (p. ej. un perfil borrado a mitad del envío: FK) hace fallar el pedido entero:
    // se reintenta de a una para guardar las demás.
    // Si las primeras REINTENTOS_FILA_MAX fallan todas, se corta: base caída, no una fila mala.
    let algunaSalio = false
    for (let i = 0; i < chunk.length; i++) {
      const fila = chunk[i]
      const motivoFila = await escribir([fila], conClave)
      if (motivoFila === null) {
        guardadas++
        algunaSalio = true
        continue
      }
      fallidas++
      log('bandeja: no se pudo guardar la fila de', fila.usuario_id, ':', motivoFila)
      if (!algunaSalio && i + 1 >= REINTENTOS_FILA_MAX) {
        const restantes = chunk.length - (i + 1) + lotes.slice(l + 1).reduce((n, x) => n + x.chunk.length, 0)
        fallidas += restantes
        log(`bandeja: ${REINTENTOS_FILA_MAX} filas seguidas fallaron; se abandonan ${restantes} filas más (base caída?)`)
        return { guardadas, fallidas }
      }
    }
  }
  return { guardadas, fallidas }
}
