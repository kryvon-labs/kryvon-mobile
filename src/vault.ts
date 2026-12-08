import { requireOptionalNativeModule } from 'expo';
import { getDocumentAsync } from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import * as Sharing from 'expo-sharing';
import { addressHash } from './protocol/encoding.mjs';

export type Wallet = { address: string; publicKey: string; createdAt: string };
export type OpenWallet = { wallet: Wallet; backup: string };
export type WalletProfile = { address: string; name: string; legacy?: true };
export type Wallets = { profiles: WalletProfile[]; active: string | null };
export type SignedMessage = { signature: string; publicKey: string };
type SignedPayment = SignedMessage & { txid: string };
type NativeRequest =
  | { method: 'create'; password: string; createdAt: string }
  | { method: 'unlock'; password: string; text: string }
  | { method: 'changePassword'; password: string; newPassword: string; text: string }
  | { method: 'signMessage'; password: string; text: string; message: string }
  | { method: 'verifyMessage'; message: string; signature: string; publicKey: string }
  | { method: 'sign'; password: string; text: string; context: string; body: string };

const native = requireOptionalNativeModule<{ request(json: string): Promise<string> }>('KryvonWallet');
const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const walletKey = 'kryvon.backup';
const catalogKey = 'kryvon.wallets.v1';
const themeKey = 'kryvon.theme';
const backupLimit = 8192;
export const WALLET_NAME_LIMIT = 40;
const pendingKey = (address: string) => 'kryvon.pending.' + address;
const backupKey = (profile: WalletProfile) => profile.legacy ? walletKey : walletKey + '.' + profile.address;

async function request<T>(operation: NativeRequest): Promise<T> {
  if (!native) throw new Error('Open a native Kryvon build to use the wallet signer.');
  const reply = JSON.parse(await native.request(JSON.stringify(operation))) as { result: T; error?: string };
  if (reply.error) throw new Error(reply.error);
  return reply.result;
}

function validateAddress(address: unknown): asserts address is string {
  if (typeof address !== 'string' || address !== address.toLowerCase()) throw new Error('Invalid saved wallet address.');
  addressHash(address);
}

function walletName(name: string) {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > WALLET_NAME_LIMIT) {
    throw new Error('Enter a wallet name with 1 to ' + WALLET_NAME_LIMIT + ' characters.');
  }
  return trimmed;
}

export async function loadWallets(): Promise<Wallets> {
  const text = await SecureStore.getItemAsync(catalogKey, secureOptions);
  if (text !== null) {
    const saved: Wallets = JSON.parse(text);
    if (!Array.isArray(saved?.profiles) || !saved.profiles.length || typeof saved.active !== 'string'
      || !saved.profiles.some(profile => profile?.address === saved.active)) {
      throw new Error('The saved wallet list is invalid.');
    }
    const seen = new Set<string>();
    for (const profile of saved.profiles) {
      validateAddress(profile?.address);
      if (seen.has(profile.address) || typeof profile.name !== 'string' || walletName(profile.name) !== profile.name
        || (profile.legacy !== undefined && profile.legacy !== true)) {
        throw new Error('The saved wallet list is invalid.');
      }
      seen.add(profile.address);
    }
    if (saved.profiles.filter(profile => profile.legacy).length > 1) throw new Error('The saved wallet list is invalid.');
    return saved;
  }
  const legacy = await SecureStore.getItemAsync(walletKey, secureOptions);
  if (legacy === null) return { profiles: [], active: null };
  const wallet = JSON.parse(legacy);
  validateAddress(wallet?.address);
  // Keep the existing backup in its secure slot, including after a password change.
  const migrated: Wallets = { profiles: [{ address: wallet.address, name: 'Wallet', legacy: true }], active: wallet.address };
  await saveWallets(migrated);
  return migrated;
}

function saveWallets(wallets: Wallets) {
  return SecureStore.setItemAsync(catalogKey, JSON.stringify(wallets), secureOptions);
}

async function loadBackup(profile: WalletProfile) {
  const text = await SecureStore.getItemAsync(backupKey(profile), secureOptions);
  if (text === null) throw new Error('The saved backup for this wallet could not be found.');
  return text;
}

async function openWallet(password: string, text: string | null): Promise<OpenWallet> {
  const wallet = await request<Wallet>(text === null
    ? { method: 'create', password, createdAt: new Date().toISOString() }
    : { method: 'unlock', password, text });
  return { wallet, backup: JSON.stringify(wallet) };
}

export async function addWallet(wallets: Wallets, name: string, password: string, text: string | null) {
  name = walletName(name);
  const opened = await openWallet(password, text);
  const address = opened.wallet.address;
  validateAddress(address);
  const exists = wallets.profiles.find(profile => profile.address === address);
  if (exists) throw new Error('This wallet is already loaded as ' + exists.name + '.');

  const profile = { address, name };
  const next = { profiles: [...wallets.profiles, profile], active: address };
  await SecureStore.setItemAsync(backupKey(profile), opened.backup, secureOptions);
  await saveWallets(next);
  return { wallets: next, opened };
}

export async function selectWallet(wallets: Wallets, address: string) {
  if (!wallets.profiles.some(profile => profile.address === address)) throw new Error('Wallet could not be found.');
  if (wallets.active === address) return wallets;
  const next = { ...wallets, active: address };
  await saveWallets(next);
  return next;
}

export async function unlockWallet(profile: WalletProfile, password: string) {
  const opened = await openWallet(password, await loadBackup(profile));
  if (opened.wallet.address !== profile.address) throw new Error('The backup does not belong to this wallet.');
  return opened;
}

export async function renameWallet(wallets: Wallets, name: string) {
  name = walletName(name);
  const next = { ...wallets, profiles: wallets.profiles.map(profile =>
    profile.address === wallets.active ? { ...profile, name } : profile) };
  await saveWallets(next);
  return next;
}

export async function changePassword(profile: WalletProfile, password: string, newPassword: string) {
  const text = await loadBackup(profile);
  const wallet = await request<Wallet>({ method: 'changePassword', password, newPassword, text });
  if (wallet.address !== profile.address) throw new Error('The backup does not belong to this wallet.');
  await SecureStore.setItemAsync(backupKey(profile), JSON.stringify(wallet), secureOptions);
}

export function signPayment(text: string, password: string, context: string, body: string) {
  return request<SignedPayment>({ method: 'sign', password, text, context, body });
}

export function signMessage(text: string, password: string, message: string) {
  return request<SignedMessage>({ method: 'signMessage', password, text, message });
}

export function verifyMessage(message: string, signature: string, publicKey: string) {
  return request<boolean>({ method: 'verifyMessage', message, signature, publicKey });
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
