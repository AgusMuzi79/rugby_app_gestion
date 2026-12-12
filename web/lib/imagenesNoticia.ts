// Upload and cleanup of noticia images for the web panels that publish
// (Subcomisión, Secretaría). Each file is shrunk in the browser first
// (lib/imagenSubida.ts) and goes to the public 'noticias-imagenes' bucket
// under {autorId}/{timestamp}-{i}.{ext}, in order. Same contract as the app
// copy (app/lib/imagenesNoticia.ts). Pure rules live in lib/noticiaSubcomision.ts.

import { supabase } from '@/lib/supabase'
import { prepararImagen } from '@/lib/imagenSubida'
import { mensajeFalloSubida } from '@/lib/noticiaSubcomision'

export const BUCKET_NOTICIAS = 'noticias-imagenes'

export type ResultadoSubida =
  | { ok: true;  paths: string[] }
  | { ok: false; mensaje: string }

// Removes uploaded images (best effort: a failure only leaves orphan files).
export async function borrarImagenesNoticia(paths: string[]): Promise<void> {
  if (paths.length === 0) return
  const { error } = await supabase.storage.from(BUCKET_NOTICIAS).remove(paths)
  if (error) console.warn('noticias: image cleanup failed', error.message)
}

// Uploads the files in order. If one fails (including a file the browser
// cannot prepare), the ones already uploaded are removed and the message says
// which one failed.
export async function subirImagenesNoticia(autorId: string, files: File[]): Promise<ResultadoSubida> {
  const subidas: string[] = []
  const inicio = Date.now()
  for (const [i, file] of files.entries()) {
    let path = ''
    let fallo = false
    try {
      const subir = await prepararImagen(file)
      const ext   = subir.name.split('.').pop() ?? 'jpg'
      path = `${autorId}/${inicio}-${i}.${ext}`
      const { error } = await supabase.storage
        .from(BUCKET_NOTICIAS)
        .upload(path, subir, { contentType: subir.type })
      fallo = !!error
    } catch (err) {
      console.warn('noticias: image preparation failed', err)
      fallo = true
    }
    if (fallo) {
      await borrarImagenesNoticia(subidas)
      return { ok: false, mensaje: mensajeFalloSubida(i, files.length) }
    }
    subidas.push(path)
  }
  return { ok: true, paths: subidas }
}

// Public URL of a stored image path.
export function urlImagenNoticia(path: string): string {
  return supabase.storage.from(BUCKET_NOTICIAS).getPublicUrl(path).data.publicUrl
}
