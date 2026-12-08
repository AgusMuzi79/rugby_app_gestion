// Crea las cuentas genéricas de los lectores del club ("Lector 1", "Lector 2").
//
// Por qué: los lectores son teléfonos del club, no personas. No son socios y no tienen DNI,
// así que no pueden darse de alta desde Usuarios (admin-usuarios exige DNI como contraseña
// inicial). Se crean igual que allá (Auth + profiles), pero sin DNI: entran con mail y contraseña.
// Arrancan con el rol `pileta`; más adelante se les pueden sumar otros roles de lector
// (canchero, buffet) y elegir el activo en Mi perfil › VISTA ACTIVA.
//
// Uso (desde scripts/):
//   node crear-lectores.mjs                                   # dry-run: muestra qué haría
//   LECTOR_PASSWORD=... node crear-lectores.mjs --commit      # crea las cuentas que falten
//
// La contraseña la elige quien corre el script (mínimo 6 caracteres) y es la misma para las dos
// cuentas. El script nunca la imprime. La service_role key se toma de SUPABASE_SERVICE_ROLE_KEY o,
// si no está, del CLI de Supabase logueado (`supabase projects api-keys`). Es idempotente: una
// cuenta cuyo mail ya existe se saltea.

import { createClient } from '@supabase/supabase-js'
import { execFileSync } from 'node:child_process'

const COMMIT = process.argv.includes('--commit')
const PROJECT_REF = 'tlexvbattnzpmdftjsao'
const SUPABASE_URL = process.env.SUPABASE_URL || `https://${PROJECT_REF}.supabase.co`
const ROL = 'pileta'
const MIN_PASSWORD = 6 // mínimo por defecto de Supabase Auth

const LECTORES = [
  { nombre: 'Lector 1', email: 'lector1@uncas.local' },
  { nombre: 'Lector 2', email: 'lector2@uncas.local' },
]

function serviceRoleKey() {
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) return process.env.SUPABASE_SERVICE_ROLE_KEY
  // stderr del CLI se hereda: si no está logueado o falla, se ve su mensaje. stdout nunca se imprime.
  const salida = execFileSync('supabase', ['projects', 'api-keys', '--project-ref', PROJECT_REF, '-o', 'json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  let claves
  try { claves = JSON.parse(salida) } catch { throw new Error('El CLI de Supabase no devolvió JSON al pedir las api-keys.') }
  const clave = claves.find((k) => k.name === 'service_role')?.api_key
  if (!clave) throw new Error('No se encontró la service_role key en el CLI de Supabase.')
  return clave
}

const password = process.env.LECTOR_PASSWORD ?? ''
if (COMMIT && password.length < MIN_PASSWORD) {
  console.error(`Falta LECTOR_PASSWORD (mínimo ${MIN_PASSWORD} caracteres).`)
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, serviceRoleKey(), {
  auth: { autoRefreshToken: false, persistSession: false },
})

// exitCode en vez de process.exit: en Windows, salir con conexiones abiertas dispara un assert de libuv.
async function main() {
  // Mails ya registrados en Auth (paginado), con su id para revisar el profile.
  const existentes = new Map()
  for (let page = 1; ; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) { console.error(`Error listando usuarios: ${error.message}`); return 1 }
    for (const u of data.users) if (u.email) existentes.set(u.email.toLowerCase(), u.id)
    if (data.users.length < 1000) break
  }

  console.log(COMMIT ? 'MODO COMMIT\n' : 'Dry-run (no se escribe nada)\n')
  let errores = 0
  for (const l of LECTORES) {
    const idExistente = existentes.get(l.email)
    if (idExistente) {
      // Ya existe en Auth: sólo se saltea si además tiene su profile; si no, quedó a medias.
      const { data: p, error: pErr } = await supabase.from('profiles').select('rol').eq('id', idExistente).maybeSingle()
      if (pErr) { console.log(`${l.email}\tERROR leyendo profile: ${pErr.message}`); errores++ }
      else if (!p) { console.log(`${l.email}\tA MEDIAS: existe en Auth sin profile (id ${idExistente}). Revisar a mano.`); errores++ }
      else console.log(`${l.email}\tSALTEADO: ya existe (rol ${p.rol})`)
      continue
    }
    if (!COMMIT) { console.log(`${l.email}\tse crearía: "${l.nombre}", rol ${ROL}, sin DNI`); continue }

    const { data, error } = await supabase.auth.admin.createUser({
      email: l.email,
      password,
      email_confirm: true,
      user_metadata: { nombre: l.nombre },
    })
    if (error || !data.user) { console.log(`${l.email}\tERROR Auth: ${error?.message}`); errores++; continue }

    const { error: pErr } = await supabase.from('profiles').insert({
      id: data.user.id,
      nombre: l.nombre,
      rol: ROL,
      roles: [ROL],
    })
    if (pErr) {
      const { error: dErr } = await supabase.auth.admin.deleteUser(data.user.id)
      console.log(dErr
        ? `${l.email}\tERROR profile: ${pErr.message}. Y NO se pudo borrar el usuario de Auth (id ${data.user.id}): ${dErr.message}. Revisar a mano.`
        : `${l.email}\tERROR profile (se deshizo el usuario de Auth): ${pErr.message}`)
      errores++
      continue
    }
    console.log(`${l.email}\tCREADO: "${l.nombre}", rol ${ROL} (id ${data.user.id})`)
  }
  return errores ? 1 : 0
}

process.exitCode = await main()
