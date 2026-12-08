import { rpcEndpoint } from './rpc.mjs';
import { transactionRecord } from './activity.mjs';
import { quantity } from './transaction.mjs';
import { unhex } from './encoding.mjs';

function subscriptionKey(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value === 'string' && value.length <= 256 && value.length) {
    if (!value.startsWith('0x')) return value;
    if (/^0x[0-9a-f]+$/.test(value)) return BigInt(value).toString();
  }
  throw new Error('Invalid WebSocket subscription.');
}
export function watchTransactions(url, genesis, handlers, signal, transport) {
  unhex(genesis, 32);
  const endpoint = rpcEndpoint(url, true, transport), topics = ['new_tip_header', 'new_transaction', 'proposed_transaction', 'rejected_transaction'];
  let socket, retry, timeout, stopped = false, delay = 1000;
  function disconnect() {
    clearTimeout(timeout);
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    socket.close();
    socket = null;
  }
  function stop() {
    if (stopped) return;
    stopped = true; clearTimeout(retry); signal?.removeEventListener('abort', stop);
    disconnect();
  }
  function reconnect(message = 'Realtime updates are disconnected. HTTP refresh is still available.') {
    disconnect();
    if (transport?.reconnect === false) stop();
    else { retry = setTimeout(connect, delay); delay = Math.min(delay * 2, 30000); }
    handlers.error(message);
  }
  function connect() {
    if (stopped) return;
    const subscriptions = new Map();
    let verified = false;
    try {
      socket = new WebSocket(endpoint.href);
    } catch {
      reconnect('WebSocket could not connect.');
      return;
    }
    timeout = setTimeout(() => reconnect('WebSocket subscription timed out.'), transport?.timeoutMs ?? 15000);
    socket.onopen = () => socket.send(JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'get_block_hash', params: ['0x0'] }));
    socket.onmessage = event => {
      try {
        if (typeof event.data !== 'string' || event.data.length > 1048576 || new TextEncoder().encode(event.data).length > 1048576) throw new Error('Invalid WebSocket message size.');
        const message = JSON.parse(event.data);
        if (message?.jsonrpc !== '2.0') throw new Error('Invalid WebSocket response.');
        if (message.id != null) {
          if (message.id === 0) {
            if (verified) throw new Error('Duplicate WebSocket network response.');
            if (message.error || message.result !== genesis) { stop(); handlers.error('Realtime node is on a different network.'); return; }
            verified = true;
            topics.forEach((topic, index) => socket.send(JSON.stringify({ jsonrpc: '2.0', id: index + 1, method: 'subscribe', params: [topic] })));
            return;
          }
          if (!verified) throw new Error('Verify the WebSocket network before subscribing.');
          if (!Number.isInteger(message.id) || message.id < 1 || message.id > topics.length || message.error) throw new Error('WebSocket subscription is unavailable.');
          const key = subscriptionKey(message.result);
          if (subscriptions.has(key) || [...subscriptions.values()].includes(topics[message.id - 1])) throw new Error('Duplicate WebSocket subscription.');
          subscriptions.set(key, topics[message.id - 1]);
          if (subscriptions.size === topics.length) { clearTimeout(timeout); delay = 1000; handlers.ready(); }
          return;
        }
        const topic = subscriptions.get(subscriptionKey(message.params?.subscription));
        if (message.method !== 'subscribe' || !topic) throw new Error('Unknown WebSocket notification.');
        const payload = typeof message.params.result === 'string' ? JSON.parse(message.params.result) : message.params.result;
        if (topic === 'new_tip_header') { unhex(payload?.hash, 32); quantity(payload.number); handlers.tip(); return; }
        const rejected = topic === 'rejected_transaction';
        if (rejected && (!Array.isArray(payload) || payload.length !== 2)) throw new Error('Invalid rejected transaction notification.');
        const entry = rejected ? payload[0] : payload, status = topic === 'proposed_transaction' ? 'proposed' : 'pending';
        quantity(entry?.size); quantity(entry?.timestamp);
        const record = transactionRecord({ transaction: entry.transaction, fee: entry.fee, cycles: entry.cycles, time_added_to_pool: entry.timestamp,
          tx_status: { status, block_hash: null, block_number: null, tx_index: null } }, entry.transaction?.hash);
        handlers.transaction({ record, size: entry.size, status: rejected ? 'rejected' : status, reason: rejected ? JSON.stringify(payload[1]) : null });
      } catch (error) { reconnect(error.message); }
    };
    socket.onerror = socket.onclose = () => reconnect();
  }
  if (signal?.aborted) stop(); else { signal?.addEventListener('abort', stop, { once: true }); connect(); }
  return stop;
}

/** @param {string[]} urls */
export function watchNodes(urls, genesis, handlers, signal) {
  let socket, retry, index = 0, failures = 0;
  function connect() {
    if (signal.aborted) return;
    const url = urls[index];
    socket = watchTransactions(url, genesis, {
      ready: () => { failures = 0; handlers.ready(url); },
      tip: handlers.tip,
      transaction: handlers.transaction,
      error: () => {
        if (signal.aborted) return;
        handlers.error();
        index = (index + 1) % urls.length;
        failures++;
        const rounds = Math.floor(failures / urls.length);
        retry = setTimeout(connect, rounds ? Math.min(1000 * 2 ** Math.min(rounds - 1, 5), 30000) : 250);
      },
    }, signal, { allowRemotePlaintext: true, reconnect: false, timeoutMs: 6000 });
  }
  if (urls.length) connect();
  return () => { clearTimeout(retry); socket?.(); };
}
