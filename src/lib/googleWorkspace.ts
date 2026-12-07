import type { EmployeeReference, PortalStateSnapshot } from '../types.ts';

const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_BASE = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3/files';

const REQUIRED_TABS = [
  'Movements',
  'Asset_Challans',
  'Employees_Clearance',
  'Audit_History',
  'Conflicts',
  'SignOffs',
] as const;

async function googleFetch<T>(url: string, accessToken: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: { message: text } };
    }
  }
  if (!res.ok) {
    const errMsg =
      (parsed as { error?: { message?: string } })?.error?.message ||
      `Google API error (${res.status})`;
    throw new Error(errMsg);
  }
  return parsed as T;
}

export async function createJtrwfRegisterSpreadsheet(
  accessToken: string
): Promise<{ spreadsheetId: string; title: string; spreadsheetUrl: string }> {
  const created = await googleFetch<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    properties: { title: string };
  }>(SHEETS_BASE, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: {
        title: `BALSONS JTRWF Gate Registers (${new Date().toISOString().slice(0, 10)})`,
      },
      sheets: REQUIRED_TABS.map((title) => ({ properties: { title } })),
    }),
  });
  return {
    spreadsheetId: created.spreadsheetId,
    title: created.properties.title,
    spreadsheetUrl: created.spreadsheetUrl,
  };
}

export async function inspectSpreadsheet(
  accessToken: string,
  spreadsheetId: string
): Promise<{ title: string; sheetTitles: string[] }> {
  const meta = await googleFetch<{
    properties: { title: string };
    sheets: { properties: { title: string } }[];
  }>(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties.title`, accessToken);
  return {
    title: meta.properties.title,
    sheetTitles: (meta.sheets || []).map((s) => s.properties.title),
  };
}

export async function syncRegistersToGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  snapshot: PortalStateSnapshot
): Promise<{ title: string; updatedTabs: number; totalRowsWritten: number }> {
  const meta = await inspectSpreadsheet(accessToken, spreadsheetId);
  const missingTabs = REQUIRED_TABS.filter((tab) => !meta.sheetTitles.includes(tab));

  if (missingTabs.length > 0) {
    await googleFetch(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        requests: missingTabs.map((title) => ({ addSheet: { properties: { title } } })),
      }),
    });
  }

  const movementsRows = [
    [
      'Movement ID',
      'Local Tx ID',
      'Category',
      'Direction',
      'Status',
      'Gate Location',
      'Schedule Mode',
      'Subject / Emp / Vehicle / Challan',
      'Entry Time',
      'Exit Time',
      'Warning Status',
      'Operator',
      'Device ID',
      'Sync Status',
      'Drive Evidence Link',
      'Remarks',
    ],
    ...snapshot.movements.map((m) => [
      m.id,
      m.localTxId || '',
      m.category,
      m.direction,
      m.status,
      m.gateLocation,
      m.operationMode,
      m.employeeName || m.vehicleNumber || m.challanNo || '',
      m.entryTime,
      m.exitTime || '',
      m.warningStatus,
      `${m.operatorName} (${m.operatorRole})`,
      m.deviceId,
      m.syncStatus,
      m.driveWebViewLink || '',
      m.remarks || '',
    ]),
  ];

  const challanRows = [
    [
      'Challan No',
      'Date',
      'Class',
      'Status',
      'Asset From',
      'Asset To',
      'Vehicle Number',
      'Driver',
      'Responsible Person',
      'Approval Ref',
      'Gate Entry No',
      'Security In Date',
      'Expected Return',
      'Gate Closure Status',
      'Items Summary',
    ],
    ...snapshot.challans.map((c) => [
      c.challanNo,
      c.challanDate,
      c.movementClass,
      c.status,
      c.assetFrom,
      c.assetTo,
      c.vehicleNumber,
      c.driverName,
      c.responsibleBalsonsPerson,
      c.approvalReference,
      c.gateMovementId || '',
      c.securityInDate || '',
      c.expectedReturnDate || '',
      c.gateClosureStatus || '',
      c.items.map((i) => `${i.equipmentId}:${i.qty} ${i.unit}`).join('; '),
    ]),
  ];

  const employeeRows = [
    ['Emp Code', 'Name', 'Department', 'Designation', 'Induction', 'Induction Exp', 'Credential', 'Cred Exp', 'Clearance Note'],
    ...snapshot.employees.map((e) => [
      e.employeeCode,
      e.name,
      e.department,
      e.designation,
      e.inductionStatus,
      e.inductionExpiryDate,
      e.credentialStatus,
      e.credentialExpiryDate,
      e.clearanceNote,
    ]),
  ];

  const auditRows = [
    ['Audit ID', 'Timestamp', 'Actor', 'Role', 'Action', 'Target ID', 'Gate Location', 'Details'],
    ...snapshot.auditLogs.map((a) => [
      a.id,
      a.timestamp,
      a.actorName,
      a.actorRole,
      a.action,
      a.targetId,
      a.gateLocation || '',
      a.details,
    ]),
  ];

  const conflictRows = [
    ['Conflict ID', 'Local Tx ID', 'Movement Type', 'Event Time', 'Device', 'Reason', 'Status', 'Resolved By', 'Note'],
    ...snapshot.conflicts.map((c) => [
      c.id,
      c.localTxId,
      c.movementType,
      c.originalEventTime,
      c.deviceId,
      c.reason,
      c.status,
      c.resolvedBy || '',
      c.resolutionNote || '',
    ]),
  ];

  const signOffRows = [
    ['Role', 'Signed By', 'Email', 'Signed At', 'Checklist Passed', 'Remarks'],
    ...snapshot.signOffs.map((s) => [
      s.role,
      s.signedByName,
      s.signedByEmail,
      s.signedAt,
      s.checklistPassed ? 'YES' : 'NO',
      s.remarks,
    ]),
  ];

  const data = [
    { range: 'Movements!A1', values: movementsRows },
    { range: 'Asset_Challans!A1', values: challanRows },
    { range: 'Employees_Clearance!A1', values: employeeRows },
    { range: 'Audit_History!A1', values: auditRows },
    { range: 'Conflicts!A1', values: conflictRows },
    { range: 'SignOffs!A1', values: signOffRows },
  ];

  await googleFetch(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchClear`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      ranges: REQUIRED_TABS.map((t) => `${t}!A1:Z2000`),
    }),
  });

  await googleFetch(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data,
    }),
  });

  const totalRowsWritten =
    movementsRows.length +
    challanRows.length +
    employeeRows.length +
    auditRows.length +
    conflictRows.length +
    signOffRows.length;

  return {
    title: meta.title,
    updatedTabs: REQUIRED_TABS.length,
    totalRowsWritten,
  };
}

export async function ensureGateEvidenceFolder(
  accessToken: string,
  existingFolderId?: string
): Promise<{ folderId: string; folderName: string }> {
  const folderName = 'BALSONS JTRWF Gate Evidence';
  if (existingFolderId) {
    try {
      const found = await googleFetch<{ id: string; name: string; trashed?: boolean }>(
        `${DRIVE_BASE}/${encodeURIComponent(existingFolderId)}?fields=id,name,trashed`,
        accessToken
      );
      if (found.id && !found.trashed) {
        return { folderId: found.id, folderName: found.name };
      }
    } catch {
      // Fall through to search/create
    }
  }

  const query = encodeURIComponent(
    `name='${folderName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const list = await googleFetch<{ files: { id: string; name: string }[] }>(
    `${DRIVE_BASE}?q=${query}&fields=files(id,name)`,
    accessToken
  );
  if (list.files && list.files.length > 0) {
    return { folderId: list.files[0].id, folderName: list.files[0].name };
  }

  const created = await googleFetch<{ id: string; name: string }>(DRIVE_BASE, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  return { folderId: created.id, folderName: created.name };
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, b64] = dataUrl.split(',');
  const mimeMatch = header.match(/data:([^;]+);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function uploadEvidenceToDrive(
  accessToken: string,
  folderId: string,
  filename: string,
  dataUrl: string
): Promise<{ fileId: string; name: string; webViewLink: string }> {
  const metadata = {
    name: filename,
    parents: [folderId],
  };
  const blob = dataUrlToBlob(dataUrl);
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', blob, filename);

  const res = await fetch(`${DRIVE_UPLOAD_BASE}?uploadType=multipart&fields=id,name,webViewLink`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: form,
  });

  const data = (await res.json()) as {
    id?: string;
    name?: string;
    webViewLink?: string;
    error?: { message?: string };
  };
  if (!res.ok || !data.id) {
    throw new Error(data.error?.message || `Drive upload failed (${res.status})`);
  }
  return {
    fileId: data.id,
    name: data.name || filename,
    webViewLink: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
  };
}

export async function listDriveEvidenceFiles(
  accessToken: string,
  folderId: string
): Promise<{ id: string; name: string; webViewLink: string; createdTime?: string }[]> {
  const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
  const res = await googleFetch<{
    files: { id: string; name: string; webViewLink?: string; createdTime?: string }[];
  }>(`${DRIVE_BASE}?q=${q}&fields=files(id,name,webViewLink,createdTime)&orderBy=createdTime desc`, accessToken);

  return (res.files || []).map((f) => ({
    id: f.id,
    name: f.name,
    webViewLink: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
    createdTime: f.createdTime,
  }));
}

export interface GoogleSheetsProbeResult {
  connected: boolean;
  latencyMs: number;
  spreadsheetLinked: boolean;
  spreadsheetTitle?: string;
  tabCount?: number;
  missingTabs: string[];
  sampleMovementsRows?: number;
  error?: string;
}

export async function probeGoogleSheetsConnection(
  accessToken: string,
  spreadsheetId?: string
): Promise<GoogleSheetsProbeResult> {
  const started = performance.now();
  try {
    if (!spreadsheetId) {
      await googleFetch<{ files: { id: string }[] }>(
        `${DRIVE_BASE}?q=${encodeURIComponent("mimeType='application/vnd.google-apps.spreadsheet' and trashed=false")}&pageSize=1&fields=files(id)`,
        accessToken
      );
      return {
        connected: true,
        latencyMs: Math.round(performance.now() - started),
        spreadsheetLinked: false,
        missingTabs: [...REQUIRED_TABS],
      };
    }

    const meta = await inspectSpreadsheet(accessToken, spreadsheetId);
    const missingTabs = REQUIRED_TABS.filter((tab) => !meta.sheetTitles.includes(tab));
    let sampleMovementsRows: number | undefined;

    if (meta.sheetTitles.includes('Movements')) {
      const rangeRes = await googleFetch<{ values?: string[][] }>(
        `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent('Movements!A1:A500')}`,
        accessToken
      );
      sampleMovementsRows = Math.max(0, (rangeRes.values?.length || 0) - 1);
    }

    return {
      connected: true,
      latencyMs: Math.round(performance.now() - started),
      spreadsheetLinked: true,
      spreadsheetTitle: meta.title,
      tabCount: meta.sheetTitles.length,
      missingTabs,
      sampleMovementsRows,
    };
  } catch (err) {
    return {
      connected: false,
      latencyMs: Math.round(performance.now() - started),
      spreadsheetLinked: Boolean(spreadsheetId),
      missingTabs: [...REQUIRED_TABS],
      error: err instanceof Error ? err.message : 'Google Sheets API request failed.',
    };
  }
}

export async function readEmployeesFromGoogleSheet(
  accessToken: string,
  spreadsheetId: string
): Promise<EmployeeReference[]> {
  const res = await googleFetch<{ values?: string[][] }>(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent('Employees_Clearance!A1:I1000')}`,
    accessToken
  );
  const rows = res.values || [];
  if (rows.length <= 1) {
    throw new Error('Employees_Clearance tab has no employee rows below the header.');
  }

  const parsed: EmployeeReference[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const code = String(r[0] || '').trim().toUpperCase();
    const name = String(r[1] || '').trim();
    if (!code || !name) continue;
    const indRaw = String(r[4] || 'VALID').trim().toUpperCase();
    const credRaw = String(r[6] || 'VALID').trim().toUpperCase();
    parsed.push({
      employeeCode: code,
      name,
      department: String(r[2] || 'Operations').trim(),
      designation: String(r[3] || 'Site Personnel').trim(),
      inductionStatus: indRaw === 'EXPIRED' ? 'EXPIRED' : 'VALID',
      inductionExpiryDate: String(r[5] || '2027-12-31').trim(),
      credentialStatus: credRaw === 'EXPIRED' ? 'EXPIRED' : 'VALID',
      credentialExpiryDate: String(r[7] || '2027-12-31').trim(),
      clearanceNote: String(r[8] || 'Synced from Google Sheets Employees_Clearance').trim(),
    });
  }

  if (parsed.length === 0) {
    throw new Error('No valid employee rows (Emp Code + Name) found in Employees_Clearance.');
  }
  return parsed;
}
