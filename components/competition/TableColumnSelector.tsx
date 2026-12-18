import React, {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Columns3, Eye, EyeOff, RotateCcw, X } from 'lucide-react';
import { TopReportColumnKey } from '../../utils/topPerformersReportExport';

export type ReportTableColumnKey =
  | 'rankInLevel'
  | 'overallRank'
  | 'requestNumber'
  | 'name'
  | 'civilId'
  | 'phone'
  | 'wilayat'
  | 'gender'
  | 'level'
  | 'juzsOrSurahs'
  | 'registrationDate'
  | 'evaluatorsCount'
  | 'evaluatorScores'
  | 'segmentAverages'
  | 'evalDate'
  | 'maxScore'
  | 'deductions'
  | 'averageScore'
  | 'percentage'
  | 'grade';

export interface ReportTableColumnDef {
  key: ReportTableColumnKey;
  label: string;
  group: 'rank' | 'participant' | 'evaluators' | 'score';
}

export const REPORT_TABLE_COLUMN_DEFS: ReportTableColumnDef[] = [
  { key: 'rankInLevel', label: 'المركز بالمستوى', group: 'rank' },
  { key: 'overallRank', label: 'الترتيب العام', group: 'rank' },
  { key: 'requestNumber', label: 'رقم الطلب', group: 'participant' },
  { key: 'name', label: 'الاسم الكامل', group: 'participant' },
  { key: 'civilId', label: 'الرقم المدني', group: 'participant' },
  { key: 'phone', label: 'رقم الهاتف', group: 'participant' },
  { key: 'wilayat', label: 'الولاية', group: 'participant' },
  { key: 'gender', label: 'الجنس', group: 'participant' },
  { key: 'level', label: 'مستوى المشاركة', group: 'participant' },
  { key: 'juzsOrSurahs', label: 'المقرر / الأجزاء', group: 'participant' },
  { key: 'registrationDate', label: 'تاريخ التسجيل', group: 'participant' },
  { key: 'evaluatorsCount', label: 'عدد المقيمين', group: 'evaluators' },
  { key: 'evaluatorScores', label: 'درجات المقيمين', group: 'evaluators' },
  { key: 'segmentAverages', label: 'متوسطات المقاطع', group: 'evaluators' },
  { key: 'evalDate', label: 'تاريخ التقييم', group: 'evaluators' },
  { key: 'maxScore', label: 'الدرجة العظمى', group: 'score' },
  { key: 'deductions', label: 'إجمالي الخصم', group: 'score' },
  { key: 'averageScore', label: 'المتوسط النهائي (النتيجة)', group: 'score' },
  { key: 'percentage', label: 'النسبة المئوية', group: 'score' },
  { key: 'grade', label: 'التقدير العام', group: 'score' },
];

export const ALL_REPORT_TABLE_COLUMNS: ReportTableColumnKey[] =
  REPORT_TABLE_COLUMN_DEFS.map(c => c.key);

export const COMPACT_TOP_TABLE_COLUMNS: ReportTableColumnKey[] = [
  'rankInLevel',
  'name',
  'level',
  'averageScore',
];

export const OFFICIAL_SUMMARY_TABLE_COLUMNS: ReportTableColumnKey[] = [
  'rankInLevel',
  'name',
  'wilayat',
  'level',
  'averageScore',
  'percentage',
  'grade',
];

export function mapTableColsToTopReportCols(
  cols: ReportTableColumnKey[]
): TopReportColumnKey[] {
  const mapped: TopReportColumnKey[] = [];
  cols.forEach(c => {
    if (c === 'averageScore') {
      mapped.push('score');
    } else if (c !== 'segmentAverages') {
      mapped.push(c as TopReportColumnKey);
    }
  });
  return mapped.length > 0 ? mapped : ['name', 'level', 'score'];
}

const MOBILE_BREAKPOINT_PX = 640;

interface TableColumnSelectorProps {
  visibleColumns: ReportTableColumnKey[];
  onChange: (next: ReportTableColumnKey[]) => void;
  onMinimumWarning?: () => void;
}

export default function TableColumnSelector({
  visibleColumns,
  onChange,
  onMinimumWarning,
}: TableColumnSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < MOBILE_BREAKPOINT_PX : false
  );
  const [desktopPos, setDesktopPos] = useState<React.CSSProperties>({});

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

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
    const panelWidth = Math.min(460, viewportW - margin * 2, Math.max(360, rect.width));

    let left = rect.right - panelWidth;
    if (left < margin) left = margin;
    if (left + panelWidth > viewportW - margin) {
      left = Math.max(margin, viewportW - margin - panelWidth);
    }

    const spaceBelow = viewportH - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openAbove = spaceBelow < 320 && spaceAbove > spaceBelow;

    if (openAbove) {
      setDesktopPos({
        position: 'fixed',
        left,
        bottom: viewportH - rect.top + gap,
        width: panelWidth,
        maxHeight: Math.max(240, Math.min(500, spaceAbove - gap)),
      });
    } else {
      setDesktopPos({
        position: 'fixed',
        left,
        top: rect.bottom + gap,
        width: panelWidth,
        maxHeight: Math.max(240, Math.min(500, spaceBelow - gap)),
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

  const toggleColumn = (key: ReportTableColumnKey) => {
    if (visibleColumns.includes(key)) {
      onChange(visibleColumns.filter(k => k !== key));
    } else {
      onChange([...visibleColumns, key]);
    }
  };

  const panelBody = (
    <>
      {isMobile && (
        <div className="w-11 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600 mx-auto mt-2.5 mb-1 shrink-0" />
      )}
      <div className="bg-gradient-to-l from-[#09152C] via-[#132A52] to-[#09152C] text-white px-4 py-3 border-b-2 border-amber-400 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center text-amber-300 shrink-0">
            <Columns3 size={16} />
          </div>
          <div className="min-w-0">
            <span className="text-sm sm:text-xs font-black text-amber-300 block truncate">
              إظهار وإخفاء أعمدة الكشف
            </span>
            <span className="text-[11px] sm:text-[10px] font-bold text-blue-100/90 block">
              حدد الأعمدة التي ترغب في عرضها وتصديرها ({visibleColumns.length} من{' '}
              {REPORT_TABLE_COLUMN_DEFS.length})
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          aria-label="إغلاق تحديد الأعمدة"
          className="min-w-[36px] min-h-[36px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0 transition"
        >
          <X size={16} />
        </button>
      </div>

      {/* قوالب وأزرار إظهار وإخفاء الكل */}
      <div className="p-3 pb-2.5 border-b border-slate-100 dark:border-slate-800 grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5 shrink-0 bg-slate-50/70 dark:bg-slate-800/40">
        <button
          type="button"
          onClick={() => onChange([...ALL_REPORT_TABLE_COLUMNS])}
          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer transition shadow-2xs"
        >
          <Eye size={13} />
          <span>إظهار الكل ({ALL_REPORT_TABLE_COLUMNS.length})</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onChange([]);
            onMinimumWarning?.();
          }}
          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer transition"
        >
          <EyeOff size={13} />
          <span>إخفاء الكل</span>
        </button>
        <button
          type="button"
          onClick={() => onChange(['name', 'level', 'averageScore'])}
          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800 text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer transition"
        >
          <span>مختصر (الاسم، المستوى، النتيجة)</span>
        </button>
        <button
          type="button"
          onClick={() => onChange([...OFFICIAL_SUMMARY_TABLE_COLUMNS])}
          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer transition"
        >
          <RotateCcw size={12} />
          <span>الرسمي للأوائل</span>
        </button>
      </div>

      {/* قائمة الأعمدة */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 grid grid-cols-1 sm:grid-cols-2 gap-1.5 overscroll-contain">
        {REPORT_TABLE_COLUMN_DEFS.map(col => {
          const checked = visibleColumns.includes(col.key);
          return (
            <button
              key={col.key}
              type="button"
              onClick={() => toggleColumn(col.key)}
              className={`min-h-[44px] px-3 py-2 rounded-xl border text-right text-xs font-black flex items-center justify-between gap-2 transition cursor-pointer ${
                checked
                  ? 'bg-emerald-700 text-white border-emerald-600 shadow-2xs'
                  : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-500'
              }`}
            >
              <span className="truncate">{col.label}</span>
              <span
                className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                  checked
                    ? 'bg-white text-emerald-700'
                    : 'bg-slate-200 dark:bg-slate-900 text-transparent'
                }`}
              >
                <Check size={13} strokeWidth={3} />
              </span>
            </button>
          );
        })}
      </div>

      <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
        <span className="text-xs font-black text-slate-600 dark:text-slate-300 tabular-nums">
          الظاهر حالياً: {visibleColumns.length} عمود
        </span>
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          className="min-h-[42px] px-5 rounded-xl bg-[#09152C] hover:bg-[#132952] text-amber-300 font-black text-xs cursor-pointer transition"
        >
          تطبيق وإغلاق
        </button>
      </div>
    </>
  );

  const portalTarget =
    typeof document !== 'undefined'
      ? document.getElementById('root') || document.body
      : null;

  const isCustomized = visibleColumns.length < ALL_REPORT_TABLE_COLUMNS.length;

  return (
    <div className="relative text-right" dir="rtl">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(prev => !prev)}
        className={`w-full min-h-[46px] sm:min-h-[42px] px-3 py-2 rounded-xl border-2 text-right flex items-center justify-between gap-2 transition cursor-pointer ${
          isCustomized
            ? 'bg-emerald-50/90 dark:bg-emerald-950/60 border-emerald-500 text-emerald-950 dark:text-emerald-200'
            : isOpen
            ? 'bg-amber-50/60 dark:bg-slate-900 border-[#09152C] dark:border-amber-400 text-slate-900 dark:text-white'
            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white hover:border-emerald-500'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
              isCustomized
                ? 'bg-emerald-700 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-emerald-700 dark:text-amber-300'
            }`}
          >
            <Eye size={14} />
          </span>
          <span className="text-xs sm:text-[13px] font-black truncate">
            تحديد الأعمدة ({visibleColumns.length}/{ALL_REPORT_TABLE_COLUMNS.length})
          </span>
        </div>
        <ChevronDown
          size={16}
          className={`text-slate-500 dark:text-slate-300 shrink-0 transition-transform ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isOpen &&
        portalTarget &&
        createPortal(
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
                aria-label="تحديد الأعمدة الظاهرة في الجدول"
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
              aria-label="تحديد الأعمدة الظاهرة في الجدول"
              dir="rtl"
              style={desktopPos}
              className="z-[10025] rounded-2xl bg-white dark:bg-slate-900 border-2 border-[#09152C] dark:border-amber-400/60 shadow-2xl flex flex-col overflow-hidden"
            >
              {panelBody}
            </div>
          ),
          portalTarget
        )}
    </div>
  );
}
