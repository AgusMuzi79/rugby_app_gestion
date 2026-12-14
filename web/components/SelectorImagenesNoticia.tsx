'use client'

import { errorTamano } from '@/lib/imagenSubida'
import { agregarImagenes, MAX_IMAGENES_NOTICIA } from '@/lib/noticiaSubcomision'

// Image picker for the "nueva noticia" forms of the web panels (Subcomisión,
// Secretaría): up to MAX_IMAGENES_NOTICIA files with preview and QUITAR.
// Files over 10 MB are skipped with a message; the rest are shrunk on upload
// (lib/imagenesNoticia.ts). The parent keeps the list and, when the form
// closes, calls liberarImagenes so the preview object URLs are revoked.

export interface ImagenElegida {
  file:    File
  preview: string // object URL, revoked when removed
}

export function liberarImagenes(imagenes: ImagenElegida[]) {
  imagenes.forEach(img => URL.revokeObjectURL(img.preview))
}

export default function SelectorImagenesNoticia({
  imagenes,
  onChange,
  onError,
  deshabilitado = false,
}: {
  imagenes: ImagenElegida[]
  onChange: (imagenes: ImagenElegida[]) => void
  // Message about files that were left out ('' when every picked file fit).
  onError:  (mensaje: string) => void
  // While saving: hides AGREGAR and QUITAR. The upload already took a snapshot
  // of the list, so changes made now would be lost.
  deshabilitado?: boolean
}) {
  const restantes = MAX_IMAGENES_NOTICIA - imagenes.length

  const handleElegir = (e: React.ChangeEvent<HTMLInputElement>) => {
    const elegidos = Array.from(e.target.files ?? [])
    // Reset so the same file can be picked again after removing it.
    e.target.value = ''
    if (elegidos.length === 0) return
    const validos = elegidos.filter(f => !errorTamano(f.size))
    const errores: string[] = []
    if (validos.length < elegidos.length) {
      errores.push(elegidos.length === 1
        ? (errorTamano(elegidos[0].size) ?? '')
        : 'Algunas imágenes pesan más de 10 MB y no se agregaron.')
    }
    const nuevas = validos.map(file => ({ file, preview: URL.createObjectURL(file) }))
    const { lista, descartadas } = agregarImagenes(imagenes, nuevas)
    if (descartadas > 0) {
      liberarImagenes(nuevas.slice(nuevas.length - descartadas))
      errores.push(`Podés agregar hasta ${MAX_IMAGENES_NOTICIA} imágenes; las demás no se agregaron.`)
    }
    onError(errores.join(' '))
    if (lista.length !== imagenes.length) onChange(lista)
  }

  const quitarImagen = (indice: number) => {
    const quitada = imagenes[indice]
    if (quitada) URL.revokeObjectURL(quitada.preview)
    onChange(imagenes.filter((_, i) => i !== indice))
  }

  return (
    <div>
      <p className="font-lora text-xs tracking-widest text-tinta/50 block mb-2">
        IMÁGENES (OPCIONAL, HASTA {MAX_IMAGENES_NOTICIA})
      </p>
      {imagenes.length > 0 && (
        <ul className="grid grid-cols-3 gap-3 mb-3">
          {imagenes.map((img, i) => (
            <li key={img.preview}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={img.preview} alt={`Imagen ${i + 1}`} className="w-full aspect-square object-cover" />
              {!deshabilitado && <button
                type="button"
                onClick={() => quitarImagen(i)}
                aria-label={`Quitar imagen ${i + 1}`}
                className="font-lora text-xs tracking-widest text-rojo-texto hover:text-rojo-texto mt-1"
              >
                QUITAR
              </button>}
            </li>
          ))}
        </ul>
      )}
      {restantes > 0 && !deshabilitado && (
        // sr-only en vez de hidden: el input sigue alcanzable con Tab, y
        // el foco se ve en la etiqueta que hace de botón.
        <label className="flex items-center justify-center border border-dashed border-gris-claro py-6 cursor-pointer hover:border-tinta/40 transition-colors focus-within:outline-2 focus-within:outline-oro focus-within:outline-offset-2">
          <span className="font-lora text-xs tracking-widest text-oro">
            {imagenes.length === 0 ? '+ AGREGAR IMÁGENES' : `+ AGREGAR MÁS (QUEDAN ${restantes})`}
          </span>
          <input
            type="file"
            accept="image/*"
            multiple
            onChange={handleElegir}
            className="sr-only"
          />
        </label>
      )}
    </div>
  )
}
