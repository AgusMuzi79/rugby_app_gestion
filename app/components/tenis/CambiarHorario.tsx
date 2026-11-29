import { useMemo, useRef, useState } from 'react'
import { View, Text, TextInput, Modal, ScrollView, ActivityIndicator, KeyboardAvoidingView, Platform, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { colors, fonts } from '@/constants/theme'
import { useTenisGrilla } from '@/hooks/useTenisGestor'
import { accionesGestion } from '@/hooks/useTenisGestion'
import { CONFIG_DEFECTO, duracionTexto, etiquetaDiaCorta, type ItemGrilla } from '@/lib/tenis'
import {
  cambioInicial, canchasOcupadasCambio, hayCambioHorario, sumarDias, validarCambioHorario,
} from '@/lib/tenisGestion'
import { Aviso, BarraModal, Boton, Chip, estilosTenis } from './ui'

// Gestora: mover una reserva viva a otra fecha, cancha u horario, o alargarla / acortarla
// (reemplaza a las extensiones). Arranca con el turno actual; sólo cambiar la cancha ya vale.
// La cancha, el horario del día y lo ocupado salen de la grilla de la fecha elegida; el
// servidor vuelve a validar todo (tenis_reserva_cambiar_horario).

export const TITULO_CAMBIAR_HORARIO = 'CAMBIAR HORARIO O CANCHA'

export function CambiarHorario({ item, onCerrar, onGuardado }: {
  item:       ItemGrilla
  onCerrar:   () => void
  onGuardado: () => void
}) {
  const inicial = useMemo(() => cambioInicial(item), [item])
  const [fecha, setFecha] = useState(inicial.fecha)
  const [canchaId, setCanchaId] = useState(inicial.cancha_id)
  const [desde, setDesde] = useState(inicial.desde)
  const [hasta, setHasta] = useState(inicial.hasta)
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  // Doble toque: el estado no alcanza a frenar el segundo antes del re-render.
  const enviandoRef = useRef(false)
  const { grilla, loading } = useTenisGrilla(fecha)

  const modulo = grilla?.config.modulo_min ?? CONFIG_DEFECTO.modulo_min
  const turno = validarCambioHorario({ fecha, desde, hasta }, grilla?.horario ?? null, modulo)
  const ocupadas = useMemo(
    () => turno.ok && grilla ? canchasOcupadasCambio(grilla.items, item.reserva_id, turno.inicio, turno.fin) : new Set<string>(),
    [turno.ok, turno.ok ? turno.inicio : '', turno.ok ? turno.fin : '', grilla, item.reserva_id],
  )
  const cambia = turno.ok && !!canchaId && hayCambioHorario(item, canchaId, turno.inicio, turno.fin)

  async function guardar() {
    if (!item.reserva_id || !canchaId || enviandoRef.current) return
    if (!turno.ok) { setError(turno.mensaje); return }
    enviandoRef.current = true
    setEnviando(true)
    setError(null)
    try {
      const r = await accionesGestion.cambiarHorario(item.reserva_id, canchaId, turno.inicio, turno.fin, motivo.trim() || null)
      if (!r.ok) { setError(r.mensaje); return }
      onGuardado()
    } finally {
      enviandoRef.current = false
      setEnviando(false)
    }
  }

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onCerrar}>
      <SafeAreaView style={estilosTenis.sheet}>
        <BarraModal titulo={TITULO_CAMBIAR_HORARIO} onCerrar={onCerrar} />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={estilosTenis.sheetCuerpo} keyboardShouldPersistTaps="handled">
            <Text style={estilosTenis.mutedCard}>
              Ahora: {etiquetaDiaCorta(inicial.fecha)} de {inicial.desde} a {inicial.hasta}. Los jugadores y los cobros quedan
              como están; a los jugadores les avisamos el cambio.
            </Text>

            <Text style={estilosTenis.label}>FECHA</Text>
            <View style={estilosTenis.fila}>
              <Chip texto="‹ ANTERIOR" activo={false} onPress={() => setFecha(f => sumarDias(f, -1))} />
              <Chip texto={etiquetaDiaCorta(fecha)} activo onPress={() => setFecha(inicial.fecha)} />
              <Chip texto="SIGUIENTE ›" activo={false} onPress={() => setFecha(f => sumarDias(f, 1))} />
            </View>
            {grilla?.horario && (
              <Text style={estilosTenis.mutedCard}>
                {grilla.horario.abierto ? `Ese día se juega de ${grilla.horario.desde} a ${grilla.horario.hasta}.` : 'Ese día las canchas no abren.'}
              </Text>
            )}

            <Text style={estilosTenis.label}>HORARIO</Text>
            <View style={s.horas}>
              <TextInput
                style={[estilosTenis.input, s.hora]}
                value={desde}
                onChangeText={setDesde}
                placeholder="Desde (9:00)"
                placeholderTextColor={colors.muted}
                keyboardType="numbers-and-punctuation"
                accessibilityLabel="Hora de inicio"
              />
              <Text style={estilosTenis.textoCard}>a</Text>
              <TextInput
                style={[estilosTenis.input, s.hora]}
                value={hasta}
                onChangeText={setHasta}
                placeholder="Hasta (10:30)"
                placeholderTextColor={colors.muted}
                keyboardType="numbers-and-punctuation"
                accessibilityLabel="Hora de fin"
              />
            </View>
            <Text style={turno.ok ? estilosTenis.mutedCard : s.invalido}>
              {turno.ok ? `Duración: ${duracionTexto(turno.minutos)} (en pasos de ${modulo} min)` : turno.mensaje}
            </Text>

            <Text style={estilosTenis.label}>CANCHA</Text>
            {loading && !grilla ? (
              <ActivityIndicator color={colors.oro} />
            ) : (
              <View style={estilosTenis.fila}>
                {(grilla?.canchas ?? []).map(c => {
                  const ocupada = ocupadas.has(c.id) || ocupadas.has('*')
                  return (
                    <Chip
                      key={c.id}
                      texto={`${c.nombre}${c.id === inicial.cancha_id ? ' (ACTUAL)' : ''}${ocupada ? ' · OCUPADA' : ''}`}
                      activo={c.id === canchaId}
                      onPress={() => setCanchaId(c.id)}
                    />
                  )
                })}
              </View>
            )}

            <Text style={estilosTenis.label}>MOTIVO (OPCIONAL)</Text>
            <TextInput
              style={estilosTenis.input}
              value={motivo}
              onChangeText={setMotivo}
              placeholder="Queda en el historial"
              placeholderTextColor={colors.muted}
              maxLength={280}
              accessibilityLabel="Motivo del cambio"
            />

            {error && <Aviso tipo="error">{error}</Aviso>}
            <Boton
              texto={cambia ? 'GUARDAR CAMBIO' : 'SIN CAMBIOS'}
              onPress={guardar}
              cargando={enviando}
              disabled={!cambia}
            />
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  )
}

const s = StyleSheet.create({
  horas:    { flexDirection: 'row', alignItems: 'center', gap: 8 },
  hora:     { flex: 1 },
  invalido: { fontFamily: fonts.cuerpo, fontSize: 13, color: colors.rojoTexto },
})
