// Upload and cleanup of noticia images, shared by every role that publishes
// (Subcomisión, Secretaría, admin comunicados). Images go to the public
// 'noticias-imagenes' bucket under {autorId}/{timestamp}-{i}.jpg, in order.
// Storage policies: secretaria/subcomision/admin may write anywhere in the
// bucket (20260601000002_socios_storage.sql); buffet only under its own uid
// (20260917000000_buffet_promos_imagenes.sql).
// The pure rules (max images, column mapping, messages) live in
// lib/noticiaSubcomision.ts.

import * as FileSystem from 'expo-file-system/legacy'
import { supabase } from '@/lib/supabase'
import { mensajeFalloSubida } from '@/lib/noticiaSubcomision'

export const BUCKET_NOTICIAS = 'noticias-imagenes'

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes  = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export type ResultadoSubida =
  | { ok: true;  paths: string[] }
  | { ok: false; mensaje: string }

// Removes uploaded images (best effort: a failure only leaves orphan files).
export async function borrarImagenesNoticia(paths: string[]): Promise<void> {
  if (paths.length === 0) return
  const { error } = await supabase.storage.from(BUCKET_NOTICIAS).remove(paths)
  if (error) console.warn('noticias: image cleanup failed', error.message)
}

// Uploads the local images in order. If one fails, the ones already uploaded
// are removed so no orphan files are left, and the message says which failed.
export async function subirImagenesNoticia(autorId: string, uris: string[]): Promise<ResultadoSubida> {
  const subidas: string[] = []
  const inicio = Date.now()
  for (const [i, uri] of uris.entries()) {
    try {
      const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' })
      const path   = `${autorId}/${inicio}-${i}.jpg`
      const { error } = await supabase.storage
        .from(BUCKET_NOTICIAS)
        .upload(path, decodeBase64(base64), { contentType: 'image/jpeg' })
      if (error) throw error
      subidas.push(path)
    } catch {
      await borrarImagenesNoticia(subidas)
      return { ok: false, mensaje: mensajeFalloSubida(i, uris.length) }
    }
  }
  return { ok: true, paths: subidas }
}

// Public URL of a stored image path.
export function urlImagenNoticia(path: string): string {
  return supabase.storage.from(BUCKET_NOTICIAS).getPublicUrl(path).data.publicUrl
}
