import { View, Text, Image, TouchableOpacity, StyleSheet, Alert } from 'react-native'
import * as ImagePicker from 'expo-image-picker'
import { agregarImagenes, MAX_IMAGENES_NOTICIA } from '@/lib/noticiaSubcomision'
import { fonts } from '@/constants/theme'
import { useTheme } from '@/contexts/ThemeContext'

// Image picker for the "nueva noticia" forms of every role that publishes
// (Subcomisión, Secretaría, admin comunicados): up to MAX_IMAGENES_NOTICIA
// images with preview and QUITAR. Multiple selection does not support
// cropping (allowsEditing), so the images go as picked, compressed. The
// parent keeps the local URIs and uploads them with lib/imagenesNoticia.ts.
// `deshabilitado` (while saving) hides AGREGAR and QUITAR: the upload already
// took a snapshot of the list, so changes made now would be lost.
export function SelectorImagenesNoticia({
  uris,
  onChange,
  deshabilitado = false,
}: {
  uris:     string[]
  onChange: (uris: string[]) => void
  deshabilitado?: boolean
}) {
  const { colors: tc } = useTheme()
  const restantes = MAX_IMAGENES_NOTICIA - uris.length

  const elegirImagenes = async () => {
    if (restantes <= 0) return
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (status !== 'granted') {
      Alert.alert('Permiso requerido', 'Necesitás permitir acceso a la galería.')
      return
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: 'images',
      allowsMultipleSelection: true,
      selectionLimit: restantes,
      orderedSelection: true,
      quality: 0.8,
    })
    if (result.canceled || result.assets.length === 0) return
    // selectionLimit is not enforced on every platform: cap it here too.
    onChange(agregarImagenes(uris, result.assets.map(a => a.uri)).lista)
  }

  const quitarImagen = (indice: number) => {
    onChange(uris.filter((_, i) => i !== indice))
  }

  return (
    <View>
      <Text style={[s.label, { color: tc.oro }]}>
        IMÁGENES (OPCIONAL, HASTA {MAX_IMAGENES_NOTICIA})
      </Text>
      {uris.length > 0 && (
        <View style={s.previews}>
          {uris.map((uri, i) => (
            <View key={`${uri}-${i}`} style={s.previewItem}>
              <Image source={{ uri }} style={[s.preview, { backgroundColor: tc.grisClaro }]} />
              {!deshabilitado && <TouchableOpacity
                onPress={() => quitarImagen(i)}
                activeOpacity={0.7}
                style={s.previewQuitar}
                accessibilityRole="button"
                accessibilityLabel={`Quitar imagen ${i + 1}`}
              >
                <Text style={[s.previewQuitarTexto, { color: tc.rojoTexto }]}>QUITAR</Text>
              </TouchableOpacity>}
            </View>
          ))}
        </View>
      )}
      {restantes > 0 && !deshabilitado && (
        <TouchableOpacity
          onPress={() => { void elegirImagenes() }}
          activeOpacity={0.8}
          style={[s.boton, { borderColor: tc.grisClaro }]}
          accessibilityRole="button"
        >
          <Text style={[s.botonTexto, { color: tc.oro }]}>
            {uris.length === 0 ? '+ AGREGAR IMÁGENES' : `+ AGREGAR MÁS (QUEDAN ${restantes})`}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  )
}

const s = StyleSheet.create({
  label:              { fontFamily: fonts.label, fontSize: 13, letterSpacing: 2, marginBottom: 6 },
  boton:              { borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 6, paddingVertical: 18, alignItems: 'center', marginBottom: 20 },
  botonTexto:         { fontFamily: fonts.label, fontSize: 13, letterSpacing: 1.5, fontWeight: '600' },
  previews:           { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 12 },
  previewItem:        { width: '30%' },
  preview:            { width: '100%', aspectRatio: 1, borderRadius: 6 },
  previewQuitar:      { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  previewQuitarTexto: { fontFamily: fonts.label, fontSize: 12, letterSpacing: 1.5, fontWeight: '600' },
})
