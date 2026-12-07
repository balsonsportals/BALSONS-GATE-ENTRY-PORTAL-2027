import { Printer, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { AssetChallan } from '../types.ts';
import { BALSONS_LOGO_PATH } from './BalsonsLogo.tsx';

interface ChallanPrintModalProps {
  challan: AssetChallan;
  isOffline: boolean;
  onClose: () => void;
  onPrinted: () => Promise<void>;
}

function DeterministicQrSvg({ value }: { value: string }) {
  const size = 11;
  let seed = 5381;
  for (let i = 0; i < value.length; i++) {
    seed = (seed * 33) ^ value.charCodeAt(i);
  }
  const cells: { x: number; y: number }[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inCorner =
        (x < 3 && y < 3) || (x >= size - 3 && y < 3) || (x < 3 && y >= size - 3);
      if (inCorner) {
        const isBorder =
          x === 0 ||
          x === 2 ||
          y === 0 ||
          y === 2 ||
          x === size - 1 ||
          x === size - 3 ||
          y === size - 1 ||
          y === size - 3;
        const isCenter =
          (x === 1 && y === 1) || (x === size - 2 && y === 1) || (x === 1 && y === size - 2);
        if (isBorder || isCenter) cells.push({ x, y });
      } else {
        const bit = ((seed >>> ((x * 7 + y * 13) % 24)) ^ (x + y)) & 1;
        if (bit === 1) cells.push({ x, y });
      }
    }
  }
  return (
    <svg width="52" height="52" viewBox={`0 0 ${size} ${size}`} aria-label={`QR Reference ${value}`}>
      <rect width={size} height={size} fill="#FFFFFF" />
      {cells.map((c, idx) => (
        <rect key={idx} x={c.x} y={c.y} width={1} height={1} fill="#0F172A" />
      ))}
    </svg>
  );
}

function formatDateDisplay(isoOrDate: string): string {
  if (!isoOrDate) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoOrDate);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  return isoOrDate;
}

export function ChallanPrintModal({ challan, isOffline, onClose, onPrinted }: ChallanPrintModalProps) {
  async function handlePrint() {
    if (!isOffline) {
      try {
        await api.auditChallanPrint(challan.challanNo);
        await onPrinted();
      } catch {
        // Allow print preview even if audit call lags
      }
    }
    window.print();
  }

  const totalQty = challan.items.reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
  const blankRowCount = Math.max(0, 6 - challan.items.length);
  const defaultNote =
    challan.movementClass === 'RETURNABLE'
      ? 'the above material is for job work handling of heavy machines , equipment. Will be returned after completing work.'
      : 'the above material is dispatched for approved JTRWF site operations and yard deployment (Non-Returnable).';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/70 overflow-y-auto p-2 sm:p-6 print:p-0 print:bg-white print:static">
      {/* Screen Toolbar */}
      <div className="no-print max-w-[210mm] mx-auto mb-3 bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-slate-900">BALSONS A4 Material Challan Print Preview</div>
          <div className="text-xs text-slate-500 font-mono">
            {challan.challanNo} · Print Count: {challan.printCount}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePrint}
            className="min-h-[40px] px-4 rounded-lg bg-[#0B3B44] hover:bg-[#072930] text-white text-xs font-semibold inline-flex items-center gap-2"
          >
            <Printer className="w-4 h-4" />
            <span>Print / Save A4 PDF</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
          >
            <X className="w-4 h-4" />
            <span>Close</span>
          </button>
        </div>
      </div>

      {/* A4 Printable Sheet matching BALSONS Heavy Lift & Shift Challan Format */}
      <div className="print-only-container max-w-[210mm] mx-auto bg-white border border-slate-300 shadow-sm px-6 py-5 sm:px-8 sm:py-6 text-black text-[11px] leading-snug">
        {/* Letterhead Header */}
        <div className="grid grid-cols-12 gap-4 items-start pb-2.5">
          {/* Left Capabilities & Sectors */}
          <div className="col-span-7 space-y-1.5">
            <div className="text-[11px] font-semibold text-black">Specialized in….</div>
            <ul className="space-y-0.5 text-[10.5px] text-slate-900 pl-1">
              <li className="flex items-start gap-1.5">
                <span className="font-bold leading-none mt-0.5">•</span>
                <span>Heavy Cargo Lifters, Movers &amp; Erectors</span>
              </li>
              <li className="flex items-start gap-1.5">
                <span className="font-bold leading-none mt-0.5">•</span>
                <span>Loading, Unloading, Internal Shifting of Cargo</span>
              </li>
              <li className="flex items-start gap-1.5">
                <span className="font-bold leading-none mt-0.5">•</span>
                <span>Dismantling, Erection, Assembly &amp; Commissioning</span>
              </li>
              <li className="flex items-start gap-1.5">
                <span className="font-bold leading-none mt-0.5">•</span>
                <span>Plant Relocation on Turnkey Basis.</span>
              </li>
              <li className="flex items-start gap-1.5">
                <span className="font-bold leading-none mt-0.5">•</span>
                <span>Project Logistics, Project Engineering</span>
              </li>
              <li className="flex items-start gap-1.5">
                <span className="font-bold leading-none mt-0.5">•</span>
                <span>Heavy Project handling</span>
              </li>
              <li className="flex items-start gap-1.5">
                <span className="font-bold leading-none mt-0.5">•</span>
                <span>Heavy Crane &amp; Gantry Supplier</span>
              </li>
            </ul>
            <div className="pt-1 text-[10.5px] font-bold text-[#005B7F] leading-tight">
              Automobile, Forging, Stamping, Petrochemical, Ports,
              <br />
              Steel, Railways, Power, Off-Shore Services, Civil Sectors.
            </div>
          </div>

          {/* Right Official BALSONS Logo & Registered Office */}
          <div className="col-span-5 text-right space-y-1">
            <div className="flex flex-col items-end">
              <img
                src={BALSONS_LOGO_PATH}
                alt="BALSONS Official Logo"
                className="h-11 w-auto object-contain"
              />
              <div className="text-[10px] font-extrabold tracking-[0.12em] text-[#D9232E] mt-0.5 pr-0.5">
                HEAVY LIFT &amp; SHIFT
              </div>
            </div>
            <div className="text-[10px] text-slate-900 leading-tight pt-1">
              <div>
                <span className="font-semibold">Reg. Off:</span> Shop no. 4, Creative Paradise,
              </div>
              <div>Near Shani Mandir, Plot 13, CDC Purna Nagar,</div>
              <div>Chinchwad Pune Maharashtra India 411019</div>
              <div className="font-medium pt-0.5">
                <span className="font-semibold">Ph:</span> +91 9860099326/+91 9527399199
              </div>
              <div>
                <span className="font-semibold">Email :</span> info@balsonsheavylift.com
              </div>
              <div>
                <span className="font-semibold">Website:</span> www.balsonsheavylift.com
              </div>
            </div>
          </div>
        </div>

        {/* BALSONS Red Horizontal Divider */}
        <div className="h-[3px] bg-[#D9232E] w-full mb-2.5" />

        {/* Ref / Vehicle No / Date Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2 text-[11px] font-semibold">
          <div>
            Ref: <span className="font-mono font-bold">{challan.challanNo}</span>
          </div>
          <div>
            VEHICLE NO: <span className="font-mono font-bold uppercase">{challan.vehicleNumber || '—'}</span>
          </div>
          <div>
            Date: <span className="font-mono font-bold">{formatDateDisplay(challan.challanDate)}</span>
          </div>
        </div>

        {/* Sky-Blue Bordered To / From Box */}
        <div className="grid grid-cols-2 border border-[#38BDF8] text-[11px]">
          <div className="p-2.5 border-r border-[#38BDF8] flex flex-col justify-between min-h-[96px]">
            <div>
              <div className="font-bold">To,</div>
              <div className="font-semibold whitespace-pre-line mt-0.5 leading-snug">{challan.assetTo}</div>
            </div>
            <div className="pt-2 font-bold font-mono text-[10.5px]">
              GST NO : - {challan.toGstNo || '19AAACC5823E2ZV'}
            </div>
          </div>
          <div className="p-2.5 flex flex-col justify-between min-h-[96px]">
            <div>
              <div className="font-bold">From</div>
              <div className="font-semibold uppercase whitespace-pre-line mt-0.5 leading-snug">
                {challan.assetFrom}
              </div>
            </div>
            <div className="pt-2 font-bold font-mono text-[10.5px]">
              GST NO: {challan.fromGstNo || '27AOZPM9947H2ZS'}
            </div>
          </div>
        </div>

        {/* Centered Underlined Title */}
        <div className="text-center my-2.5">
          <span className="text-[12px] font-bold underline underline-offset-2 tracking-wide uppercase">
            {challan.movementClass === 'RETURNABLE' ? 'RETURNABLE MATERIAL' : 'NON-RETURNABLE MATERIAL'}
          </span>
        </div>

        {/* Yellow-Header Challan Item Table */}
        <table className="w-full border-collapse border border-black text-[10.5px]">
          <thead>
            <tr className="bg-[#FFFF00] text-black font-bold">
              <th className="border border-black px-2 py-1.5 text-center w-[10%]">SR. NO</th>
              <th className="border border-black px-2 py-1.5 text-center w-[48%]">DESCRIPTION</th>
              <th className="border border-black px-2 py-1.5 text-center w-[26%]">
                Size (inches)
                <br />B x H X L
              </th>
              <th className="border border-black px-2 py-1.5 text-center w-[16%]">QTY.</th>
            </tr>
          </thead>
          <tbody>
            {challan.items.map((item) => (
              <tr key={item.srNo}>
                <td className="border border-black px-2 py-1.5 text-center font-mono tabular-nums align-top">
                  {item.srNo}
                </td>
                <td className="border border-black px-2 py-1.5 align-top">
                  <div className="font-semibold text-black">
                    {item.description}{' '}
                    {item.brandModel && item.brandModel !== '—' ? (
                      <span className="font-normal text-slate-700">({item.brandModel})</span>
                    ) : null}
                  </div>
                  <div className="text-[9.5px] font-mono text-slate-700 mt-0.5">
                    ID: {item.equipmentId} · S/N: {item.serialNumber} · Cond: {item.condition}
                    {item.quantityChecked !== undefined ? ` · Checked: ${item.quantityChecked} ${item.unit}` : ''}
                  </div>
                </td>
                <td className="border border-black px-2 py-1.5 text-center font-mono align-top">
                  {item.sizeDimensions || '—'}
                </td>
                <td className="border border-black px-2 py-1.5 text-center font-mono font-semibold tabular-nums align-top">
                  {item.qty} {item.unit}
                </td>
              </tr>
            ))}

            {/* Blank rows preserving traditional BALSONS challan sheet form look */}
            {Array.from({ length: blankRowCount }).map((_, idx) => (
              <tr key={`blank-${idx}`}>
                <td className="border border-black px-2 py-2.5">&nbsp;</td>
                <td className="border border-black px-2 py-2.5">&nbsp;</td>
                <td className="border border-black px-2 py-2.5">&nbsp;</td>
                <td className="border border-black px-2 py-2.5">&nbsp;</td>
              </tr>
            ))}

            {/* Yellow Total Row */}
            <tr className="bg-[#FFFF00] font-bold text-black">
              <td className="border border-black px-2 py-1.5" />
              <td className="border border-black px-2 py-1.5 text-center tracking-wide">TOTAL</td>
              <td className="border border-black px-2 py-1.5" />
              <td className="border border-black px-2 py-1.5 text-center font-mono tabular-nums">{totalQty}</td>
            </tr>
          </tbody>
        </table>

        {/* Note Line */}
        <div className="mt-2.5 px-1 text-[10.5px] italic text-black">
          <span className="font-bold">Note :</span> {challan.challanNote || defaultNote}
        </div>

        {/* Authorised Signatory + Not for Sale + QR Strip */}
        <div className="mt-4 flex items-end justify-between gap-4 px-1">
          <div className="space-y-1">
            <div className="text-[11px] font-bold">For (BALSONS HEAVY LIFT &amp; SHIFT)</div>
            <div className="h-9 flex items-end text-[10px] font-mono text-slate-600 italic">
              {challan.gateVerifiedBy
                ? `Gate Verified by ${challan.gateVerifiedBy} (${challan.gateVerifiedAt ? formatDateDisplay(challan.gateVerifiedAt) : ''})`
                : 'For BALSONS HEAVY LIFT & SHIFT'}
            </div>
            <div className="text-[11px] font-bold pt-0.5">AUTHORISED SIGNATORY</div>
            <div className="text-[11px] italic font-semibold uppercase">
              {challan.authorisedSignatory || 'PRASHANT'}
            </div>
          </div>

          <div className="flex items-end gap-4 pb-1">
            <div className="text-[12px] font-bold text-[#D9232E] underline underline-offset-2">
              Not for sale
            </div>
            <div className="border border-slate-300 p-1 bg-white">
              <DeterministicQrSvg value={challan.challanNo} />
            </div>
          </div>
        </div>

        {/* Compact JTRWF Gate Control & Return Closure Verification Strip */}
        <table className="w-full border-collapse border border-slate-400 mt-3 text-[9.5px]">
          <tbody>
            <tr className="bg-slate-50">
              <td className="border border-slate-400 px-2 py-1 font-bold">Gate Entry No.</td>
              <td className="border border-slate-400 px-2 py-1 font-mono">
                {challan.gateMovementId || 'Pending Gate Exit'}
              </td>
              <td className="border border-slate-400 px-2 py-1 font-bold">Security In Date</td>
              <td className="border border-slate-400 px-2 py-1 font-mono">
                {challan.securityInDate
                  ? formatDateDisplay(challan.securityInDate)
                  : challan.movementClass === 'NON_RETURNABLE'
                    ? 'N/A (Non-Returnable)'
                    : 'Pending Return'}
              </td>
              <td className="border border-slate-400 px-2 py-1 font-bold">Approval Ref.</td>
              <td className="border border-slate-400 px-2 py-1 font-mono">{challan.approvalReference}</td>
            </tr>
            <tr>
              <td className="border border-slate-400 px-2 py-1 font-bold">Gate &amp; Driver</td>
              <td className="border border-slate-400 px-2 py-1">
                {challan.gateLocation} · {challan.driverName} ({challan.driverMobile})
              </td>
              <td className="border border-slate-400 px-2 py-1 font-bold">Expected / Return</td>
              <td className="border border-slate-400 px-2 py-1 font-mono">
                {challan.actualReturnDateTime
                  ? formatDateDisplay(challan.actualReturnDateTime)
                  : challan.expectedReturnDate
                    ? formatDateDisplay(challan.expectedReturnDate)
                    : 'Non-Returnable'}
              </td>
              <td className="border border-slate-400 px-2 py-1 font-bold">Return Closure</td>
              <td className="border border-slate-400 px-2 py-1 font-semibold">
                {challan.gateClosureStatus || 'OPEN'}
                {challan.conditionAtReturn ? ` (${challan.conditionAtReturn})` : ''}
              </td>
            </tr>
          </tbody>
        </table>

        {/* Footer matching attached BALSONS challan */}
        <div className="mt-4 pt-1.5 border-t-2 border-black flex items-center justify-between text-[10.5px]">
          <span className="font-semibold text-black">Page | 1</span>
          <span className="text-[12px] italic font-semibold text-[#0077B6] tracking-wide">
            Difficult we do easily impossible takes little time…!
          </span>
          <span className="font-mono text-[9.5px] text-slate-600">{challan.challanNo}</span>
        </div>
      </div>
    </div>
  );
}
