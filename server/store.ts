import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  AssetChallan,
  AuditRecord,
  ConflictRecord,
  EmployeeReference,
  GateConfig,
  GateMovement,
  SignOffRecord,
  UserRole,
} from '../src/types.ts';

export interface PortalDatabase {
  credentials: {
    adminHash?: string;
    supervisorHash?: string;
    adminName?: string;
    supervisorName?: string;
  };
  employees: EmployeeReference[];
  challans: AssetChallan[];
  movements: GateMovement[];
  conflicts: ConflictRecord[];
  auditLogs: AuditRecord[];
  config: GateConfig;
  signOffs: SignOffRecord[];
  processedLocalTx: Record<
    string,
    {
      syncStatus: 'SYNCED' | 'CONFLICT_REVIEW';
      movementId?: string;
      conflictId?: string;
      processedAt: string;
    }
  >;
  sequenceCounter: number;
  challanSequenceCounter: number;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'portal-db.json');

export function normalizeVehicleNumber(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasswordHash(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function createInitialDatabase(): PortalDatabase {
  const now = new Date();
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600 * 1000).toISOString();
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86400 * 1000).toISOString();
  const daysFromNow = (d: number) => new Date(now.getTime() + d * 86400 * 1000).toISOString().slice(0, 10);
  const daysAgoDate = (d: number) => new Date(now.getTime() - d * 86400 * 1000).toISOString().slice(0, 10);
  const todayStamp = now.toISOString().slice(0, 10).replace(/-/g, '');

  const employees: EmployeeReference[] = [
    {
      employeeCode: 'BAL-JTR-101',
      name: 'Rajesh Kumar Sharma',
      department: 'Mechanical Piping',
      designation: 'Senior Pipe Fitter',
      inductionStatus: 'VALID',
      inductionExpiryDate: '2027-06-30',
      credentialStatus: 'VALID',
      credentialExpiryDate: '2027-03-15',
      clearanceNote: 'Cleared for JTRWF Fabrication & Main Yard',
    },
    {
      employeeCode: 'BAL-JTR-102',
      name: 'Amitabh Patel',
      department: 'QA / NDT',
      designation: 'NDT Level II Inspector',
      inductionStatus: 'VALID',
      inductionExpiryDate: '2027-04-20',
      credentialStatus: 'VALID',
      credentialExpiryDate: '2027-05-10',
      clearanceNote: 'Cleared for JTRWF NDT Bay',
    },
    {
      employeeCode: 'BAL-JTR-103',
      name: 'Suresh Nair',
      department: 'Rigging & Crane Ops',
      designation: 'Lead Rigger',
      inductionStatus: 'EXPIRED',
      inductionExpiryDate: '2026-10-15',
      credentialStatus: 'VALID',
      credentialExpiryDate: '2027-02-28',
      clearanceNote: 'Safety induction renewal pending — warning on entry',
    },
    {
      employeeCode: 'BAL-JTR-104',
      name: 'Vikram Singh',
      department: 'Welding Services',
      designation: '6G TIG Welder',
      inductionStatus: 'VALID',
      inductionExpiryDate: '2027-08-12',
      credentialStatus: 'EXPIRED',
      credentialExpiryDate: '2026-11-01',
      clearanceNote: 'Welder qualification card expired — warning on entry',
    },
    {
      employeeCode: 'BAL-JTR-105',
      name: 'Priya Deshmukh',
      department: 'Project Controls',
      designation: 'Site Planning Engineer',
      inductionStatus: 'VALID',
      inductionExpiryDate: '2027-09-01',
      credentialStatus: 'VALID',
      credentialExpiryDate: '2027-09-01',
      clearanceNote: 'Full JTRWF site access',
    },
    {
      employeeCode: 'BAL-JTR-106',
      name: 'Arjun Rao',
      department: 'Electrical & Instrumentation',
      designation: 'E&I Technician',
      inductionStatus: 'EXPIRED',
      inductionExpiryDate: '2026-09-20',
      credentialStatus: 'EXPIRED',
      credentialExpiryDate: '2026-09-20',
      clearanceNote: 'Both induction and E&I permit card expired — warning on entry',
    },
    {
      employeeCode: 'BAL-JTR-107',
      name: 'Manoj Verma',
      department: 'Heavy Fabrication',
      designation: 'Structural Fabricator',
      inductionStatus: 'VALID',
      inductionExpiryDate: '2027-07-19',
      credentialStatus: 'VALID',
      credentialExpiryDate: '2027-04-30',
      clearanceNote: 'Cleared for Structural Bay 2',
    },
    {
      employeeCode: 'BAL-JTR-108',
      name: 'Deepa Iyer',
      department: 'Stores & Tool Crib',
      designation: 'Asset Coordinator',
      inductionStatus: 'VALID',
      inductionExpiryDate: '2027-11-11',
      credentialStatus: 'VALID',
      credentialExpiryDate: '2027-11-11',
      clearanceNote: 'Tool Crib & Gate Verification clearance',
    },
  ];

  const challans: AssetChallan[] = [
    {
      challanNo: 'CH-JTRWF-2026-0001',
      challanDate: now.toISOString().slice(0, 10),
      projectCode: 'JTRWF',
      movementType: 'OUTWARD',
      movementClass: 'RETURNABLE',
      gateLocation: 'Material & Heavy Vehicle Gate 02',
      approvalReference: 'APR-STR-2026-884',
      status: 'APPROVED',
      assetFrom: 'BALSONS HEAVY LIFT AND SHIFT AT-MANJAR WADI, PO- RANJANI TAKL-JUNNER DIST-PUNE-410504',
      fromGstNo: '27AOZPM9947H2ZS',
      assetTo: 'Jupiter Tatravagonka Railwheel Factory, IDCO Industrial Area, Haladiapada, Khordha District, Odisha – 752056, India',
      toGstNo: '19AAACC5823E2ZV',
      challanNote: 'the above material is for job work handling of heavy machines , equipment. Will be returned after completing work.',
      responsibleTransporter: 'BALSONS Internal Fleet',
      responsibleBalsonsPerson: 'Rajesh Kumar Sharma (BAL-JTR-101)',
      purpose: 'Flange torqueing on Tie-In Spool #14',
      expectedReturnDate: daysFromNow(3),
      relatedStoresReference: 'STR-ISS-4410',
      vehicleNumber: 'MH 43 BP 7742',
      vehicleType: 'Utility Pickup',
      driverName: 'Ramesh Yadav',
      driverMobile: '9820411209',
      helperName: 'Santosh Pawar',
      externalMovementReference: 'JTRWF-WO-902',
      items: [
        {
          srNo: 1,
          equipmentId: 'EQ-HTW-019',
          description: 'Hydraulic Torque Wrench 1-1/2" Drive',
          brandModel: 'Enerpac S6000X',
          serialNumber: 'ENP-6000-4418',
          sizeDimensions: '18 x 8 x 12',
          qty: 2,
          unit: 'Nos',
          condition: 'Good / Calibrated',
          returnable: true,
          remarks: 'Calibrated till 2027-05',
        },
        {
          srNo: 2,
          equipmentId: 'EQ-PMP-008',
          description: 'Electric Hydraulic Power Pack 700 Bar',
          brandModel: 'Enerpac ZE4420',
          serialNumber: 'ENP-ZE-9910',
          sizeDimensions: '24 x 18 x 22',
          qty: 1,
          unit: 'Set',
          condition: 'Good / Tested',
          returnable: true,
          remarks: 'Includes twin hose 6m',
        },
      ],
      preparedBy: 'Deepa Iyer',
      preparedAt: hoursAgo(4),
      storesLead: 'K. Subramanian (Stores Lead)',
      storesLeadAt: hoursAgo(3),
      authorisedSignatory: 'PRASHANT',
      printCount: 1,
    },
    {
      challanNo: 'CH-JTRWF-2026-0002',
      challanDate: now.toISOString().slice(0, 10),
      projectCode: 'JTRWF',
      movementType: 'OUTWARD',
      movementClass: 'NON_RETURNABLE',
      gateLocation: 'Main Gate 01',
      approvalReference: 'APR-SITE-2026-891',
      status: 'APPROVED',
      assetFrom: 'BALSONS JTRWF Main Stores',
      assetTo: 'BALSONS West Fabrication Yard',
      responsibleTransporter: 'Shree Sai Transport',
      responsibleBalsonsPerson: 'Vikram Singh (BAL-JTR-104)',
      purpose: 'Permanent bay outfitting & welding lead deployment',
      relatedStoresReference: 'STR-TRF-4429',
      vehicleNumber: 'MH 04 DK 3105',
      vehicleType: 'Flatbed LCV',
      driverName: 'Ganesh Shinde',
      driverMobile: '9867223410',
      helperName: 'Nitin More',
      externalMovementReference: 'TRF-JTRWF-118',
      items: [
        {
          srNo: 1,
          equipmentId: 'TL-WCR-112',
          description: 'Heavy Duty Welding Cable Drum 70 sqmm',
          brandModel: 'ESAB CopperFlex',
          serialNumber: 'ESB-70-2026-11',
          qty: 3,
          unit: 'Reels',
          condition: 'New',
          returnable: false,
          remarks: 'Permanent yard transfer',
        },
      ],
      preparedBy: 'Deepa Iyer',
      preparedAt: hoursAgo(5),
      storesLead: 'K. Subramanian (Stores Lead)',
      storesLeadAt: hoursAgo(4),
      siteIncharge: 'R. Menon (Site In-charge)',
      siteInchargeAt: hoursAgo(3.5),
      authorisedSignatory: 'BALSONS Site In-charge',
      printCount: 0,
    },
    {
      challanNo: 'CH-JTRWF-2026-0003',
      challanDate: daysAgoDate(4),
      projectCode: 'JTRWF',
      movementType: 'OUTWARD',
      movementClass: 'RETURNABLE',
      gateLocation: 'Material & Heavy Vehicle Gate 02',
      gateMovementId: `MOV-JTRWF-${todayStamp}-0004`,
      securityInDate: daysAgoDate(4),
      approvalReference: 'APR-NDT-2026-812',
      status: 'USED',
      assetFrom: 'BALSONS JTRWF NDT Lab',
      assetTo: 'JTRWF Offshore Berth 3',
      responsibleTransporter: 'BALSONS Internal Fleet',
      responsibleBalsonsPerson: 'Amitabh Patel (BAL-JTR-102)',
      purpose: 'Ultrasonic weld seam inspection on Berth 3 risers',
      expectedReturnDate: daysAgoDate(1),
      relatedStoresReference: 'STR-ISS-4380',
      vehicleNumber: 'MH 43 AN 5509',
      vehicleType: 'Crew Van',
      driverName: 'Harish Chauhan',
      driverMobile: '9820991145',
      helperName: '—',
      externalMovementReference: 'NDT-WO-774',
      items: [
        {
          srNo: 1,
          equipmentId: 'EQ-UTD-004',
          description: 'Digital Ultrasonic Flaw Detector',
          brandModel: 'Olympus EPOCH 650',
          serialNumber: 'OLY-650-88321',
          qty: 1,
          unit: 'Unit',
          condition: 'Calibrated',
          returnable: true,
          remarks: 'Overdue return — follow up required',
          quantityChecked: 1,
        },
        {
          srNo: 2,
          equipmentId: 'EQ-CAL-011',
          description: 'IIW V1 Steel Calibration Block',
          brandModel: 'Sonatest V1-SS',
          serialNumber: 'SON-V1-209',
          qty: 2,
          unit: 'Nos',
          condition: 'Good',
          returnable: true,
          remarks: 'Packed in foam case',
          quantityChecked: 2,
        },
      ],
      preparedBy: 'Deepa Iyer',
      preparedAt: daysAgo(4),
      storesLead: 'K. Subramanian (Stores Lead)',
      storesLeadAt: daysAgo(4),
      authorisedSignatory: 'BALSONS Site Operations Authority',
      gateVerifiedBy: 'Gate Supervisor',
      gateVerifiedAt: daysAgo(4),
      driverAcknowledgement: 'Harish Chauhan',
      driverAckAt: daysAgo(4),
      actualExitDateTime: daysAgo(4),
      gateClosureStatus: 'OPEN',
      printCount: 2,
    },
    {
      challanNo: 'CH-JTRWF-2026-0004',
      challanDate: now.toISOString().slice(0, 10),
      projectCode: 'JTRWF',
      movementType: 'OUTWARD',
      movementClass: 'RETURNABLE',
      gateLocation: 'Main Gate 01',
      approvalReference: 'PENDING-APPROVAL',
      status: 'DRAFT',
      assetFrom: 'BALSONS JTRWF Precision Crib',
      assetTo: 'JTRWF Compressor Skid #2',
      responsibleTransporter: 'BALSONS Internal Fleet',
      responsibleBalsonsPerson: 'Manoj Verma (BAL-JTR-107)',
      purpose: 'Shaft laser alignment verification',
      expectedReturnDate: daysFromNow(2),
      relatedStoresReference: 'STR-REQ-4452',
      vehicleNumber: 'MH 43 BP 7742',
      vehicleType: 'Utility Pickup',
      driverName: 'Ramesh Yadav',
      driverMobile: '9820411209',
      helperName: 'Santosh Pawar',
      externalMovementReference: 'JTRWF-WO-915',
      items: [
        {
          srNo: 1,
          equipmentId: 'EQ-LSR-002',
          description: 'Laser Shaft Alignment Kit',
          brandModel: 'SKF TKSA 51',
          serialNumber: 'SKF-51-30091',
          qty: 1,
          unit: 'Kit',
          condition: 'Good / Calibrated',
          returnable: true,
          remarks: 'Requires Admin approval before Gate release',
        },
      ],
      preparedBy: 'Deepa Iyer',
      preparedAt: hoursAgo(1),
      printCount: 0,
    },
  ];

  const movements: GateMovement[] = [
    {
      id: `MOV-JTRWF-${todayStamp}-0001`,
      category: 'EMPLOYEE',
      direction: 'INWARD',
      status: 'OPEN',
      gateLocation: 'Main Gate 01',
      operationMode: 'FIXED_DAILY',
      entryTime: hoursAgo(4.5),
      employeeCode: 'BAL-JTR-101',
      employeeName: 'Rajesh Kumar Sharma',
      department: 'Mechanical Piping',
      designation: 'Senior Pipe Fitter',
      inductionStatus: 'VALID',
      credentialStatus: 'VALID',
      warningStatus: 'NONE',
      remarks: 'Morning gate entry — PPE verified',
      operatorEmail: 'supervisor@balsons-jtrwf.local',
      operatorName: 'Gate Supervisor',
      operatorRole: 'GATE_SUPERVISOR',
      deviceId: 'GATE-DESK-01',
      syncStatus: 'SYNCED',
      createdAt: hoursAgo(4.5),
      updatedAt: hoursAgo(4.5),
      updatedBy: 'Gate Supervisor',
    },
    {
      id: `MOV-JTRWF-${todayStamp}-0002`,
      category: 'EMPLOYEE',
      direction: 'INWARD',
      status: 'OPEN',
      gateLocation: 'Main Gate 01',
      operationMode: 'FIXED_DAILY',
      entryTime: hoursAgo(3.2),
      employeeCode: 'BAL-JTR-103',
      employeeName: 'Suresh Nair',
      department: 'Rigging & Crane Ops',
      designation: 'Lead Rigger',
      inductionStatus: 'EXPIRED',
      credentialStatus: 'VALID',
      warningStatus: 'EXPIRED_INDUCTION',
      warningDetails: 'Safety induction expired on 2026-10-15. Entry permitted with warning flag.',
      remarks: 'Operator notified of induction renewal requirement',
      operatorEmail: 'supervisor@balsons-jtrwf.local',
      operatorName: 'Gate Supervisor',
      operatorRole: 'GATE_SUPERVISOR',
      deviceId: 'GATE-DESK-01',
      syncStatus: 'SYNCED',
      createdAt: hoursAgo(3.2),
      updatedAt: hoursAgo(3.2),
      updatedBy: 'Gate Supervisor',
    },
    {
      id: `MOV-JTRWF-${todayStamp}-0003`,
      category: 'VEHICLE',
      direction: 'INWARD',
      status: 'OPEN',
      gateLocation: 'Material & Heavy Vehicle Gate 02',
      operationMode: 'FIXED_DAILY',
      entryTime: hoursAgo(2.5),
      vehicleNumber: 'MH 43 BP 7742',
      normalizedVehicleNumber: 'MH43BP7742',
      vehicleType: 'Utility Pickup',
      driverName: 'Ramesh Yadav',
      driverMobile: '9820411209',
      helperName: 'Santosh Pawar',
      transporter: 'BALSONS Internal Fleet',
      purpose: 'Scheduled asset pickup (CH-JTRWF-2026-0001)',
      linkedPassRef: 'CH-JTRWF-2026-0001',
      warningStatus: 'NONE',
      remarks: 'Vehicle checked in at Gate 02',
      operatorEmail: 'supervisor@balsons-jtrwf.local',
      operatorName: 'Gate Supervisor',
      operatorRole: 'GATE_SUPERVISOR',
      deviceId: 'GATE-DESK-02',
      syncStatus: 'SYNCED',
      createdAt: hoursAgo(2.5),
      updatedAt: hoursAgo(2.5),
      updatedBy: 'Gate Supervisor',
    },
    {
      id: `MOV-JTRWF-${todayStamp}-0004`,
      category: 'TOOL_EQUIPMENT',
      direction: 'OUTWARD',
      status: 'OVERDUE',
      gateLocation: 'Material & Heavy Vehicle Gate 02',
      operationMode: 'FIXED_DAILY',
      entryTime: daysAgo(4),
      expectedReturnDate: daysAgoDate(1),
      challanNo: 'CH-JTRWF-2026-0003',
      equipmentSummary: 'EQ-UTD-004 (1 Unit), EQ-CAL-011 (2 Nos)',
      vehicleNumber: 'MH 43 AN 5509',
      normalizedVehicleNumber: 'MH43AN5509',
      driverName: 'Harish Chauhan',
      purpose: 'Ultrasonic weld seam inspection on Berth 3 risers',
      checkedQuantities: [
        { equipmentId: 'EQ-UTD-004', checkedQty: 1 },
        { equipmentId: 'EQ-CAL-011', checkedQty: 2 },
      ],
      warningStatus: 'OVERDUE_RETURN',
      warningDetails: `Returnable challan CH-JTRWF-2026-0003 past expected return date (${daysAgoDate(1)}).`,
      remarks: 'Verified outward against approved challan',
      operatorEmail: 'supervisor@balsons-jtrwf.local',
      operatorName: 'Gate Supervisor',
      operatorRole: 'GATE_SUPERVISOR',
      deviceId: 'GATE-DESK-02',
      syncStatus: 'SYNCED',
      createdAt: daysAgo(4),
      updatedAt: daysAgo(1),
      updatedBy: 'System Rule Check',
    },
    {
      id: `MOV-JTRWF-${todayStamp}-0005`,
      category: 'EMPLOYEE',
      direction: 'INWARD',
      status: 'CLOSED',
      gateLocation: 'Main Gate 01',
      operationMode: 'FIXED_DAILY',
      entryTime: hoursAgo(6),
      exitTime: hoursAgo(1.5),
      employeeCode: 'BAL-JTR-105',
      employeeName: 'Priya Deshmukh',
      department: 'Project Controls',
      designation: 'Site Planning Engineer',
      inductionStatus: 'VALID',
      credentialStatus: 'VALID',
      warningStatus: 'NONE',
      remarks: 'Morning entry',
      exitRemarks: 'Completed site progress walkdown',
      operatorEmail: 'supervisor@balsons-jtrwf.local',
      operatorName: 'Gate Supervisor',
      operatorRole: 'GATE_SUPERVISOR',
      deviceId: 'GATE-DESK-01',
      syncStatus: 'SYNCED',
      createdAt: hoursAgo(6),
      updatedAt: hoursAgo(1.5),
      updatedBy: 'Gate Supervisor',
    },
  ];

  const auditLogs: AuditRecord[] = [
    {
      id: 'AUD-INIT-001',
      timestamp: hoursAgo(4.5),
      actorEmail: 'supervisor@balsons-jtrwf.local',
      actorName: 'Gate Supervisor',
      actorRole: 'GATE_SUPERVISOR',
      action: 'CREATE_MOVEMENT',
      targetId: movements[0].id,
      details: 'Recorded employee entry for Rajesh Kumar Sharma (BAL-JTR-101) at Main Gate 01.',
      deviceId: 'GATE-DESK-01',
      gateLocation: 'Main Gate 01',
    },
    {
      id: 'AUD-INIT-002',
      timestamp: hoursAgo(3.2),
      actorEmail: 'supervisor@balsons-jtrwf.local',
      actorName: 'Gate Supervisor',
      actorRole: 'GATE_SUPERVISOR',
      action: 'WARNING_LOGGED',
      targetId: movements[1].id,
      details: 'Expired induction warning displayed for Suresh Nair (BAL-JTR-103); entry recorded per business rule.',
      deviceId: 'GATE-DESK-01',
      gateLocation: 'Main Gate 01',
    },
    {
      id: 'AUD-INIT-003',
      timestamp: hoursAgo(3),
      actorEmail: 'admin@balsons-jtrwf.local',
      actorName: 'Portal Admin',
      actorRole: 'ADMIN',
      action: 'CHALLAN_APPROVED',
      targetId: 'CH-JTRWF-2026-0001',
      details: 'Approved returnable tool movement challan CH-JTRWF-2026-0001 for Gate release.',
      gateLocation: 'Material & Heavy Vehicle Gate 02',
    },
  ];

  const config: GateConfig = {
    siteCode: 'JTRWF',
    siteName: 'BALSONS JTRWF Internal Operations Facility',
    operationScheduleLabel: 'Fixed Daily Gate Operation (00:00 – 23:59)',
    gateLocations: [
      'Main Gate 01',
      'Material & Heavy Vehicle Gate 02',
      'North Fabrication Yard Gate',
    ],
    defaultGateLocation: 'Main Gate 01',
    overdueHoursThreshold: 12,
  };

  return {
    credentials: {},
    employees,
    challans,
    movements,
    conflicts: [],
    auditLogs,
    config,
    signOffs: [],
    processedLocalTx: {},
    sequenceCounter: 6,
    challanSequenceCounter: 5,
  };
}

export function loadDatabase(): PortalDatabase {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    const initial = createInitialDatabase();
    saveDatabase(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as PortalDatabase;
    return parsed;
  } catch {
    const fallback = createInitialDatabase();
    saveDatabase(fallback);
    return fallback;
  }
}

export function saveDatabase(db: PortalDatabase): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf-8');
  fs.renameSync(tmpFile, DB_FILE);
}

export function nextMovementId(db: PortalDatabase, eventIso?: string): string {
  const dt = eventIso ? new Date(eventIso) : new Date();
  const stamp = (Number.isNaN(dt.getTime()) ? new Date() : dt)
    .toISOString()
    .slice(0, 10)
    .replace(/-/g, '');
  const seq = String(db.sequenceCounter++).padStart(4, '0');
  return `MOV-JTRWF-${stamp}-${seq}`;
}

export function nextChallanNo(db: PortalDatabase): string {
  const year = new Date().getFullYear();
  const seq = String(db.challanSequenceCounter++).padStart(4, '0');
  return `CH-JTRWF-${year}-${seq}`;
}

export function nextAuditId(): string {
  return `AUD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

export function nextConflictId(): string {
  return `CNF-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

export function appendAudit(
  db: PortalDatabase,
  actor: { email: string; name: string; role: UserRole },
  action: AuditRecord['action'],
  targetId: string,
  details: string,
  extra?: { deviceId?: string; gateLocation?: string }
): void {
  db.auditLogs.unshift({
    id: nextAuditId(),
    timestamp: new Date().toISOString(),
    actorEmail: actor.email,
    actorName: actor.name,
    actorRole: actor.role,
    action,
    targetId,
    details,
    deviceId: extra?.deviceId,
    gateLocation: extra?.gateLocation,
  });
  if (db.auditLogs.length > 1000) {
    db.auditLogs = db.auditLogs.slice(0, 1000);
  }
}

export function refreshOverdueStatuses(db: PortalDatabase): void {
  const now = Date.now();
  const thresholdMs = (db.config.overdueHoursThreshold || 12) * 3600 * 1000;
  const todayDate = new Date().toISOString().slice(0, 10);

  for (const mov of db.movements) {
    if (mov.status === 'OPEN') {
      if (mov.category === 'TOOL_EQUIPMENT' && mov.expectedReturnDate) {
        if (mov.expectedReturnDate < todayDate) {
          mov.status = 'OVERDUE';
          mov.warningStatus = 'OVERDUE_RETURN';
          mov.warningDetails = `Expected return date (${mov.expectedReturnDate}) exceeded.`;
        }
      } else {
        const entryMs = new Date(mov.entryTime).getTime();
        if (!Number.isNaN(entryMs) && now - entryMs > thresholdMs) {
          mov.status = 'OVERDUE';
        }
      }
    }
  }
}
