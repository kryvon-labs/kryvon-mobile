import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { CustomNode } from './network';
import { normalizeEndpoint } from './protocol/nodes.mjs';
import { mono, useTheme } from './theme';
import { Button, errorText, Field, IconButton, Notice, Sheet, shell } from './ui';

export function NodeEditor({ node, nodes, save, close }: {
  node: CustomNode | null; nodes: CustomNode[]; save: (nodes: CustomNode[]) => Promise<void>; close: () => void;
}) {
  const { colors } = useTheme();
  const [rpc, setRpc] = useState(node?.url ?? '');
  const [websocket, setWebsocket] = useState(node?.websocket ?? '');
  const [help, setHelp] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Partial<Record<'rpc' | 'websocket', string>>>({});
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function update() {
    if (inFlight.current) return;
    const errors: typeof fields = {};
    let url = '';
    let socket: string | null = null;
    try {
      url = normalizeEndpoint(rpc);
      if (nodes.some(item => item.url === url && item.url !== node?.url)) {
        errors.rpc = 'This RPC address is already saved. Edit its node to change the WebSocket address.';
      }
    } catch (error) {
      errors.rpc = errorText(error);
    }
    try {
      if (websocket.trim()) socket = normalizeEndpoint(websocket, true);
    } catch (error) {
      errors.websocket = errorText(error);
    }
    setFields(errors);
    setError('');
    if (!url || Object.keys(errors).length) return;

    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const next = { url, websocket: socket };
      await save(node ? nodes.map(item => item.url === node.url ? next : item) : [...nodes, next]);
    } catch (error) {
      setError(errorText(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <Sheet title={node ? 'Edit node' : 'Add node'} close={() => { if (!inFlight.current) close(); }}>
    <View style={[shell.split, { gap: 10 }]}>
      <Text style={{ color: colors.mutedStrong, flexShrink: 1, fontSize: 14 }}>Enter an IP and port or a full URL.</Text>
      <IconButton icon="help" label="Node setup instructions" onPress={() => setHelp(!help)} />
    </View>
    {help && <NodeInstructions />}
    <Field label="RPC address" placeholder="192.168.1.10:8114" value={rpc} error={fields.rpc}
      onChangeText={value => { setRpc(value); setFields(errors => ({ ...errors, rpc: undefined })); }}
      keyboardType="url" editable={!busy} maxLength={512} />
    <Field label="WebSocket address (optional)" placeholder="192.168.1.10:28114" value={websocket} error={fields.websocket}
      onChangeText={value => { setWebsocket(value); setFields(errors => ({ ...errors, websocket: undefined })); }}
      keyboardType="url" editable={!busy} maxLength={512} />
    {error !== '' && <Notice>{error}</Notice>}
    <Button label="Save node" loading={busy} onPress={() => void update()} />
  </Sheet>;
}

export function NodeInstructions() {
  const { colors } = useTheme();
  return <View style={[shell.panel, styles.instructions, { backgroundColor: colors.surface, borderColor: colors.line }]}>
    <Text style={[styles.heading, { color: colors.text }]}>RPC address</Text>
    <Text selectable style={[styles.example, { color: colors.accent }]}>192.168.1.10:8114</Text>
    <Text selectable style={[styles.example, { color: colors.accent }]}>https://node.example/rpc</Text>
    <Text style={[styles.hint, { color: colors.muted }]}>Use a node reachable from your phone and run Kryvon with the wallet indexer enabled.</Text>
    <Text style={[styles.heading, { color: colors.text }]}>WebSocket address</Text>
    <Text selectable style={[styles.example, { color: colors.accent }]}>192.168.1.10:28114</Text>
    <Text selectable style={[styles.example, { color: colors.accent }]}>wss://node.example/ws</Text>
    <Text style={[styles.hint, { color: colors.muted }]}>
      Enable the Subscription RPC module and set ws_listen_address in [rpc] to a reachable address.
      For example, use 192.168.1.10:28114 on your local network. The wallet polls RPC when an active WebSocket is unavailable.
    </Text>
  </View>;
}

const styles = StyleSheet.create({
  instructions: { padding: 14, gap: 8 },
  heading: { fontSize: 14, fontWeight: '700' },
  example: { fontFamily: mono, fontSize: 12 },
  hint: { fontSize: 13, lineHeight: 20 },
});
