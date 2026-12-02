// Bandeja de notificaciones del usuario logueado: la comparten la campana del
// Header (una por pantalla) y la pantalla /bandeja. Los errores quedan en
// `error`, nunca se tiran. Se vacía sola al cambiar de cuenta o cerrar sesión.

import { create } from 'zustand'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/authStore'
import { mensajeErrorCarga } from './errorCarga'
import {
  contarNoLeidas, debeRecargar, marcarLeidasLocal, LIMITE_BANDEJA, type ItemBandeja,
} from './bandeja'

interface BandejaState {
  userId:    string | null
  items:     ItemBandeja[]
  noLeidas:  number
  cargando:  boolean
  error:     string | null
  cargadoAt: number | null
  cargar:    (opciones?: { forzar?: boolean }) => Promise<void>
  marcarTodasLeidas: () => Promise<void>
  reset:     () => void
}

const VACIO = {
  userId: null, items: [], noLeidas: 0, cargando: false, error: null, cargadoAt: null,
} satisfies Partial<BandejaState>

// Una sola lectura en vuelo por cuenta: quien llama mientras tanto espera la misma.
let enVuelo: { userId: string; promesa: Promise<void> } | null = null
// Sube con cada "marcar todas": una lectura que empezó antes y termina después
// no vuelve a pintar como no leídas filas que ya se marcaron.
let marcadoGen = 0

function usuarioActual(): string | null {
  return useAuthStore.getState().session?.user?.id ?? null
}

async function leer(userId: string): Promise<void> {
  const genAlEmpezar = marcadoGen
  useBandejaStore.setState({ cargando: true })
  try {
    // La tabla todavía no está en database.types.ts (los tipos de producción
    // rompen otros hooks si se regeneran): se lee sin tipar.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any)
      .from('bandeja_notificaciones')
      .select('id, tipo, titulo, cuerpo, data, leida_at, created_at')
      .eq('usuario_id', userId)
      .order('created_at', { ascending: false })
      .limit(LIMITE_BANDEJA)
    // Cambió la cuenta mientras se esperaba: la respuesta no es de esta.
    if (usuarioActual() !== userId) return
    if (error) {
      useBandejaStore.setState({ error: mensajeErrorCarga('las notificaciones', error) })
      return
    }
    let items = ((data ?? []) as ItemBandeja[]).map(it => ({ ...it, data: it.data ?? {}, cuerpo: it.cuerpo ?? '' }))
    if (marcadoGen !== genAlEmpezar) items = marcarLeidasLocal(items, new Date().toISOString())
    useBandejaStore.setState({
      userId, items, noLeidas: contarNoLeidas(items), error: null, cargadoAt: Date.now(),
    })
  } catch (e) {
    if (usuarioActual() === userId) {
      useBandejaStore.setState({ error: mensajeErrorCarga('las notificaciones', e) })
    }
  } finally {
    if (usuarioActual() === userId) useBandejaStore.setState({ cargando: false })
  }
}

export const useBandejaStore = create<BandejaState>((set, get) => ({
  ...VACIO,

  cargar: async (opciones) => {
    const userId = usuarioActual()
    if (!userId) { get().reset(); return }
    if (get().userId !== userId) set({ ...VACIO, userId })
    if (enVuelo?.userId === userId) return enVuelo.promesa
    if (!debeRecargar(get().cargadoAt, Date.now(), !!opciones?.forzar)) return
    const promesa = leer(userId).finally(() => {
      if (enVuelo?.promesa === promesa) enVuelo = null
    })
    enVuelo = { userId, promesa }
    return promesa
  },

  marcarTodasLeidas: async () => {
    const userId = usuarioActual()
    const previo = get()
    if (!userId || previo.userId !== userId || previo.noLeidas === 0) return
    marcadoGen++
    set({ items: marcarLeidasLocal(previo.items, new Date().toISOString()), noLeidas: 0 })
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('marcar_bandeja_leida')
      if (error) throw error
    } catch (e) {
      // Falló: el contador vuelve a lo que el servidor tiene; la próxima
      // carga lo resincroniza.
      console.warn('[bandeja] marcar leídas:', e)
      if (usuarioActual() === userId && get().noLeidas === 0) {
        set({ items: previo.items, noLeidas: previo.noLeidas })
      }
    }
  },

  reset: () => {
    marcadoGen++
    set({ ...VACIO })
  },
}))

// Cerrar sesión o cambiar de cuenta vacía la bandeja: nunca se ven los avisos
// de la cuenta anterior.
useAuthStore.subscribe((estado, anterior) => {
  const id = estado.session?.user?.id ?? null
  if (id !== (anterior.session?.user?.id ?? null) && useBandejaStore.getState().userId !== id) {
    useBandejaStore.getState().reset()
  }
})
