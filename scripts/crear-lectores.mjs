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
  const salida = execFileSync('supabase', ['projects', 'api-keys', '--project-ref', PROJECT_REF, '-o', 'json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const clave = JSON.parse(salida).find((k) => k.name === 'service_role')?.api_key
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

// Mails ya registrados en Auth (paginado).
const existentes = new Set()
for (let page = 1; ; page++) {
  const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 })
  if (error) { console.error(`Error listando usuarios: ${error.message}`); process.exit(1) }
  for (const u of data.users) if (u.email) existentes.add(u.email.toLowerCase())
  if (data.users.length < 1000) break
}

console.log(COMMIT ? 'MODO COMMIT\n' : 'Dry-run (no se escribe nada)\n')
let errores = 0
for (const l of LECTORES) {
  if (existentes.has(l.email)) { console.log(`${l.email}\tSALTEADO: ya existe`); continue }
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
    await supabase.auth.admin.deleteUser(data.user.id)
    console.log(`${l.email}\tERROR profile (se deshizo el usuario de Auth): ${pErr.message}`)
    errores++
    continue
  }
  console.log(`${l.email}\tCREADO: "${l.nombre}", rol ${ROL} (id ${data.user.id})`)
}

// exitCode en vez de process.exit: en Windows, salir con conexiones abiertas dispara un assert de libuv.
process.exitCode = errores ? 1 : 0
