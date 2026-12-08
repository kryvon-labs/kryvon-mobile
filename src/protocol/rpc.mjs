import { checked, lockFor, paymentTransaction, quantity, selectPayment } from './transaction.mjs';
import { PUBLIC_KEY_BYTES, unhex } from './encoding.mjs';
import { cellbase, transactionRecord, owned, netAmount, transactionFee } from './activity.mjs';
import { epoch } from './epoch.mjs';

const hexQuantity = value => '0x' + value.toString(16);
export const HISTORY_PAGE_SIZE = 20;
const HOSTED_RPC_BODY_LIMIT = 262144;
const broadcastParams = transaction => [transaction, 'well_known_scripts_only'];
export class RpcError extends Error {
  constructor(method, code) {
    super(`Node rejected ${method} (${Number.isInteger(code) ? code : 'error'}).`);
    this.method = method;
    this.code = code;
  }
}
export async function readJson(response, limit = 1048576) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 8388608) throw new Error('Invalid response limit.');
  if (Number(response.headers.get('content-length') || 0) > limit) { await response.body?.cancel(); throw new Error('Node response is too large.'); }
  if (!response.body) throw new Error('Node returned an empty response.');
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw new Error('Node response is too large.');
      chunks.push(value);
    }
  } finally { await reader.cancel(); reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw new Error('Node returned invalid JSON.'); }
}
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);
export function rpcEndpoint(url, websocket = false, { allowRemotePlaintext = false } = {}) {
  const page = globalThis.location;
  const endpoint = new URL(url, page?.origin || 'http://localhost');
  const devTransport = allowRemotePlaintext && (!page || (page.protocol === 'http:' && loopback.has(page.hostname)));
  const secure = endpoint.protocol === (websocket ? 'wss:' : 'https:');
  const plaintext = endpoint.protocol === (websocket ? 'ws:' : 'http:') && (loopback.has(endpoint.hostname) || devTransport);
  if (endpoint.username || endpoint.password || endpoint.hash || endpoint.search || (!secure && !plaintext)) {
    throw new Error(`Use ${websocket ? 'WSS' : 'HTTPS'} or a loopback ${websocket ? 'WS' : 'HTTP'} endpoint without credentials or query parameters. Run npm run dev to use a remote plaintext node locally.`);
  }
  return endpoint;
}
export function createRpc(url, genesisHash = '', responseLimit = 1048576, transport = {}) {
  const endpoint = rpcEndpoint(url, false, transport);
  const fetchRpc = transport.fetch ?? globalThis.fetch;
  const hosted = endpoint.hostname === 'wallet.kryvon.org' && endpoint.pathname === '/rpc';
  if (genesisHash) unhex(genesisHash, 32);
  let id = 0;
  const blockTimes = new Map();
  function checkHostedPaymentSize(transaction) {
    const body = JSON.stringify({ jsonrpc: '2.0', id: Number.MAX_SAFE_INTEGER, method: 'send_transaction', params: broadcastParams(transaction) });
    if (body.length > HOSTED_RPC_BODY_LIMIT) throw new Error('This payment exceeds the hosted wallet request size. Send a smaller amount or consolidate mature cells.');
  }
  async function call(method, params = [], signal) {
    const requests = (Array.isArray(method) ? method : [{ method, params }]).map(request => ({ jsonrpc: '2.0', id: ++id, ...request }));
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) throw new Error('Request cancelled.');
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, transport.timeoutMs ?? 8000);
    let message;
    try {
      const response = await fetchRpc(endpoint.href, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit', redirect: 'error',
        body: JSON.stringify(Array.isArray(method) ? requests : requests[0]), signal: controller.signal,
      });
      if (!response.ok) { await response.body?.cancel(); throw new Error(`Network request failed (${response.status}).`); }
      message = await readJson(response, responseLimit);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
    const replies = Array.isArray(method) ? message : [message];
    if (!Array.isArray(replies) || replies.length !== requests.length || new Set(replies.map(reply => reply?.id)).size !== requests.length) throw new Error('Node returned an invalid RPC response.');
    const results = requests.map(request => {
      const reply = replies.find(reply => reply?.id === request.id);
      if (reply?.jsonrpc !== '2.0') throw new Error('Node returned an invalid RPC response.');
      if (reply.error) {
        if (reply.error.code === -32601 && ['get_cells_capacity', 'get_transactions', 'get_cells', 'get_indexer_tip'].includes(request.method)) throw new Error('Wallet indexing RPC is unavailable. Restart your node with run --indexer to load balance and transactions.');
        throw new RpcError(request.method, reply.error.code);
      }
      if (!Object.hasOwn(reply, 'result')) throw new Error('Node response has no result.');
      return reply.result;
    });
    return Array.isArray(method) ? results : results[0];
  }
  function search(address) { return { script: lockFor(address), script_type: 'lock', script_search_mode: 'exact' }; }
  function page(result) {
    if (!Array.isArray(result?.objects) || result.objects.length > 100 || typeof result.last_cursor !== 'string' || !/^0x[0-9a-f]*$/.test(result.last_cursor) || result.last_cursor.length > 1026) throw new Error('Node returned invalid pagination.');
    return result;
  }
  async function* liveCellPages(key, signal) {
    let cursor;
    const seen = new Set();
    while (true) {
      const result = page(await call('get_cells', [key, 'asc', '0x64', ...(cursor ? [cursor] : [])], signal));
      yield result.objects;
      if (result.objects.length < 100) return;
      cursor = result.last_cursor;
      if (cursor === '0x' || seen.has(cursor)) throw new Error('Node repeated its pagination cursor.');
      seen.add(cursor);
    }
  }
  async function matureThrough(header, signal) {
    const height = quantity(header?.number);
    if (height === 0n) return 0n;

    const tip = epoch(header.epoch);
    const delay = epoch((await call('get_consensus', [], signal))?.cellbase_maturity);
    const denominator = tip.length * delay.length;
    // Subtract the maturity interval in exact epoch fractions before converting to a height.
    const cutoff = (tip.number - delay.number) * denominator + tip.index * delay.length - delay.index * tip.length;
    if (cutoff < 0n) return 0n;
    const number = cutoff / denominator;
    let start = checked(height - tip.index), length = tip.length;
    if (number !== tip.number) {
      const view = await call('get_epoch_by_number', [hexQuantity(number)], signal);
      if (quantity(view?.number) !== number) throw new Error('Node returned an unexpected epoch.');
      start = quantity(view.start_number);
      length = quantity(view.length);
      if (length === 0n || start + length > height) throw new Error('Node returned an invalid epoch range.');
    }
    return start + (cutoff % denominator) * length / denominator;
  }
  async function balanceAt(address, signal) {
    const key = search(address);
    const snapshot = await call('get_cells_capacity', [key], signal);
    const total = snapshot === null ? 0n : quantity(snapshot?.capacity);
    if (!total) return { total, mature: total, immature: 0n };

    const height = quantity(snapshot.block_number);
    unhex(snapshot.block_hash, 32);
    if (height === 0n) return { total, mature: total, immature: 0n };
    const header = await call('get_header_by_number', [snapshot.block_number], signal);
    if (header?.hash !== snapshot.block_hash || quantity(header.number) !== height) return null;
    const cutoff = await matureThrough(header, signal);
    if (cutoff === height) return { total, mature: total, immature: 0n };

    let immature = 0n;
    const seen = new Set();
    const filter = { block_range: [hexQuantity(cutoff + 1n), hexQuantity(checked(height + 1n))] };
    for await (const cells of liveCellPages({ ...key, filter, with_data: false }, signal)) {
      for (const cell of cells) {
        const created = quantity(cell?.block_number);
        if (created <= cutoff || created > height || !owned(cell.output, key.script)) throw new Error('Node returned a cell outside the balance query.');
        // The consensus places the sole cellbase transaction at index zero. The range excludes genesis.
        if (quantity(cell.tx_index) !== 0n) continue;
        unhex(cell.out_point?.tx_hash, 32);
        const id = cell.out_point.tx_hash + ':' + quantity(cell.out_point.index);
        if (seen.has(id)) throw new Error('Node returned duplicate cells.');
        seen.add(id);
        immature = checked(immature + quantity(cell.output.capacity));
      }
    }
    const [indexed, canonical] = await call([
      { method: 'get_indexer_tip', params: [] },
      { method: 'get_block_hash', params: [snapshot.block_number] },
    ], [], signal);
    if (canonical !== snapshot.block_hash || indexed?.block_hash !== snapshot.block_hash || quantity(indexed.block_number) !== height) return null;
    return { total, mature: checked(total - immature), immature };
  }
  async function outputsFor(outpoints, signal, committed = true) {
    const wanted = new Map(), outputs = new Map();
    for (const outpoint of outpoints) {
      if (!wanted.has(outpoint.tx_hash)) wanted.set(outpoint.tx_hash, new Set());
      wanted.get(outpoint.tx_hash).add(outpoint.index);
    }
    const hashes = [...wanted.keys()];
    for (let offset = 0; offset < hashes.length; offset += 20) {
      const batch = hashes.slice(offset, offset + 20);
      const responses = await transactionBatch(batch, committed, signal);
      responses.forEach((response, i) => {
        const tx = transactionRecord(response, batch[i]).transaction;
        for (const index of wanted.get(batch[i])) {
          const output = tx.outputs[Number(quantity(index))];
          if (!output) throw new Error('Transaction input points to a missing output.');
          outputs.set(batch[i] + ':' + quantity(index), output);
        }
      });
    }
    return outputs;
  }
  async function transactionBatch(hashes, committed, signal) {
    try {
      return await call(hashes.map(hash => ({ method: 'get_transaction', params: [hash, '0x2', committed] })), [], signal);
    } catch (error) {
      if (hashes.length < 2 || error.message !== 'Node response is too large.') throw error;
      const middle = Math.ceil(hashes.length / 2);
      const first = await transactionBatch(hashes.slice(0, middle), committed, signal);
      return first.concat(await transactionBatch(hashes.slice(middle), committed, signal));
    }
  }
  async function verifyNetwork(signal) {
    if (!genesisHash || await call('get_block_hash', ['0x0'], signal) !== genesisHash) throw new Error('The node is on a different network.');
  }
  return {
    call,
    verifyNetwork,
    async networkInfo(signal) {
      const [info, tip] = await call([
        { method: 'get_blockchain_info', params: [] },
        { method: 'get_tip_header', params: [] },
      ], [], signal);
      if (typeof info?.chain !== 'string' || !info.chain.trim() || info.chain.length > 120) {
        throw new Error('Node returned an invalid network name.');
      }
      return { chain: info.chain, height: quantity(tip?.number).toString() };
    },
    async summary(address, signal) {
      const balances = await balanceAt(address, signal) ?? await balanceAt(address, signal);
      if (!balances) throw new Error('Wallet index is updating. Refresh your balance shortly.');
      return balances;
    },
    async transactionTimes(entries, signal) {
      const times = new Map(), missing = new Map();
      for (const { record } of entries) {
        const status = record?.tx_status;
        if (status?.status !== 'committed') continue;
        const { block_hash: hash, block_number: height } = status;
        if (blockTimes.has(hash)) times.set(hash, blockTimes.get(hash));
        else missing.set(hash, height);
      }
      const blocks = [...missing];
      for (let offset = 0; offset < blocks.length; offset += 20) {
        const batch = blocks.slice(offset, offset + 20);
        const headers = await call(batch.map(([, height]) => ({ method: 'get_header_by_number', params: [height] })), [], signal);
        for (const [index, [hash]] of batch.entries()) {
          const header = headers[index];
          if (header?.hash !== hash) continue;
          const timestamp = Number(quantity(header.timestamp));
          if (timestamp > 8640000000000000) continue;
          blockTimes.set(hash, timestamp);
          times.set(hash, timestamp);
          if (blockTimes.size > 512) blockTimes.delete(blockTimes.keys().next().value);
        }
      }
      return times;
    },
    async history(address, cursor, signal) {
      const result = page(await call('get_transactions', [{ ...search(address), group_by_transaction: true }, 'desc', hexQuantity(HISTORY_PAGE_SIZE), ...(cursor ? [cursor] : [])], signal));
      if (result.objects.length > HISTORY_PAGE_SIZE) throw new Error('Node returned too many history entries.');
      for (const tx of result.objects) {
        unhex(tx.tx_hash, 32); quantity(tx.block_number);
        if (!Array.isArray(tx.cells) || !tx.cells.length || tx.cells.some(cell => !Array.isArray(cell) || cell.length !== 2 || !['input', 'output'].includes(cell[0]) || quantity(cell[1]) > 0xffffffffn)) throw new Error('Invalid transaction history.');
      }
      if (!result.objects.length) return result;
      if (new Set(result.objects.map(tx => tx.tx_hash)).size !== result.objects.length) throw new Error('Node returned duplicate history transactions.');
      const responses = await transactionBatch(result.objects.map(tx => tx.tx_hash), true, signal);
      const lock = lockFor(address), outpoints = [];
      result.objects.forEach((tx, i) => {
        tx.record = transactionRecord(responses[i], tx.tx_hash);
        if (tx.record.tx_status.status !== 'committed' || quantity(tx.record.tx_status.block_number) !== quantity(tx.block_number)) throw new Error('Transaction history changed. Refresh transactions.');
        const seen = new Set();
        for (const [kind, index] of tx.cells) {
          const position = Number(quantity(index)), id = kind + ':' + position;
          if (seen.has(id)) throw new Error('Node returned duplicate history cells.');
          seen.add(id);
          if (kind === 'input') {
            const input = tx.record.transaction.inputs[position];
            if (!input || cellbase(tx.record.transaction)) throw new Error('Invalid history input.');
            outpoints.push(input.previous_output);
          } else if (!owned(tx.record.transaction.outputs[position], lock)) throw new Error('History output does not belong to this wallet.');
        }
      });
      const resolved = await outputsFor(outpoints, signal);
      result.objects.forEach(tx => {
        tx.inputs = Array(tx.record.transaction.inputs.length).fill(null);
        for (const [kind, index] of tx.cells) if (kind === 'input') {
          const position = Number(quantity(index)), previous = tx.record.transaction.inputs[position].previous_output;
          const output = resolved.get(previous.tx_hash + ':' + quantity(previous.index));
          if (!owned(output, lock)) throw new Error('History input does not belong to this wallet.');
          tx.inputs[position] = output;
        }
        tx.amount = netAmount(tx.record.transaction, tx.inputs, lock); tx.status = 'committed';
      });
      return result;
    },
    async pending(address, hashes, signal) {
      if (!Array.isArray(hashes) || hashes.length > 100 || new Set(hashes).size !== hashes.length) throw new Error('Invalid pending history.');
      hashes.forEach(hash => unhex(hash, 32));
      const entries = [], outpoints = [], lock = lockFor(address);
      for (let offset = 0; offset < hashes.length; offset += 20) {
        const batch = hashes.slice(offset, offset + 20);
        const responses = await transactionBatch(batch, false, signal);
        responses.forEach((response, index) => {
          const status = response?.tx_status;
          if (!response?.transaction) {
            if (!['unknown', 'rejected'].includes(status?.status) || (status.reason != null && typeof status.reason !== 'string')) throw new Error('Invalid pending transaction status.');
            entries.push({ tx_hash: batch[index], status: status.status, reason: status.reason, amount: null, record: null, inputs: [], block_number: null });
            return;
          }
          const record = transactionRecord(response, batch[index]);
          if (!cellbase(record.transaction)) outpoints.push(...record.transaction.inputs.map(input => input.previous_output));
          entries.push({ tx_hash: batch[index], status: status.status, block_number: status.block_number, record });
        });
      }
      const resolved = await outputsFor(outpoints, signal, false);
      return entries.filter(entry => {
        if (!entry.record) return true;
        const tx = entry.record.transaction;
        entry.inputs = tx.inputs.map(input => resolved.get(input.previous_output.tx_hash + ':' + quantity(input.previous_output.index)) || null);
        if (!tx.outputs.some(output => owned(output, lock)) && !entry.inputs.some(output => owned(output, lock))) return false;
        entry.amount = netAmount(tx, entry.inputs, lock); entry.fee = transactionFee(tx, entry.inputs);
        if (entry.record.fee != null && quantity(entry.record.fee) !== entry.fee) throw new Error('Node returned an inconsistent transaction fee.');
        return true;
      });
    },
    async details(entry, signal) {
      const transaction = entry.record.transaction, inputs = entry.inputs.slice();
      if (!cellbase(transaction)) {
        const missing = transaction.inputs.filter((_, i) => !inputs[i]).map(input => input.previous_output);
        const resolved = await outputsFor(missing, signal, entry.status === 'committed');
        transaction.inputs.forEach((input, i) => { if (!inputs[i]) inputs[i] = resolved.get(input.previous_output.tx_hash + ':' + quantity(input.previous_output.index)); });
      }
      const fee = transactionFee(transaction, inputs);
      if (entry.record.fee != null && quantity(entry.record.fee) !== fee) throw new Error('Node returned an inconsistent transaction fee.');
      return { ...entry, inputs, fee };
    },
    async prepare(sender, recipient, amount, signal, requestedFee = null, changeAddress = sender) {
      if (!genesisHash) throw new Error('Send will be available when the intended network is configured.');
      const [genesis, pool, tip] = await Promise.all([call('get_block_hash', ['0x0'], signal), call('tx_pool_info', [], signal), call('get_tip_header', [], signal)]);
      if (genesis !== genesisHash) throw new Error('The node is on a different network.');
      const cutoff = await matureThrough(tip, signal);
      const add = selectPayment(sender, recipient, amount, quantity(pool?.min_fee_rate), requestedFee, changeAddress);
      for await (const items of liveCellPages(search(sender), signal)) {
        for (const cell of items) {
          if (quantity(cell.block_number) > cutoff && quantity(cell.tx_index) === 0n) continue;
          const payment = add(cell);
          if (payment) {
            if (hosted) checkHostedPaymentSize(paymentTransaction(payment, new Uint8Array(PUBLIC_KEY_BYTES)));
            return payment;
          }
        }
      }
      throw new Error('Insufficient mature balance for the amount and network fee, or change would be below 0.73 KRVN.');
    },
    async send(transaction, signal, beforeBroadcast) {
      if (hosted) checkHostedPaymentSize(transaction);
      await verifyNetwork(signal);
      for (let offset = 0; offset < transaction.inputs.length; offset += 20) {
        const batch = transaction.inputs.slice(offset, offset + 20).map(input => ({ method: 'get_live_cell', params: [input.previous_output, false] }));
        const cells = await call(batch, [], signal);
        if (cells.some(cell => cell?.status !== 'live')) throw new Error('An input has already been spent. Refresh and try again.');
      }
      await beforeBroadcast?.();
      const txid = await call('send_transaction', broadcastParams(transaction), signal);
      unhex(txid, 32);
      return txid;
    }
  };
}
