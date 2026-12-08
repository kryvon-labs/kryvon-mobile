import test from 'node:test';
import assert from 'node:assert/strict';
import { watchNodes, watchTransactions } from '../src/protocol/websocket.mjs';
import { record, txHash, blockHash } from './fixtures/activity.mjs';
const genesis = '0x' + '22'.repeat(32);
function setup(t) {
  const original = globalThis.WebSocket, connections = [], changes = [], errors = [];
  globalThis.WebSocket = class {
    constructor(url) { this.url = url; this.sent = []; this.closed = false; connections.push(this); }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() { if (!this.closed) { this.closed = true; this.onclose?.(); } }
    receive(message) { this.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) }); }
  };
  const controller = new AbortController();
  let ready = 0, tips = 0;
  const stop = watchTransactions('ws://127.0.0.1:28114', genesis, { ready: () => ready++, tip: () => tips++, transaction: event => changes.push(event), error: error => errors.push(error) }, controller.signal);
  t.after(() => { stop(); globalThis.WebSocket = original; });
  function subscribe(socket = connections.at(-1)) {
    socket.onopen(); assert.equal(socket.sent[0].method, 'get_block_hash');
    socket.receive({ jsonrpc: '2.0', id: 0, result: genesis });
    for (let id = 1; id <= 4; id++) socket.receive({ jsonrpc: '2.0', id, result: '0x' + (id - 1).toString(16) });
    return socket;
  }
  return { connections, changes, errors, controller, stop, subscribe, ready: () => ready, tips: () => tips };
}
test('WS verifies genesis, subscribes once, decodes node string payloads and maps transaction states', t => {
  const state = setup(t), socket = state.subscribe();
  assert.equal(state.ready(), 1); assert.equal(socket.sent.length, 5);
  const payload = { transaction: record().transaction, fee: '0x0', cycles: '0x0', size: '0x18f', timestamp: '0x1' };
  for (const [subscription, result] of [[1, payload], [2, payload], [3, [payload, { reason: 'rejected' }]]]) {
    socket.receive({ jsonrpc: '2.0', method: 'subscribe', params: { subscription, result: JSON.stringify(result) } });
  }
  assert.deepEqual(state.changes.map(change => change.status), ['pending', 'proposed', 'rejected']);
  assert.equal(state.changes[0].record.transaction.hash, txHash);
  socket.receive({ jsonrpc: '2.0', method: 'subscribe', params: { subscription: 0, result: JSON.stringify({ hash: blockHash, number: '0x1' }) } });
  assert.equal(state.tips(), 1); assert.deepEqual(state.errors, []);
  state.controller.abort(); assert(socket.closed); assert.equal(socket.onmessage, null);
});
test('WS refuses another genesis before subscriptions and stops rather than reconnecting to it', t => {
  const state = setup(t), socket = state.connections[0];
  socket.onopen(); socket.receive({ jsonrpc: '2.0', id: 0, result: '0x' + '99'.repeat(32) });
  assert(socket.closed); assert.equal(socket.sent.length, 1); assert.match(state.errors[0], /different network/);
});
test('native 128-bit subscription ids are accepted as identifiers rather than monetary quantities', t => {
  const state = setup(t), socket = state.connections[0];
  socket.onopen(); socket.receive({ jsonrpc: '2.0', id: 0, result: genesis });
  const ids = Array.from({ length: 4 }, (_, index) => '0x' + (index + 1).toString(16).repeat(32));
  ids.forEach((result, index) => socket.receive({ jsonrpc: '2.0', id: index + 1, result }));
  assert.equal(state.ready(), 1); assert.deepEqual(state.errors, []);
  socket.receive({ jsonrpc: '2.0', method: 'subscribe', params: { subscription: ids[0], result: JSON.stringify({ hash: blockHash, number: '0x1' }) } });
  assert.equal(state.tips(), 1);
});
test('WS rejects malformed, oversized, unknown subscriptions and duplicate acknowledgements', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const state = setup(t);
  for (const [message, error] of [
    ['{', /JSON/],
    ['x'.repeat(1048577), /message size/],
    [{ jsonrpc: '2.0', method: 'subscribe', params: { subscription: 'unknown', result: {} } }, /Unknown WebSocket/],
    [{ jsonrpc: '2.0', id: 1, result: '0x0' }, /Duplicate/],
  ]) {
    const socket = state.subscribe();
    socket.receive(message); assert.match(state.errors.at(-1), error); assert(socket.closed);
    t.mock.timers.tick(1000);
  }
});
test('WS reconnects after disconnect and stops all scheduled retries on abort', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const state = setup(t), socket = state.subscribe();
  socket.close(); t.mock.timers.tick(1000); assert.equal(state.connections.length, 2);
  state.subscribe(); state.controller.abort(); t.mock.timers.tick(60000); assert.equal(state.connections.length, 2);
});
test('WS retries when a failed handshake emits only an error', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const state = setup(t), socket = state.connections[0];
  socket.onerror();
  assert(socket.closed); assert.equal(state.errors.length, 1);
  t.mock.timers.tick(1000); assert.equal(state.connections.length, 2);
  state.subscribe(); assert.equal(state.ready(), 1);
});

test('wallet WS falls back to the next configured node and aborts reconnects', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const state = setup(t);
  state.stop();
  const controller = new AbortController();
  const active = [];
  const urls = ['ws://192.168.1.10:28114/', 'wss://node.example/ws'];
  const stop = watchNodes(urls, genesis, {
    ready: url => active.push(url), error: () => {}, tip: () => {}, transaction: () => {},
  }, controller.signal);
  t.after(stop);
  assert.equal(state.connections.at(-1).url, urls[0]);
  state.connections.at(-1).onerror();
  t.mock.timers.tick(250);
  assert.equal(state.connections.at(-1).url, urls[1]);
  state.subscribe();
  assert.deepEqual(active, [urls[1]]);
  controller.abort();
  t.mock.timers.tick(60_000);
  assert.equal(state.connections.length, 3);
  assert(state.connections.at(-1).closed);
});
