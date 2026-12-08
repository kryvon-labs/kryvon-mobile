import assert from 'node:assert/strict';
import test from 'node:test';
import { addressFromHash, parseRecipientAddress } from '../src/protocol/encoding.mjs';
import { formatBalance, formatGroupedAmount, MAX_U64, parseAmount } from '../src/protocol/transaction.mjs';

test('balance groups whole digits and rounds exactly to two decimals', () => {
  assert.equal(formatBalance(parseAmount('1234567.123456789')), '1,234,567.12');
  assert.equal(formatBalance(parseAmount('999.995')), '1,000.00');
  assert.equal(formatBalance(MAX_U64), '18,446,744,073.71');
});

test('payment review groups amounts and retains their full precision', () => {
  assert.equal(formatGroupedAmount(parseAmount('1234.123456789'), 2), '1,234.123456789');
  assert.equal(formatGroupedAmount(parseAmount('0.000000001')), '0.000000001');
});

test('scanned recipients must be valid Kryvon addresses', () => {
  const address = addressFromHash(new Uint8Array(32));
  assert.equal(parseRecipientAddress(' ' + address.toUpperCase() + '\n'), address);
  assert.throws(() => parseRecipientAddress(address.slice(0, -1) + 'x'));
  assert.throws(() => parseRecipientAddress('https://example.com/' + address));
});
