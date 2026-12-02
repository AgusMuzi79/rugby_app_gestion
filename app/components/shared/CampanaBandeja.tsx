import { useEffect } from 'react'
import { AppState, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useRouter, type Href } from 'expo-router'
import Constants from 'expo-constants'
import { Feather } from '@expo/vector-icons'
import { fonts } from '@/constants/theme'
import { useTheme } from '@/contexts/ThemeContext'
import { useAuthStore } from '@/stores/authStore'
import { useBandejaStore } from '@/lib/bandejaStore'
import { etiquetaBadge, RUTA_BANDEJA } from '@/lib/bandeja'

// Igual que lib/notifications.ts: expo-notifications no se importa en web ni
// en Expo Go (no soporta push remoto desde SDK 53).
const sinPush = Platform.OS === 'web' || Constants.appOwnership === 'expo'

// Campana de la bandeja de notificaciones, a la izquierda del avatar de "Mi
// perfil" (AccionesHeader). Refresca el contador al montarse, al volver la app
// a primer plano y al llegar un push; el store evita repetir la lectura entre
// varias campanas montadas.
export function CampanaBandeja() {
  const { colors: tc } = useTheme()
  const router   = useRouter()
  const userId   = useAuthStore(s => s.session?.user?.id ?? null)
  const noLeidas = useBandejaStore(s => (s.userId === userId ? s.noLeidas : 0))
  const cargar   = useBandejaStore(s => s.cargar)

  useEffect(() => {
    if (!userId) return
    void cargar()
    const subApp = AppState.addEventListener('change', estado => {
      if (estado === 'active') void cargar()
    })
    // Push recibido con la app abierta: la fila ya está en la bandeja (la
    // Edge Function la guarda antes de mandar el push), se fuerza la lectura.
    let quitarPush: (() => void) | null = null
    let desmontado = false
    if (!sinPush) {
      import('expo-notifications')
        .then(Notifications => {
          if (desmontado) return
          const sub = Notifications.addNotificationReceivedListener(() => { void cargar({ forzar: true }) })
          quitarPush = () => sub.remove()
        })
        .catch(e => console.warn('[bandeja] listener de push:', e))
    }
    return () => {
      desmontado = true
      subApp.remove()
      quitarPush?.()
    }
  }, [userId, cargar])

  if (!userId) return null

  const etiqueta = etiquetaBadge(noLeidas)
  return (
    <TouchableOpacity
      onPress={() => router.push(RUTA_BANDEJA as Href)}
      accessibilityRole="button"
      accessibilityLabel={noLeidas > 0 ? `Notificaciones, ${noLeidas} sin leer` : 'Notificaciones'}
      activeOpacity={0.8}
      style={[styles.boton, { backgroundColor: tc.card, borderColor: tc.oroHondo }]}
    >
      <Feather name="bell" size={20} color={tc.texto} />
      {etiqueta !== '' && (
        <View style={[styles.badge, { backgroundColor: tc.rojoUrgente, borderColor: tc.fondo }]}>
          <Text style={[styles.badgeTexto, { color: tc.blanco }]} allowFontScaling={false}>{etiqueta}</Text>
        </View>
      )}
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  boton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Fuera del círculo (sin overflow hidden), arriba a la derecha.
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeTexto: {
    fontFamily: fonts.label,
    fontSize: 11,
    lineHeight: 13,
  },
})
