// Bandeja de notificaciones: cada push que manda la app queda guardado por destinatario en
// `bandeja_notificaciones` (migración 20261209000000), para leerlo después desde la campana del
// Header. Se escribe una fila por perfil destinatario, tenga o no token de push.
//
// TypeScript puro: sin globals de Deno ni imports de Supabase. La base se recibe con un tipo
// estructural mínimo (`from(tabla).insert(filas)`), así que lo puede importar tanto una Edge
// Function (con el cliente service_role) como un check con tsx (ver bandeja.check.ts).
//
// Guardar en la bandeja NUNCA debe frenar ni hacer fallar el push: guardarEnBandeja no lanza,
// registra el error y devuelve cuántas filas se guardaron y cuántas fallaron.

export const BANDEJA_TABLA = 'bandeja_notificaciones'
export const BANDEJA_CHUNK_SIZE = 500
export const TITULO_MAX = 200
export const CUERPO_MAX = 1000

export interface EntradaBandeja {
  /** profiles.id del destinatario (= auth.uid()). */
  usuarioId: string
  titulo: string
  cuerpo: string
  /** Mismo `data` que lleva el push; `data.type` es el tipo de la fila. */
  data?: Record<string, unknown>
}

export interface FilaBandeja {
  usuario_id: string
  tipo: string
  titulo: string
  cuerpo: string
  data: Record<string, unknown>
}

export interface MensajeBandeja {
  titulo: string
  cuerpo: string
  data?: Record<string, unknown>
}

/** Cliente mínimo que necesita guardarEnBandeja (lo cumple el SupabaseClient). */
export interface DbBandeja {
  from(tabla: string): {
    insert(filas: FilaBandeja[]): PromiseLike<{ error: { message?: string } | null }>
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
 * su largo máximo y deduplica (usuario, título, cuerpo, tipo) repetidos en la misma llamada
 * (p. ej. un perfil con varios dispositivos), quedándose con la primera.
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
    const clave = JSON.stringify([usuario_id, titulo, cuerpo, tipo])
    if (vistas.has(clave)) continue
    vistas.add(clave)
    filas.push({ usuario_id, tipo, titulo, cuerpo, data })
  }
  return filas
}

/** Una entrada por destinatario distinto con el mismo mensaje. */
export function entradasParaUsuarios(ids: Iterable<string>, msg: MensajeBandeja): EntradaBandeja[] {
  const out: EntradaBandeja[] = []
  const vistos = new Set<string>()
  for (const id of ids) {
    if (!id || vistos.has(id)) continue
    vistos.add(id)
    out.push({ usuarioId: id, titulo: msg.titulo, cuerpo: msg.cuerpo, ...(msg.data ? { data: msg.data } : {}) })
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

  let guardadas = 0
  let fallidas = 0
  for (let i = 0; i < filas.length; i += tamano) {
    const chunk = filas.slice(i, i + tamano)
    try {
      const { error } = await db.from(BANDEJA_TABLA).insert(chunk)
      if (error) {
        log('bandeja: error guardando', chunk.length, 'filas:', error.message ?? error)
        fallidas += chunk.length
      } else {
        guardadas += chunk.length
      }
    } catch (e) {
      log('bandeja: excepción guardando', chunk.length, 'filas:', e)
      fallidas += chunk.length
    }
  }
  return { guardadas, fallidas }
}
