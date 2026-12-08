import { quantity } from './transaction.mjs';

export function epoch(value) {
  const raw = quantity(value);
  if (raw >> 56n) throw new Error('Invalid epoch.');
  const number = raw & 0xffffffn, index = (raw >> 24n) & 0xffffn, length = (raw >> 40n) & 0xffffn;
  if (!length && raw !== 0n || length && index >= length) throw new Error('Invalid epoch fraction.');
  return { number, index, length: length || 1n };
}
