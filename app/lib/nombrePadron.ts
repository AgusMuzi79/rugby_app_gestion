// Nombre que muestra el carnet (auditoría UX socio, T12). El socio puede
// editar su nombre en Mi perfil (profiles.nombre), pero el carnet muestra el
// del padrón del club (socios.nombre_padron, lo escribe importar-socios). Si
// todavía no hay nombre del padrón (alta manual, sin importación) se usa el
// del perfil.

export function nombreCarnet(
  nombrePadron: string | null | undefined,
  nombrePerfil: string | null | undefined,
): string {
  const padron = (nombrePadron ?? '').trim()
  if (padron) return padron
  const perfil = (nombrePerfil ?? '').trim()
  return perfil || '—'
}

// The NUVIX roster stores "Surname Given names" in a single field, and so do
// the profiles the importer creates. With two words the split is certain;
// with three or more the surname may be compound ("Paz Blanco Clara") or the
// given name may be ("Velez Juan Pablo"), so the full name is returned rather
// than a wrong guess.
function palabras(nombre: string | null | undefined): string[] {
  return (nombre ?? '').trim().split(/\s+/).filter(Boolean)
}

export function nombrePila(nombre: string | null | undefined): string {
  const p = palabras(nombre)
  return p.length === 2 ? p[1] : p.join(' ')
}

function normalizar(palabra: string): string {
  return palabra.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

// Chip labels for a family selector: drops the leading words every name
// shares (the family surname, compound or not), so siblings read as
// "Violeta" / "Milena" instead of "Iglesias" / "Iglesias". With a single
// child the holder's name is the reference; with two or more it is ignored,
// since the holder may carry only part of a compound surname. At least one
// word of every name is always kept. Names without a shared prefix fall back
// to nombrePila.
export function etiquetasFamilia(nombres: string[], titular?: string | null): string[] {
  if (nombres.length === 0) return []
  const listas = nombres.map(palabras)
  const delTitular = palabras(titular)
  // A single name has nothing to be compared with unless the holder's is known.
  if (listas.length === 1 && delTitular.length === 0) return [nombrePila(nombres[0])]
  const referencia = listas.length === 1 ? [...listas, delTitular] : listas
  const tope = Math.min(...listas.map(l => l.length)) - 1
  let comunes = 0
  while (
    comunes < tope &&
    referencia.every(l => l[comunes] !== undefined && normalizar(l[comunes]) === normalizar(referencia[0][comunes]))
  ) comunes++

  return listas.map((l, i) => (comunes === 0 ? nombrePila(nombres[i]) : l.slice(comunes).join(' ')))
}

// 42703 = undefined_column de Postgres (PostgREST lo devuelve tal cual). Pasa
// si la app (OTA) llega antes que la migración que agrega nombre_padron: en
// ese caso se repite la consulta sin la columna en vez de romper el carnet.
export function esColumnaInexistente(error: { code?: string } | null | undefined): boolean {
  return error?.code === '42703'
}
