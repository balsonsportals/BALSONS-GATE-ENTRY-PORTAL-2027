export type UserRole = 'ADMIN' | 'GATE_SUPERVISOR';

export type MovementCategory = 'EMPLOYEE' | 'VEHICLE' | 'TOOL_EQUIPMENT';

export type MovementDirection = 'INWARD' | 'OUTWARD';

export type MovementStatus =
  | 'NEW'
  | 'OPEN'
  | 'EXIT_RECORDED'
  | 'CLOSED'
  | 'OVERDUE'
  | 'CANCELLED';

export type SyncStatus =
  | 'PENDING_SYNC'
  | 'SYNCED'
  | 'FAILED'
  | 'CONFLICT_REVIEW';

export type ChallanStatus =
  | 'DRAFT'
  | 'APPROVED'
  | 'USED'
  | 'CLOSED'
  | 'CANCELLED';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface AuthStatusResponse {
  initialized: boolean;
  hasEnvPasscodes: boolean;
}

export interface EmployeeReference {
  employeeCode: string;
  name: string;
  department: string;
  designation: string;
  inductionStatus: 'VALID' | 'EXPIRED';
  inductionExpiryDate: string;
  credentialStatus: 'VALID' | 'EXPIRED';
  credentialExpiryDate: string;
  clearanceNote: string;
}

export interface ChallanItem {
  srNo: number;
  equipmentId: string;
  description: string;
  brandModel: string;
  serialNumber: string;
  sizeDimensions?: string;
  qty: number;
  unit: string;
  condition: string;
  returnable: boolean;
  remarks: string;
  quantityChecked?: number;
}

export interface AssetChallan {
  challanNo: string;
  challanDate: string;
  projectCode: 'JTRWF';
  movementType: 'OUTWARD' | 'RETURN';
  movementClass: 'RETURNABLE' | 'NON_RETURNABLE';
  gateLocation: string;
  gateMovementId?: string;
  securityInDate?: string;
  approvalReference: string;
  status: ChallanStatus;
  assetFrom: string;
  fromGstNo?: string;
  assetTo: string;
  toGstNo?: string;
  challanNote?: string;
  responsibleTransporter: string;
  responsibleBalsonsPerson: string;
  purpose: string;
  expectedReturnDate?: string;
  relatedStoresReference: string;
  vehicleNumber: string;
  vehicleType: string;
  driverName: string;
  driverMobile: string;
  helperName: string;
  externalMovementReference: string;
  items: ChallanItem[];
  preparedBy: string;
  preparedAt: string;
  storesLead?: string;
  storesLeadAt?: string;
  siteIncharge?: string;
  siteInchargeAt?: string;
  authorisedSignatory?: string;
  gateVerifiedBy?: string;
  gateVerifiedAt?: string;
  driverAcknowledgement?: string;
  driverAckAt?: string;
  receivingPerson?: string;
  receivingAckAt?: string;
  actualExitDateTime?: string;
  actualReturnDateTime?: string;
  returnChallanReference?: string;
  gateClosureStatus?: 'OPEN' | 'RETURNED_CLOSED' | 'NON_RETURNABLE_CLOSED' | 'CANCELLED';
  conditionAtReturn?: string;
  closureRemarks?: string;
  closedBy?: string;
  closedDateTime?: string;
  cancellationReason?: string;
  printCount: number;
}

export interface GateMovement {
  id: string;
  localTxId?: string;
  category: MovementCategory;
  direction: MovementDirection;
  status: MovementStatus;
  gateLocation: string;
  operationMode: 'FIXED_DAILY';
  entryTime: string;
  exitTime?: string;
  expectedReturnDate?: string;
  // Employee fields
  employeeCode?: string;
  employeeName?: string;
  department?: string;
  designation?: string;
  inductionStatus?: 'VALID' | 'EXPIRED';
  credentialStatus?: 'VALID' | 'EXPIRED';
  // Vehicle fields
  vehicleNumber?: string;
  normalizedVehicleNumber?: string;
  vehicleType?: string;
  driverName?: string;
  driverMobile?: string;
  helperName?: string;
  transporter?: string;
  purpose?: string;
  linkedPassRef?: string;
  // Tool & equipment fields
  challanNo?: string;
  equipmentSummary?: string;
  checkedQuantities?: { equipmentId: string; checkedQty: number }[];
  // Warnings, evidence & audit
  warningStatus: 'NONE' | 'EXPIRED_INDUCTION' | 'EXPIRED_CREDENTIAL' | 'EXPIRED_BOTH' | 'OVERDUE_RETURN' | 'MISMATCH_BLOCKED';
  warningDetails?: string;
  remarks?: string;
  exitRemarks?: string;
  evidencePhotoDataUrl?: string;
  exitEvidencePhotoDataUrl?: string;
  driveFileId?: string;
  driveWebViewLink?: string;
  operatorEmail: string;
  operatorName: string;
  operatorRole: UserRole;
  deviceId: string;
  syncStatus: SyncStatus;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  correctionReason?: string;
}

export interface OfflineTransaction {
  local_tx_id: string;
  device_id: string;
  operator_email: string;
  operator_name: string;
  operator_role: UserRole;
  movement_type:
    | 'EMPLOYEE_ENTRY'
    | 'EMPLOYEE_EXIT'
    | 'VEHICLE_ENTRY'
    | 'VEHICLE_EXIT'
    | 'CHALLAN_EXIT'
    | 'CHALLAN_RETURN';
  original_event_time: string;
  payload_hash: string;
  sync_status: SyncStatus;
  retry_count: number;
  last_error?: string;
  payload: Record<string, unknown>;
}

export interface ConflictRecord {
  id: string;
  localTxId: string;
  deviceId: string;
  operatorEmail: string;
  operatorName: string;
  movementType: OfflineTransaction['movement_type'];
  originalEventTime: string;
  reason: string;
  payload: Record<string, unknown>;
  status: 'PENDING_ADMIN' | 'RESOLVED_KEPT_SERVER' | 'RESOLVED_APPLIED_OFFLINE' | 'DISMISSED';
  createdAt: string;
  resolvedBy?: string;
  resolvedAt?: string;
  resolutionNote?: string;
}

export interface AuditRecord {
  id: string;
  timestamp: string;
  actorEmail: string;
  actorName: string;
  actorRole: UserRole;
  action:
    | 'CREATE_MOVEMENT'
    | 'RECORD_EXIT'
    | 'CORRECTION'
    | 'WARNING_LOGGED'
    | 'EXCEPTION_BLOCKED'
    | 'CHALLAN_CREATED'
    | 'CHALLAN_APPROVED'
    | 'CHALLAN_CANCELLED'
    | 'CHALLAN_PRINTED'
    | 'CHALLAN_VERIFIED_EXIT'
    | 'CHALLAN_RETURN_CLOSED'
    | 'OFFLINE_SYNC'
    | 'CONFLICT_DETECTED'
    | 'CONFLICT_RESOLVED'
    | 'REPORT_EXPORTED'
    | 'CONFIG_UPDATED'
    | 'BACKUP_EXPORTED'
    | 'BACKUP_RESTORED'
    | 'HANDOVER_SIGNOFF';
  targetId: string;
  details: string;
  deviceId?: string;
  gateLocation?: string;
}

export interface GateConfig {
  siteCode: 'JTRWF';
  siteName: string;
  operationScheduleLabel: string;
  gateLocations: string[];
  defaultGateLocation: string;
  overdueHoursThreshold: number;
  appsScriptWebAppUrl?: string;
  googleSpreadsheetId?: string;
  googleSpreadsheetTitle?: string;
  googleDriveFolderId?: string;
  googleDriveFolderName?: string;
}

export interface SignOffRecord {
  role: UserRole;
  signedByName: string;
  signedByEmail: string;
  signedAt: string;
  remarks: string;
  checklistPassed: boolean;
}

export interface PortalStateSnapshot {
  employees: EmployeeReference[];
  challans: AssetChallan[];
  movements: GateMovement[];
  conflicts: ConflictRecord[];
  auditLogs: AuditRecord[];
  config: GateConfig;
  signOffs: SignOffRecord[];
  serverTime: string;
}

export interface AdminDiagnosticsResponse {
  serverTime: string;
  serverProcessingMs: number;
  stateDigest: string;
  counts: {
    employees: number;
    challans: number;
    movements: number;
    conflicts: number;
    pendingConflicts: number;
    auditLogs: number;
    signOffs: number;
    processedLocalTx: number;
  };
  sequenceHealth: {
    nextMovementSeq: number;
    nextChallanSeq: number;
    fixedDailyCompliant: boolean;
  };
  workspaceLinks: {
    googleSpreadsheetId?: string;
    googleSpreadsheetTitle?: string;
    googleDriveFolderId?: string;
    appsScriptWebAppUrl?: string;
  };
  environment?: {
    hasPersistentSessionSecret: boolean;
    hasEnvPasscodes: boolean;
  };
}
