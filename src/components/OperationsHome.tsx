import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  RefreshCw,
  ShieldAlert,
  Truck,
  Users,
  WifiOff,
  Wrench,
} from 'lucide-react';
import type { OfflineTransaction, PortalStateSnapshot } from '../types.ts';
import { BalsonsLogo } from './BalsonsLogo.tsx';

export type RegisterPresetFilter = {
  category?: 'ALL' | 'EMPLOYEE' | 'VEHICLE' | 'TOOL_EQUIPMENT';
  status?: 'ALL' | 'OPEN' | 'CLOSED' | 'OVERDUE' | 'WARNINGS';
  todayOnly?: boolean;
};

interface OperationsHomeProps {
  snapshot: PortalStateSnapshot;
  offlineQueue: OfflineTransaction[];
  isOffline: boolean;
  onNavigateQuickEntry: (tab: 'EMPLOYEE' | 'VEHICLE' | 'TOOL_EQUIPMENT') => void;
  onOpenRegister: (filter: RegisterPresetFilter) => void;
  onOpenChallans: (filter?: 'APPROVED' | 'ALL') => void;
  onOpenSyncCenter: () => void;
}

export function OperationsHome({
  snapshot,
  offlineQueue,
  isOffline,
  onNavigateQuickEntry,
  onOpenRegister,
  onOpenChallans,
  onOpenSyncCenter,
}: OperationsHomeProps) {
  const todayStr = new Date().toISOString().slice(0, 10);

  const employeesInside = snapshot.movements.filter(
    (m) => m.category === 'EMPLOYEE' && (m.status === 'OPEN' || m.status === 'OVERDUE')
  );
  const employeeEntriesToday = snapshot.movements.filter(
    (m) => m.category === 'EMPLOYEE' && m.entryTime.slice(0, 10) === todayStr
  );
  const employeeExitsToday = snapshot.movements.filter(
    (m) => m.category === 'EMPLOYEE' && m.exitTime && m.exitTime.slice(0, 10) === todayStr
  );
  const vehiclesInside = snapshot.movements.filter(
    (m) => m.category === 'VEHICLE' && (m.status === 'OPEN' || m.status === 'OVERDUE')
  );
  const openMovements = snapshot.movements.filter((m) => m.status === 'OPEN' || m.status === 'OVERDUE');
  const approvedChallansAwaiting = snapshot.challans.filter((c) => c.status === 'APPROVED');
  const equipmentExitsToday = snapshot.movements.filter(
    (m) => m.category === 'TOOL_EQUIPMENT' && m.entryTime.slice(0, 10) === todayStr
  );
  const warningsToday = snapshot.movements.filter(
    (m) => m.warningStatus !== 'NONE' && (m.entryTime.slice(0, 10) === todayStr || m.status === 'OVERDUE')
  );
  const offlinePending = offlineQueue.filter((q) => q.sync_status === 'PENDING_SYNC');
  const syncFailuresOrConflicts =
    offlineQueue.filter((q) => q.sync_status === 'FAILED' || q.sync_status === 'CONFLICT_REVIEW').length +
    snapshot.conflicts.filter((c) => c.status === 'PENDING_ADMIN').length;
  const overdueMovements = snapshot.movements.filter((m) => m.status === 'OVERDUE');

  const metrics = [
    {
      label: 'Employees Inside',
      value: employeesInside.length,
      note: 'Active on JTRWF site',
      icon: Users,
      tone: 'text-[#0B3B44]',
      onClick: () => onOpenRegister({ category: 'EMPLOYEE', status: 'OPEN' }),
    },
    {
      label: 'Employee Entries Today',
      value: employeeEntriesToday.length,
      note: 'Recorded today',
      icon: CheckCircle2,
      tone: 'text-[#008AA8]',
      onClick: () => onOpenRegister({ category: 'EMPLOYEE', status: 'ALL', todayOnly: true }),
    },
    {
      label: 'Employee Exits Today',
      value: employeeExitsToday.length,
      note: 'Closed today',
      icon: CheckCircle2,
      tone: 'text-emerald-700',
      onClick: () => onOpenRegister({ category: 'EMPLOYEE', status: 'CLOSED', todayOnly: true }),
    },
    {
      label: 'Vehicles Inside',
      value: vehiclesInside.length,
      note: 'Open vehicle entries',
      icon: Truck,
      tone: 'text-[#0B3B44]',
      onClick: () => onOpenRegister({ category: 'VEHICLE', status: 'OPEN' }),
    },
    {
      label: 'Open Movements',
      value: openMovements.length,
      note: 'All unclosed movements',
      icon: Clock,
      tone: 'text-slate-800',
      onClick: () => onOpenRegister({ category: 'ALL', status: 'OPEN' }),
    },
    {
      label: 'Approved Challans Awaiting Gate',
      value: approvedChallansAwaiting.length,
      note: 'Ready for exit verification',
      icon: ClipboardCheck,
      tone: 'text-[#008AA8]',
      onClick: () => onOpenChallans('APPROVED'),
    },
    {
      label: 'Equipment Exits Today',
      value: equipmentExitsToday.length,
      note: 'Challan-verified today',
      icon: Wrench,
      tone: 'text-slate-800',
      onClick: () => onOpenRegister({ category: 'TOOL_EQUIPMENT', status: 'ALL', todayOnly: true }),
    },
    {
      label: 'Warnings Active / Today',
      value: warningsToday.length,
      note: 'Expired induction / overdue',
      icon: AlertTriangle,
      tone: warningsToday.length > 0 ? 'text-amber-700' : 'text-slate-600',
      onClick: () => onOpenRegister({ category: 'ALL', status: 'WARNINGS' }),
    },
    {
      label: 'Offline Pending Sync',
      value: offlinePending.length,
      note: isOffline ? 'Offline mode active' : 'Queued locally',
      icon: WifiOff,
      tone: offlinePending.length > 0 ? 'text-amber-700' : 'text-slate-600',
      onClick: onOpenSyncCenter,
    },
    {
      label: 'Sync Failures & Conflicts',
      value: syncFailuresOrConflicts,
      note: 'Requires Admin review',
      icon: ShieldAlert,
      tone: syncFailuresOrConflicts > 0 ? 'text-[#E53935]' : 'text-slate-600',
      onClick: onOpenSyncCenter,
    },
    {
      label: 'Overdue Open Movements',
      value: overdueMovements.length,
      note: `Past ${snapshot.config.overdueHoursThreshold}h or return date`,
      icon: RefreshCw,
      tone: overdueMovements.length > 0 ? 'text-[#E53935]' : 'text-slate-600',
      onClick: () => onOpenRegister({ category: 'ALL', status: 'OVERDUE' }),
    },
  ];

  const recentMovements = snapshot.movements.slice(0, 8);

  return (
    <div className="space-y-6">
      {/* BALSONS Branded Operations Hero Strip */}
      <section className="bg-white border border-slate-200 rounded-2xl shadow-xs p-5 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-4 border-b border-slate-100">
          <div className="flex flex-wrap items-center gap-4">
            <BalsonsLogo variant="light-bg" showSubtitle />
            <div className="text-xs text-slate-600">
              <div className="font-semibold text-slate-900">{snapshot.config.siteName}</div>
              <div>
                {snapshot.config.operationScheduleLabel} · Default: {snapshot.config.defaultGateLocation}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenRegister({ category: 'ALL', status: 'ALL' })}
            className="min-h-[40px] px-4 rounded-xl bg-sky-50 border border-sky-200 text-xs font-semibold text-[#0B3B44] hover:bg-sky-100 inline-flex items-center gap-1.5 whitespace-nowrap self-start md:self-auto transition-colors"
          >
            <span>Open Movement Register</span>
            <ArrowRight className="w-4 h-4 text-[#008AA8]" />
          </button>
        </div>

        <div>
          <div className="text-xs font-semibold text-slate-500 mb-2.5">
            Primary Action — Quick Gate Entry & Verification
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => onNavigateQuickEntry('EMPLOYEE')}
              className="min-h-[60px] flex items-center justify-between px-4 py-3 rounded-xl bg-[#0B3B44] hover:bg-[#072930] text-white text-left shadow-xs transition-colors"
            >
              <div>
                <div className="text-sm font-semibold">Employee Entry / Exit</div>
                <div className="text-xs text-sky-100/80">Clearance check & warning log</div>
              </div>
              <Users className="w-5 h-5 text-[#00A8E8] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onNavigateQuickEntry('VEHICLE')}
              className="min-h-[60px] flex items-center justify-between px-4 py-3 rounded-xl bg-[#008AA8] hover:bg-[#00738D] text-white text-left shadow-xs transition-colors"
            >
              <div>
                <div className="text-sm font-semibold">Vehicle Entry / Exit</div>
                <div className="text-xs text-sky-100">Linked open-entry exit rule</div>
              </div>
              <Truck className="w-5 h-5 text-white shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onNavigateQuickEntry('TOOL_EQUIPMENT')}
              className="min-h-[60px] flex items-center justify-between px-4 py-3 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-[#0B3B44] text-left shadow-xs transition-colors"
            >
              <div>
                <div className="text-sm font-semibold">Tool & Equipment Challan</div>
                <div className="text-xs text-slate-600">Verify approved pass or return</div>
              </div>
              <Wrench className="w-5 h-5 text-[#E53935] shrink-0" />
            </button>
          </div>
        </div>
      </section>

      {/* Operational Counters Grid — every metric opens filtered register */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-semibold text-slate-900">Gate Operational Summary</h2>
          <span className="text-xs text-slate-500">Select any metric card to filter records</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3.5">
          {metrics.map((m) => {
            const Icon = m.icon;
            return (
              <button
                key={m.label}
                type="button"
                onClick={m.onClick}
                className="bg-white border border-slate-200 hover:border-[#008AA8] rounded-xl shadow-xs p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008AA8]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-600 leading-snug">{m.label}</span>
                  <Icon className={`w-4 h-4 shrink-0 ${m.tone}`} />
                </div>
                <div className={`text-2xl font-bold font-mono tabular-nums mt-2 ${m.tone}`}>{m.value}</div>
                <div className="text-xs text-slate-500 mt-1 truncate">{m.note}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Recent Gate Activity */}
      <section className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-slate-900">Recent Gate Activity</h2>
          <button
            type="button"
            onClick={() => onOpenRegister({ category: 'ALL', status: 'ALL' })}
            className="text-xs font-semibold text-[#008AA8] hover:underline whitespace-nowrap"
          >
            View all {snapshot.movements.length} movements
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-4">Movement ID</th>
                <th className="py-2.5 px-4">Type</th>
                <th className="py-2.5 px-4">Subject / Reference</th>
                <th className="py-2.5 px-4">Gate</th>
                <th className="py-2.5 px-4">Event Time</th>
                <th className="py-2.5 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {recentMovements.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No movements recorded yet. Use Quick Gate Entry above to log the first entry.
                  </td>
                </tr>
              ) : (
                recentMovements.map((mov) => (
                  <tr key={mov.id} className="hover:bg-sky-50/40 transition-colors">
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-800 whitespace-nowrap">
                      {mov.id}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                      {mov.category === 'EMPLOYEE'
                        ? 'Employee'
                        : mov.category === 'VEHICLE'
                          ? 'Vehicle'
                          : 'Tool & Equipment'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-900">
                      <div className="font-medium">
                        {mov.employeeName || mov.vehicleNumber || mov.challanNo}
                      </div>
                      <div className="text-xs text-slate-500">
                        {mov.employeeCode || mov.driverName || mov.equipmentSummary || mov.purpose}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">{mov.gateLocation}</td>
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                      {new Date(mov.entryTime).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          mov.status === 'OVERDUE'
                            ? 'text-[#E53935]'
                            : mov.status === 'OPEN'
                              ? 'text-[#008AA8]'
                              : 'text-emerald-700'
                        }`}
                      >
                        {mov.status}
                        {mov.warningStatus !== 'NONE' ? ` · ${mov.warningStatus.replace(/_/g, ' ')}` : ''}
                        {mov.syncStatus === 'PENDING_SYNC' ? ' · Pending Sync' : ''}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
