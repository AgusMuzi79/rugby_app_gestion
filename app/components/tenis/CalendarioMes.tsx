import { useState } from 'react'
import { Modal, View, Text, ScrollView, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native'
import { Feather } from '@expo/vector-icons'
import { colors, fonts } from '@/constants/theme'
import { ErrorCarga } from '@/components/shared/ErrorCarga'
import { useTenisResumenMes } from '@/hooks/useTenisGestor'
import { fechaArgentina } from '@/lib/tenis'
import { fechaLarga, mesDe, semanasDelMes, sumarMeses, textoResumenDia, tituloMes, type ResumenDia } from '@/lib/tenisGrilla'
import { BarraModal } from './ui'

// "ELEGIR FECHA" de la gestora: un mes por vez (se pasa a cualquier mes, sin
// límite), semanas de lunes a domingo. Cada día muestra cuántas reservas
// (oro) y bloques (gris) tiene; los días que las canchas no abren se ven
// apagados. Tocar un día cierra el calendario y abre ese día en la grilla.

const DIAS_SEMANA = [
  { corto: 'L', largo: 'lunes' }, { corto: 'M', largo: 'martes' }, { corto: 'M', largo: 'miércoles' },
  { corto: 'J', largo: 'jueves' }, { corto: 'V', largo: 'viernes' }, { corto: 'S', largo: 'sábado' },
  { corto: 'D', largo: 'domingo' },
]

export function CalendarioMes({ fecha, ahoraMs, onElegir, onCerrar }: {
  // Día elegido en la grilla (el calendario abre en su mes).
  fecha:    string
  ahoraMs:  number
  onElegir: (fecha: string) => void
  onCerrar: () => void
}) {
  const [mes, setMes] = useState(() => mesDe(fecha))
  const { resumen, loading, error, refetch } = useTenisResumenMes(mes)
  const hoy = fechaArgentina(ahoraMs)
  const semanas = semanasDelMes(mes)

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onCerrar}>
      <View style={s.sheet}>
        <BarraModal titulo="ELEGIR FECHA" onCerrar={onCerrar} />
        <ScrollView contentContainerStyle={s.cuerpo}>
          <View style={s.encabezado}>
            <Flecha icono="chevron-left" label="Mes anterior" onPress={() => setMes(m => sumarMeses(m, -1))} />
            <Text style={s.titulo} accessibilityRole="header" accessibilityLiveRegion="polite">{tituloMes(mes)}</Text>
            <Flecha icono="chevron-right" label="Mes siguiente" onPress={() => setMes(m => sumarMeses(m, 1))} />
          </View>
          <TouchableOpacity
            style={[s.hoy, mes === mesDe(hoy) && s.hoyInactivo]}
            onPress={() => setMes(mesDe(hoy))}
            disabled={mes === mesDe(hoy)}
            accessibilityRole="button"
            accessibilityLabel="Ir al mes de hoy"
            accessibilityState={{ disabled: mes === mesDe(hoy) }}
          >
            <Text style={s.hoyTexto}>Mes de hoy</Text>
          </TouchableOpacity>

          <View style={s.fila} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            {DIAS_SEMANA.map(d => <Text key={d.largo} style={s.diaSemana}>{d.corto}</Text>)}
          </View>
          {semanas.map(semana => (
            <View key={semana.find(Boolean) ?? ''} style={s.fila}>
              {semana.map((f, i) => f === null
                ? <View key={`v${i}`} style={s.celdaVacia} />
                : <Dia key={f} fecha={f} hoy={f === hoy} elegido={f === fecha} resumen={resumen?.[f]} onPress={() => onElegir(f)} />)}
            </View>
          ))}

          {loading && !resumen ? (
            <ActivityIndicator color={colors.oro} style={s.cargando} />
          ) : error && !resumen ? (
            <ErrorCarga mensaje={error} onReintentar={refetch} />
          ) : null}
          {error && resumen && <Text style={s.error}>{error}</Text>}

          <View style={s.leyenda}>
            <Text style={[s.leyendaTexto, s.reservas]}>3 = reservas</Text>
            <Text style={[s.leyendaTexto, s.bloques]}>▪2 = bloques</Text>
            <Text style={[s.leyendaTexto, s.cerrado]}>Apagado = cerrado</Text>
          </View>
        </ScrollView>
      </View>
    </Modal>
  )
}

function Dia({ fecha, hoy, elegido, resumen, onPress }: {
  fecha: string; hoy: boolean; elegido: boolean; resumen: ResumenDia | undefined; onPress: () => void
}) {
  const cerrado = resumen?.abierto === false
  const dia = Number(fecha.slice(8, 10))
  const detalle = textoResumenDia(resumen)
  const sobreOro = elegido ? s.sobreOro : null
  return (
    <TouchableOpacity
      style={[s.celda, hoy && s.celdaHoy, elegido && s.celdaElegida]}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={`${fechaLarga(fecha)}${hoy ? ', hoy' : ''}${detalle ? `, ${detalle}` : ''}`}
      accessibilityState={{ selected: elegido }}
    >
      <Text style={[s.numero, cerrado && s.cerrado, sobreOro]}>{dia}</Text>
      <View style={s.cuentas}>
        {!!resumen && resumen.reservas > 0 && <Text style={[s.cuenta, s.reservas, sobreOro]}>{resumen.reservas}</Text>}
        {!!resumen && resumen.bloques > 0 && <Text style={[s.cuenta, s.bloques, sobreOro]}>▪{resumen.bloques}</Text>}
      </View>
    </TouchableOpacity>
  )
}

function Flecha({ icono, label, onPress }: {
  icono: 'chevron-left' | 'chevron-right'; label: string; onPress: () => void
}) {
  return (
    <TouchableOpacity style={s.flecha} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}>
      <Feather name={icono} size={24} color={colors.texto} />
    </TouchableOpacity>
  )
}

const s = StyleSheet.create({
  sheet:        { flex: 1, backgroundColor: colors.fondo },
  cuerpo:       { padding: 16, paddingBottom: 60 },
  encabezado:   { flexDirection: 'row', alignItems: 'center', gap: 8 },
  titulo:       { flex: 1, textAlign: 'center', fontFamily: fonts.label, fontSize: 18, color: colors.texto },
  flecha:       { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, borderWidth: 1, borderColor: colors.bordeRealce },
  hoy:          { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, marginVertical: 8 },
  hoyInactivo:  { opacity: 0.4 },
  hoyTexto:     { fontFamily: fonts.label, fontSize: 14, color: colors.oro },
  fila:         { flexDirection: 'row', gap: 4, marginBottom: 4 },
  diaSemana:    { flex: 1, textAlign: 'center', fontFamily: fonts.label, fontSize: 13, color: colors.textoSecundario, paddingVertical: 4 },
  celda:        { flex: 1, minHeight: 56, borderRadius: 6, borderWidth: 1, borderColor: colors.borde, backgroundColor: colors.card, alignItems: 'center', paddingTop: 6 },
  celdaVacia:   { flex: 1, minHeight: 56 },
  celdaHoy:     { borderColor: colors.oro, borderWidth: 2 },
  celdaElegida: { backgroundColor: colors.oro, borderColor: colors.oro },
  numero:       { fontFamily: fonts.label, fontSize: 16, color: colors.texto },
  cuentas:      { flexDirection: 'row', gap: 4, marginTop: 2 },
  cuenta:       { fontFamily: fonts.label, fontSize: 12 },
  reservas:     { color: colors.oro },
  bloques:      { color: colors.textoSecundario },
  cerrado:      { color: colors.muted },
  sobreOro:     { color: colors.sobreOro },
  cargando:     { marginVertical: 16 },
  error:        { fontFamily: fonts.cuerpo, fontSize: 14, color: colors.rojoTexto, marginTop: 8 },
  leyenda:      { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 16, marginTop: 12 },
  leyendaTexto: { fontFamily: fonts.cuerpo, fontSize: 13 },
})
