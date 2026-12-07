import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Plus,
  Printer,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { AssetChallan, AuthUser, PortalStateSnapshot } from '../types.ts';

interface ChallanWorkspaceProps {
  user: AuthUser;
  snapshot: PortalStateSnapshot;
  isOffline: boolean;
  initialFilter?: 'ALL' | 'APPROVED';
  onRefreshState: () => Promise<void>;
  onVerifyAtGate: (challanNo: string) => void;
  onOpenPrintChallan: (challan: AssetChallan) => void;
}

export function ChallanWorkspace({
  user,
  snapshot,
  isOffline,
  initialFilter = 'ALL',
  onRefreshState,
  onVerifyAtGate,
  onOpenPrintChallan,
}: ChallanWorkspaceProps) {
  const [filter, setFilter] = useState<'ALL' | 'APPROVED' | 'DRAFT' | 'USED' | 'CLOSED'>(initialFilter);
  const [showCreate, setShowCreate] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<AssetChallan | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Create form fields (Admin only)
  const [movementClass, setMovementClass] = useState<'RETURNABLE' | 'NON_RETURNABLE'>('RETURNABLE');
  const [assetFrom, setAssetFrom] = useState(
    'BALSONS HEAVY LIFT AND SHIFT AT-MANJAR WADI, PO- RANJANI TAKL-JUNNER DIST-PUNE-410504'
  );
  const [fromGstNo, setFromGstNo] = useState('27AOZPM9947H2ZS');
  const [assetTo, setAssetTo] = useState(
    'Jupiter Tatravagonka Railwheel Factory, IDCO Industrial Area, Haladiapada, Khordha District, Odisha – 752056, India'
  );
  const [toGstNo, setToGstNo] = useState('19AAACC5823E2ZV');
  const [responsiblePerson, setResponsiblePerson] = useState('');
  const [purpose, setPurpose] = useState('');
  const [expectedReturnDate, setExpectedReturnDate] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [vehicleType, setVehicleType] = useState('Utility Pickup');
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [equipmentId, setEquipmentId] = useState('');
  const [description, setDescription] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [sizeDimensions, setSizeDimensions] = useState('');
  const [qty, setQty] = useState(1);
  const [unit, setUnit] = useState('Nos');
  const [condition, setCondition] = useState('Good / Calibrated');
  const [approveImmediately, setApproveImmediately] = useState(true);

  const isAdmin = user.role === 'ADMIN';
  const todayStr = new Date().toISOString().slice(0, 10);

  const filteredChallans = useMemo(() => {
    if (filter === 'ALL') return snapshot.challans;
    return snapshot.challans.filter((c) => c.status === filter);
  }, [snapshot.challans, filter]);

  async function handleApprove(ch: AssetChallan) {
    if (isOffline) {
      setFeedback('Challan approvals require server connectivity.');
      return;
    }
    setBusy(true);
    try {
      await api.approveChallan(ch.challanNo);
      await onRefreshState();
      setFeedback(`Challan ${ch.challanNo} approved for Gate release.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!cancelTarget) return;
    setBusy(true);
    try {
      await api.cancelChallan(cancelTarget.challanNo, cancelReason);
      await onRefreshState();
      setFeedback(`Challan ${cancelTarget.challanNo} cancelled with audit record.`);
      setCancelTarget(null);
      setCancelReason('');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Cancellation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isOffline) {
      setFeedback('Creating new official challans requires server connectivity.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.createChallan({
        movementClass,
        assetFrom,
        fromGstNo,
        assetTo,
        toGstNo,
        responsibleBalsonsPerson: responsiblePerson,
        purpose,
        expectedReturnDate: movementClass === 'RETURNABLE' ? expectedReturnDate : undefined,
        vehicleNumber,
        vehicleType,
        driverName,
        driverMobile,
        approveImmediately,
        gateLocation: snapshot.config.defaultGateLocation,
        items: [
          {
            equipmentId,
            description,
            serialNumber,
            sizeDimensions: sizeDimensions || undefined,
            qty,
            unit,
            condition,
          },
        ],
      });
      await onRefreshState();
      setFeedback(`Created challan ${res.challan.challanNo} (${res.challan.status}).`);
      setShowCreate(false);
      setPurpose('');
      setEquipmentId('');
      setDescription('');
      setSerialNumber('');
      setSizeDimensions('');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to create challan.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(['ALL', 'APPROVED', 'DRAFT', 'USED', 'CLOSED'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                filter === f ? 'bg-[#0B3B44] text-white' : 'text-slate-600'
              }`}
            >
              {f === 'ALL' ? 'All Challans' : f === 'USED' ? 'Out / Pending Return' : f.charAt(0) + f.slice(1).toLowerCase()}
            </button>
          ))}
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="min-h-[42px] px-4 rounded-lg bg-[#00A8E8] hover:bg-[#0284C7] text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>New Asset Challan</span>
          </button>
        )}
      </div>

      {feedback && (
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 flex items-center justify-between">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="w-4 h-4 text-slate-500" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {filteredChallans.map((ch) => {
          const isOverdue =
            ch.status === 'USED' &&
            ch.movementClass === 'RETURNABLE' &&
            ch.expectedReturnDate &&
            ch.expectedReturnDate < todayStr;

          return (
            <div key={ch.challanNo} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <div className="text-base font-bold font-mono text-slate-900">{ch.challanNo}</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {ch.challanDate} · {ch.movementClass === 'RETURNABLE' ? 'Returnable' : 'Non-Returnable'} ·{' '}
                    {ch.items.length} line item(s)
                  </div>
                </div>
                <div className="text-right text-xs">
                  <span
                    className={`font-semibold ${
                      isOverdue || ch.status === 'CANCELLED' || ch.status === 'DRAFT'
                        ? 'text-[#D9232E]'
                        : ch.status === 'APPROVED'
                          ? 'text-[#0284C7]'
                          : 'text-emerald-700'
                    }`}
                  >
                    {ch.status}
                    {isOverdue ? ' · OVERDUE RETURN' : ''}
                  </span>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5">{ch.approvalReference}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">From → To</div>
                  <div className="font-medium text-slate-900">
                    {ch.assetFrom} → {ch.assetTo}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Vehicle & Driver</div>
                  <div className="font-medium text-slate-900">
                    <span className="font-mono">{ch.vehicleNumber}</span> · {ch.driverName}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Responsible Person</div>
                  <div className="font-medium text-slate-900">{ch.responsibleBalsonsPerson}</div>
                </div>
                <div>
                  <div className="text-slate-500">Expected Return / Security In</div>
                  <div className="font-mono text-slate-900">
                    {ch.securityInDate
                      ? `In: ${ch.securityInDate}`
                      : ch.expectedReturnDate || 'Non-Returnable'}
                  </div>
                </div>
              </div>

              <div className="text-xs text-slate-700 pt-1">
                <span className="font-semibold">Items: </span>
                {ch.items.map((i) => `${i.equipmentId} (${i.description}, ${i.qty} ${i.unit})`).join('; ')}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                <div className="flex flex-wrap items-center gap-2">
                  {ch.status === 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() => onVerifyAtGate(ch.challanNo)}
                      className="min-h-[38px] px-3.5 rounded-lg bg-[#00A8E8] hover:bg-[#0284C7] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      <span>Verify Gate Exit</span>
                    </button>
                  )}

                  {ch.status === 'USED' && ch.movementClass === 'RETURNABLE' && (
                    <button
                      type="button"
                      onClick={() => onVerifyAtGate(ch.challanNo)}
                      className="min-h-[38px] px-3.5 rounded-lg bg-[#0B3B44] hover:bg-[#072930] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Record Return Closure</span>
                    </button>
                  )}

                  {isAdmin && ch.status === 'DRAFT' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleApprove(ch)}
                      className="min-h-[38px] px-3.5 rounded-lg bg-[#0B3B44] hover:bg-[#072930] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve Challan</span>
                    </button>
                  )}

                  {isAdmin && (ch.status === 'DRAFT' || ch.status === 'APPROVED') && (
                    <button
                      type="button"
                      onClick={() => setCancelTarget(ch)}
                      className="min-h-[38px] px-3 rounded-lg border border-red-200 text-xs font-medium text-[#D9232E] hover:bg-red-50 inline-flex items-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Cancel</span>
                    </button>
                  )}
                </div>

                {ch.status !== 'DRAFT' && ch.status !== 'CANCELLED' ? (
                  <button
                    type="button"
                    onClick={() => onOpenPrintChallan(ch)}
                    className="min-h-[38px] px-3.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>A4 Print ({ch.printCount})</span>
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5" /> Approval required to print
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Create Challan Modal (Admin) */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/50 overflow-y-auto p-4 flex items-center justify-center">
          <form
            onSubmit={handleCreateSubmit}
            className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-lg font-semibold text-slate-900">Create BALSONS Asset Movement Challan</h3>
              <button type="button" onClick={() => setShowCreate(false)}>
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Movement Class</label>
                <select
                  value={movementClass}
                  onChange={(e) => setMovementClass(e.target.value as 'RETURNABLE' | 'NON_RETURNABLE')}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="RETURNABLE">Returnable</option>
                  <option value="NON_RETURNABLE">Non-Returnable</option>
                </select>
              </div>
              {movementClass === 'RETURNABLE' && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Expected Return Date</label>
                  <input
                    type="date"
                    required
                    value={expectedReturnDate}
                    onChange={(e) => setExpectedReturnDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
              )}
              <div>
                <label className="block font-medium text-slate-700 mb-1">From *</label>
                <input
                  type="text"
                  required
                  value={assetFrom}
                  onChange={(e) => setAssetFrom(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">To *</label>
                <input
                  type="text"
                  required
                  value={assetTo}
                  onChange={(e) => setAssetTo(e.target.value)}
                  placeholder="Jupiter Tatravagonka Railwheel Factory..."
                  className="w-full h-10 px-3 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">From GST No.</label>
                <input
                  type="text"
                  value={fromGstNo}
                  onChange={(e) => setFromGstNo(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono uppercase"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">To GST No.</label>
                <input
                  type="text"
                  value={toGstNo}
                  onChange={(e) => setToGstNo(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono uppercase"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Responsible BALSONS Person *</label>
                <input
                  type="text"
                  required
                  value={responsiblePerson}
                  onChange={(e) => setResponsiblePerson(e.target.value)}
                  placeholder="Amitabh Patel (BAL-JTR-102)"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Purpose *</label>
                <input
                  type="text"
                  required
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Vehicle Number *</label>
                <input
                  type="text"
                  required
                  value={vehicleNumber}
                  onChange={(e) => setVehicleNumber(e.target.value)}
                  placeholder="MH 43 BP 7742"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono uppercase"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Driver Name & Mobile *</label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    placeholder="Driver name"
                    className="h-10 px-2.5 rounded-lg border border-slate-300"
                  />
                  <input
                    type="tel"
                    required
                    value={driverMobile}
                    onChange={(e) => setDriverMobile(e.target.value)}
                    placeholder="Mobile"
                    className="h-10 px-2.5 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Tool / Equip. ID *</label>
                <input
                  type="text"
                  required
                  value={equipmentId}
                  onChange={(e) => setEquipmentId(e.target.value)}
                  placeholder="EQ-HTW-025"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Description *</label>
                <input
                  type="text"
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Hydraulic Bolt Tensioner"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Serial Number *</label>
                <input
                  type="text"
                  required
                  value={serialNumber}
                  onChange={(e) => setSerialNumber(e.target.value)}
                  placeholder="SN-88401"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Quantity & Unit *</label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={1}
                    required
                    value={qty}
                    onChange={(e) => setQty(Number(e.target.value))}
                    className="h-10 px-2.5 rounded-lg border border-slate-300 font-mono"
                  />
                  <input
                    type="text"
                    required
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    className="h-10 px-2.5 rounded-lg border border-slate-300"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Size (inches) B x H x L</label>
                <input
                  type="text"
                  value={sizeDimensions}
                  onChange={(e) => setSizeDimensions(e.target.value)}
                  placeholder="18 x 12 x 10"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Condition</label>
                <input
                  type="text"
                  value={condition}
                  onChange={(e) => setCondition(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs font-medium text-slate-800 pt-1">
              <input
                type="checkbox"
                checked={approveImmediately}
                onChange={(e) => setApproveImmediately(e.target.checked)}
                className="w-4 h-4 accent-[#0B3B44]"
              />
              <span>Approve immediately for Gate use</span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="h-10 px-4 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-10 px-5 rounded-lg bg-[#0B3B44] text-white text-xs font-semibold disabled:opacity-50"
              >
                {busy ? 'Creating…' : 'Create Challan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cancel Challan Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 p-4 flex items-center justify-center">
          <form
            onSubmit={handleCancelSubmit}
            className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-lg font-semibold text-slate-900">Cancel Challan {cancelTarget.challanNo}</h3>
            <p className="text-xs text-slate-600">Provide an audit reason for cancelling this asset movement challan.</p>
            <textarea
              required
              minLength={5}
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Cancellation reason"
              className="w-full p-3 rounded-lg border border-slate-300 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="h-10 px-4 rounded-lg border border-slate-300 text-xs font-medium"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-10 px-4 rounded-lg bg-[#D9232E] text-white text-xs font-semibold"
              >
                Confirm Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
