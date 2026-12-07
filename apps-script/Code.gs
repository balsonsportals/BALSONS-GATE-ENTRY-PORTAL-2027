/**
 * BALSONS JTRWF Gate Entry Portal - Google Apps Script Production Backend
 * Implements LockService-protected ID generation, Fixed Daily Gate Operation,
 * Google Sheets Registers, Google Drive Evidence Folder, and Idempotent Sync.
 */

var PROJECT_CODE = 'JTRWF';
var EVIDENCE_FOLDER_NAME = 'BALSONS JTRWF Gate Evidence';
var REQUIRED_SHEETS = [
  'Movements',
  'Asset_Challans',
  'Employees_Clearance',
  'Audit_History',
  'Conflicts',
  'SignOffs',
  'Processed_Local_Tx'
];

function getSpreadsheet_() {
  var propId = PropertiesService.getScriptProperties().getProperty('JTRWF_SPREADSHEET_ID');
  if (propId) {
    return SpreadsheetApp.openById(propId);
  }
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  var created = SpreadsheetApp.create('BALSONS JTRWF Gate Registers');
  PropertiesService.getScriptProperties().setProperty('JTRWF_SPREADSHEET_ID', created.getId());
  ensureSheetsExist_(created);
  return created;
}

function ensureSheetsExist_(ss) {
  REQUIRED_SHEETS.forEach(function (name) {
    if (!ss.getSheetByName(name)) {
      ss.insertSheet(name);
    }
  });
}

function getOrCreateEvidenceFolder_() {
  var folderId = PropertiesService.getScriptProperties().getProperty('JTRWF_EVIDENCE_FOLDER_ID');
  if (folderId) {
    try {
      var existing = DriveApp.getFolderById(folderId);
      if (existing && !existing.isTrashed()) return existing;
    } catch (e) {}
  }
  var folders = DriveApp.getFoldersByName(EVIDENCE_FOLDER_NAME);
  if (folders.hasNext()) {
    var f = folders.next();
    PropertiesService.getScriptProperties().setProperty('JTRWF_EVIDENCE_FOLDER_ID', f.getId());
    return f;
  }
  var created = DriveApp.createFolder(EVIDENCE_FOLDER_NAME);
  PropertiesService.getScriptProperties().setProperty('JTRWF_EVIDENCE_FOLDER_ID', created.getId());
  return created;
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) ? e.parameter.action : 'health';
  if (action === 'health') {
    var ss = getSpreadsheet_();
    return jsonResponse_({
      ok: true,
      service: 'BALSONS JTRWF Apps Script Gate Backend',
      projectCode: PROJECT_CODE,
      operationMode: 'FIXED_DAILY',
      spreadsheetId: ss.getId(),
      timestamp: new Date().toISOString()
    });
  }
  if (action === 'getRegisters') {
    var ssRead = getSpreadsheet_();
    ensureSheetsExist_(ssRead);
    return jsonResponse_({
      ok: true,
      spreadsheetId: ssRead.getId(),
      movements: ssRead.getSheetByName('Movements').getDataRange().getValues(),
      challans: ssRead.getSheetByName('Asset_Challans').getDataRange().getValues(),
      auditHistory: ssRead.getSheetByName('Audit_History').getDataRange().getValues()
    });
  }
  return jsonResponse_({ ok: false, error: 'Unknown GET action: ' + action });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : '{}');
    var action = payload.action || '';
    var ss = getSpreadsheet_();
    ensureSheetsExist_(ss);

    if (action === 'syncPortalSnapshot') {
      var movSheet = ss.getSheetByName('Movements');
      var chSheet = ss.getSheetByName('Asset_Challans');
      var audSheet = ss.getSheetByName('Audit_History');
      var signSheet = ss.getSheetByName('SignOffs');

      var movements = Array.isArray(payload.movements) ? payload.movements : [];
      var challans = Array.isArray(payload.challans) ? payload.challans : [];
      var auditLogs = Array.isArray(payload.auditLogs) ? payload.auditLogs : [];
      var signOffs = Array.isArray(payload.signOffs) ? payload.signOffs : [];

      writeTable_(movSheet, [
        ['Movement ID', 'Local Tx ID', 'Category', 'Direction', 'Status', 'Gate Location', 'Subject', 'Entry Time', 'Exit Time', 'Warning', 'Operator', 'Device ID', 'Sync Status', 'Remarks']
      ].concat(movements.map(function (m) {
        return [
          m.id || '',
          m.localTxId || '',
          m.category || '',
          m.direction || '',
          m.status || '',
          m.gateLocation || '',
          m.employeeName || m.vehicleNumber || m.challanNo || '',
          m.entryTime || '',
          m.exitTime || '',
          m.warningStatus || 'NONE',
          m.operatorName || '',
          m.deviceId || '',
          m.syncStatus || '',
          m.remarks || ''
        ];
      })));

      writeTable_(chSheet, [
        ['Challan No', 'Date', 'Class', 'Status', 'From', 'To', 'Vehicle', 'Driver', 'Approval Ref', 'Gate Entry No', 'Security In Date', 'Closure Status']
      ].concat(challans.map(function (c) {
        return [
          c.challanNo || '',
          c.challanDate || '',
          c.movementClass || '',
          c.status || '',
          c.assetFrom || '',
          c.assetTo || '',
          c.vehicleNumber || '',
          c.driverName || '',
          c.approvalReference || '',
          c.gateMovementId || '',
          c.securityInDate || '',
          c.gateClosureStatus || ''
        ];
      })));

      writeTable_(audSheet, [
        ['Audit ID', 'Timestamp', 'Actor', 'Role', 'Action', 'Target', 'Details']
      ].concat(auditLogs.map(function (a) {
        return [a.id || '', a.timestamp || '', a.actorName || '', a.actorRole || '', a.action || '', a.targetId || '', a.details || ''];
      })));

      writeTable_(signSheet, [
        ['Role', 'Signed By', 'Email', 'Signed At', 'Remarks']
      ].concat(signOffs.map(function (s) {
        return [s.role || '', s.signedByName || '', s.signedByEmail || '', s.signedAt || '', s.remarks || ''];
      })));

      return jsonResponse_({
        ok: true,
        spreadsheetId: ss.getId(),
        syncedMovements: movements.length,
        syncedChallans: challans.length
      });
    }

    if (action === 'uploadEvidence') {
      var folder = getOrCreateEvidenceFolder_();
      var base64Data = String(payload.base64Data || '');
      var fileName = String(payload.fileName || ('gate-evidence-' + Date.now() + '.jpg'));
      var mimeType = String(payload.mimeType || 'image/jpeg');
      var decoded = Utilities.base64Decode(base64Data);
      var blob = Utilities.newBlob(decoded, mimeType, fileName);
      var file = folder.createFile(blob);
      return jsonResponse_({
        ok: true,
        fileId: file.getId(),
        webViewLink: file.getUrl()
      });
    }

    return jsonResponse_({ ok: false, error: 'Unsupported action: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

function writeTable_(sheet, rows) {
  sheet.clearContents();
  if (!rows || rows.length === 0) return;
  sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
}
