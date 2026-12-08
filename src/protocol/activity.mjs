import { checked, quantity, formatAmount } from './transaction.mjs';
import { unhex } from './encoding.mjs';

function bytes(value) {
  if (typeof value !== 'string' || value.length > 1048576 || !/^0x(?:[0-9a-f]{2})*$/.test(value)) throw new Error('Invalid transaction bytes.');
}
export function script(value) {
  unhex(value?.code_hash, 32);
  if (!['data', 'type', 'data1', 'data2'].includes(value.hash_type)) throw new Error('Invalid script hash type.');
  bytes(value.args);
}
export function cellbase(transaction) {
  const input = transaction.inputs[0];
  return transaction.inputs.length === 1 && input.previous_output.tx_hash === '0x' + '00'.repeat(32) && quantity(input.previous_output.index) === 0xffffffffn;
}
export function transactionRecord(response, hash) {
  unhex(hash, 32);
  const tx = response?.transaction, status = response?.tx_status;
  if (!tx || tx.hash !== hash || !status || !['pending', 'proposed', 'committed'].includes(status.status)) throw new Error('Transaction is no longer available. Refresh transactions.');
  if (quantity(tx.version) > 0xffffffffn) throw new Error('Invalid transaction version.');
  for (const key of ['inputs', 'outputs', 'outputs_data', 'witnesses', 'cell_deps', 'header_deps']) {
    if (!Array.isArray(tx[key])) throw new Error('Invalid transaction fields.');
  }
  if (!tx.inputs.length || tx.outputs.length !== tx.outputs_data.length) throw new Error('Invalid transaction outputs.');
  const seen = new Set();
  for (const input of tx.inputs) {
    unhex(input?.previous_output?.tx_hash, 32); quantity(input.since);
    const index = quantity(input.previous_output.index), id = input.previous_output.tx_hash + ':' + index;
    if (index > 0xffffffffn || seen.has(id)) throw new Error('Invalid or duplicate transaction input.');
    seen.add(id);
  }
  if (!cellbase(tx) && tx.witnesses.length > tx.inputs.length) throw new Error('Invalid transaction witnesses.');
  for (let i = 0; i < tx.outputs.length; i++) {
    const output = tx.outputs[i];
    if (!quantity(output?.capacity)) throw new Error('Invalid zero-value transaction output.');
    script(output.lock); if (output.type != null) script(output.type);
    bytes(tx.outputs_data[i]);
  }
  tx.witnesses.forEach(bytes); tx.header_deps.forEach(value => unhex(value, 32));
  for (const dependency of tx.cell_deps) {
    unhex(dependency?.out_point?.tx_hash, 32);
    if (quantity(dependency.out_point.index) > 0xffffffffn || !['code', 'dep_group'].includes(dependency.dep_type)) throw new Error('Invalid transaction dependency.');
  }
  if (status.block_hash != null) unhex(status.block_hash, 32);
  if (status.block_number != null) quantity(status.block_number);
  if (status.tx_index != null && quantity(status.tx_index) > 0xffffffffn) throw new Error('Invalid transaction index.');
  if (status.status === 'committed' && (status.block_hash == null || status.block_number == null || status.tx_index == null)) throw new Error('Missing transaction block information.');
  if (status.reason != null && typeof status.reason !== 'string') throw new Error('Invalid transaction status.');
  for (const key of ['fee', 'cycles', 'min_replace_fee', 'time_added_to_pool']) if (response[key] != null) quantity(response[key]);
  return response;
}
export function owned(output, lock) {
  return output?.lock.code_hash === lock.code_hash && output.lock.hash_type === lock.hash_type && output.lock.args === lock.args;
}
export function netAmount(transaction, inputs, lock) {
  const sum = outputs => outputs.reduce((total, output) => owned(output, lock) ? checked(total + quantity(output.capacity)) : total, 0n);
  return sum(transaction.outputs) - sum(inputs);
}
export function formatNetAmount(amount) {
  return (amount < 0n ? '−' : amount > 0n ? '+' : '') + formatAmount(amount < 0n ? -amount : amount, 2);
}
export function transactionDirection(amount) {
  if (amount == null) return 'unknown';
  if (amount < 0n) return 'sent';
  return amount > 0n ? 'received' : 'transfer';
}
export function filterTransactions(transactions, filter) {
  return filter === 'all' ? transactions : transactions.filter(tx => transactionDirection(tx.amount) === filter);
}
export function serializeTransactions(transactions, format) {
  const rows = transactions.map(tx => ({
    hash: tx.tx_hash,
    direction: transactionDirection(tx.amount),
    status: tx.status,
    block_height: tx.block_number == null ? null : quantity(tx.block_number).toString(),
    net_amount_krvn: tx.amount == null ? null : (tx.amount < 0n ? '-' + formatAmount(-tx.amount) : formatAmount(tx.amount)),
    fee_krvn: tx.fee == null ? null : formatAmount(tx.fee),
  }));
  if (format === 'json') return JSON.stringify(rows, null, 2) + '\n';
  const columns = ['hash', 'direction', 'status', 'block_height', 'net_amount_krvn', 'fee_krvn'];
  const csvField = value => value == null ? '' : '"' + value.replaceAll('"', '""') + '"';
  return [columns.join(','), ...rows.map(row => columns.map(column => csvField(row[column])).join(','))].join('\r\n') + '\r\n';
}
export function transactionFee(transaction, inputs) {
  if (cellbase(transaction)) return 0n;
  if (inputs.length !== transaction.inputs.length || inputs.some(output => !output)) throw new Error('Transaction inputs are unavailable.');
  const sum = outputs => outputs.reduce((total, output) => checked(total + quantity(output.capacity)), 0n);
  return checked(sum(inputs) - sum(transaction.outputs));
}
