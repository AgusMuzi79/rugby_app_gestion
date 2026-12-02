import { useRef, useState } from 'react'
import { Modal, ScrollView, View, Text, TextInput, TouchableOpacity, KeyboardAvoidingView, Platform, Alert, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { colors, fonts } from '@/constants/theme'
import { accionesTenis, useTiposBloque } from '@/hooks/useTenisGestor'
import {
  TIPOS_BLOQUE_DEFECTO, diaSemanaIso, esFechaValida, estiloTipoBloque, isoArgentina, normalizarHora, validarRangoHorario,
  type Cancha, type TipoBloque, type TipoBloqueDef,
} from '@/lib/tenis'
import {
  DIAS_SEMANA_CORTOS, alternarDia, atajoActivo, canchasDestino, diasAtajo, payloadBloquesFijos, payloadBloqueosPuntuales,
  pideConfirmarBloqueos, resumenBloquesFijos, resumenBloqueosPuntuales, textoConfirmarBloqueos, validarRangoBloqueo,
  type BloqueEditable, type ModoBloque,
} from '@/lib/tenisGestion'
import { Aviso, BarraModal, Boton, Chip, estilosTenis } from './ui'

// Bloques del gestor. Fijo: todas las semanas un día y horario, con fecha de
// fin opcional (academia, profes). Puntual: un rato de un día (lluvia,
// mantenimiento); cancela las reservas que pisa y les avisa. Uno nuevo se
// puede cargar en varias canchas y varios días a la vez (fijo: días de la
// semana; puntual: rango de fechas), en un solo pedido que crea todo o nada:
// TODAS (o elegirlas todas) es un solo bloque de todas las canchas por día; si
// no, uno en cada cancha elegida. Editar un bloque existente (fijo o puntual)
// sigue siendo de un día y una cancha (o todas); editar un puntual también
// cancela las reservas que pase a pisar.

export type { ModoBloque }

type Guardado = { ok: true; canceladas: number; creados: number | null } | { ok: false; mensaje: string }
export { bloqueDesdeItem, modoBloqueItem } from '@/lib/tenisGestion'

export function EditorBloque({ modo, fecha, canchas, tipos = TIPOS_BLOQUE_DEFECTO, inicial, canchaInicial = null, horaInicial, onCerrar, onGuardado }: {
  modo:       ModoBloque
  fecha:      string
  canchas:    Cancha[]
  // Tipos de bloque (config.tipos_bloque): se eligen los activos, más el que ya tiene el bloque.
  tipos?:     TipoBloqueDef[]
  inicial?:   BloqueEditable
  // Celda libre tocada en la grilla (bloqueo puntual desde ahí).
  canchaInicial?: string | null
  horaInicial?:   string
  onCerrar:   () => void
  onGuardado: () => void
}) {
  const [tipo,   setTipo]   = useState<TipoBloque>(inicial?.tipo ?? (modo === 'puntual' ? 'no_disponible' : 'clase'))
  const [titulo, setTitulo] = useState(inicial?.titulo ?? '')
  // Canchas elegidas; vacío = TODAS. Editando, una sola (o TODAS).
  const editando = !!inicial?.id
  const [elegidas, setElegidas] = useState<string[]>(() => {
    const c = inicial ? inicial.cancha_id : canchaInicial
    return c ? [c] : []
  })
  // Días de la semana (fijo); editando, uno solo.
  const [dias,   setDias]   = useState<number[]>(() => [inicial?.dia_semana ?? diaSemanaIso(fecha)])
  const [desde,  setDesde]  = useState(inicial?.hora_desde ?? horaInicial ?? '')
  const [hasta,  setHasta]  = useState(inicial?.hora_hasta ?? '')
  const [vigDesde, setVigDesde] = useState(inicial?.vigente_desde ?? fecha)
  const [vigHasta, setVigHasta] = useState(inicial?.vigente_hasta ?? '')
  const [dia1,   setDia1]   = useState(inicial?.fecha ?? fecha)
  // Puntual nuevo: último día del rango (por defecto, el mismo "desde").
  const [diaFin, setDiaFin] = useState(inicial?.fecha ?? fecha)
  const [guardando, setGuardando] = useState(false)
  // Synchronous guard: a double tap must not create the blocks twice.
  const enCurso = useRef(false)
  const [error,  setError]  = useState<string | null>(null)

  function tocarCancha(id: string | null) {
    if (id === null || editando) { setElegidas(id ? [id] : []); return }
    setElegidas(e => (e.includes(id) ? e.filter(x => x !== id) : [...e, id]))
  }

  // Fresh list (a type created in Reglas shows up without reloading the grid); while it loads,
  // or if the server does not have it yet, the grid's list.
  const remotos = useTiposBloque().tipos
  // Activos, y el tipo actual aunque esté desactivado (se puede guardar sin cambiarlo).
  const opcionesTipo = (remotos.length ? remotos : tipos).filter(t => t.activo || t.clave === inicial?.tipo)
  if (inicial?.tipo && !opcionesTipo.some(t => t.clave === inicial.tipo)) {
    opcionesTipo.push({ clave: inicial.tipo, nombre: inicial.tipo, color: '', sistema: false, activo: false, orden: 0 })
  }

  function tocarDia(d: number) {
    setDias(ds => (editando ? [d] : alternarDia(ds, d)))
  }
  // "Hasta" sigue a "desde" mientras la gestora no lo cambie.
  function cambiarDia1(t: string) {
    if (diaFin === dia1) setDiaFin(t)
    setDia1(t)
  }

  const destinos = canchasDestino(elegidas, canchas)
  const nombreCancha = (id: string | null) => (id === null ? 'TODAS' : canchas.find(c => c.id === id)?.nombre ?? '')
  const nombresDestino = destinos.includes(null) ? null : destinos.map(nombreCancha)
  const atajo = atajoActivo(dias)
  const resumenFijo = !editando && modo === 'fijo' ? resumenBloquesFijos(nombresDestino, dias) : null
  const resumenPuntual = !editando && modo === 'puntual' ? resumenBloqueosPuntuales(nombresDestino, dia1.trim(), diaFin.trim()) : null
  const resumenNuevo = resumenFijo ?? resumenPuntual
  // "Se crean 10 bloques: canchas 04, 05 · LUN a VIE." (o el aviso si falta elegir días).
  const textoResumen = !resumenNuevo?.texto ? '' : resumenNuevo.cantidad > 0 ? `${resumenNuevo.texto}.` : resumenNuevo.texto

  // Confirmación antes de bloquear varios días (cancela reservas y avisa).
  const confirmar = (texto: string) => new Promise<boolean>(resolve => {
    Alert.alert('¿Crear los bloqueos?', texto, [
      { text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Crear', style: 'destructive', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) })
  })

  async function guardar() {
    if (enCurso.current) return
    if (!titulo.trim()) { setError('Escribí un título (por ejemplo "Academia" o "Lluvia").'); return }
    // "9:00" or "9" are accepted and saved as "09:00".
    const desdeN = normalizarHora(desde) ?? desde.trim()
    const hastaN = normalizarHora(hasta) ?? hasta.trim()
    if (desdeN !== desde) setDesde(desdeN)
    if (hastaN !== hasta) setHasta(hastaN)
    const rango = validarRangoHorario(desdeN, hastaN)
    if (rango) { setError(rango); return }
    const fin = vigHasta.trim()
    const desdeF = dia1.trim()
    const hastaF = diaFin.trim()
    if (modo === 'fijo') {
      if (dias.length === 0) { setError('Elegí al menos un día de la semana.'); return }
      if (!esFechaValida(vigDesde)) { setError('Revisá la fecha "desde" (AAAA-MM-DD).'); return }
      if (fin && !esFechaValida(fin)) { setError('Revisá la fecha de fin (AAAA-MM-DD).'); return }
      if (fin && fin < vigDesde) { setError(`La fecha de fin (${fin}) es anterior a la de inicio (${vigDesde}). Revisá el año.`); return }
    } else if (editando) {
      if (!esFechaValida(desdeF)) { setError('Revisá la fecha (AAAA-MM-DD).'); return }
    } else {
      const errRango = validarRangoBloqueo(desdeF, hastaF)
      if (errRango) { setError(errRango); return }
    }
    setError(null)

    enCurso.current = true
    setGuardando(true)
    try {
      // Varios días de bloqueo puntual: confirmar antes (cancela reservas y avisa).
      if (resumenPuntual && pideConfirmarBloqueos(resumenPuntual.dias)) {
        if (!(await confirmar(textoConfirmarBloqueos(resumenPuntual.texto)))) return
      }
      let r: Guardado
      try {
        r = await guardarEnServidor(desdeN, hastaN, fin, desdeF, hastaF)
      } catch {
        r = { ok: false, mensaje: 'No se pudo guardar. Revisá la conexión e intentá de nuevo.' }
      }
      // Nada guardado (todo o nada): el error queda en el formulario para corregir y reintentar.
      if (!r.ok) { setError(r.mensaje); return }
      const avisoCanceladas = r.canceladas > 0
        ? `Se cancelaron ${r.canceladas} ${r.canceladas === 1 ? 'reserva' : 'reservas'} y se avisó a los jugadores.`
        : null
      const creados = r.creados !== null && r.creados > 1 ? `Se crearon ${r.creados} bloques.` : null
      if (creados || avisoCanceladas) {
        Alert.alert(editando ? 'Bloque guardado' : modo === 'fijo' ? 'Bloques guardados' : 'Bloqueo guardado',
          [creados, avisoCanceladas].filter(Boolean).join('\n\n'))
      }
      onGuardado()
    } finally {
      enCurso.current = false
      setGuardando(false)
    }
  }

  // Editar: un bloque, como siempre. Nuevo: un solo pedido con todas las canchas y días.
  async function guardarEnServidor(desdeN: string, hastaN: string, fin: string, desdeF: string, hastaF: string): Promise<Guardado> {
    if (editando) {
      if (modo === 'fijo') {
        const r = await accionesTenis.bloqueGuardar({
          id: inicial?.id, cancha_id: elegidas[0] ?? null, tipo, titulo: titulo.trim(), dia_semana: dias[0],
          hora_desde: desdeN, hora_hasta: hastaN, vigente_desde: vigDesde, vigente_hasta: fin || null,
        })
        return r.ok ? { ok: true, canceladas: 0, creados: null } : r
      }
      const r = await accionesTenis.bloqueoPuntual({
        id: inicial?.id, canchaId: elegidas[0] ?? null, desde: isoArgentina(desdeF, desdeN), hasta: isoArgentina(desdeF, hastaN),
        tipo, titulo: titulo.trim(),
      })
      return r.ok ? { ok: true, canceladas: r.data.canceladas, creados: null } : r
    }
    const base = { tipo, titulo, hora_desde: desdeN, hora_hasta: hastaN }
    if (modo === 'fijo') {
      const r = await accionesTenis.bloquesFijosCrear(payloadBloquesFijos(destinos, { ...base, dias, vigente_desde: vigDesde, vigente_hasta: fin }))
      return r.ok ? { ok: true, canceladas: 0, creados: r.data.creados } : r
    }
    const r = await accionesTenis.bloqueosPuntualesCrear(payloadBloqueosPuntuales(destinos, { ...base, desde: desdeF, hasta: hastaF }))
    return r.ok ? { ok: true, canceladas: r.data.canceladas, creados: r.data.creados } : r
  }

  const input = (valor: string, set: (t: string) => void, placeholder: string, label: string) => (
    <TextInput
      style={estilosTenis.input}
      value={valor}
      onChangeText={set}
      placeholder={placeholder}
      placeholderTextColor={colors.muted}
      autoCorrect={false}
      accessibilityLabel={label}
    />
  )

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onCerrar}>
      <SafeAreaView style={estilosTenis.sheet}>
        <BarraModal
          titulo={modo === 'fijo'
            ? (editando ? 'EDITAR BLOQUE FIJO' : 'NUEVO BLOQUE FIJO')
            : (editando ? 'EDITAR BLOQUE' : 'BLOQUEO PUNTUAL')}
          onCerrar={onCerrar}
        />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={estilosTenis.sheetCuerpo} keyboardShouldPersistTaps="handled">
            <Text style={estilosTenis.label}>TIPO</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={estilosTenis.filaScroll}>
              {opcionesTipo.map(t => (
                <ChipTipo key={t.clave} tipo={t} activo={t.clave === tipo} onPress={() => setTipo(t.clave)} />
              ))}
            </ScrollView>

            <Text style={estilosTenis.label}>TÍTULO</Text>
            {input(titulo, setTitulo, modo === 'fijo' ? 'Academia, Profe Juan…' : 'Lluvia, mantenimiento…', 'Título del bloque')}

            <Text style={estilosTenis.label}>{editando ? 'CANCHA' : 'CANCHAS (PODÉS ELEGIR VARIAS)'}</Text>
            <View style={estilosTenis.fila}>
              <Chip texto="TODAS" activo={elegidas.length === 0} onPress={() => tocarCancha(null)} />
              {canchas.map(c => <Chip key={c.id} texto={c.nombre} activo={elegidas.includes(c.id)} onPress={() => tocarCancha(c.id)} />)}
            </View>
            {modo === 'fijo' ? (
              <>
                <Text style={estilosTenis.label}>{editando ? 'DÍA DE LA SEMANA' : 'DÍAS DE LA SEMANA (PODÉS ELEGIR VARIOS)'}</Text>
                {!editando && (
                  <View style={estilosTenis.fila}>
                    <Chip texto="LUN A VIE" activo={atajo === 'lun_vie'} onPress={() => setDias(diasAtajo('lun_vie'))} />
                    <Chip texto="TODOS" activo={atajo === 'todos'} onPress={() => setDias(diasAtajo('todos'))} />
                  </View>
                )}
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={estilosTenis.filaScroll}>
                  {DIAS_SEMANA_CORTOS.map((d, i) => <Chip key={d} texto={d} activo={dias.includes(i + 1)} onPress={() => tocarDia(i + 1)} />)}
                </ScrollView>
              </>
            ) : editando ? (
              <>
                <Text style={estilosTenis.label}>FECHA (AAAA-MM-DD)</Text>
                {input(dia1, setDia1, 'AAAA-MM-DD', 'Fecha del bloqueo')}
              </>
            ) : (
              <>
                <Text style={estilosTenis.label}>DESDE EL DÍA (AAAA-MM-DD)</Text>
                {input(dia1, cambiarDia1, 'AAAA-MM-DD', 'Primer día del bloqueo')}
                <Text style={estilosTenis.label}>HASTA EL DÍA (AAAA-MM-DD, INCLUSIVE)</Text>
                {input(diaFin, setDiaFin, 'AAAA-MM-DD', 'Último día del bloqueo')}
              </>
            )}

            <Text style={estilosTenis.label}>DESDE (HH:MM)</Text>
            {input(desde, setDesde, '18:00', 'Hora de inicio')}
            <Text style={estilosTenis.label}>HASTA (HH:MM)</Text>
            {input(hasta, setHasta, '20:00', 'Hora de fin')}

            {modo === 'fijo' && (
              <>
                <Text style={estilosTenis.label}>VIGENTE DESDE (AAAA-MM-DD)</Text>
                {input(vigDesde, setVigDesde, 'AAAA-MM-DD', 'Vigente desde')}
                <Text style={estilosTenis.label}>HASTA (OPCIONAL)</Text>
                {input(vigHasta, setVigHasta, 'Sin fecha de fin', 'Vigente hasta')}
              </>
            )}

            {modo === 'puntual' && (
              <Aviso>{editando
                ? 'Si el bloque pasa a pisar reservas, se cancelan y se avisa a los jugadores.'
                : 'Las reservas que pisa este bloqueo se cancelan y se avisa a los jugadores.'}</Aviso>
            )}
            {textoResumen ? <Text style={estilosTenis.mutedCard}>{textoResumen}</Text> : null}
            {error && <Aviso tipo="error">{error}</Aviso>}
            <Boton texto="GUARDAR" onPress={guardar} cargando={guardando} />
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  )
}

// Chip de un tipo de bloque con su color (el mismo que en la grilla).
function ChipTipo({ tipo, activo, onPress }: { tipo: TipoBloqueDef; activo: boolean; onPress: () => void }) {
  const est = estiloTipoBloque(tipo)
  return (
    <TouchableOpacity
      style={[s.chip, activo && s.chipActivo]}
      onPress={onPress}
      activeOpacity={0.75}
      accessibilityRole="button"
      accessibilityState={{ selected: activo }}
      accessibilityLabel={`Tipo ${tipo.nombre}${tipo.activo ? '' : ' (desactivado)'}`}
    >
      <View style={[s.punto, { backgroundColor: est.fondo }]} />
      <Text style={[s.chipTexto, activo && s.chipTextoActivo]}>{est.etiqueta.toUpperCase()}</Text>
    </TouchableOpacity>
  )
}

const s = StyleSheet.create({
  chip:            { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: colors.bordeRealce, backgroundColor: colors.card },
  chipActivo:      { backgroundColor: colors.oro, borderColor: colors.oro },
  chipTexto:       { fontFamily: fonts.label, fontSize: 13, letterSpacing: 1, color: colors.texto },
  chipTextoActivo: { color: colors.sobreOro },
  punto:           { width: 14, height: 14, borderRadius: 7, borderWidth: 1, borderColor: colors.bordeRealce },
})
