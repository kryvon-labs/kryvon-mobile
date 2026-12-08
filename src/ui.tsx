import type { ReactNode } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { useTheme } from './theme';

const paths = {
  activity: 'M3 12h4l3-7 4 14 3-7h4',
  arrowUp: 'M6 18 18 6M7 6h11v11',
  arrowDown: 'M18 6 6 18M6 7v11h11',
  back: 'm15 18-6-6 6-6',
  check: 'm5 12 4 4L19 6',
  chevron: 'm9 18 6-6-6-6',
  chevronDown: 'm6 9 6 6 6-6',
  close: 'm6 6 12 12M18 6 6 18',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  download: 'M12 3v12m-5-5 5 5 5-5M5 17v4h14v-4',
  file: 'M13 3H6v18h12V8l-5-5Zm0 0v5h5M9 13h6m-6 4h6',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9.5 9a2.5 2.5 0 1 1 4 2c-1 .7-1.5 1.2-1.5 2.5M12 17h.01',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4m-4 8v-4',
  moon: 'M20 15A8.5 8.5 0 0 1 9 4a8.5 8.5 0 1 0 11 11Z',
  nodes: 'M4 4h6v6H4zM14 14h6v6h-6zM10 7h5a2 2 0 0 1 2 2v5M7 10v5a2 2 0 0 0 2 2h5',
  plus: 'M12 5v14M5 12h14',
  refresh: 'M20 11a8 8 0 1 0-2 6m2-12v6h-6',
  scan: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5m3-3h10',
  settings: 'M4 7h16M4 17h16M8 4v6m8 4v6',
  sign: 'M4 20l4-.8L20 7l-3-3L5 16zM14 7l3 3M12 20h8',
  sun: 'M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4M16 12a4 4 0 1 0-8 0 4 4 0 0 0 8 0Z',
  trash: 'M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5',
  wallet: 'M20 8V5H4v14h16v-3m-6-8h7v8h-7a4 4 0 0 1 0-8Zm2 4h.1',
};
export type IconName = keyof typeof paths;

export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color?: string }) {
  const { colors } = useTheme();
  return <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
    <Path d={paths[name]} fill="none" stroke={color ?? colors.text} strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>;
}

export function Brand({ compact = false }: { compact?: boolean }) {
  const { colors } = useTheme();
  return <View style={styles.brand}>
    <Image source={require('../assets/mark.png')} style={styles.mark} accessibilityIgnoresInvertColors />
    <Text style={[styles.brandText, { color: colors.text, fontSize: compact ? 20 : 22 }]}>kryvon<Text style={{ color: colors.accent }}>.</Text></Text>
  </View>;
}

export function IconButton({ icon, label, onPress, danger, disabled }: {
  icon: IconName; label: string; onPress: () => void; danger?: boolean; disabled?: boolean;
}) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.iconButton, { backgroundColor: pressed ? colors.raised : colors.surface,
      borderColor: colors.line, opacity: disabled ? 0.46 : 1 }]}>
    <Icon name={icon} color={danger ? colors.error : colors.mutedStrong} />
  </Pressable>;
}

export function Button({ label, icon, disabled, loading, secondary, invalid, onPress }: {
  label: string; icon?: IconName; disabled?: boolean; loading?: boolean; secondary?: boolean; invalid?: boolean; onPress: () => void;
}) {
  const { colors } = useTheme();
  const ink = secondary ? colors.text : colors.onAccent;
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled || !!loading, busy: !!loading }}
    disabled={disabled || loading} onPress={onPress}
    style={({ pressed }) => [styles.button, {
      backgroundColor: secondary ? colors.surface : colors.accent,
      borderColor: invalid ? colors.error : secondary ? colors.line : colors.accent,
      opacity: disabled ? 0.46 : pressed ? 0.78 : 1,
    }]}>
    {loading ? <ActivityIndicator color={ink} /> : icon && <Icon name={icon} size={19} color={ink} />}
    <Text style={[styles.buttonText, { color: ink }]}>{label}</Text>
  </Pressable>;
}

export function FieldError({ message }: { message?: string }) {
  const { colors } = useTheme();
  if (!message) return null;
  return <Text accessibilityLiveRegion="polite" style={{ color: colors.error, fontSize: 12, lineHeight: 18 }}>{message}</Text>;
}

export function Field({ label, error, ...props }: TextInputProps & { label: string; error?: string }) {
  const { colors, isDark } = useTheme();
  return <View style={{ gap: 7 }}>
    <Text style={[styles.label, { color: error ? colors.error : colors.mutedStrong }]}>{label}</Text>
    <TextInput {...props} accessibilityLabel={label} accessibilityHint={error || props.accessibilityHint}
      keyboardAppearance={isDark ? 'dark' : 'light'}
      autoCapitalize="none" autoCorrect={false} placeholderTextColor={colors.muted}
      selectionColor={colors.accent} style={[styles.input, {
        color: colors.text, borderColor: error ? colors.error : colors.line, backgroundColor: colors.surface,
      }, props.style]} />
    <FieldError message={error} />
  </View>;
}

export function Notice({ children, error = true }: { children: ReactNode; error?: boolean }) {
  const { colors } = useTheme();
  return <View style={[styles.notice, { backgroundColor: error ? colors.errorBg : colors.tint }]}>
    <Text accessibilityLiveRegion="polite" style={{ color: error ? colors.error : colors.accent, fontSize: 14, lineHeight: 20 }}>{children}</Text>
  </View>;
}

export function Sheet({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const { colors } = useTheme();
  return <Modal visible animationType="slide" onRequestClose={close} statusBarTranslucent>
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[shell.width, shell.split, styles.sheetHeader]}>
          <Text accessibilityRole="header" style={[shell.sectionTitle, { color: colors.text }]}>{title}</Text>
          <IconButton icon="close" label="Close" onPress={close} />
        </View>
        <ScrollView contentContainerStyle={[shell.width, styles.sheetBody]} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  </Modal>;
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Wallet operation failed.';
}

export const shell = StyleSheet.create({
  width: { width: '100%', maxWidth: 540, alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  split: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 32, lineHeight: 40, letterSpacing: -1.3, fontWeight: '700' },
  subtitle: { fontSize: 15, lineHeight: 23 },
  sectionTitle: { fontSize: 20, lineHeight: 26, letterSpacing: -0.45, fontWeight: '700' },
  panel: { borderWidth: 1, borderRadius: 19, overflow: 'hidden' },
});

const styles = StyleSheet.create({
  sheetHeader: { paddingHorizontal: 22, paddingVertical: 13 },
  sheetBody: { padding: 22, gap: 16 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  mark: { width: 34, height: 34, borderRadius: 10 },
  brandText: { fontWeight: '700', letterSpacing: -0.7 },
  iconButton: { width: 44, height: 44, borderWidth: 1, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  button: { minHeight: 52, borderRadius: 14, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, paddingHorizontal: 12, paddingVertical: 12 },
  buttonText: { fontSize: 15, fontWeight: '700', textAlign: 'center' },
  label: { fontSize: 13, fontWeight: '600' },
  input: { minHeight: 52, borderRadius: 13, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 11, fontSize: 16 },
  notice: { borderRadius: 13, padding: 13 },
});
