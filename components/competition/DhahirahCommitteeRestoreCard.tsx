import React, { useContext, useMemo, useRef, useState } from 'react';
import { AppContext } from '../../App';
import {
  Competition,
  CompetitionCommittee,
  CompetitionEvaluator,
  CompetitionLevel,
  GlobalEvaluator,
} from '../../types';
import {
  getOfficialDhahirahMatchInfo,
  applyOfficialDhahirahCommitteesWithReport,
  parseCommitteeExcelBuffer,
  OFFICIAL_DHAHIRAH_ROSTER,
} from '../../utils/dhahirahCommitteeDistribution';
import { persistCompetitionsDirectlyToCloud } from '../../utils/firebase';
import {
  ShieldCheck,
  RefreshCw,
  Users,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  UserPlus,
  Save,
  Loader2,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';

interface DhahirahCommitteeRestoreCardProps {
  comp: Competition;
  allCompetitions: Competition[];
  globalEvaluators?: GlobalEvaluator[];
  onUpdate: (updated: Competition) => void;
  showToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
  compact?: boolean;
}

const getLevelCommitteesSafe = (level: CompetitionLevel): CompetitionCommittee[] => {
  if (Array.isArray(level.committees) && level.committees.length > 0) {
    return level.committees;
  }
  return [{ id: 1, name: 'اللجنة الأولى', evaluatorIds: [] }];
};

export const DhahirahCommitteeRestoreCard: React.FC<DhahirahCommitteeRestoreCardProps> = ({
  comp,
  allCompetitions,
  globalEvaluators = [],
  onUpdate,
  showToast,
  compact = false,
}) => {
  const appCtx = useContext(AppContext);
  const matchInfo = useMemo(() => getOfficialDhahirahMatchInfo(comp), [comp]);
  const [isSaving, setIsSaving] = useState(false);
  const [showMatrix, setShowMatrix] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  if (!matchInfo.canApply) return null;

  const missingGlobalEvaluators = globalEvaluators.filter(
    g =>
      !(comp.evaluators || []).some(
        e => e.name.trim().toLowerCase() === g.name.trim().toLowerCase()
      )
  );

  const commitAndVerifyCloud = async (
    updatedComp: Competition,
    successMessage: string
  ) => {
    setIsSaving(true);
    setCloudStatus(null);

    const nextList = allCompetitions.some(c => String(c.id) === String(updatedComp.id))
      ? allCompetitions.map(c => (String(c.id) === String(updatedComp.id) ? updatedComp : c))
      : [updatedComp, ...allCompetitions];

    // تحديث الواجهة محلياً فوراً ثم تنفيذ كتابة سحابية واحدة موحدة بدون تعارض
    if (appCtx?.setCompetitionsLocally) {
      appCtx.setCompetitionsLocally(nextList);
    } else {
      onUpdate(updatedComp);
    }

    const res = await persistCompetitionsDirectlyToCloud(nextList);
    setIsSaving(false);

    if (res.ok) {
      const kb = res.byteSize > 0 ? ` (${Math.max(1, Math.round(res.byteSize / 1024))} KB)` : '';
      const msg = `${successMessage} — تم التأكيد والحفظ في السحابة${kb}`;
      setCloudStatus({ type: 'success', message: msg });
      showToast?.(msg, 'success');
    } else {
      const errMsg = res.error || 'تعذر الحفظ في قاعدة البيانات السحابية، يرجى التحقق من الاتصال.';
      setCloudStatus({ type: 'error', message: errMsg });
      showToast?.(errMsg, 'error');
    }
  };

  const handleRestoreOfficialCommittees = async (includeMissing: boolean = false) => {
    const report = applyOfficialDhahirahCommitteesWithReport(comp, {
      includeMissingRosterParticipants: includeMissing,
    });
    const addedTxt =
      report.addedParticipantsCount > 0
        ? ` • تمت إضافة ${report.addedParticipantsCount} متسابقاً ناقصاً`
        : '';
    await commitAndVerifyCloud(
      report.updatedComp,
      `تم توزيع اللجان حسب «الكشف حسب اللجان» (الخامس: ${report.level5Counts.join(' / ')} • السادس: ${report.level6Counts.join(' / ')} • المطابقون: ${report.matchedCount}${addedTxt})`
    );
  };

  const handleUploadCommitteeExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const parsedRoster = parseCommitteeExcelBuffer(buffer);
      if (parsedRoster.length === 0) {
        const msg = 'تعذر قراءة بيانات المتسابقين من ملف الإكسل المرفق. تأكد أنه بصيغة «الكشف حسب اللجان».';
        setCloudStatus({ type: 'error', message: msg });
        showToast?.(msg, 'error');
        return;
      }
      const report = applyOfficialDhahirahCommitteesWithReport(comp, {
        customRoster: parsedRoster,
        includeMissingRosterParticipants: true,
      });
      await commitAndVerifyCloud(
        report.updatedComp,
        `تم تطبيق ملف "${file.name}" (${parsedRoster.length} متسابقاً) — الخامس: ${report.level5Counts.join(' / ')} • السادس: ${report.level6Counts.join(' / ')}`
      );
    } catch (err: any) {
      const msg = `خطأ أثناء قراءة الملف: ${err?.message || 'صيغة غير صالحة'}`;
      setCloudStatus({ type: 'error', message: msg });
      showToast?.(msg, 'error');
    } finally {
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const handleImportMissingGlobalEvaluators = async () => {
    if (missingGlobalEvaluators.length === 0) return;
    const allLevelIds = (comp.levels || []).map(l => Number(l.id));
    const baseTime = Date.now();
    const added: CompetitionEvaluator[] = missingGlobalEvaluators.map((g, idx) => ({
      id: baseTime + idx + 1,
      name: g.name.trim(),
      pin: g.pin,
      levelIds: allLevelIds,
    }));
    const mergedComp: Competition = {
      ...comp,
      evaluators: [...(comp.evaluators || []), ...added],
    };
    await commitAndVerifyCloud(
      mergedComp,
      `تم استيراد ${added.length} مقيماً من الدليل العام إلى المسابقة`
    );
    setShowMatrix(true);
  };

  const handleToggleEvaluatorInCommittee = (
    level: CompetitionLevel,
    committeeId: number,
    evaluatorId: number
  ) => {
    const currentComms = getLevelCommitteesSafe(level);
    const nextComms = currentComms.map(c => {
      if (Number(c.id) !== Number(committeeId)) return c;
      const exists = (c.evaluatorIds || []).map(Number).includes(Number(evaluatorId));
      return {
        ...c,
        evaluatorIds: exists
          ? (c.evaluatorIds || []).filter(id => Number(id) !== Number(evaluatorId))
          : [...(c.evaluatorIds || []), Number(evaluatorId)],
      };
    });

    const nextLevels = (comp.levels || []).map(l =>
      Number(l.id) === Number(level.id) ? { ...l, committees: nextComms } : l
    );

    const isInAnyCommitteeOfLevel = nextComms.some(c =>
      (c.evaluatorIds || []).map(Number).includes(Number(evaluatorId))
    );

    const nextEvaluators = (comp.evaluators || []).map(ev => {
      if (Number(ev.id) !== Number(evaluatorId)) return ev;
      const currentLvls = (ev.levelIds || []).map(Number);
      if (isInAnyCommitteeOfLevel && !currentLvls.includes(Number(level.id))) {
        return { ...ev, levelIds: [...currentLvls, Number(level.id)] };
      }
      return ev;
    });

    onUpdate({
      ...comp,
      levels: nextLevels,
      evaluators: nextEvaluators,
    });
  };

  const handleSaveCurrentMatrixToCloud = async () => {
    await commitAndVerifyCloud(comp, 'تم حفظ توزيع اللجان والمقيمين');
  };

  const level5 =
    matchInfo.level5Id !== null
      ? (comp.levels || []).find(l => Number(l.id) === matchInfo.level5Id)
      : undefined;
  const level6 =
    matchInfo.level6Id !== null
      ? (comp.levels || []).find(l => Number(l.id) === matchInfo.level6Id)
      : undefined;

  const l5Comms = level5 ? getLevelCommitteesSafe(level5) : [];
  const l6Comms = level6 ? getLevelCommitteesSafe(level6) : [];
  const l5EmptyEvalCount = l5Comms.filter(c => (c.evaluatorIds || []).length === 0).length;
  const l6EmptyEvalCount = l6Comms.filter(c => (c.evaluatorIds || []).length === 0).length;

  return (
    <div
      className={`${
        compact ? 'p-3.5 sm:p-4' : 'p-4 sm:p-5'
      } rounded-2xl border-2 border-amber-400 dark:border-amber-700 bg-gradient-to-br from-amber-50/95 via-white to-emerald-50/70 dark:from-amber-950/30 dark:via-slate-900 dark:to-emerald-950/20 shadow-xs space-y-3.5`}
    >
      <input
        ref={excelInputRef}
        type="file"
        accept=".xlsx,.xls"
        onChange={handleUploadCommitteeExcel}
        className="hidden"
      />

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <h3 className="text-sm sm:text-base font-black text-amber-950 dark:text-amber-300 flex items-center gap-2 leading-snug">
            <ShieldCheck size={19} className="text-amber-700 dark:text-amber-400 shrink-0" />
            <span>توزيع اللجان المعتمد حسب ملف «الكشف حسب اللجان» ({OFFICIAL_DHAHIRAH_ROSTER.length} متسابقاً)</span>
          </h3>
          <p className="text-xs font-bold text-slate-700 dark:text-slate-300 leading-relaxed">
            تمت مطابقة {matchInfo.matchedCount} متسابقاً (بالرقم المدني أو الاسم) • المستوى الخامس ({l5Comms.length} لجان) • المستوى السادس ({l6Comms.length} لجان)
            {matchInfo.missingFromRosterCount > 0 && (
              <span className="text-indigo-700 dark:text-indigo-300">
                {' '}
                • يوجد {matchInfo.missingFromRosterCount} متسابقاً في الكشف غير مضافين بعد لهذه النسخة
              </span>
            )}
            {(l5EmptyEvalCount > 0 || l6EmptyEvalCount > 0) && (
              <span className="text-amber-800 dark:text-amber-300">
                {' '}
                • يوجد {l5EmptyEvalCount + l6EmptyEvalCount} لجنة بدون مقيمين حالياً
              </span>
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2 shrink-0">
          {matchInfo.missingFromRosterCount > 0 && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => handleRestoreOfficialCommittees(true)}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 transition active:scale-95 shadow-sm cursor-pointer whitespace-nowrap"
            >
              {isSaving ? (
                <Loader2 size={16} className="animate-spin shrink-0" />
              ) : (
                <FileSpreadsheet size={16} className="shrink-0" />
              )}
              <span>
                {isSaving
                  ? 'جارٍ الاستعادة والحفظ السحابي...'
                  : `استعادة الـ ${OFFICIAL_DHAHIRAH_ROSTER.length} متسابقاً وتوزيع اللجان سحابياً`}
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={isSaving}
            onClick={() => handleRestoreOfficialCommittees(false)}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition active:scale-95 shadow-sm cursor-pointer whitespace-nowrap"
          >
            {isSaving ? (
              <Loader2 size={16} className="animate-spin shrink-0" />
            ) : (
              <RefreshCw size={16} className="shrink-0" />
            )}
            <span>{isSaving ? 'جارٍ الحفظ السحابي...' : 'توزيع وحفظ اللجان سحابياً'}</span>
          </button>

          <button
            type="button"
            disabled={isSaving}
            onClick={() => excelInputRef.current?.click()}
            className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-600 font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer whitespace-nowrap"
          >
            <Upload size={15} className="text-amber-600 dark:text-amber-400 shrink-0" />
            <span>رفع ملف كشف آخر</span>
          </button>

          <button
            type="button"
            onClick={() => setShowMatrix(prev => !prev)}
            className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-amber-300 dark:border-slate-600 font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer whitespace-nowrap"
          >
            <Users size={15} className="text-emerald-700 dark:text-emerald-400 shrink-0" />
            <span>ضبط مقيمي كل لجنة</span>
            {showMatrix ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        </div>
      </div>

      {/* ملخص حي لحالة اللجان الحالية */}
      {(l5Comms.length > 0 || l6Comms.length > 0) && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {level5 &&
            l5Comms.map(c => {
              const pCount = (comp.participants || []).filter(
                p => Number(p.levelId) === Number(level5.id) && Number(p.committeeId || 1) === Number(c.id)
              ).length;
              const eCount = (c.evaluatorIds || []).length;
              return (
                <span
                  key={`l5-${c.id}`}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-black border ${
                    eCount > 0
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800'
                      : 'bg-amber-100/80 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700'
                  }`}
                >
                  <span>خامس — {c.name}:</span>
                  <span>{pCount} متسابق</span>
                  <span>•</span>
                  <span>{eCount} مقيم</span>
                </span>
              );
            })}
          {level6 &&
            l6Comms.map(c => {
              const pCount = (comp.participants || []).filter(
                p => Number(p.levelId) === Number(level6.id) && Number(p.committeeId || 1) === Number(c.id)
              ).length;
              const eCount = (c.evaluatorIds || []).length;
              return (
                <span
                  key={`l6-${c.id}`}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-black border ${
                    eCount > 0
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800'
                      : 'bg-amber-100/80 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700'
                  }`}
                >
                  <span>سادس — {c.name}:</span>
                  <span>{pCount} متسابق</span>
                  <span>•</span>
                  <span>{eCount} مقيم</span>
                </span>
              );
            })}
        </div>
      )}

      {/* نتيجة الحفظ السحابي الحقيقية */}
      {cloudStatus && (
        <div
          className={`p-3 rounded-xl text-xs font-bold flex items-start gap-2 border ${
            cloudStatus.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 border-emerald-300 dark:border-emerald-800'
              : 'bg-red-50 dark:bg-red-950/60 text-red-900 dark:text-red-200 border-red-300 dark:border-red-800'
          }`}
        >
          {cloudStatus.type === 'success' ? (
            <CheckCircle2 size={16} className="shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <AlertTriangle size={16} className="shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
          )}
          <span className="leading-relaxed">{cloudStatus.message}</span>
        </div>
      )}

      {/* لوحة سريعة لتوزيع المقيمين على جميع اللجان وحفظها سحابياً */}
      {showMatrix && (
        <div className="pt-3 border-t border-amber-200/80 dark:border-slate-700 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="text-xs font-black text-slate-800 dark:text-slate-200">
              انقر على اسم أي مقيم لإضافته أو إزالته من اللجنة ثم اضغط «حفظ التعديلات سحابياً»:
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {missingGlobalEvaluators.length > 0 && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleImportMissingGlobalEvaluators}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs flex items-center gap-1.5 transition active:scale-95 cursor-pointer"
                >
                  <UserPlus size={14} />
                  <span>استيراد {missingGlobalEvaluators.length} مقيم من الدليل العام</span>
                </button>
              )}
              <button
                type="button"
                disabled={isSaving}
                onClick={handleSaveCurrentMatrixToCloud}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-black text-xs flex items-center gap-1.5 transition active:scale-95 cursor-pointer"
              >
                {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                <span>حفظ التعديلات سحابياً</span>
              </button>
            </div>
          </div>

          {(comp.evaluators || []).length === 0 ? (
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300">
              لا يوجد مقيمون مسجلون في هذه المسابقة حالياً. يمكنك استيرادهم من الدليل العام بالزر أعلاه أو إضافتهم من تبويب «المقيمين».
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[380px] overflow-y-auto pl-1">
              {(comp.levels || []).map(lvl => {
                const comms = getLevelCommitteesSafe(lvl);
                return comms.map(comm => {
                  const commEvalIds = new Set((comm.evaluatorIds || []).map(Number));
                  const pCount = (comp.participants || []).filter(
                    p =>
                      Number(p.levelId) === Number(lvl.id) &&
                      Number(p.committeeId || 1) === Number(comm.id)
                  ).length;

                  return (
                    <div
                      key={`${lvl.id}-${comm.id}`}
                      className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-black text-emerald-950 dark:text-emerald-300 truncate">
                          {lvl.name} — {comm.name}
                        </div>
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                          {pCount} متسابق • {commEvalIds.size} مقيم
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(comp.evaluators || []).map(ev => {
                          const selected = commEvalIds.has(Number(ev.id));
                          return (
                            <button
                              key={ev.id}
                              type="button"
                              onClick={() => handleToggleEvaluatorInCommittee(lvl, comm.id, ev.id)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                                selected
                                  ? 'bg-emerald-700 text-white border-emerald-700 shadow-2xs'
                                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                              }`}
                            >
                              {selected ? '✓ ' : ''}
                              {ev.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                });
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default DhahirahCommitteeRestoreCard;
