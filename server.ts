import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  appendAudit,
  hashPassword,
  loadDatabase,
  nextChallanNo,
  nextConflictId,
  nextMovementId,
  normalizeVehicleNumber,
  refreshOverdueStatuses,
  saveDatabase,
  verifyPasswordHash,
  type PortalDatabase,
} from './server/store.ts';
import type {
  AssetChallan,
  AuthUser,
  ConflictRecord,
  EmployeeReference,
  GateMovement,
  OfflineTransaction,
  UserRole,
} from './src/types.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const SIGNING_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

interface LoginAttemptState {
  count: number;
  lockedUntil: number;
}

const loginAttempts = new Map<string, LoginAttemptState>();

function safeEqualText(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function signToken(user: AuthUser): string {
  const payload = {
    ...user,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', SIGNING_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string): AuthUser | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SIGNING_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as AuthUser & { exp: number };
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (parsed.role !== 'ADMIN' && parsed.role !== 'GATE_SUPERVISOR') return null;
    return {
      id: parsed.id,
      name: parsed.name,
      email: parsed.email,
      role: parsed.role,
    };
  } catch {
    return null;
  }
}

function getEnvPasscode(role: UserRole): string {
  if (role === 'ADMIN') return (process.env.ADMIN_PASSCODE || '').trim();
  return (process.env.SUPERVISOR_PASSCODE || '').trim();
}

function isPortalInitialized(db: PortalDatabase): boolean {
  const hasEnv = Boolean(getEnvPasscode('ADMIN') && getEnvPasscode('GATE_SUPERVISOR'));
  const hasStored = Boolean(db.credentials.adminHash && db.credentials.supervisorHash);
  return hasEnv || hasStored;
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const user = verifyToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session token.' });
    return;
  }
  req.user = user;
  next();
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'Admin privileges required for this action.' });
    return;
  }
  next();
}

function validatePhotoSize(dataUrl?: unknown): string | undefined {
  if (typeof dataUrl !== 'string' || !dataUrl.trim()) return undefined;
  const trimmed = dataUrl.trim();
  const allowedPrefix = /^data:(image\/(jpeg|jpg|png|webp|gif)|application\/pdf);base64,/i;
  if (!allowedPrefix.test(trimmed)) {
    throw new Error('Evidence must be a valid JPG, PNG, WebP image or PDF document.');
  }
  if (trimmed.length > 750_000) {
    throw new Error('Evidence file exceeds 500 KB compressed limit.');
  }
  return trimmed;
}

function processEmployeeEntry(
  db: PortalDatabase,
  actor: { email: string; name: string; role: UserRole },
  input: {
    employeeCode: string;
    gateLocation: string;
    remarks?: string;
    evidencePhotoDataUrl?: string;
    deviceId: string;
    eventTime?: string;
    localTxId?: string;
  }
): { ok: true; movement: GateMovement } | { ok: false; code: string; error: string } {
  const code = String(input.employeeCode || '').trim().toUpperCase();
  const emp = db.employees.find((e) => e.employeeCode.toUpperCase() === code);
  if (!emp) {
    return { ok: false, code: 'EMPLOYEE_NOT_FOUND', error: `Employee ${code} not found in JTRWF clearance directory.` };
  }

  const existingOpen = db.movements.find(
    (m) =>
      m.category === 'EMPLOYEE' &&
      m.employeeCode?.toUpperCase() === emp.employeeCode.toUpperCase() &&
      (m.status === 'OPEN' || m.status === 'OVERDUE')
  );
  if (existingOpen) {
    return {
      ok: false,
      code: 'DUPLICATE_OPEN_ENTRY',
      error: `Duplicate entry prevented: ${emp.name} (${emp.employeeCode}) already has an open entry (${existingOpen.id}).`,
    };
  }

  const indExpired = emp.inductionStatus === 'EXPIRED';
  const credExpired = emp.credentialStatus === 'EXPIRED';
  let warningStatus: GateMovement['warningStatus'] = 'NONE';
  let warningDetails: string | undefined;
  if (indExpired && credExpired) {
    warningStatus = 'EXPIRED_BOTH';
    warningDetails = `Expired induction (${emp.inductionExpiryDate}) and expired safety credential (${emp.credentialExpiryDate}). Entry allowed with warning.`;
  } else if (indExpired) {
    warningStatus = 'EXPIRED_INDUCTION';
    warningDetails = `Expired induction (${emp.inductionExpiryDate}). Entry allowed with warning.`;
  } else if (credExpired) {
    warningStatus = 'EXPIRED_CREDENTIAL';
    warningDetails = `Expired credential (${emp.credentialExpiryDate}). Entry allowed with warning.`;
  }

  const eventIso = input.eventTime || new Date().toISOString();
  const movement: GateMovement = {
    id: nextMovementId(db, eventIso),
    localTxId: input.localTxId,
    category: 'EMPLOYEE',
    direction: 'INWARD',
    status: 'OPEN',
    gateLocation: input.gateLocation || db.config.defaultGateLocation,
    operationMode: 'FIXED_DAILY',
    entryTime: eventIso,
    employeeCode: emp.employeeCode,
    employeeName: emp.name,
    department: emp.department,
    designation: emp.designation,
    inductionStatus: emp.inductionStatus,
    credentialStatus: emp.credentialStatus,
    warningStatus,
    warningDetails,
    remarks: input.remarks?.trim() || undefined,
    evidencePhotoDataUrl: input.evidencePhotoDataUrl,
    operatorEmail: actor.email,
    operatorName: actor.name,
    operatorRole: actor.role,
    deviceId: input.deviceId || 'GATE-WEB',
    syncStatus: 'SYNCED',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    updatedBy: actor.name,
  };

  db.movements.unshift(movement);
  appendAudit(
    db,
    actor,
    warningStatus === 'NONE' ? 'CREATE_MOVEMENT' : 'WARNING_LOGGED',
    movement.id,
    warningStatus === 'NONE'
      ? `Employee entry recorded for ${emp.name} (${emp.employeeCode}).`
      : `Employee entry recorded for ${emp.name} (${emp.employeeCode}) with warning: ${warningDetails}`,
    { deviceId: movement.deviceId, gateLocation: movement.gateLocation }
  );

  return { ok: true, movement };
}

function processEmployeeExit(
  db: PortalDatabase,
  actor: { email: string; name: string; role: UserRole },
  input: {
    movementId?: string;
    employeeCode?: string;
    gateLocation: string;
    exitRemarks?: string;
    exitEvidencePhotoDataUrl?: string;
    deviceId: string;
    eventTime?: string;
  }
): { ok: true; movement: GateMovement } | { ok: false; code: string; error: string } {
  let target: GateMovement | undefined;
  if (input.movementId) {
    target = db.movements.find((m) => m.id === input.movementId && m.category === 'EMPLOYEE');
  } else if (input.employeeCode) {
    const code = input.employeeCode.trim().toUpperCase();
    target = db.movements.find(
      (m) =>
        m.category === 'EMPLOYEE' &&
        m.employeeCode?.toUpperCase() === code &&
        (m.status === 'OPEN' || m.status === 'OVERDUE')
    );
  }

  if (!target) {
    return { ok: false, code: 'OPEN_ENTRY_NOT_FOUND', error: 'No open employee entry found to record exit.' };
  }
  if (target.status === 'CLOSED' || target.status === 'EXIT_RECORDED' || target.status === 'CANCELLED') {
    return {
      ok: false,
      code: 'DUPLICATE_EXIT_BLOCKED',
      error: `Duplicate exit prevented: Movement ${target.id} is already ${target.status}.`,
    };
  }

  const exitIso = input.eventTime || new Date().toISOString();
  target.status = 'CLOSED';
  target.exitTime = exitIso;
  target.exitRemarks = input.exitRemarks?.trim() || undefined;
  if (input.exitEvidencePhotoDataUrl) {
    target.exitEvidencePhotoDataUrl = input.exitEvidencePhotoDataUrl;
  }
  target.updatedAt = new Date().toISOString();
  target.updatedBy = actor.name;

  appendAudit(
    db,
    actor,
    'RECORD_EXIT',
    target.id,
    `Employee exit recorded for ${target.employeeName} (${target.employeeCode}) at ${input.gateLocation || target.gateLocation}.`,
    { deviceId: input.deviceId, gateLocation: input.gateLocation || target.gateLocation }
  );

  return { ok: true, movement: target };
}

function processVehicleEntry(
  db: PortalDatabase,
  actor: { email: string; name: string; role: UserRole },
  input: {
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
    eventTime?: string;
    localTxId?: string;
  }
): { ok: true; movement: GateMovement } | { ok: false; code: string; error: string } {
  const norm = normalizeVehicleNumber(input.vehicleNumber || '');
  if (norm.length < 4) {
    return { ok: false, code: 'INVALID_VEHICLE', error: 'Enter a valid vehicle registration number.' };
  }

  const duplicate = db.movements.find(
    (m) =>
      m.category === 'VEHICLE' &&
      m.normalizedVehicleNumber === norm &&
      (m.status === 'OPEN' || m.status === 'OVERDUE')
  );
  if (duplicate) {
    return {
      ok: false,
      code: 'DUPLICATE_OPEN_VEHICLE',
      error: `Duplicate vehicle entry prevented: ${input.vehicleNumber.toUpperCase()} already has an open entry (${duplicate.id}).`,
    };
  }

  const eventIso = input.eventTime || new Date().toISOString();
  const movement: GateMovement = {
    id: nextMovementId(db, eventIso),
    localTxId: input.localTxId,
    category: 'VEHICLE',
    direction: 'INWARD',
    status: 'OPEN',
    gateLocation: input.gateLocation || db.config.defaultGateLocation,
    operationMode: 'FIXED_DAILY',
    entryTime: eventIso,
    vehicleNumber: input.vehicleNumber.trim().toUpperCase(),
    normalizedVehicleNumber: norm,
    vehicleType: input.vehicleType.trim(),
    driverName: input.driverName.trim(),
    driverMobile: input.driverMobile.trim(),
    helperName: input.helperName?.trim() || undefined,
    transporter: input.transporter.trim(),
    purpose: input.purpose.trim(),
    linkedPassRef: input.linkedPassRef?.trim() || undefined,
    warningStatus: 'NONE',
    remarks: input.remarks?.trim() || undefined,
    evidencePhotoDataUrl: input.evidencePhotoDataUrl,
    operatorEmail: actor.email,
    operatorName: actor.name,
    operatorRole: actor.role,
    deviceId: input.deviceId || 'GATE-WEB',
    syncStatus: 'SYNCED',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    updatedBy: actor.name,
  };

  db.movements.unshift(movement);
  appendAudit(
    db,
    actor,
    'CREATE_MOVEMENT',
    movement.id,
    `Vehicle entry recorded for ${movement.vehicleNumber} (${movement.vehicleType}), Driver: ${movement.driverName}.`,
    { deviceId: movement.deviceId, gateLocation: movement.gateLocation }
  );

  return { ok: true, movement };
}

function processVehicleExit(
  db: PortalDatabase,
  actor: { email: string; name: string; role: UserRole },
  input: {
    movementId: string;
    gateLocation: string;
    exitRemarks?: string;
    exitEvidencePhotoDataUrl?: string;
    deviceId: string;
    eventTime?: string;
  }
): { ok: true; movement: GateMovement } | { ok: false; code: string; error: string } {
  const target = db.movements.find((m) => m.id === input.movementId && m.category === 'VEHICLE');
  if (!target) {
    return {
      ok: false,
      code: 'VEHICLE_ENTRY_REQUIRED',
      error: 'Vehicle exit must link to an existing open vehicle entry.',
    };
  }
  if (target.status === 'CLOSED' || target.status === 'EXIT_RECORDED' || target.status === 'CANCELLED') {
    return {
      ok: false,
      code: 'DUPLICATE_VEHICLE_EXIT',
      error: `Duplicate exit prevented: Vehicle movement ${target.id} is already ${target.status}.`,
    };
  }

  const exitIso = input.eventTime || new Date().toISOString();
  target.status = 'CLOSED';
  target.exitTime = exitIso;
  target.exitRemarks = input.exitRemarks?.trim() || undefined;
  if (input.exitEvidencePhotoDataUrl) {
    target.exitEvidencePhotoDataUrl = input.exitEvidencePhotoDataUrl;
  }
  target.updatedAt = new Date().toISOString();
  target.updatedBy = actor.name;

  appendAudit(
    db,
    actor,
    'RECORD_EXIT',
    target.id,
    `Vehicle exit recorded for ${target.vehicleNumber} linked to open entry ${target.id}.`,
    { deviceId: input.deviceId, gateLocation: input.gateLocation || target.gateLocation }
  );

  return { ok: true, movement: target };
}

function processChallanExit(
  db: PortalDatabase,
  actor: { email: string; name: string; role: UserRole },
  input: {
    challanNo: string;
    gateLocation: string;
    checkedQuantities: { equipmentId: string; checkedQty: number }[];
    driverAcknowledgement?: string;
    remarks?: string;
    evidencePhotoDataUrl?: string;
    deviceId: string;
    eventTime?: string;
    localTxId?: string;
  }
): { ok: true; movement: GateMovement; challan: AssetChallan } | { ok: false; code: string; error: string } {
  const challan = db.challans.find(
    (c) => c.challanNo.toUpperCase() === String(input.challanNo || '').trim().toUpperCase()
  );
  if (!challan) {
    return { ok: false, code: 'CHALLAN_NOT_FOUND', error: `Challan ${input.challanNo} not found.` };
  }
  if (challan.status !== 'APPROVED') {
    appendAudit(
      db,
      actor,
      'EXCEPTION_BLOCKED',
      challan.challanNo,
      `Blocked Gate exit attempt on challan ${challan.challanNo} with status ${challan.status}.`,
      { deviceId: input.deviceId, gateLocation: input.gateLocation }
    );
    return {
      ok: false,
      code: 'CHALLAN_NOT_APPROVED',
      error: `Exit rejected: Challan ${challan.challanNo} status is ${challan.status}. Approved challan required.`,
    };
  }

  for (const item of challan.items) {
    const match = (input.checkedQuantities || []).find((q) => q.equipmentId === item.equipmentId);
    if (!match || Number(match.checkedQty) !== Number(item.qty)) {
      appendAudit(
        db,
        actor,
        'EXCEPTION_BLOCKED',
        challan.challanNo,
        `Blocked Gate exit on ${challan.challanNo}: quantity mismatch for ${item.equipmentId} (expected ${item.qty}, checked ${match?.checkedQty ?? 'missing'}).`,
        { deviceId: input.deviceId, gateLocation: input.gateLocation }
      );
      return {
        ok: false,
        code: 'QUANTITY_MISMATCH',
        error: `Exit rejected: Verified quantity for ${item.equipmentId} (${match?.checkedQty ?? 0}) does not match approved quantity (${item.qty}). Gate cannot alter approved IDs or quantities.`,
      };
    }
  }

  const eventIso = input.eventTime || new Date().toISOString();
  const movementId = nextMovementId(db, eventIso);
  const summary = challan.items.map((i) => `${i.equipmentId} (${i.qty} ${i.unit})`).join(', ');
  const isReturnable = challan.movementClass === 'RETURNABLE';

  const movement: GateMovement = {
    id: movementId,
    localTxId: input.localTxId,
    category: 'TOOL_EQUIPMENT',
    direction: 'OUTWARD',
    status: isReturnable ? 'OPEN' : 'CLOSED',
    gateLocation: input.gateLocation || challan.gateLocation || db.config.defaultGateLocation,
    operationMode: 'FIXED_DAILY',
    entryTime: eventIso,
    exitTime: isReturnable ? undefined : eventIso,
    expectedReturnDate: challan.expectedReturnDate,
    challanNo: challan.challanNo,
    equipmentSummary: summary,
    checkedQuantities: input.checkedQuantities,
    vehicleNumber: challan.vehicleNumber,
    normalizedVehicleNumber: normalizeVehicleNumber(challan.vehicleNumber || ''),
    driverName: challan.driverName,
    purpose: challan.purpose,
    warningStatus: 'NONE',
    remarks: input.remarks?.trim() || `Verified against approved challan ${challan.challanNo}`,
    evidencePhotoDataUrl: input.evidencePhotoDataUrl,
    operatorEmail: actor.email,
    operatorName: actor.name,
    operatorRole: actor.role,
    deviceId: input.deviceId || 'GATE-WEB',
    syncStatus: 'SYNCED',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    updatedBy: actor.name,
  };

  challan.status = isReturnable ? 'USED' : 'CLOSED';
  challan.gateMovementId = movementId;
  challan.gateLocation = movement.gateLocation;
  challan.gateVerifiedBy = actor.name;
  challan.gateVerifiedAt = eventIso;
  challan.actualExitDateTime = eventIso;
  challan.driverAcknowledgement = input.driverAcknowledgement?.trim() || challan.driverName;
  challan.driverAckAt = eventIso;
  challan.gateClosureStatus = isReturnable ? 'OPEN' : 'NON_RETURNABLE_CLOSED';
  if (!isReturnable) {
    challan.closedBy = actor.name;
    challan.closedDateTime = eventIso;
    challan.closureRemarks = 'Non-returnable outward movement verified & closed at Gate.';
  }
  for (const item of challan.items) {
    item.quantityChecked = item.qty;
  }

  db.movements.unshift(movement);
  appendAudit(
    db,
    actor,
    'CHALLAN_VERIFIED_EXIT',
    challan.challanNo,
    `Verified outward tool/equipment exit for ${challan.challanNo} (${summary}) under Gate Movement ${movementId}.`,
    { deviceId: movement.deviceId, gateLocation: movement.gateLocation }
  );

  return { ok: true, movement, challan };
}

function processChallanReturn(
  db: PortalDatabase,
  actor: { email: string; name: string; role: UserRole },
  input: {
    challanNo: string;
    securityInDate: string;
    conditionAtReturn: string;
    receivingPerson: string;
    closureRemarks?: string;
    gateLocation: string;
    exitEvidencePhotoDataUrl?: string;
    deviceId: string;
    eventTime?: string;
  }
): { ok: true; challan: AssetChallan; movement?: GateMovement } | { ok: false; code: string; error: string } {
  const challan = db.challans.find(
    (c) => c.challanNo.toUpperCase() === String(input.challanNo || '').trim().toUpperCase()
  );
  if (!challan) {
    return { ok: false, code: 'CHALLAN_NOT_FOUND', error: `Challan ${input.challanNo} not found.` };
  }
  if (challan.status === 'CLOSED' || challan.status === 'CANCELLED') {
    return { ok: false, code: 'CHALLAN_ALREADY_CLOSED', error: `Challan ${challan.challanNo} is already ${challan.status}.` };
  }
  if (challan.status !== 'USED') {
    return { ok: false, code: 'CHALLAN_NOT_OUT', error: `Challan ${challan.challanNo} has not exited yet (status: ${challan.status}).` };
  }

  const returnIso = input.eventTime || new Date().toISOString();
  const returnRef = `RET-${challan.challanNo}`;
  challan.status = 'CLOSED';
  challan.securityInDate = input.securityInDate || returnIso.slice(0, 10);
  challan.actualReturnDateTime = returnIso;
  challan.returnChallanReference = returnRef;
  challan.gateClosureStatus = 'RETURNED_CLOSED';
  challan.conditionAtReturn = input.conditionAtReturn.trim() || 'Good';
  challan.receivingPerson = input.receivingPerson.trim() || challan.responsibleBalsonsPerson;
  challan.receivingAckAt = returnIso;
  challan.closureRemarks = input.closureRemarks?.trim() || 'All returnable items verified and closed at Gate.';
  challan.closedBy = actor.name;
  challan.closedDateTime = returnIso;

  const movement = db.movements.find((m) => m.challanNo === challan.challanNo && m.category === 'TOOL_EQUIPMENT');
  if (movement) {
    movement.status = 'CLOSED';
    movement.exitTime = returnIso;
    movement.exitRemarks = `Return closure recorded (${challan.conditionAtReturn}). ${challan.closureRemarks}`;
    if (input.exitEvidencePhotoDataUrl) {
      movement.exitEvidencePhotoDataUrl = input.exitEvidencePhotoDataUrl;
    }
    movement.updatedAt = new Date().toISOString();
    movement.updatedBy = actor.name;
  }

  appendAudit(
    db,
    actor,
    'CHALLAN_RETURN_CLOSED',
    challan.challanNo,
    `Return closure completed for ${challan.challanNo} (Security In Date: ${challan.securityInDate}, Condition: ${challan.conditionAtReturn}).`,
    { deviceId: input.deviceId, gateLocation: input.gateLocation || challan.gateLocation }
  );

  return { ok: true, challan, movement };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  app.get('/api/ping', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({ ok: true, ts: Date.now() });
  });

  app.get('/api/auth/status', (_req, res) => {
    const db = loadDatabase();
    res.json({
      initialized: isPortalInitialized(db),
      hasEnvPasscodes: Boolean(getEnvPasscode('ADMIN') && getEnvPasscode('GATE_SUPERVISOR')),
    });
  });

  app.post('/api/auth/bootstrap', (req, res) => {
    const db = loadDatabase();
    if (isPortalInitialized(db)) {
      res.status(409).json({ error: 'Portal credentials have already been initialized.' });
      return;
    }
    const adminPasscode = String(req.body?.adminPasscode || '');
    const supervisorPasscode = String(req.body?.supervisorPasscode || '');
    const adminName = String(req.body?.adminName || 'BALSONS Portal Admin').trim();
    const supervisorName = String(req.body?.supervisorName || 'JTRWF Gate Supervisor').trim();

    if (adminPasscode.length < 6 || supervisorPasscode.length < 6) {
      res.status(400).json({ error: 'Passcodes must be at least 6 characters long.' });
      return;
    }

    db.credentials.adminHash = hashPassword(adminPasscode);
    db.credentials.supervisorHash = hashPassword(supervisorPasscode);
    db.credentials.adminName = adminName;
    db.credentials.supervisorName = supervisorName;
    saveDatabase(db);

    const user: AuthUser = {
      id: 'USR-ADMIN-01',
      name: adminName,
      email: 'admin@balsons-jtrwf.local',
      role: 'ADMIN',
    };
    const token = signToken(user);
    res.json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const role = req.body?.role as UserRole;
    const passcode = String(req.body?.passcode || '');
    const operatorName = String(req.body?.operatorName || '').trim();
    if (role !== 'ADMIN' && role !== 'GATE_SUPERVISOR') {
      res.status(400).json({ error: 'Role must be ADMIN or GATE_SUPERVISOR.' });
      return;
    }

    const clientKey = `${req.ip || 'local'}:${role}`;
    const attempt = loginAttempts.get(clientKey);
    if (attempt && attempt.lockedUntil > Date.now()) {
      const waitSec = Math.ceil((attempt.lockedUntil - Date.now()) / 1000);
      res.status(429).json({ error: `Too many failed attempts. Try again in ${waitSec}s.` });
      return;
    }

    const db = loadDatabase();
    if (!isPortalInitialized(db)) {
      res.status(412).json({ error: 'Portal credentials are not initialized yet.' });
      return;
    }

    const envPass = getEnvPasscode(role);
    const storedHash = role === 'ADMIN' ? db.credentials.adminHash : db.credentials.supervisorHash;
    let valid = false;

    if (envPass) {
      valid = safeEqualText(passcode, envPass);
    } else if (storedHash) {
      valid = verifyPasswordHash(passcode, storedHash);
    }

    if (!valid) {
      const nextCount = (attempt?.count || 0) + 1;
      loginAttempts.set(clientKey, {
        count: nextCount,
        lockedUntil: nextCount >= 5 ? Date.now() + 120_000 : 0,
      });
      res.status(401).json({ error: 'Invalid passcode for selected role.' });
      return;
    }

    loginAttempts.delete(clientKey);
    const defaultName =
      role === 'ADMIN'
        ? db.credentials.adminName || 'BALSONS Portal Admin'
        : db.credentials.supervisorName || 'JTRWF Gate Supervisor';

    const user: AuthUser = {
      id: role === 'ADMIN' ? 'USR-ADMIN-01' : 'USR-SUP-01',
      name: operatorName || defaultName,
      email: role === 'ADMIN' ? 'admin@balsons-jtrwf.local' : 'supervisor@balsons-jtrwf.local',
      role,
    };

    const token = signToken(user);
    res.json({ token, user });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  app.get('/api/portal/state', requireAuth, (_req: AuthenticatedRequest, res) => {
    const db = loadDatabase();
    refreshOverdueStatuses(db);
    saveDatabase(db);
    res.json({
      employees: db.employees,
      challans: db.challans,
      movements: db.movements,
      conflicts: db.conflicts,
      auditLogs: db.auditLogs,
      config: db.config,
      signOffs: db.signOffs,
      serverTime: new Date().toISOString(),
    });
  });

  app.post('/api/movements/employee/entry', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const db = loadDatabase();
      const photo = validatePhotoSize(req.body?.evidencePhotoDataUrl);
      const result = processEmployeeEntry(db, req.user!, {
        employeeCode: String(req.body?.employeeCode || ''),
        gateLocation: String(req.body?.gateLocation || db.config.defaultGateLocation),
        remarks: req.body?.remarks ? String(req.body.remarks) : undefined,
        evidencePhotoDataUrl: photo,
        deviceId: String(req.body?.deviceId || 'GATE-WEB'),
      });
      if (!result.ok) {
        res.status(400).json({ error: result.error, code: result.code });
        return;
      }
      saveDatabase(db);
      res.json({ movement: result.movement });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to record employee entry.' });
    }
  });

  app.post('/api/movements/employee/exit', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const db = loadDatabase();
      const photo = validatePhotoSize(req.body?.exitEvidencePhotoDataUrl);
      const result = processEmployeeExit(db, req.user!, {
        movementId: req.body?.movementId ? String(req.body.movementId) : undefined,
        employeeCode: req.body?.employeeCode ? String(req.body.employeeCode) : undefined,
        gateLocation: String(req.body?.gateLocation || db.config.defaultGateLocation),
        exitRemarks: req.body?.exitRemarks ? String(req.body.exitRemarks) : undefined,
        exitEvidencePhotoDataUrl: photo,
        deviceId: String(req.body?.deviceId || 'GATE-WEB'),
      });
      if (!result.ok) {
        res.status(400).json({ error: result.error, code: result.code });
        return;
      }
      saveDatabase(db);
      res.json({ movement: result.movement });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to record employee exit.' });
    }
  });

  app.post('/api/movements/vehicle/entry', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const db = loadDatabase();
      const photo = validatePhotoSize(req.body?.evidencePhotoDataUrl);
      const { vehicleNumber, vehicleType, driverName, driverMobile, transporter, purpose } = req.body || {};
      if (!vehicleNumber || !vehicleType || !driverName || !driverMobile || !transporter || !purpose) {
        res.status(400).json({ error: 'Vehicle number, type, driver name, mobile, transporter, and purpose are required.' });
        return;
      }
      const result = processVehicleEntry(db, req.user!, {
        vehicleNumber: String(vehicleNumber),
        vehicleType: String(vehicleType),
        driverName: String(driverName),
        driverMobile: String(driverMobile),
        helperName: req.body?.helperName ? String(req.body.helperName) : undefined,
        transporter: String(transporter),
        purpose: String(purpose),
        linkedPassRef: req.body?.linkedPassRef ? String(req.body.linkedPassRef) : undefined,
        gateLocation: String(req.body?.gateLocation || db.config.defaultGateLocation),
        remarks: req.body?.remarks ? String(req.body.remarks) : undefined,
        evidencePhotoDataUrl: photo,
        deviceId: String(req.body?.deviceId || 'GATE-WEB'),
      });
      if (!result.ok) {
        res.status(400).json({ error: result.error, code: result.code });
        return;
      }
      saveDatabase(db);
      res.json({ movement: result.movement });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to record vehicle entry.' });
    }
  });

  app.post('/api/movements/vehicle/exit', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const db = loadDatabase();
      const photo = validatePhotoSize(req.body?.exitEvidencePhotoDataUrl);
      const result = processVehicleExit(db, req.user!, {
        movementId: String(req.body?.movementId || ''),
        gateLocation: String(req.body?.gateLocation || db.config.defaultGateLocation),
        exitRemarks: req.body?.exitRemarks ? String(req.body.exitRemarks) : undefined,
        exitEvidencePhotoDataUrl: photo,
        deviceId: String(req.body?.deviceId || 'GATE-WEB'),
      });
      if (!result.ok) {
        res.status(400).json({ error: result.error, code: result.code });
        return;
      }
      saveDatabase(db);
      res.json({ movement: result.movement });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to record vehicle exit.' });
    }
  });

  app.post('/api/movements/challan/exit', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const db = loadDatabase();
      const photo = validatePhotoSize(req.body?.evidencePhotoDataUrl);
      const result = processChallanExit(db, req.user!, {
        challanNo: String(req.body?.challanNo || ''),
        gateLocation: String(req.body?.gateLocation || db.config.defaultGateLocation),
        checkedQuantities: Array.isArray(req.body?.checkedQuantities) ? req.body.checkedQuantities : [],
        driverAcknowledgement: req.body?.driverAcknowledgement ? String(req.body.driverAcknowledgement) : undefined,
        remarks: req.body?.remarks ? String(req.body.remarks) : undefined,
        evidencePhotoDataUrl: photo,
        deviceId: String(req.body?.deviceId || 'GATE-WEB'),
      });
      if (!result.ok) {
        saveDatabase(db);
        res.status(400).json({ error: result.error, code: result.code });
        return;
      }
      saveDatabase(db);
      res.json({ movement: result.movement, challan: result.challan });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to verify challan exit.' });
    }
  });

  app.post('/api/movements/challan/return', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const db = loadDatabase();
      const photo = validatePhotoSize(req.body?.exitEvidencePhotoDataUrl);
      const result = processChallanReturn(db, req.user!, {
        challanNo: String(req.body?.challanNo || ''),
        securityInDate: String(req.body?.securityInDate || new Date().toISOString().slice(0, 10)),
        conditionAtReturn: String(req.body?.conditionAtReturn || 'Good'),
        receivingPerson: String(req.body?.receivingPerson || ''),
        closureRemarks: req.body?.closureRemarks ? String(req.body.closureRemarks) : undefined,
        gateLocation: String(req.body?.gateLocation || db.config.defaultGateLocation),
        exitEvidencePhotoDataUrl: photo,
        deviceId: String(req.body?.deviceId || 'GATE-WEB'),
      });
      if (!result.ok) {
        res.status(400).json({ error: result.error, code: result.code });
        return;
      }
      saveDatabase(db);
      res.json({ challan: result.challan, movement: result.movement });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to record return closure.' });
    }
  });

  app.patch('/api/movements/:id/correct', requireAuth, (req: AuthenticatedRequest, res) => {
    const db = loadDatabase();
    const mov = db.movements.find((m) => m.id === req.params.id);
    if (!mov) {
      res.status(404).json({ error: 'Movement record not found.' });
      return;
    }
    const reason = String(req.body?.correctionReason || '').trim();
    if (reason.length < 5) {
      res.status(400).json({ error: 'A detailed correction reason (minimum 5 characters) is mandatory.' });
      return;
    }

    const beforeStatus = mov.status;
    const beforeGate = mov.gateLocation;
    const beforeRemarks = mov.remarks || '';

    if (req.body?.gateLocation) mov.gateLocation = String(req.body.gateLocation).trim();
    if (req.body?.remarks !== undefined) mov.remarks = String(req.body.remarks).trim();
    if (req.body?.exitRemarks !== undefined) mov.exitRemarks = String(req.body.exitRemarks).trim();
    if (req.body?.status === 'CLOSED' && (mov.status === 'OPEN' || mov.status === 'OVERDUE')) {
      mov.status = 'CLOSED';
      mov.exitTime = mov.exitTime || new Date().toISOString();
    }
    mov.correctionReason = reason;
    mov.updatedAt = new Date().toISOString();
    mov.updatedBy = req.user!.name;

    appendAudit(
      db,
      req.user!,
      'CORRECTION',
      mov.id,
      `Correction applied (${beforeStatus} -> ${mov.status}, Gate: ${beforeGate} -> ${mov.gateLocation}). Reason: ${reason}. Prev remarks: "${beforeRemarks}"`,
      { deviceId: String(req.body?.deviceId || mov.deviceId), gateLocation: mov.gateLocation }
    );
    saveDatabase(db);
    res.json({ movement: mov });
  });

  app.post('/api/challans', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const db = loadDatabase();
    const body = req.body || {};
    const itemsRaw = Array.isArray(body.items) ? body.items : [];
    if (itemsRaw.length === 0) {
      res.status(400).json({ error: 'At least one tool or equipment item is required.' });
      return;
    }
    const challanNo = nextChallanNo(db);
    const nowIso = new Date().toISOString();
    const approveNow = Boolean(body.approveImmediately);
    const movementClass = body.movementClass === 'NON_RETURNABLE' ? 'NON_RETURNABLE' : 'RETURNABLE';

    const challan: AssetChallan = {
      challanNo,
      challanDate: nowIso.slice(0, 10),
      projectCode: 'JTRWF',
      movementType: 'OUTWARD',
      movementClass,
      gateLocation: String(body.gateLocation || db.config.defaultGateLocation),
      approvalReference: approveNow ? `APR-ADM-${Date.now().toString().slice(-6)}` : 'PENDING-APPROVAL',
      status: approveNow ? 'APPROVED' : 'DRAFT',
      assetFrom: String(
        body.assetFrom ||
          'BALSONS HEAVY LIFT AND SHIFT AT-MANJAR WADI, PO- RANJANI TAKL-JUNNER DIST-PUNE-410504'
      ).trim(),
      fromGstNo: String(body.fromGstNo || '27AOZPM9947H2ZS').trim(),
      assetTo: String(body.assetTo || '').trim(),
      toGstNo: String(body.toGstNo || '19AAACC5823E2ZV').trim(),
      challanNote: body.challanNote ? String(body.challanNote).trim() : undefined,
      responsibleTransporter: String(body.responsibleTransporter || 'BALSONS Internal Fleet').trim(),
      responsibleBalsonsPerson: String(body.responsibleBalsonsPerson || '').trim(),
      purpose: String(body.purpose || '').trim(),
      expectedReturnDate: movementClass === 'RETURNABLE' ? String(body.expectedReturnDate || '') : undefined,
      relatedStoresReference: String(body.relatedStoresReference || 'STR-MANUAL').trim(),
      vehicleNumber: String(body.vehicleNumber || '').trim().toUpperCase(),
      vehicleType: String(body.vehicleType || 'Utility Pickup').trim(),
      driverName: String(body.driverName || '').trim(),
      driverMobile: String(body.driverMobile || '').trim(),
      helperName: String(body.helperName || '—').trim(),
      externalMovementReference: String(body.externalMovementReference || '').trim(),
      items: itemsRaw.map((item: Record<string, unknown>, idx: number) => ({
        srNo: idx + 1,
        equipmentId: String(item.equipmentId || '').trim().toUpperCase(),
        description: String(item.description || '').trim(),
        brandModel: String(item.brandModel || '—').trim(),
        serialNumber: String(item.serialNumber || '—').trim(),
        sizeDimensions: item.sizeDimensions ? String(item.sizeDimensions).trim() : undefined,
        qty: Math.max(1, Number(item.qty) || 1),
        unit: String(item.unit || 'Nos').trim(),
        condition: String(item.condition || 'Good').trim(),
        returnable: movementClass === 'RETURNABLE',
        remarks: String(item.remarks || '').trim(),
      })),
      preparedBy: req.user!.name,
      preparedAt: nowIso,
      storesLead: approveNow ? `${req.user!.name} (Admin Approval)` : undefined,
      storesLeadAt: approveNow ? nowIso : undefined,
      authorisedSignatory: approveNow ? String(body.authorisedSignatory || 'PRASHANT') : undefined,
      printCount: 0,
    };

    if (!challan.assetTo || !challan.responsibleBalsonsPerson || !challan.purpose) {
      res.status(400).json({ error: 'Asset To, Responsible BALSONS Person, and Purpose are required.' });
      return;
    }

    db.challans.unshift(challan);
    appendAudit(
      db,
      req.user!,
      approveNow ? 'CHALLAN_APPROVED' : 'CHALLAN_CREATED',
      challan.challanNo,
      `Created challan ${challan.challanNo} (${challan.movementClass}, ${challan.items.length} item line(s))${approveNow ? ' with immediate approval' : ' as Draft'}.`,
      { gateLocation: challan.gateLocation }
    );
    saveDatabase(db);
    res.json({ challan });
  });

  app.post('/api/challans/:challanNo/approve', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const db = loadDatabase();
    const challan = db.challans.find((c) => c.challanNo === req.params.challanNo);
    if (!challan) {
      res.status(404).json({ error: 'Challan not found.' });
      return;
    }
    if (challan.status !== 'DRAFT') {
      res.status(400).json({ error: `Cannot approve challan in ${challan.status} status.` });
      return;
    }
    const nowIso = new Date().toISOString();
    challan.status = 'APPROVED';
    challan.approvalReference = String(req.body?.approvalReference || `APR-ADM-${Date.now().toString().slice(-6)}`);
    challan.storesLead = String(req.body?.storesLead || req.user!.name);
    challan.storesLeadAt = nowIso;
    challan.siteIncharge = challan.movementClass === 'NON_RETURNABLE' ? req.user!.name : challan.siteIncharge;
    challan.siteInchargeAt = challan.movementClass === 'NON_RETURNABLE' ? nowIso : challan.siteInchargeAt;
    challan.authorisedSignatory = 'BALSONS JTRWF Authorised Signatory';

    appendAudit(
      db,
      req.user!,
      'CHALLAN_APPROVED',
      challan.challanNo,
      `Approved challan ${challan.challanNo} (${challan.approvalReference}).`,
      { gateLocation: challan.gateLocation }
    );
    saveDatabase(db);
    res.json({ challan });
  });

  app.post('/api/challans/:challanNo/cancel', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const db = loadDatabase();
    const challan = db.challans.find((c) => c.challanNo === req.params.challanNo);
    if (!challan) {
      res.status(404).json({ error: 'Challan not found.' });
      return;
    }
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) {
      res.status(400).json({ error: 'Cancellation reason (min 5 characters) is required.' });
      return;
    }
    if (challan.status === 'USED' || challan.status === 'CLOSED') {
      res.status(400).json({ error: `Cannot cancel challan already ${challan.status}.` });
      return;
    }
    challan.status = 'CANCELLED';
    challan.gateClosureStatus = 'CANCELLED';
    challan.cancellationReason = reason;
    appendAudit(
      db,
      req.user!,
      'CHALLAN_CANCELLED',
      challan.challanNo,
      `Cancelled challan ${challan.challanNo}. Reason: ${reason}`,
      { gateLocation: challan.gateLocation }
    );
    saveDatabase(db);
    res.json({ challan });
  });

  app.post('/api/challans/:challanNo/print', requireAuth, (req: AuthenticatedRequest, res) => {
    const db = loadDatabase();
    const challan = db.challans.find((c) => c.challanNo === req.params.challanNo);
    if (!challan) {
      res.status(404).json({ error: 'Challan not found.' });
      return;
    }
    if (challan.status === 'DRAFT' || challan.status === 'CANCELLED') {
      res.status(400).json({ error: `Unapproved or cancelled challan (${challan.status}) cannot be printed as an approved Gate pass.` });
      return;
    }
    challan.printCount += 1;
    appendAudit(
      db,
      req.user!,
      'CHALLAN_PRINTED',
      challan.challanNo,
      `Printed/previewed A4 challan ${challan.challanNo} (print count: ${challan.printCount}).`,
      { gateLocation: challan.gateLocation }
    );
    saveDatabase(db);
    res.json({ challan });
  });

  app.post('/api/sync', requireAuth, (req: AuthenticatedRequest, res) => {
    const db = loadDatabase();
    const txs = Array.isArray(req.body?.transactions) ? (req.body.transactions as OfflineTransaction[]) : [];
    const results: {
      local_tx_id: string;
      sync_status: 'SYNCED' | 'CONFLICT_REVIEW' | 'FAILED';
      movementId?: string;
      conflictId?: string;
      error?: string;
    }[] = [];

    for (const tx of txs) {
      if (!tx || !tx.local_tx_id) continue;

      const existing = db.processedLocalTx[tx.local_tx_id];
      if (existing) {
        results.push({
          local_tx_id: tx.local_tx_id,
          sync_status: existing.syncStatus,
          movementId: existing.movementId,
          conflictId: existing.conflictId,
        });
        continue;
      }

      const actor = {
        email: req.user!.email,
        name: tx.operator_name || req.user!.name,
        role: req.user!.role,
      };
      const payload = tx.payload || {};

      let outcome: { ok: boolean; movementId?: string; error?: string } = { ok: false, error: 'Unsupported offline movement type.' };

      if (tx.movement_type === 'EMPLOYEE_ENTRY') {
        const r = processEmployeeEntry(db, actor, {
          employeeCode: String(payload.employeeCode || ''),
          gateLocation: String(payload.gateLocation || db.config.defaultGateLocation),
          remarks: payload.remarks ? String(payload.remarks) : undefined,
          evidencePhotoDataUrl: validatePhotoSize(payload.evidencePhotoDataUrl),
          deviceId: tx.device_id,
          eventTime: tx.original_event_time,
          localTxId: tx.local_tx_id,
        });
        outcome = r.ok ? { ok: true, movementId: r.movement.id } : { ok: false, error: r.error };
      } else if (tx.movement_type === 'EMPLOYEE_EXIT') {
        const r = processEmployeeExit(db, actor, {
          movementId: payload.movementId ? String(payload.movementId) : undefined,
          employeeCode: payload.employeeCode ? String(payload.employeeCode) : undefined,
          gateLocation: String(payload.gateLocation || db.config.defaultGateLocation),
          exitRemarks: payload.exitRemarks ? String(payload.exitRemarks) : undefined,
          exitEvidencePhotoDataUrl: validatePhotoSize(payload.exitEvidencePhotoDataUrl),
          deviceId: tx.device_id,
          eventTime: tx.original_event_time,
        });
        outcome = r.ok ? { ok: true, movementId: r.movement.id } : { ok: false, error: r.error };
      } else if (tx.movement_type === 'VEHICLE_ENTRY') {
        const r = processVehicleEntry(db, actor, {
          vehicleNumber: String(payload.vehicleNumber || ''),
          vehicleType: String(payload.vehicleType || 'Utility'),
          driverName: String(payload.driverName || ''),
          driverMobile: String(payload.driverMobile || ''),
          helperName: payload.helperName ? String(payload.helperName) : undefined,
          transporter: String(payload.transporter || ''),
          purpose: String(payload.purpose || ''),
          linkedPassRef: payload.linkedPassRef ? String(payload.linkedPassRef) : undefined,
          gateLocation: String(payload.gateLocation || db.config.defaultGateLocation),
          remarks: payload.remarks ? String(payload.remarks) : undefined,
          evidencePhotoDataUrl: validatePhotoSize(payload.evidencePhotoDataUrl),
          deviceId: tx.device_id,
          eventTime: tx.original_event_time,
          localTxId: tx.local_tx_id,
        });
        outcome = r.ok ? { ok: true, movementId: r.movement.id } : { ok: false, error: r.error };
      } else if (tx.movement_type === 'VEHICLE_EXIT') {
        const r = processVehicleExit(db, actor, {
          movementId: String(payload.movementId || ''),
          gateLocation: String(payload.gateLocation || db.config.defaultGateLocation),
          exitRemarks: payload.exitRemarks ? String(payload.exitRemarks) : undefined,
          exitEvidencePhotoDataUrl: validatePhotoSize(payload.exitEvidencePhotoDataUrl),
          deviceId: tx.device_id,
          eventTime: tx.original_event_time,
        });
        outcome = r.ok ? { ok: true, movementId: r.movement.id } : { ok: false, error: r.error };
      } else if (tx.movement_type === 'CHALLAN_EXIT') {
        const r = processChallanExit(db, actor, {
          challanNo: String(payload.challanNo || ''),
          gateLocation: String(payload.gateLocation || db.config.defaultGateLocation),
          checkedQuantities: Array.isArray(payload.checkedQuantities) ? (payload.checkedQuantities as { equipmentId: string; checkedQty: number }[]) : [],
          driverAcknowledgement: payload.driverAcknowledgement ? String(payload.driverAcknowledgement) : undefined,
          remarks: payload.remarks ? String(payload.remarks) : undefined,
          evidencePhotoDataUrl: validatePhotoSize(payload.evidencePhotoDataUrl),
          deviceId: tx.device_id,
          eventTime: tx.original_event_time,
          localTxId: tx.local_tx_id,
        });
        outcome = r.ok ? { ok: true, movementId: r.movement.id } : { ok: false, error: r.error };
      } else if (tx.movement_type === 'CHALLAN_RETURN') {
        const r = processChallanReturn(db, actor, {
          challanNo: String(payload.challanNo || ''),
          securityInDate: String(payload.securityInDate || tx.original_event_time.slice(0, 10)),
          conditionAtReturn: String(payload.conditionAtReturn || 'Good'),
          receivingPerson: String(payload.receivingPerson || ''),
          closureRemarks: payload.closureRemarks ? String(payload.closureRemarks) : undefined,
          gateLocation: String(payload.gateLocation || db.config.defaultGateLocation),
          exitEvidencePhotoDataUrl: validatePhotoSize(payload.exitEvidencePhotoDataUrl),
          deviceId: tx.device_id,
          eventTime: tx.original_event_time,
        });
        outcome = r.ok ? { ok: true, movementId: r.movement?.id } : { ok: false, error: r.error };
      }

      if (outcome.ok) {
        db.processedLocalTx[tx.local_tx_id] = {
          syncStatus: 'SYNCED',
          movementId: outcome.movementId,
          processedAt: new Date().toISOString(),
        };
        appendAudit(
          db,
          actor,
          'OFFLINE_SYNC',
          outcome.movementId || tx.local_tx_id,
          `Synchronized offline ${tx.movement_type} (${tx.local_tx_id}) preserving event time ${tx.original_event_time}.`,
          { deviceId: tx.device_id }
        );
        results.push({
          local_tx_id: tx.local_tx_id,
          sync_status: 'SYNCED',
          movementId: outcome.movementId,
        });
      } else {
        const conflict: ConflictRecord = {
          id: nextConflictId(),
          localTxId: tx.local_tx_id,
          deviceId: tx.device_id,
          operatorEmail: tx.operator_email,
          operatorName: tx.operator_name,
          movementType: tx.movement_type,
          originalEventTime: tx.original_event_time,
          reason: outcome.error || 'State conflict during offline synchronization.',
          payload,
          status: 'PENDING_ADMIN',
          createdAt: new Date().toISOString(),
        };
        db.conflicts.unshift(conflict);
        db.processedLocalTx[tx.local_tx_id] = {
          syncStatus: 'CONFLICT_REVIEW',
          conflictId: conflict.id,
          processedAt: new Date().toISOString(),
        };
        appendAudit(
          db,
          actor,
          'CONFLICT_DETECTED',
          conflict.id,
          `Offline sync conflict for ${tx.local_tx_id} (${tx.movement_type}): ${conflict.reason}`,
          { deviceId: tx.device_id }
        );
        results.push({
          local_tx_id: tx.local_tx_id,
          sync_status: 'CONFLICT_REVIEW',
          conflictId: conflict.id,
          error: conflict.reason,
        });
      }
    }

    saveDatabase(db);
    res.json({ results });
  });

  app.post('/api/conflicts/:id/resolve', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const db = loadDatabase();
    const conflict = db.conflicts.find((c) => c.id === req.params.id);
    if (!conflict) {
      res.status(404).json({ error: 'Conflict record not found.' });
      return;
    }
    if (conflict.status !== 'PENDING_ADMIN') {
      res.status(400).json({ error: 'Conflict has already been resolved.' });
      return;
    }
    const resolution = String(req.body?.resolution || 'KEEP_SERVER');
    const note = String(req.body?.resolutionNote || '').trim();
    if (note.length < 3) {
      res.status(400).json({ error: 'Resolution note is required.' });
      return;
    }

    if (resolution === 'KEEP_SERVER') {
      conflict.status = 'RESOLVED_KEPT_SERVER';
    } else if (resolution === 'DISMISS') {
      conflict.status = 'DISMISSED';
    } else if (resolution === 'APPLY_OFFLINE') {
      // Force-record as a closed/audited override entry for traceability
      const overrideMov: GateMovement = {
        id: nextMovementId(db, conflict.originalEventTime),
        localTxId: conflict.localTxId,
        category: conflict.movementType.startsWith('EMPLOYEE')
          ? 'EMPLOYEE'
          : conflict.movementType.startsWith('VEHICLE')
            ? 'VEHICLE'
            : 'TOOL_EQUIPMENT',
        direction: conflict.movementType.includes('EXIT') ? 'OUTWARD' : 'INWARD',
        status: 'CLOSED',
        gateLocation: String(conflict.payload.gateLocation || db.config.defaultGateLocation),
        operationMode: 'FIXED_DAILY',
        entryTime: conflict.originalEventTime,
        exitTime: conflict.originalEventTime,
        employeeCode: conflict.payload.employeeCode ? String(conflict.payload.employeeCode) : undefined,
        vehicleNumber: conflict.payload.vehicleNumber ? String(conflict.payload.vehicleNumber) : undefined,
        challanNo: conflict.payload.challanNo ? String(conflict.payload.challanNo) : undefined,
        warningStatus: 'NONE',
        remarks: `Admin conflict override (${conflict.id}): ${note}`,
        operatorEmail: conflict.operatorEmail,
        operatorName: conflict.operatorName,
        operatorRole: 'GATE_SUPERVISOR',
        deviceId: conflict.deviceId,
        syncStatus: 'SYNCED',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        updatedBy: req.user!.name,
        correctionReason: `Admin conflict override: ${note}`,
      };
      db.movements.unshift(overrideMov);
      conflict.status = 'RESOLVED_APPLIED_OFFLINE';
    }

    conflict.resolvedBy = req.user!.name;
    conflict.resolvedAt = new Date().toISOString();
    conflict.resolutionNote = note;

    appendAudit(
      db,
      req.user!,
      'CONFLICT_RESOLVED',
      conflict.id,
      `Resolved conflict ${conflict.id} (${conflict.status}): ${note}`,
      { deviceId: conflict.deviceId }
    );
    saveDatabase(db);
    res.json({ conflict });
  });

  app.patch('/api/admin/config', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const db = loadDatabase();
    if (Array.isArray(req.body?.gateLocations) && req.body.gateLocations.length > 0) {
      db.config.gateLocations = req.body.gateLocations.map((g: unknown) => String(g).trim()).filter(Boolean);
    }
    if (req.body?.defaultGateLocation) {
      db.config.defaultGateLocation = String(req.body.defaultGateLocation).trim();
    }
    if (req.body?.overdueHoursThreshold !== undefined) {
      db.config.overdueHoursThreshold = Math.max(1, Math.min(72, Number(req.body.overdueHoursThreshold) || 12));
    }
    if (req.body?.appsScriptWebAppUrl !== undefined) {
      const rawUrl = String(req.body.appsScriptWebAppUrl || '').trim();
      if (rawUrl) {
        try {
          const parsed = new URL(rawUrl);
          if (parsed.protocol !== 'https:') {
            res.status(400).json({ error: 'Apps Script Web App URL must use https://.' });
            return;
          }
          db.config.appsScriptWebAppUrl = parsed.toString();
        } catch {
          res.status(400).json({ error: 'Invalid Apps Script Web App URL.' });
          return;
        }
      } else {
        db.config.appsScriptWebAppUrl = undefined;
      }
    }
    if (req.body?.googleSpreadsheetId !== undefined) {
      db.config.googleSpreadsheetId = String(req.body.googleSpreadsheetId || '').trim() || undefined;
    }
    if (req.body?.googleSpreadsheetTitle !== undefined) {
      db.config.googleSpreadsheetTitle = String(req.body.googleSpreadsheetTitle || '').trim() || undefined;
    }
    if (req.body?.googleDriveFolderId !== undefined) {
      db.config.googleDriveFolderId = String(req.body.googleDriveFolderId || '').trim() || undefined;
    }
    if (req.body?.googleDriveFolderName !== undefined) {
      db.config.googleDriveFolderName = String(req.body.googleDriveFolderName || '').trim() || undefined;
    }
    appendAudit(db, req.user!, 'CONFIG_UPDATED', 'GATE_CONFIG', 'Updated JTRWF Gate Portal & Workspace configuration.');
    saveDatabase(db);
    res.json({ config: db.config });
  });

  app.patch('/api/movements/:id/drive-evidence', requireAuth, (req: AuthenticatedRequest, res) => {
    const db = loadDatabase();
    const mov = db.movements.find((m) => m.id === req.params.id);
    if (!mov) {
      res.status(404).json({ error: 'Movement record not found.' });
      return;
    }
    const driveFileId = String(req.body?.driveFileId || '').trim();
    const rawLink = String(req.body?.driveWebViewLink || '').trim();
    if (!driveFileId || !rawLink) {
      res.status(400).json({ error: 'Drive file ID and link are required.' });
      return;
    }
    try {
      const parsed = new URL(rawLink);
      if (parsed.protocol !== 'https:') {
        res.status(400).json({ error: 'Drive link must use https://.' });
        return;
      }
    } catch {
      res.status(400).json({ error: 'Invalid Drive link URL.' });
      return;
    }
    mov.driveFileId = driveFileId;
    mov.driveWebViewLink = rawLink;
    mov.updatedAt = new Date().toISOString();
    mov.updatedBy = req.user!.name;
    appendAudit(db, req.user!, 'CORRECTION', mov.id, `Attached Google Drive evidence file ${driveFileId}.`);
    saveDatabase(db);
    res.json({ movement: mov });
  });

  app.get('/api/admin/diagnostics', requireAuth, requireAdmin, (_req: AuthenticatedRequest, res) => {
    const started = performance.now();
    const db = loadDatabase();
    refreshOverdueStatuses(db);
    const canonicalPayload = {
      employees: db.employees,
      challans: db.challans,
      movements: db.movements,
      conflicts: db.conflicts,
      config: db.config,
      signOffs: db.signOffs,
    };
    const stateDigest = crypto
      .createHash('sha256')
      .update(JSON.stringify(canonicalPayload))
      .digest('hex');

    res.json({
      serverTime: new Date().toISOString(),
      serverProcessingMs: Math.max(1, Math.round((performance.now() - started) * 100) / 100),
      stateDigest,
      counts: {
        employees: db.employees.length,
        challans: db.challans.length,
        movements: db.movements.length,
        conflicts: db.conflicts.length,
        pendingConflicts: db.conflicts.filter((c) => c.status === 'PENDING_ADMIN').length,
        auditLogs: db.auditLogs.length,
        signOffs: db.signOffs.length,
        processedLocalTx: Object.keys(db.processedLocalTx || {}).length,
      },
      sequenceHealth: {
        nextMovementSeq: db.sequenceCounter,
        nextChallanSeq: db.challanSequenceCounter,
        fixedDailyCompliant: db.movements.every((m) => m.operationMode === 'FIXED_DAILY'),
      },
      workspaceLinks: {
        googleSpreadsheetId: db.config.googleSpreadsheetId,
        googleSpreadsheetTitle: db.config.googleSpreadsheetTitle,
        googleDriveFolderId: db.config.googleDriveFolderId,
        appsScriptWebAppUrl: db.config.appsScriptWebAppUrl,
      },
      environment: {
        hasPersistentSessionSecret: Boolean((process.env.SESSION_SECRET || '').trim()),
        hasEnvPasscodes: Boolean(getEnvPasscode('ADMIN') && getEnvPasscode('GATE_SUPERVISOR')),
      },
    });
  });

  app.get('/api/admin/backup', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const db = loadDatabase();
    appendAudit(db, req.user!, 'BACKUP_EXPORTED', 'PORTAL_DB', 'Exported complete JSON portal backup.');
    saveDatabase(db);
    const { credentials: _omitted, ...safeSnapshot } = db;
    res.json({
      exportedAt: new Date().toISOString(),
      exportedBy: req.user!.name,
      portal: 'BALSONS_JTRWF_GATE_ENTRY_PORTAL',
      data: safeSnapshot,
    });
  });

  app.post('/api/admin/restore', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const backup = req.body?.data;
    if (!backup || !Array.isArray(backup.movements) || !Array.isArray(backup.challans) || !Array.isArray(backup.employees)) {
      res.status(400).json({ error: 'Invalid backup snapshot structure.' });
      return;
    }
    const db = loadDatabase();
    db.employees = backup.employees;
    db.challans = backup.challans;
    db.movements = backup.movements;
    db.conflicts = Array.isArray(backup.conflicts) ? backup.conflicts : [];
    db.auditLogs = Array.isArray(backup.auditLogs) ? backup.auditLogs : [];
    if (backup.config) db.config = backup.config;
    db.signOffs = Array.isArray(backup.signOffs) ? backup.signOffs : [];
    db.processedLocalTx = backup.processedLocalTx || {};
    appendAudit(db, req.user!, 'BACKUP_RESTORED', 'PORTAL_DB', 'Restored portal state from JSON backup.');
    saveDatabase(db);
    res.json({ ok: true });
  });

  app.get('/api/admin/apps-script-bundle', requireAuth, requireAdmin, (_req: AuthenticatedRequest, res) => {
    try {
      const baseDir = path.resolve(process.cwd(), 'apps-script');
      const codeGs = fs.readFileSync(path.join(baseDir, 'Code.gs'), 'utf-8');
      const appsscriptJson = fs.readFileSync(path.join(baseDir, 'appsscript.json'), 'utf-8');
      const deployGuide = fs.readFileSync(path.join(baseDir, 'DEPLOY.md'), 'utf-8');
      res.json({ codeGs, appsscriptJson, deployGuide });
    } catch {
      res.status(500).json({ error: 'Unable to load Apps Script deployment files from server.' });
    }
  });

  app.post('/api/admin/employees/sync-from-sheet', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const incoming = req.body?.employees;
    if (!Array.isArray(incoming) || incoming.length === 0) {
      res.status(400).json({ error: 'Employees_Clearance sheet contains no valid employee rows.' });
      return;
    }

    const sanitized: EmployeeReference[] = [];
    const seen = new Set<string>();
    for (const row of incoming) {
      const code = String(row?.employeeCode || '').trim().toUpperCase();
      const name = String(row?.name || '').trim();
      if (!code || !name || seen.has(code)) continue;
      seen.add(code);
      const indRaw = String(row?.inductionStatus || 'VALID').trim().toUpperCase();
      const credRaw = String(row?.credentialStatus || 'VALID').trim().toUpperCase();
      sanitized.push({
        employeeCode: code,
        name,
        department: String(row?.department || 'Operations').trim(),
        designation: String(row?.designation || 'Site Personnel').trim(),
        inductionStatus: indRaw === 'EXPIRED' ? 'EXPIRED' : 'VALID',
        inductionExpiryDate: String(row?.inductionExpiryDate || '2027-12-31').trim(),
        credentialStatus: credRaw === 'EXPIRED' ? 'EXPIRED' : 'VALID',
        credentialExpiryDate: String(row?.credentialExpiryDate || '2027-12-31').trim(),
        clearanceNote: String(row?.clearanceNote || 'Synced from Google Sheets Employees_Clearance').trim(),
      });
    }

    if (sanitized.length === 0) {
      res.status(400).json({ error: 'No valid rows with Emp Code and Name found.' });
      return;
    }

    const db = loadDatabase();
    db.employees = sanitized;
    appendAudit(
      db,
      req.user!,
      'CONFIG_UPDATED',
      'EMPLOYEES_CLEARANCE',
      `Synced ${sanitized.length} employee clearance record(s) from linked Google Sheet.`
    );
    saveDatabase(db);
    res.json({ count: sanitized.length });
  });

  app.post('/api/admin/go-live-reset', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    if (String(req.body?.confirmation || '').trim().toUpperCase() !== 'GO-LIVE') {
      res.status(400).json({ error: 'Type GO-LIVE to confirm clearing sample operational records.' });
      return;
    }
    const clearChallans = Boolean(req.body?.clearChallans);
    const db = loadDatabase();
    const clearedMovements = db.movements.length;
    const clearedChallans = clearChallans ? db.challans.length : 0;

    db.movements = [];
    db.conflicts = [];
    db.processedLocalTx = {};
    db.signOffs = [];
    db.sequenceCounter = 1;
    if (clearChallans) {
      db.challans = [];
      db.challanSequenceCounter = 1;
    }
    db.auditLogs = [];
    appendAudit(
      db,
      req.user!,
      'CONFIG_UPDATED',
      'GO_LIVE_RESET',
      `Production cutover reset completed (${clearedMovements} movement(s) cleared${
        clearChallans ? `, ${clearedChallans} challan(s) cleared` : ', challans preserved'
      }).`
    );
    saveDatabase(db);
    res.json({ ok: true, clearedMovements, clearedChallans });
  });

  app.post('/api/audit/report-export', requireAuth, (req: AuthenticatedRequest, res) => {
    const db = loadDatabase();
    const reportName = String(req.body?.reportName || 'Gate Report');
    const format = String(req.body?.format || 'CSV');
    appendAudit(db, req.user!, 'REPORT_EXPORTED', reportName, `Exported ${reportName} as ${format}.`);
    saveDatabase(db);
    res.json({ ok: true });
  });

  app.post('/api/signoff', requireAuth, (req: AuthenticatedRequest, res) => {
    const db = loadDatabase();
    const remarks = String(req.body?.remarks || '').trim() || 'Verified all Gate Portal acceptance checks.';
    const role = req.user!.role;
    const filtered = db.signOffs.filter((s) => s.role !== role);
    const record = {
      role,
      signedByName: req.user!.name,
      signedByEmail: req.user!.email,
      signedAt: new Date().toISOString(),
      remarks,
      checklistPassed: true,
    };
    filtered.push(record);
    db.signOffs = filtered;
    appendAudit(
      db,
      req.user!,
      'HANDOVER_SIGNOFF',
      role,
      `${role === 'ADMIN' ? 'Admin' : 'Gate Supervisor'} digital handover sign-off completed by ${req.user!.name}.`
    );
    saveDatabase(db);
    res.json({ signOffs: db.signOffs });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BALSONS JTRWF Gate Entry Portal listening on http://localhost:${PORT}`);
  });
}

startServer();
