import React, {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
} from 'react';
import { createPortal } from 'react-dom';
import { Filter, Search, Check, ChevronDown, X } from 'lucide-react';
import {
  matchesArabicSmartSearchAny,
  scoreArabicSmartMatch,
} from '../../utils/juzUtils';

export interface MultiSelectFilterOption {
  value: string;
  label: string;
  count?: number;
}

interface MultiSelectFilterDropdownProps {
  label: string;
  options: MultiSelectFilterOption[];
  selectedValues: string[];
  onChange: (nextSelected: string[]) => void;
  placeholder?: string;
}

const MOBILE_BREAKPOINT_PX = 640;

/**
 * قائمة تصفية منسدلة احترافية متعددة الاختيار متجاوبة للهواتف والحواسيب:
 * - على الهواتف (< 640px): تفتح كلوحة سفلية مريحة بعرض الشاشة الكامل وأزرار لمس مريحة
 * - على الحواسيب والأجهزة اللوحية (>= 640px): تفتح كقائمة منبثقة عائمة محكومة بحدود الشاشة مع قلب تلقائي للأعلى/الأسفل
 * - إذا لم يتم تحديد أي عنصر (selectedValues.length === 0) فإن ذلك يعني «الكل» تلقائياً
 */
export default function MultiSelectFilterDropdown({
  label,
  options,
  selectedValues,
  onChange,
  placeholder = 'بحث داخل القائمة...',
}: MultiSelectFilterDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < MOBILE_BREAKPOINT_PX : false
  );
  const [desktopPos, setDesktopPos] = useState<React.CSSProperties>({});

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const updateViewportState = useCallback(() => {
    if (typeof window === 'undefined') return;
    const mobile = window.innerWidth < MOBILE_BREAKPOINT_PX;
    setIsMobile(mobile);

    if (mobile || !triggerRef.current) return;

    const rect = triggerRef.current.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const horizontalMargin = 12;
    const verticalGap = 6;
    const verticalMargin = 12;

    const panelWidth = Math.min(
      340,
      viewportW - horizontalMargin * 2,
      Math.max(288, rect.width)
    );

    // محاذاة يمين القائمة مع يمين الزر (RTL) مع ضمان عدم خروجها من يسار أو يمين الشاشة
    let left = rect.right - panelWidth;
    if (left < horizontalMargin) {
      left = horizontalMargin;
    }
    if (left + panelWidth > viewportW - horizontalMargin) {
      left = Math.max(horizontalMargin, viewportW - horizontalMargin - panelWidth);
    }

    const spaceBelow = viewportH - rect.bottom - verticalMargin;
    const spaceAbove = rect.top - verticalMargin;
    const openAbove = spaceBelow < 280 && spaceAbove > spaceBelow;

    if (openAbove) {
      const maxHeight = Math.max(200, Math.min(440, spaceAbove - verticalGap));
      setDesktopPos({
        position: 'fixed',
        left,
        bottom: viewportH - rect.top + verticalGap,
        width: panelWidth,
        maxHeight,
      });
    } else {
      const maxHeight = Math.max(200, Math.min(440, spaceBelow - verticalGap));
      setDesktopPos({
        position: 'fixed',
        left,
        top: rect.bottom + verticalGap,
        width: panelWidth,
        maxHeight,
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updateViewportState();
  }, [isOpen, updateViewportState]);

  useEffect(() => {
    if (!isOpen) return;

    const handleResizeOrScroll = () => {
      updateViewportState();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };

    const handlePointerDownOutside = (e: Event) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        triggerRef.current?.contains(target) ||
        panelRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };

    window.addEventListener('resize', handleResizeOrScroll);
    window.addEventListener('scroll', handleResizeOrScroll, true);
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDownOutside);

    return () => {
      window.removeEventListener('resize', handleResizeOrScroll);
      window.removeEventListener('scroll', handleResizeOrScroll, true);
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDownOutside);
    };
  }, [isOpen, updateViewportState]);

  useEffect(() => {
    if (!isOpen || !isMobile || typeof document === 'undefined') return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen, isMobile]);

  const filteredOptions = useMemo(() => {
    const q = searchText.trim();
    if (!q) return options;
    return options
      .filter(opt => matchesArabicSmartSearchAny([opt.label, opt.value], q))
      .map((opt, idx) => ({
        opt,
        idx,
        score: Math.max(
          scoreArabicSmartMatch(opt.label, q),
          scoreArabicSmartMatch(opt.value, q)
        ),
      }))
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx))
      .map(item => item.opt);
  }, [options, searchText]);

  const isFilteredActive =
    selectedValues.length > 0 && selectedValues.length < options.length;

  const toggleOption = (val: string) => {
    if (selectedValues.includes(val)) {
      onChange(selectedValues.filter(v => v !== val));
    } else {
      onChange([...selectedValues, val]);
    }
  };

  const handleSelectAll = () => {
    if (searchText.trim()) {
      const visibleValues = filteredOptions.map(o => o.value);
      const merged = Array.from(new Set([...selectedValues, ...visibleValues]));
      onChange(merged);
    } else {
      onChange(options.map(o => o.value));
    }
  };

  const handleDeselectAll = () => {
    if (searchText.trim()) {
      const visibleSet = new Set(filteredOptions.map(o => o.value));
      onChange(selectedValues.filter(v => !visibleSet.has(v)));
    } else {
      onChange([]);
    }
  };

  const statusText = useMemo(() => {
    if (selectedValues.length === 0 || selectedValues.length === options.length) {
      return 'الكل';
    }
    if (selectedValues.length === 1) {
      const found = options.find(o => o.value === selectedValues[0]);
      return found ? found.label : '1 محدد';
    }
    return `${selectedValues.length} محدد`;
  }, [selectedValues, options]);

  const renderPanelBody = () => (
    <>
      {isMobile && (
        <div className="w-11 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600 mx-auto mt-2.5 mb-1 shrink-0" />
      )}

      {/* رأس القائمة */}
      <div className="px-4 sm:px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <span className="text-sm sm:text-xs font-black text-slate-900 dark:text-white block truncate">
            تصفية حسب: {label}
          </span>
          <span className="text-[11px] sm:text-[10px] font-bold text-slate-500 dark:text-slate-400 block">
            عدم تحديد أي خيار يعرض «الكل» تلقائياً
          </span>
        </div>
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          aria-label="إغلاق قائمة التصفية"
          className="min-w-[40px] min-h-[40px] sm:min-w-[30px] sm:min-h-[30px] rounded-xl sm:rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center cursor-pointer shrink-0 transition"
        >
          <X size={isMobile ? 18 : 14} />
        </button>
      </div>

      {/* خانة البحث */}
      <div className="px-4 sm:px-3.5 pt-3 sm:pt-2.5 pb-2 shrink-0">
        <div className="relative">
          <input
            type="text"
            value={searchText}
            onChange={e => setSearchText(e.target.value)}
            placeholder={placeholder}
            className="w-full min-h-[44px] sm:min-h-[38px] pr-9 pl-9 py-2 sm:py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-base sm:text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
          <Search
            size={15}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
          {searchText && (
            <button
              type="button"
              onClick={() => setSearchText('')}
              aria-label="مسح البحث"
              className="absolute left-1.5 top-1/2 -translate-y-1/2 min-w-[32px] min-h-[32px] rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 flex items-center justify-center cursor-pointer"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* أزرار اختيار الكل وإلغاء الكل */}
      <div className="px-4 sm:px-3.5 pb-2.5 sm:pb-2 grid grid-cols-2 gap-2 shrink-0">
        <button
          type="button"
          onClick={handleSelectAll}
          disabled={options.length === 0}
          className="min-h-[44px] sm:min-h-[34px] px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-950 text-emerald-900 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-800 text-xs sm:text-[11px] font-black tabular-nums transition cursor-pointer disabled:opacity-40"
        >
          تحديد الكل ({filteredOptions.length})
        </button>
        <button
          type="button"
          onClick={handleDeselectAll}
          className="min-h-[44px] sm:min-h-[34px] px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-950/80 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60 text-xs sm:text-[11px] font-black transition cursor-pointer"
        >
          إلغاء الكل (عرض الكل)
        </button>
      </div>

      {/* قائمة الخيارات */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-3.5 pb-3 space-y-1 overscroll-contain">
        {filteredOptions.length > 0 ? (
          filteredOptions.map(opt => {
            const isChecked = selectedValues.includes(opt.value);
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => toggleOption(opt.value)}
                className={`w-full min-h-[46px] sm:min-h-[38px] py-2 sm:py-1.5 px-3 sm:px-2.5 rounded-xl text-right flex items-center justify-between gap-2.5 transition cursor-pointer text-sm sm:text-xs font-bold ${
                  isChecked
                    ? 'bg-emerald-700 text-white'
                    : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-5 h-5 sm:w-4 sm:h-4 rounded-md border flex items-center justify-center shrink-0 transition ${
                      isChecked
                        ? 'bg-white border-white text-emerald-700'
                        : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                    }`}
                  >
                    {isChecked && <Check size={13} strokeWidth={3} />}
                  </span>
                  <span className="truncate">{opt.label}</span>
                </div>
                {opt.count !== undefined && (
                  <span
                    className={`px-2 py-0.5 rounded-lg text-[11px] sm:text-[10px] font-black tabular-nums shrink-0 ${
                      isChecked
                        ? 'bg-emerald-900/80 text-amber-200'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {opt.count}
                  </span>
                )}
              </button>
            );
          })
        ) : (
          <div className="py-8 text-center text-xs font-bold text-slate-400">
            لا توجد نتائج مطابقة للبحث
          </div>
        )}
      </div>

      {/* شريط التأكيد السفلي */}
      <div className="px-4 sm:px-3.5 py-3 sm:py-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/95 flex items-center justify-between gap-2.5 shrink-0">
        <span className="text-xs sm:text-[11px] font-black text-slate-600 dark:text-slate-300 tabular-nums">
          {selectedValues.length === 0 || selectedValues.length === options.length
            ? `المعروض: الكل (${options.length})`
            : `المحدد: ${selectedValues.length} من ${options.length}`}
        </span>
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          className="min-h-[44px] sm:min-h-[34px] px-5 sm:px-4 rounded-xl bg-[#09152C] hover:bg-[#132952] text-amber-300 font-black text-sm sm:text-xs transition cursor-pointer shrink-0"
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

  const portalContent =
    isOpen && portalTarget
      ? createPortal(
          isMobile ? (
            <div
              data-app-portal="true"
              className="fixed inset-0 z-[10020] bg-slate-950/60 backdrop-blur-[2px] flex items-end justify-center"
              dir="rtl"
              onClick={() => setIsOpen(false)}
            >
              <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-label={`تصفية حسب ${label}`}
                onClick={e => e.stopPropagation()}
                className="w-full max-h-[85dvh] rounded-t-3xl bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-700 shadow-2xl flex flex-col overflow-hidden"
              >
                {renderPanelBody()}
              </div>
            </div>
          ) : (
            <div
              ref={panelRef}
              data-app-portal="true"
              role="dialog"
              aria-label={`تصفية حسب ${label}`}
              dir="rtl"
              style={desktopPos}
              className="z-[10020] rounded-2xl bg-white dark:bg-slate-900 border border-emerald-500/75 dark:border-slate-700 shadow-2xl flex flex-col overflow-hidden"
            >
              {renderPanelBody()}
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
        className={`w-full min-h-[50px] sm:min-h-[46px] px-3 py-2 rounded-xl border text-right flex items-center justify-between gap-2 transition cursor-pointer ${
          isFilteredActive
            ? 'bg-emerald-50/90 dark:bg-emerald-950/65 border-emerald-500 text-emerald-950 dark:text-emerald-200'
            : isOpen
            ? 'bg-white dark:bg-slate-900 border-[#09152C] dark:border-amber-400/70 text-slate-800 dark:text-white'
            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500/70'
        }`}
      >
        <div className="flex flex-col min-w-0 flex-1 gap-0.5">
          <span className="flex items-center gap-1 text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate">
            <Filter
              size={11}
              className={
                isFilteredActive
                  ? 'text-emerald-600 dark:text-emerald-400 shrink-0'
                  : 'text-slate-400 shrink-0'
              }
            />
            <span className="truncate">{label}</span>
          </span>
          <span
            className={`text-xs sm:text-[13px] font-black truncate tabular-nums ${
              isFilteredActive
                ? 'text-emerald-800 dark:text-amber-300'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {statusText}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {selectedValues.length > 0 && (
            <span
              role="button"
              tabIndex={0}
              onClick={e => {
                e.stopPropagation();
                onChange([]);
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange([]);
                }
              }}
              className="w-7 h-7 sm:w-5 sm:h-5 rounded-lg bg-emerald-600 text-white flex items-center justify-center hover:bg-rose-600 transition"
              title="إلغاء التحديد (إظهار الكل)"
              aria-label={`إلغاء تصفية ${label}`}
            >
              <X size={12} />
            </span>
          )}
          <ChevronDown
            size={15}
            className={`text-slate-400 transition-transform ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </div>
      </button>

      {portalContent}
    </div>
  );
}
