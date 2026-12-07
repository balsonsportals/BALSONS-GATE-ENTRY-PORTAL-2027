interface BalsonsLogoProps {
  variant?: 'dark-bg' | 'light-bg';
  compact?: boolean;
  showSubtitle?: boolean;
}

export const BALSONS_LOGO_PATH = '/assets/aistudio/BALSONS_LOGO_MAIN_NEW_f02a4fd0.png';

export function BalsonsLogo({
  variant = 'light-bg',
  compact = false,
  showSubtitle = false,
}: BalsonsLogoProps) {
  const logoHeightClass = compact ? 'h-7 w-auto' : 'h-10 w-auto';

  if (variant === 'dark-bg') {
    return (
      <div className="inline-flex flex-col items-start gap-1.5 select-none">
        <div
          className={`bg-white rounded-xl border border-white/20 shadow-xs flex items-center justify-center ${
            compact ? 'px-2 py-1.5' : 'px-3 py-2'
          }`}
        >
          <img
            src={BALSONS_LOGO_PATH}
            alt="BALSONS Official Logo"
            className={`${logoHeightClass} object-contain`}
          />
        </div>
        {showSubtitle && !compact && (
          <span className="text-[11px] font-medium tracking-wide text-sky-100/90 pl-0.5 whitespace-nowrap">
            JTRWF Gate Portal
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="inline-flex items-center gap-3 select-none">
      <img
        src={BALSONS_LOGO_PATH}
        alt="BALSONS Official Logo"
        className={`${logoHeightClass} object-contain shrink-0`}
      />
      {showSubtitle && !compact && (
        <div className="border-l border-slate-200 pl-3 leading-tight">
          <div className="text-xs font-semibold text-[#0B3B44] whitespace-nowrap">
            JTRWF Operations
          </div>
          <div className="text-[11px] text-slate-500 whitespace-nowrap">Gate Control Portal</div>
        </div>
      )}
    </div>
  );
}
