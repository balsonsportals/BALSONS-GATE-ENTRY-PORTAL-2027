import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  LogOut,
  Search,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { enqueueOfflineTransaction, getOrCreateDeviceId } from '../lib/offlineQueue.ts';
import type { AuthUser, GateMovement, PortalStateSnapshot } from '../types.ts';
import type { RegisterPresetFilter } from './OperationsHome.tsx';

interface RegisterTableProps {
  user: AuthUser;
  snapshot: PortalStateSnapshot;
  isOffline: boolean;
  search: string;
  filter: RegisterPresetFilter;
  onSearchChange: (val: string) => void;
  onFilterChange: (next: RegisterPresetFilter) => void;
  onRefreshState: () => Promise<void>;
  onNotify: (type: 'success' | 'warning' | 'error' | 'offline', text: string) => void;
}

const PAGE_SIZE = 12;

export function RegisterTable({
  user,
  snapshot,
  isOffline,
  search,
  filter,
  onSearchChange,
  onFilterChange,
  onRefreshState,
  onNotify,
}: RegisterTableProps) {
  const [page, setPage] = useState(1);
  const [detailMov, setDetailMov] = useState<GateMovement | null>(null);
  const [confirmExitMov, setConfirmExitMov] = useState<GateMovement | null>(null);
  const [confirmExitRemarks, setConfirmExitRemarks] = useState('');

  const [correctTarget, setCorrectTarget] = useState<GateMovement | null>(null);
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionGate, setCorrectionGate] = useState('');
  const [correctionRemarks, setCorrectionRemarks] = useState('');
  const [closeExceptional, setCloseExceptional] = useState(false);

  const [saving, setSaving] = useState(false);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);

  const categoryFilter = filter.category || 'ALL';
  const statusFilter = filter.status || 'ALL';
  const todayOnly = Boolean(filter.todayOnly);
  const todayStr = new Date().toISOString().slice(0, 10);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.movements.filter((m) => {
      if (categoryFilter !== 'ALL' && m.category !== categoryFilter) return false;
      if (statusFilter === 'OPEN' && m.status !== 'OPEN' && m.status !== 'OVERDUE') return false;
      if (statusFilter === 'CLOSED' && m.status !== 'CLOSED' && m.status !== 'EXIT_RECORDED') return false;
      if (statusFilter === 'OVERDUE' && m.status !== 'OVERDUE') return false;
      if (statusFilter === 'WARNINGS' && m.warningStatus === 'NONE') return false;
      if (todayOnly) {
        const hitEntry = m.entryTime.slice(0, 10) === todayStr;
        const hitExit = m.exitTime?.slice(0, 10) === todayStr;
        if (!hitEntry && !hitExit) return false;
      }
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        (m.employeeName || '').toLowerCase().includes(q) ||
        (m.employeeCode || '').toLowerCase().includes(q) ||
        (m.vehicleNumber || '').toLowerCase().includes(q) ||
        (m.challanNo || '').toLowerCase().includes(q) ||
        (m.driverName || '').toLowerCase().includes(q) ||
        (m.gateLocation || '').toLowerCase().includes(q)
      );
    });
  }, [snapshot.movements, search, categoryFilter, statusFilter, todayOnly, todayStr]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  function openExitConfirmation(mov: GateMovement) {
    setConfirmExitMov(mov);
    setConfirmExitRemarks('Gate exit verified');
  }

  async function handleConfirmExit(e: React.FormEvent) {
    e.preventDefault();
    if (!confirmExitMov) return;
    setSaving(true);
    const deviceId = getOrCreateDeviceId();
    try {
      if (confirmExitMov.category === 'EMPLOYEE') {
        if (isOffline) {
          await enqueueOfflineTransaction(user, 'EMPLOYEE_EXIT', {
            movementId: confirmExitMov.id,
            employeeCode: confirmExitMov.employeeCode,
            gateLocation: confirmExitMov.gateLocation,
            exitRemarks: confirmExitRemarks,
          });
        } else {
          await api.recordEmployeeExit({
            movementId: confirmExitMov.id,
            gateLocation: confirmExitMov.gateLocation,
            exitRemarks: confirmExitRemarks,
            deviceId,
          });
        }
      } else if (confirmExitMov.category === 'VEHICLE') {
        if (isOffline) {
          await enqueueOfflineTransaction(user, 'VEHICLE_EXIT', {
            movementId: confirmExitMov.id,
            gateLocation: confirmExitMov.gateLocation,
            exitRemarks: confirmExitRemarks,
          });
        } else {
          await api.recordVehicleExit({
            movementId: confirmExitMov.id,
            gateLocation: confirmExitMov.gateLocation,
            exitRemarks: confirmExitRemarks,
            deviceId,
          });
        }
      }
      await onRefreshState();
      onNotify(
        isOffline ? 'offline' : 'success',
        `Exit recorded for ${confirmExitMov.id}${isOffline ? ' (Queued Offline)' : ''}.`
      );
      setConfirmExitMov(null);
      setDetailMov(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to record exit.');
    } finally {
      setSaving(false);
    }
  }

  function openCorrection(mov: GateMovement) {
    setCorrectTarget(mov);
    setCorrectionReason('');
    setCorrectionGate(mov.gateLocation);
    setCorrectionRemarks(mov.remarks || '');
    setCloseExceptional(false);
  }

  async function submitCorrection(e: React.FormEvent) {
    e.preventDefault();
    if (!correctTarget) return;
    if (isOffline) {
      onNotify('warning', 'Supervisor/Admin corrections require an online connection for audit logging.');
      return;
    }
    setSaving(true);
    try {
      const res = await api.correctMovement(correctTarget.id, {
        correctionReason,
        gateLocation: correctionGate,
        remarks: correctionRemarks,
        status: closeExceptional ? 'CLOSED' : undefined,
        deviceId: getOrCreateDeviceId(),
      });
      await onRefreshState();
      onNotify('success', `Audited correction applied to ${correctTarget.id}.`);
      setCorrectTarget(null);
      if (detailMov?.id === res.movement.id) {
        setDetailMov(res.movement);
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Correction failed.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                onSearchChange(e.target.value);
                setPage(1);
              }}
              placeholder="Search Movement ID, Name, Vehicle, Challan…"
              className="w-full h-11 pl-9 pr-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#008AA8]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['ALL', 'EMPLOYEE', 'VEHICLE', 'TOOL_EQUIPMENT'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    onFilterChange({ ...filter, category: cat });
                    setPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                    categoryFilter === cat ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {cat === 'ALL'
                    ? 'All Types'
                    : cat === 'EMPLOYEE'
                      ? 'Employees'
                      : cat === 'VEHICLE'
                        ? 'Vehicles'
                        : 'Tools & Equip.'}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['ALL', 'OPEN', 'OVERDUE', 'WARNINGS', 'CLOSED'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    onFilterChange({ ...filter, status: st });
                    setPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                    statusFilter === st ? 'bg-[#0B3B44] text-white' : 'text-slate-600'
                  }`}
                >
                  {st === 'ALL' ? 'All Status' : st.charAt(0) + st.slice(1).toLowerCase()}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                onFilterChange({ ...filter, todayOnly: !todayOnly });
                setPage(1);
              }}
              className={`h-9 px-3 rounded-lg border text-xs font-medium whitespace-nowrap ${
                todayOnly ? 'bg-sky-50 border-[#008AA8] text-[#0B3B44]' : 'border-slate-300 text-slate-700'
              }`}
            >
              Today Only
            </button>
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Movement ID</th>
                <th className="py-3 px-4">Subject & Details</th>
                <th className="py-3 px-4">Gate / Operator</th>
                <th className="py-3 px-4">Timestamps</th>
                <th className="py-3 px-4">Status & Warnings</th>
                <th className="py-3 px-4 text-right">Next Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    No matching Gate movements found.
                  </td>
                </tr>
              ) : (
                pageRows.map((mov) => (
                  <tr
                    key={mov.id}
                    onClick={() => setDetailMov(mov)}
                    className="hover:bg-sky-50/40 cursor-pointer align-top transition-colors"
                  >
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono text-xs font-semibold tabular-nums text-slate-900">{mov.id}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {mov.category === 'EMPLOYEE'
                          ? 'Employee'
                          : mov.category === 'VEHICLE'
                            ? 'Vehicle'
                            : 'Tool & Equip.'}{' '}
                        · {mov.direction}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400">{mov.deviceId}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">
                        {mov.employeeName || mov.vehicleNumber || mov.challanNo}
                      </div>
                      <div className="text-xs text-slate-600">
                        {mov.employeeCode || mov.driverName || mov.equipmentSummary}
                        {mov.purpose ? ` · ${mov.purpose}` : ''}
                      </div>
                      {mov.remarks && <div className="text-xs text-slate-500 mt-0.5">Note: {mov.remarks}</div>}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                      <div className="font-medium">{mov.gateLocation}</div>
                      <div className="text-slate-500">{mov.operatorName}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                      <div>In: {new Date(mov.entryTime).toLocaleString()}</div>
                      {mov.exitTime && <div>Out: {new Date(mov.exitTime).toLocaleString()}</div>}
                      {mov.expectedReturnDate && <div>Due: {mov.expectedReturnDate}</div>}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div
                        className={`font-semibold ${
                          mov.status === 'OVERDUE'
                            ? 'text-[#E53935]'
                            : mov.status === 'OPEN'
                              ? 'text-[#008AA8]'
                              : 'text-emerald-700'
                        }`}
                      >
                        {mov.status} · {mov.syncStatus}
                      </div>
                      {mov.warningStatus !== 'NONE' && (
                        <div className="inline-flex items-center gap-1 text-amber-800 font-medium mt-1">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>{mov.warningStatus.replace(/_/g, ' ')}</span>
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDetailMov(mov)}
                          className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Review</span>
                        </button>
                        {(mov.status === 'OPEN' || mov.status === 'OVERDUE') &&
                          mov.category !== 'TOOL_EQUIPMENT' && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => openExitConfirmation(mov)}
                              className="min-h-[36px] px-3 rounded-lg bg-[#0B3B44] hover:bg-[#072930] text-white text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span>Close / Exit</span>
                            </button>
                          )}
                        <button
                          type="button"
                          onClick={() => openCorrection(mov)}
                          className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Correct</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <span className="font-mono tabular-nums">
            Showing {filtered.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}–
            {Math.min(currentPage * PAGE_SIZE, filtered.length)} of {filtered.length} records
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40 inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>
            <span className="px-2 font-mono tabular-nums">
              {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40 inline-flex items-center gap-1"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Record Review Slide-Over Detail Drawer */}
      {detailMov && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex justify-end"
          onClick={() => setDetailMov(null)}
        >
          <div
            className="bg-white w-full max-w-lg h-full overflow-y-auto p-6 space-y-5 border-l border-slate-200 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-200">
              <div>
                <div className="text-xs font-semibold text-[#008AA8]">Movement Record Review</div>
                <h3 className="text-lg font-bold font-mono text-slate-900 mt-0.5">{detailMov.id}</h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailMov(null)}
                className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="text-slate-500">Category / Direction</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {detailMov.category} · {detailMov.direction}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Current Status</div>
                <div
                  className={`font-semibold mt-0.5 ${
                    detailMov.status === 'OVERDUE'
                      ? 'text-[#E53935]'
                      : detailMov.status === 'OPEN'
                        ? 'text-[#008AA8]'
                        : 'text-emerald-700'
                  }`}
                >
                  {detailMov.status} ({detailMov.syncStatus})
                </div>
              </div>
              <div>
                <div className="text-slate-500">Subject</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {detailMov.employeeName || detailMov.vehicleNumber || detailMov.challanNo}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Gate Location</div>
                <div className="font-medium text-slate-900 mt-0.5">{detailMov.gateLocation}</div>
              </div>
              <div>
                <div className="text-slate-500">Entry Timestamp</div>
                <div className="font-mono text-slate-900 mt-0.5">
                  {new Date(detailMov.entryTime).toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Exit Timestamp</div>
                <div className="font-mono text-slate-900 mt-0.5">
                  {detailMov.exitTime ? new Date(detailMov.exitTime).toLocaleString() : 'Still Open'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Operator</div>
                <div className="text-slate-900 mt-0.5">
                  {detailMov.operatorName} ({detailMov.operatorRole})
                </div>
              </div>
              <div>
                <div className="text-slate-500">Device ID</div>
                <div className="font-mono text-slate-900 mt-0.5">{detailMov.deviceId}</div>
              </div>
            </div>

            {detailMov.warningStatus !== 'NONE' && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700 mt-0.5" />
                <div>
                  <div className="font-semibold">{detailMov.warningStatus.replace(/_/g, ' ')}</div>
                  <div>{detailMov.warningDetails}</div>
                </div>
              </div>
            )}

            {(detailMov.remarks || detailMov.exitRemarks || detailMov.correctionReason) && (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                {detailMov.remarks && (
                  <div>
                    <span className="font-semibold text-slate-700">Entry Remarks: </span>
                    {detailMov.remarks}
                  </div>
                )}
                {detailMov.exitRemarks && (
                  <div>
                    <span className="font-semibold text-slate-700">Exit Remarks: </span>
                    {detailMov.exitRemarks}
                  </div>
                )}
                {detailMov.correctionReason && (
                  <div className="text-amber-800">
                    <span className="font-semibold">Correction Audit: </span>
                    {detailMov.correctionReason}
                  </div>
                )}
              </div>
            )}

            {(detailMov.evidencePhotoDataUrl || detailMov.exitEvidencePhotoDataUrl || detailMov.driveWebViewLink) && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-700">Captured Evidence &amp; Documents</div>
                  {detailMov.driveWebViewLink && detailMov.driveWebViewLink.startsWith('https://') && (
                    <a
                      href={detailMov.driveWebViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-semibold text-[#008AA8] hover:underline inline-flex items-center gap-1"
                    >
                      <span>Open in Google Drive</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>

                {[
                  { label: 'Entry / Outward Evidence', dataUrl: detailMov.evidencePhotoDataUrl },
                  { label: 'Exit / Return Evidence', dataUrl: detailMov.exitEvidencePhotoDataUrl },
                ]
                  .filter((item): item is { label: string; dataUrl: string } => Boolean(item.dataUrl))
                  .map((item) =>
                    item.dataUrl.startsWith('data:application/pdf') ? (
                      <div
                        key={item.label}
                        className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2 text-slate-800 font-medium">
                          <FileText className="w-4 h-4 text-[#D9232E] shrink-0" />
                          <span>{item.label} (PDF Document)</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setPhotoPreview(item.dataUrl)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#0B3B44] text-white font-semibold hover:bg-[#072930]"
                          >
                            Preview PDF
                          </button>
                          <a
                            href={item.dataUrl}
                            download={`${detailMov.id}_${item.label.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.pdf`}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50"
                          >
                            Download
                          </a>
                        </div>
                      </div>
                    ) : (
                      <div key={item.label} className="space-y-1">
                        <div className="text-[11px] font-medium text-slate-500">{item.label}</div>
                        <img
                          src={item.dataUrl}
                          alt={item.label}
                          onClick={() => setPhotoPreview(item.dataUrl)}
                          className="w-full max-h-56 object-cover rounded-xl border border-slate-200 cursor-pointer"
                        />
                      </div>
                    )
                  )}
              </div>
            )}

            <div className="pt-4 border-t border-slate-200 flex flex-wrap gap-2.5">
              {(detailMov.status === 'OPEN' || detailMov.status === 'OVERDUE') &&
                detailMov.category !== 'TOOL_EQUIPMENT' && (
                  <button
                    type="button"
                    onClick={() => openExitConfirmation(detailMov)}
                    className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#0B3B44] hover:bg-[#072930] text-white text-xs font-semibold inline-flex items-center justify-center gap-2"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Confirm & Record Exit</span>
                  </button>
                )}
              <button
                type="button"
                onClick={() => openCorrection(detailMov)}
                className="flex-1 min-h-[44px] px-4 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center justify-center gap-2"
              >
                <Edit3 className="w-4 h-4" />
                <span>Audited Correction</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Exit / Close Modal */}
      {confirmExitMov && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmExit}
            className="bg-white rounded-2xl border border-slate-200 shadow-lg max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-lg font-semibold text-slate-900">Confirm Movement Exit</h3>
            <p className="text-xs text-slate-600">
              Confirm closing{' '}
              <span className="font-mono font-semibold text-slate-900">{confirmExitMov.id}</span> for{' '}
              <strong>{confirmExitMov.employeeName || confirmExitMov.vehicleNumber}</strong> at{' '}
              {confirmExitMov.gateLocation}.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Exit Remarks</label>
              <input
                type="text"
                value={confirmExitRemarks}
                onChange={(e) => setConfirmExitRemarks(e.target.value)}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmExitMov(null)}
                className="h-10 px-4 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-10 px-5 rounded-lg bg-[#0B3B44] text-white text-xs font-semibold disabled:opacity-50"
              >
                {saving ? 'Closing…' : 'Confirm Exit'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Audited Correction Modal */}
      {correctTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={submitCorrection}
            className="bg-white rounded-2xl border border-slate-200 shadow-lg max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-slate-900">Audited Movement Correction</h3>
              <button
                type="button"
                onClick={() => setCorrectTarget(null)}
                className="text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Record <span className="font-mono font-semibold">{correctTarget.id}</span> cannot be silently deleted. Every correction requires a reason and writes an immutable audit log.
            </p>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Gate Location</label>
              <select
                value={correctionGate}
                onChange={(e) => setCorrectionGate(e.target.value)}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {snapshot.config.gateLocations.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
              <input
                type="text"
                value={correctionRemarks}
                onChange={(e) => setCorrectionRemarks(e.target.value)}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            {(correctTarget.status === 'OPEN' || correctTarget.status === 'OVERDUE') && (
              <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={closeExceptional}
                  onChange={(e) => setCloseExceptional(e.target.checked)}
                  className="w-4 h-4 accent-[#0B3B44]"
                />
                <span>Close exceptional open movement now</span>
              </label>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Mandatory Correction Reason *
              </label>
              <textarea
                required
                minLength={5}
                rows={3}
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
                placeholder="Explain why this record is being corrected or closed exceptionally"
                className="w-full p-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#008AA8]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCorrectTarget(null)}
                className="h-10 px-4 rounded-lg border border-slate-300 text-sm font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-10 px-4 rounded-lg bg-[#0B3B44] text-white text-sm font-semibold disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save Audited Correction'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Evidence Preview Modal (Photo or PDF) */}
      {photoPreview && (
        <div
          className="no-print fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={() => setPhotoPreview(null)}
        >
          <div className="bg-white rounded-xl p-3 max-w-2xl w-full" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
              <span className="text-xs font-semibold text-slate-700">
                {photoPreview.startsWith('data:application/pdf')
                  ? 'Gate Evidence PDF Document'
                  : 'Gate Evidence Photo'}
              </span>
              <button type="button" onClick={() => setPhotoPreview(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            {photoPreview.startsWith('data:application/pdf') ? (
              <object
                data={photoPreview}
                type="application/pdf"
                className="w-full h-[70vh] rounded-lg border border-slate-200"
              >
                <div className="p-6 text-center text-xs text-slate-600 space-y-2">
                  <div>Inline PDF preview is blocked by this browser.</div>
                  <a
                    href={photoPreview}
                    download="gate_evidence_document.pdf"
                    className="inline-block px-4 py-2 rounded-lg bg-[#0B3B44] text-white font-semibold"
                  >
                    Download PDF Document
                  </a>
                </div>
              </object>
            ) : (
              <img src={photoPreview} alt="Gate evidence" className="w-full max-h-[70vh] object-contain rounded-lg" />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
