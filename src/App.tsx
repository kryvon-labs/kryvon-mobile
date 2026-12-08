import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import WalletScreen from './WalletScreen';
import { PasswordForm, RenameForm, WalletControls, WalletPicker, type WalletSetup } from './WalletManage';
import { createNetwork, loadCustomNodes, saveCustomNodes, type CustomNode } from './network';
import { dark, light, Theme, useTheme } from './theme';
import { Brand, Button, errorText, Field, FieldError, Icon, IconButton, Notice, shell, type IconName } from './ui';
import * as vault from './vault';

export default function App() {
  return <SafeAreaProvider><WalletApp /></SafeAreaProvider>;
}

type Mode = 'entry' | 'unlock' | WalletSetup;
type Panel = 'wallets' | 'password' | 'rename' | null;

function WalletApp() {
  const [isDark, setDark] = useState(true);
  const [wallets, setWallets] = useState<vault.Wallets>();
  const [opened, setOpened] = useState<vault.OpenWallet | null>(null);
  const [setup, setSetup] = useState<WalletSetup | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [lockNotice, setLockNotice] = useState('');
  const [customNodes, setCustomNodes] = useState<CustomNode[]>([]);
  const [nodesError, setNodesError] = useState('');
  const [storageError, setStorageError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const colors = isDark ? dark : light;
  const profile = wallets?.profiles.find(item => item.address === wallets.active);
  const session = opened && profile?.address === opened.wallet.address ? opened : null;
  const mode = setup ?? (profile ? 'unlock' : 'entry');
  const network = useMemo(() => createNetwork(customNodes), [customNodes]);

  useEffect(() => {
    let active = true;
    vault.loadWallets().then(value => { if (active) setWallets(value); })
      .catch(error => { if (active) setStorageError(errorText(error)); });
    vault.loadTheme().then(value => { if (active && value === 'light') setDark(false); }).catch(() => {});
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    let active = true;
    loadCustomNodes().then(nodes => { if (active) setCustomNodes(nodes); })
      .catch(error => { if (active) setNodesError(errorText(error)); });
    return () => { active = false; };
  }, []);

  async function updateNodes(nodes: CustomNode[]) {
    await saveCustomNodes(nodes);
    setCustomNodes(nodes);
    setNodesError('');
  }

  function toggleTheme() {
    setDark(!isDark);
    void vault.saveTheme(!isDark).catch(() => {});
  }

  function startSetup(next: WalletSetup) {
    setPanel(null);
    setSetup(next);
  }

  function lock(message = '') {
    setOpened(null);
    setPanel(null);
    setLockNotice(message);
  }

  async function submit(name: string, password: string, text: string | null) {
    if (!wallets) return;
    if (mode === 'unlock' && profile) {
      setOpened(await vault.unlockWallet(profile, password));
    } else if (setup) {
      const result = await vault.addWallet(wallets, name, password, text);
      setWallets(result.wallets);
      setOpened(result.opened);
      setSetup(null);
    }
    setLockNotice('');
  }

  async function select(address: string) {
    if (!wallets) return;
    const next = await vault.selectWallet(wallets, address);
    if (next.active !== wallets.active) lock();
    setWallets(next);
    setPanel(null);
  }

  const closePanel = () => setPanel(null);
  const switchWallet = () => setPanel('wallets');

  return <Theme.Provider value={{ colors, isDark }}>
    <SafeAreaView style={[styles.root, { backgroundColor: colors.bg }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      {!wallets ? <View style={[shell.width, styles.loading]}>
          {storageError ? <>
            <Notice>{storageError}</Notice>
            <Button label="Retry" onPress={() => { setStorageError(''); setAttempt(value => value + 1); }} />
          </> : <ActivityIndicator color={colors.accent} />}
        </View>
        : profile && session && !setup
          ? <WalletScreen key={profile.address} wallet={session.wallet} backup={session.backup}
            name={profile.name} switchWallet={switchWallet} toggleTheme={toggleTheme}
            lock={() => lock()} changePassword={() => setPanel('password')} renameWallet={() => setPanel('rename')}
            network={network} customNodes={customNodes} updateNodes={updateNodes} nodesError={nodesError} />
          : <Welcome key={mode + ':' + (profile?.address ?? '')} mode={mode} profile={profile}
            notice={lockNotice} toggleTheme={toggleTheme} switchWallet={switchWallet}
            setup={startSetup} back={() => setSetup(null)} submitWallet={submit} />}
      {panel === 'wallets' && wallets && <WalletPicker wallets={wallets} select={select} setup={startSetup} close={closePanel} />}
      {panel === 'password' && profile && session && <PasswordForm profile={profile} close={closePanel}
        change={async (password, newPassword) => {
          await vault.changePassword(profile, password, newPassword);
          lock('Password updated. Unlock with your new password.');
        }} />}
      {panel === 'rename' && wallets && profile && session && <RenameForm profile={profile} close={closePanel}
        rename={async name => {
          setWallets(await vault.renameWallet(wallets, name));
          closePanel();
        }} />}
    </SafeAreaView>
  </Theme.Provider>;
}

function Welcome({ mode, profile, notice, toggleTheme, switchWallet, setup, back, submitWallet }: {
  mode: Mode;
  profile?: vault.WalletProfile;
  notice: string;
  toggleTheme: () => void;
  switchWallet: () => void;
  setup: (mode: WalletSetup) => void;
  back: () => void;
  submitWallet: (name: string, password: string, text: string | null) => Promise<void>;
}) {
  const { colors } = useTheme();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Partial<Record<'file' | 'name' | 'password' | 'confirmation', string>>>({});
  const inFlight = useRef(false);
  const adding = mode === 'create' || mode === 'import';

  async function choose() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setFields(values => ({ ...values, file: undefined }));
    try {
      const selection = await vault.pickBackup();
      if (selection) setFile(selection);
    } catch (error) {
      setFields(values => ({ ...values, file: errorText(error) }));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function submit() {
    if (inFlight.current) return;
    const errors: typeof fields = {};
    if (mode === 'import' && !file) errors.file = 'Choose an encrypted wallet backup.';
    if (adding && !name.trim()) errors.name = 'Enter a name for this wallet.';
    if (!password) {
      errors.password = 'Enter the wallet password.';
    } else if (Array.from(password).length < 8) {
      errors.password = 'Use at least 8 characters.';
    }
    if (mode === 'create' && (!confirmation || password !== confirmation)) {
      errors.confirmation = confirmation ? 'Passwords do not match.' : 'Confirm your password.';
    }
    setError('');
    setFields(errors);
    if (Object.keys(errors).length) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await submitWallet(name, password, mode === 'import' ? file!.text : null);
    } catch (error) {
      const message = errorText(error);
      if (/incorrect password|use a password/i.test(message)) {
        setFields({ password: message });
      } else if (mode === 'import' && /unsupported or damaged|wallet json|already loaded/i.test(message)) {
        setFields({ file: message });
      } else {
        setError(message);
      }
    } finally {
      inFlight.current = false;
      setPassword('');
      setConfirmation('');
      setBusy(false);
    }
  }

  const entry = mode === 'entry';
  const nameError = fields.name ?? (mode === 'import' && file && !name.trim() ? 'Enter a name for this wallet.' : undefined);
  const title = { entry: 'Kryvon Wallet', create: 'Create wallet', import: 'Import wallet', unlock: 'Unlock wallet' }[mode];

  return <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View style={[shell.width, shell.split, styles.header]}>
      {adding
        ? <IconButton icon="back" label="Back" onPress={() => { if (!inFlight.current) back(); }} />
        : <Brand />}
      <WalletControls name={mode === 'unlock' ? profile?.name : undefined} toggleTheme={toggleTheme}
        switchWallet={switchWallet} disabled={busy} />
    </View>
    <ScrollView contentContainerStyle={[shell.width, styles.content]} keyboardShouldPersistTaps="handled">
      <View style={[styles.heroIcon, { backgroundColor: colors.tint, borderColor: colors.ring }]}>
        <Icon name={entry ? 'wallet' : mode === 'import' ? 'file' : 'lock'} size={33} color={colors.accent} />
      </View>
      <View style={{ gap: 7 }}>
        <Text accessibilityRole="header" style={[shell.title, { color: colors.text }]}>{title}</Text>
        {mode === 'create' && <Text style={[shell.subtitle, { color: colors.muted }]}>Choose a password to encrypt your wallet backup.</Text>}
        {mode === 'import' && <Text style={[shell.subtitle, { color: colors.muted }]}>Open an encrypted Kryvon wallet JSON backup.</Text>}
        {mode === 'unlock' && profile && <Text style={[shell.subtitle, { color: colors.muted }]}>
          {profile.name + ' · ' + profile.address.slice(0, 12) + '…' + profile.address.slice(-7)}
        </Text>}
      </View>
      {entry ? <View style={styles.options}>
        <EntryOption icon="plus" title="Create a wallet" detail="Generate a new Kryvon address" onPress={() => setup('create')} />
        <EntryOption icon="download" title="Import a wallet" detail="Restore an encrypted backup" onPress={() => setup('import')} />
      </View> : <View style={styles.form}>
        {mode === 'unlock' && notice !== '' && <Notice error={false}>{notice}</Notice>}
        {mode === 'import' && <View style={{ gap: 7 }}>
          <Button label={file ? file.name : 'Choose backup file'} icon="file" secondary invalid={!!fields.file} disabled={busy} onPress={() => void choose()} />
          <FieldError message={fields.file} />
        </View>}
        {adding && <Field label="Wallet name (required)" placeholder="e.g. Main wallet" value={name} error={nameError}
          onChangeText={value => { setName(value); setFields(errors => ({ ...errors, name: undefined })); }}
          editable={!busy} maxLength={vault.WALLET_NAME_LIMIT} />}
        <Field label="Password" placeholder={mode === 'create' ? 'At least 8 characters' : 'Wallet password'} value={password}
          error={fields.password} onChangeText={value => { setPassword(value); setFields(errors => ({ ...errors, password: undefined })); }}
          editable={!busy} secureTextEntry maxLength={1024} />
        {mode === 'create' && <Field label="Confirm password" value={confirmation} error={fields.confirmation}
          onChangeText={value => { setConfirmation(value); setFields(errors => ({ ...errors, confirmation: undefined })); }}
          editable={!busy} secureTextEntry maxLength={1024} />}
        {error !== '' && <Notice>{error}</Notice>}
        <Button label={title} icon="lock" loading={busy} onPress={() => void submit()} />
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
