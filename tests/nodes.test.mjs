import assert from 'node:assert/strict';
import test from 'node:test';
import { addressFromHash } from '../src/protocol/encoding.mjs';
import { createNodePool, MAINNET_GENESIS, normalizeEndpoint } from '../src/protocol/nodes.mjs';

const nodes = [
  { id: 'primary', name: 'Primary', url: 'http://163.192.155.221:8114' },
  { id: 'secondary', name: 'Secondary', url: 'http://193.123.69.197:8114' },
  { id: 'gateway', name: 'Gateway', url: 'https://wallet.kryvon.org/rpc' },
];
const address = addressFromHash(new Uint8Array(32));
const hash = '0x' + 'ab'.repeat(32);

test('accepts IP and port, IPv6, and full RPC or WebSocket URLs', () => {
  assert.equal(normalizeEndpoint('192.168.1.10:8114'), 'http://192.168.1.10:8114/');
  assert.equal(normalizeEndpoint('192.168.1.10:80'), 'http://192.168.1.10/');
  assert.equal(normalizeEndpoint('[fd00::1]'), 'http://[fd00::1]:8114/');
  assert.equal(normalizeEndpoint('https://node.example/rpc'), 'https://node.example/rpc');
  assert.equal(normalizeEndpoint('192.168.1.10', true), 'ws://192.168.1.10:28114/');
  assert.equal(normalizeEndpoint('wss://node.example/ws', true), 'wss://node.example/ws');
  for (const value of ['', 'file:///tmp/node', 'https://user:pass@node.example', 'https://node.example/?query', '192.168.1.10:0']) {
    assert.throws(() => normalizeEndpoint(value), /Enter an address/);
  }
  assert.throws(() => normalizeEndpoint('https://node.example/ws', true), /Enter an address/);
});

function mock(onRequest) {
  return async (url, { body }) => {
    const node = nodes.find(node => new URL(node.url).href === url);
    const request = JSON.parse(body);
    const reply = ({ id, method }) => {
      const overrides = onRequest(node.id, method);
      const defaults = {
        get_block_hash: MAINNET_GENESIS,
        get_blockchain_info: { chain: 'kryvon' },
        get_tip_header: { number: '0x100' },
        get_indexer_tip: { block_number: '0x100', block_hash: hash },
        get_cells_capacity: null,
        get_live_cell: { status: 'live' },
        send_transaction: hash,
      };
      return { jsonrpc: '2.0', id, result: overrides ?? defaults[method] ?? null };
    };
    return Response.json(Array.isArray(request) ? request.map(reply) : reply(request));
  };
}

test('checks each node, excludes a different network, and fails over reads', async () => {
  const visited = [];
  const pool = createNodePool(nodes, { fetch: mock((node, method) => {
    visited.push(node + ':' + method);
    if (node === 'secondary' && method === 'get_block_hash') return hash;
    if (node === 'primary' && method === 'get_cells_capacity') throw new Error('Node disconnected');
  }) });
  const status = await pool.probe();
  assert.equal(status.online, 2);
  assert.equal(status.active, 'primary');
  assert.equal(status.nodes[1].state, 'wrong-network');
  const balance = await pool.read('summary', [address]);
  assert.equal(balance.node, 'gateway');
  assert.equal(balance.value.total, 0n);
  assert(visited.includes('primary:get_cells_capacity'));
  assert(!visited.includes('secondary:get_cells_capacity'));
});

test('puts the newest verified wallet index first', async () => {
  const pool = createNodePool(nodes, { fetch: mock((node, method) => {
    if (method === 'get_indexer_tip' && node === 'primary') return { block_number: '0xff', block_hash: hash };
    if (node === 'secondary') throw new Error('Offline');
  }) });
  assert.equal((await pool.probe()).active, 'gateway');
});

test('broadcasts once and records the transaction ID before a lost response', async () => {
  const events = [];
  const pool = createNodePool(nodes, { fetch: mock((node, method) => {
    if (method === 'send_transaction') {
      events.push(node + ':sent');
      throw new Error('Response lost');
    }
  }) });
  await pool.probe();
  const tx = { inputs: [{ previous_output: { tx_hash: hash, index: '0x0' } }] };
  await assert.rejects(pool.send(tx, hash, 'primary', async txid => {
    assert.equal(txid, hash);
    events.push('saved');
  }), /Submission is unconfirmed/);
  assert.deepEqual(events, ['saved', 'primary:sent']);
});
