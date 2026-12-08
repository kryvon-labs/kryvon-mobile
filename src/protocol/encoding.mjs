import { bech32m } from '@scure/base';
export const PUBLIC_KEY_BYTES = 83;
export const SECRET_KEY_BYTES = 270;
export const SIGNATURE_BYTES = 200;
export const MAX_FILE_BYTES = 8192;
export function hex(bytes) { return '0x' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join(''); }
export function unhex(value, size) {
  if (typeof value !== 'string' || value.length !== 2 + size * 2 || !/^0x[0-9a-f]+$/.test(value)) throw new Error('Invalid hex data.');
  return Uint8Array.from(value.slice(2).match(/../g), byte => parseInt(byte, 16));
}
export function equal(a, b) {
  let difference = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) difference |= (a[i] || 0) ^ (b[i] || 0);
  return difference === 0;
}
export function addressFromHash(hash) {
  if (!(hash instanceof Uint8Array) || hash.length !== 32) throw new Error('Address hash must contain 32 bytes.');
  return bech32m.encode('kry', [0, ...bech32m.toWords(hash)]);
}
export function addressHash(address) {
  if (typeof address !== 'string' || address.length !== 63) throw new Error('Enter a valid Kryvon address.');
  const decoded = bech32m.decode(address);
  if (decoded.prefix !== 'kry' || decoded.words[0] !== 0) throw new Error('Unsupported Kryvon address.');
  const hash = bech32m.fromWords(decoded.words.slice(1));
  if (hash.length !== 32 || addressFromHash(hash) !== address.toLowerCase()) throw new Error('Invalid address encoding.');
  return hash;
}

export function parseRecipientAddress(value) {
  const address = value.trim();
  addressHash(address);
  return address.toLowerCase();
}
