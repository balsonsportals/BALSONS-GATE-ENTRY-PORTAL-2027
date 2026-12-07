import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Lock,
  QrCode,
  Search,
  ShieldAlert,
  Truck,
  Users,
  WifiOff,
  Wrench,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  enqueueOfflineTransaction,
  getOrCreateDeviceId,
  normalizeVehicleLocal,
  processEvidenceFile,
} from '../lib/offlineQueue.ts';
import type {
  AssetChallan,
  AuthUser,
  EmployeeReference,
  GateMovement,
  PortalStateSnapshot,
} from '../types.ts';

interface QuickEntryWorkspaceProps {
  user: AuthUser;
  snapshot: PortalStateSnapshot;
  isOffline: boolean;
  initialTab?: 'EMPLOYEE' | 'VEHICLE' | 'TOOL_EQUIPMENT';
  initialChallanNo?: string;
  onRefreshState: () => Promise<void>;
  onOpenPrintChallan: (challan: AssetChallan) => void;
  onNotify?: (type: 'success' | 'warning' | 'error' | 'offline', text: string) => void;
}

const LAST_GATE_KEY = 'balsons_jtrwf_last_gate';

export function QuickEntryWorkspace({
  user,
  snapshot,
  isOffline,
  initialTab = 'EMPLOYEE',
  initialChallanNo,
  onRefreshState,
  onOpenPrintChallan,
  onNotify,
}: QuickEntryWorkspaceProps) {
  const [tab, setTab] = useState<'EMPLOYEE' | 'VEHICLE' | 'TOOL_EQUIPMENT'>(initialTab);
  const [gateLocation, setGateLocation] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(LAST_GATE_KEY);
      if (saved && snapshot.config.gateLocations.includes(saved)) return saved;
    } catch {
      // Ignore storage errors
    }
    return snapshot.config.defaultGateLocation;
  });
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'offline'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  function updateGateLocation(nextGate: string) {
    setGateLocation(nextGate);
    try {
      localStorage.setItem(LAST_GATE_KEY, nextGate);
    } catch {
      // Ignore storage errors
    }
  }

  function pushFeedback(type: 'success' | 'error' | 'offline', text: string) {
    setFeedback({ type, text });
    onNotify?.(type, text);
  }

  useEffect(() => {
    if (feedback) {
      onNotify?.(feedback.type, feedback.text);
    }
  }, [feedback, onNotify]);

  // Avoid unused warning if pushFeedback is kept for explicit callers
  void pushFeedback;

  // Employee state
  const [empMode, setEmpMode] = useState<'ENTRY' | 'EXIT'>('ENTRY');
  const [empSearch, setEmpSearch] = useState('');
  const [selectedEmp, setSelectedEmp] = useState<EmployeeReference | null>(null);
  const [empRemarks, setEmpRemarks] = useState('');
  const [empPhoto, setEmpPhoto] = useState<string | undefined>(undefined);
  const [selectedExitEmpMovId, setSelectedExitEmpMovId] = useState('');
  const [empExitRemarks, setEmpExitRemarks] = useState('');

  // Vehicle state
  const [vehMode, setVehMode] = useState<'ENTRY' | 'EXIT'>('ENTRY');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [vehicleType, setVehicleType] = useState('Utility Pickup');
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [helperName, setHelperName] = useState('');
  const [transporter, setTransporter] = useState('BALSONS Internal Fleet');
  const [vehPurpose, setVehPurpose] = useState('');
  const [linkedPassRef, setLinkedPassRef] = useState('');
  const [vehRemarks, setVehRemarks] = useState('');
  const [vehPhoto, setVehPhoto] = useState<string | undefined>(undefined);
  const [selectedExitVehMovId, setSelectedExitVehMovId] = useState('');
  const [vehExitRemarks, setVehExitRemarks] = useState('');

  // Tool & equipment challan state
  const [challanSearch, setChallanSearch] = useState(initialChallanNo || '');
  const [selectedChallan, setSelectedChallan] = useState<AssetChallan | null>(null);
  const [checkedQtyMap, setCheckedQtyMap] = useState<Record<string, number>>({});
  const [driverAck, setDriverAck] = useState('');
  const [challanRemarks, setChallanRemarks] = useState('');
  const [challanPhoto, setChallanPhoto] = useState<string | undefined>(undefined);

  // Return closure state
  const [securityInDate, setSecurityInDate] = useState(new Date().toISOString().slice(0, 10));
  const [conditionAtReturn, setConditionAtReturn] = useState('Good / Intact');
  const [receivingPerson, setReceivingPerson] = useState('');
  const [closureRemarks, setClosureRemarks] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (initialChallanNo) {
      setTab('TOOL_EQUIPMENT');
      setChallanSearch(initialChallanNo);
      const match = snapshot.challans.find((c) => c.challanNo === initialChallanNo);
      if (match) {
        selectChallan(match);
      }
    }
  }, [initialChallanNo, snapshot.challans]);

  useEffect(() => {
    function handleKeys(e: KeyboardEvent) {
      if (e.altKey && e.key === '1') {
        e.preventDefault();
        setTab('EMPLOYEE');
      } else if (e.altKey && e.key === '2') {
        e.preventDefault();
        setTab('VEHICLE');
      } else if (e.altKey && e.key === '3') {
        e.preventDefault();
        setTab('TOOL_EQUIPMENT');
      }
    }
    window.addEventListener('keydown', handleKeys);
    return () => window.removeEventListener('keydown', handleKeys);
  }, []);

  const filteredEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    if (!q) return snapshot.employees;
    return snapshot.employees.filter(
      (e) =>
        e.employeeCode.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        e.department.toLowerCase().includes(q)
    );
  }, [empSearch, snapshot.employees]);

  const openEmployeeMovements = useMemo(
    () =>
      snapshot.movements.filter(
        (m) => m.category === 'EMPLOYEE' && (m.status === 'OPEN' || m.status === 'OVERDUE')
      ),
    [snapshot.movements]
  );

  const openVehicleMovements = useMemo(
    () =>
      snapshot.movements.filter(
        (m) => m.category === 'VEHICLE' && (m.status === 'OPEN' || m.status === 'OVERDUE')
      ),
    [snapshot.movements]
  );

  const selectedEmpOpenMovement = useMemo(() => {
    if (!selectedEmp) return undefined;
    return openEmployeeMovements.find(
      (m) => m.employeeCode?.toUpperCase() === selectedEmp.employeeCode.toUpperCase()
    );
  }, [selectedEmp, openEmployeeMovements]);

  const duplicateVehicleEntry = useMemo(() => {
    const norm = normalizeVehicleLocal(vehicleNumber);
    if (norm.length < 4) return undefined;
    return openVehicleMovements.find((m) => m.normalizedVehicleNumber === norm);
  }, [vehicleNumber, openVehicleMovements]);

  const matchingChallans = useMemo(() => {
    const q = challanSearch.trim().toLowerCase();
    if (!q) return snapshot.challans;
    return snapshot.challans.filter(
      (c) =>
        c.challanNo.toLowerCase().includes(q) ||
        c.vehicleNumber.toLowerCase().includes(q) ||
        c.responsibleBalsonsPerson.toLowerCase().includes(q) ||
        c.items.some((i) => i.equipmentId.toLowerCase().includes(q))
    );
  }, [challanSearch, snapshot.challans]);

  function selectChallan(ch: AssetChallan) {
    setSelectedChallan(ch);
    const map: Record<string, number> = {};
    for (const item of ch.items) {
      map[item.equipmentId] = item.qty;
    }
    setCheckedQtyMap(map);
    setDriverAck(ch.driverName || '');
    setReceivingPerson(ch.responsibleBalsonsPerson || '');
  }

  async function handlePhotoUpload(
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (val: string | undefined) => void
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const processed = await processEvidenceFile(file);
      setter(processed);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Unable to process file.' });
    } finally {
      e.target.value = '';
    }
  }

  async function submitEmployeeEntry(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedEmp) {
      setFeedback({ type: 'error', text: 'Select an employee from the JTRWF clearance directory.' });
      return;
    }
    if (selectedEmpOpenMovement) {
      setFeedback({
        type: 'error',
        text: `Duplicate entry prevented: ${selectedEmp.name} already has open entry ${selectedEmpOpenMovement.id}.`,
      });
      return;
    }

    setBusy(true);
    setFeedback(null);
    const deviceId = getOrCreateDeviceId();

    try {
      if (isOffline) {
        const tx = await enqueueOfflineTransaction(user, 'EMPLOYEE_ENTRY', {
          employeeCode: selectedEmp.employeeCode,
          gateLocation,
          remarks: empRemarks,
          evidencePhotoDataUrl: empPhoto,
        });
        await onRefreshState();
        setFeedback({
          type: 'offline',
          text: `Saved offline (${tx.local_tx_id}) for ${selectedEmp.name}. Pending sync when connectivity resumes.`,
        });
      } else {
        const res = await api.recordEmployeeEntry({
          employeeCode: selectedEmp.employeeCode,
          gateLocation,
          remarks: empRemarks,
          evidencePhotoDataUrl: empPhoto,
          deviceId,
        });
        await onRefreshState();
        setFeedback({
          type: 'success',
          text: `Employee entry recorded: ${res.movement.id} (${selectedEmp.name})${
            res.movement.warningStatus !== 'NONE' ? ' · Warning logged' : ''
          }.`,
        });
      }
      setEmpRemarks('');
      setEmpPhoto(undefined);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to record entry.' });
    } finally {
      setBusy(false);
    }
  }

  async function submitEmployeeExit(e: React.FormEvent) {
    e.preventDefault();
    const targetMov = openEmployeeMovements.find((m) => m.id === selectedExitEmpMovId);
    if (!targetMov) {
      setFeedback({ type: 'error', text: 'Select an open employee entry to record exit.' });
      return;
    }

    setBusy(true);
    setFeedback(null);
    const deviceId = getOrCreateDeviceId();

    try {
      if (isOffline) {
        const tx = await enqueueOfflineTransaction(user, 'EMPLOYEE_EXIT', {
          movementId: targetMov.id,
          employeeCode: targetMov.employeeCode,
          gateLocation,
          exitRemarks: empExitRemarks,
          exitEvidencePhotoDataUrl: empPhoto,
        });
        await onRefreshState();
        setFeedback({
          type: 'offline',
          text: `Exit queued offline (${tx.local_tx_id}) for ${targetMov.employeeName}.`,
        });
      } else {
        const res = await api.recordEmployeeExit({
          movementId: targetMov.id,
          gateLocation,
          exitRemarks: empExitRemarks,
          exitEvidencePhotoDataUrl: empPhoto,
          deviceId,
        });
        await onRefreshState();
        setFeedback({
          type: 'success',
          text: `Employee exit closed: ${res.movement.id} (${res.movement.employeeName}).`,
        });
      }
      setSelectedExitEmpMovId('');
      setEmpExitRemarks('');
      setEmpPhoto(undefined);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to record exit.' });
    } finally {
      setBusy(false);
    }
  }

  async function submitVehicleEntry(e: React.FormEvent) {
    e.preventDefault();
    if (duplicateVehicleEntry) {
      setFeedback({
        type: 'error',
        text: `Duplicate vehicle entry prevented: ${vehicleNumber.toUpperCase()} is already inside (${duplicateVehicleEntry.id}).`,
      });
      return;
    }

    setBusy(true);
    setFeedback(null);
    const deviceId = getOrCreateDeviceId();
    const payload = {
      vehicleNumber,
      vehicleType,
      driverName,
      driverMobile,
      helperName,
      transporter,
      purpose: vehPurpose,
      linkedPassRef,
      gateLocation,
      remarks: vehRemarks,
      evidencePhotoDataUrl: vehPhoto,
      deviceId,
    };

    try {
      if (isOffline) {
        const tx = await enqueueOfflineTransaction(user, 'VEHICLE_ENTRY', payload);
        await onRefreshState();
        setFeedback({
          type: 'offline',
          text: `Vehicle entry saved offline (${tx.local_tx_id}) for ${vehicleNumber.toUpperCase()}.`,
        });
      } else {
        const res = await api.recordVehicleEntry(payload);
        await onRefreshState();
        setFeedback({
          type: 'success',
          text: `Vehicle entry recorded: ${res.movement.id} (${res.movement.vehicleNumber}).`,
        });
      }
      setVehicleNumber('');
      setDriverName('');
      setDriverMobile('');
      setHelperName('');
      setVehPurpose('');
      setLinkedPassRef('');
      setVehRemarks('');
      setVehPhoto(undefined);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to record vehicle entry.' });
    } finally {
      setBusy(false);
    }
  }

  async function submitVehicleExit(e: React.FormEvent) {
    e.preventDefault();
    const targetMov = openVehicleMovements.find((m) => m.id === selectedExitVehMovId);
    if (!targetMov) {
      setFeedback({ type: 'error', text: 'Vehicle exit must link to an open vehicle entry.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    const deviceId = getOrCreateDeviceId();

    try {
      if (isOffline) {
        const tx = await enqueueOfflineTransaction(user, 'VEHICLE_EXIT', {
          movementId: targetMov.id,
          gateLocation,
          exitRemarks: vehExitRemarks,
          exitEvidencePhotoDataUrl: vehPhoto,
        });
        await onRefreshState();
        setFeedback({
          type: 'offline',
          text: `Vehicle exit queued offline (${tx.local_tx_id}) for ${targetMov.vehicleNumber}.`,
        });
      } else {
        const res = await api.recordVehicleExit({
          movementId: targetMov.id,
          gateLocation,
          exitRemarks: vehExitRemarks,
          exitEvidencePhotoDataUrl: vehPhoto,
          deviceId,
        });
        await onRefreshState();
        setFeedback({
          type: 'success',
          text: `Vehicle exit recorded: ${res.movement.id} (${res.movement.vehicleNumber}).`,
        });
      }
      setSelectedExitVehMovId('');
      setVehExitRemarks('');
      setVehPhoto(undefined);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to record vehicle exit.' });
    } finally {
      setBusy(false);
    }
  }

  async function submitChallanExit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedChallan) return;
    if (selectedChallan.status !== 'APPROVED') {
      setFeedback({
        type: 'error',
        text: `Exit rejected: Challan ${selectedChallan.challanNo} is ${selectedChallan.status}. Only APPROVED challans can exit.`,
      });
      return;
    }
    const checkedQuantities = selectedChallan.items.map((item) => ({
      equipmentId: item.equipmentId,
      checkedQty: Number(checkedQtyMap[item.equipmentId] ?? 0),
    }));

    setBusy(true);
    setFeedback(null);
    const deviceId = getOrCreateDeviceId();

    try {
      if (isOffline) {
        for (const item of selectedChallan.items) {
          const match = checkedQuantities.find((q) => q.equipmentId === item.equipmentId);
          if (!match || match.checkedQty !== item.qty) {
            throw new Error(
              `Exit rejected: Verified quantity for ${item.equipmentId} (${match?.checkedQty ?? 0}) does not match approved quantity (${item.qty}).`
            );
          }
        }
        const tx = await enqueueOfflineTransaction(user, 'CHALLAN_EXIT', {
          challanNo: selectedChallan.challanNo,
          gateLocation,
          checkedQuantities,
          driverAcknowledgement: driverAck,
          remarks: challanRemarks,
          evidencePhotoDataUrl: challanPhoto,
        });
        await onRefreshState();
        setFeedback({
          type: 'offline',
          text: `Challan exit queued offline (${tx.local_tx_id}) for ${selectedChallan.challanNo}.`,
        });
      } else {
        const res = await api.recordChallanExit({
          challanNo: selectedChallan.challanNo,
          gateLocation,
          checkedQuantities,
          driverAcknowledgement: driverAck,
          remarks: challanRemarks,
          evidencePhotoDataUrl: challanPhoto,
          deviceId,
        });
        await onRefreshState();
        setSelectedChallan(res.challan);
        setFeedback({
          type: 'success',
          text: `Verified outward movement ${res.movement.id} for challan ${res.challan.challanNo}.`,
        });
      }
      setChallanRemarks('');
      setChallanPhoto(undefined);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Challan verification failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function submitChallanReturn(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedChallan) return;
    setBusy(true);
    setFeedback(null);
    const deviceId = getOrCreateDeviceId();

    try {
      if (isOffline) {
        const tx = await enqueueOfflineTransaction(user, 'CHALLAN_RETURN', {
          challanNo: selectedChallan.challanNo,
          securityInDate,
          conditionAtReturn,
          receivingPerson,
          closureRemarks,
          gateLocation,
          exitEvidencePhotoDataUrl: challanPhoto,
        });
        await onRefreshState();
        setFeedback({
          type: 'offline',
          text: `Return closure queued offline (${tx.local_tx_id}) for ${selectedChallan.challanNo}.`,
        });
      } else {
        const res = await api.recordChallanReturn({
          challanNo: selectedChallan.challanNo,
          securityInDate,
          conditionAtReturn,
          receivingPerson,
          closureRemarks,
          gateLocation,
          exitEvidencePhotoDataUrl: challanPhoto,
          deviceId,
        });
        await onRefreshState();
        setSelectedChallan(res.challan);
        setFeedback({
          type: 'success',
          text: `Return closure recorded for ${res.challan.challanNo} (Security In Date: ${res.challan.securityInDate}).`,
        });
      }
      setClosureRemarks('');
      setChallanPhoto(undefined);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Return closure failed.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Top Action Strip: Movement Type Tabs + Gate Location Selector */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl w-full lg:w-auto">
          <button
            type="button"
            onClick={() => {
              setTab('EMPLOYEE');
              setFeedback(null);
            }}
            className={`min-h-[44px] px-3 sm:px-4 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
              tab === 'EMPLOYEE' ? 'bg-[#0B3B44] text-white' : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            <Users className="w-4 h-4 shrink-0" />
            <span>Employee</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('VEHICLE');
              setFeedback(null);
            }}
            className={`min-h-[44px] px-3 sm:px-4 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
              tab === 'VEHICLE' ? 'bg-[#0B3B44] text-white' : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            <Truck className="w-4 h-4 shrink-0" />
            <span>Vehicle</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('TOOL_EQUIPMENT');
              setFeedback(null);
            }}
            className={`min-h-[44px] px-3 sm:px-4 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
              tab === 'TOOL_EQUIPMENT' ? 'bg-[#0B3B44] text-white' : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            <Wrench className="w-4 h-4 shrink-0" />
            <span>Tools & Equip.</span>
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="text-xs text-slate-500 whitespace-nowrap">
            Fixed Daily Operation · Shortcuts: <span className="font-mono">Alt+1/2/3</span>
          </div>
          <select
            aria-label="Gate Location"
            value={gateLocation}
            onChange={(e) => updateGateLocation(e.target.value)}
            className="h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#008AA8]"
          >
            {snapshot.config.gateLocations.map((loc) => (
              <option key={loc} value={loc}>
                {loc}
              </option>
            ))}
          </select>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-3 p-4 rounded-xl border text-sm ${
            feedback.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : feedback.type === 'offline'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {feedback.type === 'error' ? (
            <ShieldAlert className="w-5 h-5 shrink-0 text-[#D9232E]" />
          ) : feedback.type === 'offline' ? (
            <WifiOff className="w-5 h-5 shrink-0 text-amber-700" />
          ) : (
            <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-700" />
          )}
          <span className="font-medium">{feedback.text}</span>
        </div>
      )}

      {/* EMPLOYEE TAB */}
      {tab === 'EMPLOYEE' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Employee Gate Movement</h2>
              <p className="text-sm text-slate-600">
                Read-only JTRWF HR clearance check. Expired induction or credentials display a warning without blocking entry.
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
              <button
                type="button"
                onClick={() => setEmpMode('ENTRY')}
                className={`min-h-[40px] px-4 rounded-md text-xs font-semibold transition-colors ${
                  empMode === 'ENTRY' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Record Entry
              </button>
              <button
                type="button"
                onClick={() => setEmpMode('EXIT')}
                className={`min-h-[40px] px-4 rounded-md text-xs font-semibold transition-colors ${
                  empMode === 'EXIT' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Record Exit ({openEmployeeMovements.length} inside)
              </button>
            </div>
          </div>

          {empMode === 'ENTRY' ? (
            <form onSubmit={submitEmployeeEntry} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-6 space-y-3">
                <label className="block text-xs font-semibold text-slate-700">
                  Search or Scan Employee ID / Name
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={empSearch}
                    onChange={(e) => setEmpSearch(e.target.value)}
                    placeholder="Type BAL-JTR-103, Suresh, Welding..."
                    className="w-full h-11 pl-9 pr-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                  />
                </div>

                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {filteredEmployees.map((emp) => {
                    const isSelected = selectedEmp?.employeeCode === emp.employeeCode;
                    const isInside = openEmployeeMovements.some(
                      (m) => m.employeeCode?.toUpperCase() === emp.employeeCode.toUpperCase()
                    );
                    const hasWarn = emp.inductionStatus === 'EXPIRED' || emp.credentialStatus === 'EXPIRED';
                    return (
                      <button
                        key={emp.employeeCode}
                        type="button"
                        onClick={() => setSelectedEmp(emp)}
                        className={`w-full min-h-[52px] px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors ${
                          isSelected ? 'bg-sky-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div>
                          <div className="text-sm font-semibold text-slate-900">{emp.name}</div>
                          <div className="text-xs text-slate-500 font-mono tabular-nums">
                            {emp.employeeCode} · {emp.department}
                          </div>
                        </div>
                        <div className="text-right shrink-0 text-xs">
                          {isInside ? (
                            <span className="font-medium text-[#0284C7]">Currently Inside</span>
                          ) : hasWarn ? (
                            <span className="font-medium text-amber-700">Warning Flag</span>
                          ) : (
                            <span className="font-medium text-emerald-700">Cleared</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-6 space-y-4">
                {selectedEmp ? (
                  <div className="border border-slate-200 rounded-xl p-4 space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-base font-semibold text-slate-900">{selectedEmp.name}</div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          <span className="font-mono">{selectedEmp.employeeCode}</span> · {selectedEmp.designation} ·{' '}
                          {selectedEmp.department}
                        </div>
                      </div>
                      <span className="text-xs text-slate-500 inline-flex items-center gap-1">
                        <Lock className="w-3.5 h-3.5" /> Read-only HR
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-100">
                      <div>
                        <div className="text-slate-500">Induction Status</div>
                        <div
                          className={`font-semibold mt-0.5 ${
                            selectedEmp.inductionStatus === 'EXPIRED' ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {selectedEmp.inductionStatus} (Exp: {selectedEmp.inductionExpiryDate})
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Safety Credential</div>
                        <div
                          className={`font-semibold mt-0.5 ${
                            selectedEmp.credentialStatus === 'EXPIRED' ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {selectedEmp.credentialStatus} (Exp: {selectedEmp.credentialExpiryDate})
                        </div>
                      </div>
                    </div>

                    {(selectedEmp.inductionStatus === 'EXPIRED' || selectedEmp.credentialStatus === 'EXPIRED') && (
                      <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700 mt-0.5" />
                        <div>
                          <div className="font-semibold">Clearance Expiry Warning (Entry Permitted)</div>
                          <div className="mt-0.5">
                            {selectedEmp.clearanceNote}. Recording entry will log a traceable Gate warning without blocking access.
                          </div>
                        </div>
                      </div>
                    )}

                    {selectedEmpOpenMovement && (
                      <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
                        <ShieldAlert className="w-4 h-4 shrink-0 text-[#D9232E] mt-0.5" />
                        <div>
                          <div className="font-semibold">Duplicate Entry Blocked</div>
                          <div>
                            Employee already has open movement{' '}
                            <span className="font-mono">{selectedEmpOpenMovement.id}</span> recorded at{' '}
                            {new Date(selectedEmpOpenMovement.entryTime).toLocaleTimeString()}. Switch to Record Exit to close it.
                          </div>
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Entry Remarks</label>
                      <input
                        type="text"
                        value={empRemarks}
                        onChange={(e) => setEmpRemarks(e.target.value)}
                        placeholder="PPE verified, tool pouch checked, or warning note"
                        className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Optional Gate Photo / Document (PDF or Image)
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                          <Camera className="w-4 h-4 text-[#0284C7]" />
                          <span>
                            {empPhoto
                              ? empPhoto.startsWith('data:application/pdf')
                                ? 'PDF Attached (Replace)'
                                : 'Photo Attached (Replace)'
                              : 'Upload Photo / PDF'}
                          </span>
                          <input
                            type="file"
                            accept="image/*,application/pdf"
                            onChange={(e) => handlePhotoUpload(e, setEmpPhoto)}
                            className="sr-only"
                          />
                        </label>
                        {empPhoto && (
                          <button
                            type="button"
                            onClick={() => setEmpPhoto(undefined)}
                            className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={busy || Boolean(selectedEmpOpenMovement)}
                      className="w-full h-12 rounded-xl bg-[#00A8E8] hover:bg-[#0284C7] text-white font-semibold text-sm transition-colors disabled:opacity-50"
                    >
                      {busy
                        ? 'Recording…'
                        : isOffline
                          ? 'Queue Employee Entry Offline'
                          : 'Record Employee Entry'}
                    </button>
                  </div>
                ) : (
                  <div className="border border-dashed border-slate-300 rounded-xl p-8 text-center text-sm text-slate-500">
                    Select an employee from the directory on the left to inspect clearance status and record Gate entry.
                  </div>
                )}
              </div>
            </form>
          ) : (
            <form onSubmit={submitEmployeeExit} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Select Open Employee Entry to Close
                </label>
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-80 overflow-y-auto">
                  {openEmployeeMovements.length === 0 ? (
                    <div className="p-6 text-center text-sm text-slate-500">No employees currently open inside.</div>
                  ) : (
                    openEmployeeMovements.map((mov) => (
                      <button
                        key={mov.id}
                        type="button"
                        onClick={() => setSelectedExitEmpMovId(mov.id)}
                        className={`w-full min-h-[54px] px-4 py-3 text-left flex items-center justify-between gap-3 ${
                          selectedExitEmpMovId === mov.id ? 'bg-sky-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div>
                          <div className="text-sm font-semibold text-slate-900">
                            {mov.employeeName} <span className="font-mono text-xs text-slate-500">({mov.employeeCode})</span>
                          </div>
                          <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                            {mov.id} · Entered {new Date(mov.entryTime).toLocaleString()} · {mov.gateLocation}
                          </div>
                        </div>
                        <span className="text-xs font-semibold text-[#0284C7] shrink-0">
                          {mov.status}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>

              <div className="lg:col-span-5 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Exit Remarks</label>
                  <input
                    type="text"
                    value={empExitRemarks}
                    onChange={(e) => setEmpExitRemarks(e.target.value)}
                    placeholder="Gate exit verified"
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Optional Exit Photo / Document (PDF or Image)
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                      <Camera className="w-4 h-4 text-[#0284C7]" />
                      <span>
                        {empPhoto
                          ? empPhoto.startsWith('data:application/pdf')
                            ? 'PDF Attached'
                            : 'Photo Attached'
                          : 'Upload Photo / PDF'}
                      </span>
                      <input
                        type="file"
                        accept="image/*,application/pdf"
                        onChange={(e) => handlePhotoUpload(e, setEmpPhoto)}
                        className="sr-only"
                      />
                    </label>
                    {empPhoto && (
                      <button
                        type="button"
                        onClick={() => setEmpPhoto(undefined)}
                        className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy || !selectedExitEmpMovId}
                  className="w-full h-12 rounded-xl bg-[#0B3B44] hover:bg-[#072930] text-white font-semibold text-sm transition-colors disabled:opacity-50"
                >
                  {busy ? 'Closing…' : isOffline ? 'Queue Employee Exit Offline' : 'Record Employee Exit'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* VEHICLE TAB */}
      {tab === 'VEHICLE' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Vehicle Gate Movement</h2>
              <p className="text-sm text-slate-600">
                Vehicle numbers normalize automatically to block duplicate open entries. Every vehicle exit links to an open entry.
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
              <button
                type="button"
                onClick={() => setVehMode('ENTRY')}
                className={`min-h-[40px] px-4 rounded-md text-xs font-semibold transition-colors ${
                  vehMode === 'ENTRY' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Vehicle Entry
              </button>
              <button
                type="button"
                onClick={() => setVehMode('EXIT')}
                className={`min-h-[40px] px-4 rounded-md text-xs font-semibold transition-colors ${
                  vehMode === 'EXIT' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Vehicle Exit ({openVehicleMovements.length} open)
              </button>
            </div>
          </div>

          {vehMode === 'ENTRY' ? (
            <form onSubmit={submitVehicleEntry} className="space-y-4">
              {duplicateVehicleEntry && (
                <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
                  <ShieldAlert className="w-4 h-4 shrink-0 text-[#D9232E] mt-0.5" />
                  <span>
                    Duplicate vehicle entry blocked: <strong>{duplicateVehicleEntry.vehicleNumber}</strong> already has an open entry ({duplicateVehicleEntry.id}). Record its exit first.
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Vehicle Number *</label>
                  <input
                    type="text"
                    required
                    value={vehicleNumber}
                    onChange={(e) => setVehicleNumber(e.target.value)}
                    placeholder="MH 43 BP 9012"
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 font-mono text-sm uppercase focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Vehicle Type *</label>
                  <select
                    value={vehicleType}
                    onChange={(e) => setVehicleType(e.target.value)}
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                  >
                    <option value="Utility Pickup">Utility Pickup</option>
                    <option value="Flatbed LCV">Flatbed LCV</option>
                    <option value="Crew Van">Crew Van</option>
                    <option value="Hydra / Crane Carrier">Hydra / Crane Carrier</option>
                    <option value="Trailer / Heavy Truck">Trailer / Heavy Truck</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Driver Name *</label>
                  <input
                    type="text"
                    required
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    placeholder="Full name"
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Driver Mobile *</label>
                  <input
                    type="tel"
                    required
                    value={driverMobile}
                    onChange={(e) => setDriverMobile(e.target.value)}
                    placeholder="10-digit mobile"
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Helper Name</label>
                  <input
                    type="text"
                    value={helperName}
                    onChange={(e) => setHelperName(e.target.value)}
                    placeholder="Optional helper"
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Transporter *</label>
                  <input
                    type="text"
                    required
                    value={transporter}
                    onChange={(e) => setTransporter(e.target.value)}
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Purpose *</label>
                  <input
                    type="text"
                    required
                    value={vehPurpose}
                    onChange={(e) => setVehPurpose(e.target.value)}
                    placeholder="Tool deployment, crew transport, equipment return"
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Linked Challan / Pass Reference
                  </label>
                  <input
                    type="text"
                    list="jtrwf-challan-refs"
                    value={linkedPassRef}
                    onChange={(e) => setLinkedPassRef(e.target.value)}
                    placeholder="CH-JTRWF-2026-0001"
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                  />
                  <datalist id="jtrwf-challan-refs">
                    {snapshot.challans.map((c) => (
                      <option key={c.challanNo} value={c.challanNo}>
                        {c.challanNo} ({c.status})
                      </option>
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                    <Camera className="w-4 h-4 text-[#0284C7]" />
                    <span>
                      {vehPhoto
                        ? vehPhoto.startsWith('data:application/pdf')
                          ? 'PDF Attached'
                          : 'Photo Attached'
                        : 'Attach Photo / PDF Doc'}
                    </span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      onChange={(e) => handlePhotoUpload(e, setVehPhoto)}
                      className="sr-only"
                    />
                  </label>
                  {vehPhoto && (
                    <button
                      type="button"
                      onClick={() => setVehPhoto(undefined)}
                      className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
                    >
                      Remove
                    </button>
                  )}
                  <input
                    type="text"
                    value={vehRemarks}
                    onChange={(e) => setVehRemarks(e.target.value)}
                    placeholder="Gate remarks"
                    className="h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy || Boolean(duplicateVehicleEntry)}
                  className="min-h-[48px] px-6 rounded-xl bg-[#00A8E8] hover:bg-[#0284C7] text-white font-semibold text-sm transition-colors disabled:opacity-50"
                >
                  {busy ? 'Recording…' : isOffline ? 'Queue Vehicle Entry Offline' : 'Record Vehicle Entry'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={submitVehicleExit} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Link to Open Vehicle Entry (Mandatory)
                </label>
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-80 overflow-y-auto">
                  {openVehicleMovements.length === 0 ? (
                    <div className="p-6 text-center text-sm text-slate-500">
                      No open vehicle entries currently inside.
                    </div>
                  ) : (
                    openVehicleMovements.map((mov) => (
                      <button
                        key={mov.id}
                        type="button"
                        onClick={() => setSelectedExitVehMovId(mov.id)}
                        className={`w-full min-h-[56px] px-4 py-3 text-left flex items-center justify-between gap-3 ${
                          selectedExitVehMovId === mov.id ? 'bg-sky-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div>
                          <div className="text-sm font-semibold text-slate-900 font-mono">
                            {mov.vehicleNumber}{' '}
                            <span className="font-sans font-normal text-xs text-slate-600">
                              · {mov.vehicleType} · Driver: {mov.driverName}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                            {mov.id} · In: {new Date(mov.entryTime).toLocaleString()}
                            {mov.linkedPassRef ? ` · Pass: ${mov.linkedPassRef}` : ''}
                          </div>
                        </div>
                        <span className="text-xs font-semibold text-[#0284C7] shrink-0">{mov.status}</span>
                      </button>
                    ))
                  )}
                </div>
              </div>

              <div className="lg:col-span-5 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Exit Remarks</label>
                  <input
                    type="text"
                    value={vehExitRemarks}
                    onChange={(e) => setVehExitRemarks(e.target.value)}
                    placeholder="Seal/pass verified at exit"
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Optional Exit Photo / Document (PDF or Image)
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                      <Camera className="w-4 h-4 text-[#0284C7]" />
                      <span>
                        {vehPhoto
                          ? vehPhoto.startsWith('data:application/pdf')
                            ? 'PDF Attached'
                            : 'Photo Attached'
                          : 'Upload Photo / PDF'}
                      </span>
                      <input
                        type="file"
                        accept="image/*,application/pdf"
                        onChange={(e) => handlePhotoUpload(e, setVehPhoto)}
                        className="sr-only"
                      />
                    </label>
                    {vehPhoto && (
                      <button
                        type="button"
                        onClick={() => setVehPhoto(undefined)}
                        className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy || !selectedExitVehMovId}
                  className="w-full h-12 rounded-xl bg-[#0B3B44] hover:bg-[#072930] text-white font-semibold text-sm transition-colors disabled:opacity-50"
                >
                  {busy ? 'Closing…' : isOffline ? 'Queue Vehicle Exit Offline' : 'Record Linked Vehicle Exit'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* TOOL & EQUIPMENT CHALLAN TAB */}
      {tab === 'TOOL_EQUIPMENT' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="pb-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Tool & Equipment Challan Verification</h2>
              <p className="text-sm text-slate-600">
                Requires an approved BALSONS challan. Gate verifies quantities and cannot modify approved asset IDs or quantities.
              </p>
            </div>
            {selectedChallan && selectedChallan.status !== 'DRAFT' && selectedChallan.status !== 'CANCELLED' && (
              <button
                type="button"
                onClick={() => onOpenPrintChallan(selectedChallan)}
                className="min-h-[40px] px-4 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap self-start"
              >
                Print A4 Challan
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 space-y-3">
              <label className="block text-xs font-semibold text-slate-700">
                Scan QR / Search Challan No., Vehicle, or Equipment ID
              </label>
              <div className="relative">
                <QrCode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={challanSearch}
                  onChange={(e) => setChallanSearch(e.target.value)}
                  placeholder="CH-JTRWF-2026-0001 or EQ-HTW-019"
                  className="w-full h-11 pl-9 pr-3 rounded-lg border border-slate-300 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                />
              </div>

              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-96 overflow-y-auto">
                {matchingChallans.map((ch) => (
                  <button
                    key={ch.challanNo}
                    type="button"
                    onClick={() => selectChallan(ch)}
                    className={`w-full min-h-[60px] px-3.5 py-3 text-left flex items-center justify-between gap-2 ${
                      selectedChallan?.challanNo === ch.challanNo ? 'bg-sky-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold font-mono text-slate-900 truncate">{ch.challanNo}</div>
                      <div className="text-xs text-slate-600 truncate">
                        {ch.assetTo} · {ch.vehicleNumber}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {ch.items.length} item(s) · {ch.movementClass === 'RETURNABLE' ? 'Returnable' : 'Non-Returnable'}
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold shrink-0 ${
                        ch.status === 'APPROVED'
                          ? 'text-[#0284C7]'
                          : ch.status === 'USED'
                            ? 'text-amber-700'
                            : ch.status === 'CLOSED'
                              ? 'text-emerald-700'
                              : 'text-[#D9232E]'
                      }`}
                    >
                      {ch.status}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7">
              {selectedChallan ? (
                <div className="border border-slate-200 rounded-xl p-4 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-100">
                    <div>
                      <div className="text-base font-bold font-mono text-slate-900">{selectedChallan.challanNo}</div>
                      <div className="text-xs text-slate-600 mt-0.5">
                        From: {selectedChallan.assetFrom} → To: {selectedChallan.assetTo}
                      </div>
                    </div>
                    <div className="text-right text-xs">
                      <div className="font-semibold text-slate-900">Status: {selectedChallan.status}</div>
                      <div className="text-slate-500 font-mono">Ref: {selectedChallan.approvalReference}</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <div className="text-slate-500">Responsible Person</div>
                      <div className="font-medium text-slate-900">{selectedChallan.responsibleBalsonsPerson}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Vehicle & Driver</div>
                      <div className="font-medium text-slate-900">
                        {selectedChallan.vehicleNumber} ({selectedChallan.driverName})
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Returnable Class</div>
                      <div className="font-medium text-slate-900">
                        {selectedChallan.movementClass === 'RETURNABLE'
                          ? `Returnable (Due: ${selectedChallan.expectedReturnDate || 'TBD'})`
                          : 'Non-Returnable'}
                      </div>
                    </div>
                  </div>

                  {selectedChallan.status === 'DRAFT' && (
                    <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
                      <ShieldAlert className="w-4 h-4 shrink-0 text-[#D9232E] mt-0.5" />
                      <span>
                        Unapproved challan: Status is <strong>DRAFT</strong>. Admin approval is required before Gate release.
                      </span>
                    </div>
                  )}

                  {selectedChallan.status === 'CANCELLED' && (
                    <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
                      <ShieldAlert className="w-4 h-4 shrink-0 text-[#D9232E] mt-0.5" />
                      <span>Challan is CANCELLED ({selectedChallan.cancellationReason}). Exit blocked.</span>
                    </div>
                  )}

                  {/* Locked Asset Schedule */}
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                          <th className="py-2 px-3">Equipment ID</th>
                          <th className="py-2 px-3">Description & Serial</th>
                          <th className="py-2 px-3 text-right">Approved Qty</th>
                          <th className="py-2 px-3 text-right">Qty Checked</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {selectedChallan.items.map((item) => {
                          const checkedVal = checkedQtyMap[item.equipmentId] ?? item.qty;
                          const mismatch = Number(checkedVal) !== Number(item.qty);
                          return (
                            <tr key={item.equipmentId}>
                              <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                {item.equipmentId}
                              </td>
                              <td className="py-2 px-3 text-slate-700">
                                <div>{item.description}</div>
                                <div className="text-[11px] text-slate-500 font-mono">
                                  S/N: {item.serialNumber} · {item.condition}
                                </div>
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                {item.qty} {item.unit}
                              </td>
                              <td className="py-2 px-3 text-right whitespace-nowrap">
                                {selectedChallan.status === 'APPROVED' ? (
                                  <input
                                    type="number"
                                    min={0}
                                    value={checkedVal}
                                    onChange={(e) =>
                                      setCheckedQtyMap((prev) => ({
                                        ...prev,
                                        [item.equipmentId]: Number(e.target.value),
                                      }))
                                    }
                                    className={`w-20 h-9 px-2 rounded border text-right font-mono tabular-nums ${
                                      mismatch ? 'border-[#D9232E] bg-red-50 text-red-900' : 'border-slate-300'
                                    }`}
                                  />
                                ) : (
                                  <span className="font-mono tabular-nums">
                                    {item.quantityChecked ?? item.qty} {item.unit}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {selectedChallan.status === 'APPROVED' && (
                    <form onSubmit={submitChallanExit} className="space-y-3 pt-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Driver / Carrier Acknowledgement
                          </label>
                          <input
                            type="text"
                            value={driverAck}
                            onChange={(e) => setDriverAck(e.target.value)}
                            className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">Gate Remarks</label>
                          <input
                            type="text"
                            value={challanRemarks}
                            onChange={(e) => setChallanRemarks(e.target.value)}
                            placeholder="Physical count & seal verified"
                            className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm"
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                            <Camera className="w-4 h-4 text-[#0284C7]" />
                            <span>
                              {challanPhoto
                                ? challanPhoto.startsWith('data:application/pdf')
                                  ? 'PDF Evidence Attached'
                                  : 'Evidence Photo Attached'
                                : 'Attach Photo / PDF Doc'}
                            </span>
                            <input
                              type="file"
                              accept="image/*,application/pdf"
                              onChange={(e) => handlePhotoUpload(e, setChallanPhoto)}
                              className="sr-only"
                            />
                          </label>
                          {challanPhoto && (
                            <button
                              type="button"
                              onClick={() => setChallanPhoto(undefined)}
                              className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                        <button
                          type="submit"
                          disabled={busy}
                          className="min-h-[48px] px-6 rounded-xl bg-[#00A8E8] hover:bg-[#0284C7] text-white font-semibold text-sm inline-flex items-center gap-2 transition-colors disabled:opacity-50"
                        >
                          <ClipboardCheck className="w-4 h-4" />
                          <span>
                            {busy ? 'Verifying…' : isOffline ? 'Queue Challan Exit Offline' : 'Verify & Record Gate Exit'}
                          </span>
                        </button>
                      </div>
                    </form>
                  )}

                  {selectedChallan.status === 'USED' && selectedChallan.movementClass === 'RETURNABLE' && (
                    <form onSubmit={submitChallanReturn} className="space-y-3 pt-3 border-t border-slate-100">
                      <div className="text-xs font-semibold text-[#0B3B44]">
                        Return Closure Against Earlier Asset Challan ({selectedChallan.challanNo})
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">Security In Date *</label>
                          <input
                            type="date"
                            required
                            value={securityInDate}
                            onChange={(e) => setSecurityInDate(e.target.value)}
                            className="w-full h-11 px-3 rounded-lg border border-slate-300 font-mono text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">Condition at Return *</label>
                          <input
                            type="text"
                            required
                            value={conditionAtReturn}
                            onChange={(e) => setConditionAtReturn(e.target.value)}
                            className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">Receiving Person *</label>
                          <input
                            type="text"
                            required
                            value={receivingPerson}
                            onChange={(e) => setReceivingPerson(e.target.value)}
                            className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">Return Closure Remarks</label>
                        <input
                          type="text"
                          value={closureRemarks}
                          onChange={(e) => setClosureRemarks(e.target.value)}
                          placeholder="All serial numbers inspected and returned to crib"
                          className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                            <Camera className="w-4 h-4 text-[#0284C7]" />
                            <span>
                              {challanPhoto
                                ? challanPhoto.startsWith('data:application/pdf')
                                  ? 'Return PDF Attached'
                                  : 'Return Photo Attached'
                                : 'Attach Return Photo / PDF'}
                            </span>
                            <input
                              type="file"
                              accept="image/*,application/pdf"
                              onChange={(e) => handlePhotoUpload(e, setChallanPhoto)}
                              className="sr-only"
                            />
                          </label>
                          {challanPhoto && (
                            <button
                              type="button"
                              onClick={() => setChallanPhoto(undefined)}
                              className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                        <button
                          type="submit"
                          disabled={busy}
                          className="min-h-[48px] px-6 rounded-xl bg-[#0B3B44] hover:bg-[#072930] text-white font-semibold text-sm transition-colors disabled:opacity-50"
                        >
                          {busy ? 'Closing…' : isOffline ? 'Queue Return Closure Offline' : 'Record Return & Close Challan'}
                        </button>
                      </div>
                    </form>
                  )}

                  {selectedChallan.status === 'CLOSED' && (
                    <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                      Closed ({selectedChallan.gateClosureStatus}) · Gate Entry No:{' '}
                      <span className="font-mono">{selectedChallan.gateMovementId}</span>
                      {selectedChallan.securityInDate ? ` · Security In Date: ${selectedChallan.securityInDate}` : ''}
                    </div>
                  )}
                </div>
              ) : (
                <div className="border border-dashed border-slate-300 rounded-xl p-8 text-center text-sm text-slate-500">
                  Select a BALSONS Asset Movement Challan on the left or scan its Challan No. to verify outward release or return closure.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
