// Ficha del socio que ven los lectores (Gimnasio, Canchero, Buffet, Pileta):
// foto, nombre, número, categoría, estado/semáforo y servicios activos. Va en
// los escaneos válidos y también en los rechazos de un socio identificado
// (sin servicio, sin reserva, dado de baja), así el lector ve todo aunque no
// pase. "Código ya usado" no lleva ficha (ver index.ts: privacidad en la tablet). Lógica pura (ficha.check.ts); los campos sólo se
// suman, una app vieja ignora los que no conoce.

import { nombreVisible } from '../_shared/nombre-padron.ts'

export interface SocioFichaRow {
  numero_socio:     string
  estado:           string
  semaforo:         string | null
  foto_path:        string | null
  foto_validada:    boolean
  nombre_padron:    string | null
  categorias_socio: { nombre: string } | null
  profiles:         { nombre: string } | null
}

export interface FichaSocio {
  nombre:        string
  numero_socio:  string
  estado:        string
  semaforo:      string | null
  foto_path:     string | null
  foto_validada: boolean
  categoria:     string
  foto_url:      string | null
  servicios:     string[]
}

// Filas de `socio_servicios` con `servicios_opcionales ( nombre, activo )`
// embebido (objeto o arreglo según cómo lo infiera PostgREST). Devuelve los
// nombres de los servicios activos, sin repetir y ordenados.
export function nombresServicios(filas: unknown): string[] {
  if (!Array.isArray(filas)) return []
  const nombres = new Set<string>()
  for (const fila of filas) {
    if (!fila || typeof fila !== 'object') continue
    const embed = (fila as { servicios_opcionales?: unknown }).servicios_opcionales
    const servicios = Array.isArray(embed) ? embed : [embed]
    for (const s of servicios) {
      if (!s || typeof s !== 'object') continue
      const { nombre, activo } = s as { nombre?: unknown; activo?: unknown }
      if (activo === false || typeof nombre !== 'string') continue
      const limpio = nombre.trim()
      if (limpio) nombres.add(limpio)
    }
  }
  return [...nombres].sort((a, b) => a.localeCompare(b, 'es'))
}

export function fichaSocio(row: SocioFichaRow, fotoUrl: string | null, servicios: string[]): FichaSocio {
  return {
    // Mismo nombre que el carnet: el del padrón, con el del perfil de respaldo.
    nombre:        nombreVisible(row.nombre_padron, row.profiles?.nombre),
    numero_socio:  row.numero_socio,
    estado:        row.estado,
    semaforo:      row.semaforo,
    foto_path:     row.foto_path,
    foto_validada: row.foto_validada,
    categoria:     row.categorias_socio?.nombre ?? '—',
    foto_url:      fotoUrl,
    servicios,
  }
}

export function respuestaValida<E extends Record<string, unknown>>(ficha: FichaSocio, extra: E = {} as E) {
  return { ...ficha, ...extra, valido: true as const }
}

// `valido` y `motivo` van al final: un extra nunca los pisa.
export function respuestaDenegada<E extends Record<string, unknown>>(ficha: FichaSocio, motivo: string, extra: E = {} as E) {
  return { ...ficha, ...extra, valido: false as const, motivo }
}
