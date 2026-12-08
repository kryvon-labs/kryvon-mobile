import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { mono, useTheme } from './theme';
import { Button, errorText, Field, Icon, IconButton, Notice, Sheet, shell } from './ui';
import { WALLET_NAME_LIMIT, type WalletProfile, type Wallets } from './vault';

export type WalletSetup = 'create' | 'import';

export function WalletControls({ name, switchWallet, toggleTheme, disabled }: {
  name?: string; switchWallet: () => void; toggleTheme: () => void; disabled?: boolean;
}) {
  const { colors, isDark } = useTheme();
  return <View style={[shell.row, styles.controls]}>
    <IconButton icon={isDark ? 'sun' : 'moon'} label={isDark ? 'Use light theme' : 'Use dark theme'} onPress={toggleTheme} />
    {name !== undefined && <Pressable accessibilityRole="button" accessibilityLabel={'Switch wallet. Selected wallet ' + name}
      accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={switchWallet}
      style={({ pressed }) => [shell.row, styles.switcher, { borderColor: colors.line, backgroundColor: pressed ? colors.raised : colors.surface }]}>
      <Icon name="wallet" size={17} color={colors.accent} />
      <Text numberOfLines={1} style={[styles.selectedName, { color: colors.text }]}>{name}</Text>
      <Icon name="chevronDown" size={15} color={colors.mutedStrong} />
    </Pressable>}
  </View>;
}

export function WalletPicker({ wallets, select, setup, close }: {
  wallets: Wallets; select: (address: string) => Promise<void>;
  setup: (mode: WalletSetup) => void; close: () => void;
}) {
  const { colors } = useTheme();
  const { busy, error, run, closeWhenReady } = useWalletForm(close);
  return <Sheet title="Switch wallet" close={closeWhenReady}>
    <View style={[shell.panel, { backgroundColor: colors.surface, borderColor: colors.line }]}>
      {wallets.profiles.map((profile, index) => {
        const selected = profile.address === wallets.active;
        return <Pressable key={profile.address} accessibilityRole="button" accessibilityState={{ selected, disabled: busy }}
          disabled={busy} onPress={() => void run(() => select(profile.address))}
          style={({ pressed }) => [shell.row, styles.item, {
            borderColor: colors.line, borderTopWidth: index ? 1 : 0,
            backgroundColor: selected ? colors.tint : pressed ? colors.raised : colors.surface,
          }]}>
          <View style={[styles.itemIcon, { backgroundColor: selected ? colors.surface : colors.raised }]}>
            <Icon name="wallet" size={19} color={colors.accent} />
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text numberOfLines={2} style={{ color: colors.text, fontSize: 16, fontWeight: '700' }}>{profile.name}</Text>
            <Text style={{ color: colors.muted, fontFamily: mono, fontSize: 12 }}>
              {profile.address.slice(0, 12) + '…' + profile.address.slice(-7)}
            </Text>
          </View>
          <Icon name={selected ? 'check' : 'chevron'} size={19} color={selected ? colors.accent : colors.muted} />
        </Pressable>;
      })}
    </View>
    {error !== '' && <Notice>{error}</Notice>}
    <Button label="Import wallet" icon="download" disabled={busy} onPress={() => setup('import')} />
    <Button label="Create wallet" icon="plus" secondary disabled={busy} onPress={() => setup('create')} />
  </Sheet>;
}

export function PasswordForm({ profile, change, close }: {
  profile: WalletProfile; change: (password: string, newPassword: string) => Promise<void>; close: () => void;
}) {
  const { colors } = useTheme();
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [fields, setFields] = useState<Partial<Record<'password' | 'newPassword' | 'confirmation', string>>>({});
  const { busy, error, run, closeWhenReady } = useWalletForm(close);

  function submit() {
    const errors: typeof fields = {};
    if (!password) errors.password = 'Enter the current password.';
    if (Array.from(newPassword).length < 8) errors.newPassword = 'Use at least 8 characters.';
    if (!confirmation || newPassword !== confirmation) {
      errors.confirmation = confirmation ? 'New passwords do not match.' : 'Confirm the new password.';
    }
    setFields(errors);
    if (Object.keys(errors).length) return;
    void run(async () => {
      try {
        await change(password, newPassword);
      } catch (error) {
        const message = errorText(error);
        if (/incorrect password|use a password/i.test(message)) setFields({ password: message });
        else throw error;
      } finally {
        setPassword('');
        setNewPassword('');
        setConfirmation('');
      }
    });
  }

  return <Sheet title="Change password" close={closeWhenReady}>
    <Text style={[shell.subtitle, { color: colors.muted }]}>{profile.name}</Text>
    <Field label="Current password" value={password} error={fields.password}
      onChangeText={value => { setPassword(value); setFields(errors => ({ ...errors, password: undefined })); }}
      editable={!busy} secureTextEntry maxLength={1024} />
    <Field label="New password" placeholder="At least 8 characters" value={newPassword} error={fields.newPassword}
      onChangeText={value => { setNewPassword(value); setFields(errors => ({ ...errors, newPassword: undefined, confirmation: undefined })); }}
      editable={!busy} secureTextEntry maxLength={1024} />
    <Field label="Confirm new password" value={confirmation} error={fields.confirmation}
      onChangeText={value => { setConfirmation(value); setFields(errors => ({ ...errors, confirmation: undefined })); }}
      editable={!busy} secureTextEntry maxLength={1024} />
    {error !== '' && <Notice>{error}</Notice>}
    <Button label="Change password" icon="lock" loading={busy} onPress={submit} />
  </Sheet>;
}

export function RenameForm({ profile, rename, close }: {
  profile: WalletProfile; rename: (name: string) => Promise<void>; close: () => void;
}) {
  const [name, setName] = useState(profile.name);
  const { busy, error, run, closeWhenReady } = useWalletForm(close);
  return <Sheet title="Rename wallet" close={closeWhenReady}>
    <Field label="Wallet name" value={name} onChangeText={setName} editable={!busy} maxLength={WALLET_NAME_LIMIT} />
    {error !== '' && <Notice>{error}</Notice>}
    <Button label="Save name" loading={busy} disabled={!name.trim() || name.trim() === profile.name}
      onPress={() => void run(() => rename(name))} />
  </Sheet>;
}

function useWalletForm(close: () => void) {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (error) {
      setError(errorText(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return { busy, error, run, closeWhenReady: () => { if (!inFlight.current) close(); } };
}

const styles = StyleSheet.create({
  controls: { gap: 8, flexShrink: 1 },
  switcher: { flexShrink: 1, minHeight: 44, gap: 6, paddingHorizontal: 10, borderWidth: 1, borderRadius: 13 },
  selectedName: { maxWidth: 160, flexShrink: 1, fontSize: 14, fontWeight: '700' },
  item: { minHeight: 66, padding: 12, gap: 12 },
  itemIcon: { width: 39, height: 39, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
