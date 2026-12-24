import { Modal, Pressable, StyleSheet, Text, View } from 'react-native'

type Props = { title: string; text: string; no: string; yes: string; onNo: () => void; onYes: () => void }

/** Placeholder look. Replace it with the dialog of your design. */
export function Question({ title, text, no, yes, onNo, onYes }: Props) {
  return (
    <Modal transparent animationType="fade" onRequestClose={onNo}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          <Text style={styles.text}>{text}</Text>
          <View style={styles.buttons}>
            <Pressable accessibilityRole="button" style={styles.button} onPress={onNo}>
              <Text style={styles.label}>{no}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" style={styles.button} onPress={onYes}>
              <Text style={styles.label}>{yes}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: '#0008' },
  card: { gap: 12, padding: 20, borderRadius: 16, backgroundColor: '#fff' },
  title: { fontSize: 20, fontWeight: '700' },
  text: { fontSize: 16, lineHeight: 22 },
  buttons: { flexDirection: 'row', gap: 12 },
  button: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#eee' },
  label: { fontSize: 16, fontWeight: '600' },
})
