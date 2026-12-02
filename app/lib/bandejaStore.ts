// Bandeja de notificaciones del usuario logueado: la comparten la campana del
// Header (una por pantalla) y la pantalla /bandeja. Los errores quedan en
// `error`, nunca se tiran. Se vacía sola al cambiar de cuenta o cerrar sesión.

import { create } from 'zustand'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/authStore'
import { mensajeErrorCarga } from './errorCarga'
import {
  accionCarga, aplicarMarcadas, contarNoLeidas, desmarcarLocal, marcarLeidasLocal,
  LIMITE_BANDEJA, type ItemBandeja,
} from './bandeja'

interface BandejaState {
  userId:    string | null
  items:     ItemBandeja[]
  noLeidas:  number
  cargando:  boolean
  error:     string | null
  cargadoAt: number | null
  cargar:    (opciones?: { forzar?: boolean }) => Promise<void>
  // Marca como leídas exactamente las filas que la persona vio.
  marcarLeidas: (ids: readonly string[]) => Promise<void>
  reset:     () => void
}

const VACIO = {
  userId: null, items: [], noLeidas: 0, cargando: false, error: null, cargadoAt: null,
} satisfies Partial<BandejaState>

// Una sola lectura en vuelo por cuenta: quien llama sin forzar espera la misma;
// una forzada encadena una única lectura nueva después (`encadenada`), que
// comparten todas las forzadas que lleguen mientras tanto.
interface LecturaEnVuelo {
  userId:     string
  promesa:    Promise<void>
  encadenada: Promise<void> | null
}
let enVuelo: LecturaEnVuelo | null = null
// Ids marcados como leídos en esta sesión (id -> leida_at local): una lectura
// que empezó antes de marcar y termina después no los vuelve a pintar como no
// leídos. Sólo esos ids: una fila nueva que nadie vio sigue sin leer.
let marcadas = new Map<string, string>()

function usuarioActual(): string | null {
  return useAuthStore.getState().session?.user?.id ?? null
}

async function leer(userId: string): Promise<void> {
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
    const crudos = ((data ?? []) as ItemBandeja[]).map(it => ({ ...it, data: it.data ?? {}, cuerpo: it.cuerpo ?? '' }))
    const items = aplicarMarcadas(crudos, marcadas)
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

function lanzarLectura(userId: string): Promise<void> {
  const promesa: Promise<void> = leer(userId).finally(() => {
    if (enVuelo?.promesa === promesa) enVuelo = null
  })
  enVuelo = { userId, promesa, encadenada: null }
  return promesa
}

export const useBandejaStore = create<BandejaState>((set, get) => ({
  ...VACIO,

  cargar: async (opciones) => {
    const userId = usuarioActual()
    if (!userId) { get().reset(); return }
    if (get().userId !== userId) set({ ...VACIO, userId })
    const actual = enVuelo?.userId === userId ? enVuelo : null
    switch (accionCarga({
      enVuelo: !!actual, forzar: !!opciones?.forzar, cargadoAt: get().cargadoAt, ahora: Date.now(),
    })) {
      case 'omitir':
        return
      case 'esperar':
        return actual!.promesa
      case 'encadenar':
        // La lectura en vuelo puede haber salido antes del push: otra después.
        actual!.encadenada ??= actual!.promesa.then(() => {
          if (usuarioActual() !== userId) return
          // Si otra lectura arrancó al terminar la anterior, ya es posterior.
          return enVuelo?.userId === userId ? enVuelo.promesa : lanzarLectura(userId)
        })
        return actual!.encadenada
      case 'leer':
        return lanzarLectura(userId)
    }
  },

  marcarLeidas: async (ids) => {
    const userId = usuarioActual()
    const previo = get()
    if (!userId || previo.userId !== userId || ids.length === 0) return
    const leidaAt = new Date().toISOString()
    for (const id of ids) marcadas.set(id, leidaAt)
    const items = marcarLeidasLocal(previo.items, ids, leidaAt)
    set({ items, noLeidas: contarNoLeidas(items) })
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('marcar_bandeja_leida', { p_ids: ids })
      if (error) throw error
    } catch (e) {
      // Falló: esos ids vuelven a no leídos; la próxima carga resincroniza.
      console.warn('[bandeja] marcar leídas:', e)
      if (usuarioActual() !== userId) return
      for (const id of ids) marcadas.delete(id)
      const revertidos = desmarcarLocal(get().items, ids)
      set({ items: revertidos, noLeidas: contarNoLeidas(revertidos) })
    }
  },

  reset: () => {
    marcadas = new Map()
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
