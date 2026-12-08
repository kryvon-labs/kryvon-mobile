import { addressFromHash } from '../../src/protocol/encoding.mjs';
import { lockFor, UNIT } from '../../src/protocol/transaction.mjs';
export const owner = addressFromHash(new Uint8Array(32)), other = addressFromHash(new Uint8Array(32).fill(1));
export const blockHash = '0x' + '22'.repeat(32), txHash = '0x' + '33'.repeat(32), parentHash = '0x' + '44'.repeat(32);
export const output = (amount = UNIT, address = owner) => ({ capacity: '0x' + amount.toString(16), lock: lockFor(address), type: null });
export const input = (hash = parentHash, index = '0x0') => ({ since: '0x0', previous_output: { tx_hash: hash, index } });
export function record(hash = txHash, outputs = [output()], inputs = [input('0x' + '00'.repeat(32), '0xffffffff')]) {
  return { transaction: { hash, version: '0x0', inputs, outputs, outputs_data: outputs.map(() => '0x'), witnesses: ['0x00'], cell_deps: [], header_deps: [] },
    tx_status: { status: 'committed', block_hash: blockHash, block_number: '0x1', tx_index: '0x0', reason: null }, cycles: null, fee: null, min_replace_fee: null, time_added_to_pool: null };
}
