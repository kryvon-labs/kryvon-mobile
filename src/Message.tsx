import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { setStringAsync } from 'expo-clipboard';
import { mono, useTheme } from './theme';
import { Button, errorText, Field, Notice, Sheet, shell } from './ui';
import { signMessage, verifyMessage, type SignedMessage } from './vault';

export function MessageSheet({ mode, backup, walletKey, close }: {
  mode: 'sign' | 'verify'; backup: string; walletKey: string; close: () => void;
}) {
  const { colors } = useTheme();
  const signing = mode === 'sign';
  const [message, setMessage] = useState('');
  const [password, setPassword] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const [signature, setSignature] = useState('');
  const [signed, setSigned] = useState<SignedMessage | null>(null);
  const [valid, setValid] = useState<boolean | null>(null);
  const [copied, setCopied] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  function resetResult() {
    setSigned(null);
    setValid(null);
    setError('');
    setCopied('');
  }

  async function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    resetResult();
    try {
      if (signing) {
        const result = await signMessage(backup, password, message);
        if (result.publicKey !== walletKey) throw new Error('The signature belongs to a different wallet.');
        setSigned(result);
      } else {
        setValid(await verifyMessage(message, signature.trim(), publicKey.trim()));
      }
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPassword('');
      setBusy(false);
      inFlight.current = false;
    }
  }

  async function copy(text: string, label: string) {
    try {
      await setStringAsync(text);
      setCopied(label + ' copied.');
    } catch (error) {
      setError(errorText(error));
    }
  }

  return <Sheet title={signing ? 'Sign message' : 'Verify signature'} close={() => { if (!inFlight.current) close(); }}>
    <Field label="Message" value={message} onChangeText={text => { setMessage(text); resetResult(); }}
      multiline editable={!busy} maxLength={8192} style={styles.message} />
    {signing ? <Field label="Wallet password" value={password} onChangeText={setPassword}
      editable={!busy} secureTextEntry maxLength={1024} /> : <>
      <Field label="Public key" value={publicKey} onChangeText={text => { setPublicKey(text); resetResult(); }}
        editable={!busy} multiline maxLength={300} style={styles.hexInput} />
      <Field label="Signature" value={signature} onChangeText={text => { setSignature(text); resetResult(); }}
        editable={!busy} multiline maxLength={600} style={styles.hexInput} />
    </>}
    {error !== '' && <Notice>{error}</Notice>}
    {valid !== null && <Notice error={!valid}>{valid ? 'Signature verified.' : 'Signature does not match this message and public key.'}</Notice>}
    <Button label={signing ? 'Sign message' : 'Verify signature'} icon={signing ? 'sign' : 'check'}
      loading={busy} disabled={signing ? !password : !publicKey.trim() || !signature.trim()} onPress={() => void submit()} />
    {signed && <>
      <View style={[shell.panel, styles.result, { backgroundColor: colors.surface, borderColor: colors.line }]}>
        <Text style={{ color: colors.muted, fontSize: 13 }}>Public key</Text>
        <Text selectable style={[styles.hex, { color: colors.text }]}>{signed.publicKey}</Text>
        <Text style={{ color: colors.muted, fontSize: 13 }}>Signature</Text>
        <Text selectable style={[styles.hex, { color: colors.text }]}>{signed.signature}</Text>
      </View>
      {copied !== '' && <Notice error={false}>{copied}</Notice>}
      <Button label="Copy signature" icon="copy" secondary onPress={() => void copy(signed.signature, 'Signature')} />
      <Button label="Copy public key" icon="copy" secondary onPress={() => void copy(signed.publicKey, 'Public key')} />
    </>}
  </Sheet>;
}

const styles = StyleSheet.create({
  message: { minHeight: 100, textAlignVertical: 'top' },
  hexInput: { fontFamily: mono, fontSize: 13, textAlignVertical: 'top' },
  result: { padding: 14, gap: 8 },
  hex: { fontFamily: mono, fontSize: 12, lineHeight: 18 },
});
