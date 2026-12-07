# BALSONS JTRWF Advanced Gate Entry Portal

## 1. Portal purpose

Build a dedicated, high-performance Gate Entry Portal for BALSONS internal JTRWF operations. The portal must allow Gate staff to record, verify, search, monitor, and close employee, vehicle, tool, and equipment movements.

The portal is a separate operational interface. It uses the shared BALSONS Apps Script backend, Google Sheets registers, Google Drive evidence storage, audit history, and user permissions.

## 2. Portal boundary

### Included

- Employee entry and exit
- Vehicle entry and exit
- Driver and helper records
- Tool and equipment exit verification
- Approved gate passes
- Search and live movement status
- Offline entry and exit capture
- Photos and document evidence
- Alerts, exceptions, and audit history
- Gate reports and exports

### Excluded

- Visitor registration
- General material inward or outward movement
- HR employee editing
- Stores stock posting
- Equipment master editing
- HSE permit issuance
- Client accounts
- Client approvals
- Payroll
- Procurement

The Gate Portal reads the minimum required information from HR, Stores, Tools & Equipment, and HSE and records Gate-owned movements only.

## 3. User roles

| Role | Access |
|---|---|
| Gate Operator | Create and close employee, vehicle, tool, and equipment movements, scan or search references, capture evidence, review own queue |
| Gate Supervisor | All Gate Operator access, corrections, exception review, shift closure, reports |
| Stores Verifier | Read approved tool and equipment movement references needed for verification |
| HSE Viewer | Read required clearance and permit-reference status |
| HR Viewer | Read clearance-only employee fields |
| Administration | Full configuration, audit, conflict resolution, and user management |
| Authorized Management | Full review and administrative visibility |

## 4. Operations Home

The portal home screen must show:

- Current employees inside
- Employee entries today
- Employee exits today
- Vehicles currently inside
- Open movements
- Approved asset passes awaiting Gate use
- Equipment exits today
- Warnings shown today
- Offline pending records
- Synchronization failures
- Overdue open movements
- Recent Gate activity

Every metric must open a filtered register.

## 5. Main portal screens

### 5.1 Quick Entry screen

Fast entry screen with movement type buttons:

- Employee
- Vehicle
- Tool or equipment movement

Use large touch-friendly controls, minimal typing, search autocomplete, and keyboard shortcuts for desktop Gate stations.

### 5.2 Employee entry screen

Fields:

- Employee ID or employee code
- Name and photograph
- Department and designation
- Entry time
- Gate location
- Shift
- Induction status
- Credential status
- Warning status
- Remarks
- Optional photo

If induction or credential is expired, show a clear warning and allow the Gate operator to record entry as locked by business rule.

### 5.3 Employee exit screen

Search open employee movement and record:

- Exit time
- Gate location
- Exit remarks
- Optional photo

The portal must prevent silent duplicate exits.

### 5.4 Vehicle screen

Fields:

- Vehicle number
- Vehicle type
- Driver name
- Driver mobile
- Helper name
- Transporter
- Purpose
- Related asset movement or pass reference
- Entry time
- Exit time
- Vehicle or document photo

### 5.5 Tool and equipment movement screen

Require an approved reference before exit.

Display:

- Pass ID
- Movement type
- Tool or equipment ID
- Description and serial number
- Quantity
- Responsible person
- Destination
- Purpose
- Approval status
- Expected return date
- Approval history

Gate may verify and record exit or return. Gate cannot approve or alter the authorized asset ID, quantity, or movement details.

## 6. Advanced verification features

- Employee code search
- QR or barcode-ready reference field
- Vehicle number normalization
- Duplicate open-movement detection
- Pass status verification
- Expired induction warning
- Expired credential warning
- Missing exit alert
- Expected return alert
- Quantity mismatch warning
- Offline status indicator
- Last synchronized reference-data time
- Photo evidence capture
- Automatic timestamping
- Operator identity stamping

## 7. Offline Gate operation

The portal must operate during internet loss.

### Offline-capable actions

- Employee entry
- Employee exit
- Vehicle entry and exit
- Tool and equipment entry and exit
- Approved pass verification from cached data
- Photo evidence queueing within configured limits

### Offline record fields

- `local_tx_id`
- `device_id`
- `operator_email`
- `movement_type`
- `original_event_time`
- `payload_hash`
- `sync_status`
- `retry_count`
- `last_error`

### Synchronization rules

1. Save transaction locally before showing success.
2. Display Pending Sync status.
3. Retry automatically after connectivity returns.
4. Submit using an idempotent server operation.
5. Never create a duplicate server movement for the same local transaction.
6. Preserve original event time.
7. Send conflicts to Administration.
8. Show synchronization result to the Gate Supervisor.

## 8. Movement lifecycle

```text
NEW
  -> OPEN
  -> EXIT_RECORDED
  -> CLOSED

OPEN
  -> OVERDUE

Offline record
  -> PENDING_SYNC
  -> SYNCED
  -> CONFLICT_REVIEW
```

Valid states must be enforced server-side.

## 9. Gate pass verification

For tools and equipment leaving or returning to the site:

1. Scan or search pass ID.
2. Confirm pass is approved.
3. Confirm movement is unused or partially unused according to rules.
4. Confirm tool or equipment IDs, serial numbers, and quantities match.
5. Confirm responsible person and destination.
6. Capture exit evidence if required.
7. Record Gate exit.
8. Update pass usage and movement status.

Reject the exit for unapproved, cancelled, expired, already-used, or mismatched passes.

## 10. Data and audit requirements

Every movement must store:

- Immutable Gate record ID
- Movement type
- Employee, vehicle, tool, equipment, or pass reference
- Entry and exit timestamps
- Operator identity
- Device ID where applicable
- Gate location
- Warning status
- Evidence references
- Current status
- Last update information

Audit events are required for create, edit, warning override, exit, cancellation, offline sync, conflict resolution, export, and supervisor correction.

## 11. Reports

- Daily Gate register
- Current persons inside
- Current vehicles inside
- Employee movement report
- Tool and equipment movement report
- Open and overdue movements
- Warnings and exceptions
- Offline synchronization report
- Shift closure report
- Audit activity report

Exports should support CSV and PDF. Authorized management may request XLSX exports through the reporting layer.

## 11A. BALSONS Tool and Equipment Movement Challan

The Gate Portal must include a branded, printable **BALSONS Tool and Equipment Movement Challan**. It is used for approved returnable or non-returnable asset movement and must link to the Gate movement, asset record, approval history, and return closure.

### Challan types

- Tool and Equipment Movement Challan
- Return Against Earlier Asset Challan

### Challan header

- Official BALSONS logo
- Text: `BALSONS JTRWF INTERNAL OPERATIONS`
- Challan title
- Challan number, generated by the system
- Challan date and time
- Gate location
- Project code `JTRWF`
- Status
- QR or barcode-ready challan reference

### Movement details

- Movement direction, Inward or Outward
- Returnable or Non-Returnable
- Related Gate movement ID
- Related Stores receipt, issue, or movement ID
- Related approval reference
- Purpose of movement
- Destination or source
- Expected return date where applicable
- Responsible BALSONS person

### Transport details

- Vehicle number
- Vehicle type
- Driver name
- Driver mobile number
- Helper name where applicable
- Transporter or supplier
- External movement reference where supplied

### Item schedule

| Column | Field |
|---|---|
| 1 | Sr. No. |
| 2 | Item code or equipment ID |
| 3 | Description |
| 4 | Brand or model |
| 5 | Serial number where applicable |
| 6 | Quantity |
| 7 | Unit |
| 8 | Condition |
| 9 | Returnable status |
| 10 | Remarks |

### Authorization block

- Prepared by
- Stores Lead approval where required
- BALSONS Site In-charge approval for permanent transfer, disposal, or scrap
- Gate verification
- Driver or carrier acknowledgement
- Receiving person acknowledgement where applicable
- Date and time for every signature or confirmation

### Challan rules

- Challan number is immutable and generated under `LockService`.
- An outward challan cannot be printed as approved until required approvals are complete.
- Gate cannot change approved quantities or item IDs.
- A returnable challan must show expected return date.
- Overdue returnable challans appear in the Gate and Stores exception queues.
- A return challan must reference the original challan.
- Cancellation requires a reason and supervisor authorization.
- Every print, download, approval, correction, and closure is audited.

### Output format

- A4 print layout
- BALSONS header and footer
- Clear challan number and QR-ready reference
- Signature and acknowledgement areas
- PDF download
- Print-friendly black-and-white fallback
- Mobile preview before printing

## 12. Security controls

- Individual Gate accounts
- Default-deny server authorization
- Gate receives clearance-only HR fields
- Gate cannot edit HR, Stores, Equipment, or HSE master data
- Failed-login rate limiting
- No data returned before authentication
- Session timeout
- Audit trail for all corrections
- Restricted Drive evidence folder
- No live data in Git

## 13. Gate Supervisor controls

The Gate Supervisor may:

- Correct an operator entry with mandatory reason
- Close an exceptional open movement
- Review offline sync failures
- Review warnings
- Close the Gate shift
- Export the shift register
- Escalate unresolved conflicts to Administration

The Supervisor cannot silently delete a movement.

## 14. Acceptance checklist

- [ ] Employee entry works online.
- [ ] Employee exit works online.
- [ ] Expired induction warning appears and entry remains recordable.
- [ ] Tool and equipment movement works.
- [ ] Vehicle entry and exit work.
- [ ] Approved outward pass verifies successfully.
- [ ] Unapproved pass is rejected.
- [ ] Equipment ID and quantity mismatch is rejected.
- [ ] Duplicate open movement warning appears.
- [ ] Offline entry is retained locally.
- [ ] Offline exit is retained locally.
- [ ] Offline records synchronize once.
- [ ] Conflict appears in Administration.
- [ ] Photos and documents attach correctly.
- [ ] Gate reports export correctly.
- [ ] Unauthorized portal data is blocked.
- [ ] Gate owner signs the handover checklist.

## 15. Recommended build sequence

1. Gate data schema and IDs
2. Gate permissions and user session
3. Operations Home counters
4. Employee entry and exit
5. Vehicle movements
6. Tool and equipment movement verification
7. Offline queue and synchronization
8. Asset challan and evidence capture
9. Reports and shift closure
10. Security testing
11. Gate owner authorization

