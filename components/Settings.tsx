import React, { useState, useRef, useContext } from 'react';
import { AppContext } from '../App';
import { DEFAULT_APP_NAME } from '../constants';
import { Logo } from './Logo';
import { MobileInstallModal } from './MobileInstallModal';
import ConfirmDeleteModal from './ConfirmDeleteModal';
import DeletedCompetitionsRestoreModal from './competition/DeletedCompetitionsRestoreModal';
import { usePWAInstall } from '../utils/usePWAInstall';
import type { Competition, FullBackupData } from '../types';
import {
  flushPendingEvaluationsToCloud,
  getDb,
  getPendingCloudEvaluations,
  persistCompetitionsDirectlyToCloud,
  reconnectFirebaseCloud,
  sanitizeForFirebase,
} from '../utils/firebase';
import {
  exportFullBackupToStyledExcel,
  importFullBackupFromExcel,
} from '../utils/backupExcelExport';
import {
  validateAndNormalizeBackupPayload,
  computeBackupSummary,
  type BackupValidationSummary,
} from '../utils/backupExcelImport';
import {
  Cloud,
  RefreshCw,
  Upload,
  Download,
  FileSpreadsheet,
  Trash2,
  History,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';

export const Settings: React.FC = () => {
  const context = useContext(AppContext);
  if (!context) return null;

  const {
    appName,
    setAppName,
    customLogo,
    setCustomLogo,
    competitions,
    updateCompetitions,
    globalEvaluators,
    updateGlobalEvaluators,
    users,
    importFullBackup,
    supervisorPassword,
    setSupervisorPassword,
    deleteAllData,
    firebaseConnectionStatus,
    cloudConnectionIssue,
    activeCompetitionId,
    darkMode,
  } = context;

  const [nameInput, setNameInput] = useState(appName || DEFAULT_APP_NAME);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [showRestoreArchiveModal, setShowRestoreArchiveModal] = useState(false);
  const [isUploadingToNewDb, setIsUploadingToNewDb] = useState(false);
  const [isSyncingNow, setIsSyncingNow] = useState(false);
  const [isImportingExcel, setIsImportingExcel] = useState(false);
  const [pendingBackupImport, setPendingBackupImport] = useState<{
    fileName: string;
    format: 'JSON' | 'Excel (XLSX)';
    data: FullBackupData;
    summary: BackupValidationSummary;
    pendingOfflineEvalsCount: number;
  } | null>(null);
  const [pendingEvalStrategy, setPendingEvalStrategy] = useState<
    'keep_newer' | 'keep_all' | 'clear_all'
  >('keep_newer');
  const [isApplyingBackup, setIsApplyingBackup] = useState(false);

  const logoInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const excelBackupInputRef = useRef<HTMLInputElement>(null);
  const { isInstallable, isInstalled, install } = usePWAInstall();

  const showFeedback = (type: 'success' | 'error', text: string) => {
    setStatusMsg({ type, text });
    setTimeout(() => setStatusMsg(null), 6000);
  };

  const handleSyncNowClick = async () => {
    setIsSyncingNow(true);
    try {
      reconnectFirebaseCloud();
      await flushPendingEvaluationsToCloud().catch(() => {});
      showFeedback('success', 'تم تحديث الاتصال ومزامنة البيانات السحابية بنجاح.');
    } finally {
      setIsSyncingNow(false);
    }
  };

  const handleUploadCurrentDataToCloud = async () => {
    setIsUploadingToNewDb(true);
    try {
      const db = getDb();
      if (competitions.length > 0) {
        const res = await persistCompetitionsDirectlyToCloud(competitions);
        if (!res.ok) {
          showFeedback('error', res.error || 'تعذر رفع المسابقات إلى السحابة.');
          return;
        }
      }
      if (db) {
        await db.ref('data/users').set(sanitizeForFirebase(users));
        if (globalEvaluators.length > 0) {
          await db.ref('data/globalEvaluators').set(sanitizeForFirebase(globalEvaluators));
        }
        await db.ref('config').set(
          sanitizeForFirebase({
            appName: appName || DEFAULT_APP_NAME,
            customLogo: customLogo || null,
            supervisorPassword: supervisorPassword || '123',
          })
        );
      }
      showFeedback(
        'success',
        `تم رفع جميع البيانات (${competitions.length} مسابقة) إلى قاعدة البيانات المرتبطة بنجاح!`
      );
    } catch (err: any) {
      showFeedback('error', String(err?.message || err || 'تعذر رفع البيانات إلى السحابة.'));
    } finally {
      setIsUploadingToNewDb(false);
    }
  };

  const handleRestoreCompetitionFromArchive = (restoredComp: Competition) => {
    const hasSameId = competitions.some(c => String(c.id) === String(restoredComp.id));
    const hasAnotherActive = competitions.some(c => c.isActive);
    const compToInsert: Competition = hasSameId
      ? {
          ...restoredComp,
          id: String(Date.now()),
          name: `${restoredComp.name} (مستعادة)`,
          isActive: hasAnotherActive ? false : Boolean(restoredComp.isActive),
        }
      : {
          ...restoredComp,
          isActive: hasAnotherActive ? false : Boolean(restoredComp.isActive),
        };

    updateCompetitions([compToInsert, ...competitions]);
    showFeedback('success', `تمت استعادة مسابقة «${compToInsert.name}» بنجاح بجميع بياناتها`);
  };

  const handleSaveAppName = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameInput.trim() || DEFAULT_APP_NAME;
    setAppName(trimmed);
    setNameInput(trimmed);
    showFeedback('success', 'تم حفظ اسم المسابقة بنجاح');
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 2 * 1024 * 1024) {
      showFeedback('error', 'حجم الصورة كبير جداً. يرجى اختيار شعار بحجم أقل من 2 ميجابايت.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCustomLogo(reader.result);
        showFeedback('success', 'تم تحديث شعار البرنامج وأيقونة التطبيق بنجاح');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleResetLogo = () => {
    setCustomLogo(null);
    if (logoInputRef.current) logoInputRef.current.value = '';
    showFeedback('success', 'تمت استعادة الشعار الافتراضي للمسابقات القرآنية');
  };

  const readSetupPdfColumns = (): Record<string, any> | undefined => {
    try {
      const rawPdfCols = localStorage.getItem('competitionSetupPdfVisibleColumns_v1');
      if (rawPdfCols) return JSON.parse(rawPdfCols);
    } catch {
      // ignore storage error
    }
    return undefined;
  };

  const handleExportBackup = () => {
    const setupPdfColumns = readSetupPdfColumns();

    // ضمان تضمين جميع التفاصيل بالكامل (المستويات، رؤساء المستويات، اللجان، المقيمين، كلمات المرور، المشاركين، التقييمات، لوحة المتابعة، المقاطع اليدوية، والأخطاء)
    const fullCompetitions = (competitions || []).map(comp => ({
      ...comp,
      evaluatorPasswordMode:
        comp.evaluatorPasswordMode === 'individual' ? 'individual' : 'shared',
      sharedEvaluatorPassword:
        String(comp.sharedEvaluatorPassword ?? '').trim() || '1234',
      levels: (comp.levels || []).map(lvl => ({
        ...lvl,
        headEvaluatorId:
          lvl.headEvaluatorId && Number(lvl.headEvaluatorId) > 0
            ? Number(lvl.headEvaluatorId)
            : undefined,
        committees: Array.isArray(lvl.committees)
          ? lvl.committees.map(c => ({
              id: Number(c.id),
              name: String(c.name || ''),
              evaluatorIds: (c.evaluatorIds || []).map(Number),
              headEvaluatorId:
                c.headEvaluatorId && Number(c.headEvaluatorId) > 0
                  ? Number(c.headEvaluatorId)
                  : undefined,
            }))
          : undefined,
        errors: Array.isArray(lvl.errors) ? lvl.errors : [],
        errorCategories: Array.isArray(lvl.errorCategories) ? lvl.errorCategories : [],
      })),
      evaluators: (comp.evaluators || []).map(ev => ({
        ...ev,
        id: Number(ev.id),
        levelIds: (ev.levelIds || []).map(Number),
        allowedEditLevelIds: Array.isArray(ev.allowedEditLevelIds)
          ? ev.allowedEditLevelIds.map(Number)
          : [],
      })),
      participants: (comp.participants || []).map(p => ({
        ...p,
        id: Number(p.id),
        levelId: Number(p.levelId),
        committeeId:
          p.committeeId !== undefined && p.committeeId !== null
            ? Number(p.committeeId)
            : undefined,
      })),
      evaluations: (comp.evaluations || []).map(ev => ({
        ...ev,
        segments: Array.isArray(ev.segments) ? ev.segments : [],
      })),
      errors: Array.isArray(comp.errors) ? comp.errors : [],
      errorCategories: Array.isArray(comp.errorCategories) ? comp.errorCategories : [],
      manualPassages: Array.isArray(comp.manualPassages) ? comp.manualPassages : [],
      liveShare: comp.liveShare ? { ...comp.liveShare } : undefined,
    }));

    const totalLevels = fullCompetitions.reduce((s, c) => s + (c.levels?.length || 0), 0);
    const totalCommittees = fullCompetitions.reduce(
      (s, c) =>
        s +
        (c.levels || []).reduce(
          (ls, l) => ls + (Array.isArray(l.committees) ? l.committees.length : 0),
          0
        ),
      0
    );
    const totalLevelHeads = fullCompetitions.reduce(
      (s, c) =>
        s + (c.levels || []).filter(l => Boolean(l.headEvaluatorId)).length,
      0
    );
    const totalCommitteeHeads = fullCompetitions.reduce(
      (s, c) =>
        s +
        (c.levels || []).reduce(
          (ls, l) =>
            ls +
            (Array.isArray(l.committees)
              ? l.committees.filter(cm => Boolean(cm.headEvaluatorId)).length
              : 0),
          0
        ),
      0
    );
    const totalParticipants = fullCompetitions.reduce(
      (s, c) => s + (c.participants?.length || 0),
      0
    );
    const totalEvaluations = fullCompetitions.reduce(
      (s, c) => s + (c.evaluations?.length || 0),
      0
    );

    const backupData = {
      version: '3.0-competitions-complete',
      exportedAt: new Date().toISOString(),
      appName,
      customLogo,
      supervisorPassword,
      activeCompetitionId,
      darkMode,
      setupPdfColumns,
      backupSummary: {
        competitionsCount: fullCompetitions.length,
        levelsCount: totalLevels,
        committeesCount: totalCommittees,
        levelHeadsCount: totalLevelHeads,
        committeeHeadsCount: totalCommitteeHeads,
        globalEvaluatorsCount: (globalEvaluators || []).length,
        participantsCount: totalParticipants,
        evaluationsCount: totalEvaluations,
      },
      competitions: fullCompetitions,
      globalEvaluators,
      users,
    };

    const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStr = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `نسخة_احتياطية_شاملة_المسابقات_واللجان_${dateStr}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showFeedback(
      'success',
      `تم تصدير النسخة الاحتياطية الشاملة بالكامل (${fullCompetitions.length} مسابقة، ${totalLevels} مستوى، ${totalCommittees} لجنة، ${totalLevelHeads} رئيس مستوى، ${totalParticipants} متسابق، ${totalEvaluations} تقييم، مع كلمات المرور وروابط المتابعة والإعدادات).`
    );
  };

  const handleExportExcelBackup = () => {
    try {
      const setupPdfColumns = readSetupPdfColumns();
      const summary = exportFullBackupToStyledExcel({
        appName: appName || DEFAULT_APP_NAME,
        activeCompetitionId: activeCompetitionId ?? null,
        competitions: competitions || [],
        globalEvaluators: globalEvaluators || [],
        users: users || [],
        customLogo: customLogo,
        supervisorPassword: supervisorPassword,
        setupPdfColumns: setupPdfColumns,
        darkMode: darkMode,
      });
      showFeedback(
        'success',
        `تم تصدير النسخة الاحتياطية المنسقة بصيغة Excel (${summary.competitionsCount} مسابقة، ${summary.levelsCount} مستوى، ${summary.committeesCount} لجنة، ${summary.participantsCount} متسابق، ${summary.evaluationsCount} تقييم).`
      );
    } catch (err: any) {
      showFeedback(
        'error',
        `تعذر تصدير ملف الإكسل: ${String(err?.message || err || 'خطأ غير متوقع')}`
      );
    }
  };

  const openBackupConfirmation = (
    fileName: string,
    format: 'JSON' | 'Excel (XLSX)',
    rawParsed: FullBackupData
  ) => {
    const normalized: FullBackupData = {
      ...rawParsed,
      users:
        Array.isArray(rawParsed.users) && rawParsed.users.length > 0 ? rawParsed.users : users,
      globalEvaluators: Array.isArray(rawParsed.globalEvaluators)
        ? rawParsed.globalEvaluators
        : [],
      customLogo:
        rawParsed.version === '3.0-excel-restored'
          ? customLogo
          : rawParsed.customLogo !== undefined
          ? rawParsed.customLogo
          : customLogo,
      supervisorPassword: rawParsed.supervisorPassword || supervisorPassword,
      appName: rawParsed.appName || appName,
      activeCompetitionId:
        rawParsed.activeCompetitionId !== undefined
          ? rawParsed.activeCompetitionId
          : activeCompetitionId,
      setupPdfColumns:
        rawParsed.setupPdfColumns && typeof rawParsed.setupPdfColumns === 'object'
          ? rawParsed.setupPdfColumns
          : undefined,
      darkMode: typeof rawParsed.darkMode === 'boolean' ? rawParsed.darkMode : undefined,
    };

    const summary = computeBackupSummary(normalized);
    const pendingOfflineEvalsCount = getPendingCloudEvaluations().length;
    setPendingEvalStrategy(rawParsed.exportedAt ? 'keep_newer' : 'keep_all');
    setPendingBackupImport({
      fileName,
      format,
      data: normalized,
      summary,
      pendingOfflineEvalsCount,
    });
  };

  const handleConfirmBackupRestore = async () => {
    if (!pendingBackupImport || isApplyingBackup) return;
    setIsApplyingBackup(true);
    try {
      const result = await importFullBackup(pendingBackupImport.data, {
        pendingEvalStrategy,
      });
      if (!result.ok) {
        showFeedback(
          'error',
          `تعذر إتمام الاستعادة السحابية: ${result.error || 'يرجى التحقق من الاتصال بالإنترنت وإعادة المحاولة.'}`
        );
        return;
      }

      const s = pendingBackupImport.summary;
      const clearedNote =
        result.clearedPendingCount && result.clearedPendingCount > 0
          ? ` (تم تنظيف ${result.clearedPendingCount} تقييم معلق أقدم من تاريخ النسخة).`
          : '';
      showFeedback(
        'success',
        `تمت استعادة النسخة الاحتياطية وحفظها في السحابة بنجاح (${s.competitionsCount} مسابقة، ${s.levelsCount} مستوى، ${s.committeesCount} لجنة، ${s.participantsCount} متسابق، ${s.evaluationsCount} تقييم)${clearedNote}`
      );
      setPendingBackupImport(null);
    } catch (err: any) {
      showFeedback(
        'error',
        `حدث خطأ أثناء استعادة النسخة الاحتياطية: ${String(err?.message || err || 'خطأ غير متوقع')}`
      );
    } finally {
      setIsApplyingBackup(false);
    }
  };

  const handleImportBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.name.toLowerCase().endsWith('.xlsx') || file.name.toLowerCase().endsWith('.xls')) {
      handleImportExcelBackup(e);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const rawParsed = JSON.parse(String(reader.result));
        const validated = validateAndNormalizeBackupPayload(rawParsed);
        openBackupConfirmation(file.name, 'JSON', validated);
      } catch (err: any) {
        showFeedback(
          'error',
          `ملف النسخة الاحتياطية غير صالح: ${String(err?.message || err || 'تعذر قراءة الملف')}`
        );
      }
    };
    reader.onerror = () => {
      showFeedback('error', 'تعذر قراءة ملف النسخة الاحتياطية من الجهاز.');
    };
    reader.readAsText(file);
    if (backupInputRef.current) backupInputRef.current.value = '';
  };

  const handleImportExcelBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.name.toLowerCase().endsWith('.json')) {
      handleImportBackup(e);
      return;
    }

    try {
      setIsImportingExcel(true);
      const parsed = await importFullBackupFromExcel(file);
      const validated = validateAndNormalizeBackupPayload(parsed);
      openBackupConfirmation(file.name, 'Excel (XLSX)', validated);
    } catch (err: any) {
      showFeedback(
        'error',
        `تعذر استيراد ملف الإكسل: ${String(err?.message || err || 'ملف غير صالح')}`
      );
    } finally {
      setIsImportingExcel(false);
      if (excelBackupInputRef.current) excelBackupInputRef.current.value = '';
    }
  };

  const isConnected = firebaseConnectionStatus === 'connected';

  return (
    <div className="space-y-4 sm:space-y-6 max-w-4xl mx-auto">
      {statusMsg && (
        <div
          className={`p-3.5 sm:p-4 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-between gap-2 shadow-sm border ${
            statusMsg.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800'
              : 'bg-red-50 dark:bg-red-950/60 text-red-800 dark:text-red-200 border-red-200 dark:border-red-800'
          }`}
        >
          <span>{statusMsg.text}</span>
          <button onClick={() => setStatusMsg(null)} className="text-xs underline px-2 py-1 shrink-0">
            إغلاق
          </button>
        </div>
      )}

      {/* ==================== بطاقة حالة الاتصال والمزامنة السحابية ==================== */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-md border-2 border-emerald-200/80 dark:border-emerald-900/50 overflow-hidden">
        <div className="bg-gradient-to-l from-[#09152C] via-[#132A52] to-[#09152C] text-white p-4 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center shrink-0">
                <Cloud className="w-6 h-6 text-[#F5D77F]" />
              </div>
              <div>
                <h2 className="text-base sm:text-xl font-black text-[#F5D77F]">
                  حالة الاتصال والمزامنة السحابية
                </h2>
                <p className="text-xs sm:text-sm text-blue-100/90 mt-1 leading-relaxed">
                  {firebaseConnectionStatus === 'offline' || cloudConnectionIssue === 'offline'
                    ? 'لا يوجد اتصال بالإنترنت حالياً على هذا الجهاز — يتم حفظ التقييمات تلقائياً وستُرفع فور عودة الشبكة.'
                    : 'تتم مزامنة المسابقات والتقييمات تلقائياً وفورياً بين المشرف وجميع المقيمين مع التبديل والحفظ التلقائي بدون تدخل.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 sm:pt-0">
              <span
                className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-black inline-flex items-center gap-2 shadow-sm ${
                  isConnected
                    ? 'bg-emerald-500/25 text-emerald-100 border border-emerald-400/50'
                    : firebaseConnectionStatus === 'offline' || cloudConnectionIssue === 'offline'
                    ? 'bg-slate-500/30 text-slate-100 border border-slate-400/40'
                    : 'bg-amber-500/25 text-amber-200 border border-amber-400/50'
                }`}
              >
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    isConnected
                      ? 'bg-emerald-400 shadow-sm shadow-emerald-400 animate-pulse'
                      : firebaseConnectionStatus === 'offline' || cloudConnectionIssue === 'offline'
                      ? 'bg-slate-300'
                      : 'bg-amber-400 animate-bounce'
                  }`}
                />
                <span>
                  {isConnected
                    ? 'متصل (Realtime)'
                    : firebaseConnectionStatus === 'offline' || cloudConnectionIssue === 'offline'
                    ? 'محفوظ محلياً مؤقتاً'
                    : 'جاري المزامنة...'}
                </span>
              </span>

              <button
                type="button"
                disabled={isSyncingNow}
                onClick={handleSyncNowClick}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-50 text-white border border-white/20 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
              >
                <RefreshCw size={14} className={isSyncingNow ? 'animate-spin' : ''} />
                <span>{isSyncingNow ? 'جاري المزامنة...' : 'إعادة المزامنة الآن'}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="p-4 sm:p-5 bg-slate-50/70 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-600 dark:text-slate-400 font-bold leading-relaxed">
            السحابة هي المرجع الوحيد المعتمد للبيانات. لا يتم سحب أي نسخ احتياطية من الهاتف تلقائياً، وتُحفظ فقط التقييمات التي تتم أثناء انقطاع الإنترنت لرفعها فور عودة الشبكة.
          </p>
          <button
            type="button"
            disabled={isUploadingToNewDb}
            onClick={handleUploadCurrentDataToCloud}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition shadow-sm"
          >
            <Upload size={14} />
            <span>{isUploadingToNewDb ? 'جاري الرفع...' : 'مزامنة ورفع البيانات الحالية'}</span>
          </button>
        </div>
      </div>

      {/* تثبيت التطبيق على الهواتف */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-emerald-100 dark:border-slate-800 p-4 sm:p-6 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <Logo size="md" className="shrink-0" />
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-emerald-950 dark:text-amber-400">
              أيقونة تثبيت التطبيق على الهاتف (PWA)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
              تم تجهيز أيقونة المسابقات القرآنية بأحجام قياسية لجميع الهواتف (آيفون وأندرويد)
            </p>
          </div>
        </div>
        <div className="flex flex-col xs:flex-row items-stretch sm:items-center gap-2 shrink-0">
          {isInstallable && !isInstalled && (
            <button
              type="button"
              onClick={async () => {
                await install();
              }}
              className="w-full sm:w-auto min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs sm:text-sm transition active:scale-95 shadow-sm flex items-center justify-center cursor-pointer"
            >
              تثبيت مباشر الآن
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowInstallModal(true)}
            className="w-full sm:w-auto min-h-[44px] px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-slate-800 hover:bg-amber-100 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-slate-700 font-bold text-xs sm:text-sm transition active:scale-95 flex items-center justify-center cursor-pointer"
          >
            دليل التثبيت على الجوال
          </button>
        </div>
      </div>

      {/* النسخ الاحتياطي وإدارة البيانات */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-emerald-100 dark:border-slate-800 p-4 sm:p-6">
        <h3 className="text-sm sm:text-base font-extrabold text-emerald-950 dark:text-amber-400 mb-1">
          النسخ الاحتياطي وإدارة بيانات المسابقات
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 leading-relaxed">
          حفظ نسخة احتياطية شاملة تتضمن جميع المسابقات، المستويات، رؤساء المستويات، توزيع اللجان، المقيمين وكلمات المرور، المتسابقين، التقييمات والنتائج، المقاطع اليدوية، إعدادات لوحة المتابعة المباشرة، وإعدادات الأعمدة والشعار أو استعادتها بالكامل.
        </p>

        <div className="flex flex-col sm:flex-row flex-wrap gap-2.5">
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleExportBackup}
              className="min-h-[46px] px-3.5 sm:px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs sm:text-sm transition active:scale-95 shadow-sm flex items-center justify-center gap-1.5 cursor-pointer"
              title="تصدير نسخة احتياطية كاملة بصيغة JSON"
            >
              <Download size={16} />
              <span>تصدير نسخة (JSON)</span>
            </button>

            <button
              type="button"
              onClick={handleExportExcelBackup}
              className="min-h-[46px] px-3.5 sm:px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs sm:text-sm transition active:scale-95 shadow-sm flex items-center justify-center gap-1.5 cursor-pointer"
              title="تصدير نسخة احتياطية منسقة بالألوان واللجان بصيغة Excel (XLSX)"
            >
              <FileSpreadsheet size={16} />
              <span>تصدير نسخة (XLSX منسق)</span>
            </button>

            <input
              ref={backupInputRef}
              type="file"
              accept=".json,.xlsx,.xls"
              onChange={handleImportBackup}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              className="min-h-[46px] px-3.5 sm:px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer border border-slate-200 dark:border-slate-700"
              title="استيراد واستعادة نسخة احتياطية من ملف JSON"
            >
              <Upload size={16} />
              <span>استيراد نسخة (JSON)</span>
            </button>

            <input
              ref={excelBackupInputRef}
              type="file"
              accept=".xlsx,.xls,.json"
              onChange={handleImportExcelBackup}
              className="hidden"
            />
            <button
              type="button"
              disabled={isImportingExcel}
              onClick={() => excelBackupInputRef.current?.click()}
              className="min-h-[46px] px-3.5 sm:px-4 py-2.5 rounded-xl bg-teal-50 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-900/60 text-teal-800 dark:text-teal-200 border border-teal-300 dark:border-teal-800 font-bold text-xs sm:text-sm transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              title="استيراد واستعادة نسخة احتياطية كاملة من ملف إكسل (XLSX)"
            >
              {isImportingExcel ? (
                <RefreshCw size={16} className="animate-spin" />
              ) : (
                <FileSpreadsheet size={16} />
              )}
              <span>{isImportingExcel ? 'جارٍ الاستيراد...' : 'استيراد نسخة (XLSX / Excel)'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowRestoreArchiveModal(true)}
            className="w-full sm:w-auto min-h-[46px] px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800 font-bold text-xs sm:text-sm transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <History size={16} />
            <span>سجل استعادة المسابقات (على الجهاز)</span>
          </button>

          <button
            type="button"
            onClick={() => setShowResetConfirm(true)}
            className="w-full sm:w-auto min-h-[46px] px-4 py-2.5 rounded-xl bg-red-50 dark:bg-red-950/50 hover:bg-red-100 text-red-700 dark:text-red-300 font-bold text-xs sm:text-sm transition active:scale-95 sm:mr-auto flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Trash2 size={16} />
            <span>مسح جميع بيانات المسابقات</span>
          </button>
        </div>
      </div>

      <ConfirmDeleteModal
        isOpen={showResetConfirm}
        title="تأكيد مسح جميع بيانات المسابقات"
        message="هل أنت متأكد من مسح كافة المسابقات الحالية وإعادة ضبط التطبيق؟ لحمايتك من فقدان البيانات، يجب كتابة كلمة التأكيد أدناه."
        itemTitle={`سيتم مسح (${competitions.length}) مسابقة من القائمة الحالية`}
        requireConfirmWord="حذف"
        backupNote="قبل المسح، سيقوم النظام تلقائياً وبشكل إلزامي بحفظ وتنزيل نسخة احتياطية كاملة لكل مسابقة على جهازك (وفي سجل الاستعادة المحلي) دون استهلاك حصة فايربيس."
        confirmLabel="حفظ النسخ على الجهاز ومسح الكل"
        busyLabel="جاري حفظ النسخ على الجهاز..."
        cancelLabel="إلغاء وتراجع"
        onConfirm={async () => {
          await deleteAllData();
          showFeedback(
            'success',
            'تم حفظ وتنزيل نسخة احتياطية للمسابقات على جهازك ومسح جميع البيانات وإعادة الضبط'
          );
        }}
        onClose={() => setShowResetConfirm(false)}
      />

      <DeletedCompetitionsRestoreModal
        isOpen={showRestoreArchiveModal}
        onClose={() => setShowRestoreArchiveModal(false)}
        existingCompetitions={competitions}
        onRestoreCompetition={handleRestoreCompetitionFromArchive}
      />

      {pendingBackupImport && (
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 sm:p-4"
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-labelledby="backup-confirm-title"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-gradient-to-l from-amber-700 via-amber-600 to-amber-700 text-white px-4 py-3.5 sm:px-5 sm:py-4 flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-amber-100" />
              </div>
              <div className="min-w-0">
                <h3 id="backup-confirm-title" className="text-sm sm:text-base font-black">
                  تأكيد استيراد واستعادة النسخة الاحتياطية
                </h3>
                <p className="text-xs text-amber-100 mt-0.5 truncate">
                  {pendingBackupImport.format} — {pendingBackupImport.fileName}
                </p>
              </div>
            </div>

            <div className="p-4 sm:p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 p-3 text-xs text-amber-900 dark:text-amber-200 leading-relaxed font-bold">
                تنبيه مهم: عند التأكيد سيتم استبدال البيانات الحالية في السحابة بالبيانات الموجودة في هذا الملف فقط.
              </div>

              {pendingBackupImport.data.exportedAt && (
                <div className="text-xs text-slate-600 dark:text-slate-300 font-bold flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 rounded-lg border border-slate-200/70 dark:border-slate-700/70">
                  <span>تاريخ إنشاء النسخة:</span>
                  <span dir="ltr" className="font-mono text-slate-800 dark:text-slate-100">
                    {new Date(pendingBackupImport.data.exportedAt).toLocaleString('ar-OM')}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {[
                  { label: 'المسابقات', value: pendingBackupImport.summary.competitionsCount },
                  { label: 'المستويات', value: pendingBackupImport.summary.levelsCount },
                  { label: 'اللجان', value: pendingBackupImport.summary.committeesCount },
                  {
                    label: 'المقيمون',
                    value:
                      pendingBackupImport.summary.evaluatorsCount +
                      pendingBackupImport.summary.globalEvaluatorsCount,
                  },
                  { label: 'المتسابقون', value: pendingBackupImport.summary.participantsCount },
                  { label: 'التقييمات', value: pendingBackupImport.summary.evaluationsCount },
                ].map(item => (
                  <div
                    key={item.label}
                    className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 px-3 py-2.5 text-center"
                  >
                    <div className="text-lg font-black text-emerald-800 dark:text-amber-300">
                      {item.value}
                    </div>
                    <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {item.label}
                    </div>
                  </div>
                ))}
              </div>

              {pendingBackupImport.pendingOfflineEvalsCount > 0 && (
                <div className="rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 p-3 space-y-2">
                  <p className="text-xs font-extrabold text-blue-900 dark:text-blue-200">
                    يوجد ({pendingBackupImport.pendingOfflineEvalsCount}) تقييم معلق على هذا الهاتف لم يُرفع للسحابة بعد:
                  </p>
                  <div className="space-y-1.5 text-xs font-bold text-blue-900 dark:text-blue-100">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="pendingEvalStrategy"
                        checked={pendingEvalStrategy === 'keep_newer'}
                        onChange={() => setPendingEvalStrategy('keep_newer')}
                      />
                      <span>الاحتفاظ فقط بالتقييمات الأحدث من تاريخ هذه النسخة (مستحسن)</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="pendingEvalStrategy"
                        checked={pendingEvalStrategy === 'keep_all'}
                        onChange={() => setPendingEvalStrategy('keep_all')}
                      />
                      <span>الاحتفاظ بجميع التقييمات المعلقة الحالية</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="pendingEvalStrategy"
                        checked={pendingEvalStrategy === 'clear_all'}
                        onChange={() => setPendingEvalStrategy('clear_all')}
                      />
                      <span>مسح التقييمات المعلقة والالتزام التام بما في الملف</span>
                    </label>
                  </div>
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  disabled={isApplyingBackup}
                  onClick={() => setPendingBackupImport(null)}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm cursor-pointer disabled:opacity-50"
                >
                  إلغاء وتراجع
                </button>
                <button
                  type="button"
                  disabled={isApplyingBackup}
                  onClick={handleConfirmBackupRestore}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm disabled:opacity-60"
                >
                  {isApplyingBackup ? (
                    <>
                      <RefreshCw size={15} className="animate-spin" />
                      <span>جاري الاستعادة والحفظ السحابي...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={16} />
                      <span>تأكيد الاستيراد والاستعادة</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showInstallModal && <MobileInstallModal onClose={() => setShowInstallModal(false)} />}
    </div>
  );
};

export default Settings;
