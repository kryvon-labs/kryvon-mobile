import { useMemo, useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { setStringAsync } from 'expo-clipboard';
import qrcode from 'qrcode-generator';
import Svg, { Path, Rect } from 'react-native-svg';
import { MAINNET_GENESIS, network, type Payment } from './network';
import { compactBody, formatAmount, lockFor, parseAmount, paymentTransaction, preparePayment, signingContext } from './protocol/transaction.mjs';
import { hex, PUBLIC_KEY_BYTES, SIGNATURE_BYTES, unhex } from './protocol/encoding.mjs';
import { mono, useTheme } from './theme';
import { Button, errorText, Field, IconButton, Notice, shell } from './ui';
import { signPayment, type Wallet } from './vault';

function Sheet({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const { colors } = useTheme();
  return <Modal visible animationType="slide" onRequestClose={close} statusBarTranslucent>
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[shell.width, shell.split, styles.header]}>
          <Text accessibilityRole="header" style={[shell.sectionTitle, { color: colors.text }]}>{title}</Text>
          <IconButton icon="close" label="Close" onPress={close} />
        </View>
        <ScrollView contentContainerStyle={[shell.width, styles.body]} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  </Modal>;
}

export function Receive({ address, close }: { address: string; close: () => void }) {
  const { colors } = useTheme();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const { size, drawing } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(address, 'Byte');
    qr.make();
    const count = qr.getModuleCount();
    let drawing = '';
    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        if (qr.isDark(row, column)) drawing += `M${column + 4} ${row + 4}h1v1h-1z`;
      }
    }
    return { size: count + 8, drawing };
  }, [address]);

  return <Sheet title="Receive KRVN" close={close}>
    <View style={styles.qr}>
      <Svg width="100%" height="100%" viewBox={`0 0 ${size} ${size}`} accessibilityLabel="Wallet address QR code">
        <Rect width={size} height={size} fill="white" />
        <Path d={drawing} fill="#090d12" />
      </Svg>
    </View>
    <View style={[shell.panel, styles.address, { backgroundColor: colors.surface, borderColor: colors.line }]}>
      <Text style={{ color: colors.muted, fontSize: 13 }}>Kryvon mainnet address</Text>
      <Text selectable style={{ color: colors.text, fontFamily: mono, fontSize: 14, lineHeight: 21 }}>{address}</Text>
    </View>
    {error !== '' && <Notice>{error}</Notice>}
    <Button label={copied ? 'Address copied' : 'Copy address'} icon={copied ? 'check' : 'copy'}
      onPress={() => { void setStringAsync(address).then(() => setCopied(true)).catch(error => setError(errorText(error))); }} />
  </Sheet>;
}

export function Send({ wallet, backup, available, close, remember, done }: {
  wallet: Wallet; backup: string; available: bigint;
  close: () => void; remember: (hash: string) => Promise<void>; done: (hash: string) => void;
}) {
  const { colors } = useTheme();
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
  const [password, setPassword] = useState('');
  const [review, setReview] = useState<{ payment: Payment; node: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const inFlight = useRef(false);

  async function perform(label: string, action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(label);
    setError('');
    try {
      await action();
    } catch (error) {
      setError(errorText(error));
    } finally {
      inFlight.current = false;
      setBusy('');
      setPassword('');
    }
  }

  function prepare() {
    void perform('Preparing payment', async () => {
      const address = recipient.trim();
      lockFor(address);
      const value = parseAmount(amount.trim().replace(',', '.'));
      setReview(await network.prepare(wallet.address, address.toLowerCase(), value));
    });
  }

  function broadcast() {
    if (!review) return;
    const { payment, node } = review;
    void perform('Signing payment', async () => {
      const verified = preparePayment(payment.cells, wallet.address, payment.recipient, payment.amount, payment.feeRate, payment.fee);
      if (verified.cells.length !== payment.cells.length || verified.change !== payment.change
        || JSON.stringify(verified.outputs) !== JSON.stringify(payment.outputs)) {
        throw new Error('Payment details changed. Review the transaction again.');
      }
      const key = unhex(wallet.publicKey, PUBLIC_KEY_BYTES);
      const context = signingContext(verified.cells, verified.outputs, [key], verified.cells.map((_, i) => i), MAINNET_GENESIS);
      const compact = compactBody(verified.cells, verified.outputs);
      const signed = await signPayment(backup, password, hex(context), hex(compact));
      if (signed.publicKey !== wallet.publicKey) throw new Error('Payment key does not match this wallet.');
      const tx = paymentTransaction(verified, key, unhex(signed.signature, SIGNATURE_BYTES));
      setBusy('Submitting payment');
      const hash = await network.send(tx, signed.txid, node, remember);
      done(hash);
    });
  }

  return <Sheet title={review ? 'Review payment' : 'Send KRVN'} close={() => { if (!inFlight.current) close(); }}>
    {review ? <>
      <View style={[shell.panel, styles.review, { backgroundColor: colors.surface, borderColor: colors.line }]}>
        <ReviewLine label="Recipient" value={review.payment.recipient} />
        <ReviewLine label="Amount" value={formatAmount(review.payment.amount, 2) + ' KRVN'} />
        <ReviewLine label="Network fee" value={formatAmount(review.payment.fee) + ' KRVN'} />
        <ReviewLine label="Total" value={formatAmount(review.payment.amount + review.payment.fee, 2) + ' KRVN'} />
      </View>
      <Field label="Wallet password" value={password} onChangeText={setPassword} editable={!busy} secureTextEntry maxLength={1024} />
      {error !== '' && <Notice>{error}</Notice>}
      <Button label={busy || 'Sign and send'} icon="arrowUp" loading={!!busy} disabled={!password} onPress={broadcast} />
      <Button label="Edit payment" icon="back" secondary disabled={!!busy}
        onPress={() => { setReview(null); setPassword(''); setError(''); }} />
    </> : <>
      <Field label="Recipient address" placeholder="kry1…" value={recipient} onChangeText={setRecipient} editable={!busy} maxLength={128} />
      <Field label="Amount (KRVN)" placeholder="0.00" value={amount} onChangeText={setAmount} editable={!busy} keyboardType="decimal-pad" maxLength={30} />
      <Text style={{ color: colors.muted, fontSize: 13 }}>Available {formatAmount(available, 2)} KRVN</Text>
      {error !== '' && <Notice>{error}</Notice>}
      <Button label={busy || 'Review payment'} icon="arrowUp" loading={!!busy} disabled={!amount || !recipient} onPress={prepare} />
    </>}
  </Sheet>;
}

function ReviewLine({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return <View style={{ gap: 5 }}>
    <Text style={{ color: colors.muted, fontSize: 13 }}>{label}</Text>
    <Text selectable style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}>{value}</Text>
  </View>;
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 22, paddingVertical: 13 },
  body: { padding: 22, gap: 16 },
  qr: { width: 248, height: 248, maxWidth: '100%', borderRadius: 16, overflow: 'hidden', alignSelf: 'center', backgroundColor: '#fff' },
  address: { padding: 15, gap: 6 },
  review: { gap: 13, padding: 17 },
});
