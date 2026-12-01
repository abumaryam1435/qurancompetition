import React, { useCallback, useEffect, useState } from 'react';
import {
  Cloud,
  Download,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
  HardDrive,
  AlertCircle,
} from 'lucide-react';
import { Competition, DeletedCompetitionBackupMeta } from '../../types';
import {
  listDeletedCompetitionBackupsFromCloud,
  loadDeletedCompetitionBackupFromCloud,
  purgeDeletedCompetitionBackupFromCloud,
} from '../../utils/firebase';

interface DeletedCompetitionsRestoreModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingCompetitions: Competition[];
  onRestoreCompetition: (comp: Competition) => void;
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
  onEntriesCountChange?: (count: number) => void;
}

const formatDeletedDateArabic = (timestamp: number): string => {
  if (!timestamp) return 'تاريخ غير محدد';
  try {
    return new Intl.DateTimeFormat('ar-OM', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toLocaleString();
  }
};

export const DeletedCompetitionsRestoreModal: React.FC<DeletedCompetitionsRestoreModalProps> = ({
  isOpen,
  onClose,
  existingCompetitions,
  onRestoreCompetition,
  showToast,
  onEntriesCountChange,
}) => {
  const [entries, setEntries] = useState<DeletedCompetitionBackupMeta[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [busyBackupId, setBusyBackupId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'restore' | 'download' | 'purge' | null>(null);
  const [confirmPurgeId, setConfirmPurgeId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const loadArchiveList = useCallback(async () => {
    setIsLoading(true);
    setStatusMessage(null);
    try {
      const list = await listDeletedCompetitionBackupsFromCloud();
      setEntries(list);
      onEntriesCountChange?.(list.length);
    } catch {
      setStatusMessage({
        type: 'error',
        text: 'تعذر تحميل سجل الاستعادة المحلي من الجهاز حالياً.',
      });
    } finally {
      setIsLoading(false);
    }
  }, [onEntriesCountChange]);

  useEffect(() => {
    if (!isOpen) {
      setConfirmPurgeId(null);
      setStatusMessage(null);
      return;
    }
    loadArchiveList();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyBackupId) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    const origOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = origOverflow;
    };
  }, [isOpen, loadArchiveList, onClose, busyBackupId]);

  if (!isOpen) return null;

  const existingIds = new Set((existingCompetitions || []).map(c => String(c.id)));

  const handleRestore = async (entry: DeletedCompetitionBackupMeta) => {
    setBusyBackupId(entry.backupId);
    setBusyAction('restore');
    setStatusMessage(null);
    try {
      const comp = await loadDeletedCompetitionBackupFromCloud(entry.backupId);
      if (!comp) {
        const msg = 'تعذر العثور على بيانات هذه النسخة الاحتياطية في الذاكرة المحلية للجهاز.';
        setStatusMessage({ type: 'error', text: msg });
        showToast?.(msg, 'error');
        return;
      }
      onRestoreCompetition(comp);
      const msg = `تمت استعادة مسابقة «${entry.competitionName}» بنجاح بجميع تفاصيلها.`;
      setStatusMessage({ type: 'success', text: msg });
      showToast?.(msg, 'success');
    } catch {
      const msg = 'حدث خطأ أثناء استعادة المسابقة. يرجى المحاولة مرة أخرى.';
      setStatusMessage({ type: 'error', text: msg });
      showToast?.(msg, 'error');
    } finally {
      setBusyBackupId(null);
      setBusyAction(null);
    }
  };

  const handleDownloadJson = async (entry: DeletedCompetitionBackupMeta) => {
    setBusyBackupId(entry.backupId);
    setBusyAction('download');
    setStatusMessage(null);
    try {
      const comp = await loadDeletedCompetitionBackupFromCloud(entry.backupId);
      if (!comp) {
        const msg = 'تعذر تحميل ملف هذه النسخة الاحتياطية.';
        setStatusMessage({ type: 'error', text: msg });
        showToast?.(msg, 'error');
        return;
      }
      const payload = {
        version: '3.0',
        exportedAt: new Date().toISOString(),
        backupMeta: entry,
        competitions: [comp],
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeName = (entry.competitionName || 'competition').replace(/[^\u0600-\u06FFa-zA-Z0-9_-]+/g, '_');
      a.download = `backup_deleted_${safeName}_${new Date(entry.deletedAt).toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast?.('تم تنزيل ملف النسخة الاحتياطية بنجاح', 'success');
    } catch {
      setStatusMessage({ type: 'error', text: 'تعذر تنزيل الملف حالياً.' });
    } finally {
      setBusyBackupId(null);
      setBusyAction(null);
    }
  };

  const handlePurge = async (entry: DeletedCompetitionBackupMeta) => {
    setBusyBackupId(entry.backupId);
    setBusyAction('purge');
    setStatusMessage(null);
    try {
      const ok = await purgeDeletedCompetitionBackupFromCloud(entry.backupId);
      if (!ok) {
        const msg = 'تعذر حذف النسخة من السجل المحلي حالياً.';
        setStatusMessage({ type: 'error', text: msg });
        showToast?.(msg, 'error');
        return;
      }
      setEntries(prev => {
        const next = prev.filter(item => item.backupId !== entry.backupId);
        onEntriesCountChange?.(next.length);
        return next;
      });
      setConfirmPurgeId(null);
      const msg = `تمت إزالة نسخة «${entry.competitionName}» من سجل الاستعادة.`;
      setStatusMessage({ type: 'success', text: msg });
      showToast?.(msg, 'success');
    } catch {
      setStatusMessage({ type: 'error', text: 'حدث خطأ أثناء حذف السجل.' });
    } finally {
      setBusyBackupId(null);
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[10004] flex justify-center items-center p-2.5 sm:p-5 overflow-hidden animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      dir="rtl"
    >
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={() => {
          if (!busyBackupId) onClose();
        }}
        aria-hidden="true"
      />

      <div
        className="relative bg-white dark:bg-slate-900 rounded-3xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col border border-emerald-200 dark:border-slate-700 z-[10005] overflow-hidden animate-in zoom-in-95 duration-200"
        onClick={e => e.stopPropagation()}
      >
        {/* الرأس */}
        <div className="bg-gradient-to-l from-emerald-800 via-emerald-700 to-teal-800 px-4 py-4 sm:px-6 sm:py-5 text-white flex items-start sm:items-center justify-between gap-3 shrink-0">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <History size={22} className="text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-black leading-snug">
                سجل استعادة المسابقات المحذوفة (محلي على الجهاز)
              </h3>
              <p className="text-[11px] sm:text-xs text-emerald-100 font-bold mt-0.5 leading-relaxed">
                يتم حفظ نسخة احتياطية إلزامية على جهازك تلقائياً (وتنزيل ملف JSON) قبل حذف أي مسابقة دون استهلاك حصة فايربيس.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={loadArchiveList}
              disabled={isLoading || !!busyBackupId}
              className="p-2 rounded-xl bg-white/15 hover:bg-white/25 transition cursor-pointer disabled:opacity-50"
              title="تحديث السجل المحلي"
              aria-label="تحديث"
            >
              <RefreshCw size={18} className={isLoading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={!!busyBackupId}
              className="p-2 rounded-xl bg-white/15 hover:bg-white/25 transition cursor-pointer disabled:opacity-50"
              aria-label="إغلاق"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* المحتوى القابل للتمرير */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-3.5">
          {statusMessage && (
            <div
              className={`p-3 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 ${
                statusMessage.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
              }`}
            >
              {statusMessage.type === 'success' ? (
                <ShieldCheck size={17} className="shrink-0" />
              ) : (
                <AlertCircle size={17} className="shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>
          )}

          {isLoading ? (
            <div className="py-14 flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400">
              <Loader2 size={28} className="animate-spin text-emerald-600" />
              <span className="text-xs sm:text-sm font-bold">
                جاري تحميل سجل النسخ الاحتياطية المحلية...
              </span>
            </div>
          ) : entries.length === 0 ? (
            <div className="py-12 px-4 text-center rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
              <HardDrive size={34} className="mx-auto text-slate-400" />
              <p className="text-sm font-black text-slate-700 dark:text-slate-200">
                سجل الاستعادة المحلي فارغ حالياً
              </p>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                عند حذف أي مسابقة مستقبلاً، سيتم حفظ نسخة احتياطية كاملة منها محلياً على جهازك وتنزيل ملف JSON تلقائياً دون استهلاك حصة فايربيس.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {entries.map(entry => {
                const isCardBusy = busyBackupId === entry.backupId;
                const alreadyActive = existingIds.has(String(entry.competitionId));
                const isConfirmingPurge = confirmPurgeId === entry.backupId;

                return (
                  <div
                    key={entry.backupId}
                    className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 p-3.5 sm:p-4 space-y-3 transition hover:border-emerald-300 dark:hover:border-emerald-700"
                  >
                    {/* معلومات المسابقة المحذوفة */}
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-white break-words">
                            {entry.competitionName}
                          </h4>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black whitespace-nowrap ${
                              entry.source === 'cloud'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                            }`}
                          >
                            {entry.source === 'cloud' ? (
                              <>
                                <Cloud size={11} />
                                <span>محفوظة في فايربيس</span>
                              </>
                            ) : (
                              <>
                                <HardDrive size={11} />
                                <span>نسخة محلية</span>
                              </>
                            )}
                          </span>
                        </div>

                        {entry.seasonText && (
                          <p className="text-xs font-extrabold text-amber-700 dark:text-amber-400">
                            {entry.seasonText}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                          <span>تاريخ الحذف: {formatDeletedDateArabic(entry.deletedAt)}</span>
                          {entry.reason && (
                            <>
                              <span>•</span>
                              <span>{entry.reason}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* ملخص محتويات النسخة الاحتياطية في سطر مرتب */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] sm:text-xs font-bold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900/70 px-3 py-2 rounded-xl border border-slate-200/80 dark:border-slate-700/80">
                      <span>المستويات: {entry.levelsCount}</span>
                      <span className="text-slate-300 dark:text-slate-600">•</span>
                      <span>اللجان: {entry.committeesCount}</span>
                      <span className="text-slate-300 dark:text-slate-600">•</span>
                      <span>المقيمين: {entry.evaluatorsCount}</span>
                      <span className="text-slate-300 dark:text-slate-600">•</span>
                      <span>المشاركين: {entry.participantsCount}</span>
                      <span className="text-slate-300 dark:text-slate-600">•</span>
                      <span>التقييمات: {entry.evaluationsCount}</span>
                    </div>

                    {alreadyActive && (
                      <p className="text-[11px] font-bold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/70 rounded-xl px-3 py-1.5">
                        ملاحظة: توجد مسابقة بنفس المعرف في القائمة الحالية — عند الاستعادة ستُضاف كنسخة مستعادة مستقلة دون استبدال الحالية.
                      </p>
                    )}

                    {/* أزرار الإجراءات */}
                    {isConfirmingPurge ? (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800">
                        <span className="text-xs font-black text-red-800 dark:text-red-200">
                          حذف هذه النسخة نهائياً من سجل الاستعادة المحلي على الجهاز؟
                        </span>
                        <div className="grid grid-cols-2 sm:flex gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isCardBusy}
                            onClick={() => handlePurge(entry)}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-black text-xs flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            {isCardBusy && busyAction === 'purge' ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Trash2 size={14} />
                            )}
                            <span>تأكيد الإزالة</span>
                          </button>
                          <button
                            type="button"
                            disabled={isCardBusy}
                            onClick={() => setConfirmPurgeId(null)}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          disabled={!!busyBackupId}
                          onClick={() => handleRestore(entry)}
                          className="col-span-2 sm:col-span-1 min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 active:scale-95 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
                        >
                          {isCardBusy && busyAction === 'restore' ? (
                            <Loader2 size={15} className="animate-spin" />
                          ) : (
                            <RotateCcw size={15} />
                          )}
                          <span>استعادة المسابقة</span>
                        </button>

                        <button
                          type="button"
                          disabled={!!busyBackupId}
                          onClick={() => handleDownloadJson(entry)}
                          className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {isCardBusy && busyAction === 'download' ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <Download size={14} />
                          )}
                          <span>تنزيل JSON</span>
                        </button>

                        <button
                          type="button"
                          disabled={!!busyBackupId}
                          onClick={() => setConfirmPurgeId(entry.backupId)}
                          className="min-h-[42px] px-3.5 py-2 rounded-xl bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-900/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60 font-bold text-xs flex items-center justify-center gap-1.5 sm:mr-auto cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 size={14} />
                          <span>حذف من السجل</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* التذييل */}
        <div className="px-4 py-3 sm:px-6 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] sm:text-xs font-bold text-slate-500 dark:text-slate-400">
            إجمالي النسخ المحفوظة في السجل: {entries.length}
          </span>
          <button
            type="button"
            disabled={!!busyBackupId}
            onClick={onClose}
            className="min-h-[40px] px-5 py-2 rounded-xl bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 font-black text-xs sm:text-sm cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
};

export default DeletedCompetitionsRestoreModal;
