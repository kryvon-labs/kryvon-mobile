import { fetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import presetNodes from './nodes.json';
import { createNodePool, normalizeEndpoint } from './protocol/nodes.mjs';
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
export type CustomNode = { url: string; websocket: string | null };
type WalletNode = CustomNode & { id: string; name: string; peer: string | null; custom?: true };
export type NodeStatus = WalletNode & {
  state: 'checking' | 'offline' | 'wrong-network' | 'indexing' | 'ready';
  height: bigint | null;
  indexed: bigint | null;
  chain: string | null;
};
export type NetworkStatus = { active: string | null; online: number; nodes: NodeStatus[] };

export type Network = {
  snapshot(): NetworkStatus;
  probe(signal?: AbortSignal): Promise<NetworkStatus>;
  read(method: 'summary', args: [string], signal?: AbortSignal): Promise<{ value: Balance; node: string }>;
  read(method: 'history', args: [string, string], signal?: AbortSignal): Promise<{ value: History; node: string }>;
  read(method: 'pending', args: [string, string[]], signal?: AbortSignal): Promise<{ value: Entry[]; node: string }>;
  prepare(sender: string, recipient: string, amount: bigint, signal?: AbortSignal): Promise<{ payment: Payment; node: string }>;
  send(transaction: unknown, hash: string, preferred: string, remember: (hash: string) => Promise<void>, signal?: AbortSignal): Promise<string>;
};

const nodeKey = 'kryvon.nodes.v1';
const storage = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export function customNode(rpc: string, websocket: string): CustomNode {
  return {
    url: normalizeEndpoint(rpc),
    websocket: websocket.trim() ? normalizeEndpoint(websocket, true) : null,
  };
}

export async function loadCustomNodes(): Promise<CustomNode[]> {
  const saved = await SecureStore.getItemAsync(nodeKey, storage);
  if (saved === null) return [];
  const records: unknown = JSON.parse(saved);
  if (!Array.isArray(records)) throw new Error('The saved node list is invalid.');
  const used = new Set<string>();
  return records.map(record => {
    if (typeof record?.url !== 'string' || (record.websocket !== null && typeof record.websocket !== 'string')) {
      throw new Error('The saved node list is invalid.');
    }
    const node = customNode(record.url, record.websocket ?? '');
    if (used.has(node.url)) throw new Error('The saved node list contains duplicates.');
    used.add(node.url);
    return node;
  });
}

export function saveCustomNodes(nodes: CustomNode[]) {
  return SecureStore.setItemAsync(nodeKey, JSON.stringify(nodes), storage);
}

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

export function createNetwork(custom: CustomNode[]): Network {
  const defaults = presetNodes.map(node => ({
    ...node,
    url: normalizeEndpoint(node.id === 'node-2' ? nodeUrl(secondary) ?? node.url : node.url),
  }));
  const customUrls = new Set(custom.map(node => node.url));
  const nodes: WalletNode[] = [
    ...custom.map(node => ({
      ...node,
      id: 'custom:' + node.url,
      name: new URL(node.url).host,
      peer: defaults.find(preset => preset.url === node.url)?.peer ?? null,
      custom: true as const,
    })),
    ...defaults.filter(node => !customUrls.has(node.url)),
  ];
  return createNodePool(nodes, { fetch, timeoutMs: 5000 }) as Network;
}
