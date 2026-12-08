import { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { setStringAsync } from 'expo-clipboard';
import { LinearGradient } from 'expo-linear-gradient';
import { network, type Balance, type Entry, type History, type NetworkStatus, type NodeStatus } from './network';
import { HISTORY_PAGE_SIZE } from './protocol/rpc.mjs';
import { formatAmount, MIN_CELL } from './protocol/transaction.mjs';
import { Receive, Send } from './Transfer';
import { mono, useTheme } from './theme';
import { Brand, Button, errorText, Icon, IconButton, Notice, shell, type IconName } from './ui';
import * as vault from './vault';

const tabs = [
  { id: 'wallet', label: 'Wallet', icon: 'wallet' },
  { id: 'activity', label: 'Activity', icon: 'activity' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
] as const satisfies readonly { id: string; label: string; icon: IconName }[];

type Tab = (typeof tabs)[number]['id'];
type Screen = 'receive' | 'send' | null;
const short = (value: string) => value.slice(0, 12) + '…' + value.slice(-7);

export default function WalletScreen({ wallet, backup, toggleTheme, lock }: {
  wallet: vault.Wallet; backup: string; toggleTheme: () => void; lock: () => void;
}) {
  const { colors, isDark } = useTheme();
  const [tab, setTab] = useState<Tab>('wallet');
  const [screen, setScreen] = useState<Screen>(null);
  const [status, setStatus] = useState(network.snapshot);
  const [balance, setBalance] = useState<Balance | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [more, setMore] = useState<Entry[]>([]);
  const [cursor, setCursor] = useState('');
  const [pending, setPending] = useState<string[]>([]);
  const [tracked, setTracked] = useState<Entry[]>([]);
  const [epoch, setEpoch] = useState(0);
  const [syncing, setSyncing] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [balanceError, setBalanceError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [submitted, setSubmitted] = useState('');
  const address = wallet.address;

  useEffect(() => {
    let open = true;
    vault.loadPending(address).then(hashes => { if (open) setPending(hashes); })
      .catch(error => { if (open) setNotice({ text: errorText(error), error: true }); });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') setEpoch(value => value + 1);
    }, 30_000);
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') setEpoch(value => value + 1);
    });
    return () => { open = false; clearInterval(timer); listener.remove(); };
  }, [address]);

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

        const [amount, activity, sent] = await Promise.allSettled([
          network.read('summary', [address], signal),
          network.read('history', [address, ''], signal),
          pending.length ? network.read('pending', [address, pending], signal) : Promise.resolve({ value: [] }),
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
        if (!signal.aborted) setSyncing(false);
      }
    })();

    return () => controller.abort();
  }, [address, epoch, pending]);

  const confirmed = [...(history?.objects ?? []), ...more];
  const byHash = new Map(confirmed.map(entry => [entry.tx_hash, entry]));
  for (const entry of tracked) if (!byHash.has(entry.tx_hash)) byHash.set(entry.tx_hash, entry);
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

  const activeNode = status.nodes.find(node => node.id === status.active);
  const canSend = !!balance && balance.mature >= MIN_CELL && status.online > 0 && !balanceError;
  const walletContent = tab === 'wallet';

  return <View style={{ flex: 1 }}>
    <View style={[shell.width, shell.split, styles.header]}>
      <Brand compact />
      <View style={[shell.row, { gap: 8 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Mainnet nodes" onPress={() => openTab('settings')}
          style={[shell.row, styles.networkStatus, { borderColor: colors.line, backgroundColor: colors.surface }]}>
          <View style={[styles.dot, { backgroundColor: status.online ? colors.accent : colors.muted }]} />
          <Text style={{ color: colors.mutedStrong, fontWeight: '600', fontSize: 12 }}>
            {status.online ? 'Mainnet' : syncing ? 'Connecting' : 'Offline'}
          </Text>
        </Pressable>
        <IconButton icon={isDark ? 'sun' : 'moon'} label={isDark ? 'Use light theme' : 'Use dark theme'} onPress={toggleTheme} />
      </View>
    </View>

    <ScrollView key={tab} contentContainerStyle={[shell.width, styles.body]} keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={syncing} onRefresh={refresh} tintColor={colors.accent} colors={[colors.accent]} progressBackgroundColor={colors.surface} />}>
      {notice && <Notice error={notice.error}>{notice.text}</Notice>}
      {walletContent ? <>
        <BalanceCard balance={balance} address={address} onCopy={() => void copy(address, 'Address copied.')} />
        {balanceError !== '' && <Notice>{balance ? 'Showing the last synced balance. ' + balanceError : balanceError}</Notice>}
        <View style={[shell.row, { gap: 11 }]}>
          <View style={{ flex: 1 }}><Button label="Send" icon="arrowUp" disabled={!canSend} onPress={() => setScreen('send')} /></View>
          <View style={{ flex: 1 }}><Button label="Receive" icon="arrowDown" secondary onPress={() => setScreen('receive')} /></View>
        </View>
        <View style={[shell.split, styles.section]}>
          <Text accessibilityRole="header" style={[shell.sectionTitle, { color: colors.text }]}>Recent activity</Text>
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => openTab('activity')}>
            <Text style={{ color: colors.accent, fontWeight: '600', fontSize: 13 }}>View all</Text>
          </Pressable>
        </View>
        <Activity entries={entries.slice(0, 3)} loading={syncing && !history} error={historyError} copy={copy} />
      </> : tab === 'activity' ? <>
        <Text accessibilityRole="header" style={[shell.title, { color: colors.text }]}>Activity</Text>
        {submitted !== '' && <Notice error={false}>Payment submitted. Tap its activity row to copy the transaction ID.</Notice>}
        <Activity entries={entries} loading={syncing && !history} error={historyError} copy={copy} />
        {history?.objects.length === HISTORY_PAGE_SIZE && cursor !== 'end' &&
          <Button label="Load more" secondary loading={loadingMore} onPress={() => void nextPage()} />}
      </> : <>
        <Text accessibilityRole="header" style={[shell.title, { color: colors.text }]}>Settings</Text>
        <View style={[shell.split, styles.section]}>
          <Text accessibilityRole="header" style={[shell.sectionTitle, { color: colors.text }]}>Mainnet nodes</Text>
          <IconButton icon="refresh" label="Refresh nodes" onPress={refresh} />
        </View>
        <View style={[shell.panel, { borderColor: colors.line, backgroundColor: colors.surface }]}>
          {status.nodes.map((node, index) => <NodeRow key={node.id} node={node} active={activeNode?.id === node.id} first={index === 0} />)}
        </View>
        <Text accessibilityRole="header" style={[shell.sectionTitle, styles.section, { color: colors.text }]}>Wallet</Text>
        <Button label="Export encrypted backup" icon="download" secondary loading={exporting} onPress={() => void exportBackup()} />
        <Button label="Lock wallet" icon="lock" secondary disabled={exporting} onPress={lock} />
      </>}
    </ScrollView>

    <View style={{ borderTopWidth: 1, borderColor: colors.line, backgroundColor: colors.bg }}>
      <View style={[shell.width, shell.row, styles.tabs]} accessibilityRole="tablist">
        {tabs.map(item => {
          const selected = tab === item.id;
          const ink = selected ? colors.accent : colors.muted;
          return <Pressable key={item.id} onPress={() => openTab(item.id)} accessibilityRole="tab"
            accessibilityState={{ selected }} style={styles.tab}>
            <View style={[styles.tabIcon, { backgroundColor: selected ? colors.tint : 'transparent' }]}>
              <Icon name={item.icon} size={21} color={ink} />
            </View>
            <Text style={{ color: ink, fontSize: 11, fontWeight: selected ? '700' : '500' }}>{item.label}</Text>
          </Pressable>;
        })}
      </View>
    </View>

    {screen === 'receive' && <Receive address={address} close={() => setScreen(null)} />}
    {screen === 'send' && <Send wallet={wallet} backup={backup} available={balance?.mature ?? 0n} remember={remember}
      close={() => setScreen(null)} done={hash => { setScreen(null); setSubmitted(hash); openTab('activity'); refresh(); }} />}
  </View>;
}

function BalanceCard({ balance, address, onCopy }: { balance: Balance | null; address: string; onCopy: () => void }) {
  const { colors } = useTheme();
  return <LinearGradient colors={colors.card} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
    style={[shell.panel, styles.balanceCard, { borderColor: colors.ring }]}>
    <View pointerEvents="none" style={[styles.ring, { borderColor: colors.ring }]} />
    <View pointerEvents="none" style={[styles.ring, styles.innerRing, { borderColor: colors.ring }]} />
    <View style={{ gap: 6 }}>
      <Text style={{ color: colors.mutedStrong, fontSize: 13, fontWeight: '600' }}>Total balance</Text>
      <Text accessibilityLabel={balance ? formatAmount(balance.total, 2) + ' KRVN' : 'Balance unavailable'} adjustsFontSizeToFit
        minimumFontScale={0.5} numberOfLines={1} style={[styles.amount, { color: colors.text }]}>
        {balance ? formatAmount(balance.total, 2) : '—'} <Text style={[styles.currency, { color: colors.accent }]}>KRVN</Text>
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
    <Text style={{ color: colors.text, fontWeight: '600', fontSize: 14 }}>{value === undefined ? '—' : formatAmount(value, 2)}</Text>
  </View>;
}

function activityLabels(entry: Entry) {
  const amount = entry.amount;
  const direction = amount === null ? 'Payment' : amount > 0n ? 'Received' : amount < 0n ? 'Sent' : 'Self transfer';
  const status = entry.status === 'unknown' ? 'Unconfirmed' : entry.status[0].toUpperCase() + entry.status.slice(1);
  const icon = amount !== null && amount > 0n ? 'arrowDown' : 'arrowUp';
  const formatted = amount === null ? '' : (amount > 0n ? '+' : amount < 0n ? '−' : '') + formatAmount(amount < 0n ? -amount : amount) + ' KRVN';
  return { direction, status, icon, formatted } as const;
}

function Activity({ entries, loading, error, copy }: {
  entries: Entry[]; loading: boolean; error: string; copy: (value: string, message: string) => Promise<void>;
}) {
  const { colors } = useTheme();
  return <>
    {error !== '' && <Notice>{error}</Notice>}
    {entries.length > 0 ? <View style={[shell.panel, { borderColor: colors.line, backgroundColor: colors.surface }]}>
      {entries.map((entry, index) => {
        const { direction, status, icon, formatted } = activityLabels(entry);
        return <Pressable key={entry.tx_hash} accessibilityRole="button" accessibilityLabel={direction + ', ' + status + '. Copy transaction ID'}
          onPress={() => void copy(entry.tx_hash, 'Transaction ID copied.')}
          style={[shell.row, styles.tx, {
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

function NodeRow({ node, active, first }: { node: NodeStatus; active: boolean; first: boolean }) {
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
    {node.height !== null && <Text style={{ color: colors.muted, fontSize: 12 }}>Block {node.height.toString()}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 19, paddingTop: 10, paddingBottom: 12 },
  networkStatus: { minHeight: 36, gap: 6, borderWidth: 1, borderRadius: 18, paddingHorizontal: 10 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  body: { paddingHorizontal: 19, paddingTop: 10, paddingBottom: 28, gap: 15 },
  section: { marginTop: 6 },
  balanceCard: { padding: 19, gap: 14, borderRadius: 23 },
  ring: { position: 'absolute', width: 186, height: 186, right: -49, top: -84, borderWidth: 1, borderRadius: 93 },
  innerRing: { width: 152, height: 152, top: -67, right: -32, borderRadius: 76 },
  amount: { fontSize: 42, lineHeight: 52, letterSpacing: -2.0, fontWeight: '700', fontVariant: ['tabular-nums'] },
  currency: { fontSize: 15, letterSpacing: 0.6, fontWeight: '700' },
  address: { alignSelf: 'flex-start', gap: 7, borderWidth: 1, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 8, minHeight: 37 },
  breakdown: { gap: 12, paddingTop: 12, borderTopWidth: 1 },
  tabs: { paddingHorizontal: 14, paddingTop: 6, paddingBottom: 4, gap: 8 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 53, gap: 2 },
  tabIcon: { minWidth: 49, height: 29, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  tx: { paddingHorizontal: 13, paddingVertical: 13, gap: 10, minHeight: 64 },
  txIcon: { width: 35, height: 35, alignItems: 'center', justifyContent: 'center', borderRadius: 11 },
  empty: { alignItems: 'center', justifyContent: 'center', paddingVertical: 33, gap: 9 },
  node: { padding: 14, gap: 5 },
});
