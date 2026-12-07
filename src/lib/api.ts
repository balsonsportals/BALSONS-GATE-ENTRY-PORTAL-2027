import type {
  AdminDiagnosticsResponse,
  AssetChallan,
  AuthStatusResponse,
  AuthUser,
  ConflictRecord,
  EmployeeReference,
  GateConfig,
  GateMovement,
  OfflineTransaction,
  PortalStateSnapshot,
  SignOffRecord,
  UserRole,
} from '../types.ts';

// Keep session token strictly in memory (never in localStorage or sessionStorage).
let memoryToken: string | null = null;

export function setSessionToken(token: string | null): void {
  memoryToken = token;
}

export function getSessionToken(): string | null {
  return memoryToken;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    const errObj = data as { error?: string };
    throw new Error(errObj?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  healthCheck: () => request<{ ok: boolean; time: string }>('/api/health'),
  verifySession: () => request<{ user: AuthUser }>('/api/auth/me'),
  getAuthStatus: () => request<AuthStatusResponse>('/api/auth/status'),
  bootstrapCredentials: (body: {
    adminPasscode: string;
    supervisorPasscode: string;
    adminName?: string;
    supervisorName?: string;
  }) => request<{ token: string; user: AuthUser }>('/api/auth/bootstrap', { method: 'POST', body: JSON.stringify(body) }),
  login: (body: { role: UserRole; passcode: string; operatorName?: string }) =>
    request<{ token: string; user: AuthUser }>('/api/auth/login', { method: 'POST', body: JSON.stringify(body) }),
  getPortalState: () => request<PortalStateSnapshot>('/api/portal/state'),
  getAdminDiagnostics: () => request<AdminDiagnosticsResponse>('/api/admin/diagnostics'),

  recordEmployeeEntry: (body: {
    employeeCode: string;
    gateLocation: string;
    remarks?: string;
    evidencePhotoDataUrl?: string;
    deviceId: string;
  }) => request<{ movement: GateMovement }>('/api/movements/employee/entry', { method: 'POST', body: JSON.stringify(body) }),

  recordEmployeeExit: (body: {
    movementId?: string;
    employeeCode?: string;
    gateLocation: string;
    exitRemarks?: string;
    exitEvidencePhotoDataUrl?: string;
    deviceId: string;
  }) => request<{ movement: GateMovement }>('/api/movements/employee/exit', { method: 'POST', body: JSON.stringify(body) }),

  recordVehicleEntry: (body: {
    vehicleNumber: string;
    vehicleType: string;
    driverName: string;
    driverMobile: string;
    helperName?: string;
    transporter: string;
    purpose: string;
    linkedPassRef?: string;
    gateLocation: string;
    remarks?: string;
    evidencePhotoDataUrl?: string;
    deviceId: string;
  }) => request<{ movement: GateMovement }>('/api/movements/vehicle/entry', { method: 'POST', body: JSON.stringify(body) }),

  recordVehicleExit: (body: {
    movementId: string;
    gateLocation: string;
    exitRemarks?: string;
    exitEvidencePhotoDataUrl?: string;
    deviceId: string;
  }) => request<{ movement: GateMovement }>('/api/movements/vehicle/exit', { method: 'POST', body: JSON.stringify(body) }),

  recordChallanExit: (body: {
    challanNo: string;
    gateLocation: string;
    checkedQuantities: { equipmentId: string; checkedQty: number }[];
    driverAcknowledgement?: string;
    remarks?: string;
    evidencePhotoDataUrl?: string;
    deviceId: string;
  }) =>
    request<{ movement: GateMovement; challan: AssetChallan }>('/api/movements/challan/exit', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  recordChallanReturn: (body: {
    challanNo: string;
    securityInDate: string;
    conditionAtReturn: string;
    receivingPerson: string;
    closureRemarks?: string;
    gateLocation: string;
    exitEvidencePhotoDataUrl?: string;
    deviceId: string;
  }) =>
    request<{ challan: AssetChallan; movement?: GateMovement }>('/api/movements/challan/return', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  correctMovement: (
    id: string,
    body: {
      correctionReason: string;
      gateLocation?: string;
      remarks?: string;
      exitRemarks?: string;
      status?: 'CLOSED';
      deviceId?: string;
    }
  ) => request<{ movement: GateMovement }>(`/api/movements/${encodeURIComponent(id)}/correct`, { method: 'PATCH', body: JSON.stringify(body) }),

  linkDriveEvidence: (id: string, body: { driveFileId: string; driveWebViewLink: string }) =>
    request<{ movement: GateMovement }>(`/api/movements/${encodeURIComponent(id)}/drive-evidence`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  createChallan: (body: Record<string, unknown>) =>
    request<{ challan: AssetChallan }>('/api/challans', { method: 'POST', body: JSON.stringify(body) }),

  approveChallan: (challanNo: string, body?: { approvalReference?: string; storesLead?: string }) =>
    request<{ challan: AssetChallan }>(`/api/challans/${encodeURIComponent(challanNo)}/approve`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),

  cancelChallan: (challanNo: string, reason: string) =>
    request<{ challan: AssetChallan }>(`/api/challans/${encodeURIComponent(challanNo)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  auditChallanPrint: (challanNo: string) =>
    request<{ challan: AssetChallan }>(`/api/challans/${encodeURIComponent(challanNo)}/print`, {
      method: 'POST',
    }),

  syncOfflineBatch: (transactions: OfflineTransaction[]) =>
    request<{
      results: {
        local_tx_id: string;
        sync_status: 'SYNCED' | 'CONFLICT_REVIEW' | 'FAILED';
        movementId?: string;
        conflictId?: string;
        error?: string;
      }[];
    }>('/api/sync', { method: 'POST', body: JSON.stringify({ transactions }) }),

  resolveConflict: (id: string, body: { resolution: 'KEEP_SERVER' | 'APPLY_OFFLINE' | 'DISMISS'; resolutionNote: string }) =>
    request<{ conflict: ConflictRecord }>(`/api/conflicts/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateConfig: (body: Partial<GateConfig>) =>
    request<{ config: GateConfig }>('/api/admin/config', { method: 'PATCH', body: JSON.stringify(body) }),

  exportBackup: () =>
    request<{ exportedAt: string; exportedBy: string; portal: string; data: unknown }>('/api/admin/backup'),

  restoreBackup: (data: unknown) =>
    request<{ ok: boolean }>('/api/admin/restore', { method: 'POST', body: JSON.stringify({ data }) }),

  getAppsScriptBundle: () =>
    request<{ codeGs: string; appsscriptJson: string; deployGuide: string }>('/api/admin/apps-script-bundle'),

  syncEmployeesFromSheet: (employees: EmployeeReference[]) =>
    request<{ count: number }>('/api/admin/employees/sync-from-sheet', {
      method: 'POST',
      body: JSON.stringify({ employees }),
    }),

  goLiveReset: (body: { confirmation: string; clearChallans: boolean }) =>
    request<{ ok: boolean; clearedMovements: number; clearedChallans: number }>('/api/admin/go-live-reset', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  logReportExport: (reportName: string, format: 'CSV' | 'PDF') =>
    request<{ ok: boolean }>('/api/audit/report-export', {
      method: 'POST',
      body: JSON.stringify({ reportName, format }),
    }),

  submitSignOff: (remarks: string) =>
    request<{ signOffs: SignOffRecord[] }>('/api/signoff', { method: 'POST', body: JSON.stringify({ remarks }) }),
};

export function downloadCsv(filename: string, headers: string[], rows: (string | number | undefined | null)[][]): void {
  const escapeCell = (val: string | number | undefined | null) => {
    const str = val === undefined || val === null ? '' : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
