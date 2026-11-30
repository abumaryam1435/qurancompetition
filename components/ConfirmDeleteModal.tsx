import React, { useEffect, useState } from 'react';
import { AlertTriangle, CloudUpload, Loader2, ShieldCheck, Trash2, X } from 'lucide-react';

interface ConfirmDeleteModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  itemTitle?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
  isDangerous?: boolean;
  /** عند تمرير كلمة (مثل "حذف") يُشترط كتابتها لتفعيل زر الحذف ومنع الحذف بالخطأ */
  requireConfirmWord?: string;
  /** رسالة طمأنة لحفظ نسخة احتياطية تلقائية في فايربيس قبل الحذف */
  backupNote?: string;
  /** نص الزر أثناء حفظ النسخة الاحتياطية وتنفيذ الحذف */
  busyLabel?: string;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  isOpen,
  title,
  message,
  itemTitle,
  confirmLabel = 'نعم، تأكيد الحذف',
  cancelLabel = 'إلغاء',
  onConfirm,
  onClose,
  requireConfirmWord,
  backupNote,
  busyLabel = 'جاري حفظ النسخة الاحتياطية في فايربيس...',
}) => {
  const [typedWord, setTypedWord] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setTypedWord('');
      setIsBusy(false);
      setErrorMsg(null);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    const origOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = origOverflow;
    };
  }, [isOpen, onClose, isBusy]);

  if (!isOpen) return null;

  const isConfirmWordSatisfied =
    !requireConfirmWord || typedWord.trim() === requireConfirmWord.trim();

  const handleConfirmClick = async () => {
    if (!isConfirmWordSatisfied || isBusy) return;
    setErrorMsg(null);
    setIsBusy(true);
    try {
      await onConfirm();
      setIsBusy(false);
      onClose();
    } catch (err: any) {
      setIsBusy(false);
      setErrorMsg(
        err?.message
          ? String(err.message)
          : 'تعذر إتمام العملية حالياً. يرجى المحاولة مرة أخرى.'
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-[10005] flex justify-center items-center p-3 sm:p-6 overflow-hidden animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      dir="rtl"
    >
      {/* الخلفية المعتمة */}
      <div
        className="absolute inset-0 bg-black/75 backdrop-blur-sm transition-opacity"
        onClick={() => {
          if (!isBusy) onClose();
        }}
        aria-hidden="true"
      />

      {/* صندوق التأكيد المميز */}
      <div
        className="relative bg-white dark:bg-slate-900 rounded-3xl shadow-2xl w-[94vw] sm:w-full max-w-md border-2 border-red-500/30 dark:border-red-600/40 z-[10006] overflow-hidden animate-in zoom-in-95 duration-200"
        onClick={e => e.stopPropagation()}
      >
        {/* شريط علوي تحذيري */}
        <div className="bg-gradient-to-l from-red-600 via-rose-600 to-red-700 p-4 sm:p-5 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-white/20 border border-white/30 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-6 h-6 text-white" />
            </div>
            <h3 className="text-sm sm:text-lg font-black leading-snug">{title}</h3>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-white/20 transition cursor-pointer disabled:opacity-40 shrink-0"
            aria-label="إغلاق"
          >
            <X size={20} />
          </button>
        </div>

        {/* جسم الرسالة */}
        <div className="p-4 sm:p-6 space-y-4">
          <div className="space-y-2.5">
            <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 font-bold leading-relaxed">
              {message}
            </p>

            {itemTitle && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 font-black text-xs sm:text-sm text-red-900 dark:text-red-200 break-words flex items-center gap-2">
                <Trash2 size={16} className="text-red-600 shrink-0" />
                <span className="break-words">{itemTitle}</span>
              </div>
            )}

            {backupNote ? (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 flex items-start gap-2.5">
                <CloudUpload size={18} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <p className="text-[11px] sm:text-xs text-emerald-900 dark:text-emerald-200 font-bold leading-relaxed">
                  {backupNote}
                </p>
              </div>
            ) : (
              <p className="text-[11px] text-red-600 dark:text-red-400 font-extrabold flex items-center gap-1.5 pt-1">
                <span>⚠️ تنبيه:</span>
                <span>هذا الإجراء نهائي ولا يمكن التراجع عنه.</span>
              </p>
            )}

            {requireConfirmWord && (
              <div className="pt-1 space-y-1.5">
                <label className="block text-xs font-black text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <ShieldCheck size={15} className="text-red-600 shrink-0" />
                  <span>
                    اكتب كلمة{' '}
                    <span className="px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300 font-black">
                      {requireConfirmWord}
                    </span>{' '}
                    للتأكيد وتفعيل زر الحذف:
                  </span>
                </label>
                <input
                  type="text"
                  value={typedWord}
                  disabled={isBusy}
                  onChange={e => {
                    setTypedWord(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && isConfirmWordSatisfied && !isBusy) {
                      handleConfirmClick();
                    }
                  }}
                  placeholder={`اكتب «${requireConfirmWord}» هنا...`}
                  autoComplete="off"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border-2 border-slate-200 dark:border-slate-700 focus:border-red-500 focus:ring-2 focus:ring-red-500/20 outline-none bg-white dark:bg-slate-800 text-sm font-black text-slate-900 dark:text-white transition"
                />
              </div>
            )}

            {errorMsg && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-xs font-extrabold text-amber-900 dark:text-amber-200 leading-relaxed">
                ⚠️ {errorMsg}
              </div>
            )}
          </div>

          {/* أزرار التأكيد والإلغاء */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              disabled={!isConfirmWordSatisfied || isBusy}
              onClick={handleConfirmClick}
              className={`min-h-[46px] px-4 py-2.5 rounded-xl font-black text-xs sm:text-sm transition flex items-center justify-center gap-1.5 ${
                !isConfirmWordSatisfied || isBusy
                  ? 'bg-red-300 dark:bg-red-950/60 text-white/80 cursor-not-allowed'
                  : 'bg-red-600 hover:bg-red-700 active:scale-95 text-white shadow-md shadow-red-600/30 cursor-pointer'
              }`}
            >
              {isBusy ? (
                <>
                  <Loader2 size={16} className="animate-spin shrink-0" />
                  <span className="truncate">{busyLabel}</span>
                </>
              ) : (
                <>
                  <Trash2 size={16} className="shrink-0" />
                  <span>{confirmLabel}</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="min-h-[46px] px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 active:scale-95 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm transition flex items-center justify-center cursor-pointer disabled:opacity-50"
            >
              {cancelLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ConfirmDeleteModal;
