import React, {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownAZ,
  ArrowDownWideNarrow,
  ArrowUpDown,
  Award,
  Check,
  ChevronDown,
  Hash,
  MapPin,
  X,
} from 'lucide-react';

export type ReportTableSortOrder =
  | 'score_desc'
  | 'score_asc'
  | 'name'
  | 'level'
  | 'wilayat'
  | 'request_num';

export interface TableSortOption {
  value: ReportTableSortOrder;
  label: string;
  description: string;
}

export const REPORT_TABLE_SORT_OPTIONS: TableSortOption[] = [
  {
    value: 'score_desc',
    label: 'الدرجة والترتيب (من الأعلى للأقل)',
    description: 'الأعلى درجة أولاً، ثم غير الحافظين وبانتظار التقييم',
  },
  {
    value: 'score_asc',
    label: 'الدرجة (من الأقل للأعلى)',
    description: 'تصاعدياً من الدرجة الأقل إلى الأعلى',
  },
  {
    value: 'name',
    label: 'الاسم الكامل (هجائياً أ - ي)',
    description: 'ترتيب أبجدي موحد بالأسماء العربية',
  },
  {
    value: 'level',
    label: 'مستوى المشاركة (الأول ثم الثاني...)',
    description: 'ترتيب حسب تسلسل المستويات بالمسابقة ثم الدرجة',
  },
  {
    value: 'wilayat',
    label: 'الولاية (هجائياً)',
    description: 'تجميع حسب الولاية ثم الاسم الكامل',
  },
  {
    value: 'request_num',
    label: 'رقم الطلب (رقمياً)',
    description: 'ترتيب تصاعدي وفق رقم طلب المتسابق',
  },
];

const MOBILE_BREAKPOINT_PX = 640;

function getSortIcon(value: ReportTableSortOrder, size = 16) {
  switch (value) {
    case 'score_desc':
      return <ArrowDownWideNarrow size={size} className="shrink-0" />;
    case 'score_asc':
      return <ArrowUpDown size={size} className="shrink-0" />;
    case 'name':
      return <ArrowDownAZ size={size} className="shrink-0" />;
    case 'level':
      return <Award size={size} className="shrink-0" />;
    case 'wilayat':
      return <MapPin size={size} className="shrink-0" />;
    case 'request_num':
      return <Hash size={size} className="shrink-0" />;
    default:
      return <ArrowUpDown size={size} className="shrink-0" />;
  }
}

interface TableSortDropdownProps {
  value: ReportTableSortOrder;
  onChange: (next: ReportTableSortOrder) => void;
  label?: string;
}

export default function TableSortDropdown({
  value,
  onChange,
  label = 'طريقة الفرز والترتيب',
}: TableSortDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < MOBILE_BREAKPOINT_PX : false
  );
  const [desktopPos, setDesktopPos] = useState<React.CSSProperties>({});

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const selectedOption =
    REPORT_TABLE_SORT_OPTIONS.find(o => o.value === value) ||
    REPORT_TABLE_SORT_OPTIONS[0];

  const updatePosition = useCallback(() => {
    if (typeof window === 'undefined') return;
    const mobile = window.innerWidth < MOBILE_BREAKPOINT_PX;
    setIsMobile(mobile);
    if (mobile || !triggerRef.current) return;

    const rect = triggerRef.current.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const margin = 12;
    const gap = 6;
    const panelWidth = Math.min(370, viewportW - margin * 2, Math.max(300, rect.width));

    let left = rect.right - panelWidth;
    if (left < margin) left = margin;
    if (left + panelWidth > viewportW - margin) {
      left = Math.max(margin, viewportW - margin - panelWidth);
    }

    const spaceBelow = viewportH - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openAbove = spaceBelow < 280 && spaceAbove > spaceBelow;

    if (openAbove) {
      setDesktopPos({
        position: 'fixed',
        left,
        bottom: viewportH - rect.top + gap,
        width: panelWidth,
        maxHeight: Math.max(220, Math.min(430, spaceAbove - gap)),
      });
    } else {
      setDesktopPos({
        position: 'fixed',
        left,
        top: rect.bottom + gap,
        width: panelWidth,
        maxHeight: Math.max(220, Math.min(430, spaceBelow - gap)),
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
  }, [isOpen, updatePosition]);

  useEffect(() => {
    if (!isOpen) return;
    const onResizeOrScroll = () => updatePosition();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    const onPointerDown = (e: Event) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) {
        return;
      }
      setIsOpen(false);
    };

    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [isOpen, updatePosition]);

  useEffect(() => {
    if (!isOpen || !isMobile || typeof document === 'undefined') return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isOpen, isMobile]);

  const panelBody = (
    <>
      {isMobile && (
        <div className="w-11 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600 mx-auto mt-2.5 mb-1 shrink-0" />
      )}
      <div className="bg-gradient-to-l from-[#09152C] via-[#132A52] to-[#09152C] text-white px-4 py-3 border-b-2 border-amber-400 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center text-amber-300 shrink-0">
            <ArrowUpDown size={16} />
          </div>
          <div className="min-w-0">
            <span className="text-sm sm:text-xs font-black text-amber-300 block truncate">
              {label}
            </span>
            <span className="text-[11px] sm:text-[10px] font-bold text-blue-100/90 block">
              اختر أسلوب ترتيب الأسماء والنتائج في الجدول
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          aria-label="إغلاق قائمة الترتيب"
          className="min-w-[36px] min-h-[36px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0 transition"
        >
          <X size={16} />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-2.5 space-y-2 sm:space-y-1.5 overscroll-contain">
        {REPORT_TABLE_SORT_OPTIONS.map(opt => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => {
                onChange(opt.value);
                setIsOpen(false);
              }}
              className={`w-full min-h-[52px] sm:min-h-[46px] px-3.5 py-2.5 sm:py-2 rounded-2xl border-2 text-right flex items-center justify-between gap-3 transition cursor-pointer ${
                active
                  ? 'bg-gradient-to-l from-[#09152C] to-[#163363] text-white border-amber-400 shadow-sm'
                  : 'bg-slate-50/80 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-emerald-500/70 hover:bg-emerald-50/50 dark:hover:bg-slate-800'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-amber-400/20 text-amber-300 border border-amber-300/40'
                      : 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {getSortIcon(opt.value, 17)}
                </div>
                <div className="min-w-0">
                  <div
                    className={`font-black text-xs sm:text-[13px] leading-snug ${
                      active ? 'text-amber-300' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {opt.label}
                  </div>
                  <div
                    className={`text-[11px] sm:text-[10.5px] font-bold leading-snug mt-0.5 ${
                      active ? 'text-blue-100/90' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {opt.description}
                  </div>
                </div>
              </div>

              <span
                className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 border-2 transition ${
                  active
                    ? 'bg-amber-400 border-amber-300 text-[#09152C]'
                    : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-transparent'
                }`}
              >
                <Check size={13} strokeWidth={3} />
              </span>
            </button>
          );
        })}
      </div>
    </>
  );

  const portalTarget =
    typeof document !== 'undefined'
      ? document.getElementById('root') || document.body
      : null;

  const portalContent =
    isOpen && portalTarget
      ? createPortal(
          isMobile ? (
            <div
              data-app-portal="true"
              className="fixed inset-0 z-[10025] bg-slate-950/65 backdrop-blur-[2px] flex items-end justify-center"
              dir="rtl"
              onClick={() => setIsOpen(false)}
            >
              <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-label={label}
                onClick={e => e.stopPropagation()}
                className="w-full max-h-[85dvh] pb-[env(safe-area-inset-bottom)] rounded-t-3xl bg-white dark:bg-slate-900 border-t-2 border-amber-400 shadow-2xl flex flex-col overflow-hidden"
              >
                {panelBody}
              </div>
            </div>
          ) : (
            <div
              ref={panelRef}
              data-app-portal="true"
              role="dialog"
              aria-label={label}
              dir="rtl"
              style={desktopPos}
              className="z-[10025] rounded-2xl bg-white dark:bg-slate-900 border-2 border-[#09152C] dark:border-amber-400/60 shadow-2xl flex flex-col overflow-hidden"
            >
              {panelBody}
            </div>
          ),
          portalTarget
        )
      : null;

  return (
    <div className="relative text-right" dir="rtl">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(prev => !prev)}
        className={`w-full min-h-[46px] sm:min-h-[42px] px-3 py-2 rounded-xl border-2 text-right flex items-center justify-between gap-2 transition cursor-pointer ${
          isOpen
            ? 'bg-amber-50/60 dark:bg-slate-900 border-[#09152C] dark:border-amber-400 text-slate-900 dark:text-white'
            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white hover:border-[#09152C] dark:hover:border-amber-400/70'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="w-7 h-7 rounded-lg bg-[#09152C] text-amber-300 flex items-center justify-center shrink-0">
            {getSortIcon(selectedOption.value, 14)}
          </span>
          <span className="text-xs sm:text-[13px] font-black truncate">
            {selectedOption.label}
          </span>
        </div>
        <ChevronDown
          size={16}
          className={`text-slate-500 dark:text-slate-300 shrink-0 transition-transform ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {portalContent}
    </div>
  );
}
