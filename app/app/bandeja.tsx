import { useCallback, useEffect, useState } from 'react'
import {
  View, Text, FlatList, StyleSheet, TouchableOpacity, ActivityIndicator, RefreshControl,
} from 'react-native'
import { Feather } from '@expo/vector-icons'
import { useRouter, type Href } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { colors, fonts } from '@/constants/theme'
import { ROL_RUTA_INICIAL } from '@/constants/roles'
import { useAuthStore } from '@/stores/authStore'
import { useBandejaStore } from '@/lib/bandejaStore'
import { fechaRelativa, idsSinLeer, type ItemBandeja } from '@/lib/bandeja'
import { ErrorCarga } from '@/components/shared/ErrorCarga'

// Bandeja de notificaciones (ruta raíz /bandeja, fuera de los grupos de rol:
// se abre desde la campana de cualquier rol y al tocar un push). Lista los
// últimos 50 avisos; al abrirla se marcan como leídos los que se muestran, pero el punto de
// "no leída" se sigue viendo en los que estaban sin leer al entrar.

const VACIO = 'No tenés notificaciones todavía. Acá vas a ver los avisos que te mande el club.'

export default function BandejaScreen() {
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const rol    = useAuthStore(s => s.rol)
  const userId = useAuthStore(s => s.session?.user?.id ?? null)
  const items    = useBandejaStore(s => (s.userId === userId ? s.items : []))
  const error    = useBandejaStore(s => (s.userId === userId ? s.error : null))
  const cargadoAt = useBandejaStore(s => (s.userId === userId ? s.cargadoAt : null))
  const cargar   = useBandejaStore(s => s.cargar)
  const marcarLeidas = useBandejaStore(s => s.marcarLeidas)

  // Ids sin leer al abrir (y los que lleguen al refrescar): conservan el punto.
  const [sinLeerAlAbrir, setSinLeerAlAbrir] = useState<ReadonlySet<string>>(new Set())
  const [refrescando, setRefrescando] = useState(false)
  const [ahora, setAhora] = useState(() => new Date())

  const leerYMarcar = useCallback(async () => {
    await cargar({ forzar: true })
    // Se marcan sólo las filas que se van a mostrar: una que llegue después
    // queda sin leer hasta que se vea.
    const vistos = idsSinLeer(useBandejaStore.getState().items)
    setAhora(new Date())
    if (vistos.length > 0) {
      setSinLeerAlAbrir(prev => new Set([...prev, ...vistos]))
      await marcarLeidas(vistos)
    }
  }, [cargar, marcarLeidas])

  useEffect(() => {
    if (userId) void leerYMarcar()
  }, [userId, leerYMarcar])

  const refrescar = useCallback(async () => {
    setRefrescando(true)
    try { await leerYMarcar() } finally { setRefrescando(false) }
  }, [leerYMarcar])

  function volver() {
    if (router.canGoBack()) router.back()
    else if (rol) router.replace(ROL_RUTA_INICIAL[rol] as Href)
  }

  const primeraCarga = cargadoAt === null && !error

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <View style={s.barra}>
        <TouchableOpacity
          onPress={volver}
          style={s.volver}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="Volver"
        >
          <Feather name="arrow-left" size={18} color={colors.texto} />
          <Text style={s.volverTexto}>VOLVER</Text>
        </TouchableOpacity>
      </View>
      <Text style={s.titulo} accessibilityRole="header">Notificaciones</Text>

      {primeraCarga ? (
        <ActivityIndicator color={colors.oro} style={s.spinner} />
      ) : error && items.length === 0 ? (
        <ErrorCarga mensaje={error} onReintentar={() => { void refrescar() }} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={it => it.id}
          contentContainerStyle={[s.lista, { paddingBottom: insets.bottom + 24 }]}
          refreshControl={
            <RefreshControl refreshing={refrescando} onRefresh={refrescar} tintColor={colors.oro} colors={[colors.oro]} />
          }
          ListHeaderComponent={error ? <ErrorCarga mensaje={error} onReintentar={() => { void refrescar() }} /> : null}
          ListEmptyComponent={<Text style={s.vacio}>{VACIO}</Text>}
          renderItem={({ item }) => (
            <FilaBandeja item={item} sinLeer={sinLeerAlAbrir.has(item.id) || !item.leida_at} ahora={ahora} />
          )}
        />
      )}
    </View>
  )
}

function FilaBandeja({ item, sinLeer, ahora }: { item: ItemBandeja; sinLeer: boolean; ahora: Date }) {
  const cuando = fechaRelativa(item.created_at, ahora)
  return (
    <View
      style={s.fila}
      accessible
      accessibilityLabel={`${sinLeer ? 'Sin leer. ' : ''}${item.titulo}. ${item.cuerpo} ${cuando}`}
    >
      <View style={[s.punto, sinLeer && s.puntoSinLeer]} />
      <View style={s.filaTextos}>
        <Text style={s.filaTitulo}>{item.titulo}</Text>
        {!!item.cuerpo && <Text style={s.filaCuerpo}>{item.cuerpo}</Text>}
        <Text style={s.filaFecha}>{cuando}</Text>
      </View>
    </View>
  )
}

const s = StyleSheet.create({
  root:    { flex: 1, backgroundColor: colors.fondo },
  spinner: { marginTop: 60 },

  barra:  { paddingHorizontal: 12, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.borde },
  volver: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 8, alignSelf: 'flex-start' },
  volverTexto: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 2, color: colors.texto },
  titulo: { fontFamily: fonts.titulo, fontSize: 32, lineHeight: 38, color: colors.texto, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 8 },

  lista: { paddingHorizontal: 20, paddingTop: 4, flexGrow: 1 },
  vacio: { fontFamily: fonts.cuerpo, fontSize: 16, lineHeight: 22, color: colors.textoSecundario, marginTop: 24 },

  fila: {
    flexDirection: 'row', gap: 12, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: colors.borde,
  },
  punto:        { width: 10, height: 10, borderRadius: 5, marginTop: 6 },
  puntoSinLeer: { backgroundColor: colors.oro },
  filaTextos:   { flex: 1, gap: 4 },
  filaTitulo:   { fontFamily: fonts.label, fontSize: 16, letterSpacing: 0.3, color: colors.texto },
  filaCuerpo:   { fontFamily: fonts.cuerpo, fontSize: 15, lineHeight: 21, color: colors.textoSecundario },
  filaFecha:    { fontFamily: fonts.label, fontSize: 12, letterSpacing: 1, color: colors.muted },
})
