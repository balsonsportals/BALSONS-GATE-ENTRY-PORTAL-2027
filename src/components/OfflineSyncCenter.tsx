import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { getOrCreateDeviceId } from '../lib/offlineQueue.ts';
import type { AuthUser, ConflictRecord, OfflineTransaction, PortalStateSnapshot } from '../types.ts';

interface OfflineSyncCenterProps {
  user: AuthUser;
  snapshot: PortalStateSnapshot;
  offlineQueue: OfflineTransaction[];
  isOffline: boolean;
  simulatedOffline: boolean;
  lastRefSyncTime: string | null;
  syncing: boolean;
  onToggleSimulatedOffline: () => void;
  onTriggerSync: () => Promise<void>;
  onClearSyncedLocal: () => void;
  onRefreshState: () => Promise<void>;
}

export function OfflineSyncCenter({
  user,
  snapshot,
  offlineQueue,
  isOffline,
  simulatedOffline,
  lastRefSyncTime,
  syncing,
  onToggleSimulatedOffline,
  onTriggerSync,
  onClearSyncedLocal,
  onRefreshState,
}: OfflineSyncCenterProps) {
  const [resolving, setResolving] = useState<ConflictRecord | null>(null);
  const [resolutionType, setResolutionType] = useState<'KEEP_SERVER' | 'APPLY_OFFLINE' | 'DISMISS'>('KEEP_SERVER');
  const [resolutionNote, setResolutionNote] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isAdmin = user.role === 'ADMIN';
  const pendingCount = offlineQueue.filter((q) => q.sync_status === 'PENDING_SYNC').length;
  const syncedCount = offlineQueue.filter((q) => q.sync_status === 'SYNCED').length;
  const failedCount = offlineQueue.filter((q) => q.sync_status === 'FAILED').length;
  const conflictLocalCount = offlineQueue.filter((q) => q.sync_status === 'CONFLICT_REVIEW').length;

  async function handleResolveSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!resolving) return;
    setBusy(true);
    try {
      await api.resolveConflict(resolving.id, {
        resolution: resolutionType,
        resolutionNote,
      });
      await onRefreshState();
      setMsg(`Conflict ${resolving.id} resolved.`);
      setResolving(null);
      setResolutionNote('');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Conflict resolution failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Connectivity & Device Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            {isOffline ? (
              <WifiOff className="w-5 h-5 text-amber-700" />
            ) : (
              <Wifi className="w-5 h-5 text-emerald-700" />
            )}
            <h2 className="text-lg font-semibold text-slate-900">
              {isOffline ? 'Offline Gate Mode Active' : 'Connected to JTRWF Gate Server'}
            </h2>
          </div>
          <div className="text-xs text-slate-600 font-mono tabular-nums">
            Device ID: {getOrCreateDeviceId()} · Last Ref Cache:{' '}
            {lastRefSyncTime ? new Date(lastRefSyncTime).toLocaleString() : 'Active Session'}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleSimulatedOffline}
            className={`min-h-[42px] px-4 rounded-lg border text-xs font-semibold transition-colors ${
              simulatedOffline
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {simulatedOffline ? 'Disable Offline Test Mode' : 'Simulate Offline Gate Mode'}
          </button>

          <button
            type="button"
            disabled={isOffline || syncing || pendingCount + failedCount === 0}
            onClick={onTriggerSync}
            className="min-h-[42px] px-4 rounded-lg bg-[#00A8E8] hover:bg-[#0284C7] text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Synchronizing…' : `Sync Now (${pendingCount + failedCount})`}</span>
          </button>

          {syncedCount > 0 && (
            <button
              type="button"
              onClick={onClearSyncedLocal}
              className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Synced ({syncedCount})</span>
            </button>
          )}
        </div>
      </div>

      {/* Sync State Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Pending Sync</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">{pendingCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Synced (Idempotent)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">{syncedCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Failed Retries</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#D9232E] mt-1">{failedCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Conflict Review</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#D9232E] mt-1">
            {Math.max(
              conflictLocalCount,
              snapshot.conflicts.filter((c) => c.status === 'PENDING_ADMIN').length
            )}
          </div>
        </div>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800">
          {msg}
        </div>
      )}

      {/* Local Offline Transaction Queue */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">Device Offline Queue</h3>
          <span className="text-xs text-slate-500">Preserves original event time & payload hash</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-4">Local Tx ID</th>
                <th className="py-2.5 px-4">Movement Type</th>
                <th className="py-2.5 px-4">Original Event Time</th>
                <th className="py-2.5 px-4">Device / Operator</th>
                <th className="py-2.5 px-4">Sync State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {offlineQueue.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    No offline transactions queued on this device. Toggle Offline Test Mode above or disconnect network to capture offline movements.
                  </td>
                </tr>
              ) : (
                offlineQueue.map((tx) => (
                  <tr key={tx.local_tx_id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-900">
                      <div>{tx.local_tx_id}</div>
                      <div className="text-[10px] text-slate-400 truncate max-w-[180px]">
                        Hash: {tx.payload_hash.slice(0, 16)}…
                      </div>
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-800">{tx.movement_type}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600">
                      {new Date(tx.original_event_time).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">
                      <div className="font-mono">{tx.device_id}</div>
                      <div>{tx.operator_name}</div>
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          tx.sync_status === 'SYNCED'
                            ? 'text-emerald-700'
                            : tx.sync_status === 'PENDING_SYNC'
                              ? 'text-amber-700'
                              : 'text-[#D9232E]'
                        }`}
                      >
                        {tx.sync_status === 'SYNCED' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : tx.sync_status === 'PENDING_SYNC' ? (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        ) : (
                          <ShieldAlert className="w-3.5 h-3.5" />
                        )}
                        <span>{tx.sync_status}</span>
                      </span>
                      {tx.last_error && <div className="text-[11px] text-red-700 mt-0.5">{tx.last_error}</div>}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Server Conflict Queue (Admin Resolution) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">Synchronization Conflicts</h3>
          <span className="text-xs text-slate-500">
            {isAdmin ? 'Admin conflict resolution queue' : 'Escalated to Admin for resolution'}
          </span>
        </div>
        <div className="divide-y divide-slate-100">
          {snapshot.conflicts.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">No synchronization conflicts recorded.</div>
          ) : (
            snapshot.conflicts.map((cnf) => (
              <div key={cnf.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-slate-900">{cnf.id}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-semibold text-slate-800">{cnf.movementType}</span>
                    <span className="text-slate-400">·</span>
                    <span
                      className={`font-semibold ${
                        cnf.status === 'PENDING_ADMIN' ? 'text-[#D9232E]' : 'text-emerald-700'
                      }`}
                    >
                      {cnf.status}
                    </span>
                  </div>
                  <div className="text-red-800 font-medium">{cnf.reason}</div>
                  <div className="text-slate-500 font-mono">
                    Tx: {cnf.localTxId} · Device: {cnf.deviceId} · Event Time:{' '}
                    {new Date(cnf.originalEventTime).toLocaleString()}
                  </div>
                  {cnf.resolutionNote && (
                    <div className="text-emerald-800">
                      Resolved by {cnf.resolvedBy}: {cnf.resolutionNote}
                    </div>
                  )}
                </div>

                {isAdmin && cnf.status === 'PENDING_ADMIN' && (
                  <button
                    type="button"
                    onClick={() => {
                      setResolving(cnf);
                      setResolutionType('KEEP_SERVER');
                      setResolutionNote('');
                    }}
                    className="min-h-[38px] px-4 rounded-lg bg-[#0B3B44] text-white text-xs font-semibold whitespace-nowrap self-start sm:self-center"
                  >
                    Resolve Conflict
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      {/* Admin Conflict Resolution Modal */}
      {resolving && (
        <div className="fixed inset-0 z-50 bg-black/50 p-4 flex items-center justify-center">
          <form
            onSubmit={handleResolveSubmit}
            className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-lg font-semibold text-slate-900">Resolve Sync Conflict {resolving.id}</h3>
            <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">{resolving.reason}</p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Resolution Decision</label>
              <select
                value={resolutionType}
                onChange={(e) =>
                  setResolutionType(e.target.value as 'KEEP_SERVER' | 'APPLY_OFFLINE' | 'DISMISS')
                }
                className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm bg-white"
              >
                <option value="KEEP_SERVER">Keep Current Server State (Recommended)</option>
                <option value="APPLY_OFFLINE">Record Audited Offline Override Entry</option>
                <option value="DISMISS">Dismiss as Duplicate / Obsolete</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Resolution Audit Note *</label>
              <textarea
                required
                minLength={3}
                rows={3}
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                placeholder="Document Admin verification outcome"
                className="w-full p-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResolving(null)}
                className="h-10 px-4 rounded-lg border border-slate-300 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-10 px-4 rounded-lg bg-[#0B3B44] text-white text-xs font-semibold"
              >
                {busy ? 'Saving…' : 'Confirm Resolution'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
