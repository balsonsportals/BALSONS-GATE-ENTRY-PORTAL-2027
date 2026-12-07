import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  Gauge,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { pingAppsScriptApi } from '../lib/appsScriptClient.ts';
import {
  getGoogleWorkspaceAccessToken,
  initGoogleWorkspaceAuth,
  signInWithGoogleWorkspace,
} from '../lib/googleAuth.ts';
import { probeGoogleSheetsConnection, type GoogleSheetsProbeResult } from '../lib/googleWorkspace.ts';
import { computePayloadHash, loadCachedSnapshot } from '../lib/offlineQueue.ts';
import type {
  AdminDiagnosticsResponse,
  AuthUser,
  OfflineTransaction,
  PortalStateSnapshot,
} from '../types.ts';

interface SystemDiagnosticsPanelProps {
  user: AuthUser;
  snapshot: PortalStateSnapshot;
  offlineQueue: OfflineTransaction[];
  isOffline: boolean;
  onRefreshState: () => Promise<void>;
}

interface EndpointMetric {
  label: string;
  endpoint: string;
  ok: boolean;
  latencyMs: number;
  detail: string;
  error?: string;
}

interface CacheIntegrityReport {
  hasCache: boolean;
  lastSyncedAt: string | null;
  cacheAgeSeconds: number | null;
  clockDriftMs: number;
  cachedDigest: string | null;
  serverDigest: string;
  digestMatch: boolean;
  counts: {
    label: string;
    cached: number;
    server: number;
    delta: number;
  }[];
  missingMovementIds: string[];
  extraCachedMovementIds: string[];
  pendingOfflineCount: number;
}

interface DiagnosticsReport {
  ranAt: string;
  endpoints: EndpointMetric[];
  serverDiag: AdminDiagnosticsResponse | null;
  sheetsProbe: GoogleSheetsProbeResult | null;
  sheetsAuthMissing: boolean;
  appsScriptProbe: { configured: boolean; ok: boolean; latencyMs?: number; detail: string };
  cacheIntegrity: CacheIntegrityReport | null;
}

export function SystemDiagnosticsPanel({
  user,
  snapshot,
  offlineQueue,
  isOffline,
  onRefreshState,
}: SystemDiagnosticsPanelProps) {
  const [googleToken, setGoogleToken] = useState<string | null>(() => getGoogleWorkspaceAccessToken());
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<DiagnosticsReport | null>(null);

  useEffect(() => {
    const unsub = initGoogleWorkspaceAuth(
      (gUser, token) => {
        setGoogleToken(token);
        setGoogleEmail(gUser.email || gUser.displayName || 'Connected Google Account');
      },
      () => {
        setGoogleToken(null);
        setGoogleEmail(null);
      }
    );
    return () => unsub();
  }, []);

  if (user.role !== 'ADMIN') {
    return (
      <div className="bg-red-50 border border-red-200 rounded-xl p-6 text-sm text-red-900 flex items-center gap-3">
        <ShieldAlert className="w-5 h-5 text-[#D9232E] shrink-0" />
        <span>Access Restricted: System Diagnostics is available only to the Admin role.</span>
      </div>
    );
  }

  async function handleGoogleSignIn() {
    setAuthBusy(true);
    setErrorMsg(null);
    try {
      const res = await signInWithGoogleWorkspace();
      setGoogleToken(res.accessToken);
      setGoogleEmail(res.user.email || res.user.displayName || 'Connected Google Account');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google Workspace authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function runDiagnostics(refreshCacheFirst = false) {
    setRunning(true);
    setErrorMsg(null);
    try {
      if (refreshCacheFirst && !isOffline) {
        await onRefreshState();
      }

      const endpoints: EndpointMetric[] = [];
      let serverDiag: AdminDiagnosticsResponse | null = null;
      let liveState: PortalStateSnapshot | null = null;

      // 1. /api/health timing
      const tHealth = performance.now();
      try {
        const h = await api.healthCheck();
        endpoints.push({
          label: 'Server Health Check',
          endpoint: 'GET /api/health',
          ok: h.ok,
          latencyMs: Math.round(performance.now() - tHealth),
          detail: `Server clock ${new Date(h.time).toLocaleTimeString()}`,
        });
      } catch (err) {
        endpoints.push({
          label: 'Server Health Check',
          endpoint: 'GET /api/health',
          ok: false,
          latencyMs: Math.round(performance.now() - tHealth),
          detail: 'Unreachable',
          error: err instanceof Error ? err.message : 'Failed',
        });
      }

      // 2. /api/auth/me timing
      const tAuth = performance.now();
      try {
        const me = await api.verifySession();
        endpoints.push({
          label: 'Admin Session Verification',
          endpoint: 'GET /api/auth/me',
          ok: me.user.role === 'ADMIN',
          latencyMs: Math.round(performance.now() - tAuth),
          detail: `${me.user.name} (${me.user.role})`,
        });
      } catch (err) {
        endpoints.push({
          label: 'Admin Session Verification',
          endpoint: 'GET /api/auth/me',
          ok: false,
          latencyMs: Math.round(performance.now() - tAuth),
          detail: 'Verification error',
          error: err instanceof Error ? err.message : 'Failed',
        });
      }

      // 3. /api/portal/state timing + payload size
      const tState = performance.now();
      try {
        liveState = await api.getPortalState();
        const bytes = new TextEncoder().encode(JSON.stringify(liveState)).length;
        endpoints.push({
          label: 'Full Register Data Latency',
          endpoint: 'GET /api/portal/state',
          ok: true,
          latencyMs: Math.round(performance.now() - tState),
          detail: `${(bytes / 1024).toFixed(1)} KB · ${liveState.movements.length} movements`,
        });
      } catch (err) {
        endpoints.push({
          label: 'Full Register Data Latency',
          endpoint: 'GET /api/portal/state',
          ok: false,
          latencyMs: Math.round(performance.now() - tState),
          detail: 'Fetch failed',
          error: err instanceof Error ? err.message : 'Failed',
        });
      }

      // 4. /api/admin/diagnostics timing + server digest
      const tDiag = performance.now();
      try {
        serverDiag = await api.getAdminDiagnostics();
        const rtt = Math.round(performance.now() - tDiag);
        const networkMs = Math.max(0, Math.round(rtt - serverDiag.serverProcessingMs));
        endpoints.push({
          label: 'Admin Diagnostics & Digest',
          endpoint: 'GET /api/admin/diagnostics',
          ok: true,
          latencyMs: rtt,
          detail: `Server ${serverDiag.serverProcessingMs} ms · Network ~${networkMs} ms`,
        });
      } catch (err) {
        endpoints.push({
          label: 'Admin Diagnostics & Digest',
          endpoint: 'GET /api/admin/diagnostics',
          ok: false,
          latencyMs: Math.round(performance.now() - tDiag),
          detail: 'Diagnostics endpoint failed',
          error: err instanceof Error ? err.message : 'Failed',
        });
      }

      // 5. Real-time Google Sheets API probe
      const activeToken = getGoogleWorkspaceAccessToken() || googleToken;
      let sheetsProbe: GoogleSheetsProbeResult | null = null;
      const sheetsAuthMissing = !activeToken;
      if (activeToken) {
        sheetsProbe = await probeGoogleSheetsConnection(
          activeToken,
          serverDiag?.workspaceLinks.googleSpreadsheetId || snapshot.config.googleSpreadsheetId
        );
        endpoints.push({
          label: 'Google Sheets API v4',
          endpoint: sheetsProbe.spreadsheetLinked ? 'GET sheets.googleapis.com/v4' : 'GET drive.googleapis.com/v3',
          ok: sheetsProbe.connected,
          latencyMs: sheetsProbe.latencyMs,
          detail: sheetsProbe.spreadsheetLinked
            ? `${sheetsProbe.spreadsheetTitle || 'Sheet'} (${6 - sheetsProbe.missingTabs.length}/6 tabs)`
            : 'OAuth reachable · No Spreadsheet linked',
          error: sheetsProbe.error,
        });
      }

      // 6. Optional Apps Script Web App ping
      const appsUrl = serverDiag?.workspaceLinks.appsScriptWebAppUrl || snapshot.config.appsScriptWebAppUrl;
      let appsScriptProbe: DiagnosticsReport['appsScriptProbe'] = {
        configured: false,
        ok: false,
        detail: 'Not configured',
      };
      if (appsUrl) {
        const tApps = performance.now();
        try {
          const ping = await pingAppsScriptApi(appsUrl);
          const ms = Math.round(performance.now() - tApps);
          appsScriptProbe = {
            configured: true,
            ok: ping.ok,
            latencyMs: ms,
            detail: `${ping.service} (${ms} ms)`,
          };
          endpoints.push({
            label: 'Apps Script Web App',
            endpoint: 'GET /exec?action=health',
            ok: ping.ok,
            latencyMs: ms,
            detail: ping.service,
          });
        } catch (err) {
          const ms = Math.round(performance.now() - tApps);
          appsScriptProbe = {
            configured: true,
            ok: false,
            latencyMs: ms,
            detail: err instanceof Error ? err.message : 'Unreachable',
          };
          endpoints.push({
            label: 'Apps Script Web App',
            endpoint: 'GET /exec?action=health',
            ok: false,
            latencyMs: ms,
            detail: 'Connection failed',
            error: appsScriptProbe.detail,
          });
        }
      }

      // 7. Cached Snapshot Integrity vs Live Server State
      let cacheIntegrity: CacheIntegrityReport | null = null;
      if (liveState && serverDiag) {
        const cached = loadCachedSnapshot();
        const serverDigest = serverDiag.stateDigest;
        const pendingOfflineCount = offlineQueue.filter(
          (q) => q.sync_status === 'PENDING_SYNC' || q.sync_status === 'FAILED'
        ).length;

        if (!cached.snapshot) {
          cacheIntegrity = {
            hasCache: false,
            lastSyncedAt: cached.lastSyncedAt,
            cacheAgeSeconds: null,
            clockDriftMs: Math.abs(Date.now() - new Date(serverDiag.serverTime).getTime()),
            cachedDigest: null,
            serverDigest,
            digestMatch: false,
            counts: [
              { label: 'Employees', cached: 0, server: liveState.employees.length, delta: liveState.employees.length },
              { label: 'Asset Challans', cached: 0, server: liveState.challans.length, delta: liveState.challans.length },
              { label: 'Gate Movements', cached: 0, server: liveState.movements.length, delta: liveState.movements.length },
              { label: 'Conflicts', cached: 0, server: liveState.conflicts.length, delta: liveState.conflicts.length },
              { label: 'Audit Logs', cached: 0, server: liveState.auditLogs.length, delta: liveState.auditLogs.length },
            ],
            missingMovementIds: liveState.movements.map((m) => m.id),
            extraCachedMovementIds: [],
            pendingOfflineCount,
          };
        } else {
          const cachedCanonical = {
            employees: cached.snapshot.employees,
            challans: cached.snapshot.challans,
            movements: cached.snapshot.movements,
            conflicts: cached.snapshot.conflicts,
            config: cached.snapshot.config,
            signOffs: cached.snapshot.signOffs,
          };
          const cachedDigest = await computePayloadHash(cachedCanonical);
          const serverMovIds = new Set(liveState.movements.map((m) => m.id));
          const cachedMovIds = new Set(cached.snapshot.movements.map((m) => m.id));
          const missingMovementIds = liveState.movements
            .filter((m) => !cachedMovIds.has(m.id))
            .map((m) => m.id);
          const extraCachedMovementIds = cached.snapshot.movements
            .filter((m) => !serverMovIds.has(m.id))
            .map((m) => m.id);
          const cacheAgeSeconds = cached.lastSyncedAt
            ? Math.max(0, Math.round((Date.now() - new Date(cached.lastSyncedAt).getTime()) / 1000))
            : null;

          cacheIntegrity = {
            hasCache: true,
            lastSyncedAt: cached.lastSyncedAt,
            cacheAgeSeconds,
            clockDriftMs: Math.abs(Date.now() - new Date(serverDiag.serverTime).getTime()),
            cachedDigest,
            serverDigest,
            digestMatch: cachedDigest === serverDigest,
            counts: [
              {
                label: 'Employees',
                cached: cached.snapshot.employees.length,
                server: liveState.employees.length,
                delta: liveState.employees.length - cached.snapshot.employees.length,
              },
              {
                label: 'Asset Challans',
                cached: cached.snapshot.challans.length,
                server: liveState.challans.length,
                delta: liveState.challans.length - cached.snapshot.challans.length,
              },
              {
                label: 'Gate Movements',
                cached: cached.snapshot.movements.length,
                server: liveState.movements.length,
                delta: liveState.movements.length - cached.snapshot.movements.length,
              },
              {
                label: 'Conflicts',
                cached: cached.snapshot.conflicts.length,
                server: liveState.conflicts.length,
                delta: liveState.conflicts.length - cached.snapshot.conflicts.length,
              },
              {
                label: 'Audit Logs',
                cached: cached.snapshot.auditLogs.length,
                server: liveState.auditLogs.length,
                delta: liveState.auditLogs.length - cached.snapshot.auditLogs.length,
              },
            ],
            missingMovementIds,
            extraCachedMovementIds,
            pendingOfflineCount,
          };
        }
      }

      setReport({
        ranAt: new Date().toISOString(),
        endpoints,
        serverDiag,
        sheetsProbe,
        sheetsAuthMissing,
        appsScriptProbe,
        cacheIntegrity,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Diagnostics run failed.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header & Primary Action */}
      <section className="bg-white border border-slate-200 rounded-2xl shadow-xs p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#008AA8]">
            <ShieldCheck className="w-4 h-4" />
            <span>Admin-Only Operational Verification</span>
          </div>
          <h2 className="text-lg font-semibold text-slate-900">System Diagnostics &amp; Integrity Monitor</h2>
          <p className="text-xs text-slate-600">
            Tests live Google Sheets API connectivity, measures API &amp; data payload latency, and validates browser cache SHA-256 integrity against server state.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {!googleToken && (
            <button
              type="button"
              disabled={authBusy || isOffline}
              onClick={handleGoogleSignIn}
              className="min-h-[42px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50"
            >
              <span>{authBusy ? 'Connecting Google…' : 'Sign in with Google'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={running || isOffline}
            onClick={() => runDiagnostics(false)}
            className="min-h-[42px] px-4 rounded-lg bg-[#0B3B44] hover:bg-[#072930] text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50"
          >
            <Activity className="w-4 h-4" />
            <span>{running ? 'Running Diagnostics…' : 'Run Full Diagnostics'}</span>
          </button>
          <button
            type="button"
            disabled={running || isOffline}
            onClick={() => runDiagnostics(true)}
            className="min-h-[42px] px-4 rounded-lg bg-[#008AA8] hover:bg-[#00738D] text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${running ? 'animate-spin' : ''}`} />
            <span>Refresh Cache &amp; Re-Verify</span>
          </button>
        </div>
      </section>

      {isOffline && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
          <span>
            Offline Gate Mode is active. Disable Offline Mode in Offline &amp; Sync or reconnect to run live server and Google Sheets probes.
          </span>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 flex items-center gap-2.5">
          <ShieldAlert className="w-4 h-4 shrink-0 text-[#D9232E]" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!report ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center space-y-2">
          <Gauge className="w-8 h-8 text-[#008AA8] mx-auto" />
          <div className="text-sm font-semibold text-slate-900">Ready to run live system diagnostics</div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Click <strong>Run Full Diagnostics</strong> above to measure live API round-trip latency, test Google Sheets connectivity, and compare local cache checksums against the server database.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Summary KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Google Sheets Connectivity</div>
              <div
                className={`text-base font-bold mt-1 flex items-center gap-1.5 ${
                  report.sheetsAuthMissing
                    ? 'text-amber-700'
                    : report.sheetsProbe?.connected
                      ? 'text-emerald-700'
                      : 'text-[#D9232E]'
                }`}
              >
                {report.sheetsAuthMissing ? (
                  <>
                    <AlertTriangle className="w-4 h-4" />
                    <span>Google Sign-In Needed</span>
                  </>
                ) : report.sheetsProbe?.connected ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Connected ({report.sheetsProbe.latencyMs} ms)</span>
                  </>
                ) : (
                  <>
                    <ShieldAlert className="w-4 h-4" />
                    <span>Error</span>
                  </>
                )}
              </div>
              <div className="text-[11px] text-slate-500 font-mono mt-1 truncate">
                {googleEmail || 'In-memory OAuth disconnected'}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Register Data Latency</div>
              <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-1">
                {report.endpoints.find((e) => e.endpoint === 'GET /api/portal/state')?.latencyMs ?? '—'} ms
              </div>
              <div className="text-[11px] text-slate-500 font-mono mt-1">
                {report.endpoints.find((e) => e.endpoint === 'GET /api/portal/state')?.detail || '—'}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Cache Snapshot Integrity</div>
              <div
                className={`text-base font-bold mt-1 flex items-center gap-1.5 ${
                  report.cacheIntegrity?.digestMatch ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {report.cacheIntegrity?.digestMatch ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>SHA-256 Verified</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-4 h-4" />
                    <span>{report.cacheIntegrity?.hasCache ? 'Cache Drift Detected' : 'No Local Cache'}</span>
                  </>
                )}
              </div>
              <div className="text-[11px] text-slate-500 font-mono mt-1">
                {report.cacheIntegrity?.cacheAgeSeconds !== null && report.cacheIntegrity?.cacheAgeSeconds !== undefined
                  ? `Cached ${report.cacheIntegrity.cacheAgeSeconds}s ago`
                  : 'Refresh cache to synchronize'}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Server Engine Timing</div>
              <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-1">
                {report.serverDiag ? `${report.serverDiag.serverProcessingMs} ms` : '—'}
              </div>
              <div className="text-[11px] text-slate-500 font-mono mt-1">
                {report.serverDiag
                  ? `Fixed Daily: ${report.serverDiag.sequenceHealth.fixedDailyCompliant ? 'OK' : 'Violation'}`
                  : 'Unavailable'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* 1. API Response Times Table */}
            <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Gauge className="w-4 h-4 text-[#008AA8]" />
                  <h3 className="text-sm font-semibold text-slate-900">API Response Times &amp; Latency</h3>
                </div>
                <span className="text-[11px] font-mono text-slate-500">
                  Measured {new Date(report.ranAt).toLocaleTimeString()}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-4">Check</th>
                      <th className="py-2.5 px-4">Endpoint</th>
                      <th className="py-2.5 px-4 text-right">Latency</th>
                      <th className="py-2.5 px-4">Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.endpoints.map((ep) => (
                      <tr key={ep.endpoint} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-medium text-slate-900">{ep.label}</td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600">{ep.endpoint}</td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono font-semibold tabular-nums ${
                            !ep.ok
                              ? 'text-[#D9232E]'
                              : ep.latencyMs <= 250
                                ? 'text-emerald-700'
                                : ep.latencyMs <= 800
                                  ? 'text-amber-700'
                                  : 'text-[#D9232E]'
                          }`}
                        >
                          {ep.latencyMs} ms
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">
                          <div>{ep.detail}</div>
                          {ep.error && <div className="text-[11px] text-[#D9232E]">{ep.error}</div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 2. Google Sheets & Apps Script Probe Card */}
            <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                <FileSpreadsheet className="w-4 h-4 text-[#008AA8]" />
                <h3 className="text-sm font-semibold text-slate-900">Google Sheets &amp; Apps Script Probe</h3>
              </div>

              {report.sheetsAuthMissing ? (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
                  <div className="font-semibold">Google Workspace token not present in memory</div>
                  <p>
                    Click <strong>Sign in with Google</strong> above to test live Sheets API v4 latency and verify the 6 Gate register tabs.
                  </p>
                </div>
              ) : report.sheetsProbe ? (
                <div className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600">API Status</span>
                    <span
                      className={`font-semibold ${
                        report.sheetsProbe.connected ? 'text-emerald-700' : 'text-[#D9232E]'
                      }`}
                    >
                      {report.sheetsProbe.connected ? 'Reachable' : 'Failed'} ({report.sheetsProbe.latencyMs} ms)
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600">Linked Sheet</span>
                    <span className="font-mono text-slate-900 truncate max-w-[220px]">
                      {report.sheetsProbe.spreadsheetLinked
                        ? report.sheetsProbe.spreadsheetTitle || 'Linked'
                        : 'None linked'}
                    </span>
                  </div>
                  {report.sheetsProbe.spreadsheetLinked && (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-600">Register Tabs Present</span>
                        <span className="font-mono font-semibold text-slate-900">
                          {6 - report.sheetsProbe.missingTabs.length} / 6 required
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-600">Movements Sheet Rows</span>
                        <span className="font-mono text-slate-900">
                          {report.sheetsProbe.sampleMovementsRows ?? 'Missing tab'}
                        </span>
                      </div>
                      {report.sheetsProbe.missingTabs.length > 0 && (
                        <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-mono text-[11px]">
                          Missing tabs: {report.sheetsProbe.missingTabs.join(', ')}
                        </div>
                      )}
                    </>
                  )}
                  {report.sheetsProbe.error && (
                    <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-900">
                      {report.sheetsProbe.error}
                    </div>
                  )}
                </div>
              ) : null}

              <div className="pt-3 border-t border-slate-100 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Apps Script Web App</span>
                  <span
                    className={`font-semibold ${
                      !report.appsScriptProbe.configured
                        ? 'text-slate-500'
                        : report.appsScriptProbe.ok
                          ? 'text-emerald-700'
                          : 'text-[#D9232E]'
                    }`}
                  >
                    {report.appsScriptProbe.configured
                      ? report.appsScriptProbe.ok
                        ? `Healthy (${report.appsScriptProbe.latencyMs} ms)`
                        : 'Failed'
                      : 'Not Configured'}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-slate-500 break-all">
                  {report.appsScriptProbe.detail}
                </div>
              </div>
            </section>
          </div>

          {/* 3. Cached Snapshot Integrity vs Server State */}
          {report.cacheIntegrity && (
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Database className="w-4 h-4 text-[#008AA8]" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Cached Snapshot Integrity vs. Live Server State
                  </h3>
                </div>
                <span
                  className={`text-xs font-semibold ${
                    report.cacheIntegrity.digestMatch ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {report.cacheIntegrity.digestMatch
                    ? 'Exact SHA-256 Match'
                    : report.cacheIntegrity.hasCache
                      ? 'Cache Out of Sync — Refresh Recommended'
                      : 'No Cached Snapshot Found'}
                </span>
              </div>

              <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-5 space-y-2.5 text-xs">
                  <div>
                    <div className="text-slate-500">Server State SHA-256 Digest</div>
                    <div className="font-mono text-[11px] text-slate-900 break-all mt-0.5 bg-slate-50 p-2 rounded border border-slate-200">
                      {report.cacheIntegrity.serverDigest}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Cached Snapshot SHA-256 Digest</div>
                    <div className="font-mono text-[11px] text-slate-900 break-all mt-0.5 bg-slate-50 p-2 rounded border border-slate-200">
                      {report.cacheIntegrity.cachedDigest || 'No browser cache stored'}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div>
                      <div className="text-slate-500">Client/Server Clock Drift</div>
                      <div className="font-mono font-semibold text-slate-900 mt-0.5">
                        {report.cacheIntegrity.clockDriftMs} ms
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Pending Local Offline Queue</div>
                      <div className="font-mono font-semibold text-slate-900 mt-0.5">
                        {report.cacheIntegrity.pendingOfflineCount} item(s)
                      </div>
                    </div>
                  </div>
                  {report.cacheIntegrity.missingMovementIds.length > 0 && (
                    <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-mono text-[11px]">
                      Server movements missing in cache: {report.cacheIntegrity.missingMovementIds.join(', ')}
                    </div>
                  )}
                </div>

                <div className="lg:col-span-7 overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <th className="py-2 px-3.5">Register Entity</th>
                        <th className="py-2 px-3.5 text-right">Cached</th>
                        <th className="py-2 px-3.5 text-right">Live Server</th>
                        <th className="py-2 px-3.5 text-right">Delta</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.cacheIntegrity.counts.map((row) => (
                        <tr key={row.label}>
                          <td className="py-2 px-3.5 font-medium text-slate-900">{row.label}</td>
                          <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-700">
                            {row.cached}
                          </td>
                          <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-900 font-semibold">
                            {row.server}
                          </td>
                          <td
                            className={`py-2 px-3.5 text-right font-mono tabular-nums font-semibold ${
                              row.delta === 0 ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {row.delta === 0 ? '0' : row.delta > 0 ? `+${row.delta}` : row.delta}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {/* 4. Database Sequence & Rule Health */}
          {report.serverDiag && (
            <section className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-100 mb-3">
                <Server className="w-4 h-4 text-[#008AA8]" />
                <h3 className="text-sm font-semibold text-slate-900">Server Store &amp; Rule Integrity</h3>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-xs">
                <div>
                  <div className="text-slate-500">Next Movement Seq</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    #{report.serverDiag.sequenceHealth.nextMovementSeq}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Next Challan Seq</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    #{report.serverDiag.sequenceHealth.nextChallanSeq}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Idempotent Sync Keys</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    {report.serverDiag.counts.processedLocalTx} tracked
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Unresolved Conflicts</div>
                  <div
                    className={`font-mono font-semibold mt-0.5 ${
                      report.serverDiag.counts.pendingConflicts > 0 ? 'text-[#D9232E]' : 'text-emerald-700'
                    }`}
                  >
                    {report.serverDiag.counts.pendingConflicts} pending
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Session Secret Env</div>
                  <div
                    className={`font-mono font-semibold mt-0.5 ${
                      report.serverDiag.environment?.hasPersistentSessionSecret
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {report.serverDiag.environment?.hasPersistentSessionSecret ? 'Persistent' : 'Ephemeral'}
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
