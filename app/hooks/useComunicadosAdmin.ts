import { useState, useCallback, useEffect } from 'react'
import { Alert } from 'react-native'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/authStore'
import {
  normalizarAudiencia,
  resultadoBorrado,
  type AudienciaComunicado,
  type AudienciaMostrada,
} from '@/lib/comunicadosAdmin'
import { camposImagenesNoticia, MAX_IMAGENES_NOTICIA, pathsImagenesNoticia } from '@/lib/noticiaSubcomision'
import { borrarImagenesNoticia, subirImagenesNoticia } from '@/lib/imagenesNoticia'
import { useRefreshOnFocus } from './useRefreshOnFocus'
import { useEstadoCarga } from './useEstadoCarga'

export type { AudienciaComunicado, AudienciaMostrada }

export interface Comunicado {
  id:         string
  titulo:     string
  cuerpo:     string
  audiencia:  AudienciaMostrada
  publicada:  boolean
  created_at: string
  // Storage paths of the images (`imagenes`, or the legacy imagen_path), in order.
  imagenes:   string[]
}

// Admin comunicados: noticias published straight away (no draft step) with an
// explicit audience. RLS: noticias_insert_staff / noticias_select_staff /
// noticias_delete_staff include 'admin'. Push goes through the existing
// `notifications` Edge Function (noticia_publicada), which admits admin and
// fans out to coordinador/entrenador/manager for 'cuerpo_tecnico' and to
// socios for 'todos'.
export function useComunicadosAdmin() {
  const { session } = useAuthStore()
  const [comunicados, setComunicados] = useState<Comunicado[]>([])
  const { loading, refrescando, empezar, terminar } = useEstadoCarga()
  const [errorCarga, setErrorCarga]   = useState<string | null>(null)
  const [publicando, setPublicando]   = useState(false)

  const fetchComunicados = useCallback(async () => {
    empezar()
    try {
      const { data, error } = await supabase
        .from('noticias')
        .select('id, titulo, cuerpo, audiencia, publicada, created_at, imagen_path, imagenes')
        .order('created_at', { ascending: false })
        .limit(50)

      // A failed read clears the list so it is not mistaken for current data.
      if (error) {
        setErrorCarga(error.message)
        setComunicados([])
      } else {
        setErrorCarga(null)
        setComunicados((data ?? []).map(n => ({
          id:         n.id,
          titulo:     n.titulo,
          cuerpo:     n.cuerpo,
          publicada:  n.publicada,
          created_at: n.created_at,
          audiencia:  normalizarAudiencia(n.audiencia),
          imagenes:   pathsImagenesNoticia(n),
        })))
      }
    } catch (e) {
      setErrorCarga(e instanceof Error ? e.message : 'Error de conexión.')
      setComunicados([])
    } finally {
      terminar()
    }
  }, [empezar, terminar])

  useEffect(() => { fetchComunicados() }, [fetchComunicados])
  useRefreshOnFocus(fetchComunicados)

  const publicar = useCallback(async (
    titulo: string,
    cuerpo: string,
    audiencia: AudienciaComunicado,
    imagenesUris: string[] = [],
  ): Promise<boolean> => {
    if (!session?.user.id) return false
    if (imagenesUris.length > MAX_IMAGENES_NOTICIA) {
      Alert.alert('Error', `Podés agregar hasta ${MAX_IMAGENES_NOTICIA} imágenes.`)
      return false
    }
    setPublicando(true)

    // Images go up first, in order (lib/imagenesNoticia.ts); if the insert
    // fails afterwards they are removed again.
    let subidas: string[] = []
    try {
      const subida = await subirImagenesNoticia(session.user.id, imagenesUris)
      if (!subida.ok) {
        Alert.alert('Error', subida.mensaje)
        return false
      }
      subidas = subida.paths

      const { data, error } = await supabase
        .from('noticias')
        .insert({
          titulo:    titulo.trim(),
          cuerpo:    cuerpo.trim(),
          etiquetas: [],
          audiencia,
          autor_id:  session.user.id,
          publicada: true,
          ...camposImagenesNoticia(subidas),
        })
        .select('id')
        .single()

      if (error || !data) {
        await borrarImagenesNoticia(subidas)
        Alert.alert('Error', error?.message ?? 'No se pudo publicar el comunicado.')
        return false
      }
      // The row now points at these files: a later failure must not delete them.
      subidas = []

      // Fire & forget: a push failure does not undo the publication.
      void supabase.functions.invoke('notifications', {
        body: { type: 'noticia_publicada', payload: { titulo: titulo.trim(), noticiaId: data.id, audiencia } },
      })

      await fetchComunicados()
      return true
    } catch (e) {
      await borrarImagenesNoticia(subidas)
      Alert.alert('Error', e instanceof Error ? e.message : 'No se pudo publicar el comunicado.')
      return false
    } finally {
      setPublicando(false)
    }
  }, [session, fetchComunicados])

  const eliminar = useCallback(async (id: string): Promise<boolean> => {
    const imagenes = comunicados.find(c => c.id === id)?.imagenes ?? []
    let data: { id: string }[] | null = null
    let error: { message: string } | null = null
    try {
      ({ data, error } = await supabase.from('noticias').delete().eq('id', id).select('id'))
    } catch (e) {
      Alert.alert('Error', e instanceof Error ? e.message : 'No se pudo eliminar el comunicado.')
      return false
    }
    const resultado = resultadoBorrado(error, data)

    if (resultado === 'error') {
      Alert.alert('Error', error?.message ?? 'No se pudo eliminar el comunicado.')
      return false
    }
    if (resultado === 'sin_filas') {
      Alert.alert(
        'No se pudo eliminar',
        'El comunicado no se eliminó: no tenés permiso o ya había sido eliminado.',
      )
      await fetchComunicados()
      return false
    }
    // Orphan image cleanup only — the comunicado is already gone.
    await borrarImagenesNoticia(imagenes)
    setComunicados(prev => prev.filter(c => c.id !== id))
    return true
  }, [comunicados, fetchComunicados])

  return { comunicados, loading, refrescando, errorCarga, publicando, publicar, eliminar, refetch: fetchComunicados }
}
