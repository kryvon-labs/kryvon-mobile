import { fetch } from 'expo/fetch';
import presetNodes from './nodes.json';
import { createNodePool } from './protocol/nodes.mjs';
import { preparePayment } from './protocol/transaction.mjs';

export { MAINNET_GENESIS } from './protocol/nodes.mjs';
export type Balance = { total: bigint; mature: bigint; immature: bigint };
export type Payment = ReturnType<typeof preparePayment>;
export type Entry = {
  tx_hash: string;
  block_number: string | null;
  status: string;
  amount: bigint | null;
};
export type History = { objects: Entry[]; last_cursor: string };
export type NodeStatus = (typeof presetNodes)[number] & {
  state: 'checking' | 'offline' | 'wrong-network' | 'indexing' | 'ready';
  height: bigint | null;
  indexed: bigint | null;
  chain: string | null;
};
export type NetworkStatus = { active: string | null; online: number; nodes: NodeStatus[] };

type Pool = {
  snapshot(): NetworkStatus;
  probe(signal?: AbortSignal): Promise<NetworkStatus>;
  read(method: 'summary', args: [string], signal?: AbortSignal): Promise<{ value: Balance; node: string }>;
  read(method: 'history', args: [string, string], signal?: AbortSignal): Promise<{ value: History; node: string }>;
  read(method: 'pending', args: [string, string[]], signal?: AbortSignal): Promise<{ value: Entry[]; node: string }>;
  prepare(sender: string, recipient: string, amount: bigint, signal?: AbortSignal): Promise<{ payment: Payment; node: string }>;
  send(transaction: unknown, hash: string, preferred: string, remember: (hash: string) => Promise<void>, signal?: AbortSignal): Promise<string>;
};

const secondary = process.env.EXPO_PUBLIC_KRYVON_NODE_2_RPC;
function nodeUrl(value: string | undefined): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return;
    if (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '193.123.69.197')) return url.href;
  } catch {
    return;
  }
}

const nodes = presetNodes.map(node => node.id === 'node-2' ? { ...node, url: nodeUrl(secondary) ?? node.url } : node);
export const network = createNodePool(nodes, { fetch, timeoutMs: 5000 }) as Pool;
