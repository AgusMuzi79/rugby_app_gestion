// Lógica pura de la bandeja de notificaciones (campana del Header y pantalla
// /bandeja). Cada push que manda el club queda guardado por destinatario en
// bandeja_notificaciones (migración 20261209000000). Sin imports de React
// Native: se verifica con bandeja.check.ts.

export const LIMITE_BANDEJA = 50

// Varias campanas montadas (una por pestaña) no repiten la lectura: entre una
// carga y la siguiente pasan al menos 15 s, salvo que sea forzada.
export const RECARGA_MIN_MS = 15_000

export const RUTA_BANDEJA = '/bandeja'

export interface ItemBandeja {
  id:         string
  tipo:       string
  titulo:     string
  cuerpo:     string
  data:       Record<string, unknown>
  leida_at:   string | null
  created_at: string
}

export function etiquetaBadge(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return ''
  return n > 9 ? '9+' : String(Math.floor(n))
}

function dosDigitos(n: number): string {
  return String(n).padStart(2, '0')
}

function mismoDia(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

// Fecha corta para la lista, en la hora local del teléfono (Argentina).
// Menos de un minuto: "Recién"; menos de una hora: "Hace N min"; menos de 24 h:
// "Hace N h"; el día calendario anterior: "Ayer"; si no, dd/mm (con el año si
// es de otro año).
export function fechaRelativa(iso: string, ahora: Date): string {
  const fecha = new Date(iso)
  if (Number.isNaN(fecha.getTime())) return ''
  const diffMs = ahora.getTime() - fecha.getTime()
  if (diffMs < 60_000) return 'Recién'
  const minutos = Math.floor(diffMs / 60_000)
  if (minutos < 60) return `Hace ${minutos} min`
  const horas = Math.floor(minutos / 60)
  if (horas < 24) return `Hace ${horas} h`
  const ayer = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() - 1)
  if (mismoDia(fecha, ayer)) return 'Ayer'
  const dm = `${dosDigitos(fecha.getDate())}/${dosDigitos(fecha.getMonth() + 1)}`
  return fecha.getFullYear() === ahora.getFullYear() ? dm : `${dm}/${fecha.getFullYear()}`
}

export function contarNoLeidas(items: readonly ItemBandeja[]): number {
  return items.reduce((n, it) => (it.leida_at ? n : n + 1), 0)
}

export function idsSinLeer(items: readonly ItemBandeja[]): string[] {
  return items.filter(it => !it.leida_at).map(it => it.id)
}

// Actualización optimista al marcar como leídas: sólo los ids que la persona
// vio (una fila que llegó después sigue sin leer). No muta el original.
export function marcarLeidasLocal(items: readonly ItemBandeja[], ids: readonly string[], leidaAt: string): ItemBandeja[] {
  const marcar = new Set(ids)
  return items.map(it => (!it.leida_at && marcar.has(it.id) ? { ...it, leida_at: leidaAt } : it))
}

// Una lectura que empezó antes de marcar puede traer como no leídas filas que
// ya se marcaron: se les aplica la marca local, sólo a esos ids.
export function aplicarMarcadas(items: readonly ItemBandeja[], marcadas: ReadonlyMap<string, string>): ItemBandeja[] {
  if (marcadas.size === 0) return [...items]
  return items.map(it => {
    const leidaAt = marcadas.get(it.id)
    return !it.leida_at && leidaAt ? { ...it, leida_at: leidaAt } : it
  })
}

// Falló el marcado en el servidor: esos ids vuelven a no leídos.
export function desmarcarLocal(items: readonly ItemBandeja[], ids: readonly string[]): ItemBandeja[] {
  const desmarcar = new Set(ids)
  return items.map(it => (desmarcar.has(it.id) && it.leida_at ? { ...it, leida_at: null } : it))
}

export function debeRecargar(cargadoAt: number | null, ahora: number, forzar: boolean): boolean {
  if (forzar || cargadoAt === null) return true
  return ahora - cargadoAt >= RECARGA_MIN_MS
}

// Qué hace cargar(): con una lectura en vuelo, una forzada (p. ej. llegó un
// push) encadena otra lectura después, para no quedarse con datos de antes del
// push; una no forzada espera la que está en vuelo.
export type AccionCarga = 'leer' | 'esperar' | 'encadenar' | 'omitir'

export function accionCarga(args: {
  enVuelo:   boolean
  forzar:    boolean
  cargadoAt: number | null
  ahora:     number
}): AccionCarga {
  if (args.enVuelo) return args.forzar ? 'encadenar' : 'esperar'
  return debeRecargar(args.cargadoAt, args.ahora, args.forzar) ? 'leer' : 'omitir'
}

// Destino del guard raíz que es el inicio de un rol (no un paso de auth).
export function esDestinoDeRol(destino: string | null): boolean {
  if (!destino) return false
  return destino.startsWith('/(') && !destino.startsWith('/(auth)')
}

// La bandeja vive en la raíz (fuera de los grupos de rol), así que el guard la
// vería como "fuera de su destino" y la mandaría al inicio del rol. Estando en
// la bandeja con la sesión lista (destino de rol), no se redirige; un paso de
// auth pendiente (términos, mail, acceso restringido, login) sí.
export function rutaLibreDelGuard(destino: string | null, segmentos: readonly string[]): boolean {
  return segmentos[0] === RUTA_BANDEJA.slice(1) && esDestinoDeRol(destino)
}
