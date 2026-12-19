import React from 'react';
import {
  REPORT_TEXT_ALIGN_OPTIONS,
  ReportTextAlignMode,
} from '../../utils/textAlignUtils';

interface ReportTextAlignSelectorProps {
  value: ReportTextAlignMode;
  onChange: (next: ReportTextAlignMode) => void;
  compact?: boolean;
  label?: string;
}

function AlignmentMiniIcon({ mode }: { mode: ReportTextAlignMode }) {
  if (mode === 'center_right') {
    // Centered container whose text lines start flush right (parallel!)
    return (
      <svg
        width="18"
        height="16"
        viewBox="0 0 18 16"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="1"
          y="1"
          width="16"
          height="14"
          rx="2.5"
          stroke="currentColor"
          strokeOpacity="0.35"
          strokeWidth="1.2"
          strokeDasharray="2 1.5"
        />
        <line x1="13" y1="4.8" x2="5" y2="4.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        <line x1="13" y1="8" x2="7.5" y2="8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        <line x1="13" y1="11.2" x2="6" y2="11.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  if (mode === 'center') {
    return (
      <svg
        width="18"
        height="16"
        viewBox="0 0 18 16"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="1"
          y="1"
          width="16"
          height="14"
          rx="2.5"
          stroke="currentColor"
          strokeOpacity="0.35"
          strokeWidth="1.2"
          strokeDasharray="2 1.5"
        />
        <line x1="13" y1="4.8" x2="5" y2="4.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        <line x1="11.5" y1="8" x2="6.5" y2="8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        <line x1="12.5" y1="11.2" x2="5.5" y2="11.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  // mode === 'right' (starts from the beginning/right edge of the cell)
  return (
    <svg
      width="18"
      height="16"
      viewBox="0 0 18 16"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="1"
        y="1"
        width="16"
        height="14"
        rx="2.5"
        stroke="currentColor"
        strokeOpacity="0.35"
        strokeWidth="1.2"
        strokeDasharray="2 1.5"
      />
      <line x1="14.5" y1="4.8" x2="6.5" y2="4.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <line x1="14.5" y1="8" x2="9" y2="8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <line x1="14.5" y1="11.2" x2="7.5" y2="11.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

export const ReportTextAlignSelector: React.FC<ReportTextAlignSelectorProps> = ({
  value,
  onChange,
  compact = false,
  label = 'محاذاة النصوص والأسماء داخل الأعمدة:',
}) => {
  return (
    <div
      dir="rtl"
      className={
        compact
          ? 'space-y-2'
          : 'p-3 rounded-2xl bg-slate-50/90 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5'
      }
    >
      <div className="flex flex-wrap items-center gap-1.5 text-xs font-black text-[#09152C] dark:text-amber-300">
        <AlignmentMiniIcon mode={value} />
        <span>{label}</span>
      </div>

      <div
        role="group"
        aria-label="محاذاة النصوص والأسماء داخل الأعمدة"
        className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 w-full lg:w-auto"
      >
        {REPORT_TEXT_ALIGN_OPTIONS.map(opt => {
          const active = value === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={active}
              title={opt.description}
              data-testid={`text-align-btn-${opt.value}`}
              onClick={() => onChange(opt.value)}
              className={`min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-black border transition cursor-pointer flex items-center justify-center sm:justify-start gap-2 ${
                active
                  ? 'bg-[#09152C] text-amber-300 border-amber-400 shadow-2xs'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-amber-400'
              }`}
            >
              <AlignmentMiniIcon mode={opt.value} />
              <span className="truncate">{opt.shortLabel}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const AlignedTextCell: React.FC<{
  mode: ReportTextAlignMode;
  blockWidthPx?: number;
  children: React.ReactNode;
  className?: string;
}> = ({ mode, blockWidthPx, children, className = '' }) => {
  if (mode === 'center_right' && blockWidthPx && blockWidthPx > 0) {
    return (
      <div
        dir="rtl"
        className={className}
        style={{
          display: 'block',
          width: `${Math.round(blockWidthPx)}px`,
          maxWidth: '100%',
          marginLeft: 'auto',
          marginRight: 'auto',
          textAlign: 'right',
        }}
      >
        {children}
      </div>
    );
  }
  if (className) {
    return <div className={className}>{children}</div>;
  }
  return <>{children}</>;
};

export default ReportTextAlignSelector;
