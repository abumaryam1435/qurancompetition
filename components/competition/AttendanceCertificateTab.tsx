import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignRight,
  Award,
  Calendar,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileDown,
  FileJson,
  FileText,
  FolderInput,
  Image as ImageIcon,
  Link2,
  Maximize2,
  PenTool,
  Power,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Sliders,
  Square,
  Stamp,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  AttendanceBorderStyle,
  AttendanceDateSource,
  AttendanceFontSize,
  AttendanceStampSize,
  AttendanceTextAlign,
  Competition,
  CompetitionAttendanceCertificateConfig,
} from '../../types';
import {
  ATTENDANCE_PLACEHOLDERS,
  ATTENDANCE_TEXT_TEMPLATES,
  downloadAttendanceConfigJson,
  ensureAttendanceCertificateConfig,
  EvaluatedParticipantEntry,
  exportAttendanceCertificatesPDF,
  formatCertificateDates,
  formatLocalDateKeyArabic,
  getEvaluatedParticipantsEntries,
  normalizeAttendanceCertificateConfig,
  printAttendanceCertificatesA4,
  processOfficialImageUpload,
} from '../../utils/attendanceCertificate';
import {
  buildAttendanceCertWhatsAppShareUrl,
  buildCompetitionAttendanceCertUrl,
  generateLiveShareToken,
} from '../../utils/liveShareUrl';
import { safeLocalStorage } from '../../utils/storage';
import { AttendanceCertificatePreview } from './AttendanceCertificatePreview';
import { AttendanceCertificatePublicPage } from './AttendanceCertificatePublicPage';

interface AttendanceCertificateTabProps {
  comp: Competition;
  allCompetitions: Competition[];
  onUpdate: (updated: Competition) => void;
  showToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

const PRINTED_STORAGE_PREFIX = 'attendanceCertPrintedIds_v1_';

function loadPrintedIds(compId: string): number[] {
  try {
    const raw = safeLocalStorage.getItem(`${PRINTED_STORAGE_PREFIX}${compId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(Number).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function savePrintedIds(compId: string, ids: number[]): void {
  try {
    safeLocalStorage.setItem(
      `${PRINTED_STORAGE_PREFIX}${compId}`,
      JSON.stringify(Array.from(new Set(ids)))
    );
  } catch {
    // ignore storage errors
  }
}

export const AttendanceCertificateTab: React.FC<AttendanceCertificateTabProps> = ({
  comp,
  allCompetitions,
  onUpdate,
  showToast,
  darkMode,
  onToggleDarkMode,
}) => {
  const savedConfig = useMemo(() => ensureAttendanceCertificateConfig(comp), [comp]);
  const [draft, setDraft] = useState<CompetitionAttendanceCertificateConfig>(savedConfig);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const [subTab, setSubTab] = useState<'participants' | 'design' | 'share'>('participants');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterLevelId, setFilterLevelId] = useState<string>('all');
  const [filterCommitteeName, setFilterCommitteeName] = useState<string>('all');
  const [filterDateKey, setFilterDateKey] = useState<string>('all');
  const [filterPrintStatus, setFilterPrintStatus] = useState<'all' | 'unprinted' | 'printed'>('all');

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [previewParticipantId, setPreviewParticipantId] = useState<number | null>(null);
  const [printedIds, setPrintedIds] = useState<number[]>(() => loadPrintedIds(comp.id));
  const [sessionAddresseeOverride, setSessionAddresseeOverride] = useState<string>('');
  const [useSessionAddressee, setUseSessionAddressee] = useState<boolean>(false);

  const [removeWhiteBgOnUpload, setRemoveWhiteBgOnUpload] = useState<boolean>(true);
  const [isProcessingImage, setIsProcessingImage] = useState<'stamp' | 'signature' | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [exportProgress, setExportProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showPublicPreviewModal, setShowPublicPreviewModal] = useState(false);
  const [showMobilePreview, setShowMobilePreview] = useState(false);

  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const stampInputRef = useRef<HTMLInputElement | null>(null);
  const signatureInputRef = useRef<HTMLInputElement | null>(null);
  const jsonImportInputRef = useRef<HTMLInputElement | null>(null);

  // مزامنة المسودة عند تبديل المسابقة
  useEffect(() => {
    const nextCfg = ensureAttendanceCertificateConfig(comp);
    setDraft(nextCfg);
    setHasUnsavedChanges(false);
    setSelectedIds([]);
    setPreviewParticipantId(null);
    setPrintedIds(loadPrintedIds(comp.id));
    setUseSessionAddressee(false);
    setSessionAddresseeOverride('');
  }, [comp.id]);

  // مزامنة تحديثات السحابة إذا لم تكن هناك تعديلات محلية غير محفوظة
  useEffect(() => {
    if (!hasUnsavedChanges) {
      setDraft(savedConfig);
    }
  }, [savedConfig, hasUnsavedChanges]);

  const evaluatedEntries = useMemo(
    () => getEvaluatedParticipantsEntries(comp),
    [comp]
  );

  const uniqueCommittees = useMemo(() => {
    const set = new Set<string>();
    evaluatedEntries.forEach(e => {
      if (e.committeeName) set.add(e.committeeName);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [evaluatedEntries]);

  const uniqueEvaluationDates = useMemo(() => {
    const set = new Set<string>();
    evaluatedEntries.forEach(e => {
      if (e.evaluationDateKey) set.add(e.evaluationDateKey);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [evaluatedEntries]);

  const printedSet = useMemo(() => new Set(printedIds), [printedIds]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return evaluatedEntries.filter(entry => {
      const pid = Number(entry.participant.id);
      if (
        filterLevelId !== 'all' &&
        String(entry.participant.levelId) !== filterLevelId
      ) {
        return false;
      }
      if (
        filterCommitteeName !== 'all' &&
        entry.committeeName !== filterCommitteeName
      ) {
        return false;
      }
      if (
        filterDateKey !== 'all' &&
        entry.evaluationDateKey !== filterDateKey
      ) {
        return false;
      }
      if (filterPrintStatus === 'printed' && !printedSet.has(pid)) {
        return false;
      }
      if (filterPrintStatus === 'unprinted' && printedSet.has(pid)) {
        return false;
      }
      if (!q) return true;
      return (
        entry.participant.name.toLowerCase().includes(q) ||
        entry.levelName.toLowerCase().includes(q) ||
        entry.committeeName.toLowerCase().includes(q) ||
        entry.wilayat.toLowerCase().includes(q) ||
        entry.civilId.toLowerCase().includes(q) ||
        entry.requestNumber.toLowerCase().includes(q)
      );
    });
  }, [
    evaluatedEntries,
    searchQuery,
    filterLevelId,
    filterCommitteeName,
    filterDateKey,
    filterPrintStatus,
    printedSet,
  ]);

  const activePreviewEntry: EvaluatedParticipantEntry | null = useMemo(() => {
    if (previewParticipantId !== null) {
      const found = evaluatedEntries.find(
        e => Number(e.participant.id) === Number(previewParticipantId)
      );
      if (found) return found;
    }
    if (selectedIds.length > 0) {
      const found = evaluatedEntries.find(
        e => Number(e.participant.id) === Number(selectedIds[0])
      );
      if (found) return found;
    }
    return filteredEntries[0] || evaluatedEntries[0] || null;
  }, [previewParticipantId, selectedIds, evaluatedEntries, filteredEntries]);

  const currentPreviewIndex = useMemo(() => {
    if (!activePreviewEntry) return -1;
    return filteredEntries.findIndex(
      e => Number(e.participant.id) === Number(activePreviewEntry.participant.id)
    );
  }, [activePreviewEntry, filteredEntries]);

  const liveDatesPreview = useMemo(
    () =>
      formatCertificateDates(
        draft,
        activePreviewEntry?.latestEvaluationTimestamp
      ),
    [draft, activePreviewEntry?.latestEvaluationTimestamp]
  );

  const otherCompetitions = useMemo(
    () => allCompetitions.filter(c => String(c.id) !== String(comp.id)),
    [allCompetitions, comp.id]
  );

  const updateDraft = (partial: Partial<CompetitionAttendanceCertificateConfig>) => {
    setDraft(prev => ({ ...prev, ...partial }));
    setHasUnsavedChanges(true);
  };

  const commitConfigToCloud = (
    nextCfg: CompetitionAttendanceCertificateConfig,
    toastMsg?: string,
    toastType: 'success' | 'info' = 'success'
  ) => {
    const cleanCfg: CompetitionAttendanceCertificateConfig = {
      ...nextCfg,
      shareToken:
        nextCfg.shareToken && nextCfg.shareToken.trim().length >= 6
          ? nextCfg.shareToken.trim()
          : generateLiveShareToken(12),
      updatedAt: Date.now(),
    };
    setDraft(cleanCfg);
    setHasUnsavedChanges(false);
    onUpdate({
      ...comp,
      attendanceCertificate: cleanCfg,
    });
    if (toastMsg) showToast?.(toastMsg, toastType);
  };

  const handleSaveSettings = () => {
    commitConfigToCloud(
      draft,
      'تم حفظ إعدادات شهادة الحضور (النص، التوقيع، الختم، وخيارات التاريخ) ومزامنتها سحابياً بنجاح!'
    );
  };

  const handleInsertPlaceholder = (token: string) => {
    const el = bodyTextareaRef.current;
    const currentText = draft.bodyText || '';
    if (!el) {
      updateDraft({ bodyText: `${currentText}${currentText.endsWith(' ') ? '' : ' '}${token}` });
      return;
    }
    const start = el.selectionStart ?? currentText.length;
    const end = el.selectionEnd ?? currentText.length;
    const nextText =
      currentText.slice(0, start) + token + currentText.slice(end);
    updateDraft({ bodyText: nextText });
    requestAnimationFrame(() => {
      el.focus();
      const nextPos = start + token.length;
      el.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleUploadImage = async (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: 'stamp' | 'signature'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast?.('يرجى اختيار ملف صورة صالح (PNG أو JPG أو WebP).', 'error');
      return;
    }

    setIsProcessingImage(kind);
    try {
      const processed = await processOfficialImageUpload(
        file,
        kind,
        removeWhiteBgOnUpload
      );
      if (kind === 'stamp') {
        updateDraft({ stampImage: processed });
        showToast?.(
          'تم إرفاق صورة الختم ومعالجتها بدقة للطباعة. اضغط «حفظ الإعدادات» لتثبيتها.',
          'success'
        );
      } else {
        updateDraft({ signatureImage: processed });
        showToast?.(
          'تم إرفاق صورة التوقيع ومعالجتها بدقة للطباعة. اضغط «حفظ الإعدادات» لتثبيتها.',
          'success'
        );
      }
    } catch (err: any) {
      showToast?.(
        err?.message || 'تعذر معالجة الصورة المختارة، يرجى تجربة صورة أخرى.',
        'error'
      );
    } finally {
      setIsProcessingImage(null);
    }
  };

  const markAsPrinted = (entries: EvaluatedParticipantEntry[]) => {
    const next = Array.from(
      new Set([...printedIds, ...entries.map(e => Number(e.participant.id))])
    );
    setPrintedIds(next);
    savePrintedIds(comp.id, next);
  };

  const getBatchTargetEntries = (
    singleOverride?: EvaluatedParticipantEntry
  ): EvaluatedParticipantEntry[] => {
    if (singleOverride) return [singleOverride];
    if (selectedIds.length > 0) {
      const idSet = new Set(selectedIds.map(Number));
      return evaluatedEntries.filter(e => idSet.has(Number(e.participant.id)));
    }
    return filteredEntries.length > 0 ? filteredEntries : evaluatedEntries;
  };

  const activeAddresseeOverride = useSessionAddressee
    ? sessionAddresseeOverride
    : undefined;

  const handlePrint = async (singleOverride?: EvaluatedParticipantEntry) => {
    const targets = getBatchTargetEntries(singleOverride);
    if (!targets.length) {
      showToast?.(
        'لا يوجد متسابقون تم تقييمهم للطباعة حالياً.',
        'error'
      );
      return;
    }
    const ok = await printAttendanceCertificatesA4({
      comp,
      config: draft,
      entries: targets,
      customAddresseeOverride: activeAddresseeOverride,
      showToast,
    });
    if (ok) markAsPrinted(targets);
  };

  const handleExportPdf = async (singleOverride?: EvaluatedParticipantEntry) => {
    const targets = getBatchTargetEntries(singleOverride);
    if (!targets.length) {
      showToast?.(
        'لا يوجد متسابقون تم تقييمهم لتصدير PDF حالياً.',
        'error'
      );
      return;
    }
    setIsExportingPdf(true);
    setExportProgress({ current: 0, total: targets.length });
    try {
      const ok = await exportAttendanceCertificatesPDF({
        comp,
        config: draft,
        entries: targets,
        customAddresseeOverride: activeAddresseeOverride,
        onProgress: (current, total) => setExportProgress({ current, total }),
        showToast,
      });
      if (ok) markAsPrinted(targets);
    } finally {
      setIsExportingPdf(false);
      setExportProgress(null);
    }
  };

  const handleToggleParticipant = (pid: number) => {
    setPreviewParticipantId(pid);
    setSelectedIds(prev =>
      prev.includes(pid) ? prev.filter(id => id !== pid) : [...prev, pid]
    );
  };

  const handleImportFromCompetition = (sourceComp: Competition) => {
    const sourceCfg = ensureAttendanceCertificateConfig(sourceComp);
    const merged: CompetitionAttendanceCertificateConfig = {
      ...sourceCfg,
      // الاحتفاظ برمز مشاركة المسابقة الحالية وحالته حتى لا تتأثر الروابط المرسلة
      shareEnabled: draft.shareEnabled,
      shareToken: draft.shareToken || generateLiveShareToken(12),
      updatedAt: Date.now(),
    };
    commitConfigToCloud(
      merged,
      `تم استيراد إعدادات شهادة الحضور من مسابقة «${sourceComp.name}» وحفظها بنجاح!`
    );
    setShowImportModal(false);
  };

  const handleImportJsonFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const rawConfig = parsed?.config || parsed;
        const normalized = normalizeAttendanceCertificateConfig(rawConfig);
        if (!normalized) {
          showToast?.('ملف إعدادات الشهادة غير صالح.', 'error');
          return;
        }
        const merged: CompetitionAttendanceCertificateConfig = {
          ...normalized,
          shareEnabled: draft.shareEnabled,
          shareToken: draft.shareToken || generateLiveShareToken(12),
          updatedAt: Date.now(),
        };
        commitConfigToCloud(
          merged,
          'تم استيراد إعدادات شهادة الحضور من الملف وحفظها بنجاح!'
        );
        setShowImportModal(false);
      } catch {
        showToast?.('تعذر قراءة ملف JSON لإعدادات الشهادة.', 'error');
      }
    };
    reader.readAsText(file);
  };

  // إعدادات الرابط القابل للمشاركة
  const shareToken = draft.shareToken || generateLiveShareToken(12);
  const publicShareUrl = buildCompetitionAttendanceCertUrl(comp.id, shareToken);
  const whatsappShareUrl = buildAttendanceCertWhatsAppShareUrl(
    comp.name,
    comp.seasonText,
    publicShareUrl
  );

  const handleToggleShareEnabled = (nextEnabled: boolean) => {
    commitConfigToCloud(
      {
        ...draft,
        shareEnabled: nextEnabled,
        shareToken,
      },
      nextEnabled
        ? 'تم تفعيل رابط طباعة شهادات الحضور وحفظ آخر الإعدادات! يمكن لأي شخص لديه الرابط الآن اختيار الاسم وطباعة الشهادة.'
        : 'تم إيقاف رابط طباعة شهادات الحضور مؤقتاً.',
      nextEnabled ? 'success' : 'info'
    );
  };

  const handleRegenerateShareToken = () => {
    const freshToken = generateLiveShareToken(12);
    commitConfigToCloud(
      {
        ...draft,
        shareToken: freshToken,
        shareEnabled: true,
      },
      'تم توليد رابط جديد وإلغاء صلاحية الرابط السابق فوراً.',
      'info'
    );
  };

  const handleCopyShareLink = async () => {
    if (!comp.attendanceCertificate?.shareToken || hasUnsavedChanges) {
      commitConfigToCloud({
        ...draft,
        shareToken,
      });
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(publicShareUrl);
      } else {
        const ta = document.createElement('textarea');
        ta.value = publicShareUrl;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2200);
      showToast?.('تم نسخ رابط طباعة شهادات الحضور إلى الحافظة!', 'success');
    } catch {
      showToast?.('تعذر النسخ التلقائي، يمكنك تحديد الرابط ونسخه يدوياً.', 'error');
    }
  };

  const selectedCount = selectedIds.length;
  const targetBatchCount =
    selectedCount > 0 ? selectedCount : filteredEntries.length;

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-3.5 sm:space-y-5">
      {/* شريط العنوان والإجراءات العليا */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-5 space-y-3 sm:space-y-3.5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h3 className="text-sm sm:text-lg font-black text-[#09152C] dark:text-[#F5E7B2] flex items-center gap-2 leading-snug">
              <Award size={19} className="text-[#D4AF37] shrink-0" />
              <span className="min-w-0 break-words">شهادات وإفادات حضور المتسابقين (مقاس A4)</span>
            </h3>
            <div className="text-[11px] sm:text-xs font-medium text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
              <span>
                المقيّمون: <strong className="text-slate-900 dark:text-white">{evaluatedEntries.length}</strong> / {(comp.participants || []).length}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                طُبعت: <strong className="text-emerald-700 dark:text-emerald-400">{printedIds.length}</strong>
              </span>
              {selectedCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-black text-amber-700 dark:text-amber-400">
                    المحددون: {selectedCount}
                  </span>
                </>
              )}
              {hasUnsavedChanges && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-black text-rose-600 dark:text-rose-400">
                    تعديلات غير محفوظة
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 xl:flex xl:flex-wrap items-stretch xl:items-center gap-2 w-full xl:w-auto shrink-0">
            <button
              type="button"
              onClick={handleSaveSettings}
              className={`min-w-0 min-h-[42px] px-2.5 sm:px-3.5 py-2 rounded-xl font-black text-[11px] sm:text-xs xl:text-sm flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer ${
                hasUnsavedChanges
                  ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-sm'
                  : 'bg-[#09152C] hover:bg-[#132A52] text-[#F5E7B2]'
              }`}
            >
              <Save size={15} className="shrink-0" />
              <span className="truncate">
                {hasUnsavedChanges ? 'حفظ التعديلات' : 'حفظ الإعدادات'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowImportModal(true)}
              className="min-w-0 min-h-[42px] px-2.5 sm:px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-black text-[11px] sm:text-xs xl:text-sm flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <FolderInput size={15} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span className="truncate">استيراد إعدادات</span>
            </button>

            <button
              type="button"
              disabled={isExportingPdf || targetBatchCount === 0}
              onClick={() => handlePrint()}
              className="min-w-0 min-h-[42px] px-2.5 sm:px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 disabled:opacity-50 text-white font-black text-[11px] sm:text-xs xl:text-sm flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Printer size={15} className="shrink-0" />
              <span className="truncate">
                {selectedCount > 0
                  ? `طباعة (${selectedCount})`
                  : `طباعة الجميع (${targetBatchCount})`}
              </span>
            </button>

            <button
              type="button"
              disabled={isExportingPdf || targetBatchCount === 0}
              onClick={() => handleExportPdf()}
              className="min-w-0 min-h-[42px] px-2.5 sm:px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-black text-[11px] sm:text-xs xl:text-sm flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <FileDown size={15} className="shrink-0" />
              <span className="truncate">
                {isExportingPdf && exportProgress
                  ? `PDF (${exportProgress.current}/${exportProgress.total})`
                  : selectedCount > 0
                  ? `PDF (${selectedCount})`
                  : `PDF للجميع (${targetBatchCount})`}
              </span>
            </button>
          </div>
        </div>

        {/* شريط التبويبات الفرعية داخل شهادات الحضور */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setSubTab('participants')}
              className={`min-w-0 min-h-[44px] sm:min-h-[40px] px-1.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-sm font-black flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition cursor-pointer ${
                subTab === 'participants'
                  ? 'bg-white dark:bg-slate-900 text-[#09152C] dark:text-[#F5E7B2] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Users size={15} className="shrink-0" />
              <span className="truncate max-w-full">
                المتسابقون ({evaluatedEntries.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('design')}
              className={`min-w-0 min-h-[44px] sm:min-h-[40px] px-1.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-sm font-black flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition cursor-pointer ${
                subTab === 'design'
                  ? 'bg-white dark:bg-slate-900 text-[#09152C] dark:text-[#F5E7B2] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Sliders size={15} className="shrink-0" />
              <span className="truncate max-w-full">إعدادات الشهادة</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('share')}
              className={`min-w-0 min-h-[44px] sm:min-h-[40px] px-1.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-sm font-black flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition cursor-pointer ${
                subTab === 'share'
                  ? 'bg-white dark:bg-slate-900 text-[#09152C] dark:text-[#F5E7B2] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Link2 size={15} className="shrink-0" />
              <span className="truncate max-w-full">مشاركة الرابط</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowMobilePreview(true)}
            className="lg:hidden w-full sm:w-auto min-h-[42px] px-3.5 py-2 rounded-xl border border-[#D4AF37]/70 bg-amber-50/90 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-950/70 text-[#09152C] dark:text-[#F5E7B2] font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <Eye size={15} className="shrink-0 text-[#B8860B] dark:text-[#D4AF37]" />
            <span>معاينة ورقة الشهادة (A4)</span>
          </button>
        </div>
      </div>

      {/* منطقة العمل ثنائية الأعمدة: لوحة التحكم + المعاينة الحية لورقة A4 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 xl:gap-5 items-start">
        {/* العمود الأيمن: محتوى التبويب الفرعي النشط */}
        <div className="lg:col-span-7 min-w-0 space-y-4">
          {/* 1. تبويب اختيار المتسابقين الذين تم تقييمهم فقط */}
          {subTab === 'participants' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-black text-slate-900 dark:text-white">
                    المتسابقون الذين تم تقييمهم فقط ({filteredEntries.length})
                  </h4>
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    لا يظهر في هذه القائمة إلا من حضر وتم تقييمه فعلياً في المسابقة.
                  </p>
                </div>

                {filteredEntries.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedIds(
                          filteredEntries.map(e => Number(e.participant.id))
                        )
                      }
                      className="text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      تحديد المعروضين ({filteredEntries.length})
                    </button>
                    <span className="text-slate-300 dark:text-slate-700">/</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedIds(
                          filteredEntries
                            .filter(e => !printedSet.has(Number(e.participant.id)))
                            .map(e => Number(e.participant.id))
                        )
                      }
                      className="text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      غير المطبوعين فقط
                    </button>
                    {selectedCount > 0 && (
                      <>
                        <span className="text-slate-300 dark:text-slate-700">/</span>
                        <button
                          type="button"
                          onClick={() => setSelectedIds([])}
                          className="text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                        >
                          إلغاء التحديد
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* البحث والتصفية المتقدمة */}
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
                    placeholder="ابحث بالاسم أو الولاية أو الرقم المدني أو رقم الطلب..."
                    className="w-full min-h-[42px] pr-9 pl-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    value={filterLevelId}
                    onChange={e => setFilterLevelId(e.target.value)}
                    className="w-full min-w-0 min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-800 dark:text-slate-200"
                  >
                    <option value="all">جميع المستويات</option>
                    {(comp.levels || []).map(lvl => (
                      <option key={lvl.id} value={String(lvl.id)}>
                        {lvl.name}
                      </option>
                    ))}
                  </select>

                  <select
                    value={filterDateKey}
                    onChange={e => setFilterDateKey(e.target.value)}
                    className="w-full min-w-0 min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-800 dark:text-slate-200"
                  >
                    <option value="all">جميع أيام التقييم</option>
                    {uniqueEvaluationDates.map(dk => (
                      <option key={dk} value={dk}>
                        {formatLocalDateKeyArabic(dk)}
                      </option>
                    ))}
                  </select>

                  {uniqueCommittees.length > 0 && (
                    <select
                      value={filterCommitteeName}
                      onChange={e => setFilterCommitteeName(e.target.value)}
                      className="w-full min-w-0 min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-800 dark:text-slate-200"
                    >
                      <option value="all">جميع اللجان</option>
                      {uniqueCommittees.map(name => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  )}

                  <select
                    value={filterPrintStatus}
                    onChange={e =>
                      setFilterPrintStatus(
                        e.target.value as 'all' | 'unprinted' | 'printed'
                      )
                    }
                    className="w-full min-w-0 min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-800 dark:text-slate-200"
                  >
                    <option value="all">حالة الطباعة: الكل</option>
                    <option value="unprinted">لم تُطبع بعد</option>
                    <option value="printed">تمت طباعتها ✓</option>
                  </select>
                </div>
              </div>

              {/* تخصيص سريع للجهة الموجه إليها للطباعة الحالية فقط (خيار مسهّل للمشرف) */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <label className="flex items-center gap-2 text-xs font-black text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useSessionAddressee}
                    onChange={e => {
                      const next = e.target.checked;
                      setUseSessionAddressee(next);
                      if (next && !sessionAddresseeOverride) {
                        setSessionAddresseeOverride(draft.addresseeLine || '');
                      }
                    }}
                    className="w-4 h-4 accent-emerald-700 rounded"
                  />
                  <span>تخصيص «الجهة الموجّه إليها» مؤقتاً لهذه الطباعة (مدرسة أو جهة عمل محددة)</span>
                </label>
                {useSessionAddressee && (
                  <input
                    type="text"
                    value={sessionAddresseeOverride}
                    onChange={e => setSessionAddresseeOverride(e.target.value)}
                    placeholder="مثال: الفاضل / مدير مدرسة ... المحترم"
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm font-bold text-slate-900 dark:text-white"
                  />
                )}
              </div>

              {/* قائمة المتسابقين */}
              <div className="max-h-[440px] sm:max-h-[540px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {filteredEntries.length === 0 ? (
                  <div className="p-6 sm:p-8 text-center space-y-2">
                    <div className="text-sm font-black text-slate-700 dark:text-slate-300">
                      {evaluatedEntries.length === 0
                        ? 'لم يتم تقييم أي متسابق بعد'
                        : 'لا توجد أسماء مطابقة لمعايير التصفية'}
                    </div>
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {evaluatedEntries.length === 0
                        ? 'يمكنك تجهيز نص الشهادة والختم والتوقيع وحفظ الإعدادات الآن من تبويب «إعدادات الشهادة»، وفور تقييم أي متسابق سيظهر اسمه هنا تلقائياً.'
                        : 'جرّب تغيير البحث أو إزالة أحد فلاتر التصفية.'}
                    </p>
                  </div>
                ) : (
                  filteredEntries.map(entry => {
                    const pid = Number(entry.participant.id);
                    const isChecked = selectedIds.includes(pid);
                    const isPreviewed =
                      Number(activePreviewEntry?.participant.id) === pid;
                    const isPrinted = printedSet.has(pid);

                    return (
                      <div
                        key={pid}
                        onClick={() => handleToggleParticipant(pid)}
                        className={`p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition cursor-pointer ${
                          isPreviewed
                            ? 'bg-amber-50/75 dark:bg-amber-950/25'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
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
                            <div className="text-[13px] sm:text-sm font-black text-slate-900 dark:text-white flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-snug">
                              <span className="break-words">{entry.participant.name}</span>
                              {isPrinted && (
                                <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                                  طُبعت ✓
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5 tabular-nums">
                              <span>{entry.levelName}</span>
                              {entry.committeeName && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{entry.committeeName}</span>
                                </>
                              )}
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
                            disabled={isExportingPdf}
                            onClick={() => handlePrint(entry)}
                            className="min-h-[36px] sm:min-h-[34px] px-2 py-1.5 sm:p-2 rounded-lg bg-amber-50 sm:bg-transparent dark:bg-slate-800 sm:dark:bg-transparent text-[#09152C] dark:text-[#F5E7B2] hover:bg-amber-100 dark:hover:bg-slate-700 transition cursor-pointer flex items-center justify-center gap-1 text-[11px] font-black"
                            title="طباعة شهادة هذا المتسابق"
                          >
                            <Printer size={14} className="shrink-0" />
                            <span className="sm:hidden">طباعة</span>
                          </button>
                          <button
                            type="button"
                            disabled={isExportingPdf}
                            onClick={() => handleExportPdf(entry)}
                            className="min-h-[36px] sm:min-h-[34px] px-2 py-1.5 sm:p-2 rounded-lg bg-emerald-50 sm:bg-transparent dark:bg-emerald-950/50 sm:dark:bg-transparent text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 transition cursor-pointer flex items-center justify-center gap-1 text-[11px] font-black"
                            title="تصدير PDF لهذا المتسابق"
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

              {printedIds.length > 0 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setPrintedIds([]);
                      savePrintedIds(comp.id, []);
                      showToast?.('تم تصفير سجل علامات الطباعة على هذا الجهاز.', 'info');
                    }}
                    className="text-xs font-bold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw size={13} />
                    <span>تصفير علامات «طُبعت ✓»</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 2. تبويب إعدادات وتصميم الشهادة */}
          {subTab === 'design' && (
            <div className="space-y-4">
              {/* أ. العنوان ونص الشهادة وسط الصفحة */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                  <h4 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <FileText size={16} className="text-emerald-700 dark:text-emerald-400" />
                    <span>محتوى ونص الشهادة (وسط الصفحة)</span>
                  </h4>
                </div>

                {/* قوالب جاهزة بضغطة زر */}
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-600 dark:text-slate-400">
                    قوالب نصوص رسمية جاهزة (يمكنك التعديل عليها بحرية):
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {ATTENDANCE_TEXT_TEMPLATES.map(tpl => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => {
                          updateDraft({
                            title: tpl.title,
                            addresseeLine: tpl.addresseeLine,
                            bodyText: tpl.bodyText,
                          });
                          showToast?.(`تم تطبيق «${tpl.label}» بنجاح.`, 'info');
                        }}
                        className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-[#D4AF37] bg-slate-50 dark:bg-slate-950/60 text-right transition cursor-pointer"
                      >
                        <div className="text-xs font-black text-slate-900 dark:text-white">
                          {tpl.label}
                        </div>
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                          {tpl.description}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-black text-slate-700 dark:text-slate-300">
                      عنوان الشهادة
                    </label>
                    <input
                      type="text"
                      value={draft.title}
                      onChange={e => updateDraft({ title: e.target.value })}
                      placeholder="إفادة حضور ومشاركة"
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-bold text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-black text-slate-700 dark:text-slate-300">
                        الجهة الموجّه إليها (اختياري)
                      </label>
                      {(draft.addresseeLine || '').trim() ? (
                        <button
                          type="button"
                          onClick={() => updateDraft({ addresseeLine: '' })}
                          className="text-[11px] font-extrabold text-rose-600 dark:text-rose-400 hover:underline"
                        >
                          مسح
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            updateDraft({ addresseeLine: 'إلى من يهمه الأمر،،،' })
                          }
                          className="text-[11px] font-extrabold text-emerald-700 dark:text-emerald-400 hover:underline"
                        >
                          + إضافة «إلى من يهمه الأمر»
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={draft.addresseeLine || ''}
                      onChange={e => updateDraft({ addresseeLine: e.target.value })}
                      placeholder="فارغ افتراضياً — اكتب عبارة التوجيه عند الرغبة"
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-bold text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                {/* خانة النص وسط الصفحة */}
                <div className="space-y-2">
                  <label className="text-xs font-black text-slate-700 dark:text-slate-300 block">
                    النص الذي يظهر وسط صفحة الطباعة:
                  </label>
                  <textarea
                    ref={bodyTextareaRef}
                    rows={6}
                    value={draft.bodyText}
                    onChange={e => updateDraft({ bodyText: e.target.value })}
                    placeholder="اكتب نص شهادة الحضور هنا..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-semibold leading-relaxed text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />

                  {/* أزرار إدراج المتغيرات التلقائية */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      اضغط لإدراج متغير تلقائي يتبدّل تلقائياً حسب المتسابق المختار:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {ATTENDANCE_PLACEHOLDERS.map(ph => (
                        <button
                          key={ph.token}
                          type="button"
                          onClick={() => handleInsertPlaceholder(ph.token)}
                          title={`مثال: ${ph.example}`}
                          className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-amber-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-black text-slate-700 dark:text-slate-200 transition cursor-pointer"
                        >
                          + {ph.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* حجم الخط والمحاذاة وتكييف المذكر/المؤنث */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="space-y-1.5">
                    <span className="text-xs font-black text-slate-700 dark:text-slate-300 block">
                      حجم خط النص:
                    </span>
                    <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                      {(
                        [
                          { id: 'sm', label: 'صغير' },
                          { id: 'md', label: 'متوسط' },
                          { id: 'lg', label: 'كبير' },
                        ] as { id: AttendanceFontSize; label: string }[]
                      ).map(opt => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateDraft({ bodyFontSize: opt.id })}
                          className={`py-1.5 rounded-md text-xs font-black transition cursor-pointer ${
                            (draft.bodyFontSize || 'md') === opt.id
                              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-xs font-black text-slate-700 dark:text-slate-300 block">
                      محاذاة النص:
                    </span>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                      {(
                        [
                          { id: 'center', label: 'توسيط', icon: AlignCenter },
                          { id: 'right', label: 'يمين رسمي', icon: AlignRight },
                        ] as { id: AttendanceTextAlign; label: string; icon: any }[]
                      ).map(opt => {
                        const Icon = opt.icon;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updateDraft({ bodyTextAlign: opt.id })}
                            className={`py-1.5 rounded-md text-xs font-black flex items-center justify-center gap-1 transition cursor-pointer ${
                              (draft.bodyTextAlign || 'center') === opt.id
                                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            <Icon size={13} />
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.autoGenderWording !== false}
                    onChange={e =>
                      updateDraft({ autoGenderWording: e.target.checked })
                    }
                    className="w-4 h-4 accent-emerald-700 rounded"
                  />
                  <span>
                    تكييف صيغة المذكر والمؤنث تلقائياً (الفاضل/الفاضلة، حضر/حضرت، له/لها) حسب بيانات المتسابق
                  </span>
                </label>
              </div>

              {/* ب. الختم والتوقيع واسم ووظيفة الموقع */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                  <h4 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <PenTool size={16} className="text-amber-600 dark:text-[#D4AF37]" />
                    <span>الاعتماد: اسم ووظيفة الموقّع، التوقيع، والختم</span>
                  </h4>
                </div>

                {/* خانة متعددة الأسطر لاسم ووظيفة الموقع */}
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-slate-700 dark:text-slate-300 block">
                    اسم ووظيفة الموقّع (تقبل أكثر من سطر):
                  </label>
                  <textarea
                    rows={3}
                    value={draft.signatoryText}
                    onChange={e => updateDraft({ signatoryText: e.target.value })}
                    placeholder={'الاسم الكامل للموقّع\nالمسمى الوظيفي\nالجهة / اللجنة'}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-bold leading-relaxed text-slate-900 dark:text-white"
                  />
                </div>

                {/* خيار إزالة الخلفية البيضاء عند الرفع */}
                <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={removeWhiteBgOnUpload}
                    onChange={e => setRemoveWhiteBgOnUpload(e.target.checked)}
                    className="w-4 h-4 accent-emerald-700 rounded"
                  />
                  <span>
                    إزالة الخلفية البيضاء تلقائياً عند رفع صورة الختم أو التوقيع (مثالي للصور الملتقطة بالهاتف)
                  </span>
                </label>

                <input
                  ref={stampInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={e => handleUploadImage(e, 'stamp')}
                />
                <input
                  ref={signatureInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={e => handleUploadImage(e, 'signature')}
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* بطاقة الختم */}
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                        <Stamp size={15} className="text-indigo-600 dark:text-indigo-400" />
                        <span>صورة الختم (اختياري)</span>
                      </span>
                      {draft.stampImage && (
                        <button
                          type="button"
                          onClick={() => updateDraft({ stampImage: null })}
                          className="text-rose-600 hover:text-rose-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 size={13} />
                          <span>إزالة</span>
                        </button>
                      )}
                    </div>

                    <div className="h-24 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center p-2 overflow-hidden">
                      {draft.stampImage ? (
                        <img
                          src={draft.stampImage}
                          alt="معاينة الختم"
                          referrerPolicy="no-referrer"
                          className="max-h-20 max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                          <ImageIcon size={15} />
                          <span>لم يُرفق ختم بعد</span>
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={isProcessingImage === 'stamp'}
                      onClick={() => stampInputRef.current?.click()}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#09152C] hover:bg-[#132A52] text-[#F5E7B2] text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      <Upload size={14} />
                      <span>
                        {isProcessingImage === 'stamp'
                          ? 'جارِ المعالجة...'
                          : draft.stampImage
                          ? 'تغيير صورة الختم'
                          : 'إرفاق الختم'}
                      </span>
                    </button>

                    {draft.stampImage && (
                      <div className="grid grid-cols-3 gap-1 pt-1">
                        {(
                          [
                            { id: 'sm', label: 'صغير' },
                            { id: 'md', label: 'متوسط' },
                            { id: 'lg', label: 'كبير' },
                          ] as { id: AttendanceStampSize; label: string }[]
                        ).map(s => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => updateDraft({ stampSize: s.id })}
                            className={`py-1 rounded-md text-[11px] font-black border cursor-pointer ${
                              (draft.stampSize || 'md') === s.id
                                ? 'bg-indigo-700 text-white border-indigo-700'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {s.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* بطاقة التوقيع */}
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                        <PenTool size={15} className="text-emerald-700 dark:text-emerald-400" />
                        <span>صورة التوقيع (اختياري)</span>
                      </span>
                      {draft.signatureImage && (
                        <button
                          type="button"
                          onClick={() => updateDraft({ signatureImage: null })}
                          className="text-rose-600 hover:text-rose-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 size={13} />
                          <span>إزالة</span>
                        </button>
                      )}
                    </div>

                    <div className="h-24 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center p-2 overflow-hidden">
                      {draft.signatureImage ? (
                        <img
                          src={draft.signatureImage}
                          alt="معاينة التوقيع"
                          referrerPolicy="no-referrer"
                          className="max-h-20 max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                          <ImageIcon size={15} />
                          <span>لم يُرفق توقيع بعد</span>
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={isProcessingImage === 'signature'}
                      onClick={() => signatureInputRef.current?.click()}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      <Upload size={14} />
                      <span>
                        {isProcessingImage === 'signature'
                          ? 'جارِ المعالجة...'
                          : draft.signatureImage
                          ? 'تغيير صورة التوقيع'
                          : 'إرفاق التوقيع'}
                      </span>
                    </button>

                    {draft.signatureImage && (
                      <div className="grid grid-cols-3 gap-1 pt-1">
                        {(
                          [
                            { id: 'sm', label: 'صغير' },
                            { id: 'md', label: 'متوسط' },
                            { id: 'lg', label: 'كبير' },
                          ] as { id: AttendanceStampSize; label: string }[]
                        ).map(s => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => updateDraft({ signatureSize: s.id })}
                            className={`py-1 rounded-md text-[11px] font-black border cursor-pointer ${
                              (draft.signatureSize || 'md') === s.id
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {s.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* ج. التأريخ التلقائي (الهجري وأسفل منه الميلادي) + خيارات الطباعة */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                  <h4 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <Calendar size={16} className="text-amber-600 dark:text-[#D4AF37] shrink-0" />
                    <span>التأريخ التلقائي وخيارات الإخراج (A4)</span>
                  </h4>
                  <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums text-right sm:text-left">
                    <div>{liveDatesPreview.hijri}</div>
                    <div>{liveDatesPreview.gregorian}</div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <span className="text-xs font-black text-slate-700 dark:text-slate-300 block">
                    مصدر التاريخ (يُطبع الهجري وأسفل منه الميلادي تلقائياً):
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'today', label: 'تاريخ اليوم تلقائياً' },
                        { id: 'evaluation', label: 'تاريخ تقييم المتسابق' },
                        { id: 'custom', label: 'تاريخ محدد' },
                      ] as { id: AttendanceDateSource; label: string }[]
                    ).map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateDraft({ dateSource: opt.id })}
                        className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-black transition cursor-pointer text-center ${
                          (draft.dateSource || 'today') === opt.id
                            ? 'bg-[#09152C] text-[#F5E7B2] border-[#D4AF37]'
                            : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {draft.dateSource === 'custom' && (
                    <input
                      type="date"
                      value={draft.customDateIso || ''}
                      onChange={e =>
                        updateDraft({ customDateIso: e.target.value })
                      }
                      className="w-full sm:w-auto min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-bold text-slate-900 dark:text-white"
                    />
                  )}

                  {/* تعديل فرق اليوم الهجري */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-400">
                      ضبط فرق التاريخ الهجري (لمطابقة الرؤية الشرعية):
                    </span>
                    <div className="grid grid-cols-3 sm:flex items-center gap-1.5 w-full sm:w-auto">
                      {[-1, 0, 1].map(offset => (
                        <button
                          key={offset}
                          type="button"
                          onClick={() => updateDraft({ hijriOffsetDays: offset })}
                          className={`min-h-[36px] px-2.5 py-1.5 rounded-lg border text-xs font-black cursor-pointer tabular-nums ${
                            (draft.hijriOffsetDays || 0) === offset
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {offset === 0
                            ? 'تلقائي (0)'
                            : offset > 0
                            ? '+1 يوم'
                            : '-1 يوم'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* نمط الإطار وخيارات الإظهار */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="space-y-1.5">
                    <span className="text-xs font-black text-slate-700 dark:text-slate-300 block">
                      نمط تصميم ورقة A4:
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: 'royal', label: 'ملكي ملون' },
                          { id: 'classic_bw', label: 'أبيض وأسود' },
                        ] as { id: AttendanceBorderStyle; label: string }[]
                      ).map(opt => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateDraft({ borderStyle: opt.id })}
                          className={`min-h-[36px] px-2 py-1.5 rounded-lg border text-xs font-black cursor-pointer ${
                            (draft.borderStyle || 'royal') === opt.id
                              ? 'bg-[#09152C] text-[#F5E7B2] border-[#D4AF37]'
                              : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-black text-slate-700 dark:text-slate-300 block">
                      تذييل أسفل الورقة (اختياري):
                    </label>
                    <input
                      type="text"
                      value={draft.footerNote || ''}
                      onChange={e => updateDraft({ footerNote: e.target.value })}
                      placeholder="إدارة الأوقاف والشؤون الدينية بمحافظة الظاهرة"
                      className="w-full min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.showParticipantInfoBar !== false}
                      onChange={e =>
                        updateDraft({ showParticipantInfoBar: e.target.checked })
                      }
                      className="w-4 h-4 accent-emerald-700 rounded"
                    />
                    <span>إظهار شريط بيانات المتسابق المختصر (المستوى / اللجنة / الولاية / الرقم المدني)</span>
                  </label>

                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.showReferenceNumber)}
                        onChange={e =>
                          updateDraft({ showReferenceNumber: e.target.checked })
                        }
                        className="w-4 h-4 accent-emerald-700 rounded"
                      />
                      <span>إظهار رقم مرجعي تلقائي للإفادة</span>
                    </label>
                    {draft.showReferenceNumber && (
                      <input
                        type="text"
                        value={draft.referencePrefix || ''}
                        onChange={e =>
                          updateDraft({ referencePrefix: e.target.value })
                        }
                        placeholder="بادئة الرقم (مثال: أ/ظ/1447/)"
                        className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono font-bold text-slate-800 dark:text-slate-200 w-full sm:w-48"
                      />
                    )}
                  </div>
                </div>

                {/* أزرار الحفظ والتصدير والاستيراد */}
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSaveSettings}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[#09152C] hover:bg-[#132A52] text-[#F5E7B2] font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Save size={15} className="shrink-0" />
                    <span>حفظ الإعدادات</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowImportModal(true)}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <FolderInput size={15} className="shrink-0" />
                    <span>استيراد من مسابقة أخرى</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      downloadAttendanceConfigJson(comp.name, draft);
                      showToast?.('تم تصدير ملف إعدادات الشهادة (.json) بنجاح.', 'success');
                    }}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white hover:bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <FileJson size={15} className="shrink-0" />
                    <span>تصدير كملف</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 3. تبويب مشاركة رابط طباعة الشهادات */}
          {subTab === 'share' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="space-y-1 min-w-0">
                  <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <Link2 size={17} className="text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span>رابط مشاركة طباعة شهادات الحضور</span>
                  </h4>
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-400 leading-relaxed">
                    أرسل هذا الرابط لأي شخص (مثل سكرتير القاعة أو منسق التسجيل أو ولي الأمر) ليتمكن من البحث عن أي متسابق ممن تم تقييمهم وطباعة شهادة الحضور أو تحميلها بصيغة PDF مباشرة دون الدخول إلى لوحة المشرف.
                  </p>
                </div>

                <span
                  className={`shrink-0 text-xs font-black whitespace-nowrap ${
                    draft.shareEnabled
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {draft.shareEnabled ? 'الحالة: مفعّل ✓' : 'الحالة: متوقف'}
                </span>
              </div>

              {/* تفعيل / إيقاف الرابط */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleToggleShareEnabled(true)}
                  className={`min-w-0 min-h-[44px] px-2.5 sm:px-3 py-2 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 transition cursor-pointer border-2 ${
                    draft.shareEnabled
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-500'
                  }`}
                >
                  <Power size={15} className="shrink-0" />
                  <span className="truncate">تفعيل الرابط</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleShareEnabled(false)}
                  className={`min-w-0 min-h-[44px] px-2.5 sm:px-3 py-2 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 transition cursor-pointer border-2 ${
                    !draft.shareEnabled
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-rose-400'
                  }`}
                >
                  <Power size={15} className="shrink-0" />
                  <span className="truncate">إيقاف الرابط</span>
                </button>
              </div>

              {/* خانة الرابط + زر النسخ */}
              <div className="flex flex-col sm:flex-row items-stretch gap-2">
                <input
                  type="text"
                  readOnly
                  dir="ltr"
                  value={publicShareUrl}
                  onFocus={e => e.currentTarget.select()}
                  className="w-full min-w-0 sm:flex-1 min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-950 font-mono text-[11px] sm:text-xs text-slate-700 dark:text-slate-200 select-all"
                />
                <button
                  type="button"
                  onClick={handleCopyShareLink}
                  className={`w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 transition cursor-pointer shrink-0 ${
                    copiedLink
                      ? 'bg-emerald-600 text-white'
                      : 'bg-[#09152C] hover:bg-[#132A52] text-[#F5E7B2]'
                  }`}
                >
                  {copiedLink ? <Check size={16} /> : <Copy size={16} />}
                  <span>{copiedLink ? 'تم النسخ!' : 'نسخ الرابط'}</span>
                </button>
              </div>

              {/* أزرار إرسال ومعاينة وتجديد الرابط */}
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2">
                <a
                  href={whatsappShareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    if (!draft.shareEnabled) handleToggleShareEnabled(true);
                  }}
                  className="min-w-0 min-h-[42px] px-2.5 sm:px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] sm:text-xs font-black flex items-center justify-center gap-1.5 transition"
                >
                  <Send size={14} className="shrink-0" />
                  <span className="truncate">إرسال واتساب</span>
                </a>

                <button
                  type="button"
                  onClick={() => {
                    if (hasUnsavedChanges) handleSaveSettings();
                    setShowPublicPreviewModal(true);
                  }}
                  className="min-w-0 min-h-[42px] px-2.5 sm:px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] sm:text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Eye size={14} className="shrink-0" />
                  <span className="truncate">معاينة الرابط</span>
                </button>

                <a
                  href={publicShareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    if (!draft.shareEnabled || hasUnsavedChanges) {
                      commitConfigToCloud({
                        ...draft,
                        shareEnabled: true,
                        shareToken,
                      });
                    }
                  }}
                  className="min-w-0 min-h-[42px] px-2.5 sm:px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 text-slate-800 dark:text-slate-200 text-[11px] sm:text-xs font-black flex items-center justify-center gap-1.5 transition"
                >
                  <ExternalLink size={14} className="shrink-0" />
                  <span className="truncate">فتح الرابط</span>
                </a>

                <button
                  type="button"
                  onClick={handleRegenerateShareToken}
                  className="min-w-0 min-h-[42px] px-2.5 sm:px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                  title="إنشاء رمز جديد وإلغاء صلاحية الرابط السابق"
                >
                  <RefreshCw size={14} className="shrink-0" />
                  <span className="truncate">تجديد الرابط</span>
                </button>
              </div>

              {/* صلاحيات مستخدم الرابط */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="text-xs font-black text-slate-800 dark:text-slate-200">
                  صلاحيات مستخدم الرابط (يبقى النص والختم والتوقيع محمياً للقراءة فقط):
                </div>
                <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.allowPublicCustomAddressee !== false}
                    onChange={e =>
                      commitConfigToCloud(
                        {
                          ...draft,
                          allowPublicCustomAddressee: e.target.checked,
                        },
                        'تم تحديث صلاحية تخصيص الجهة الموجّه إليها في الرابط.',
                        'info'
                      )
                    }
                    className="w-4 h-4 accent-emerald-700 rounded"
                  />
                  <span>
                    السماح بكتابة اسم الجهة الموجّه إليها (اسم المدرسة أو جهة العمل) قبل الطباعة
                  </span>
                </label>

                <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.allowPublicMultiPrint !== false}
                    onChange={e =>
                      commitConfigToCloud(
                        {
                          ...draft,
                          allowPublicMultiPrint: e.target.checked,
                        },
                        'تم تحديث صلاحية التحديد المتعدد في الرابط.',
                        'info'
                      )
                    }
                    className="w-4 h-4 accent-emerald-700 rounded"
                  />
                  <span>
                    السماح بتحديد وطباعة أكثر من متسابق دفعة واحدة عبر الرابط
                  </span>
                </label>
              </div>
            </div>
          )}
        </div>

        {/* العمود الأيسر على الحاسوب: المعاينة الحية لورقة A4 */}
        <div className="hidden lg:block lg:col-span-5 lg:sticky lg:top-20 min-w-0 space-y-3">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  معاينة حية مطابقة للطباعة (A4)
                </div>
                <div className="text-sm font-black text-slate-900 dark:text-white truncate">
                  {activePreviewEntry
                    ? activePreviewEntry.participant.name
                    : 'نموذج معاينة افتراضي'}
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {filteredEntries.length > 1 && (
                  <div className="flex items-center gap-0.5 ml-1">
                    <button
                      type="button"
                      onClick={() => {
                        const prevIdx =
                          currentPreviewIndex > 0
                            ? currentPreviewIndex - 1
                            : filteredEntries.length - 1;
                        setPreviewParticipantId(
                          Number(filteredEntries[prevIdx].participant.id)
                        );
                      }}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      title="المتسابق السابق"
                    >
                      <ChevronRight size={14} />
                    </button>
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums px-1">
                      {currentPreviewIndex >= 0 ? currentPreviewIndex + 1 : 1}/
                      {filteredEntries.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const nextIdx =
                          currentPreviewIndex >= 0 &&
                          currentPreviewIndex < filteredEntries.length - 1
                            ? currentPreviewIndex + 1
                            : 0;
                        setPreviewParticipantId(
                          Number(filteredEntries[nextIdx].participant.id)
                        );
                      }}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      title="المتسابق التالي"
                    >
                      <ChevronLeft size={14} />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setShowMobilePreview(true)}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  title="تكبير معاينة ورقة A4"
                >
                  <Maximize2 size={14} />
                </button>

                {activePreviewEntry && (
                  <>
                    <button
                      type="button"
                      disabled={isExportingPdf}
                      onClick={() => handlePrint(activePreviewEntry)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#09152C] hover:bg-[#132A52] text-[#F5E7B2] text-xs font-black flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Printer size={13} />
                      <span>طباعة</span>
                    </button>
                    <button
                      type="button"
                      disabled={isExportingPdf}
                      onClick={() => handleExportPdf(activePreviewEntry)}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Download size={13} />
                      <span>PDF</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-100/90 dark:bg-slate-950/70 overflow-hidden">
              <AttendanceCertificatePreview
                comp={comp}
                config={draft}
                entry={activePreviewEntry}
                customAddresseeOverride={activeAddresseeOverride}
              />
            </div>
          </div>
        </div>
      </div>

      {/* نافذة المعاينة الكاملة لورقة A4 (للهاتف وللتكبير على الحاسوب) */}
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
                    : 'نموذج معاينة افتراضي'}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {filteredEntries.length > 1 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const prevIdx =
                          currentPreviewIndex > 0
                            ? currentPreviewIndex - 1
                            : filteredEntries.length - 1;
                        setPreviewParticipantId(
                          Number(filteredEntries[prevIdx].participant.id)
                        );
                      }}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      title="المتسابق السابق"
                    >
                      <ChevronRight size={15} />
                    </button>
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums px-1">
                      {currentPreviewIndex >= 0 ? currentPreviewIndex + 1 : 1}/
                      {filteredEntries.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const nextIdx =
                          currentPreviewIndex >= 0 &&
                          currentPreviewIndex < filteredEntries.length - 1
                            ? currentPreviewIndex + 1
                            : 0;
                        setPreviewParticipantId(
                          Number(filteredEntries[nextIdx].participant.id)
                        );
                      }}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      title="المتسابق التالي"
                    >
                      <ChevronLeft size={15} />
                    </button>
                  </div>
                )}

                {activePreviewEntry && (
                  <>
                    <button
                      type="button"
                      disabled={isExportingPdf}
                      onClick={() => handlePrint(activePreviewEntry)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#09152C] hover:bg-[#132A52] text-[#F5E7B2] text-xs font-black flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Printer size={14} />
                      <span>طباعة</span>
                    </button>
                    <button
                      type="button"
                      disabled={isExportingPdf}
                      onClick={() => handleExportPdf(activePreviewEntry)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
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
                  config={draft}
                  entry={activePreviewEntry}
                  customAddresseeOverride={activeAddresseeOverride}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* نافذة استيراد إعدادات شهادة الحضور من مسابقة أخرى أو من ملف JSON */}
      {showImportModal && (
        <div
          className="fixed inset-0 z-[9995] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowImportModal(false)}
        >
          <div
            dir="rtl"
            onClick={e => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                <FolderInput size={18} className="text-indigo-600 dark:text-indigo-400" />
                <span>استيراد إعدادات شهادة الحضور</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <p className="text-xs font-medium text-slate-600 dark:text-slate-400 leading-relaxed">
                يمكنك استيراد النص، عنوان الشهادة، اسم ووظيفة الموقّع، الختم، التوقيع، وخيارات التاريخ من أي مسابقة أخرى أو من ملف إعدادات محفوظ (.json).
              </p>

              {/* استيراد من مسابقة أخرى */}
              <div className="space-y-2">
                <div className="text-xs font-black text-slate-800 dark:text-slate-200">
                  الاستيراد من مسابقة أخرى:
                </div>
                {otherCompetitions.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs font-bold text-slate-500 dark:text-slate-400">
                    لا توجد مسابقات أخرى حالياً في النظام.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    {otherCompetitions.map(other => {
                      const hasCfg = Boolean(other.attendanceCertificate);
                      const hasStamp = Boolean(other.attendanceCertificate?.stampImage);
                      const hasSig = Boolean(other.attendanceCertificate?.signatureImage);
                      return (
                        <div
                          key={other.id}
                          className="p-3 flex items-center justify-between gap-3 bg-white dark:bg-slate-900"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-black text-slate-900 dark:text-white truncate">
                              {other.name}
                            </div>
                            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5 mt-0.5">
                              <span>
                                {hasCfg ? 'تحتوي على إعدادات محفوظة' : 'الإعدادات الافتراضية'}
                              </span>
                              {hasStamp && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                                    ختم مرفق
                                  </span>
                                </>
                              )}
                              {hasSig && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                                    توقيع مرفق
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleImportFromCompetition(other)}
                            className="px-3.5 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-black shrink-0 cursor-pointer"
                          >
                            استيراد
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* استيراد من ملف JSON */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <input
                  ref={jsonImportInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={handleImportJsonFile}
                />
                <span className="text-xs font-bold text-slate-600 dark:text-slate-400">
                  أو استورد من ملف إعدادات (.json):
                </span>
                <button
                  type="button"
                  onClick={() => jsonImportInputRef.current?.click()}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-black flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload size={14} />
                  <span>اختيار ملف JSON</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* نافذة معاينة صفحة الرابط العام للمشرف */}
      {showPublicPreviewModal && (
        <div className="fixed inset-0 z-[9996] bg-white dark:bg-[#070E1C] overflow-y-auto">
          <AttendanceCertificatePublicPage
            competitionId={comp.id}
            certToken={shareToken}
            competitions={allCompetitions}
            isLoadingFirebase={false}
            darkMode={darkMode}
            onToggleDarkMode={onToggleDarkMode}
            showToast={showToast}
            isPreviewMode={true}
            onExitPreview={() => setShowPublicPreviewModal(false)}
          />
        </div>
      )}
    </div>
  );
};

export default AttendanceCertificateTab;
