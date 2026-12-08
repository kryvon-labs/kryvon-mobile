import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import WalletScreen from './WalletScreen';
import { dark, light, Theme, useTheme } from './theme';
import { Brand, Button, errorText, Field, Icon, IconButton, Notice, shell, type IconName } from './ui';
import * as vault from './vault';

export default function App() {
  return <SafeAreaProvider><WalletApp /></SafeAreaProvider>;
}

function WalletApp() {
  const [isDark, setDark] = useState(true);
  const [backup, setBackup] = useState<string | null>();
  const [wallet, setWallet] = useState<vault.Wallet | null>(null);
  const [storageError, setStorageError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const colors = isDark ? dark : light;

  useEffect(() => {
    let active = true;
    vault.loadWallet().then(value => { if (active) setBackup(value); })
      .catch(error => { if (active) setStorageError(errorText(error)); });
    vault.loadTheme().then(value => { if (active && value === 'light') setDark(false); }).catch(() => {});
    return () => { active = false; };
  }, [attempt]);

  function toggleTheme() {
    setDark(!isDark);
    void vault.saveTheme(!isDark).catch(() => {});
  }

  function onOpened(result: { wallet: vault.Wallet; backup: string }) {
    setBackup(result.backup);
    setWallet(result.wallet);
  }

  return <Theme.Provider value={{ colors, isDark }}>
    <SafeAreaView style={[styles.root, { backgroundColor: colors.bg }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      {wallet && backup ? <WalletScreen key={wallet.address} wallet={wallet} backup={backup} toggleTheme={toggleTheme} lock={() => setWallet(null)} />
        : backup === undefined ? <View style={[shell.width, styles.loading]}>
          {storageError ? <>
            <Notice>{storageError}</Notice>
            <Button label="Retry" onPress={() => { setStorageError(''); setAttempt(value => value + 1); }} />
          </> : <ActivityIndicator color={colors.accent} />}
        </View>
        : <Welcome backup={backup} toggleTheme={toggleTheme} onOpened={onOpened} />}
    </SafeAreaView>
  </Theme.Provider>;
}

type Mode = 'entry' | 'create' | 'import' | 'unlock';

function Welcome({ backup, toggleTheme, onOpened }: {
  backup: string | null;
  toggleTheme: () => void;
  onOpened: (result: { wallet: vault.Wallet; backup: string }) => void;
}) {
  const { colors, isDark } = useTheme();
  const [mode, setMode] = useState<Mode>(backup ? 'unlock' : 'entry');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function go(next: Mode) {
    setMode(next);
    setPassword('');
    setConfirmation('');
    setFile(null);
    setError('');
  }

  async function choose() {
    setBusy(true);
    setError('');
    try {
      const selection = await vault.pickBackup();
      if (selection) setFile(selection);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (busy || (mode === 'import' && !file)) return;
    if (mode === 'create' && password !== confirmation) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await vault.openWallet(password, mode === 'import' ? file!.text : backup, mode !== 'unlock');
      onOpened(result);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPassword('');
      setConfirmation('');
      setBusy(false);
    }
  }

  const entry = mode === 'entry';
  const title = { entry: 'Kryvon Wallet', create: 'Create wallet', import: 'Import wallet', unlock: 'Unlock wallet' }[mode];

  return <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View style={[shell.width, shell.split, styles.header]}>
      {mode === 'create' || mode === 'import'
        ? <IconButton icon="back" label="Back" onPress={() => { if (!busy) go('entry'); }} />
        : <Brand />}
      <IconButton icon={isDark ? 'sun' : 'moon'} label={isDark ? 'Use light theme' : 'Use dark theme'} onPress={toggleTheme} />
    </View>
    <ScrollView contentContainerStyle={[shell.width, styles.content]} keyboardShouldPersistTaps="handled">
      <View style={[styles.heroIcon, { backgroundColor: colors.tint, borderColor: colors.ring }]}>
        <Icon name={entry ? 'wallet' : mode === 'import' ? 'file' : 'lock'} size={33} color={colors.accent} />
      </View>
      <View style={{ gap: 7 }}>
        <Text accessibilityRole="header" style={[shell.title, { color: colors.text }]}>{title}</Text>
        {mode === 'create' && <Text style={[shell.subtitle, { color: colors.muted }]}>Choose a password to encrypt your wallet backup.</Text>}
        {mode === 'import' && <Text style={[shell.subtitle, { color: colors.muted }]}>Open an encrypted Kryvon wallet JSON backup.</Text>}
      </View>
      {entry ? <View style={styles.options}>
        <EntryOption icon="plus" title="Create a wallet" detail="Generate a new Kryvon address" onPress={() => go('create')} />
        <EntryOption icon="download" title="Import a wallet" detail="Restore an encrypted backup" onPress={() => go('import')} />
      </View> : <View style={styles.form}>
        {mode === 'import' && <Button label={file ? file.name : 'Choose backup file'} icon="file" secondary disabled={busy} onPress={() => void choose()} />}
        <Field label="Password" placeholder={mode === 'create' ? 'At least 8 characters' : 'Wallet password'} value={password}
          onChangeText={setPassword} editable={!busy} secureTextEntry maxLength={1024} />
        {mode === 'create' && <Field label="Confirm password" value={confirmation} onChangeText={setConfirmation}
          editable={!busy} secureTextEntry maxLength={1024} />}
        {error !== '' && <Notice>{error}</Notice>}
        <Button label={title} icon="lock" loading={busy}
          disabled={!password || (mode === 'create' && !confirmation) || (mode === 'import' && !file)} onPress={() => void submit()} />
      </View>}
    </ScrollView>
  </KeyboardAvoidingView>;
}

function EntryOption({ icon, title, detail, onPress }: { icon: IconName; title: string; detail: string; onPress: () => void }) {
  const { colors } = useTheme();
  return <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [
    shell.row, styles.option, { borderColor: colors.line, backgroundColor: pressed ? colors.raised : colors.surface },
  ]}>
    <View style={[styles.optionIcon, { backgroundColor: colors.tint }]}><Icon name={icon} color={colors.accent} /></View>
    <View style={{ flex: 1, gap: 4 }}>
      <Text style={{ color: colors.text, fontSize: 17, fontWeight: '700' }}>{title}</Text>
      <Text style={{ color: colors.muted, fontSize: 13 }}>{detail}</Text>
    </View>
    <Icon name="chevron" size={17} color={colors.muted} />
  </Pressable>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  loading: { flex: 1, justifyContent: 'center', padding: 22, gap: 12 },
  header: { paddingHorizontal: 22, paddingVertical: 13 },
  content: { padding: 22, paddingTop: 43, gap: 22 },
  heroIcon: { width: 71, height: 71, borderRadius: 22, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  options: { gap: 12 },
  option: { minHeight: 80, borderWidth: 1, borderRadius: 17, paddingHorizontal: 14, paddingVertical: 12, gap: 13 },
  optionIcon: { width: 43, height: 43, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  form: { gap: 15 },
});
