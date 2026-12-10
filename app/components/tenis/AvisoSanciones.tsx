import { View, Text, Modal, StyleSheet } from 'react-native'
import { colors, fonts } from '@/constants/theme'
import { AVISO_SANCIONES, CONFIG_DEFECTO, fechaArgentina, textoAvisoSanciones } from '@/lib/tenis'
import { Boton } from './ui'

// Ventana chica antes de confirmar una reserva de socio: recuerda las
// sanciones. VOLVER cierra sin reservar; ENTENDIDO, CONFIRMAR reserva.
// Antes de `sancionesDesde` (config; sin la prop, la fecha por defecto) suma
// desde cuándo se sanciona y que el canchero escanee el QR.

export function AvisoSanciones({ visible, onVolver, onConfirmar, sancionesDesde = CONFIG_DEFECTO.sanciones_desde }: {
  visible:     boolean
  onVolver:    () => void
  onConfirmar: () => void
  sancionesDesde?: string | null
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onVolver}>
      <View style={s.contenedor}>
        <View style={s.velo} />
        <View style={s.card} accessibilityViewIsModal>
          <Text style={s.titulo} accessibilityRole="header">{AVISO_SANCIONES.titulo}</Text>
          <Text style={s.texto}>{textoAvisoSanciones(sancionesDesde, fechaArgentina(Date.now()))}</Text>
          <Boton texto="ENTENDIDO, CONFIRMAR" onPress={onConfirmar} />
          <Boton texto="VOLVER" variante="secundario" onPress={onVolver} />
        </View>
      </View>
    </Modal>
  )
}

const s = StyleSheet.create({
  contenedor: { flex: 1, justifyContent: 'center', padding: 24 },
  velo:       { ...StyleSheet.absoluteFillObject, backgroundColor: colors.fondo, opacity: 0.85 },
  card:       { backgroundColor: colors.card, borderRadius: 8, borderWidth: 1, borderColor: colors.bordeRealce, padding: 20 },
  titulo:     { fontFamily: fonts.titulo, fontSize: 20, letterSpacing: 1, color: colors.texto, marginBottom: 8 },
  texto:      { fontFamily: fonts.cuerpo, fontSize: 15, lineHeight: 21, color: colors.texto },
})
