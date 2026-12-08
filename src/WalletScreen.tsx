import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, AppState, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { setStringAsync } from 'expo-clipboard';
import { LinearGradient } from 'expo-linear-gradient';
import appConfig from '../app.json';
import { MAINNET_GENESIS, type Balance, type CustomNode, type Entry, type History, type Network, type NodeStatus } from './network';
import { HISTORY_PAGE_SIZE } from './protocol/rpc.mjs';
import { formatBalance, lockFor, MIN_CELL } from './protocol/transaction.mjs';
import { owned } from './protocol/activity.mjs';
import { watchNodes } from './protocol/websocket.mjs';
import { MessageSheet } from './Message';
import { NodeEditor, NodeInstructions } from './NodeManage';
import { ScanAddress } from './ScanAddress';
import { Receive, Send } from './Transfer';
import { WalletControls } from './WalletManage';
import { mono, useTheme } from './theme';
import { Brand, Button, errorText, Icon, IconButton, Notice, Sheet, shell, type IconName } from './ui';
import * as vault from './vault';

const tabs = [
  { id: 'wallet', label: 'Wallet', icon: 'wallet' },
  { id: 'activity', label: 'Activity', icon: 'activity' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
] as const satisfies readonly { id: string; label: string; icon: IconName }[];

type Tab = (typeof tabs)[number]['id'];
type Screen = 'receive' | 'send' | 'sign' | 'verify' | 'scan' | null;
const short = (value: string) => value.slice(0, 12) + '…' + value.slice(-7);
const version = 'v' + appConfig.expo.version;
const explorer = 'https://explorer.kryvon.org/';
const pollingInterval = 30_000;
const livePollingInterval = 180_000;
const aboutLinks = [
  { label: 'Website', detail: 'kryvon.org', url: 'https://kryvon.org/' },
  { label: 'Email', detail: 'info@kryvon.com', url: 'mailto:info@kryvon.com' },
  { label: 'Explorer', detail: 'explorer.kryvon.org', url: explorer },
];

export default function WalletScreen({
  wallet, backup, name, switchWallet, toggleTheme, lock, changePassword, renameWallet,
  network, customNodes, updateNodes, nodesError,
}: {
  wallet: vault.Wallet; backup: string; name: string; switchWallet: () => void; toggleTheme: () => void;
  lock: () => void; changePassword: () => void; renameWallet: () => void;
  network: Network; customNodes: CustomNode[]; updateNodes: (nodes: CustomNode[]) => Promise<void>; nodesError: string;
}) {
  const { colors } = useTheme();
  const [tab, setTab] = useState<Tab>('wallet');
  const [screen, setScreen] = useState<Screen>(null);
  const [scannedRecipient, setScannedRecipient] = useState('');
  const [nodeEditor, setNodeEditor] = useState<CustomNode | null>();
  const [nodeHelp, setNodeHelp] = useState(false);
  const [removingNode, setRemovingNode] = useState(false);
  const deletionInFlight = useRef(false);
  const [status, setStatus] = useState(network.snapshot);
  const [balance, setBalance] = useState<Balance | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [more, setMore] = useState<Entry[]>([]);
  const [cursor, setCursor] = useState('');
  const [pending, setPending] = useState<string[]>([]);
  const [tracked, setTracked] = useState<Entry[]>([]);
  const [events, setEvents] = useState<Entry[]>([]);
  const [liveSocket, setLiveSocket] = useState<string | null>(null);
  const [foreground, setForeground] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  const [epoch, setEpoch] = useState(0);
  const [syncing, setSyncing] = useState(true);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [balanceError, setBalanceError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [submitted, setSubmitted] = useState('');
  const address = wallet.address;
  const sockets = [...new Set(status.nodes.filter(node => node.state === 'ready' && node.websocket).map(node => node.websocket))].join('\n');

  useEffect(() => {
    let open = true;
    vault.loadPending(address).then(hashes => { if (open) setPending(hashes); })
      .catch(error => { if (open) setNotice({ text: errorText(error), error: true }); });
    const listener = AppState.addEventListener('change', state => {
      setForeground(state === 'active');
      if (state === 'active') setEpoch(value => value + 1);
    });
    return () => { open = false; listener.remove(); };
  }, [address]);

  useEffect(() => {
    if (!foreground) return;
    const timer = setInterval(() => setEpoch(value => value + 1), liveSocket ? livePollingInterval : pollingInterval);
    return () => clearInterval(timer);
  }, [foreground, liveSocket]);

  useEffect(() => {
    setLiveSocket(null);
    if (!foreground || !sockets) return;
    const controller = new AbortController();
    const lock = lockFor(address);
    const publicKey = wallet.publicKey.slice(2);
    let timer: ReturnType<typeof setTimeout> | undefined;
    function refresh() {
      clearTimeout(timer);
      timer = setTimeout(() => setEpoch(value => value + 1), 250);
    }
    const stop = watchNodes(sockets.split('\n'), MAINNET_GENESIS, {
      ready: (url: string) => { setLiveSocket(url); refresh(); },
      tip: refresh,
      error: () => setLiveSocket(null),
      transaction: (event: { record: { transaction: { hash: string; outputs: unknown[]; witnesses: string[] } }; status: string }) => {
        const tx = event.record.transaction;
        if (!tx.outputs.some(output => owned(output, lock)) && !tx.witnesses.some(witness => witness.includes(publicKey))) return;
        setEvents(items => [{ tx_hash: tx.hash, block_number: null, status: event.status, amount: null },
          ...items.filter(item => item.tx_hash !== tx.hash)].slice(0, 20));
      },
    }, controller.signal);
    return () => { clearTimeout(timer); controller.abort(); stop(); };
  }, [address, foreground, sockets, wallet.publicKey]);

  useEffect(() => setStatus(network.snapshot()), [network]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setSyncing(true);

    void (async () => {
      try {
        const nodes = await network.probe(signal);
        if (signal.aborted) return;
        setStatus(nodes);
        if (!nodes.online) {
          setBalanceError('Mainnet wallet RPC is unavailable.');
          setHistoryError('Activity will load when a node reconnects.');
          return;
        }

        const hashes = [...new Set([...pending, ...events.map(entry => entry.tx_hash)])];
        const [amount, activity, sent] = await Promise.allSettled([
          network.read('summary', [address], signal),
          network.read('history', [address, ''], signal),
          hashes.length ? network.read('pending', [address, hashes], signal) : Promise.resolve({ value: [] }),
        ]);
        if (signal.aborted) return;

        if (amount.status === 'fulfilled') {
          setBalance(amount.value.value);
          setBalanceError('');
        } else setBalanceError(errorText(amount.reason));

        if (activity.status === 'fulfilled') {
          setHistory(activity.value.value);
          setHistoryError('');
        } else setHistoryError(errorText(activity.reason));

        if (sent.status === 'fulfilled') setTracked(sent.value.value);
      } catch (error) {
        if (!signal.aborted) setBalanceError(errorText(error));
      } finally {
        if (!signal.aborted) {
          setSyncing(false);
          setPullRefreshing(false);
        }
      }
    })();

    return () => controller.abort();
  }, [address, epoch, events, network, pending]);

  const confirmed = [...(history?.objects ?? []), ...more];
  const byHash = new Map(confirmed.map(entry => [entry.tx_hash, entry]));
  for (const entry of events) if (!byHash.has(entry.tx_hash)) byHash.set(entry.tx_hash, entry);
  for (const entry of tracked) {
    const current = byHash.get(entry.tx_hash);
    if (!current || (current.status !== 'committed' && entry.status === 'committed')) byHash.set(entry.tx_hash, entry);
    else if (current.amount === null && entry.amount !== null) byHash.set(entry.tx_hash, { ...current, amount: entry.amount });
  }
  for (const hash of pending) {
    if (!byHash.has(hash)) byHash.set(hash, { tx_hash: hash, block_number: null, status: 'unknown', amount: null });
  }
  const entries = [...byHash.values()].sort((a, b) => {
    if (a.block_number === b.block_number) return 0;
    if (!a.block_number) return -1;
    if (!b.block_number) return 1;
    return BigInt(a.block_number) > BigInt(b.block_number) ? -1 : 1;
  });

  function refresh() {
    setMore([]);
    setCursor('');
    setEpoch(value => value + 1);
  }

  async function nextPage() {
    if (!history || loadingMore) return;
    setLoadingMore(true);
    setHistoryError('');
    try {
      const { value } = await network.read('history', [address, cursor || history.last_cursor]);
      setMore(items => [...items, ...value.objects]);
      setCursor(value.objects.length === HISTORY_PAGE_SIZE ? value.last_cursor : 'end');
    } catch (error) {
      setHistoryError(errorText(error));
    } finally {
      setLoadingMore(false);
    }
  }

  async function remember(hash: string) {
    setPending(await vault.rememberPending(address, hash));
  }

  async function copy(value: string, message: string) {
    try {
      await setStringAsync(value);
      setNotice({ text: message, error: false });
    } catch (error) {
      setNotice({ text: errorText(error), error: true });
    }
  }

  async function exportBackup() {
    if (exporting) return;
    setNotice(null);
    setExporting(true);
    try {
      await vault.shareBackup(wallet, backup);
    } catch (error) {
      setNotice({ text: errorText(error), error: true });
    } finally {
      setExporting(false);
    }
  }

  function openTab(next: Tab) {
    setNotice(null);
    setTab(next);
  }

  async function openLink(url: string) {
    try {
      await Linking.openURL(url);
    } catch (error) {
      setNotice({ text: errorText(error), error: true });
    }
  }

  function openTransaction(txid: string) {
    return openLink(explorer + 'explorer/?tx=' + encodeURIComponent(txid));
  }

  function openSend(recipient = '') {
    setScannedRecipient(recipient);
    setScreen('send');
  }

  async function removeNode(url: string) {
    if (deletionInFlight.current) return;
    deletionInFlight.current = true;
    setRemovingNode(true);
    setNotice(null);
    try {
      await updateNodes(customNodes.filter(node => node.url !== url));
      refresh();
    } catch (error) {
      setNotice({ text: errorText(error), error: true });
    } finally {
      deletionInFlight.current = false;
      setRemovingNode(false);
    }
  }

  function renderTab(item: (typeof tabs)[number]) {
    const selected = tab === item.id;
    const ink = selected ? colors.accent : colors.muted;
    return <Pressable key={item.id} onPress={() => openTab(item.id)} accessibilityRole="tab"
      accessibilityState={{ selected }} style={styles.tab}>
      <View style={[styles.tabIcon, { backgroundColor: selected ? colors.tint : 'transparent' }]}>
        <Icon name={item.icon} size={21} color={ink} />
      </View>
      <Text style={{ color: ink, fontSize: 11, fontWeight: selected ? '700' : '500' }}>{item.label}</Text>
    </Pressable>;
  }

  const activeNode = status.nodes.find(node => node.id === status.active);
  const canSend = !!balance && balance.mature >= MIN_CELL && status.online > 0 && !balanceError;
  const walletContent = tab === 'wallet';

  return <View style={{ flex: 1 }}>
    <View style={[shell.width, shell.split, styles.header]}>
      <Brand compact />
      <WalletControls name={name} switchWallet={switchWallet} toggleTheme={toggleTheme} disabled={exporting} />
    </View>

    <ScrollView key={tab} contentContainerStyle={[shell.width, styles.body]} keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={pullRefreshing} onRefresh={() => { setPullRefreshing(true); refresh(); }}
        tintColor={colors.accent} colors={[colors.accent]} progressBackgroundColor={colors.surface} />}>
      {notice && <Notice error={notice.error}>{notice.text}</Notice>}
      {walletContent ? <>
        <BalanceCard balance={balance} address={address} onCopy={() => void copy(address, 'Address copied.')}
          networkStatus={<Pressable accessibilityRole="button" accessibilityLabel="Mainnet nodes" onPress={() => openTab('settings')}
            style={[shell.row, styles.networkStatus, { borderColor: colors.ring, backgroundColor: colors.surface }]}>
            <View style={[styles.dot, { backgroundColor: status.online ? colors.accent : colors.muted }]} />
            <Text style={{ color: colors.mutedStrong, fontWeight: '600', fontSize: 12 }}>
              {status.online ? liveSocket ? 'Mainnet · Live' : 'Mainnet' : syncing ? 'Connecting' : 'Offline'}
            </Text>
          </Pressable>} />
        {balanceError !== '' && <Notice>{balance ? 'Showing the last synced balance. ' + balanceError : balanceError}</Notice>}
        <View style={[shell.row, styles.actions]}>
          <WalletAction label="Send" icon="arrowUp" primary disabled={!canSend} onPress={() => openSend()} />
          <WalletAction label="Receive" icon="arrowDown" onPress={() => setScreen('receive')} />
          <WalletAction label="Sign" accessibilityLabel="Sign message" icon="sign" onPress={() => setScreen('sign')} />
          <WalletAction label="Verify" accessibilityLabel="Verify signature" icon="check" onPress={() => setScreen('verify')} />
        </View>
        <View style={[shell.split, styles.section]}>
          <Text accessibilityRole="header" style={[shell.sectionTitle, { color: colors.text }]}>Recent activity</Text>
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => openTab('activity')}>
            <Text style={{ color: colors.accent, fontWeight: '600', fontSize: 13 }}>View all</Text>
          </Pressable>
        </View>
        <Activity entries={entries.slice(0, 3)} loading={syncing && !history} error={historyError} open={openTransaction} copy={copy} />
      </> : tab === 'activity' ? <>
        <Text accessibilityRole="header" style={[shell.title, { color: colors.text }]}>Activity</Text>
        {submitted !== '' && <Notice error={false}>Payment submitted. Tap its activity row to open it in Explorer.</Notice>}
        <Activity entries={entries} loading={syncing && !history} error={historyError} open={openTransaction} copy={copy} />
        {history?.objects.length === HISTORY_PAGE_SIZE && cursor !== 'end' &&
          <Button label="Load more" secondary loading={loadingMore} onPress={() => void nextPage()} />}
      </> : <>
        <Text accessibilityRole="header" style={[shell.title, { color: colors.text }]}>Settings</Text>
        <Text accessibilityRole="header" style={[shell.sectionTitle, styles.section, { color: colors.text }]}>Wallet</Text>
        <Button label="Change password" icon="lock" secondary disabled={exporting} onPress={changePassword} />
        <Button label="Rename wallet" secondary disabled={exporting} onPress={renameWallet} />
        <Button label="Export encrypted backup" icon="download" secondary loading={exporting} onPress={() => void exportBackup()} />
        <Button label="Lock wallet" icon="lock" secondary disabled={exporting} onPress={lock} />
        <View style={[shell.split, styles.section]}>
          <Text accessibilityRole="header" style={[shell.sectionTitle, { color: colors.text }]}>Mainnet nodes</Text>
          <View style={[shell.row, { gap: 8 }]}>
            <IconButton icon="help" label="How to add a node" onPress={() => setNodeHelp(true)} />
            <IconButton icon="refresh" label="Refresh nodes" onPress={refresh} />
          </View>
        </View>
        {nodesError !== '' && <Notice>{nodesError}</Notice>}
        <Button label="Add node" icon="plus" secondary disabled={removingNode} onPress={() => setNodeEditor(null)} />
        {status.online > 0 && <Text style={{ color: colors.muted, fontSize: 13 }}>
          {liveSocket ? 'WebSocket live' : 'RPC polling'}
        </Text>}
        <View style={[shell.panel, { borderColor: colors.line, backgroundColor: colors.surface }]}>
          {status.nodes.map((node, index) => <NodeRow key={node.id} node={node} active={activeNode?.id === node.id} first={index === 0}
            live={liveSocket !== null && node.websocket === liveSocket} edit={node.custom ? () => setNodeEditor(node) : undefined}
            remove={node.custom ? () => void removeNode(node.url) : undefined} changing={removingNode} />)}
        </View>
        <Text accessibilityRole="header" style={[shell.sectionTitle, styles.section, { color: colors.text }]}>About</Text>
        <View style={[shell.panel, { borderColor: colors.line, backgroundColor: colors.surface }]}>
          <View style={[shell.split, styles.aboutRow]}>
            <Text style={{ color: colors.text, fontSize: 15, fontWeight: '700' }}>Kryvon Wallet</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{version}</Text>
          </View>
          {aboutLinks.map(link => <Pressable key={link.label} accessibilityRole="link" onPress={() => void openLink(link.url)}
            style={({ pressed }) => [shell.split, styles.aboutRow, {
              borderTopWidth: 1, borderColor: colors.line, backgroundColor: pressed ? colors.raised : colors.surface,
            }]}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }}>{link.label}</Text>
              <Text style={{ color: colors.accent, fontSize: 12 }}>{link.detail}</Text>
            </View>
            <Icon name="chevron" size={16} color={colors.muted} />
          </Pressable>)}
        </View>
      </>}
    </ScrollView>

    {walletContent && <Text style={[styles.version, { color: colors.muted }]}>{version}</Text>}
    <View style={{ borderTopWidth: 1, borderColor: colors.line, backgroundColor: colors.bg }}>
      <View style={[shell.width, shell.row, styles.tabs]}>
        <View style={[shell.row, styles.tabSide]}>{tabs.slice(0, 2).map(renderTab)}</View>
        <Pressable accessibilityRole="button" accessibilityLabel="Scan wallet QR code" onPress={() => setScreen('scan')}
          style={({ pressed }) => [styles.scanTab, { opacity: pressed ? 0.72 : 1 }]}>
          <View style={[styles.scanIcon, { backgroundColor: colors.accent }]}>
            <Icon name="scan" size={24} color={colors.onAccent} />
          </View>
          <Text style={{ color: colors.accent, fontSize: 11, fontWeight: '700' }}>Scan</Text>
        </Pressable>
        <View style={[shell.row, styles.tabSide]}>{renderTab(tabs[2])}</View>
      </View>
    </View>

    {screen === 'receive' && <Receive address={address} close={() => setScreen(null)} />}
    {screen === 'scan' && <ScanAddress close={() => setScreen(null)} onAddress={openSend} />}
    {screen === 'send' && <Send wallet={wallet} backup={backup} available={balance?.mature ?? 0n} remember={remember} network={network}
      initialRecipient={scannedRecipient}
      close={() => setScreen(null)} done={hash => { setScreen(null); setSubmitted(hash); openTab('activity'); refresh(); }} />}
    {(screen === 'sign' || screen === 'verify') &&
      <MessageSheet mode={screen} backup={backup} walletKey={wallet.publicKey} close={() => setScreen(null)} />}
    {nodeEditor !== undefined && <NodeEditor node={nodeEditor} nodes={customNodes} close={() => setNodeEditor(undefined)}
      save={async next => {
        await updateNodes(next);
        refresh();
        setNodeEditor(undefined);
      }} />}
    {nodeHelp && <Sheet title="Node setup" close={() => setNodeHelp(false)}><NodeInstructions /></Sheet>}
  </View>;
}

function WalletAction({ label, icon, primary, disabled, onPress, accessibilityLabel }: {
  label: string; icon: IconName; primary?: boolean; disabled?: boolean; onPress: () => void; accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label}
    accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.action, { opacity: disabled ? 0.46 : pressed ? 0.72 : 1 }]}>
    <View style={[styles.actionIcon, { backgroundColor: primary ? colors.accent : colors.surface,
      borderColor: primary ? colors.accent : colors.line }]}>
      <Icon name={icon} size={22} color={primary ? colors.onAccent : colors.accent} />
    </View>
    <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600', textAlign: 'center' }}>{label}</Text>
  </Pressable>;
}

function BalanceCard({ balance, address, onCopy, networkStatus }: {
  balance: Balance | null; address: string; onCopy: () => void; networkStatus: ReactNode;
}) {
  const { colors } = useTheme();
  return <LinearGradient colors={colors.card} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
    style={[shell.panel, styles.balanceCard, { borderColor: colors.ring }]}>
    <View pointerEvents="none" style={[styles.ring, { borderColor: colors.ring }]} />
    <View pointerEvents="none" style={[styles.ring, styles.innerRing, { borderColor: colors.ring }]} />
    <View style={{ gap: 6 }}>
      <View style={[shell.split, { gap: 8 }]}>
        <Text style={{ color: colors.mutedStrong, fontSize: 13, fontWeight: '600' }}>Total balance</Text>
        {networkStatus}
      </View>
      <Text accessibilityLabel={balance ? formatBalance(balance.total) + ' KRVN' : 'Balance unavailable'} adjustsFontSizeToFit
        minimumFontScale={0.5} numberOfLines={1} style={[styles.amount, { color: colors.text }]}>
        {balance ? formatBalance(balance.total) : '—'} <Text style={[styles.currency, { color: colors.accent }]}>KRVN</Text>
      </Text>
    </View>
    <Pressable onPress={onCopy} accessibilityRole="button" accessibilityLabel="Copy wallet address"
      style={[shell.row, styles.address, { backgroundColor: colors.surface, borderColor: colors.ring }]}>
      <Text style={{ fontFamily: mono, color: colors.mutedStrong, fontSize: 12 }}>{short(address)}</Text>
      <Icon name="copy" color={colors.accent} size={15} />
    </Pressable>
    <View style={[shell.row, styles.breakdown, { borderColor: colors.ring }]}>
      <BalancePart label="Available" value={balance?.mature} />
      <BalancePart label="Immature" value={balance?.immature} />
    </View>
  </LinearGradient>;
}

function BalancePart({ label, value }: { label: string; value?: bigint }) {
  const { colors } = useTheme();
  return <View style={{ flex: 1, gap: 5 }}>
    <Text style={{ color: colors.muted, fontSize: 12 }}>{label}</Text>
    <Text style={{ color: colors.text, fontWeight: '600', fontSize: 14 }}>{value === undefined ? '—' : formatBalance(value)}</Text>
  </View>;
}

function activityLabels(entry: Entry) {
  const amount = entry.amount;
  const direction = amount === null ? 'Payment' : amount > 0n ? 'Received' : amount < 0n ? 'Sent' : 'Self transfer';
  const status = entry.status === 'unknown' ? 'Unconfirmed' : entry.status[0].toUpperCase() + entry.status.slice(1);
  const icon = amount !== null && amount > 0n ? 'arrowDown' : 'arrowUp';
  const formatted = amount === null ? '' : (amount > 0n ? '+' : amount < 0n ? '−' : '') + formatBalance(amount < 0n ? -amount : amount) + ' KRVN';
  return { direction, status, icon, formatted } as const;
}

function Activity({ entries, loading, error, open, copy }: {
  open: (txid: string) => Promise<void>;
  entries: Entry[]; loading: boolean; error: string; copy: (value: string, message: string) => Promise<void>;
}) {
  const { colors } = useTheme();
  return <>
    {error !== '' && <Notice>{error}</Notice>}
    {entries.length > 0 ? <View style={[shell.panel, { borderColor: colors.line, backgroundColor: colors.surface }]}>
      {entries.map((entry, index) => {
        const { direction, status, icon, formatted } = activityLabels(entry);
        return <Pressable key={entry.tx_hash} accessibilityRole="link" accessibilityLabel={direction + ', ' + status + '. Open in Explorer'}
          accessibilityHint="Long press to copy the transaction ID."
          onPress={() => void open(entry.tx_hash)} onLongPress={() => void copy(entry.tx_hash, 'Transaction ID copied.')}
          style={({ pressed }) => [shell.row, styles.tx, {
            backgroundColor: pressed ? colors.raised : colors.surface,
            borderTopWidth: index ? 1 : 0, borderColor: colors.line,
          }]}>
          <View style={[styles.txIcon, { backgroundColor: colors.tint }]}><Icon name={icon} size={18} color={colors.accent} /></View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }}>{direction}</Text>
            <Text numberOfLines={1} style={{ color: colors.muted, fontFamily: mono, fontSize: 11 }}>{short(entry.tx_hash)}</Text>
          </View>
          <View style={{ flexShrink: 1, alignItems: 'flex-end', gap: 4 }}>
            {formatted !== '' && <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600', textAlign: 'right' }}>{formatted}</Text>}
            <Text style={{ color: entry.status === 'rejected' ? colors.error : colors.muted, fontSize: 11 }}>{status}</Text>
          </View>
        </Pressable>;
      })}
    </View> : error === '' && <View style={[shell.panel, styles.empty, { borderColor: colors.line, backgroundColor: colors.surface }]}>
      {loading ? <ActivityIndicator color={colors.accent} /> : <Icon name="activity" color={colors.muted} /> }
      <Text style={{ color: colors.muted, fontSize: 14 }}>{loading ? 'Loading activity' : 'No transactions yet'}</Text>
    </View>}
  </>;
}

function NodeRow({ node, active, first, live, edit, remove, changing }: {
  node: NodeStatus; active: boolean; first: boolean; live: boolean; edit?: () => void; remove?: () => void; changing: boolean;
}) {
  const { colors } = useTheme();
  const label = active ? 'Active' : {
    ready: 'Online', checking: 'Checking', offline: 'Offline', indexing: 'Index unavailable', 'wrong-network': 'Wrong network',
  }[node.state];
  return <View style={[styles.node, { borderTopWidth: first ? 0 : 1, borderColor: colors.line }]}>
    <View style={[shell.split, { gap: 8 }]}>
      <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>{node.name}</Text>
      <Text style={{ color: node.state === 'ready' ? colors.accent : colors.mutedStrong, fontSize: 12, fontWeight: '600' }}>{label}</Text>
    </View>
    <Text selectable style={{ color: colors.muted, fontFamily: mono, fontSize: 11, lineHeight: 17 }}>{node.url}</Text>
    {node.peer && <Text selectable style={{ color: colors.muted, fontFamily: mono, fontSize: 11, lineHeight: 17 }}>{node.peer}</Text>}
    {node.websocket && <Text selectable style={{ color: live ? colors.accent : colors.muted, fontFamily: mono, fontSize: 11, lineHeight: 17 }}>
      {node.websocket}
    </Text>}
    {node.height !== null && <Text style={{ color: colors.muted, fontSize: 12 }}>Block {node.height.toString()}</Text>}
    {edit && remove && <View style={shell.split}>
      <Pressable accessibilityRole="button" accessibilityLabel={'Edit node ' + node.name} onPress={edit} disabled={changing} style={styles.editNode}>
        <Text style={{ color: colors.accent, fontSize: 13, fontWeight: '700' }}>Edit node</Text>
      </Pressable>
      <IconButton icon="trash" label={'Delete node ' + node.name} danger disabled={changing} onPress={remove} />
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 19, paddingTop: 10, paddingBottom: 12, gap: 10 },
  networkStatus: { minHeight: 36, gap: 6, borderWidth: 1, borderRadius: 18, paddingHorizontal: 10 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  body: { paddingHorizontal: 19, paddingTop: 10, paddingBottom: 28, gap: 15 },
  section: { marginTop: 6 },
  actions: { gap: 8, alignItems: 'flex-start' },
  action: { flex: 1, minHeight: 74, alignItems: 'center', gap: 7 },
  actionIcon: { width: 50, height: 50, borderRadius: 25, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  version: { textAlign: 'center', fontSize: 10, paddingVertical: 5 },
  aboutRow: { minHeight: 48, paddingHorizontal: 14, paddingVertical: 11, gap: 8 },
  balanceCard: { padding: 19, gap: 14, borderRadius: 23 },
  ring: { position: 'absolute', width: 186, height: 186, right: -49, top: -84, borderWidth: 1, borderRadius: 93 },
  innerRing: { width: 152, height: 152, top: -67, right: -32, borderRadius: 76 },
  amount: { fontSize: 42, lineHeight: 52, letterSpacing: -2.0, fontWeight: '700', fontVariant: ['tabular-nums'] },
  currency: { fontSize: 15, letterSpacing: 0.6, fontWeight: '700' },
  address: { alignSelf: 'flex-start', gap: 7, borderWidth: 1, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 8, minHeight: 37 },
  breakdown: { gap: 12, paddingTop: 12, borderTopWidth: 1 },
  tabs: { paddingHorizontal: 14, paddingTop: 6, paddingBottom: 4, gap: 8 },
  tabSide: { flex: 1, flexBasis: 0 },
  scanTab: { width: 62, alignItems: 'center', justifyContent: 'center', gap: 3 },
  scanIcon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 53, gap: 2 },
  tabIcon: { minWidth: 49, height: 29, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  tx: { paddingHorizontal: 13, paddingVertical: 13, gap: 10, minHeight: 64 },
  txIcon: { width: 35, height: 35, alignItems: 'center', justifyContent: 'center', borderRadius: 11 },
  empty: { alignItems: 'center', justifyContent: 'center', paddingVertical: 33, gap: 9 },
  node: { padding: 14, gap: 5 },
  editNode: { alignSelf: 'flex-start', minHeight: 36, justifyContent: 'center', paddingRight: 12 },
});
