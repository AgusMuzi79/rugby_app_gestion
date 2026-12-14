import { useState, useCallback, useEffect } from 'react'
import { Alert } from 'react-native'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/authStore'
import {
  buildNoticiaSubcomision,
  camposImagenesNoticia,
  pathsImagenesNoticia,
  MAX_IMAGENES_NOTICIA,
} from '@/lib/noticiaSubcomision'
import { resultadoBorrado } from '@/lib/comunicadosAdmin'
import { borrarImagenesNoticia, subirImagenesNoticia, urlImagenNoticia } from '@/lib/imagenesNoticia'
import { useRefreshOnFocus } from './useRefreshOnFocus'
import { useEstadoCarga } from './useEstadoCarga'

export interface NoticiaSubco {
  id:           string
  titulo:       string
  cuerpo:       string
  etiquetas:    string[]
  created_at:   string
  imagen_path:  string | null
  // Storage paths of the images (`imagenes`, or the legacy imagen_path), in order.
  imagenes:     string[]
  imagenesUrls: string[]
  destacada_hasta: string | null
}

const LIMITE = 50

// Subcomisión noticias: optional images (up to MAX_IMAGENES_NOTICIA) uploaded
// first, in order, to the public 'noticias-imagenes' bucket under
// {uid}/{timestamp}-{i}.jpg, then a single insert published immediately to
// every member. The 'noticia_publicada' push is sent only when the caller
// passes notificar = true (the "Enviar notificación" checkbox, unchecked by
// default). destacar = true ("Destacar noticia") sets destacada_hasta so the
// item goes first in the member feed for DIAS_DESTACADA days.
// Payload rules (etiquetas from profiles.deporte, cuerpo '' when title-only)
// live in lib/noticiaSubcomision.ts.
export function useNoticiasSubcomision() {
  const { session } = useAuthStore()
  const [noticias, setNoticias]     = useState<NoticiaSubco[]>([])
  const [deporte, setDeporte]       = useState<string | null>(null)
  const { loading, refrescando, empezar, terminar } = useEstadoCarga()
  const [error, setError]           = useState<string | null>(null)
  const [publicando, setPublicando] = useState(false)

  const fetchNoticias = useCallback(async () => {
    empezar()
    setError(null)
    const { data, error: err } = await supabase
      .from('noticias')
      .select('id, titulo, cuerpo, etiquetas, created_at, imagen_path, imagenes, destacada_hasta')
      .order('created_at', { ascending: false })
      .limit(LIMITE)

    if (err) {
      setError(err.message)
      terminar()
      return
    }

    setNoticias((data ?? []).map(n => {
      const imagenes = pathsImagenesNoticia(n)
      return {
        ...n,
        imagenes,
        imagenesUrls: imagenes.map(urlImagenNoticia),
      }
    }))
    terminar()
  }, [empezar, terminar])

  const fetchDeporte = useCallback(async () => {
    if (!session?.user.id) return
    const { data, error: err } = await supabase
      .from('profiles')
      .select('deporte')
      .eq('id', session.user.id)
      .single()
    if (err) { setError(err.message); return }
    setDeporte(data?.deporte ?? null)
  }, [session?.user.id])

  useEffect(() => { void fetchNoticias() }, [fetchNoticias])
  useEffect(() => { void fetchDeporte() }, [fetchDeporte])
  useRefreshOnFocus(fetchNoticias)

  const publicar = useCallback(async (
    titulo: string,
    descripcion: string,
    imagenesUris: string[],
    notificar: boolean,
    destacar: boolean,
  ): Promise<boolean> => {
    const autorId = session?.user.id ?? ''
    // The local URIs only count here; the payload gets the storage paths below.
    const validacion = buildNoticiaSubcomision({ titulo, descripcion, deporte, autorId, imagenes: imagenesUris, destacar })
    if (!validacion.ok) {
      Alert.alert('Error', validacion.error === 'titulo_vacio'
        ? 'El título es obligatorio.'
        : validacion.error === 'demasiadas_imagenes'
          ? `Podés agregar hasta ${MAX_IMAGENES_NOTICIA} imágenes.`
          : 'Tu sesión expiró. Volvé a ingresar.')
      return false
    }

    setPublicando(true)

    // Upload in order; if one fails, the ones already uploaded are removed
    // (lib/imagenesNoticia.ts).
    const subida = await subirImagenesNoticia(autorId, imagenesUris)
    if (!subida.ok) {
      Alert.alert('Error', subida.mensaje)
      setPublicando(false)
      return false
    }
    const subidas = subida.paths

    const fila = { ...validacion.payload, ...camposImagenesNoticia(subidas) }
    const { data, error: insertErr } = await supabase
      .from('noticias')
      .insert(fila)
      .select('id')
      .single()

    if (insertErr || !data) {
      Alert.alert('Error', insertErr?.message ?? 'No se pudo publicar la noticia.')
      await borrarImagenesNoticia(subidas)
      setPublicando(false)
      return false
    }

    // Push only when the author ticked the checkbox. The noticia is already
    // published; a push failure is reported but does not undo it.
    if (notificar) {
      const { error: pushErr } = await supabase.functions.invoke('notifications', {
        body: {
          type: 'noticia_publicada',
          payload: { titulo: fila.titulo, noticiaId: data.id, audiencia: 'todos' },
        },
      })
      if (pushErr) {
        Alert.alert('Noticia publicada', 'La noticia se publicó, pero no se pudo enviar la notificación a los socios.')
      }
    }

    await fetchNoticias()
    setPublicando(false)
    return true
  }, [session?.user.id, deporte, fetchNoticias])

  const eliminar = useCallback(async (noticia: NoticiaSubco) => {
    const { data, error: err } = await supabase.from('noticias').delete().eq('id', noticia.id).select('id')
    const resultado = resultadoBorrado(err, data)
    if (resultado === 'error') { Alert.alert('Error', err?.message ?? 'No se pudo eliminar la noticia.'); return }
    if (resultado === 'sin_filas') {
      Alert.alert('No se eliminó', 'No tenés permiso para eliminar esta noticia o ya no existe.')
      await fetchNoticias()
      return
    }
    // Orphan image cleanup only — the noticia is already gone.
    await borrarImagenesNoticia(noticia.imagenes)
    setNoticias(prev => prev.filter(n => n.id !== noticia.id))
  }, [fetchNoticias])

  return { noticias, deporte, loading, refrescando, error, publicar, publicando, eliminar, refetch: fetchNoticias }
}
