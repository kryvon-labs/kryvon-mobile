import { addressHash, hex, unhex, PUBLIC_KEY_BYTES, SIGNATURE_BYTES } from './encoding.mjs';
export const UNIT = 1000000000n;
export const MIN_CELL = 730000000n;
export const MAX_U64 = (1n << 64n) - 1n;
export const LOCK_CODE_HASH = '0x0ab222ccd15b0160e2113b036ffe7a0d4cbcb40ac2fe7454194f381a33bd0d65';
const MAX_U32 = 0xffffffffn;
const PROOF_BYTES = PUBLIC_KEY_BYTES + SIGNATURE_BYTES;
const groupWhole = value => value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
export function checked(value) {
  if (typeof value !== 'bigint' || value < 0n || value > MAX_U64) throw new Error('Amount exceeds the supported range.');
  return value;
}
export function quantity(value) {
  if (typeof value !== 'string' || !/^0x[0-9a-f]{1,16}$/.test(value)) throw new Error('Invalid node quantity.');
  return checked(BigInt(value));
}
export function parseAmount(value) {
  if (typeof value !== 'string' || value.length > 30 || !/^(0|[1-9]\d*)(\.\d{1,9})?$/.test(value)) throw new Error('Enter an amount with up to 9 decimals.');
  const [whole, fraction = ''] = value.split('.');
  return checked(BigInt(whole) * UNIT + BigInt(fraction.padEnd(9, '0')));
}
export function formatAmount(value, minimumDecimals = 0) {
  checked(value);
  if (!Number.isInteger(minimumDecimals) || minimumDecimals < 0 || minimumDecimals > 9) throw new Error('Invalid decimal precision.');
  const fraction = (value % UNIT).toString().padStart(9, '0').replace(/0+$/, '').padEnd(minimumDecimals, '0');
  return (value / UNIT).toString() + (fraction ? '.' + fraction : '');
}
export function formatBalance(value) {
  const quarksPerCent = UNIT / 100n;
  const cents = (checked(value) + quarksPerCent / 2n) / quarksPerCent;
  return groupWhole(cents / 100n) + '.' + (cents % 100n).toString().padStart(2, '0');
}
export function formatGroupedAmount(value, minimumDecimals = 0) {
  return formatAmount(value, minimumDecimals).replace(/^\d+/, groupWhole);
}
export function lockFor(address) { return { code_hash: LOCK_CODE_HASH, hash_type: 'data', args: hex(addressHash(address)) }; }
export function validateCell(cell, lock) {
  const output = cell?.output, actual = output?.lock;
  if (!actual || actual.code_hash !== lock.code_hash || actual.hash_type !== lock.hash_type || actual.args !== lock.args || output.type != null || cell.output_data !== '0x') throw new Error('Node returned an unsupported payment cell.');
  const capacity = quantity(output.capacity);
  if (capacity === 0n) throw new Error('Node returned a zero-value cell.');
  unhex(cell.out_point?.tx_hash, 32);
  if (quantity(cell.out_point?.index) >= MAX_U32) throw new Error('Output index cannot be encoded by the payment format.');
  return capacity;
}
function uint(value, size) {
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  if (size === 8) {
    const amount = checked(value);
    view.setUint32(0, Number(amount & MAX_U32), true);
    view.setUint32(4, Number(amount >> 32n), true);
  }
  else {
    if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) throw new Error('Serialization overflow.');
    view.setUint32(0, value, true);
  }
  return bytes;
}
export function concat(parts) {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  if (size > 1048576) throw new Error('Payment data is too large.');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return bytes;
}
export function table(fields) {
  let offset = 4 * (fields.length + 1);
  const offsets = fields.map(field => { const current = uint(offset, 4); offset += field.length; return current; });
  return concat([uint(offset, 4), ...offsets, ...fields]);
}
const bytes = value => concat([uint(value.length, 4), value]);
const dynvec = values => values.length ? table(values) : uint(4, 4);
const fixed = values => concat([uint(values.length, 4), ...values]);
function outputBytes(output) {
  const lock = output.lock;
  return table([uint(quantity(output.capacity), 8), table([unhex(lock.code_hash, 32), Uint8Array.of(0), bytes(unhex(lock.args, 32))]), new Uint8Array()]);
}
export function witness(publicKey, signature = new Uint8Array(SIGNATURE_BYTES)) {
  if (publicKey.length !== PUBLIC_KEY_BYTES || signature.length !== SIGNATURE_BYTES) throw new Error('Invalid authorization length.');
  return table([bytes(concat([publicKey, signature])), new Uint8Array(), new Uint8Array()]);
}
function paymentWidth(inputCount, outputCount, wideIndex) {
  return wideIndex || inputCount > 255 || outputCount > 255 ? 4 : 1;
}
export function accountedPaymentSize(inputs, outputs, proofs, wideIndex = false) {
  const width = paymentWidth(inputs, outputs, wideIndex);
  return 1 + 2 * width + (32 + width) * inputs + 40 * outputs + PROOF_BYTES * proofs + 4;
}
export function compactBody(cells, outputs) {
  if (!cells.length || !outputs.length) throw new Error('Unsupported payment size.');
  const indices = cells.map(cell => quantity(cell.out_point.index));
  const width = paymentWidth(cells.length, outputs.length, indices.some(index => index >= 255n));
  const count = value => width === 4 ? uint(value, width) : Uint8Array.of(value);
  const tag = Uint8Array.of(width === 4 ? 2 : 1);
  const seen = new Set();
  return concat([tag, count(cells.length), count(outputs.length), ...cells.map((cell, position) => {
    const index = indices[position], id = cell.out_point.tx_hash + ':' + index;
    if (index >= MAX_U32 || seen.has(id)) throw new Error('Invalid or duplicate payment input.');
    seen.add(id);
    return concat([unhex(cell.out_point.tx_hash, 32), count(Number(index))]);
  }), ...outputs.map(output => {
    if (output.lock.code_hash !== LOCK_CODE_HASH || output.lock.hash_type !== 'data' || output.type != null) throw new Error('Unsupported payment output.');
    return concat([uint(quantity(output.capacity), 8), unhex(output.lock.args, 32)]);
  })]);
}
// Port of the pinned Molecule SigningContext schema and KRYVON-TX-SQISIGN-V2 normalization.
export function signingContext(cells, outputs, publicKeys, groups, genesisHash) {
  const normalized = dynvec(publicKeys.map(pk => bytes(witness(pk))));
  const resolved = dynvec(cells.map(cell => table([outputBytes(cell.output), bytes(new Uint8Array())])));
  return table([bytes(new TextEncoder().encode('KRYVON-TX-SQISIGN-V2')), unhex(genesisHash, 32), bytes(compactBody(cells, outputs)), resolved, normalized, fixed(groups.map(index => uint(index, 4)))]);
}
export function selectPayment(sender, recipient, amount, feeRate, requestedFee = null, changeAddress = sender) {
  checked(amount); checked(feeRate);
  if (requestedFee !== null) checked(requestedFee);
  if (amount < MIN_CELL) throw new Error('Minimum recipient amount is 0.73 KRVN.');
  if (feeRate > 1000000000n) throw new Error('Node fee rate is outside the supported range.');
  const lock = lockFor(sender), recipientLock = lockFor(recipient), changeLock = lockFor(changeAddress);
  const chosen = [], seen = new Set();
  let total = 0n, wideIndex = false;
  return cell => {
    const capacity = validateCell(cell, lock), index = quantity(cell.out_point.index);
    const id = cell.out_point.tx_hash + ':' + index;
    if (seen.has(id)) throw new Error('Node returned duplicate cells.');
    seen.add(id); chosen.push(cell); total = checked(total + capacity);
    wideIndex ||= index >= 255n;
    if (total < amount) return null;
    const available = total - amount;
    const oneOutputSize = accountedPaymentSize(chosen.length, 1, 1, wideIndex);
    const oneOutputFee = feeRate * BigInt(oneOutputSize) / 1000n;
    const exact = available === (requestedFee ?? oneOutputFee);
    const accountedSize = exact ? oneOutputSize : accountedPaymentSize(chosen.length, 2, 1, wideIndex);
    const minimumFee = checked(feeRate * BigInt(accountedSize) / 1000n);
    const fee = requestedFee ?? minimumFee;
    const change = available - fee;
    if (!exact && change < MIN_CELL) return null;
    if (fee < minimumFee) throw new Error(`Minimum acceptable fee is ${formatAmount(minimumFee)} KRVN for this transaction.`);
    const outputs = [{ capacity: '0x' + amount.toString(16), lock: recipientLock, type: null }];
    if (change) outputs.push({ capacity: '0x' + change.toString(16), lock: changeLock, type: null });
    return { cells: chosen.slice(), outputs, fee, minimumFee, accountedSize, change, changeAddress: change ? changeAddress.toLowerCase() : null, amount, recipient, feeRate };
  };
}
/** @param {bigint | null} [requestedFee] */
export function preparePayment(cells, sender, recipient, amount, feeRate, requestedFee = null, changeAddress = sender) {
  const add = selectPayment(sender, recipient, amount, feeRate, requestedFee, changeAddress);
  for (const cell of cells) {
    const payment = add(cell);
    if (payment) return payment;
  }
  throw new Error('Insufficient spendable funds. Change must be zero or at least 0.73 KRVN.');
}
export function paymentTransaction(payment, publicKey, signature) {
  return { version: '0x0', cell_deps: [], header_deps: [],
    inputs: payment.cells.map(cell => ({ since: '0x0', previous_output: cell.out_point })),
    outputs: payment.outputs, outputs_data: payment.outputs.map(() => '0x'), witnesses: [hex(witness(publicKey, signature))] };
}
