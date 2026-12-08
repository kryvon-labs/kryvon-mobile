import { requireOptionalNativeModule } from 'expo';
import { getDocumentAsync } from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import * as Sharing from 'expo-sharing';

export type Wallet = { address: string; publicKey: string; createdAt: string };
type SignedPayment = { signature: string; publicKey: string; txid: string };
type NativeRequest =
  | { method: 'create'; password: string; createdAt: string }
  | { method: 'unlock'; password: string; text: string }
  | { method: 'sign'; password: string; text: string; context: string; body: string };

const native = requireOptionalNativeModule<{ request(json: string): Promise<string> }>('KryvonWallet');
const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const walletKey = 'kryvon.backup';
const themeKey = 'kryvon.theme';
const backupLimit = 8192;
const pendingKey = (address: string) => 'kryvon.pending.' + address;

async function request<T>(operation: NativeRequest): Promise<T> {
  if (!native) throw new Error('Open a native Kryvon build to use the wallet signer.');
  const reply = JSON.parse(await native.request(JSON.stringify(operation))) as { result: T; error?: string };
  if (reply.error) throw new Error(reply.error);
  return reply.result;
}

export function loadWallet() {
  return SecureStore.getItemAsync(walletKey, secureOptions);
}

export async function openWallet(password: string, text: string | null, persist: boolean) {
  const wallet = await request<Wallet>(text === null
    ? { method: 'create', password, createdAt: new Date().toISOString() }
    : { method: 'unlock', password, text });
  const backup = JSON.stringify(wallet);
  if (persist) await SecureStore.setItemAsync(walletKey, backup, secureOptions);
  return { wallet, backup };
}

export function signPayment(text: string, password: string, context: string, body: string) {
  return request<SignedPayment>({ method: 'sign', password, text, context, body });
}

export async function pickBackup() {
  const selected = await getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
  if (selected.canceled) return null;
  const asset = selected.assets[0];
  const file = new File(asset.uri);
  if ((asset.size ?? file.size) > backupLimit || file.size > backupLimit) {
    throw new Error('Wallet JSON must be at most 8 KB.');
  }
  const text = await file.text();
  if (text.length > backupLimit) throw new Error('Wallet JSON must be at most 8 KB.');
  return { name: asset.name, text };
}

export async function shareBackup(wallet: Wallet, backup: string) {
  if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is unavailable on this device.');
  const file = new File(Paths.cache, 'kryvon-' + wallet.address.slice(0, 12) + '-wallet.json');
  file.create({ overwrite: true });
  file.write(backup + '\n');
  await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json' });
}

export function loadTheme() {
  return SecureStore.getItemAsync(themeKey);
}

export function saveTheme(dark: boolean) {
  return SecureStore.setItemAsync(themeKey, dark ? 'dark' : 'light');
}

export async function loadPending(address: string): Promise<string[]> {
  const stored = await SecureStore.getItemAsync(pendingKey(address), secureOptions);
  const items = stored ? JSON.parse(stored) : [];
  return Array.isArray(items) ? items.filter(item => typeof item === 'string' && /^0x[0-9a-f]{64}$/.test(item)).slice(0, 20) : [];
}

export async function rememberPending(address: string, txid: string) {
  const hashes = [txid, ...(await loadPending(address)).filter(hash => hash !== txid)].slice(0, 20);
  await SecureStore.setItemAsync(pendingKey(address), JSON.stringify(hashes), secureOptions);
  return hashes;
}
