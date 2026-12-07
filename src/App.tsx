import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  FileBarChart2,
  Home,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  PlusCircle,
  RefreshCw,
  ScrollText,
  Search,
  ShieldAlert,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { AuthGate } from './components/AuthGate.tsx';
import { BalsonsLogo } from './components/BalsonsLogo.tsx';
import { ChallanPrintModal } from './components/ChallanPrintModal.tsx';
import { ChallanWorkspace } from './components/ChallanWorkspace.tsx';
import { OfflineSyncCenter } from './components/OfflineSyncCenter.tsx';
import { OperationsHome, type RegisterPresetFilter } from './components/OperationsHome.tsx';
import { QuickEntryWorkspace } from './components/QuickEntryWorkspace.tsx';
import { RegisterTable } from './components/RegisterTable.tsx';
import { ReportsAndAudit } from './components/ReportsAndAudit.tsx';
import { api, setSessionToken } from './lib/api.ts';
import { useLatencyMonitor } from './lib/latencyMonitor.ts';
import {
  applyOfflineOverlay,
  getOrCreateDeviceId,
  loadCachedSnapshot,
  loadOfflineQueue,
  saveCachedSnapshot,
  saveOfflineQueue,
} from './lib/offlineQueue.ts';
import type {
  AssetChallan,
  AuthUser,
  OfflineTransaction,
  PortalStateSnapshot,
} from './types.ts';

type ActiveSection =
  | 'HOME'
  | 'QUICK_ENTRY'
  | 'REGISTER'
  | 'CHALLANS'
  | 'OFFLINE_SYNC'
  | 'REPORTS';

interface ToastMessage {
  id: number;
  type: 'success' | 'warning' | 'error' | 'offline';
  text: string;
}

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [section, setSection] = useState<ActiveSection>('HOME');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [userMenuOpen, setUserMenuOpen] = useState<boolean>(false);

  const [quickEntryTab, setQuickEntryTab] = useState<'EMPLOYEE' | 'VEHICLE' | 'TOOL_EQUIPMENT'>('EMPLOYEE');
  const [quickChallanNo, setQuickChallanNo] = useState<string | undefined>(undefined);

  // Persisted Register filter & search state across navigation
  const [registerSearch, setRegisterSearch] = useState<string>('');
  const [registerPreset, setRegisterPreset] = useState<RegisterPresetFilter>({ category: 'ALL', status: 'ALL' });
  const [topSearchInput, setTopSearchInput] = useState<string>('');
  const [challanInitialFilter, setChallanInitialFilter] = useState<'ALL' | 'APPROVED'>('ALL');

  const [serverSnapshot, setServerSnapshot] = useState<PortalStateSnapshot | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<OfflineTransaction[]>(() => loadOfflineQueue());
  const [lastRefSyncTime, setLastRefSyncTime] = useState<string | null>(() => loadCachedSnapshot().lastSyncedAt);

  const [browserOffline, setBrowserOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [simulatedOffline, setSimulatedOffline] = useState<boolean>(false);
  const isOffline = browserOffline || simulatedOffline;
  const latency = useLatencyMonitor(Boolean(user), isOffline);

  const [loadingState, setLoadingState] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [printChallan, setPrintChallan] = useState<AssetChallan | null>(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState<boolean>(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const notify = useCallback((type: ToastMessage['type'], text: string) => {
    const id = Date.now();
    setToast({ id, type, text });
    window.setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 4500);
  }, []);

  const fetchPortalState = useCallback(async () => {
    setOfflineQueue(loadOfflineQueue());
    if (isOffline) {
      const cached = loadCachedSnapshot();
      if (cached.snapshot) {
        setServerSnapshot(cached.snapshot);
        setLastRefSyncTime(cached.lastSyncedAt);
      }
      return;
    }
    setLoadingState(true);
    try {
      const snap = await api.getPortalState();
      setServerSnapshot(snap);
      const syncedAt = saveCachedSnapshot(snap);
      setLastRefSyncTime(syncedAt);
    } catch {
      const cached = loadCachedSnapshot();
      if (cached.snapshot) {
        setServerSnapshot(cached.snapshot);
        setLastRefSyncTime(cached.lastSyncedAt);
      }
    } finally {
      setLoadingState(false);
    }
  }, [isOffline]);

  const triggerSync = useCallback(async (includeFailed = true) => {
    if (isOffline || !user) return;
    const currentQueue = loadOfflineQueue();
    const toSend = currentQueue.filter((q) =>
      includeFailed ? q.sync_status === 'PENDING_SYNC' || q.sync_status === 'FAILED' : q.sync_status === 'PENDING_SYNC'
    );
    if (toSend.length === 0) return;

    setSyncing(true);
    try {
      const { results } = await api.syncOfflineBatch(toSend);
      const resultMap = new Map(results.map((r) => [r.local_tx_id, r]));
      const updated = currentQueue.map((item) => {
        const res = resultMap.get(item.local_tx_id);
        if (!res) return item;
        return {
          ...item,
          sync_status: res.sync_status,
          last_error: res.error,
          retry_count: item.retry_count + 1,
        };
      });
      saveOfflineQueue(updated);
      setOfflineQueue(updated);
      await fetchPortalState();
      const conflictHits = results.filter((r) => r.sync_status === 'CONFLICT_REVIEW').length;
      if (conflictHits > 0) {
        notify('warning', `Synced with ${conflictHits} conflict(s) routed to Admin review.`);
      } else {
        notify('success', `Synchronized ${results.length} offline transaction(s).`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync network error.';
      const updated = currentQueue.map((item) =>
        item.sync_status === 'PENDING_SYNC' || item.sync_status === 'FAILED'
          ? { ...item, sync_status: 'FAILED' as const, retry_count: item.retry_count + 1, last_error: msg }
          : item
      );
      saveOfflineQueue(updated);
      setOfflineQueue(updated);
      notify('error', msg);
    } finally {
      setSyncing(false);
    }
  }, [isOffline, user, fetchPortalState, notify]);

  useEffect(() => {
    function handleOnline() {
      setBrowserOffline(false);
    }
    function handleOffline() {
      setBrowserOffline(true);
    }
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (user) {
      fetchPortalState();
    }
  }, [user, fetchPortalState]);

  useEffect(() => {
    if (user && !isOffline) {
      const pending = offlineQueue.some((q) => q.sync_status === 'PENDING_SYNC');
      if (pending && !syncing) {
        triggerSync(false);
      }
    }
  }, [user, isOffline, offlineQueue, syncing, triggerSync]);

  const effectiveSnapshot = useMemo(() => {
    if (!serverSnapshot) return null;
    return applyOfflineOverlay(serverSnapshot, offlineQueue);
  }, [serverSnapshot, offlineQueue]);

  function handleLogout() {
    setSessionToken(null);
    setUser(null);
    setServerSnapshot(null);
    setUserMenuOpen(false);
  }

  function handleClearSyncedLocal() {
    const remaining = loadOfflineQueue().filter((q) => q.sync_status !== 'SYNCED');
    saveOfflineQueue(remaining);
    setOfflineQueue(remaining);
  }

  function handleTopSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    setRegisterSearch(topSearchInput.trim());
    setRegisterPreset({ category: 'ALL', status: 'ALL' });
    setSection('REGISTER');
  }

  if (!user) {
    return <AuthGate onAuthenticated={(u) => setUser(u)} />;
  }

  const pendingSyncCount = offlineQueue.filter(
    (q) => q.sync_status === 'PENDING_SYNC' || q.sync_status === 'FAILED'
  ).length;
  const conflictCount =
    (effectiveSnapshot?.conflicts.filter((c) => c.status === 'PENDING_ADMIN').length || 0) +
    offlineQueue.filter((q) => q.sync_status === 'CONFLICT_REVIEW').length;
  const overdueOrWarningCount =
    (effectiveSnapshot?.movements.filter((m) => m.status === 'OVERDUE' || m.warningStatus !== 'NONE').length || 0) +
    conflictCount;

  const navItems: { id: ActiveSection; label: string; icon: typeof Home; note?: string }[] = [
    { id: 'HOME', label: 'Operations Home', icon: Home },
    { id: 'QUICK_ENTRY', label: 'Quick Entry', icon: PlusCircle },
    { id: 'REGISTER', label: 'Movement Register', icon: ClipboardList },
    { id: 'CHALLANS', label: 'Asset Challans', icon: ScrollText },
    {
      id: 'OFFLINE_SYNC',
      label: 'Offline & Sync',
      icon: RefreshCw,
      note:
        pendingSyncCount > 0
          ? `${pendingSyncCount} pending`
          : conflictCount > 0
            ? `${conflictCount} conflict`
            : undefined,
    },
    { id: 'REPORTS', label: 'Reports & Audit', icon: FileBarChart2 },
  ];

  const sectionTitle = navItems.find((n) => n.id === section)?.label || 'Operations Home';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Collapsible Desktop Deep Teal Sidebar */}
      <aside
        className={`no-print hidden lg:flex lg:flex-col lg:shrink-0 bg-[#0B3B44] text-white min-h-screen sticky top-0 transition-[width] duration-200 ${
          sidebarCollapsed ? 'lg:w-20' : 'lg:w-64'
        }`}
      >
        <div className="px-4 py-4 border-b border-white/10 flex items-center justify-between gap-2">
          <BalsonsLogo variant="dark-bg" compact={sidebarCollapsed} showSubtitle={!sidebarCollapsed} />
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            title={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            className="min-h-[34px] min-w-[34px] rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 transition-colors"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 px-2.5 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                onClick={() => {
                  setSection(item.id);
                  if (item.id === 'QUICK_ENTRY') setQuickChallanNo(undefined);
                }}
                className={`w-full min-h-[44px] px-3 rounded-xl text-sm font-medium flex items-center ${
                  sidebarCollapsed ? 'justify-center' : 'justify-between'
                } transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#008AA8] text-white font-semibold shadow-xs'
                    : 'text-slate-200 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span>{item.label}</span>}
                </span>
                {!sidebarCollapsed && item.note && (
                  <span className="text-[11px] font-mono text-amber-200">{item.note}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/10 space-y-2.5 text-xs">
          {!sidebarCollapsed && (
            <div className="px-1">
              <div className="font-semibold text-white truncate">{user.name}</div>
              <div className="text-sky-200/80 mt-0.5">
                {user.role === 'ADMIN' ? 'Admin' : 'Gate Supervisor'}
              </div>
            </div>
          )}
          <button
            type="button"
            title="Sign Out"
            onClick={handleLogout}
            className="w-full min-h-[40px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!sidebarCollapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 pb-20 lg:pb-0">
        {/* Top Bar with Project Name, Portal Name, Search, Connection Status, Alerts & User Menu */}
        <header className="no-print sticky top-0 z-30 bg-[#0B3B44] lg:bg-white text-white lg:text-slate-900 border-b border-white/10 lg:border-slate-200 px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="lg:hidden">
              <BalsonsLogo variant="dark-bg" compact />
            </div>
            <div className="hidden lg:block min-w-0">
              <div className="text-xs font-semibold text-[#008AA8] whitespace-nowrap">
                JTRWF · BALSONS Gate Portal
              </div>
              <div className="text-sm font-semibold text-slate-900 truncate">{sectionTitle}</div>
            </div>
          </div>

          {/* Search Input (Desktop & Tablet) */}
          <form onSubmit={handleTopSearchSubmit} className="hidden md:flex flex-1 max-w-xs lg:max-w-sm">
            <div className="relative w-full">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={topSearchInput}
                onChange={(e) => setTopSearchInput(e.target.value)}
                placeholder="Search Gate ID, vehicle, challan…"
                className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-300 bg-slate-50 text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#008AA8]"
              />
            </div>
          </form>

          <div className="flex items-center gap-2 shrink-0">
            {/* Persistent Offline / Online Status + Ping RTT Indicator */}
            <button
              type="button"
              onClick={() => setSection('OFFLINE_SYNC')}
              title={
                isOffline
                  ? 'Offline Gate Mode active — click to open Offline & Sync'
                  : latency.unreachable
                    ? 'Ping failed or timed out — click to check connection & sync'
                    : latency.rttMs !== null
                      ? `Online · Ping ${latency.rttMs}ms RTT (checked ${latency.lastCheckedAt ? new Date(latency.lastCheckedAt).toLocaleTimeString() : 'recently'}, 30s interval)`
                      : 'Online · Measuring connection latency…'
              }
              className={`min-h-[36px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border whitespace-nowrap transition-colors ${
                isOffline
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : latency.severity === 'red'
                    ? 'bg-red-50 border-red-300 text-red-900'
                    : latency.severity === 'amber'
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-sky-50/70 border-sky-200 text-[#0B3B44]'
              }`}
            >
              {isOffline ? (
                <WifiOff className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              ) : (
                <Wifi
                  className={`w-3.5 h-3.5 shrink-0 ${
                    latency.severity === 'red'
                      ? 'text-[#D9232E]'
                      : latency.severity === 'amber'
                        ? 'text-amber-700'
                        : 'text-[#008AA8]'
                  }`}
                />
              )}
              <span className="hidden sm:inline">{isOffline ? 'Offline' : 'Online'}</span>
              {pendingSyncCount > 0 && <span className="font-mono">({pendingSyncCount})</span>}
              {!isOffline && (
                <span
                  aria-label={
                    latency.unreachable
                      ? 'Ping unreachable'
                      : latency.rttMs !== null
                        ? `Ping ${latency.rttMs} milliseconds`
                        : 'Ping pending'
                  }
                  className={`inline-flex items-center gap-1 font-mono text-[11px] font-medium tabular-nums border-l pl-1.5 ml-0.5 ${
                    latency.severity === 'red'
                      ? 'border-red-300 text-[#D9232E]'
                      : latency.severity === 'amber'
                        ? 'border-amber-300 text-amber-800'
                        : 'border-sky-200 text-slate-600'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      latency.severity === 'red'
                        ? 'bg-[#D9232E]'
                        : latency.severity === 'amber'
                          ? 'bg-amber-500'
                          : latency.severity === 'good'
                            ? 'bg-emerald-500'
                            : 'bg-slate-400'
                    }`}
                  />
                  <span className="hidden sm:inline opacity-75">ping</span>
                  <span>
                    {latency.unreachable
                      ? 'timeout'
                      : latency.rttMs !== null
                        ? `${latency.rttMs}ms`
                        : '--'}
                  </span>
                </span>
              )}
            </button>

            {/* Alerts Indicator */}
            <button
              type="button"
              onClick={() => {
                setRegisterPreset({ category: 'ALL', status: 'WARNINGS' });
                setSection('REGISTER');
              }}
              title="View Gate Warnings & Overdue Exceptions"
              className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
                overdueOrWarningCount > 0
                  ? 'bg-red-50 border-red-200 text-[#E53935]'
                  : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              <Bell className="w-3.5 h-3.5 shrink-0" />
              <span className="font-mono tabular-nums">{overdueOrWarningCount}</span>
            </button>

            {/* Primary CTA: Quick Entry */}
            <button
              type="button"
              onClick={() => {
                setQuickEntryTab('EMPLOYEE');
                setQuickChallanNo(undefined);
                setSection('QUICK_ENTRY');
              }}
              className="hidden sm:inline-flex min-h-[36px] px-3.5 rounded-lg bg-[#008AA8] hover:bg-[#00738D] text-white text-xs font-semibold items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Quick Entry</span>
            </button>

            {/* User Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setUserMenuOpen((o) => !o)}
                className="min-h-[36px] px-2.5 rounded-lg border border-white/20 lg:border-slate-200 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-white/10 lg:hover:bg-slate-50"
              >
                <span className="hidden xl:inline max-w-[120px] truncate">{user.name}</span>
                <span className="font-semibold lg:text-[#0B3B44]">
                  {user.role === 'ADMIN' ? 'Admin' : 'Supervisor'}
                </span>
                <ChevronDown className="w-3.5 h-3.5 opacity-75" />
              </button>

              {userMenuOpen && (
                <div
                  className="absolute right-0 mt-2 w-56 bg-white text-slate-900 border border-slate-200 rounded-xl shadow-lg p-2 z-50 text-xs space-y-1"
                  onMouseLeave={() => setUserMenuOpen(false)}
                >
                  <div className="px-2.5 py-2 border-b border-slate-100">
                    <div className="font-semibold text-slate-900">{user.name}</div>
                    <div className="text-slate-500">
                      Role: {user.role === 'ADMIN' ? 'Admin' : 'Gate Supervisor'}
                    </div>
                    <div className="font-mono text-[11px] text-slate-400 mt-0.5">
                      {getOrCreateDeviceId()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSection('OFFLINE_SYNC');
                      setUserMenuOpen(false);
                    }}
                    className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-100 font-medium text-slate-700"
                  >
                    Offline Queue & Sync
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-red-50 font-semibold text-[#E53935] flex items-center gap-2"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Global Toast Feedback Banner */}
        {toast && (
          <div className="no-print px-4 sm:px-6 pt-3 max-w-7xl w-full mx-auto">
            <div
              className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs font-medium shadow-xs ${
                toast.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-900'
                  : toast.type === 'warning' || toast.type === 'offline'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <span className="flex items-center gap-2">
                {toast.type === 'error' ? (
                  <ShieldAlert className="w-4 h-4 text-[#E53935] shrink-0" />
                ) : toast.type === 'warning' || toast.type === 'offline' ? (
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                )}
                <span>{toast.text}</span>
              </span>
              <button type="button" onClick={() => setToast(null)} className="opacity-70 hover:opacity-100">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Active Viewport */}
        <main className={`flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto ${printChallan ? 'no-print' : ''}`}>
          {!effectiveSnapshot ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
              {loadingState ? 'Loading JTRWF Gate Operations…' : 'Initializing workspace…'}
            </div>
          ) : section === 'HOME' ? (
            <OperationsHome
              snapshot={effectiveSnapshot}
              offlineQueue={offlineQueue}
              isOffline={isOffline}
              onNavigateQuickEntry={(tab) => {
                setQuickEntryTab(tab);
                setQuickChallanNo(undefined);
                setSection('QUICK_ENTRY');
              }}
              onOpenRegister={(preset) => {
                setRegisterPreset(preset);
                setSection('REGISTER');
              }}
              onOpenChallans={(filter) => {
                setChallanInitialFilter(filter || 'ALL');
                setSection('CHALLANS');
              }}
              onOpenSyncCenter={() => setSection('OFFLINE_SYNC')}
            />
          ) : section === 'QUICK_ENTRY' ? (
            <QuickEntryWorkspace
              user={user}
              snapshot={effectiveSnapshot}
              isOffline={isOffline}
              initialTab={quickEntryTab}
              initialChallanNo={quickChallanNo}
              onRefreshState={fetchPortalState}
              onOpenPrintChallan={(ch) => setPrintChallan(ch)}
              onNotify={notify}
            />
          ) : section === 'REGISTER' ? (
            <RegisterTable
              user={user}
              snapshot={effectiveSnapshot}
              isOffline={isOffline}
              search={registerSearch}
              filter={registerPreset}
              onSearchChange={setRegisterSearch}
              onFilterChange={setRegisterPreset}
              onRefreshState={fetchPortalState}
              onNotify={notify}
            />
          ) : section === 'CHALLANS' ? (
            <ChallanWorkspace
              key={challanInitialFilter}
              user={user}
              snapshot={effectiveSnapshot}
              isOffline={isOffline}
              initialFilter={challanInitialFilter}
              onRefreshState={fetchPortalState}
              onVerifyAtGate={(challanNo) => {
                setQuickEntryTab('TOOL_EQUIPMENT');
                setQuickChallanNo(challanNo);
                setSection('QUICK_ENTRY');
              }}
              onOpenPrintChallan={(ch) => setPrintChallan(ch)}
            />
          ) : section === 'OFFLINE_SYNC' ? (
            <OfflineSyncCenter
              user={user}
              snapshot={effectiveSnapshot}
              offlineQueue={offlineQueue}
              isOffline={isOffline}
              simulatedOffline={simulatedOffline}
              lastRefSyncTime={lastRefSyncTime}
              syncing={syncing}
              onToggleSimulatedOffline={() => setSimulatedOffline((v) => !v)}
              onTriggerSync={() => triggerSync(true)}
              onClearSyncedLocal={handleClearSyncedLocal}
              onRefreshState={fetchPortalState}
            />
          ) : (
            <ReportsAndAudit
              user={user}
              snapshot={effectiveSnapshot}
              offlineQueue={offlineQueue}
              isOffline={isOffline}
              onRefreshState={fetchPortalState}
            />
          )}
        </main>
      </div>

      {/* Mobile More Menu Sheet */}
      {mobileMoreOpen && (
        <div
          className="no-print lg:hidden fixed inset-0 z-50 bg-black/50 flex items-end"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-full bg-white rounded-t-2xl p-4 pb-6 space-y-2 border-t border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-xs font-semibold text-slate-500 px-2 pb-1">More Gate Views</div>
            <button
              type="button"
              onClick={() => {
                setSection('REGISTER');
                setMobileMoreOpen(false);
              }}
              className="w-full min-h-[46px] px-3 rounded-xl text-left text-sm font-medium text-slate-900 hover:bg-slate-100 flex items-center gap-3"
            >
              <ClipboardList className="w-4 h-4 text-[#0B3B44]" />
              <span>Movement Register</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSection('OFFLINE_SYNC');
                setMobileMoreOpen(false);
              }}
              className="w-full min-h-[46px] px-3 rounded-xl text-left text-sm font-medium text-slate-900 hover:bg-slate-100 flex items-center justify-between"
            >
              <span className="flex items-center gap-3">
                <RefreshCw className="w-4 h-4 text-[#0B3B44]" />
                <span>Offline Queue & Sync</span>
              </span>
              {pendingSyncCount > 0 && (
                <span className="text-xs font-mono text-amber-700">{pendingSyncCount} pending</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setSection('REPORTS');
                setMobileMoreOpen(false);
              }}
              className="w-full min-h-[46px] px-3 rounded-xl text-left text-sm font-medium text-slate-900 hover:bg-slate-100 flex items-center gap-3"
            >
              <FileBarChart2 className="w-4 h-4 text-[#0B3B44]" />
              <span>Reports, Audit & Sign-Off</span>
            </button>
          </div>
        </div>
      )}

      {/* Mobile Fixed Bottom Thumb Navigation */}
      <nav className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0B3B44] text-white border-t border-white/10 grid grid-cols-4 h-16">
        <button
          type="button"
          onClick={() => {
            setSection('HOME');
            setMobileMoreOpen(false);
          }}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
            section === 'HOME' ? 'text-[#00A8E8]' : 'text-slate-300'
          }`}
        >
          <Home className="w-5 h-5" />
          <span>Home</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setQuickChallanNo(undefined);
            setSection('QUICK_ENTRY');
            setMobileMoreOpen(false);
          }}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
            section === 'QUICK_ENTRY' ? 'text-[#00A8E8]' : 'text-slate-300'
          }`}
        >
          <PlusCircle className="w-5 h-5" />
          <span>Entry</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setSection('CHALLANS');
            setMobileMoreOpen(false);
          }}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
            section === 'CHALLANS' ? 'text-[#00A8E8]' : 'text-slate-300'
          }`}
        >
          <ScrollText className="w-5 h-5" />
          <span>Challans</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileMoreOpen((v) => !v)}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
            section === 'REGISTER' || section === 'REPORTS' || section === 'OFFLINE_SYNC' || mobileMoreOpen
              ? 'text-[#00A8E8]'
              : 'text-slate-300'
          }`}
        >
          <FileBarChart2 className="w-5 h-5" />
          <span>More</span>
        </button>
      </nav>

      {/* Printable A4 Challan Modal */}
      {printChallan && (
        <ChallanPrintModal
          challan={
            effectiveSnapshot?.challans.find((c) => c.challanNo === printChallan.challanNo) || printChallan
          }
          isOffline={isOffline}
          onClose={() => setPrintChallan(null)}
          onPrinted={fetchPortalState}
        />
      )}
    </div>
  );
}
