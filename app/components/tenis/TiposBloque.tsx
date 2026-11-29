import { useState } from 'react'
import { View, Text, TextInput, TouchableOpacity, Alert, StyleSheet, ActivityIndicator } from 'react-native'
import { colors, fonts } from '@/constants/theme'
import { accionesTenis, useTiposBloque } from '@/hooks/useTenisGestor'
import { COLORES_TIPO_NUEVO, colorBloque, nombreTipoRepetido, slugTipoBloque, type TipoBloqueDef } from '@/lib/tenis'
import { Aviso, Boton, Titulo, estilosTenis } from './ui'

// Tipos de bloque (Canchas › Reglas, 20261205000000): los 5 fijos de siempre y los que crea la
// gestora ("Escuelita", "Academia Juan") con un color de una paleta cerrada. Cada acción se
// guarda sola (no depende de GUARDAR REGLAS). Un tipo desactivado no se ofrece para bloques
// nuevos, pero los bloques que ya lo tienen se siguen viendo con su color. Sólo se borra un
// tipo que ningún bloque usa.

const NOMBRES_COLOR: Record<string, string> = {
  azul: 'Azul', violeta: 'Violeta', rosa: 'Rosa', naranja: 'Naranja', celeste: 'Celeste',
  verde_agua: 'Verde agua', marron: 'Marrón', gris: 'Gris', lila: 'Lila', amarillo: 'Amarillo',
}

type Form = { clave?: string; nombre: string; color: string }

export function TiposBloque() {
  const { tipos, loading, error, refetch } = useTiposBloque()
  const [form, setForm] = useState<Form | null>(null)
  const [enCurso, setEnCurso] = useState<string | null>(null)
  const [mensaje, setMensaje] = useState<{ texto: string; error: boolean } | null>(null)

  function nuevo() {
    setMensaje(null)
    setForm({ nombre: '', color: COLORES_TIPO_NUEVO[0] })
  }

  async function guardar() {
    if (!form || enCurso) return
    const nombre = form.nombre.trim().replace(/\s+/g, ' ')
    if (!nombre || nombre.length > 40 || !slugTipoBloque(nombre)) {
      setMensaje({ texto: 'Escribí un nombre de hasta 40 letras (por ejemplo "Escuelita").', error: true }); return
    }
    if (nombreTipoRepetido(nombre, tipos, form.clave)) {
      setMensaje({ texto: 'Ya hay un tipo de bloque con ese nombre.', error: true }); return
    }
    setEnCurso('form')
    const r = await accionesTenis.tipoBloqueGuardar({ clave: form.clave, nombre, color: form.color })
    setEnCurso(null)
    if (!r.ok) { setMensaje({ texto: r.mensaje, error: true }); return }
    setForm(null)
    setMensaje({ texto: form.clave ? 'Tipo guardado.' : `Tipo "${nombre}" creado.`, error: false })
    refetch()
  }

  async function cambiarActivo(t: TipoBloqueDef) {
    if (enCurso) return
    setEnCurso(t.clave)
    const r = await accionesTenis.tipoBloqueGuardar({ clave: t.clave, nombre: t.nombre, color: t.color, activo: !t.activo })
    setEnCurso(null)
    setMensaje(r.ok
      ? { texto: t.activo ? `"${t.nombre}" desactivado: ya no se ofrece para bloques nuevos.` : `"${t.nombre}" activado.`, error: false }
      : { texto: r.mensaje, error: true })
    if (r.ok) refetch()
  }

  function borrar(t: TipoBloqueDef) {
    if (enCurso) return
    Alert.alert('Borrar tipo', `¿Borrar "${t.nombre}"? Sólo se puede si ningún bloque lo usa.`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Borrar', style: 'destructive', onPress: async () => {
          setEnCurso(t.clave)
          const r = await accionesTenis.tipoBloqueBorrar(t.clave)
          setEnCurso(null)
          setMensaje(r.ok ? { texto: `"${t.nombre}" borrado.`, error: false } : { texto: r.mensaje, error: true })
          if (r.ok) refetch()
        },
      },
    ])
  }

  return (
    <View>
      <Titulo>TIPOS DE BLOQUE</Titulo>
      <Text style={estilosTenis.mutedCard}>Los tipos con los que cargás bloques en la grilla. Los socios los ven con su color y su nombre.</Text>
      {loading && tipos.length === 0 && <ActivityIndicator color={colors.oro} style={{ marginVertical: 12 }} />}
      {error && <Aviso tipo="error">{error}</Aviso>}
      {tipos.map(t => (
        <View key={t.clave} style={s.fila}>
          <View style={[s.punto, { backgroundColor: colorBloque(t.color).fondo }]} />
          <Text style={[estilosTenis.textoCard, s.nombre, !t.activo && s.inactivo]} numberOfLines={1}>{t.nombre}</Text>
          {t.sistema && <Text style={s.etiqueta}>Fijo</Text>}
          {!t.activo && <Text style={s.etiqueta}>Desactivado</Text>}
          {!t.sistema && (
            enCurso === t.clave ? <ActivityIndicator color={colors.oro} /> : (
              <>
                <Accion texto="Editar" onPress={() => { setMensaje(null); setForm({ clave: t.clave, nombre: t.nombre, color: t.color }) }} />
                <Accion texto={t.activo ? 'Desactivar' : 'Activar'} onPress={() => cambiarActivo(t)} />
                <Accion texto="Borrar" onPress={() => borrar(t)} />
              </>
            )
          )}
        </View>
      ))}

      {form ? (
        <View style={[estilosTenis.card, { marginTop: 12 }]}>
          <Text style={estilosTenis.label}>{form.clave ? 'EDITAR TIPO' : 'NUEVO TIPO'}</Text>
          <TextInput
            style={estilosTenis.input}
            value={form.nombre}
            onChangeText={nombre => setForm(f => f && { ...f, nombre })}
            placeholder="Escuelita, Academia Juan…"
            placeholderTextColor={colors.muted}
            maxLength={40}
            autoCorrect={false}
            accessibilityLabel="Nombre del tipo de bloque"
          />
          <Text style={estilosTenis.label}>COLOR</Text>
          <View style={s.colores}>
            {COLORES_TIPO_NUEVO.map(c => {
              const elegido = form.color === c
              return (
                <TouchableOpacity
                  key={c}
                  style={[s.muestra, { backgroundColor: colorBloque(c).fondo }, elegido && s.muestraElegida]}
                  onPress={() => setForm(f => f && { ...f, color: c })}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: elegido }}
                  accessibilityLabel={`Color ${NOMBRES_COLOR[c] ?? c}`}
                >
                  {elegido && <Text style={[s.tilde, { color: colorBloque(c).texto }]}>✓</Text>}
                </TouchableOpacity>
              )
            })}
          </View>
          {form.nombre.trim() !== '' && (
            <View style={[s.vista, { backgroundColor: colorBloque(form.color).fondo }]}>
              <Text style={[s.vistaTexto, { color: colorBloque(form.color).texto }]}>{form.nombre.trim().toUpperCase()}</Text>
            </View>
          )}
          <Boton texto="GUARDAR TIPO" onPress={guardar} cargando={enCurso === 'form'} />
          <Boton texto="CANCELAR" variante="secundario" onPress={() => setForm(null)} disabled={enCurso === 'form'} />
        </View>
      ) : (
        <Boton texto="+ NUEVO TIPO" variante="secundario" onPress={nuevo} disabled={!!error && tipos.length === 0} />
      )}
      {mensaje && <Aviso tipo={mensaje.error ? 'error' : 'info'}>{mensaje.texto}</Aviso>}
    </View>
  )
}

function Accion({ texto, onPress }: { texto: string; onPress: () => void }) {
  return (
    <TouchableOpacity style={s.accion} onPress={onPress} accessibilityRole="button" accessibilityLabel={texto}>
      <Text style={s.accionTexto}>{texto}</Text>
    </TouchableOpacity>
  )
}

const s = StyleSheet.create({
  fila:           { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, borderBottomWidth: 1, borderBottomColor: colors.borde },
  punto:          { width: 16, height: 16, borderRadius: 8, borderWidth: 1, borderColor: colors.bordeRealce },
  nombre:         { flex: 1 },
  inactivo:       { color: colors.muted },
  etiqueta:       { fontFamily: fonts.label, fontSize: 11, letterSpacing: 1, color: colors.textoSecundario, borderWidth: 1, borderColor: colors.bordeRealce, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2 },
  accion:         { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 },
  accionTexto:    { fontFamily: fonts.label, fontSize: 13, color: colors.oro },
  colores:        { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  muestra:        { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.bordeRealce },
  muestraElegida: { borderColor: colors.texto, borderWidth: 3 },
  tilde:          { fontFamily: fonts.label, fontSize: 18 },
  vista:          { alignSelf: 'flex-start', borderRadius: 4, paddingHorizontal: 10, paddingVertical: 6, marginTop: 12 },
  vistaTexto:     { fontFamily: fonts.label, fontSize: 13, letterSpacing: 1 },
})
