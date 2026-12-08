import { useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { setStringAsync } from 'expo-clipboard';
import qrcode from 'qrcode-generator';
import Svg, { Path, Rect } from 'react-native-svg';
import { MAINNET_GENESIS, type Network, type Payment } from './network';
import { compactBody, formatBalance, formatGroupedAmount, MIN_CELL, parseAmount, paymentTransaction, preparePayment, signingContext } from './protocol/transaction.mjs';
import { hex, parseRecipientAddress, PUBLIC_KEY_BYTES, SIGNATURE_BYTES, unhex } from './protocol/encoding.mjs';
import { mono, useTheme } from './theme';
import { Button, errorText, Field, Notice, Sheet, shell } from './ui';
import { signPayment, type Wallet } from './vault';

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

export function Send({ wallet, backup, available, network, initialRecipient = '', close, remember, done }: {
  wallet: Wallet; backup: string; available: bigint; network: Network; initialRecipient?: string;
  close: () => void; remember: (hash: string) => Promise<void>; done: (hash: string) => void;
}) {
  const { colors } = useTheme();
  const [recipient, setRecipient] = useState(initialRecipient);
  const [amount, setAmount] = useState('');
  const [password, setPassword] = useState('');
  const [review, setReview] = useState<{ payment: Payment; node: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Partial<Record<'recipient' | 'amount' | 'password', string>>>({});
  const inFlight = useRef(false);

  async function perform(label: string, action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(label);
    setError('');
    try {
      await action();
    } catch (error) {
      const message = errorText(error);
      if (review && /incorrect password|use a password/i.test(message)) setFields({ password: message });
      else setError(message);
    } finally {
      inFlight.current = false;
      setBusy('');
      setPassword('');
    }
  }

  function prepare() {
    if (inFlight.current) return;
    const errors: typeof fields = {};
    let address = '';
    let value = 0n;
    try {
      address = parseRecipientAddress(recipient);
    } catch {
      errors.recipient = 'Enter a valid Kryvon address.';
    }
    try {
      value = parseAmount(amount.trim().replace(',', '.'));
      if (value < MIN_CELL) errors.amount = 'Minimum amount is 0.73 KRVN.';
    } catch (error) {
      errors.amount = errorText(error);
    }
    setFields(errors);
    setError('');
    if (!address || errors.amount) return;
    void perform('Preparing payment', async () => {
      setReview(await network.prepare(wallet.address, address, value));
    });
  }

  function broadcast() {
    if (!review) return;
    if (Array.from(password).length < 8) {
      setFields({ password: password ? 'Use at least 8 characters.' : 'Enter the wallet password.' });
      return;
    }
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
        <ReviewLine label="Amount" value={formatGroupedAmount(review.payment.amount, 2) + ' KRVN'} />
        <ReviewLine label="Network fee" value={formatGroupedAmount(review.payment.fee) + ' KRVN'} />
        <ReviewLine label="Total" value={formatGroupedAmount(review.payment.amount + review.payment.fee, 2) + ' KRVN'} />
      </View>
      <Field label="Wallet password" value={password} error={fields.password}
        onChangeText={value => { setPassword(value); setFields({}); }} editable={!busy} secureTextEntry maxLength={1024} />
      {error !== '' && <Notice>{error}</Notice>}
      <Button label={busy || 'Sign and send'} icon="arrowUp" loading={!!busy} onPress={broadcast} />
      <Button label="Edit payment" icon="back" secondary disabled={!!busy}
        onPress={() => { setReview(null); setPassword(''); setError(''); setFields({}); }} />
    </> : <>
      <Field label="Recipient address" placeholder="kry1…" value={recipient} error={fields.recipient}
        onChangeText={value => { setRecipient(value); setFields(errors => ({ ...errors, recipient: undefined })); }} editable={!busy} maxLength={128} />
      <Field label="Amount (KRVN)" placeholder="0.00" value={amount} error={fields.amount}
        onChangeText={value => { setAmount(value); setFields(errors => ({ ...errors, amount: undefined })); }} editable={!busy} keyboardType="decimal-pad" maxLength={30} />
      <Text style={{ color: colors.muted, fontSize: 13 }}>Available {formatBalance(available)} KRVN</Text>
      {error !== '' && <Notice>{error}</Notice>}
      <Button label={busy || 'Review payment'} icon="arrowUp" loading={!!busy} onPress={prepare} />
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
  qr: { width: 248, height: 248, maxWidth: '100%', borderRadius: 16, overflow: 'hidden', alignSelf: 'center', backgroundColor: '#fff' },
  address: { padding: 15, gap: 6 },
  review: { gap: 13, padding: 17 },
});
