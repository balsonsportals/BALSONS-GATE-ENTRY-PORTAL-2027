import type { PortalStateSnapshot } from '../types.ts';

function validateAppsScriptUrl(raw: string): string {
  const trimmed = raw.trim();
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:') {
    throw new Error('Apps Script Web App URL must use https://.');
  }
  if (!parsed.hostname.endsWith('script.google.com') && !parsed.hostname.endsWith('script.googleusercontent.com')) {
    throw new Error('URL must point to a Google Apps Script deployment (script.google.com).');
  }
  return parsed.toString();
}

export async function pingAppsScriptApi(webAppUrl: string): Promise<{ ok: boolean; service: string; timestamp: string }> {
  const url = validateAppsScriptUrl(webAppUrl);
  const sep = url.includes('?') ? '&' : '?';
  const res = await fetch(`${url}${sep}action=health`, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Apps Script returned HTTP ${res.status}`);
  }
  const data = (await res.json()) as { ok?: boolean; service?: string; timestamp?: string; error?: string };
  if (!data.ok) {
    throw new Error(data.error || 'Apps Script health check failed.');
  }
  return {
    ok: true,
    service: data.service || 'BALSONS JTRWF Apps Script Backend',
    timestamp: data.timestamp || new Date().toISOString(),
  };
}

export async function syncSnapshotToAppsScript(
  webAppUrl: string,
  snapshot: PortalStateSnapshot
): Promise<{ ok: boolean; syncedMovements: number; syncedChallans: number }> {
  const url = validateAppsScriptUrl(webAppUrl);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'syncPortalSnapshot',
      projectCode: 'JTRWF',
      movements: snapshot.movements,
      challans: snapshot.challans,
      auditLogs: snapshot.auditLogs,
      signOffs: snapshot.signOffs,
    }),
  });
  if (!res.ok) {
    throw new Error(`Apps Script sync failed (${res.status})`);
  }
  const data = (await res.json()) as {
    ok?: boolean;
    syncedMovements?: number;
    syncedChallans?: number;
    error?: string;
  };
  if (!data.ok) {
    throw new Error(data.error || 'Apps Script sync rejected.');
  }
  return {
    ok: true,
    syncedMovements: data.syncedMovements ?? snapshot.movements.length,
    syncedChallans: data.syncedChallans ?? snapshot.challans.length,
  };
}
