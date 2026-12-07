import type {
  AssetChallan,
  AuthUser,
  GateMovement,
  OfflineTransaction,
  PortalStateSnapshot,
} from '../types.ts';

const DEVICE_ID_KEY = 'balsons_jtrwf_device_id';
const QUEUE_KEY = 'balsons_jtrwf_offline_queue_v1';
const CACHE_KEY = 'balsons_jtrwf_ref_cache_v1';
const LAST_SYNC_KEY = 'balsons_jtrwf_last_ref_sync_v1';

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const created = `GATE-DEV-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
    localStorage.setItem(DEVICE_ID_KEY, created);
    return created;
  } catch {
    return 'GATE-DEV-LOCAL';
  }
}

export function generateLocalTxId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `TX-${crypto.randomUUID()}`;
  }
  return `TX-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`.toUpperCase();
}

export async function computePayloadHash(payload: unknown): Promise<string> {
  const json = JSON.stringify(payload);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(json);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let hash = 2166136261;
  for (let i = 0; i < json.length; i++) {
    hash ^= json.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv-${(hash >>> 0).toString(16)}`;
}

export function loadOfflineQueue(): OfflineTransaction[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(queue: OfflineTransaction[]): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Storage quota fallback handled gracefully
  }
}

export function saveCachedSnapshot(snapshot: PortalStateSnapshot): string {
  const syncedAt = new Date().toISOString();
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
    localStorage.setItem(LAST_SYNC_KEY, syncedAt);
  } catch {
    // Ignore storage quota errors on large snapshots
  }
  return syncedAt;
}

export function loadCachedSnapshot(): { snapshot: PortalStateSnapshot | null; lastSyncedAt: string | null } {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const lastSyncedAt = localStorage.getItem(LAST_SYNC_KEY);
    if (!raw) return { snapshot: null, lastSyncedAt };
    return { snapshot: JSON.parse(raw) as PortalStateSnapshot, lastSyncedAt };
  } catch {
    return { snapshot: null, lastSyncedAt: null };
  }
}

export async function enqueueOfflineTransaction(
  user: AuthUser,
  movementType: OfflineTransaction['movement_type'],
  payload: Record<string, unknown>,
  originalEventTime?: string
): Promise<OfflineTransaction> {
  const eventTime = originalEventTime || new Date().toISOString();
  const payloadHash = await computePayloadHash({ movementType, payload, eventTime });
  const tx: OfflineTransaction = {
    local_tx_id: generateLocalTxId(),
    device_id: getOrCreateDeviceId(),
    operator_email: user.email,
    operator_name: user.name,
    operator_role: user.role,
    movement_type: movementType,
    original_event_time: eventTime,
    payload_hash: payloadHash,
    sync_status: 'PENDING_SYNC',
    retry_count: 0,
    payload,
  };
  const current = loadOfflineQueue();
  saveOfflineQueue([tx, ...current]);
  return tx;
}

export function normalizeVehicleLocal(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Overlays pending offline transactions on top of the server snapshot so that
 * Gate operators see pending movements immediately and duplicate offline entries/exits
 * are caught before submission.
 */
export function applyOfflineOverlay(
  base: PortalStateSnapshot,
  queue: OfflineTransaction[]
): PortalStateSnapshot {
  const pending = queue.filter((q) => q.sync_status === 'PENDING_SYNC' || q.sync_status === 'FAILED');
  if (pending.length === 0) return base;

  const movements: GateMovement[] = base.movements.map((m) => ({ ...m }));
  const challans: AssetChallan[] = base.challans.map((c) => ({
    ...c,
    items: c.items.map((i) => ({ ...i })),
  }));

  // Replay chronologically oldest -> newest
  const ordered = [...pending].reverse();

  for (const tx of ordered) {
    const p = tx.payload;
    if (tx.movement_type === 'EMPLOYEE_ENTRY') {
      const emp = base.employees.find(
        (e) => e.employeeCode.toUpperCase() === String(p.employeeCode || '').toUpperCase()
      );
      const indExp = emp?.inductionStatus === 'EXPIRED';
      const credExp = emp?.credentialStatus === 'EXPIRED';
      movements.unshift({
        id: tx.local_tx_id,
        localTxId: tx.local_tx_id,
        category: 'EMPLOYEE',
        direction: 'INWARD',
        status: 'OPEN',
        gateLocation: String(p.gateLocation || base.config.defaultGateLocation),
        operationMode: 'FIXED_DAILY',
        entryTime: tx.original_event_time,
        employeeCode: emp?.employeeCode || String(p.employeeCode || ''),
        employeeName: emp?.name || String(p.employeeCode || ''),
        department: emp?.department,
        designation: emp?.designation,
        inductionStatus: emp?.inductionStatus,
        credentialStatus: emp?.credentialStatus,
        warningStatus:
          indExp && credExp
            ? 'EXPIRED_BOTH'
            : indExp
              ? 'EXPIRED_INDUCTION'
              : credExp
                ? 'EXPIRED_CREDENTIAL'
                : 'NONE',
        warningDetails:
          indExp || credExp ? 'Offline entry recorded with expired credential/induction warning.' : undefined,
        remarks: p.remarks ? String(p.remarks) : undefined,
        evidencePhotoDataUrl: typeof p.evidencePhotoDataUrl === 'string' ? p.evidencePhotoDataUrl : undefined,
        operatorEmail: tx.operator_email,
        operatorName: tx.operator_name,
        operatorRole: tx.operator_role,
        deviceId: tx.device_id,
        syncStatus: tx.sync_status,
        createdAt: tx.original_event_time,
        updatedAt: tx.original_event_time,
        updatedBy: tx.operator_name,
      });
    } else if (tx.movement_type === 'EMPLOYEE_EXIT') {
      const target = movements.find(
        (m) =>
          m.category === 'EMPLOYEE' &&
          (m.id === p.movementId ||
            (p.employeeCode && m.employeeCode?.toUpperCase() === String(p.employeeCode).toUpperCase())) &&
          (m.status === 'OPEN' || m.status === 'OVERDUE')
      );
      if (target) {
        target.status = 'CLOSED';
        target.exitTime = tx.original_event_time;
        target.exitRemarks = p.exitRemarks ? String(p.exitRemarks) : undefined;
        target.syncStatus = tx.sync_status;
      }
    } else if (tx.movement_type === 'VEHICLE_ENTRY') {
      const vNum = String(p.vehicleNumber || '').toUpperCase();
      movements.unshift({
        id: tx.local_tx_id,
        localTxId: tx.local_tx_id,
        category: 'VEHICLE',
        direction: 'INWARD',
        status: 'OPEN',
        gateLocation: String(p.gateLocation || base.config.defaultGateLocation),
        operationMode: 'FIXED_DAILY',
        entryTime: tx.original_event_time,
        vehicleNumber: vNum,
        normalizedVehicleNumber: normalizeVehicleLocal(vNum),
        vehicleType: String(p.vehicleType || ''),
        driverName: String(p.driverName || ''),
        driverMobile: String(p.driverMobile || ''),
        helperName: p.helperName ? String(p.helperName) : undefined,
        transporter: String(p.transporter || ''),
        purpose: String(p.purpose || ''),
        linkedPassRef: p.linkedPassRef ? String(p.linkedPassRef) : undefined,
        warningStatus: 'NONE',
        remarks: p.remarks ? String(p.remarks) : undefined,
        evidencePhotoDataUrl: typeof p.evidencePhotoDataUrl === 'string' ? p.evidencePhotoDataUrl : undefined,
        operatorEmail: tx.operator_email,
        operatorName: tx.operator_name,
        operatorRole: tx.operator_role,
        deviceId: tx.device_id,
        syncStatus: tx.sync_status,
        createdAt: tx.original_event_time,
        updatedAt: tx.original_event_time,
        updatedBy: tx.operator_name,
      });
    } else if (tx.movement_type === 'VEHICLE_EXIT') {
      const target = movements.find(
        (m) => m.category === 'VEHICLE' && m.id === p.movementId && (m.status === 'OPEN' || m.status === 'OVERDUE')
      );
      if (target) {
        target.status = 'CLOSED';
        target.exitTime = tx.original_event_time;
        target.exitRemarks = p.exitRemarks ? String(p.exitRemarks) : undefined;
        target.syncStatus = tx.sync_status;
      }
    } else if (tx.movement_type === 'CHALLAN_EXIT') {
      const ch = challans.find((c) => c.challanNo === p.challanNo);
      if (ch) {
        ch.status = ch.movementClass === 'RETURNABLE' ? 'USED' : 'CLOSED';
        ch.gateMovementId = tx.local_tx_id;
        ch.actualExitDateTime = tx.original_event_time;
        ch.gateVerifiedBy = tx.operator_name;
        ch.gateVerifiedAt = tx.original_event_time;
        movements.unshift({
          id: tx.local_tx_id,
          localTxId: tx.local_tx_id,
          category: 'TOOL_EQUIPMENT',
          direction: 'OUTWARD',
          status: ch.movementClass === 'RETURNABLE' ? 'OPEN' : 'CLOSED',
          gateLocation: String(p.gateLocation || ch.gateLocation),
          operationMode: 'FIXED_DAILY',
          entryTime: tx.original_event_time,
          expectedReturnDate: ch.expectedReturnDate,
          challanNo: ch.challanNo,
          equipmentSummary: ch.items.map((i) => `${i.equipmentId} (${i.qty} ${i.unit})`).join(', '),
          vehicleNumber: ch.vehicleNumber,
          normalizedVehicleNumber: normalizeVehicleLocal(ch.vehicleNumber || ''),
          driverName: ch.driverName,
          purpose: ch.purpose,
          warningStatus: 'NONE',
          remarks: p.remarks ? String(p.remarks) : `Pending sync verification for ${ch.challanNo}`,
          operatorEmail: tx.operator_email,
          operatorName: tx.operator_name,
          operatorRole: tx.operator_role,
          deviceId: tx.device_id,
          syncStatus: tx.sync_status,
          createdAt: tx.original_event_time,
          updatedAt: tx.original_event_time,
          updatedBy: tx.operator_name,
        });
      }
    } else if (tx.movement_type === 'CHALLAN_RETURN') {
      const ch = challans.find((c) => c.challanNo === p.challanNo);
      if (ch) {
        ch.status = 'CLOSED';
        ch.gateClosureStatus = 'RETURNED_CLOSED';
        ch.securityInDate = String(p.securityInDate || tx.original_event_time.slice(0, 10));
        ch.actualReturnDateTime = tx.original_event_time;
      }
      const mov = movements.find((m) => m.challanNo === p.challanNo && m.category === 'TOOL_EQUIPMENT');
      if (mov) {
        mov.status = 'CLOSED';
        mov.exitTime = tx.original_event_time;
        mov.syncStatus = tx.sync_status;
      }
    }
  }

  return {
    ...base,
    movements,
    challans,
  };
}

export async function processEvidenceFile(file: File): Promise<string> {
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (isPdf) {
    if (file.size > 500 * 1024) {
      throw new Error('PDF document must be 500 KB or smaller.');
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read PDF file.'));
      reader.onload = () => {
        const result = String(reader.result || '');
        if (!result.startsWith('data:application/pdf;base64,')) {
          reject(new Error('Invalid PDF document format.'));
          return;
        }
        resolve(result);
      };
      reader.readAsDataURL(file);
    });
  }

  if (!file.type.startsWith('image/')) {
    throw new Error('Only image files (JPG, PNG, WebP) or PDF documents up to 500 KB are supported.');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read photo file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxDim = 900;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        let output = canvas.toDataURL('image/jpeg', 0.72);
        if (output.length > 700_000) {
          output = canvas.toDataURL('image/jpeg', 0.5);
        }
        resolve(output);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export async function compressImageFile(file: File): Promise<string> {
  return processEvidenceFile(file);
}
