import React, { useMemo, useState, useEffect } from 'react';
import {
  Award,
  Check,
  CheckSquare,
  Download,
  Eye,
  FileDown,
  Lock,
  Maximize2,
  Moon,
  Printer,
  Search,
  Square,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { Competition } from '../../types';
import { OfficialBannerCrestsBand } from './EvaluatorReportHeader';
import { AttendanceCertificatePreview } from './AttendanceCertificatePreview';
import {
  ensureAttendanceCertificateConfig,
  EvaluatedParticipantEntry,
  exportAttendanceCertificatesPDF,
  formatLocalDateKeyArabic,
  getEvaluatedParticipantsEntries,
  printAttendanceCertificatesA4,
} from '../../utils/attendanceCertificate';

interface AttendanceCertificatePublicPageProps {
  competitionId: string;
  certToken: string;
  competitions: Competition[];
  isLoadingFirebase: boolean;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  showToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
  /** عند فتح المعاينة من داخل لوحة المشرف */
  isPreviewMode?: boolean;
  onExitPreview?: () => void;
}

/**
 * صفحة رابط مشاركة شهادات الحضور:
 * تتيح لأي شخص استلم الرابط من المشرف البحث وتحديد اسم متسابق (أو أكثر من الذين تم تقييمهم فقط)
 * ومعاينة شهادة الحضور وطباعتها بمقاس A4 أو تحميلها PDF دون تعديل الإعدادات الرسمية.
 */
export const AttendanceCertificatePublicPage: React.FC<
  AttendanceCertificatePublicPageProps
> = ({
  competitionId,
  certToken,
  competitions,
  isLoadingFirebase,
  darkMode,
  onToggleDarkMode,
  showToast,
  isPreviewMode = false,
  onExitPreview,
}) => {
  const comp = useMemo(
    () => competitions.find(c => String(c.id) === String(competitionId)) || null,
    [competitions, competitionId]
  );

  const config = useMemo(
    () => (comp ? ensureAttendanceCertificateConfig(comp) : null),
    [comp]
  );

  const evaluatedEntries = useMemo(
    () => (comp ? getEvaluatedParticipantsEntries(comp) : []),
    [comp]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLevelId, setSelectedLevelId] = useState<string>('all');
  const [selectedDateKey, setSelectedDateKey] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [previewParticipantId, setPreviewParticipantId] = useState<number | null>(
    null
  );
  const [customAddressee, setCustomAddressee] = useState<string>('');
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [showMobilePreview, setShowMobilePreview] = useState(false);

  useEffect(() => {
    if (config?.addresseeLine !== undefined) {
      setCustomAddressee(config.addresseeLine || '');
    }
  }, [config?.addresseeLine]);

  const uniqueDates = useMemo(() => {
    const set = new Set<string>();
    evaluatedEntries.forEach(e => {
      if (e.evaluationDateKey) set.add(e.evaluationDateKey);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [evaluatedEntries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return evaluatedEntries.filter(entry => {
      if (
        selectedLevelId !== 'all' &&
        String(entry.participant.levelId) !== selectedLevelId
      ) {
        return false;
      }
      if (
        selectedDateKey !== 'all' &&
        entry.evaluationDateKey !== selectedDateKey
      ) {
        return false;
      }
      if (!q) return true;
      return (
        entry.participant.name.toLowerCase().includes(q) ||
        entry.levelName.toLowerCase().includes(q) ||
        entry.wilayat.toLowerCase().includes(q) ||
        entry.civilId.toLowerCase().includes(q) ||
        entry.requestNumber.toLowerCase().includes(q)
      );
    });
  }, [evaluatedEntries, searchQuery, selectedLevelId, selectedDateKey]);

  const activePreviewEntry: EvaluatedParticipantEntry | null = useMemo(() => {
    if (previewParticipantId !== null) {
      const matched = evaluatedEntries.find(
        e => Number(e.participant.id) === Number(previewParticipantId)
      );
      if (matched) return matched;
    }
    if (selectedIds.length > 0) {
      const matched = evaluatedEntries.find(
        e => Number(e.participant.id) === Number(selectedIds[0])
      );
      if (matched) return matched;
    }
    return filteredEntries[0] || evaluatedEntries[0] || null;
  }, [previewParticipantId, selectedIds, evaluatedEntries, filteredEntries]);

  const isAuthorized = useMemo(() => {
    if (!comp || !config) return false;
    if (isPreviewMode) return true;
    return (
      Boolean(config.shareEnabled) &&
      Boolean(config.shareToken) &&
      config.shareToken === certToken
    );
  }, [comp, config, certToken, isPreviewMode]);

  const allowMulti = config?.allowPublicMultiPrint !== false;
  const allowCustomAddressee = config?.allowPublicCustomAddressee !== false;

  const toggleSelect = (pid: number) => {
    setPreviewParticipantId(pid);
    if (!allowMulti) {
      setSelectedIds(prev => (prev.includes(pid) ? [] : [pid]));
      return;
    }
    setSelectedIds(prev =>
      prev.includes(pid) ? prev.filter(id => id !== pid) : [...prev, pid]
    );
  };

  const handleSelectAllFiltered = () => {
    if (!allowMulti) return;
    setSelectedIds(filteredEntries.map(e => Number(e.participant.id)));
  };

  const handleClearSelection = () => {
    setSelectedIds([]);
  };

  const getTargetEntries = (
    singleOverride?: EvaluatedParticipantEntry
  ): EvaluatedParticipantEntry[] => {
    if (singleOverride) return [singleOverride];
    if (selectedIds.length > 0) {
      const idSet = new Set(selectedIds.map(Number));
      return evaluatedEntries.filter(e => idSet.has(Number(e.participant.id)));
    }
    if (activePreviewEntry) return [activePreviewEntry];
    return [];
  };

  const effectiveAddresseeOverride = allowCustomAddressee
    ? customAddressee
    : undefined;

  const handlePrint = async (singleOverride?: EvaluatedParticipantEntry) => {
    if (!comp || !config) return;
    const targets = getTargetEntries(singleOverride);
    if (!targets.length) {
      showToast?.('يرجى اختيار متسابق أولاً للطباعة.', 'error');
      return;
    }
    await printAttendanceCertificatesA4({
      comp,
      config,
      entries: targets,
      customAddresseeOverride: effectiveAddresseeOverride,
      showToast,
    });
  };

  const handleExportPdf = async (singleOverride?: EvaluatedParticipantEntry) => {
    if (!comp || !config) return;
    const targets = getTargetEntries(singleOverride);
    if (!targets.length) {
      showToast?.('يرجى اختيار متسابق أولاً لتصدير PDF.', 'error');
      return;
    }
    setIsExporting(true);
    setExportProgress({ current: 0, total: targets.length });
    try {
      await exportAttendanceCertificatesPDF({
        comp,
        config,
        entries: targets,
        customAddresseeOverride: effectiveAddresseeOverride,
        onProgress: (current, total) => setExportProgress({ current, total }),
        showToast,
      });
    } finally {
      setIsExporting(false);
      setExportProgress(null);
    }
  };

  if (isLoadingFirebase && !comp) {
    return (
      <div
        dir="rtl"
        className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 bg-[#FAF8F5] dark:bg-[#070E1C]"
      >
        <div className="w-12 h-12 rounded-full border-4 border-[#D4AF37] border-t-transparent animate-spin" />
        <p className="text-sm font-black text-slate-700 dark:text-slate-200">
          جارِ تحميل بوابة طباعة شهادات الحضور...
        </p>
      </div>
    );
  }

  if (!comp || !config || !isAuthorized) {
    return (
      <div
        dir="rtl"
        className="min-h-screen flex flex-col bg-[#FAF8F5] dark:bg-[#070E1C]"
      >
        <OfficialBannerCrestsBand variant="supervisor" compactMobile={true} />
        <div className="flex-1 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-4 shadow-sm">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <Lock size={28} />
            </div>
            <h1 className="text-lg font-black text-slate-900 dark:text-white">
              رابط شهادات الحضور غير متاح حالياً
            </h1>
            <p className="text-sm font-medium text-slate-600 dark:text-slate-400 leading-relaxed">
              قد يكون الرابط موقوفاً مؤقتاً من قِبل مشرف المسابقة أو تم تجديده برابط آخر. يرجى التواصل مع مشرف المسابقة للحصول على الرابط المفعّل.
            </p>
            {isPreviewMode && onExitPreview && (
              <button
                type="button"
                onClick={onExitPreview}
                className="px-5 py-2.5 rounded-xl bg-[#09152C] text-[#F3E5AB] font-black text-sm cursor-pointer"
              >
                العودة لإعدادات المشرف
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const selectedCount = selectedIds.length;

  return (
    <div
      dir="rtl"
      className="min-h-screen flex flex-col bg-[#FAF8F5] dark:bg-[#070E1C] text-slate-900 dark:text-slate-100"
    >
      {/* ترويسة الشعارات الرسمية الثلاثة */}
      <div className="w-full h-1 bg-gradient-to-r from-[#09152C] via-[#D4AF37] to-[#09152C]" />
      <OfficialBannerCrestsBand variant="supervisor" compactMobile={true} />

      {/* شريط العنوان المختصر */}
      <header className="sticky top-0 z-30 bg-gradient-to-l from-[#09152C] via-[#0F2347] to-[#09152C] border-b border-[#D4AF37]/50 shadow-sm">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Award size={20} className="text-[#D4AF37] shrink-0" />
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-black text-[#F5E7B2] truncate">
                بوابة طباعة شهادات الحضور — {comp.name}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isPreviewMode && onExitPreview && (
              <button
                type="button"
                onClick={onExitPreview}
                className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <X size={14} />
                <span>إغلاق المعاينة</span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-[#F5E7B2] transition cursor-pointer"
              title={darkMode ? 'الوضع النهاري' : 'الوضع الليلي'}
            >
              {darkMode ? <Sun size={17} /> : <Moon size={17} />}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-2.5 sm:px-6 py-3.5 sm:py-6 flex-1 space-y-3.5 sm:space-y-4 overflow-x-hidden">
        {/* شريط ملخص وتنفيذ الطباعة */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="text-sm sm:text-base font-black text-slate-900 dark:text-white leading-snug">
              اختر اسم المتسابق لطباعة شهادة الحضور (مقاس A4)
            </div>
            <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
              <span>{comp.seasonText || comp.name}</span>
              <span aria-hidden="true">·</span>
              <span>
                المقيّمون: {evaluatedEntries.length}
              </span>
              {selectedCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-black text-emerald-700 dark:text-emerald-400">
                    تم تحديد {selectedCount}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2 w-full lg:w-auto shrink-0">
            <button
              type="button"
              disabled={isExporting || evaluatedEntries.length === 0}
              onClick={() => handlePrint()}
              className="min-w-0 min-h-[42px] px-3 sm:px-4 py-2 rounded-xl bg-[#09152C] hover:bg-[#132A52] disabled:opacity-50 text-[#F5E7B2] font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Printer size={15} className="shrink-0" />
              <span className="truncate">
                {selectedCount > 1
                  ? `طباعة (${selectedCount})`
                  : 'طباعة (A4)'}
              </span>
            </button>

            <button
              type="button"
              disabled={isExporting || evaluatedEntries.length === 0}
              onClick={() => handleExportPdf()}
              className="min-w-0 min-h-[42px] px-3 sm:px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <FileDown size={15} className="shrink-0" />
              <span className="truncate">
                {isExporting && exportProgress
                  ? `(${exportProgress.current}/${exportProgress.total})...`
                  : selectedCount > 1
                  ? `PDF (${selectedCount})`
                  : 'تحميل PDF'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowMobilePreview(true)}
              className="lg:hidden col-span-2 sm:col-span-1 min-h-[42px] px-3.5 py-2 rounded-xl border border-[#D4AF37]/70 bg-amber-50/90 dark:bg-amber-950/40 text-[#09152C] dark:text-[#F5E7B2] font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Eye size={15} className="shrink-0 text-[#B8860B] dark:text-[#D4AF37]" />
              <span>معاينة ورقة الشهادة (A4)</span>
            </button>
          </div>
        </div>

        {/* الجهة الموجه إليها الاختيارية (إذا سمح المشرف بذلك) */}
        {allowCustomAddressee && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-2.5">
            <label
              htmlFor="public-cert-addressee"
              className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              الجهة الموجّه إليها (المدرسة أو جهة العمل — اختياري):
            </label>
            <input
              id="public-cert-addressee"
              type="text"
              value={customAddressee}
              onChange={e => setCustomAddressee(e.target.value)}
              placeholder="مثال: الفاضل / مدير مدرسة ... المحترم أو إلى من يهمه الأمر"
              className="flex-1 min-w-0 min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
            />
          </div>
        )}

        {/* منطقة العمل الرئيسية: قائمة المتسابقين + معاينة A4 */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 xl:gap-5 items-start">
          {/* العمود الأيمن: البحث واختيار المتسابقين الذين تم تقييمهم فقط */}
          <div className="lg:col-span-7 min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Users size={17} className="text-emerald-700 dark:text-emerald-400" />
                <span>المتسابقون الذين تم تقييمهم ({filteredEntries.length})</span>
              </h2>
              {allowMulti && filteredEntries.length > 0 && (
                <div className="flex items-center gap-2 text-xs font-bold">
                  <button
                    type="button"
                    onClick={handleSelectAllFiltered}
                    className="text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    تحديد الكل
                  </button>
                  {selectedCount > 0 && (
                    <>
                      <span className="text-slate-300 dark:text-slate-700">/</span>
                      <button
                        type="button"
                        onClick={handleClearSelection}
                        className="text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                      >
                        إلغاء ({selectedCount})
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* البحث والتصفية */}
            <div className="space-y-2">
              <div className="relative">
                <Search
                  size={16}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="ابحث باسم المتسابق أو الرقم المدني أو الولاية..."
                  className="w-full min-h-[42px] pr-9 pl-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={selectedLevelId}
                  onChange={e => setSelectedLevelId(e.target.value)}
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-800 dark:text-slate-200"
                >
                  <option value="all">جميع المستويات</option>
                  {(comp.levels || []).map(lvl => (
                    <option key={lvl.id} value={String(lvl.id)}>
                      {lvl.name}
                    </option>
                  ))}
                </select>

                <select
                  value={selectedDateKey}
                  onChange={e => setSelectedDateKey(e.target.value)}
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-800 dark:text-slate-200"
                >
                  <option value="all">جميع أيام التقييم</option>
                  {uniqueDates.map(dk => (
                    <option key={dk} value={dk}>
                      {formatLocalDateKeyArabic(dk)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* القائمة */}
            <div className="max-h-[440px] sm:max-h-[540px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
              {filteredEntries.length === 0 ? (
                <div className="p-6 sm:p-8 text-center text-xs sm:text-sm font-bold text-slate-500 dark:text-slate-400">
                  {evaluatedEntries.length === 0
                    ? 'لم يتم تقييم أي متسابق في هذه المسابقة بعد. تظهر الأسماء هنا تلقائياً فور تقييم المتسابق.'
                    : 'لا توجد نتائج مطابقة للبحث أو التصفية الحالية.'}
                </div>
              ) : (
                filteredEntries.map(entry => {
                  const pid = Number(entry.participant.id);
                  const isChecked = selectedIds.includes(pid);
                  const isPreviewed =
                    Number(activePreviewEntry?.participant.id) === pid;

                  return (
                    <div
                      key={pid}
                      onClick={() => toggleSelect(pid)}
                      className={`p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition cursor-pointer ${
                        isPreviewed
                          ? 'bg-amber-50/70 dark:bg-amber-950/25'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <span className="mt-0.5 text-emerald-700 dark:text-emerald-400 shrink-0">
                          {isChecked ? (
                            <CheckSquare size={18} />
                          ) : (
                            <Square size={18} className="text-slate-400" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-[13px] sm:text-sm font-black text-slate-900 dark:text-white leading-snug break-words">
                            {entry.participant.name}
                          </div>
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5 tabular-nums">
                            <span>{entry.levelName}</span>
                            {entry.wilayat && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{entry.wilayat}</span>
                              </>
                            )}
                            {entry.evaluationDateKey && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{entry.evaluationDateKey}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div
                        className="grid grid-cols-3 sm:flex items-center gap-1.5 sm:gap-1 w-full sm:w-auto shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-800/70"
                        onClick={e => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewParticipantId(pid);
                            setShowMobilePreview(true);
                          }}
                          className="min-h-[36px] sm:min-h-[34px] px-2 py-1.5 sm:p-2 rounded-lg bg-slate-100 sm:bg-transparent dark:bg-slate-800 sm:dark:bg-transparent text-slate-700 dark:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-slate-700 transition cursor-pointer flex items-center justify-center gap-1 text-[11px] font-black"
                          title="معاينة الشهادة"
                        >
                          <Eye size={14} className="shrink-0" />
                          <span className="sm:hidden">معاينة</span>
                        </button>
                        <button
                          type="button"
                          disabled={isExporting}
                          onClick={() => handlePrint(entry)}
                          className="min-h-[36px] sm:min-h-[34px] px-2 py-1.5 sm:p-2 rounded-lg bg-amber-50 sm:bg-transparent dark:bg-slate-800 sm:dark:bg-transparent text-[#09152C] dark:text-[#F5E7B2] hover:bg-amber-100 dark:hover:bg-slate-700 transition cursor-pointer flex items-center justify-center gap-1 text-[11px] font-black"
                          title="طباعة شهادة هذا المتسابق"
                        >
                          <Printer size={14} className="shrink-0" />
                          <span className="sm:hidden">طباعة</span>
                        </button>
                        <button
                          type="button"
                          disabled={isExporting}
                          onClick={() => handleExportPdf(entry)}
                          className="min-h-[36px] sm:min-h-[34px] px-2 py-1.5 sm:p-2 rounded-lg bg-emerald-50 sm:bg-transparent dark:bg-emerald-950/50 sm:dark:bg-transparent text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 transition cursor-pointer flex items-center justify-center gap-1 text-[11px] font-black"
                          title="تحميل PDF لهذا المتسابق"
                        >
                          <Download size={14} className="shrink-0" />
                          <span className="sm:hidden">PDF</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* العمود الأيسر على الحاسوب: معاينة حية لورقة A4 */}
          <div className="hidden lg:block lg:col-span-5 lg:sticky lg:top-20 min-w-0 space-y-3">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    معاينة ورقة الطباعة (A4)
                  </div>
                  <div className="text-sm font-black text-slate-900 dark:text-white truncate">
                    {activePreviewEntry
                      ? activePreviewEntry.participant.name
                      : 'نموذج المعاينة'}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowMobilePreview(true)}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    title="تكبير المعاينة"
                  >
                    <Maximize2 size={14} />
                  </button>
                  {activePreviewEntry && (
                    <>
                      <button
                        type="button"
                        disabled={isExporting}
                        onClick={() => handlePrint(activePreviewEntry)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#09152C] text-[#F5E7B2] text-xs font-black flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Printer size={13} />
                        <span>طباعة</span>
                      </button>
                      <button
                        type="button"
                        disabled={isExporting}
                        onClick={() => handleExportPdf(activePreviewEntry)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-black flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Check size={13} />
                        <span>PDF</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-100/90 dark:bg-slate-950/70 overflow-hidden">
                <AttendanceCertificatePreview
                  comp={comp}
                  config={config}
                  entry={activePreviewEntry}
                  customAddresseeOverride={effectiveAddresseeOverride}
                />
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* نافذة المعاينة الكاملة لورقة A4 للهاتف والتكبير */}
      {showMobilePreview && (
        <div
          className="fixed inset-0 z-[9994] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
          onClick={() => setShowMobilePreview(false)}
        >
          <div
            dir="rtl"
            onClick={e => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[94vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
          >
            <div className="px-3.5 sm:px-5 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  معاينة ورقة الطباعة (A4)
                </div>
                <div className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate">
                  {activePreviewEntry
                    ? activePreviewEntry.participant.name
                    : 'نموذج المعاينة'}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {activePreviewEntry && (
                  <>
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => handlePrint(activePreviewEntry)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#09152C] text-[#F5E7B2] text-xs font-black flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Printer size={14} />
                      <span>طباعة</span>
                    </button>
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => handleExportPdf(activePreviewEntry)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Download size={14} />
                      <span>PDF</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setShowMobilePreview(false)}
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                  aria-label="إغلاق المعاينة"
                >
                  <X size={17} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 sm:p-5 bg-slate-100/90 dark:bg-slate-950/80">
              <div className="max-w-[794px] mx-auto">
                <AttendanceCertificatePreview
                  comp={comp}
                  config={config}
                  entry={activePreviewEntry}
                  customAddresseeOverride={effectiveAddresseeOverride}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AttendanceCertificatePublicPage;
