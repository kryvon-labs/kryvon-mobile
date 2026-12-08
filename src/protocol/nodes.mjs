import { createRpc, RpcError } from './rpc.mjs';
import { quantity } from './transaction.mjs';
import { unhex } from './encoding.mjs';

export const MAINNET_GENESIS = '0xfc53392312b0f85d23f8bfd7bb33e9a105095acc89f6f579687bb124c2827334';

export function normalizeEndpoint(value, websocket = false) {
  const input = value.trim();
  const example = websocket ? '192.168.1.10:28114 or wss://node.example/ws' : '192.168.1.10:8114 or https://node.example/rpc';
  const error = 'Enter an address such as ' + example + '.';
  if (!input || input.length > 512 || /[\s\\?#]/.test(input)) throw new Error(error);
  const absolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(input);
  const protocol = websocket ? 'ws' : 'http';
  let url;
  try {
    url = new URL(absolute ? input : protocol + '://' + input);
  } catch {
    throw new Error(error);
  }
  if (!url.hostname || url.username || url.password || url.port === '0'
    || ![protocol + ':', protocol + 's:'].includes(url.protocol)) {
    throw new Error(error);
  }
  if (!absolute && !/:\d+$/.test(input.split('/')[0])) url.port = websocket ? '28114' : '8114';
  return url.href;
}

export function createNodePool(nodes, transport = {}) {
  const entries = nodes.map(node => ({
    node,
    rpc: createRpc(node.url, MAINNET_GENESIS, undefined, { ...transport, allowRemotePlaintext: true }),
    status: { ...node, state: 'checking', height: null, indexed: null, chain: null },
  }));
  let active = null;
  let generation = 0;
  const snapshot = () => ({
    active,
    nodes: entries.map(entry => entry.status),
    online: entries.filter(entry => entry.status.state === 'ready').length,
  });
  const ready = () => entries.filter(entry => entry.status.state === 'ready').sort((a, b) => (
    a.status.indexed === b.status.indexed ? 0 : a.status.indexed > b.status.indexed ? -1 : 1
  ));

  async function probe(signal) {
    const version = ++generation;
    const statuses = await Promise.all(entries.map(async ({ node, rpc }) => {
      const status = { ...node, state: 'offline', height: null, indexed: null, chain: null };
      try {
        const [genesis, chain, tip] = await rpc.call([
          { method: 'get_block_hash', params: ['0x0'] },
          { method: 'get_blockchain_info', params: [] },
          { method: 'get_tip_header', params: [] },
        ], [], signal);
        if (genesis !== MAINNET_GENESIS) return { ...status, state: 'wrong-network' };
        if (typeof chain?.chain !== 'string' || !chain.chain.trim() || chain.chain.length > 120) return status;
        status.chain = chain.chain;
        status.height = quantity(tip?.number);
        status.state = 'indexing';
        const index = await rpc.call('get_indexer_tip', [], signal);
        status.indexed = quantity(index?.block_number);
        unhex(index.block_hash, 32);
        if (status.indexed <= status.height) status.state = 'ready';
      } catch {
        // The prior state distinguishes an unreachable node from a node without its wallet index.
      }
      return status;
    }));
    if (!signal?.aborted && version === generation) {
      entries.forEach((entry, index) => { entry.status = statuses[index]; });
      active = ready()[0]?.node.id ?? null;
    }
    return snapshot();
  }

  async function available(signal) {
    let candidates = ready();
    if (!candidates.length && !signal?.aborted) {
      await probe(signal);
      candidates = ready();
    }
    if (signal?.aborted) throw new Error('Request cancelled.');
    if (!candidates.length) throw new Error('No verified mainnet wallet RPC is available.');
    return candidates;
  }

  async function read(method, args, signal) {
    let firstError;
    for (const entry of await available(signal)) {
      if (signal?.aborted) throw new Error('Request cancelled.');
      try {
        const value = await entry.rpc[method](...args, signal);
        return { value, node: entry.node.id };
      } catch (error) {
        firstError ??= error;
      }
    }
    throw firstError;
  }

  return {
    snapshot, probe, read,
    async prepare(sender, recipient, amount, signal) {
      let firstError;
      for (const entry of await available(signal)) {
        if (signal?.aborted) throw new Error('Request cancelled.');
        try {
          return {
            payment: await entry.rpc.prepare(sender, recipient, amount, signal),
            node: entry.node.id,
          };
        } catch (error) {
          firstError ??= error;
        }
      }
      throw firstError;
    },
    async send(transaction, expectedHash, preferred, remember, signal) {
      unhex(expectedHash, 32);
      const candidates = await available(signal);
      const original = candidates.findIndex(entry => entry.node.id === preferred);
      if (original > 0) candidates.unshift(candidates.splice(original, 1)[0]);
      let firstError;
      for (const entry of candidates) {
        if (signal?.aborted) throw new Error('Request cancelled.');
        let started = false;
        let saved = false;
        try {
          const hash = await entry.rpc.send(transaction, signal, async () => {
            started = true;
            await remember(expectedHash);
            saved = true;
          });
          if (hash !== expectedHash) throw new Error('Unexpected transaction ID.');
          return hash;
        } catch (error) {
          if (started) {
            if (!saved || (error instanceof RpcError && error.method === 'send_transaction')) throw error;
            throw new Error('Submission is unconfirmed. Check Activity for the transaction ID.');
          }
          firstError ??= error;
        }
      }
      throw firstError;
    },
  };
}
