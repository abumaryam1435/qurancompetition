import React, { useContext, useState, useMemo, useEffect } from 'react';
import { AppContext } from '../../App';
import { CompetitionEvaluator } from '../../types';
import {
  LogOut,
  CheckCircle,
  Search,
  BookOpen,
  Users,
  AlertTriangle,
  MessageSquare,
  Lock,
  Unlock,
  WifiOff,
  RefreshCw,
  Clock,
} from 'lucide-react';
import ParticipantEvaluation from './ParticipantEvaluation';
import EvaluatorReportHeader, { OfficialBannerCrestsBand } from './EvaluatorReportHeader';
import { Logo } from '../Logo';
import {
  formatJuzsOrSurahsDisplay,
  compareArabicNames,
  normalizeArabicForSort,
  matchesArabicSmartSearch,
  scoreArabicSmartMatch,
} from '../../utils/juzUtils';
import { getEvalRound } from '../../utils/cloudMergeCore';
import {
  getCompetitionActiveRound,
  isParticipantQualifiedForRound2,
  resolveRoundCommitteesForLevel,
  resolveRoundParticipantCommitteeId,
} from '../../utils/round2Utils';
import {
  getParticipantLocalDraftStatus,
  getPendingCloudEvaluationsForEvaluator,
  flushPendingEvaluationsToCloud,
  recoverCloudEvaluationsFromFirestore,
} from '../../utils/firebase';

export default function EvaluatorDashboard({
  evaluatorUser,
  onLogout,
}: {
  evaluatorUser: any;
  onLogout: () => void;
}) {
  const context = useContext(AppContext);
  if (!context) return null;

  const { competitions, setCompetitionsLocally, showToast, theme, toggleTheme } = context;

  const normalizedUserName = normalizeArabicForSort(evaluatorUser?.name);

  // البحث عن المسابقة المفعّلة الخاصة بالمقيم أولاً (عند تبديل المسابقة المفعّلة ينتقل المقيم تلقائياً للمسابقة النشطة)
  const directComp = competitions.find(
    c => String(c.id) === String(evaluatorUser?.competitionId)
  );
  const activeCompForEvaluator = competitions.find(
    c =>
      c.isActive &&
      (c.evaluators || []).some(
        e =>
          Number(e.id) === Number(evaluatorUser?.id) ||
          (normalizedUserName &&
            normalizeArabicForSort(e.name) === normalizedUserName)
      )
  );
  const comp =
    (directComp?.isActive ? directComp : null) ||
    activeCompForEvaluator ||
    directComp ||
    competitions.find(c =>
      (c.evaluators || []).some(
        e =>
          Number(e.id) === Number(evaluatorUser?.id) ||
          (normalizedUserName &&
            normalizeArabicForSort(e.name) === normalizedUserName)
      )
    );

  const [selectedParticipantId, setSelectedParticipantId] = useState<
    number | null
  >(null);
  const [selectedLevelId, setSelectedLevelId] = useState<number | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'pending' | 'in_progress' | 'evaluated'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncingPending, setIsSyncingPending] = useState(false);
  const [syncTick, setSyncTick] = useState(0);

  useEffect(() => {
    const handleOnline = async () => {
      setIsOnline(true);
      setSyncTick(t => t + 1);
      const res = await flushPendingEvaluationsToCloud();
      if (res.synced > 0) {
        showToast(
          `عاد الاتصال بالإنترنت وتم رفع (${res.synced}) تقييم معتمد تلقائياً إلى السحابة!`,
          'success'
        );
      }
      setSyncTick(t => t + 1);
    };
    const handleOffline = () => {
      setIsOnline(false);
      setSyncTick(t => t + 1);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [showToast]);

  if (!comp) {
    return (
      <div
        className="min-h-screen flex flex-col bg-[#FAF8F5] dark:bg-[#070E1C]"
        dir="rtl"
      >
        <div className="w-full">
          <div
            aria-hidden="true"
            className="h-2 w-full bg-gradient-to-r from-[#09152C] via-[#1C3B70] to-[#09152C] border-b border-[#D4AF37]/70"
          />
          <OfficialBannerCrestsBand variant="supervisor" compactMobile={true} />
        </div>
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <Logo size="lg" className="mb-4" />
          <p className="text-red-600 dark:text-red-400 font-black text-lg mb-4">
            لا توجد مسابقة نشطة حالياً أو جاري تحميل بيانات المسابقة...
          </p>
          <button
            onClick={onLogout}
            className="min-h-[48px] px-6 py-3 bg-emerald-700 text-white rounded-2xl font-black text-sm flex items-center gap-2 shadow-md active:scale-95 cursor-pointer"
          >
            <LogOut size={18} />
            <span>العودة لشاشة الدخول</span>
          </button>
        </div>
      </div>
    );
  }

  const evaluator: CompetitionEvaluator | undefined =
    (comp.evaluators || []).find(
      e => Number(e.id) === Number(evaluatorUser?.id)
    ) ||
    (normalizedUserName
      ? (comp.evaluators || []).find(
          e => normalizeArabicForSort(e.name) === normalizedUserName
        )
      : undefined) ||
    (evaluatorUser?.name
      ? {
          id: Number(evaluatorUser.id),
          name: evaluatorUser.name,
          levelIds: evaluatorUser.levelIds || [],
        }
      : undefined);

  if (!evaluator) {
    return (
      <div
        className="min-h-screen flex flex-col bg-[#FAF8F5] dark:bg-[#070E1C]"
        dir="rtl"
      >
        <div className="w-full">
          <div
            aria-hidden="true"
            className="h-2 w-full bg-gradient-to-r from-[#09152C] via-[#1C3B70] to-[#09152C] border-b border-[#D4AF37]/70"
          />
          <OfficialBannerCrestsBand variant="supervisor" compactMobile={true} />
        </div>
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <Logo size="lg" className="mb-4" />
          <p className="text-red-600 dark:text-red-400 font-black text-lg mb-4">
            حساب المقيم غير موجود في هذه المسابقة.
          </p>
          <button
            onClick={onLogout}
            className="min-h-[48px] px-6 py-3 bg-emerald-700 text-white rounded-2xl font-black text-sm flex items-center gap-2 shadow-md active:scale-95 cursor-pointer"
          >
            <LogOut size={18} />
            <span>العودة لشاشة الدخول</span>
          </button>
        </div>
      </div>
    );
  }

  const activeRound = getCompetitionActiveRound(comp);

  const pendingCloudEvals = useMemo(() => {
    void syncTick;
    void selectedParticipantId;
    return getPendingCloudEvaluationsForEvaluator(comp.id, evaluator.id, activeRound);
  }, [comp.id, evaluator.id, activeRound, syncTick, selectedParticipantId, comp.evaluations]);

  const handleManualFlushPending = async () => {
    if (isSyncingPending) return;
    setIsSyncingPending(true);
    try {
      const res = await recoverCloudEvaluationsFromFirestore(comp.id, {
        healCloudIfRecovered: true,
      });
      if (res.ok) {
        if (res.competitions && res.competitions.length > 0) {
          setCompetitionsLocally(res.competitions);
        }
        if (res.flushedPendingCount > 0 || res.recoveredCount > 0) {
          showToast(
            `تمت المزامنة بنجاح: رُفع (${res.flushedPendingCount}) وتزامن (${res.totalEvaluations}) تقييم من السحابة!`,
            'success'
          );
        } else {
          showToast(
            `البيانات متزامنة مع السحابة حالياً (${res.totalEvaluations} تقييم).`,
            'info'
          );
        }
      } else {
        const flushOnly = await flushPendingEvaluationsToCloud();
        if (flushOnly.synced > 0) {
          showToast(
            `تم رفع (${flushOnly.synced}) تقييم معتمد إلى قاعدة البيانات بنجاح!`,
            'success'
          );
        } else {
          showToast(
            res.error || 'تعذر الاتصال بالسحابة حالياً؛ التقييمات محفوظة محلياً بأمان.',
            'info'
          );
        }
      }
      setSyncTick(t => t + 1);
    } finally {
      setIsSyncingPending(false);
    }
  };

  // معرفات المقيم الفعالة داخل المسابقة (مراعاة التطابق بالمعرف أو الاسم العربي المطبّع)
  const effectiveEvaluatorIds = useMemo(() => {
    const ids = new Set<number>([Number(evaluator.id)]);
    const normName = normalizeArabicForSort(evaluator.name);
    (comp.evaluators || []).forEach(ev => {
      if (
        Number(ev.id) === Number(evaluator.id) ||
        (normName && normalizeArabicForSort(ev.name) === normName)
      ) {
        ids.add(Number(ev.id));
      }
    });
    return ids;
  }, [comp.evaluators, evaluator.id, evaluator.name]);

  const isEvaluatorInCommittee = (comm: {
    evaluatorIds?: number[];
    headEvaluatorId?: number;
  }) => {
    const inMembers = (comm.evaluatorIds || []).some(id =>
      effectiveEvaluatorIds.has(Number(id))
    );
    const isCommHead =
      comm.headEvaluatorId !== undefined &&
      effectiveEvaluatorIds.has(Number(comm.headEvaluatorId));
    return inMembers || isCommHead;
  };

  // المستويات المسندة لهذا المقيم (تراعي لجان التصفية الثانية عند تفعيلها)
  const assignedLevels = useMemo(() => {
    const allLevels = comp.levels || [];
    const allowedSet =
      evaluator.levelIds && evaluator.levelIds.length > 0
        ? new Set(evaluator.levelIds.map(id => Number(id)))
        : null;

    const assignedExplicitlyInAnyCommitteeOrHead = allLevels.some(l => {
      const comms = resolveRoundCommitteesForLevel(comp, l, activeRound);
      return (
        (l.headEvaluatorId !== undefined &&
          effectiveEvaluatorIds.has(Number(l.headEvaluatorId))) ||
        comms.some(c => isEvaluatorInCommittee(c))
      );
    });

    return allLevels.filter(l => {
      const isLvlHead =
        l.headEvaluatorId !== undefined &&
        effectiveEvaluatorIds.has(Number(l.headEvaluatorId));
      const comms = resolveRoundCommitteesForLevel(comp, l, activeRound);
      const inCommittee = comms.some(c => isEvaluatorInCommittee(c));
      if (inCommittee || isLvlHead) return true;
      if (activeRound === 2 && assignedExplicitlyInAnyCommitteeOrHead) return false;
      if (allowedSet) return allowedSet.has(Number(l.id));
      return !assignedExplicitlyInAnyCommitteeOrHead;
    });
  }, [comp, comp.levels, evaluator.levelIds, effectiveEvaluatorIds, activeRound]);

  // إعادة ضبط فلتر المستوى عند تبديل المسابقة أو تغير المستويات المسندة
  useEffect(() => {
    if (
      selectedLevelId !== 'all' &&
      !assignedLevels.some(l => Number(l.id) === Number(selectedLevelId))
    ) {
      setSelectedLevelId('all');
    }
  }, [comp.id, assignedLevels, selectedLevelId]);

  // ملخص المستويات واللجان المسندة للمقيم لعرضها في ترويسة الصفحة
  const assignedScopeLabel = useMemo(() => {
    if (assignedLevels.length === 0) return '';
    return assignedLevels
      .map(lvl => {
        const committees = resolveRoundCommitteesForLevel(comp, lvl, activeRound);
        const myComms = committees.filter(c => isEvaluatorInCommittee(c));
        if (committees.length > 1) {
          if (myComms.length > 0) {
            return `${lvl.name} (${myComms.map(c => c.name).join('، ')})`;
          }
          if (
            lvl.headEvaluatorId !== undefined &&
            effectiveEvaluatorIds.has(Number(lvl.headEvaluatorId))
          ) {
            return `${lvl.name} (رئيس المستوى)`;
          }
          return `${lvl.name} (${committees[0]?.name || 'اللجنة الأولى'})`;
        }
        if (committees.length === 1 && committees[0]?.name && committees[0].name !== 'اللجنة الأولى') {
          return `${lvl.name} (${committees[0].name})`;
        }
        return lvl.name;
      })
      .join(' • ');
  }, [comp, assignedLevels, effectiveEvaluatorIds, activeRound]);

  const allParticipants = comp.participants || [];
  const activeRoundEvaluations = useMemo(
    () => (comp.evaluations || []).filter(ev => getEvalRound(ev) === activeRound),
    [comp.evaluations, activeRound]
  );

  // المتسابقون الذين يقعون ضمن لجنة المقيم فقط في كل مستوى مسند إليه (وفي التصفية الثانية: المتأهلون فقط)
  const myLevelParticipants = useMemo(() => {
    const assignedLevelIds = new Set(assignedLevels.map(l => Number(l.id)));

    return allParticipants
      .filter(p => {
        if (!assignedLevelIds.has(Number(p.levelId))) return false;
        if (activeRound === 2 && !isParticipantQualifiedForRound2(comp, p)) {
          return false;
        }
        const lvl = (comp.levels || []).find(
          l => Number(l.id) === Number(p.levelId)
        );
        const committees = resolveRoundCommitteesForLevel(comp, lvl, activeRound);
        if (committees.length > 1) {
          const myCommittees = committees.filter(c => isEvaluatorInCommittee(c));
          const pCommId = resolveRoundParticipantCommitteeId(
            comp,
            p,
            committees,
            activeRound
          );
          if (myCommittees.length > 0) {
            return myCommittees.some(c => Number(c.id) === Number(pCommId));
          }
          // إذا كان رئيس المستوى ولم يُقيّد بلجنة فرعية محددة، يرى جميع لجان مستواه
          if (
            lvl?.headEvaluatorId !== undefined &&
            effectiveEvaluatorIds.has(Number(lvl.headEvaluatorId))
          ) {
            return true;
          }
          // إذا لم يُحدد للمقيم لجنة فرعية بعد في مستوى متعدد اللجان، يظهر له متسابقو اللجنة الأولى فقط
          return Number(pCommId) === Number(committees[0]?.id || 1);
        }
        return true;
      })
      .sort((a, b) => compareArabicNames(a.name, b.name));
  }, [comp, allParticipants, assignedLevels, comp.levels, effectiveEvaluatorIds, activeRound]);

  // خريطة حالة التقييم المحفوظ محلياً (غير المعتمد بعد) لكل متسابق
  const participantDraftMap = useMemo(() => {
    void selectedParticipantId;
    void syncTick;
    const map: Record<
      number,
      ReturnType<typeof getParticipantLocalDraftStatus>
    > = {};
    for (const p of myLevelParticipants) {
      const lvl = (comp.levels || []).find(
        l => Number(l.id) === Number(p.levelId)
      );
      const segmentsCount = lvl?.segmentsCount || 3;
      map[Number(p.id)] = getParticipantLocalDraftStatus(
        comp.id,
        evaluator.id,
        p.id,
        segmentsCount,
        {
          evaluationsResetAt: comp.evaluationsResetAt,
          deletedEvalTombstones: comp.deletedEvalTombstones,
          round: activeRound,
        }
      );
    }
    return map;
  }, [
    myLevelParticipants,
    comp.levels,
    comp.id,
    comp.evaluationsResetAt,
    comp.deletedEvalTombstones,
    evaluator.id,
    activeRound,
    selectedParticipantId,
    syncTick,
  ]);

  // إحصائيات تقييم هذا المقيم في التصفية النشطة
  const evaluatedByMeCount = useMemo(() => {
    return myLevelParticipants.filter(p =>
      activeRoundEvaluations.some(
        ev =>
          Number(ev.participantId) === Number(p.id) &&
          effectiveEvaluatorIds.has(Number(ev.evaluatorId))
      )
    ).length;
  }, [myLevelParticipants, activeRoundEvaluations, effectiveEvaluatorIds]);

  // عدد الطلاب الذين تم تقييم بعض مقاطعهم أو كلها محلياً ولم يتم اعتماد التقييم بعد
  const inProgressForMeCount = useMemo(() => {
    return myLevelParticipants.filter(p => {
      const hasMyEval = activeRoundEvaluations.some(
        ev =>
          Number(ev.participantId) === Number(p.id) &&
          effectiveEvaluatorIds.has(Number(ev.evaluatorId))
      );
      if (hasMyEval) return false;
      const draft = participantDraftMap[Number(p.id)];
      return Boolean(draft?.hasDraft);
    }).length;
  }, [myLevelParticipants, activeRoundEvaluations, effectiveEvaluatorIds, participantDraftMap]);

  const pendingForMeCount = myLevelParticipants.length - evaluatedByMeCount;

  // تصفية قائمة الطلاب حسب المستوى والبحث وحالة التقييم
  const filteredParticipants = useMemo(() => {
    return myLevelParticipants.filter(p => {
      if (
        selectedLevelId !== 'all' &&
        Number(p.levelId) !== Number(selectedLevelId)
      ) {
        return false;
      }

      if (
        searchQuery.trim() &&
        !matchesArabicSmartSearch(p.name, searchQuery)
      ) {
        return false;
      }

      const hasMyEval = activeRoundEvaluations.some(
        ev =>
          Number(ev.participantId) === Number(p.id) &&
          effectiveEvaluatorIds.has(Number(ev.evaluatorId))
      );
      const hasLocalDraft =
        !hasMyEval && Boolean(participantDraftMap[Number(p.id)]?.hasDraft);

      if (statusFilter === 'evaluated' && !hasMyEval) return false;
      if (statusFilter === 'in_progress' && !hasLocalDraft) return false;
      if (statusFilter === 'pending' && hasMyEval) return false;

      return true;
    }).sort((a, b) => {
      if (!searchQuery.trim()) return 0;
      const diff =
        scoreArabicSmartMatch(b.name, searchQuery) -
        scoreArabicSmartMatch(a.name, searchQuery);
      return diff !== 0 ? diff : compareArabicNames(a.name, b.name);
    });
  }, [
    myLevelParticipants,
    selectedLevelId,
    searchQuery,
    statusFilter,
    activeRoundEvaluations,
    effectiveEvaluatorIds,
    participantDraftMap,
  ]);

  // إذا كانت المسابقة غير مفعّلة من قِبل المشرف: لا تظهر أسماء المشاركين للمعلمين/المقيمين
  if (!comp.isActive) {
    return (
      <div
        className="bg-slate-50 dark:bg-slate-950 min-h-[100dvh] w-full max-w-full overflow-x-hidden text-slate-800 dark:text-slate-100 text-right flex flex-col"
        dir="rtl"
      >
        <EvaluatorReportHeader
          compName={comp.name}
          seasonText={comp.seasonText}
          evaluatorName={evaluator.name}
          assignedScopeLabel={assignedScopeLabel}
          theme={theme}
          onToggleTheme={toggleTheme}
          isOnline={isOnline}
          onLogout={onLogout}
        />

        <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 max-w-lg mx-auto text-center">
          <div className="bg-white dark:bg-slate-900 p-6 sm:p-8 rounded-3xl shadow-lg border-2 border-amber-300 dark:border-amber-800/60 space-y-4 w-full">
            <div className="w-16 h-16 rounded-2xl bg-amber-100 dark:bg-amber-950/80 text-amber-700 dark:text-amber-400 flex items-center justify-center mx-auto shadow-xs">
              <AlertTriangle size={34} />
            </div>
            <h2 className="text-lg sm:text-2xl font-black text-slate-900 dark:text-white">
              المسابقة غير مفعّلة حالياً
            </h2>
            <p className="text-xs sm:text-sm font-bold text-slate-600 dark:text-slate-300 leading-relaxed">
              تم إيقاف تفعيل مسابقة «{comp.name}» حالياً من قِبل المشرف. لن تظهر أسماء المشاركين ولن يتاح رصد التقييمات حتى يقوم المشرف بتفعيل المسابقة.
            </p>
            <button
              onClick={onLogout}
              className="w-full min-h-[48px] px-6 py-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-2xl font-black text-sm flex items-center justify-center gap-2 shadow-md active:scale-95 cursor-pointer transition"
            >
              <LogOut size={18} />
              <span>تسجيل الخروج والعودة لشاشة الدخول</span>
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (selectedParticipantId !== null) {
    const participant = allParticipants.find(
      p => Number(p.id) === Number(selectedParticipantId)
    );
    if (participant) {
      return (
        <ParticipantEvaluation
          key={`${participant.id}_r${activeRound}`}
          comp={comp}
          evaluator={evaluator}
          participant={participant}
          round={activeRound}
          onBack={() => setSelectedParticipantId(null)}
        />
      );
    }
  }

  return (
    <div
      className="bg-slate-50 dark:bg-slate-950 min-h-[100dvh] w-full max-w-full overflow-x-hidden text-slate-800 dark:text-slate-100 text-right"
      dir="rtl"
    >
      {/* ترويسة التقارير الرسمية في رأس صفحة المقيم */}
      <EvaluatorReportHeader
        compName={comp.name}
        seasonText={comp.seasonText}
        evaluatorName={evaluator.name}
        assignedScopeLabel={assignedScopeLabel}
        theme={theme}
        onToggleTheme={toggleTheme}
        isOnline={isOnline}
        onLogout={onLogout}
      />

      <main className="p-2.5 sm:p-6 max-w-5xl mx-auto space-y-3.5 sm:space-y-5 w-full">
        {/* شارة التصفية الثانية عند تفعيلها من قِبل المشرف */}
        {activeRound === 2 && (
          <div className="bg-gradient-to-l from-[#09152C] to-[#13325E] text-white border-2 border-amber-400 rounded-2xl p-3 sm:p-4 flex items-center justify-between gap-3 shadow-sm">
            <div className="space-y-0.5">
              <p className="text-xs sm:text-sm font-black text-amber-300">
                التصفية الثانية مفعّلة حالياً (تم إيقاف التصفية الأولى تلقائياً)
              </p>
              <p className="text-[11px] font-bold text-blue-100 leading-relaxed">
                تظهر أمامك الآن أسماء المتأهلين للتصفية الثانية فقط ضمن لجنتك، ويُحفظ تقييم التصفية الثانية بشكل مستقل تماماً عن التصفية الأولى.
              </p>
            </div>
            <span className="px-3 py-1 rounded-full bg-amber-400 text-[#09152C] text-xs font-black shrink-0">
              الجولة 2
            </span>
          </div>
        )}

        {/* تنبيه التقييمات المعتمدة المحفوظة بانتظار عودة الإنترنت */}
        {pendingCloudEvals.length > 0 && (
          <div className="bg-amber-50 dark:bg-amber-950/60 border-2 border-amber-400 dark:border-amber-700 rounded-2xl p-3 sm:p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 mt-0.5">
                <WifiOff size={18} />
              </div>
              <div className="space-y-0.5">
                <p className="text-xs sm:text-sm font-black text-amber-950 dark:text-amber-200">
                  يوجد ({pendingCloudEvals.length}) تقييم معتمد محفوظ في جهازك بانتظار الرفع للسحابة
                </p>
                <p className="text-[11px] font-bold text-amber-800 dark:text-amber-300 leading-relaxed">
                  {isOnline
                    ? 'الاتصال متوفر حالياً — يتم الرفع تلقائياً أو يمكنك الضغط على زر الرفع الآن.'
                    : 'الاتصال بالإنترنت منقطع حالياً — جميع التقييمات المعتمدة محفوظة بأمان وسيتم رفعها تلقائياً فور عودة الإنترنت.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleManualFlushPending}
              disabled={isSyncingPending}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-black text-xs flex items-center gap-1.5 shrink-0 cursor-pointer shadow-xs transition active:scale-95"
            >
              <RefreshCw
                size={14}
                className={isSyncingPending ? 'animate-spin' : ''}
              />
              <span>
                {isSyncingPending ? 'جاري الرفع...' : 'رفع التقييمات المعلقة الآن'}
              </span>
            </button>
          </div>
        )}

        {/* تنبيه المسودات المحلية غير المعتمدة نهائياً بعد */}
        {inProgressForMeCount > 0 && (
          <div className="bg-orange-50 dark:bg-orange-950/60 border-2 border-orange-400 dark:border-orange-700 rounded-2xl p-3 sm:p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-orange-500 text-white flex items-center justify-center shrink-0 mt-0.5">
                <Clock size={18} />
              </div>
              <div className="space-y-0.5">
                <p className="text-xs sm:text-sm font-black text-orange-950 dark:text-orange-200">
                  لديك ({inProgressForMeCount}) متسابق «قيد التقييم محلياً» لم يُضغط لهم على الاعتماد النهائي بعد
                </p>
                <p className="text-[11px] font-bold text-orange-800 dark:text-orange-300 leading-relaxed">
                  لن تظهر درجات هؤلاء المتسابقين للمشرف أو في الداشبورد إلا بعد فتح كل متسابق والضغط على زر «تم التقييم» لكل مقطع ثم «حفظ واعتماد التقييم النهائي».
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setStatusFilter('in_progress')}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-black text-xs shrink-0 cursor-pointer shadow-xs transition active:scale-95"
            >
              عرضهم للاعتماد ({inProgressForMeCount})
            </button>
          </div>
        )}

        {/* ملخص إحصائيات التحكيم وإعدادات المستويات المسندة */}
        <div className="bg-white dark:bg-slate-900 p-3.5 sm:p-5 rounded-2xl shadow-xs border border-slate-200 dark:border-slate-800 text-right">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-1.5 text-right">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm sm:text-lg font-black text-slate-900 dark:text-white">
                  إحصائيات التقييم ولجان التحكيم
                </h2>
                <button
                  type="button"
                  onClick={handleManualFlushPending}
                  disabled={isSyncingPending}
                  className="min-h-[32px] px-2.5 py-1 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-black inline-flex items-center gap-1 transition active:scale-95 cursor-pointer disabled:opacity-60"
                  title="تحديث ومزامنة التقييمات مع السحابة"
                >
                  <RefreshCw size={12} className={isSyncingPending ? 'animate-spin' : ''} />
                  <span>{isSyncingPending ? 'مزامنة...' : 'تحديث المزامنة'}</span>
                </button>
              </div>
              <p className="text-[11px] sm:text-xs font-bold text-slate-500 dark:text-slate-400">
                متابعة مباشرة لمتسابقي لجنتك واعتماد الدرجات النهائية
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0 w-full md:w-auto">
              <div className="bg-slate-50 dark:bg-slate-800/80 rounded-xl px-2.5 sm:px-3 py-2 text-center border border-slate-200 dark:border-slate-700 flex flex-col justify-between gap-0.5">
                <span className="block text-[10.5px] sm:text-[10px] text-slate-500 dark:text-slate-400 font-bold leading-snug">
                  إجمالي طلابك
                </span>
                <span className="text-base sm:text-xl font-black text-slate-900 dark:text-white tabular-nums">
                  {myLevelParticipants.length}
                </span>
              </div>
              <div className="bg-amber-50 dark:bg-amber-950/50 rounded-xl px-2.5 sm:px-3 py-2 text-center border border-amber-200 dark:border-amber-800/70 flex flex-col justify-between gap-0.5">
                <span className="block text-[10.5px] sm:text-[10px] text-amber-800 dark:text-amber-300 font-bold leading-snug">
                  قيد التقييم (محلي)
                </span>
                <span className="text-base sm:text-xl font-black text-amber-700 dark:text-amber-300 tabular-nums">
                  {inProgressForMeCount}
                </span>
              </div>
              <div className="bg-slate-100/80 dark:bg-slate-800/60 rounded-xl px-2.5 sm:px-3 py-2 text-center border border-slate-200 dark:border-slate-700 flex flex-col justify-between gap-0.5">
                <span className="block text-[10.5px] sm:text-[10px] text-slate-600 dark:text-slate-300 font-bold leading-snug">
                  بانتظار الاعتماد
                </span>
                <span className="text-base sm:text-xl font-black text-slate-800 dark:text-slate-100 tabular-nums">
                  {pendingForMeCount}
                </span>
              </div>
              <div className="bg-emerald-50 dark:bg-emerald-950/50 rounded-xl px-2.5 sm:px-3 py-2 text-center border border-emerald-200 dark:border-emerald-800/70 flex flex-col justify-between gap-0.5">
                <span className="block text-[10.5px] sm:text-[10px] text-emerald-800 dark:text-emerald-300 font-bold leading-snug">
                  مكتمل ومعتمد
                </span>
                <span className="text-base sm:text-xl font-black text-emerald-700 dark:text-emerald-300 tabular-nums">
                  {evaluatedByMeCount}
                </span>
              </div>
            </div>
          </div>

          {/* عرض المستويات واللجان المسندة مع تفاصيل الأسطر الفعلية المحددة من المشرف */}
          {assignedLevels.length > 0 && (
            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-start gap-1.5 sm:gap-2 text-right">
              <span className="text-[11px] font-black text-slate-600 dark:text-slate-300">
                مستوياتك ولجانك المعتمدة من المشرف:
              </span>
              {assignedLevels.map(lvl => {
                const lvlComms = resolveRoundCommitteesForLevel(comp, lvl, activeRound);
                const myComms = lvlComms.filter(c => isEvaluatorInCommittee(c));
                const commLabel =
                  myComms.length > 0
                    ? myComms.map(c => c.name).join('، ')
                    : lvlComms.length === 1
                    ? lvlComms[0]?.name
                    : '';
                const lvlStudentsCount = myLevelParticipants.filter(
                  p => Number(p.levelId) === Number(lvl.id)
                ).length;

                return (
                  <span
                    key={lvl.id}
                    className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 text-[11px] font-bold border border-emerald-200/80 dark:border-emerald-800/70"
                  >
                    <BookOpen size={12} className="text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="font-black">{lvl.name}</span>
                    {commLabel && (
                      <span className="px-1.5 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-950/80 text-indigo-800 dark:text-indigo-200 text-[10px] font-black">
                        {commLabel}
                      </span>
                    )}
                    <strong className="text-emerald-800 dark:text-amber-300 tabular-nums">
                      ({lvlStudentsCount} متسابق • {lvl.segmentsCount} مقاطع × {lvl.linesPerSegment} أسطر)
                    </strong>
                  </span>
                );
              })}
            </div>
          )}
        </div>

        {/* شريط البحث والفلترة */}
        <div className="bg-white dark:bg-slate-900 p-3.5 sm:p-5 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 space-y-3">
          {/* فلترة المستويات إذا كان للمقيم أكثر من مستوى */}
          {assignedLevels.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedLevelId('all')}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl font-black text-xs transition cursor-pointer ${
                  selectedLevelId === 'all'
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200'
                }`}
              >
                جميع مستوياتي ({myLevelParticipants.length})
              </button>
              {assignedLevels.map(lvl => {
                const count = myLevelParticipants.filter(
                  p => Number(p.levelId) === Number(lvl.id)
                ).length;
                return (
                  <button
                    key={lvl.id}
                    type="button"
                    onClick={() => setSelectedLevelId(lvl.id)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl font-black text-xs transition cursor-pointer ${
                      Number(selectedLevelId) === Number(lvl.id)
                        ? 'bg-emerald-700 text-white shadow-xs'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200'
                    }`}
                  >
                    {lvl.name} ({count})
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2.5">
            {/* حقل البحث عن طالب */}
            <div className="relative flex-1">
              <Search
                size={17}
                className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="ابحث عن اسم المتسابق..."
                className="w-full min-h-[44px] pr-10 pl-3 py-2 border border-slate-300 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 text-xs sm:text-sm font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            {/* أزرار تصفية حالة التقييم */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl shrink-0">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`min-h-[38px] px-2 sm:px-3 py-1 rounded-lg font-black text-[11px] sm:text-xs transition cursor-pointer truncate ${
                  statusFilter === 'all'
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                الكل ({myLevelParticipants.length})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('in_progress')}
                className={`min-h-[38px] px-2 sm:px-3 py-1 rounded-lg font-black text-[11px] sm:text-xs transition cursor-pointer truncate flex items-center justify-center gap-1.5 ${
                  statusFilter === 'in_progress'
                    ? 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
                <span>قيد التقييم ({inProgressForMeCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('pending')}
                className={`min-h-[38px] px-2 sm:px-3 py-1 rounded-lg font-black text-[11px] sm:text-xs transition cursor-pointer truncate ${
                  statusFilter === 'pending'
                    ? 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                غير معتمد ({pendingForMeCount})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('evaluated')}
                className={`min-h-[38px] px-2 sm:px-3 py-1 rounded-lg font-black text-[11px] sm:text-xs transition cursor-pointer truncate flex items-center justify-center gap-1.5 ${
                  statusFilter === 'evaluated'
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
                <span>معتمد ({evaluatedByMeCount})</span>
              </button>
            </div>
          </div>

          {/* دليل الألوان للدوائر التوضيحية */}
          <div className="flex flex-wrap items-center gap-3 sm:gap-5 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 text-[11px] font-bold text-slate-700 dark:text-slate-300">
            <span className="font-black text-slate-500 dark:text-slate-400">
              دليل حالة المتسابق:
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-emerald-500/30 shrink-0" />
              <span>مكتمل ومعتمد نهائياً</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-amber-500 ring-2 ring-amber-500/30 shrink-0" />
              <span>تم تقييم بعض/كل المقاطع محلياً ولم يُعتمد بعد</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-slate-300 dark:bg-slate-600 ring-2 ring-slate-300/30 shrink-0" />
              <span>لم يبدأ التقييم بعد</span>
            </span>
          </div>

          {/* شبكة بطاقات المتسابقين */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 w-full">
            {filteredParticipants.map(p => {
              const level = (comp.levels || []).find(
                l => Number(l.id) === Number(p.levelId)
              );
              const levelCommittees = resolveRoundCommitteesForLevel(
                comp,
                level,
                activeRound
              );
              const pCommitteeId = resolveRoundParticipantCommitteeId(
                comp,
                p,
                levelCommittees,
                activeRound
              );
              const pCommittee = levelCommittees.find(
                c => Number(c.id) === Number(pCommitteeId)
              );

              // تقييم هذا المقيم تحديداً لهذا الطالب في التصفية النشطة
              const myEval = activeRoundEvaluations.find(
                ev =>
                  Number(ev.participantId) === Number(p.id) &&
                  effectiveEvaluatorIds.has(Number(ev.evaluatorId))
              );

              // جميع التقييمات المرصودة لهذا الطالب في التصفية النشطة
              const allStudentEvals = activeRoundEvaluations.filter(
                ev => Number(ev.participantId) === Number(p.id)
              );

              const hasEvaluated = !!myEval;
              const draftStatus = participantDraftMap[Number(p.id)];
              const hasLocalDraft =
                !hasEvaluated && Boolean(draftStatus?.hasDraft);
              const isQueuedOffline = pendingCloudEvals.some(
                item => Number(item.newEval?.participantId) === Number(p.id)
              );

              const isStudentUnmemorized =
                allStudentEvals.length > 0 &&
                (Boolean(myEval?.isUnmemorized) ||
                  allStudentEvals.some(
                    ev =>
                      Boolean(ev.isUnmemorized) ||
                      ((ev.segments || []).length > 0 &&
                        (ev.segments || []).every(s => Boolean(s.isUnmemorized)))
                  ));

              const isEditAllowed = (evaluator.allowedEditLevelIds || [])
                .map(Number)
                .includes(Number(p.levelId));

              return (
                <button
                  key={p.id}
                  onClick={() => setSelectedParticipantId(p.id)}
                  className={`w-full max-w-full min-w-0 overflow-hidden flex flex-col justify-between gap-2.5 text-right p-3.5 sm:p-4 rounded-2xl border-2 transition-all active:scale-[0.99] cursor-pointer ${
                    isStudentUnmemorized
                      ? 'border-red-300 bg-red-50/50 dark:bg-red-950/20 dark:border-red-900/60 hover:bg-red-50'
                      : hasEvaluated
                      ? 'border-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 dark:border-emerald-800 hover:bg-emerald-100/70'
                      : hasLocalDraft
                      ? 'border-amber-400 bg-amber-50/70 dark:bg-amber-950/30 dark:border-amber-700 hover:bg-amber-100/60'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:border-emerald-500 hover:shadow-md'
                  }`}
                >
                  {/* 1. الدائرة الملونة + الاسم الكامل للمتسابق + اسم المستوى */}
                  <div className="w-full min-w-0 text-right space-y-1">
                    <div className="flex items-start justify-between gap-2 w-full min-w-0">
                      <div className="flex items-center gap-2.5 flex-1 min-w-0">
                        {/* الدائرة التوضيحية لحالة التقييم: خضراء للمعتمد، برتقالية للمحفوظ محلياً غير المعتمد، رمادية لغير المبدوء */}
                        <span
                          className={`w-3.5 h-3.5 rounded-full shrink-0 transition-all ${
                            hasEvaluated
                              ? 'bg-emerald-500 ring-4 ring-emerald-500/25 shadow-xs'
                              : hasLocalDraft
                              ? 'bg-amber-500 ring-4 ring-amber-500/25 shadow-xs animate-pulse'
                              : 'bg-slate-300 dark:bg-slate-600 ring-4 ring-slate-300/20 dark:ring-slate-700/30'
                          }`}
                          title={
                            hasEvaluated
                              ? 'تم إكمال التقييم واعتماده نهائياً'
                              : hasLocalDraft
                              ? `تم تقييم (${draftStatus?.completedSegmentsCount || 0}/${draftStatus?.totalSegmentsCount || level?.segmentsCount || 3}) مقاطع محلياً ولم يُعتمد بعد`
                              : 'لم يبدأ التقييم بعد'
                          }
                        />
                        <span className="font-black text-base sm:text-lg text-slate-900 dark:text-white leading-snug break-words whitespace-normal flex-1 min-w-0">
                          {p.name}
                        </span>
                      </div>
                      {isStudentUnmemorized && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-red-600 text-white text-[11px] font-black shrink-0 shadow-xs">
                          <AlertTriangle size={12} />
                          <span>غير حافظ</span>
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pr-6">
                      <span className="text-xs sm:text-sm font-bold text-emerald-800 dark:text-emerald-300 leading-snug break-words whitespace-normal">
                        {level?.name || 'مستوى عام'}
                      </span>
                      {pCommittee &&
                        (levelCommittees.length > 1 ||
                          (pCommittee.name && pCommittee.name !== 'اللجنة الأولى')) && (
                          <span className="px-2 py-0.5 rounded-lg bg-indigo-100 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-200 text-[10px] font-black border border-indigo-200 dark:border-indigo-800">
                            {pCommittee.name}
                          </span>
                        )}
                    </div>
                  </div>

                  {/* 2. شريط النتيجة وحالة الاعتماد في سطر مستقل مريح بعرض البطاقة */}
                  {hasEvaluated ? (
                    <div className="w-full flex flex-wrap items-center justify-between gap-1.5 bg-white/85 dark:bg-slate-900/60 px-2.5 py-2 rounded-xl border border-emerald-200/80 dark:border-slate-700/80">
                      {myEval.isUnmemorized ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-red-600 text-white text-xs font-black shadow-xs">
                          <AlertTriangle size={13} className="shrink-0" />
                          <span>غير حافظ (0 / {level?.maxScore || 100})</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-600 text-white text-xs font-black shadow-xs">
                          <CheckCircle size={14} className="shrink-0" />
                          <span>
                            درجتك: {myEval.totalScore} / {level?.maxScore || 100}
                          </span>
                        </span>
                      )}

                      <div className="flex flex-wrap items-center gap-1">
                        {isQueuedOffline && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black text-amber-900 dark:text-amber-200 bg-amber-100 dark:bg-amber-950/80 px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-700">
                            <WifiOff size={10} className="shrink-0" />
                            <span>بانتظار الإنترنت للرفع</span>
                          </span>
                        )}
                        {isEditAllowed ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-black text-emerald-900 dark:text-emerald-200 bg-emerald-100 dark:bg-emerald-950/80 px-2.5 py-1 rounded-lg border border-emerald-300 dark:border-emerald-700 shadow-2xs">
                            <Unlock size={11} className="text-emerald-700 dark:text-emerald-400 shrink-0" />
                            <span>التعديل مأذون</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-900 dark:text-amber-200 bg-amber-100/90 dark:bg-amber-950/80 px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-800">
                            <Lock size={11} className="text-amber-700 dark:text-amber-400 shrink-0" />
                            <span>معتمد ومقفل</span>
                          </span>
                        )}
                      </div>
                    </div>
                  ) : hasLocalDraft ? (
                    <div className="w-full flex flex-wrap items-center justify-between gap-2 bg-amber-100/80 dark:bg-amber-950/60 px-2.5 py-2 rounded-xl border border-amber-300 dark:border-amber-700">
                      <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-black text-amber-900 dark:text-amber-200">
                        <Clock size={14} className="text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>
                          {draftStatus?.isAllSegmentsDoneLocally
                            ? `اكتملت المقاطع (${draftStatus.completedSegmentsCount}/${draftStatus.totalSegmentsCount}) — بانتظار الاعتماد النهائي`
                            : `تم تقييم (${draftStatus?.completedSegmentsCount || 0} من ${draftStatus?.totalSegmentsCount || level?.segmentsCount || 3}) مقاطع — غير معتمد`}
                        </span>
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-xs font-black shrink-0 shadow-2xs">
                        متابعة التقييم ←
                      </span>
                    </div>
                  ) : (
                    <div className="w-full flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900/50 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700/80">
                      <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                        بانتظار رصد التقييم
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-black shrink-0 shadow-2xs">
                        ابدأ التقييم ←
                      </span>
                    </div>
                  )}

                  {myEval?.notes && (
                    <div className="w-full min-w-0 text-xs text-slate-700 dark:text-slate-300 bg-amber-50/80 dark:bg-slate-900/60 border border-amber-200 dark:border-slate-700 p-2 rounded-xl flex items-start gap-1.5 font-bold overflow-hidden">
                      <MessageSquare size={13} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <span className="break-words whitespace-normal min-w-0 flex-1">
                        ملاحظتك: {myEval.notes}
                      </span>
                    </div>
                  )}

                  {/* 3. تفاصيل المقاطع والأجزاء وعدد المقيمين */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-slate-200/70 dark:border-slate-700/70 text-[11px] text-slate-600 dark:text-slate-300 w-full min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="font-black bg-emerald-100 dark:bg-emerald-900/50 text-emerald-900 dark:text-emerald-200 px-2 py-0.5 rounded-lg">
                        🎯 {level?.segmentsCount || 3} مقاطع ×{' '}
                        {level?.linesPerSegment || 7} أسطر فعلية
                      </span>
                      {(p.juzsOrSurahs || level?.juzsOrSurahs) && (
                        <span className="bg-slate-100 dark:bg-slate-700 px-2 py-0.5 rounded-lg font-bold break-words">
                          📖 {formatJuzsOrSurahsDisplay(p.juzsOrSurahs || level?.juzsOrSurahs)}
                        </span>
                      )}
                    </div>

                    {allStudentEvals.length > 0 && (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-black shrink-0"
                        title="عدد المقيمين الذين قاموا بتقييم هذا المتسابق"
                      >
                        <Users size={12} className="shrink-0" />
                        <span>قيّمه {allStudentEvals.length} مقيم</span>
                      </span>
                    )}
                  </div>
                </button>
              );
            })}

            {filteredParticipants.length === 0 && (
              <div className="col-span-full p-6 sm:p-8 text-center text-slate-600 dark:text-slate-300 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl font-bold text-sm space-y-2">
                {allParticipants.length === 0 ? (
                  <>
                    <p className="text-amber-700 dark:text-amber-400 font-black text-base">
                      لا يوجد متسابقون مسجلون حالياً في مسابقة «{comp.name}»
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-md mx-auto">
                      يرجى إبلاغ المشرف بفتح إعدادات المسابقة والضغط على زر «استعادة الـ 526 متسابقاً وتوزيع اللجان سحابياً» أو استيراد قائمة المتسابقين، وستظهر الأسماء هنا تلقائياً فور الحفظ.
                    </p>
                  </>
                ) : assignedLevels.length === 0 ? (
                  <>
                    <p className="text-amber-700 dark:text-amber-400 font-black text-base">
                      لم يتم إسناد مستويات أو لجان لك في هذه المسابقة بعد
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      يرجى مراجعة المشرف لإسناد المستوى واللجنة المخصصة لك.
                    </p>
                  </>
                ) : (
                  <p>لا يوجد متسابقون مطابقون للبحث أو الفلتر المحدد حالياً ضمن لجنتك.</p>
                )}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

