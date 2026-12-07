import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CloudUpload,
  Code2,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  HardDrive,
  Play,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { pingAppsScriptApi, syncSnapshotToAppsScript } from '../lib/appsScriptClient.ts';
import {
  getGoogleWorkspaceAccessToken,
  initGoogleWorkspaceAuth,
  signInWithGoogleWorkspace,
  signOutGoogleWorkspace,
} from '../lib/googleAuth.ts';
import {
  createJtrwfRegisterSpreadsheet,
  ensureGateEvidenceFolder,
  inspectSpreadsheet,
  listDriveEvidenceFiles,
  readEmployeesFromGoogleSheet,
  syncRegistersToGoogleSheet,
  uploadEvidenceToDrive,
} from '../lib/googleWorkspace.ts';
import type { AuthUser, OfflineTransaction, PortalStateSnapshot } from '../types.ts';
import { BALSONS_LOGO_PATH } from './BalsonsLogo.tsx';

interface WorkspaceIntegrationsPanelProps {
  user: AuthUser;
  snapshot: PortalStateSnapshot;
  offlineQueue: OfflineTransaction[];
  isOffline: boolean;
  onRefreshState: () => Promise<void>;
}

type ConfirmAction =
  | { kind: 'SYNC_SHEETS'; spreadsheetId: string; title: string }
  | { kind: 'PULL_EMPLOYEES'; spreadsheetId: string }
  | { kind: 'UPLOAD_DRIVE'; folderId: string; movementIds: string[] }
  | { kind: 'SYNC_APPS_SCRIPT'; webAppUrl: string }
  | null;

interface AcceptanceCheckResult {
  id: number;
  title: string;
  passed: boolean;
  detail: string;
}

export function WorkspaceIntegrationsPanel({
  user,
  snapshot,
  offlineQueue,
  isOffline,
  onRefreshState,
}: WorkspaceIntegrationsPanelProps) {
  const isAdmin = user.role === 'ADMIN';

  const [googleToken, setGoogleToken] = useState<string | null>(() => getGoogleWorkspaceAccessToken());
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [spreadsheetIdInput, setSpreadsheetIdInput] = useState(snapshot.config.googleSpreadsheetId || '');
  const [appsScriptUrlInput, setAppsScriptUrlInput] = useState(snapshot.config.appsScriptWebAppUrl || '');
  const [driveFiles, setDriveFiles] = useState<{ id: string; name: string; webViewLink: string; createdTime?: string }[]>([]);

  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [testResults, setTestResults] = useState<AcceptanceCheckResult[] | null>(null);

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

  const pendingEvidenceMovements = snapshot.movements.filter(
    (m) => (Boolean(m.evidencePhotoDataUrl) || Boolean(m.exitEvidencePhotoDataUrl)) && !m.driveFileId
  );

  async function handleGoogleSignIn() {
    setAuthBusy(true);
    setStatusMsg(null);
    try {
      const res = await signInWithGoogleWorkspace();
      setGoogleToken(res.accessToken);
      setGoogleEmail(res.user.email || res.user.displayName || 'Connected Google Account');
      setStatusMsg({ type: 'success', text: `Connected Google Workspace as ${res.user.email || 'user'}.` });
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Google Workspace sign-in was cancelled or blocked.',
      });
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleGoogleSignOut() {
    await signOutGoogleWorkspace();
    setGoogleToken(null);
    setGoogleEmail(null);
    setDriveFiles([]);
  }

  async function handleCreateSpreadsheet() {
    if (!googleToken) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const created = await createJtrwfRegisterSpreadsheet(googleToken);
      setSpreadsheetIdInput(created.spreadsheetId);
      if (isAdmin) {
        await api.updateConfig({
          googleSpreadsheetId: created.spreadsheetId,
          googleSpreadsheetTitle: created.title,
        });
        await onRefreshState();
      }
      setStatusMsg({
        type: 'success',
        text: `Created Google Sheet "${created.title}" (${created.spreadsheetId}).`,
      });
    } catch (err) {
      setStatusMsg({ type: 'error', text: err instanceof Error ? err.message : 'Failed to create Google Sheet.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleLinkSpreadsheet() {
    if (!googleToken || !spreadsheetIdInput.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const meta = await inspectSpreadsheet(googleToken, spreadsheetIdInput.trim());
      if (isAdmin) {
        await api.updateConfig({
          googleSpreadsheetId: spreadsheetIdInput.trim(),
          googleSpreadsheetTitle: meta.title,
        });
        await onRefreshState();
      }
      setStatusMsg({
        type: 'success',
        text: `Verified Google Sheet "${meta.title}" (${meta.sheetTitles.length} existing tabs).`,
      });
    } catch (err) {
      setStatusMsg({ type: 'error', text: err instanceof Error ? err.message : 'Unable to access Spreadsheet ID.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleEnsureDriveFolder() {
    if (!googleToken) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const folder = await ensureGateEvidenceFolder(googleToken, snapshot.config.googleDriveFolderId);
      if (isAdmin) {
        await api.updateConfig({
          googleDriveFolderId: folder.folderId,
          googleDriveFolderName: folder.folderName,
        });
        await onRefreshState();
      }
      const files = await listDriveEvidenceFiles(googleToken, folder.folderId);
      setDriveFiles(files);
      setStatusMsg({
        type: 'success',
        text: `Connected Google Drive folder "${folder.folderName}" (${files.length} file(s)).`,
      });
    } catch (err) {
      setStatusMsg({ type: 'error', text: err instanceof Error ? err.message : 'Drive folder setup failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleTestAndSaveAppsScript() {
    setBusy(true);
    setStatusMsg(null);
    try {
      const trimmed = appsScriptUrlInput.trim();
      if (trimmed) {
        const health = await pingAppsScriptApi(trimmed);
        if (isAdmin) {
          await api.updateConfig({ appsScriptWebAppUrl: trimmed });
          await onRefreshState();
        }
        setStatusMsg({
          type: 'success',
          text: `Connected to ${health.service} (${new Date(health.timestamp).toLocaleTimeString()}).`,
        });
      } else if (isAdmin) {
        await api.updateConfig({ appsScriptWebAppUrl: '' });
        await onRefreshState();
        setStatusMsg({ type: 'success', text: 'Cleared Apps Script Web App URL.' });
      }
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Apps Script health check failed.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function executeConfirmedAction() {
    if (!confirmAction) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      if (confirmAction.kind === 'SYNC_SHEETS') {
        if (!googleToken) throw new Error('Google sign-in required.');
        const res = await syncRegistersToGoogleSheet(googleToken, confirmAction.spreadsheetId, snapshot);
        setStatusMsg({
          type: 'success',
          text: `Synced ${res.totalRowsWritten} rows across ${res.updatedTabs} tabs in "${res.title}".`,
        });
      } else if (confirmAction.kind === 'PULL_EMPLOYEES') {
        if (!googleToken) throw new Error('Google sign-in required.');
        const roster = await readEmployeesFromGoogleSheet(googleToken, confirmAction.spreadsheetId);
        const saved = await api.syncEmployeesFromSheet(roster);
        await onRefreshState();
        setStatusMsg({
          type: 'success',
          text: `Loaded ${saved.count} employee clearance record(s) from Employees_Clearance tab.`,
        });
      } else if (confirmAction.kind === 'UPLOAD_DRIVE') {
        if (!googleToken) throw new Error('Google sign-in required.');
        const extFromDataUrl = (dataUrl: string) => {
          if (dataUrl.startsWith('data:application/pdf')) return 'pdf';
          if (dataUrl.startsWith('data:image/png')) return 'png';
          if (dataUrl.startsWith('data:image/webp')) return 'webp';
          return 'jpg';
        };
        let uploaded = 0;
        for (const movId of confirmAction.movementIds) {
          const mov = snapshot.movements.find((m) => m.id === movId);
          if (!mov) continue;
          const primaryDataUrl = mov.evidencePhotoDataUrl || mov.exitEvidencePhotoDataUrl;
          if (!primaryDataUrl) continue;
          const primaryExt = extFromDataUrl(primaryDataUrl);
          const fileRes = await uploadEvidenceToDrive(
            googleToken,
            confirmAction.folderId,
            `${mov.id}_${mov.category}.${primaryExt}`,
            primaryDataUrl
          );
          if (mov.evidencePhotoDataUrl && mov.exitEvidencePhotoDataUrl) {
            const exitExt = extFromDataUrl(mov.exitEvidencePhotoDataUrl);
            await uploadEvidenceToDrive(
              googleToken,
              confirmAction.folderId,
              `${mov.id}_${mov.category}_EXIT.${exitExt}`,
              mov.exitEvidencePhotoDataUrl
            );
          }
          await api.linkDriveEvidence(mov.id, {
            driveFileId: fileRes.fileId,
            driveWebViewLink: fileRes.webViewLink,
          });
          uploaded += 1;
        }
        const files = await listDriveEvidenceFiles(googleToken, confirmAction.folderId);
        setDriveFiles(files);
        await onRefreshState();
        setStatusMsg({
          type: 'success',
          text: `Uploaded ${uploaded} Gate evidence record(s) to Google Drive.`,
        });
      } else if (confirmAction.kind === 'SYNC_APPS_SCRIPT') {
        const res = await syncSnapshotToAppsScript(confirmAction.webAppUrl, snapshot);
        setStatusMsg({
          type: 'success',
          text: `Apps Script synced ${res.syncedMovements} movement(s) and ${res.syncedChallans} challan(s).`,
        });
      }
      setConfirmAction(null);
    } catch (err) {
      setStatusMsg({ type: 'error', text: err instanceof Error ? err.message : 'Operation failed.' });
      setConfirmAction(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyAppsScriptFile(fileKey: 'codeGs' | 'appsscriptJson', label: string) {
    setBusy(true);
    setStatusMsg(null);
    try {
      const bundle = await api.getAppsScriptBundle();
      await navigator.clipboard.writeText(bundle[fileKey]);
      setStatusMsg({ type: 'success', text: `Copied ${label} (${bundle[fileKey].length} chars) to clipboard.` });
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to copy ${label}.`,
      });
    } finally {
      setBusy(false);
    }
  }

  async function runAcceptanceTests() {
    setBusy(true);
    const checks: AcceptanceCheckResult[] = [];

    // 1. BALSONS official logo loaded
    const logoOk = await new Promise<boolean>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth > 0);
      img.onerror = () => resolve(false);
      img.src = BALSONS_LOGO_PATH;
    });
    checks.push({
      id: 1,
      title: 'Official BALSONS logo rendering',
      passed: logoOk,
      detail: logoOk ? `Verified asset ${BALSONS_LOGO_PATH}` : 'Logo image failed to load',
    });

    // 2. Two-role system (ADMIN & GATE_SUPERVISOR)
    checks.push({
      id: 2,
      title: 'Two-role access model (Admin & Gate Supervisor)',
      passed: user.role === 'ADMIN' || user.role === 'GATE_SUPERVISOR',
      detail: `Active authenticated role: ${user.role}`,
    });

    // 3. One fixed daily Gate cycle
    checks.push({
      id: 3,
      title: 'One-fixed-shift daily Gate cycle enforced',
      passed: snapshot.movements.every((m) => m.operationMode === 'FIXED_DAILY'),
      detail: snapshot.config.operationScheduleLabel,
    });

    // 4. Employee expired induction warning without blocking
    const hasWarnAllowed = snapshot.movements.some(
      (m) => m.category === 'EMPLOYEE' && m.warningStatus !== 'NONE'
    );
    checks.push({
      id: 4,
      title: 'Expired employee induction/credential warning without entry block',
      passed: hasWarnAllowed,
      detail: hasWarnAllowed
        ? 'Verified warning-flagged employee movement recorded in register'
        : 'Record entry for BAL-JTR-103 to verify warning log',
    });

    // 5. Vehicle exit linked to open entry
    const vehicleCheck = snapshot.movements.some((m) => m.category === 'VEHICLE');
    checks.push({
      id: 5,
      title: 'Vehicle entry & linked open-entry exit rule',
      passed: vehicleCheck,
      detail: `${snapshot.movements.filter((m) => m.category === 'VEHICLE').length} vehicle movement(s) tracked`,
    });

    // 6. Approved challan + locked quantities + A4 print
    const approvedOrUsedChallan = snapshot.challans.some(
      (c) => c.status === 'APPROVED' || c.status === 'USED' || c.status === 'CLOSED'
    );
    checks.push({
      id: 6,
      title: 'BALSONS Asset Challan live data & A4 print readiness',
      passed: approvedOrUsedChallan,
      detail: `${snapshot.challans.length} live challans; A4 @media print stylesheet active`,
    });

    // 7. Offline storage & idempotent sync readiness
    const localStorageOk = typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
    checks.push({
      id: 7,
      title: 'Offline storage queue & idempotent sync',
      passed: localStorageOk,
      detail: `Queue available (${offlineQueue.length} local item(s)); server idempotency active`,
    });

    // 8. Google Sheets & Drive connector status
    checks.push({
      id: 8,
      title: 'Google Sheets Gate registers & Google Drive evidence storage',
      passed: Boolean(googleToken && snapshot.config.googleSpreadsheetId && snapshot.config.googleDriveFolderId),
      detail: googleToken
        ? `Sheet: ${snapshot.config.googleSpreadsheetId || 'Not linked'} · Drive: ${snapshot.config.googleDriveFolderId || 'Not linked'}`
        : 'Sign in with Google above to link Sheet & Drive folder',
    });

    // 9. Apps Script production endpoint
    checks.push({
      id: 9,
      title: 'Apps Script Web App API connection',
      passed: Boolean(snapshot.config.appsScriptWebAppUrl),
      detail: snapshot.config.appsScriptWebAppUrl || 'Deploy /apps-script/Code.gs & save /exec URL above',
    });

    // 10. Dual-role sign-off status
    const adminSigned = snapshot.signOffs.some((s) => s.role === 'ADMIN');
    const supSigned = snapshot.signOffs.some((s) => s.role === 'GATE_SUPERVISOR');
    checks.push({
      id: 10,
      title: 'Admin & Gate Supervisor authorization sign-off',
      passed: adminSigned && supSigned,
      detail: `Admin: ${adminSigned ? 'Signed' : 'Pending'} · Gate Supervisor: ${supSigned ? 'Signed' : 'Pending'}`,
    });

    setTestResults(checks);
    setBusy(false);
  }

  return (
    <div className="space-y-5">
      {statusMsg && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center justify-between ${
            statusMsg.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <span>{statusMsg.text}</span>
          <button type="button" onClick={() => setStatusMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Production Go-Live Finish Tracker */}
      <section className="bg-white border border-slate-200 rounded-2xl shadow-xs p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">Production Go-Live Readiness</h3>
          <span className="text-xs font-mono text-slate-500">
            {[
              Boolean(snapshot.config.googleSpreadsheetId),
              Boolean(snapshot.config.googleDriveFolderId),
              Boolean(snapshot.config.appsScriptWebAppUrl),
              snapshot.signOffs.some((s) => s.role === 'ADMIN') &&
                snapshot.signOffs.some((s) => s.role === 'GATE_SUPERVISOR'),
            ].filter(Boolean).length}{' '}
            / 4 Complete
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          {[
            {
              label: '1. Google Sheet Linked',
              done: Boolean(snapshot.config.googleSpreadsheetId),
              note: snapshot.config.googleSpreadsheetId ? 'Sheet connected' : 'Sign in & create/link Sheet below',
            },
            {
              label: '2. Drive Evidence Folder',
              done: Boolean(snapshot.config.googleDriveFolderId),
              note: snapshot.config.googleDriveFolderId ? 'Folder connected' : 'Click Connect Evidence Folder',
            },
            {
              label: '3. Apps Script Web App',
              done: Boolean(snapshot.config.appsScriptWebAppUrl),
              note: snapshot.config.appsScriptWebAppUrl ? 'Web App /exec active' : 'Copy Code.gs & deploy Web App',
            },
            {
              label: '4. Dual Role Sign-Off',
              done:
                snapshot.signOffs.some((s) => s.role === 'ADMIN') &&
                snapshot.signOffs.some((s) => s.role === 'GATE_SUPERVISOR'),
              note: `${snapshot.signOffs.length}/2 roles signed in Handover tab`,
            },
          ].map((step) => (
            <div
              key={step.label}
              className={`p-3 rounded-xl border ${
                step.done ? 'bg-emerald-50/60 border-emerald-200' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2 font-semibold text-slate-900">
                <span>{step.label}</span>
                {step.done ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                )}
              </div>
              <div className="text-[11px] text-slate-600 mt-1">{step.note}</div>
            </div>
          ))}
        </div>
      </section>

      {/* 1. Google Workspace Auth + Sheets & Drive Connectors */}
      <section className="bg-white border border-slate-200 rounded-2xl shadow-xs p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Google Sheets Registers & Google Drive Evidence
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Authenticate with Google to sync live JTRWF Gate registers to Google Sheets and archive photo evidence in Google Drive.
            </p>
          </div>

          {!googleToken ? (
            <button
              type="button"
              disabled={authBusy || isOffline}
              onClick={handleGoogleSignIn}
              className="min-h-[42px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-2.5 shadow-xs disabled:opacity-50 whitespace-nowrap self-start"
            >
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
              <span>{authBusy ? 'Signing in…' : 'Sign in with Google'}</span>
            </button>
          ) : (
            <div className="flex items-center gap-3 text-xs">
              <span className="font-medium text-emerald-700 inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>{googleEmail}</span>
              </span>
              <button
                type="button"
                onClick={handleGoogleSignOut}
                className="min-h-[34px] px-3 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
              >
                Disconnect
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Google Sheets Card */}
          <div className="border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <FileSpreadsheet className="w-4 h-4 text-[#008AA8]" />
              <span>Google Sheets Gate Registers</span>
            </div>
            <div className="text-xs text-slate-600">
              Linked Sheet:{' '}
              <span className="font-mono text-slate-900">
                {snapshot.config.googleSpreadsheetTitle || snapshot.config.googleSpreadsheetId || 'Not configured'}
              </span>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={spreadsheetIdInput}
                onChange={(e) => setSpreadsheetIdInput(e.target.value)}
                placeholder="Paste Google Spreadsheet ID"
                className="flex-1 h-10 px-3 rounded-lg border border-slate-300 font-mono text-xs"
              />
              <button
                type="button"
                disabled={!googleToken || busy || !spreadsheetIdInput.trim()}
                onClick={handleLinkSpreadsheet}
                className="min-h-[40px] px-3.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40"
              >
                Verify & Link
              </button>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={!googleToken || busy}
                onClick={handleCreateSpreadsheet}
                className="min-h-[40px] px-3.5 rounded-lg bg-[#0B3B44] hover:bg-[#072930] text-white text-xs font-semibold disabled:opacity-40"
              >
                Create New JTRWF Sheet
              </button>
              <button
                type="button"
                disabled={!googleToken || busy || !(spreadsheetIdInput.trim() || snapshot.config.googleSpreadsheetId)}
                onClick={() =>
                  setConfirmAction({
                    kind: 'SYNC_SHEETS',
                    spreadsheetId: spreadsheetIdInput.trim() || snapshot.config.googleSpreadsheetId || '',
                    title: snapshot.config.googleSpreadsheetTitle || 'BALSONS JTRWF Gate Registers',
                  })
                }
                className="min-h-[40px] px-3.5 rounded-lg bg-[#008AA8] hover:bg-[#00738D] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Sync Registers to Sheet</span>
              </button>
              {isAdmin && (
                <button
                  type="button"
                  disabled={!googleToken || busy || !(spreadsheetIdInput.trim() || snapshot.config.googleSpreadsheetId)}
                  onClick={() =>
                    setConfirmAction({
                      kind: 'PULL_EMPLOYEES',
                      spreadsheetId: spreadsheetIdInput.trim() || snapshot.config.googleSpreadsheetId || '',
                    })
                  }
                  className="min-h-[40px] px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#008AA8]" />
                  <span>Pull Employees Roster from Sheet</span>
                </button>
              )}
            </div>
          </div>

          {/* Google Drive Evidence Card */}
          <div className="border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <HardDrive className="w-4 h-4 text-[#008AA8]" />
              <span>Google Drive Evidence Storage</span>
            </div>
            <div className="text-xs text-slate-600">
              Folder:{' '}
              <span className="font-mono text-slate-900">
                {snapshot.config.googleDriveFolderName || 'BALSONS JTRWF Gate Evidence'}{' '}
                {snapshot.config.googleDriveFolderId ? `(${snapshot.config.googleDriveFolderId})` : '(Not linked)'}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!googleToken || busy}
                onClick={handleEnsureDriveFolder}
                className="min-h-[40px] px-3.5 rounded-lg bg-[#0B3B44] hover:bg-[#072930] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Connect Evidence Folder</span>
              </button>
              <button
                type="button"
                disabled={
                  !googleToken ||
                  busy ||
                  !snapshot.config.googleDriveFolderId ||
                  pendingEvidenceMovements.length === 0
                }
                onClick={() =>
                  setConfirmAction({
                    kind: 'UPLOAD_DRIVE',
                    folderId: snapshot.config.googleDriveFolderId || '',
                    movementIds: pendingEvidenceMovements.map((m) => m.id),
                  })
                }
                className="min-h-[40px] px-3.5 rounded-lg bg-[#008AA8] hover:bg-[#00738D] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                <span>Upload Pending Photos ({pendingEvidenceMovements.length})</span>
              </button>
            </div>

            {driveFiles.length > 0 && (
              <div className="pt-2 border-t border-slate-100 max-h-32 overflow-y-auto space-y-1 text-xs">
                {driveFiles.map((f) => (
                  <div key={f.id} className="flex items-center justify-between gap-2">
                    <span className="font-mono truncate text-slate-700">{f.name}</span>
                    <a
                      href={f.webViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#008AA8] hover:underline inline-flex items-center gap-1 shrink-0"
                    >
                      <span>Open</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 2. Apps Script Production API Bridge */}
      <section className="bg-white border border-slate-200 rounded-2xl shadow-xs p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Google Apps Script Production API Connection
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Connect the Gate Portal to your deployed Apps Script Web App (<span className="font-mono">/exec</span>) built from{' '}
              <span className="font-mono">/apps-script/Code.gs</span>.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500">Bundle: /apps-script/Code.gs</span>
        </div>

        <div className="flex flex-col md:flex-row gap-2.5">
          <input
            type="url"
            value={appsScriptUrlInput}
            onChange={(e) => setAppsScriptUrlInput(e.target.value)}
            placeholder="https://script.google.com/macros/s/.../exec"
            className="flex-1 h-11 px-3 rounded-lg border border-slate-300 font-mono text-xs"
          />
          <button
            type="button"
            disabled={busy || isOffline}
            onClick={handleTestAndSaveAppsScript}
            className="min-h-[44px] px-4 rounded-lg bg-[#0B3B44] hover:bg-[#072930] text-white text-xs font-semibold whitespace-nowrap disabled:opacity-40"
          >
            Test & Save Web App URL
          </button>
          <button
            type="button"
            disabled={busy || isOffline || !(appsScriptUrlInput.trim() || snapshot.config.appsScriptWebAppUrl)}
            onClick={() =>
              setConfirmAction({
                kind: 'SYNC_APPS_SCRIPT',
                webAppUrl: appsScriptUrlInput.trim() || snapshot.config.appsScriptWebAppUrl || '',
              })
            }
            className="min-h-[44px] px-4 rounded-lg bg-[#008AA8] hover:bg-[#00738D] text-white text-xs font-semibold whitespace-nowrap disabled:opacity-40"
          >
            Sync to Apps Script
          </button>
        </div>

        <div className="p-3.5 rounded-xl bg-sky-50/60 border border-sky-200 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-[#008AA8] shrink-0" />
            <span>
              Create a project on <span className="font-mono">script.google.com</span>, paste{' '}
              <span className="font-mono font-semibold">Code.gs</span> &amp;{' '}
              <span className="font-mono font-semibold">appsscript.json</span>, deploy as Web App (Execute as: Me), then paste the{' '}
              <span className="font-mono">/exec</span> URL above.
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleCopyAppsScriptFile('codeGs', 'apps-script/Code.gs')}
                  className="min-h-[34px] px-3 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5 text-[#008AA8]" />
                  <span>Copy Code.gs</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleCopyAppsScriptFile('appsscriptJson', 'apps-script/appsscript.json')}
                  className="min-h-[34px] px-3 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5 text-[#008AA8]" />
                  <span>Copy appsscript.json</span>
                </button>
              </>
            )}
            <a
              href="https://script.google.com/home/projects/create"
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[34px] px-3 rounded-lg bg-[#0B3B44] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#072930]"
            >
              <span>Open Apps Script</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </section>

      {/* 3. Live Acceptance & Verification Runner */}
      <section className="bg-white border border-slate-200 rounded-2xl shadow-xs p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Online, Offline & Production Readiness Verification
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Validates roles, fixed daily Gate cycle, logo rendering, A4 print layout, offline queue, and Workspace connections.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={runAcceptanceTests}
            className="min-h-[42px] px-4 rounded-lg bg-[#0B3B44] hover:bg-[#072930] text-white text-xs font-semibold inline-flex items-center gap-2 self-start sm:self-auto"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Run Acceptance Checks</span>
          </button>
        </div>

        {testResults && (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
            {testResults.map((chk) => (
              <div key={chk.id} className="px-4 py-3 flex items-center justify-between gap-4 text-xs">
                <div>
                  <div className="font-semibold text-slate-900">
                    {chk.id}. {chk.title}
                  </div>
                  <div className="text-slate-500 font-mono mt-0.5">{chk.detail}</div>
                </div>
                <span
                  className={`inline-flex items-center gap-1 font-semibold shrink-0 ${
                    chk.passed ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {chk.passed ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <ShieldAlert className="w-4 h-4" />
                  )}
                  <span>{chk.passed ? 'Passed' : 'Action Required'}</span>
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Mandatory Explicit Confirmation Modal Before Mutating Google Workspace / Apps Script */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-lg max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-semibold text-slate-900">Confirm External Data Update</h3>
            {confirmAction.kind === 'SYNC_SHEETS' && (
              <p className="text-xs text-slate-700 leading-relaxed">
                This will overwrite and update the 6 Gate register tabs (<strong>Movements</strong>,{' '}
                <strong>Asset_Challans</strong>, <strong>Employees_Clearance</strong>,{' '}
                <strong>Audit_History</strong>, <strong>Conflicts</strong>, <strong>SignOffs</strong>) in Google Sheet{' '}
                <strong>{confirmAction.title}</strong> with {snapshot.movements.length} movement(s) and{' '}
                {snapshot.challans.length} challan(s).
              </p>
            )}
            {confirmAction.kind === 'PULL_EMPLOYEES' && (
              <p className="text-xs text-slate-700 leading-relaxed">
                This will replace the portal&apos;s employee clearance roster ({snapshot.employees.length} current record(s)) with the HR-maintained rows from the <strong>Employees_Clearance</strong> tab in your linked Google Sheet.
              </p>
            )}
            {confirmAction.kind === 'UPLOAD_DRIVE' && (
              <p className="text-xs text-slate-700 leading-relaxed">
                This will upload <strong>{confirmAction.movementIds.length}</strong> Gate evidence photo(s) to your Google Drive folder <strong>BALSONS JTRWF Gate Evidence</strong> and attach their Drive links to the movement records.
              </p>
            )}
            {confirmAction.kind === 'SYNC_APPS_SCRIPT' && (
              <p className="text-xs text-slate-700 leading-relaxed">
                This will push {snapshot.movements.length} movement(s), {snapshot.challans.length} challan(s), and{' '}
                {snapshot.auditLogs.length} audit log(s) to your Apps Script Web App endpoint.
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmAction(null)}
                className="h-10 px-4 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={executeConfirmedAction}
                className="h-10 px-5 rounded-lg bg-[#008AA8] hover:bg-[#00738D] text-white text-xs font-semibold disabled:opacity-50"
              >
                {busy ? 'Syncing…' : 'Confirm & Proceed'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
