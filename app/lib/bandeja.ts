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

// Actualización optimista de "marcar todas como leídas": no muta el original.
export function marcarLeidasLocal(items: readonly ItemBandeja[], leidaAt: string): ItemBandeja[] {
  return items.map(it => (it.leida_at ? it : { ...it, leida_at: leidaAt }))
}

export function debeRecargar(cargadoAt: number | null, ahora: number, forzar: boolean): boolean {
  if (forzar || cargadoAt === null) return true
  return ahora - cargadoAt >= RECARGA_MIN_MS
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
