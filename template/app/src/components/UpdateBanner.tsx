import { useUpdateProgress } from '@mxgi/app-kit/native'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { updater } from '@/lib/updates'

/** Stays at the bottom from the accepted update to its installation (Android). With tabs, put it above the tab bar. */
export function UpdateBanner() {
  const { bottom } = useSafeAreaInsets()
  const progress = useUpdateProgress(updater)
  if (!progress) return null
  const { phase, percent } = progress
  const failed = phase === 'failed'
  const title = { downloading: 'Update wird geladen', ready: 'Update bereit', installing: 'Update wird installiert', failed: 'Update fehlgeschlagen' }[phase]
  return (
    <View style={[styles.banner, { bottom: bottom + 12 }]}>
      <Text style={styles.title}>{percent !== null && phase === 'downloading' ? `${title} · ${percent} %` : title}</Text>
      {failed && <Pressable accessibilityRole="button" onPress={updater.close}><Text style={styles.button}>Schließen</Text></Pressable>}
      {(failed || phase === 'ready') && (
        <Pressable accessibilityRole="button" onPress={() => void updater.proceed()}><Text style={styles.button}>{failed ? 'Erneut' : 'Installieren'}</Text></Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  banner: { position: 'absolute', left: 12, right: 12, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 16, borderRadius: 16, backgroundColor: '#222' },
  title: { flex: 1, color: '#fff', fontSize: 15 },
  button: { color: '#8cf', fontSize: 15, fontWeight: '600', paddingVertical: 12 },
})
