import React, { useMemo, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowDownAZ,
  Check,
  Columns3,
  Crown,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Minus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trophy,
  X,
} from 'lucide-react';
import { Competition } from '../../types';
import {
  buildTopPerformersByLevel,
  DEFAULT_TOP_REPORT_COLUMNS,
  exportTopPerformersExcel,
  exportTopPerformersPdf,
  getTopReportCellValue,
  TOP_REPORT_COLUMN_DEFS,
  TOP_REPORT_SORT_OPTIONS,
  TopReportColumnKey,
  TopReportPageBreakMode,
  TopReportSortMode,
} from '../../utils/topPerformersReportExport';

interface TopPerformersExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  comp: Competition;
  resultsPool: any[];
  getEvaluatorName: (evaluatorId: number, fallbackName?: string) => string;
  onToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
  initialTopCount?: number | 'all';
  initialSortMode?: TopReportSortMode;
  initialColumns?: TopReportColumnKey[];
  initialPageBreakMode?: TopReportPageBreakMode;
}

export const TopPerformersExportModal: React.FC<TopPerformersExportModalProps> = ({
  isOpen,
  onClose,
  comp,
  resultsPool,
  getEvaluatorName,
  onToast,
  initialTopCount,
  initialSortMode = 'score_desc',
  initialColumns = DEFAULT_TOP_REPORT_COLUMNS,
  initialPageBreakMode = 'separate_per_level',
}) => {
  const resolvedInitialTop: number | 'all' = initialTopCount ?? 5;
  const [topCountMode, setTopCountMode] = useState<'custom' | 'all'>(
    resolvedInitialTop === 'all' ? 'all' : 'custom'
  );
  const [topCountNum, setTopCountNum] = useState<number>(
    typeof resolvedInitialTop === 'number' && resolvedInitialTop > 0 ? resolvedInitialTop : 5
  );
  const [sortMode, setSortMode] = useState<TopReportSortMode>(initialSortMode);
  const [selectedColumns, setSelectedColumns] = useState<TopReportColumnKey[]>(
    initialColumns.length > 0 ? initialColumns : DEFAULT_TOP_REPORT_COLUMNS
  );
  const [pageBreakMode, setPageBreakMode] = useState<TopReportPageBreakMode>(
    initialPageBreakMode
  );
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfProgress, setPdfProgress] = useState('');
  const [showColumnPicker, setShowColumnPicker] = useState(true);

  const effectiveTopCount: number | 'all' = topCountMode === 'all' ? 'all' : Math.max(1, topCountNum);

  const sections = useMemo(
    () =>
      buildTopPerformersByLevel({
        levels: comp.levels || [],
        results: resultsPool,
        topCount: effectiveTopCount,
        sortMode,
        includeUnmemorized: false,
      }),
    [comp.levels, resultsPool, effectiveTopCount, sortMode]
  );

  const activeColDefs = useMemo(() => {
    const activeSet = new Set(selectedColumns);
    return TOP_REPORT_COLUMN_DEFS.filter(d => activeSet.has(d.key));
  }, [selectedColumns]);

  const totalSelectedStudents = useMemo(
    () => sections.reduce((sum, s) => sum + s.rows.length, 0),
    [sections]
  );

  if (!isOpen) return null;

  const toggleColumn = (key: TopReportColumnKey) => {
    setSelectedColumns(prev => {
      if (prev.includes(key)) {
        return prev.filter(k => k !== key);
      }
      return [...prev, key];
    });
  };

  const handleExportExcel = () => {
    if (totalSelectedStudents === 0) {
      onToast?.('لا توجد نتائج مُقيّمة لتصديرها حالياً', 'error');
      return;
    }
    exportTopPerformersExcel({
      comp,
      sections,
      selectedColumns: activeColDefs.map(c => c.key),
      topCount: effectiveTopCount,
      sortMode,
      getEvaluatorName,
    });
    onToast?.(
      `تم تصدير تقرير ${
        effectiveTopCount === 'all' ? 'المتسابقين' : `الأوائل (${effectiveTopCount})`
      } بصيغة Excel بنجاح!`,
      'success'
    );
  };

  const handleExportPdf = async () => {
    if (totalSelectedStudents === 0) {
      onToast?.('لا توجد نتائج مُقيّمة لتصديرها حالياً', 'error');
      return;
    }
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    setPdfProgress('');
    onToast?.('جاري تجهيز ملف الـ PDF الرسمي للأوائل...', 'info');
    try {
      await exportTopPerformersPdf({
        comp,
        sections,
        selectedColumns: activeColDefs.map(c => c.key),
        topCount: effectiveTopCount,
        sortMode,
        pageBreakMode,
        getEvaluatorName,
        onProgress: msg => setPdfProgress(msg),
      });
      onToast?.('تم تصدير ملف الـ PDF الرسمي بنجاح!', 'success');
    } catch (err) {
      console.error('Top performers PDF error:', err);
      onToast?.('تعذر تصدير ملف PDF، يرجى المحاولة مرة أخرى', 'error');
    } finally {
      setIsExportingPdf(false);
      setPdfProgress('');
    }
  };

  const LEVEL_BADGE_THEMES = [
    'from-emerald-900 to-emerald-700',
    'from-blue-900 to-blue-700',
    'from-violet-900 to-violet-700',
    'from-amber-900 to-amber-700',
    'from-teal-900 to-teal-700',
    'from-rose-900 to-rose-700',
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print animate-in fade-in duration-150"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-3xl w-full max-w-5xl max-h-[94vh] sm:max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* رأس النافذة */}
        <div className="bg-gradient-to-l from-[#09152C] via-[#132A52] to-[#09152C] text-white px-4 py-3.5 sm:px-6 sm:py-4 border-b-2 border-amber-400 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center text-amber-300 shrink-0">
              <Crown size={20} />
            </div>
            <div className="min-w-0">
              <h3 className="font-black text-sm sm:text-lg text-amber-300 truncate">
                تقرير أوائل المستويات المخصص
              </h3>
              <p className="text-[11px] font-bold text-blue-100/90 truncate">
                تحديد عدد الأوائل في كل مستوى • اختيار الترتيب • تخصيص الأعمدة • Excel و PDF
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition"
          >
            <X size={18} />
            <span className="hidden sm:inline">إغلاق</span>
          </button>
        </div>

        {/* المحتوى القابل للتمرير */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-4 sm:space-y-5">
          {/* 1. تحديد عدد الأسماء (الأوائل) في كل مستوى + طريقة الترتيب */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {/* بطاقة عدد الأوائل في كل مستوى */}
            <div className="p-3.5 sm:p-4 rounded-2xl bg-amber-50/70 dark:bg-slate-800/80 border-2 border-amber-200 dark:border-slate-700 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Trophy size={17} className="text-amber-600 shrink-0" />
                  <span className="text-xs sm:text-sm font-black text-[#09152C] dark:text-amber-300">
                    عدد الأوائل من كل مستوى
                  </span>
                </div>
                <span className="px-2.5 py-0.5 rounded-full bg-[#09152C] text-amber-300 text-[11px] font-black tabular-nums">
                  {effectiveTopCount === 'all' ? 'الكل' : `أول ${effectiveTopCount}`}
                </span>
              </div>

              {/* أزرار سريعة مناسبة للهاتف */}
              <div className="grid grid-cols-5 gap-1.5">
                {[3, 5, 10, 15].map(n => {
                  const active = topCountMode === 'custom' && topCountNum === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => {
                        setTopCountMode('custom');
                        setTopCountNum(n);
                      }}
                      className={`min-h-[44px] px-2 py-2 rounded-xl font-black text-xs transition cursor-pointer tabular-nums border ${
                        active
                          ? 'bg-[#09152C] text-amber-300 border-amber-400 shadow-sm'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-amber-400'
                      }`}
                    >
                      أول {n}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setTopCountMode('all')}
                  className={`min-h-[44px] px-2 py-2 rounded-xl font-black text-xs transition cursor-pointer border ${
                    topCountMode === 'all'
                      ? 'bg-[#09152C] text-amber-300 border-amber-400 shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-amber-400'
                  }`}
                >
                  الكل
                </button>
              </div>

              {/* عداد مخصص لأي رقم يريده المشرف */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  أو حدد أي عدد مخصص:
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="إنقاص العدد"
                    onClick={() => {
                      setTopCountMode('custom');
                      setTopCountNum(prev => Math.max(1, prev - 1));
                    }}
                    className="min-h-[42px] min-w-[42px] rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                  >
                    <Minus size={15} />
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={topCountMode === 'all' ? '' : topCountNum}
                    placeholder="الكل"
                    onChange={e => {
                      const val = parseInt(e.target.value, 10);
                      if (!Number.isNaN(val) && val >= 1) {
                        setTopCountMode('custom');
                        setTopCountNum(Math.min(500, val));
                      } else if (e.target.value === '') {
                        setTopCountMode('custom');
                        setTopCountNum(1);
                      }
                    }}
                    className="w-20 min-h-[42px] text-center rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm font-black tabular-nums text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    aria-label="زيادة العدد"
                    onClick={() => {
                      setTopCountMode('custom');
                      setTopCountNum(prev => Math.min(500, prev + 1));
                    }}
                    className="min-h-[42px] min-w-[42px] rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                  >
                    <Plus size={15} />
                  </button>
                </div>
              </div>
            </div>

            {/* بطاقة ترتيب الأسماء داخل كل مستوى */}
            <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border-2 border-slate-200 dark:border-slate-700 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal size={17} className="text-emerald-700 dark:text-emerald-400 shrink-0" />
                  <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white">
                    ترتيب الأسماء داخل كل مستوى
                  </span>
                </div>
                <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                  المستوى ١ ثم ٢...
                </span>
              </div>

              {/* الخياران الأساسيان بوضوح تام */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSortMode('score_desc')}
                  className={`min-h-[48px] p-2.5 rounded-xl border-2 text-right transition cursor-pointer flex items-center gap-2.5 ${
                    sortMode === 'score_desc'
                      ? 'bg-emerald-700 text-white border-emerald-600 shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-500'
                  }`}
                >
                  <ArrowDownWideNarrow size={18} className="shrink-0" />
                  <div className="min-w-0">
                    <div className="font-black text-xs leading-snug">تنازلياً حسب الدرجة</div>
                    <div
                      className={`text-[10px] font-bold truncate ${
                        sortMode === 'score_desc' ? 'text-emerald-100' : 'text-slate-500'
                      }`}
                    >
                      من الأعلى للأقل درجة
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setSortMode('name_asc')}
                  className={`min-h-[48px] p-2.5 rounded-xl border-2 text-right transition cursor-pointer flex items-center gap-2.5 ${
                    sortMode === 'name_asc'
                      ? 'bg-[#09152C] text-amber-300 border-amber-400 shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-amber-400'
                  }`}
                >
                  <ArrowDownAZ size={18} className="shrink-0" />
                  <div className="min-w-0">
                    <div className="font-black text-xs leading-snug">هجائياً حسب الاسم</div>
                    <div
                      className={`text-[10px] font-bold truncate ${
                        sortMode === 'name_asc' ? 'text-amber-100/90' : 'text-slate-500'
                      }`}
                    >
                      ترتيب أبجدي (أ - ي)
                    </div>
                  </div>
                </button>
              </div>

              {/* خيارات الترتيب الإضافية */}
              <div className="flex flex-wrap gap-1.5">
                {TOP_REPORT_SORT_OPTIONS.filter(
                  o => o.value !== 'score_desc' && o.value !== 'name_asc'
                ).map(opt => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSortMode(opt.value)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl text-[11px] font-black border transition cursor-pointer ${
                      sortMode === opt.value
                        ? 'bg-[#09152C] text-amber-300 border-amber-400'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 1-ب. خيار فصل كل مستوى في صفحة مستقلة أو دمج المستويات بالصفحة إذا اتسعت */}
          <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border-2 border-slate-200 dark:border-slate-700 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white">
                توزيع المستويات في صفحات ملف الـ PDF (مع إظهار الترويسة بداية كل مستوى)
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[10px] font-black">
                {pageBreakMode === 'separate_per_level' ? 'كل مستوى بصفحة (افتراضي)' : 'أكثر من مستوى بالصفحة'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPageBreakMode('separate_per_level')}
                className={`min-h-[48px] p-2.5 rounded-xl border-2 text-right transition cursor-pointer flex items-center justify-between gap-2 ${
                  pageBreakMode === 'separate_per_level'
                    ? 'bg-[#09152C] text-amber-300 border-amber-400 shadow-sm'
                    : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-amber-400'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-black text-xs leading-snug">
                    كل مستوى في صفحة (أو أكثر) مستقلة — افتراضي
                  </div>
                  <div
                    className={`text-[10px] font-bold mt-0.5 ${
                      pageBreakMode === 'separate_per_level'
                        ? 'text-blue-100/90'
                        : 'text-slate-500'
                    }`}
                  >
                    يبدأ كل مستوى من أول الصفحة مع الترويسة الرسمية كاملة في بدايته
                  </div>
                </div>
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
                    pageBreakMode === 'separate_per_level'
                      ? 'bg-amber-400 text-[#09152C] border-amber-300'
                      : 'border-slate-300 dark:border-slate-600 text-transparent'
                  }`}
                >
                  <Check size={12} strokeWidth={3} />
                </span>
              </button>

              <button
                type="button"
                onClick={() => setPageBreakMode('fit_multiple')}
                className={`min-h-[48px] p-2.5 rounded-xl border-2 text-right transition cursor-pointer flex items-center justify-between gap-2 ${
                  pageBreakMode === 'fit_multiple'
                    ? 'bg-emerald-700 text-white border-emerald-600 shadow-sm'
                    : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-500'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-black text-xs leading-snug">
                    عرض أكثر من مستوى في الصفحة إذا اتسعت
                  </div>
                  <div
                    className={`text-[10px] font-bold mt-0.5 ${
                      pageBreakMode === 'fit_multiple'
                        ? 'text-emerald-100'
                        : 'text-slate-500'
                    }`}
                  >
                    يدمج المستويات المتقاربة في صفحة واحدة عند توفر مساحة مع ترويسة لكل مستوى
                  </div>
                </div>
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
                    pageBreakMode === 'fit_multiple'
                      ? 'bg-white text-emerald-700 border-white'
                      : 'border-slate-300 dark:border-slate-600 text-transparent'
                  }`}
                >
                  <Check size={12} strokeWidth={3} />
                </span>
              </button>
            </div>
          </div>

          {/* 2. زر وتخصيص الأعمدة الظاهرة في التقرير */}
          <div className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowColumnPicker(prev => !prev)}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-black text-xs flex items-center gap-2 cursor-pointer"
              >
                <Columns3 size={16} className="text-emerald-700 dark:text-amber-300" />
                <span>تحديد الأعمدة الظاهرة في التقرير</span>
                <span className="px-2 py-0.5 rounded-full bg-[#09152C] text-amber-300 text-[11px] tabular-nums">
                  {activeColDefs.length} / {TOP_REPORT_COLUMN_DEFS.length}
                </span>
              </button>

              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedColumns(TOP_REPORT_COLUMN_DEFS.map(d => d.key))
                  }
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Eye size={13} />
                  <span>إظهار الكل ({TOP_REPORT_COLUMN_DEFS.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedColumns([])}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <EyeOff size={13} />
                  <span>إخفاء الكل</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedColumns([...DEFAULT_TOP_REPORT_COLUMNS])}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800 text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer"
                >
                  <RotateCcw size={13} />
                  <span>الافتراضي</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedColumns([
                      'rankInLevel',
                      'name',
                      'level',
                      'wilayat',
                      'score',
                      'percentage',
                      'grade',
                    ])
                  }
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-800 text-[11px] font-black cursor-pointer"
                >
                  + المركز والنسبة والتقدير والولاية
                </button>
              </div>
            </div>

            {showColumnPicker && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 pt-1">
                {TOP_REPORT_COLUMN_DEFS.map(col => {
                  const checked = selectedColumns.includes(col.key);
                  return (
                    <button
                      key={col.key}
                      type="button"
                      onClick={() => toggleColumn(col.key)}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-right text-xs font-black flex items-center justify-between gap-2 transition cursor-pointer ${
                        checked
                          ? 'bg-emerald-700 text-white border-emerald-600 shadow-2xs'
                          : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-500'
                      }`}
                    >
                      <span className="truncate">{col.shortLabel}</span>
                      <span
                        className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                          checked
                            ? 'bg-white text-emerald-700'
                            : 'bg-slate-200 dark:bg-slate-800 text-transparent'
                        }`}
                      >
                        <Check size={13} strokeWidth={3} />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 3. معاينة حية متجاوبة (بطاقات على الهاتف وجداول على الحاسوب) */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-100">
                معاينة التقرير المباشرة ({sections.length} مستويات • {totalSelectedStudents} متسابق)
              </h4>
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                مرتبة من المستوى الأول فالأعلى
              </span>
            </div>

            {sections.length === 0 ? (
              <div className="p-8 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs sm:text-sm font-bold text-slate-500">
                لا توجد نتائج مُقيّمة للحافظين ضمن التصفية الحالية.
              </div>
            ) : (
              <div className="space-y-4">
                {sections.map(sec => {
                  const gradientClass =
                    LEVEL_BADGE_THEMES[sec.levelIndex % LEVEL_BADGE_THEMES.length];
                  return (
                    <div
                      key={sec.level.id}
                      className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xs"
                    >
                      <div
                        className={`bg-gradient-to-l ${gradientClass} text-white px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b-2 border-amber-400`}
                      >
                        <span className="font-black text-xs sm:text-sm text-amber-200">
                          {sec.level.name}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full bg-white/15 text-[11px] font-black tabular-nums">
                          {sec.rows.length} من {sec.totalEvaluatedInLevel}
                        </span>
                      </div>

                      {/* عرض الهاتف: بطاقات مرتبة متجاوبة بدون تمرير أفقي */}
                      <div className="sm:hidden divide-y divide-slate-200 dark:divide-slate-800">
                        {sec.rows.map((r, rIdx) => (
                          <div
                            key={r.participant?.id || rIdx}
                            className={`p-3 space-y-1.5 ${
                              r.rankInLevel === 1
                                ? 'bg-amber-50/70 dark:bg-amber-950/20'
                                : rIdx % 2 === 1
                                ? 'bg-slate-50/70 dark:bg-slate-800/30'
                                : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="font-black text-sm text-slate-900 dark:text-white leading-snug">
                                {r.rankInLevel ? (
                                  <span className="inline-block ml-1.5 px-2 py-0.5 rounded-lg bg-[#09152C] text-amber-300 text-[10px] tabular-nums">
                                    #{r.rankInLevel}
                                  </span>
                                ) : null}
                                {r.participant?.name}
                              </div>
                              {selectedColumns.includes('score') && (
                                <span className="px-2.5 py-1 rounded-xl bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-black text-xs tabular-nums shrink-0">
                                  {getTopReportCellValue(r, 'score', rIdx, getEvaluatorName)}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap gap-1.5 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                              {activeColDefs
                                .filter(d => d.key !== 'name' && d.key !== 'score')
                                .map(d => (
                                  <span
                                    key={d.key}
                                    className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                                  >
                                    {d.shortLabel}:{' '}
                                    <strong className="text-slate-900 dark:text-white">
                                      {getTopReportCellValue(r, d.key, rIdx, getEvaluatorName)}
                                    </strong>
                                  </span>
                                ))}
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* عرض الحاسوب والشاشات المتوسطة والكبيرة: جدول منسق متوازن مع عدد الأعمدة */}
                      {(() => {
                        const hasWideCol = activeColDefs.some(
                          d => d.key === 'evaluatorScores' || d.key === 'juzsOrSurahs'
                        );
                        const isCompact = activeColDefs.length <= 3 && !hasWideCol;
                        const useDual = isCompact && sec.rows.length >= 2;
                        const centerLoneCol = activeColDefs.length === 1;

                        const renderPreviewTable = (
                          rowsSubset: any[],
                          offsetIdx: number,
                          fillerCount = 0
                        ) => (
                          <table className="w-full text-right text-xs sm:text-[13px] border-collapse">
                            <thead>
                              <tr className="bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-b border-slate-200 dark:border-slate-700 font-black">
                                {activeColDefs.map(d => (
                                  <th
                                    key={d.key}
                                    className={`p-2.5 border-l border-slate-200 dark:border-slate-700 last:border-l-0 ${
                                      centerLoneCol || d.pdfAlign === 'center'
                                        ? 'text-center'
                                        : 'text-right'
                                    }`}
                                  >
                                    {d.shortLabel}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-bold">
                              {rowsSubset.map((r, rIdx) => {
                                const realIdx = offsetIdx + rIdx;
                                return (
                                  <tr
                                    key={r.participant?.id || realIdx}
                                    className={
                                      r.rankInLevel === 1
                                        ? 'bg-amber-50/70 dark:bg-amber-950/15'
                                        : realIdx % 2 === 1
                                        ? 'bg-slate-50/60 dark:bg-slate-800/30'
                                        : ''
                                    }
                                  >
                                    {activeColDefs.map(d => {
                                      const val = getTopReportCellValue(
                                        r,
                                        d.key,
                                        realIdx,
                                        getEvaluatorName
                                      );
                                      return (
                                        <td
                                          key={d.key}
                                          className={`p-2.5 border-l border-slate-200 dark:border-slate-800 last:border-l-0 ${
                                            centerLoneCol || d.pdfAlign === 'center'
                                              ? 'text-center'
                                              : 'text-right'
                                          } ${
                                            d.key === 'name'
                                              ? 'font-black text-slate-900 dark:text-white'
                                              : d.key === 'score'
                                              ? 'font-black text-emerald-700 dark:text-emerald-300 tabular-nums'
                                              : ''
                                          }`}
                                        >
                                          {val}
                                        </td>
                                      );
                                    })}
                                  </tr>
                                );
                              })}
                              {fillerCount > 0 &&
                                Array.from({ length: fillerCount }).map((_, fIdx) => (
                                  <tr
                                    key={`filler-${fIdx}`}
                                    className="bg-slate-50/40 dark:bg-slate-900/40"
                                  >
                                    {activeColDefs.map(d => (
                                      <td
                                        key={d.key}
                                        className="p-2.5 text-center text-transparent select-none border-l border-slate-200 dark:border-slate-800 last:border-l-0"
                                      >
                                        —
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        );

                        if (useDual) {
                          const mid = Math.ceil(sec.rows.length / 2);
                          const rightRows = sec.rows.slice(0, mid);
                          const leftRows = sec.rows.slice(mid);
                          const fillerCount = Math.max(0, rightRows.length - leftRows.length);
                          return (
                            <div className="hidden sm:grid sm:grid-cols-2 divide-x divide-x-reverse divide-[#09152C]/25 dark:divide-slate-700">
                              <div className="min-w-0">
                                {renderPreviewTable(rightRows, 0)}
                              </div>
                              <div className="min-w-0">
                                {renderPreviewTable(leftRows, mid, fillerCount)}
                              </div>
                            </div>
                          );
                        }

                        if (isCompact) {
                          return (
                            <div className="hidden sm:block p-4 bg-slate-50/70 dark:bg-slate-800/30">
                              <div
                                className={`w-full ${
                                  activeColDefs.length === 1
                                    ? 'max-w-lg'
                                    : activeColDefs.length === 2
                                    ? 'max-w-xl'
                                    : 'max-w-2xl'
                                } mx-auto rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xs`}
                              >
                                {renderPreviewTable(sec.rows, 0)}
                              </div>
                            </div>
                          );
                        }

                        return (
                          <div className="hidden sm:block overflow-x-auto">
                            {renderPreviewTable(sec.rows, 0)}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* شريط التصدير الثابت بالأسفل (متناسب تماماً مع الهاتف والحاسوب) */}
        <div className="p-3 sm:p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 shrink-0">
          <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 text-center sm:text-right">
            {activeColDefs.length > 0 ? (
              <>
                الأعمدة المحددة:{' '}
                <strong className="text-[#09152C] dark:text-amber-300">
                  {activeColDefs.map(d => d.shortLabel).join(' • ')}
                </strong>
              </>
            ) : (
              <span className="text-rose-600 dark:text-rose-400 font-black">
                اختر عموداً واحداً على الأقل لإتمام التصدير
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 sm:flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={totalSelectedStudents === 0 || activeColDefs.length === 0}
              className="min-h-[46px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer shadow-sm transition active:scale-[0.98]"
            >
              <FileSpreadsheet size={17} />
              <span>تصدير Excel منسق</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportPdf()}
              disabled={isExportingPdf || totalSelectedStudents === 0 || activeColDefs.length === 0}
              className="min-h-[46px] px-4 py-2.5 rounded-xl bg-gradient-to-l from-[#09152C] to-[#163363] hover:opacity-95 disabled:opacity-50 text-amber-300 border border-amber-400/50 font-black text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer shadow-sm transition active:scale-[0.98]"
            >
              <Download size={17} />
              <span>
                {isExportingPdf
                  ? `جارٍ التصدير... ${pdfProgress}`.trim()
                  : 'تصدير PDF رسمي'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TopPerformersExportModal;
