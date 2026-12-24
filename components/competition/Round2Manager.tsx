import React, { useMemo, useState, useEffect } from 'react';
import {
  Competition,
  CompetitionCommittee,
  CompetitionRound2Config,
  Round2LevelSettings,
} from '../../types';
import {
  Trophy,
  Power,
  Users,
  GitMerge,
  Check,
  Search,
  ChevronDown,
  ChevronUp,
  Save,
  Sparkles,
  Plus,
  Trash2,
  AlertTriangle,
  Sliders,
  UserCheck,
  Layers,
  X,
} from 'lucide-react';
import {
  DEFAULT_ROUND2_MIN_PERCENT,
  DEFAULT_ROUND2_TOP_COUNT,
  buildMergedRound2Committees,
  computeQualifiedIdsFromRankings,
  computeRound1RankingsForLevel,
  countEvaluationsForRound,
  getCompetitionActiveRound,
} from '../../utils/round2Utils';
import { matchesArabicSmartSearch, resolveLevelCommittees } from '../../utils/juzUtils';

interface Round2ManagerProps {
  comp: Competition;
  onUpdate: (updated: Competition) => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const buildInitialConfig = (comp: Competition): CompetitionRound2Config => {
  const existing = comp.round2Config;
  const defaultTopCount =
    Number(existing?.defaultTopCount) > 0
      ? Number(existing?.defaultTopCount)
      : DEFAULT_ROUND2_TOP_COUNT;
  const defaultMinScorePercent =
    existing?.defaultMinScorePercent !== undefined &&
    Number.isFinite(Number(existing.defaultMinScorePercent))
      ? Number(existing.defaultMinScorePercent)
      : DEFAULT_ROUND2_MIN_PERCENT;
  const defaultExcludeWeak =
    existing?.defaultExcludeWeak !== undefined
      ? Boolean(existing.defaultExcludeWeak)
      : true;

  const levelConfigs: Record<string, Round2LevelSettings> = {
    ...(existing?.levelConfigs || {}),
  };

  (comp.levels || []).forEach(lvl => {
    const key = String(lvl.id);
    if (!levelConfigs[key]) {
      const rankings = computeRound1RankingsForLevel(comp, Number(lvl.id));
      const qualifiedParticipantIds = computeQualifiedIdsFromRankings(rankings, {
        topCount: defaultTopCount,
        minScorePercent: defaultMinScorePercent,
        excludeWeak: defaultExcludeWeak,
      });
      levelConfigs[key] = {
        topCount: defaultTopCount,
        minScorePercent: defaultMinScorePercent,
        excludeWeak: defaultExcludeWeak,
        qualifiedParticipantIds,
        excludedParticipantIds: [],
        includedParticipantIds: [],
        committeeMode: 'same',
      };
    }
  });

  return {
    enabled: Boolean(existing?.enabled),
    defaultTopCount,
    defaultMinScorePercent,
    defaultExcludeWeak,
    levelConfigs,
    activatedAt: existing?.activatedAt,
    updatedAt: existing?.updatedAt,
  };
};

export default function Round2Manager({ comp, onUpdate, showToast }: Round2ManagerProps) {
  const [draftConfig, setDraftConfig] = useState<CompetitionRound2Config>(() =>
    buildInitialConfig(comp)
  );
  const [expandedLevelId, setExpandedLevelId] = useState<number | null>(
    () => (comp.levels?.[0]?.id !== undefined ? Number(comp.levels[0].id) : null)
  );
  const [levelSearchMap, setLevelSearchMap] = useState<Record<string, string>>({});
  const [mergeSelectionMap, setMergeSelectionMap] = useState<Record<string, number[]>>({});
  const [mergeNameMap, setMergeNameMap] = useState<Record<string, string>>({});
  const [isDirty, setIsDirty] = useState(false);

  // Sync draft when switching to another competition
  useEffect(() => {
    setDraftConfig(buildInitialConfig(comp));
    setIsDirty(false);
    setExpandedLevelId(comp.levels?.[0]?.id !== undefined ? Number(comp.levels[0].id) : null);
    setLevelSearchMap({});
    setMergeSelectionMap({});
    setMergeNameMap({});
  }, [comp.id]);

  const activeRound = getCompetitionActiveRound(comp);
  const round1EvalCount = useMemo(() => countEvaluationsForRound(comp, 1), [comp.evaluations]);
  const round2EvalCount = useMemo(() => countEvaluationsForRound(comp, 2), [comp.evaluations]);

  const rankingsByLevel = useMemo(() => {
    const map: Record<string, ReturnType<typeof computeRound1RankingsForLevel>> = {};
    (comp.levels || []).forEach(lvl => {
      map[String(lvl.id)] = computeRound1RankingsForLevel(comp, Number(lvl.id));
    });
    return map;
  }, [comp]);

  const totalQualifiedCount = useMemo(() => {
    return (comp.levels || []).reduce((acc, lvl) => {
      const cfg = draftConfig.levelConfigs[String(lvl.id)];
      if (!cfg) return acc;
      const excluded = new Set((cfg.excludedParticipantIds || []).map(Number));
      const count = (cfg.qualifiedParticipantIds || []).filter(
        id => !excluded.has(Number(id))
      ).length;
      return acc + count;
    }, 0);
  }, [comp.levels, draftConfig.levelConfigs]);

  const getEvaluatorName = (id: number) =>
    (comp.evaluators || []).find(e => Number(e.id) === Number(id))?.name || `مقيم #${id}`;

  const updateLevelCfg = (
    levelId: number,
    updater: (prev: Round2LevelSettings) => Round2LevelSettings
  ) => {
    const key = String(levelId);
    setDraftConfig(prev => {
      const current: Round2LevelSettings = prev.levelConfigs[key] || {
        topCount: prev.defaultTopCount ?? DEFAULT_ROUND2_TOP_COUNT,
        minScorePercent: prev.defaultMinScorePercent ?? DEFAULT_ROUND2_MIN_PERCENT,
        excludeWeak: prev.defaultExcludeWeak ?? true,
        qualifiedParticipantIds: [],
        excludedParticipantIds: [],
        includedParticipantIds: [],
        committeeMode: 'same',
      };
      return {
        ...prev,
        levelConfigs: {
          ...prev.levelConfigs,
          [key]: updater(current),
        },
        updatedAt: Date.now(),
      };
    });
    setIsDirty(true);
  };

  const applyDefaultsToAllLevels = () => {
    const topCount = Math.max(0, Number(draftConfig.defaultTopCount) || 0);
    const minScorePercent = Math.max(
      0,
      Math.min(100, Number(draftConfig.defaultMinScorePercent) || 0)
    );
    const excludeWeak = draftConfig.defaultExcludeWeak !== false;

    setDraftConfig(prev => {
      const nextLevelConfigs: Record<string, Round2LevelSettings> = {
        ...prev.levelConfigs,
      };
      (comp.levels || []).forEach(lvl => {
        const key = String(lvl.id);
        const existing = nextLevelConfigs[key];
        const rankings = rankingsByLevel[key] || [];
        const qualifiedIds = computeQualifiedIdsFromRankings(rankings, {
          topCount,
          minScorePercent,
          excludeWeak,
        });
        nextLevelConfigs[key] = {
          ...(existing || { committeeMode: 'same' }),
          topCount,
          minScorePercent,
          excludeWeak,
          qualifiedParticipantIds: qualifiedIds,
          excludedParticipantIds: [],
          includedParticipantIds: [],
          committeeMode: existing?.committeeMode || 'same',
        };
      });
      return {
        ...prev,
        defaultTopCount: topCount,
        defaultMinScorePercent: minScorePercent,
        defaultExcludeWeak: excludeWeak,
        levelConfigs: nextLevelConfigs,
        updatedAt: Date.now(),
      };
    });
    setIsDirty(true);
    showToast(
      `تم إعادة احتساب المتأهلين لجميع المستويات (${topCount > 0 ? `الأوائل ${topCount}` : 'الكل'} • حد أدنى ${minScorePercent}%)`,
      'success'
    );
  };

  const recalculateLevel = (levelId: number, overrides?: Partial<Round2LevelSettings>) => {
    const key = String(levelId);
    const rankings = rankingsByLevel[key] || [];
    updateLevelCfg(levelId, prev => {
      const merged = { ...prev, ...overrides };
      const topCount = Math.max(0, Number(merged.topCount) || 0);
      const minScorePercent = Math.max(
        0,
        Math.min(100, Number(merged.minScorePercent ?? 0))
      );
      const excludeWeak = merged.excludeWeak !== false;
      const qualifiedIds = computeQualifiedIdsFromRankings(rankings, {
        topCount,
        minScorePercent,
        excludeWeak,
        excludedIds: [],
        includedIds: [],
      });
      return {
        ...merged,
        topCount,
        minScorePercent,
        excludeWeak,
        qualifiedParticipantIds: qualifiedIds,
        excludedParticipantIds: [],
        includedParticipantIds: [],
      };
    });
  };

  const toggleParticipantInRound2 = (levelId: number, participantId: number) => {
    updateLevelCfg(levelId, prev => {
      const pid = Number(participantId);
      const qualified = new Set((prev.qualifiedParticipantIds || []).map(Number));
      const excluded = new Set((prev.excludedParticipantIds || []).map(Number));
      const included = new Set((prev.includedParticipantIds || []).map(Number));

      const isCurrentlyIn = qualified.has(pid) && !excluded.has(pid);
      if (isCurrentlyIn) {
        qualified.delete(pid);
        included.delete(pid);
        excluded.add(pid);
      } else {
        excluded.delete(pid);
        qualified.add(pid);
        included.add(pid);
      }

      return {
        ...prev,
        qualifiedParticipantIds: Array.from(qualified),
        excludedParticipantIds: Array.from(excluded),
        includedParticipantIds: Array.from(included),
      };
    });
  };

  const handleSaveConfig = (nextEnabled?: boolean) => {
    const willEnable =
      nextEnabled !== undefined ? nextEnabled : Boolean(draftConfig.enabled);
    const now = Date.now();
    const cleanedConfig: CompetitionRound2Config = {
      ...draftConfig,
      enabled: willEnable,
      activatedAt: willEnable ? draftConfig.activatedAt || now : draftConfig.activatedAt,
      updatedAt: now,
    };
    const updatedComp: Competition = {
      ...comp,
      activeRound: willEnable ? 2 : 1,
      round2Config: cleanedConfig,
    };
    setDraftConfig(cleanedConfig);
    setIsDirty(false);
    onUpdate(updatedComp);

    if (nextEnabled === true) {
      showToast(
        `تم تفعيل التصفية الثانية وإيقاف التصفية الأولى تلقائياً — يظهر للمقيمين الآن (${totalQualifiedCount}) متأهلاً فقط.`,
        'success'
      );
    } else if (nextEnabled === false) {
      showToast(
        'تم العودة لتفعيل التصفية الأولى وإيقاف التصفية الثانية تلقائياً.',
        'info'
      );
    } else {
      showToast('تم حفظ إعدادات التصفية الثانية بنجاح.', 'success');
    }
  };

  const handleMergeCommittees = (levelId: number, mergeAll: boolean) => {
    const level = (comp.levels || []).find(l => Number(l.id) === Number(levelId));
    if (!level) return;
    const key = String(levelId);
    const r1Comms = resolveLevelCommittees(level, comp.evaluators || []);
    const selectedIds = mergeAll
      ? r1Comms.map(c => Number(c.id))
      : mergeSelectionMap[key] || [];

    if (selectedIds.length < 2 && r1Comms.length >= 2) {
      showToast('اختر لجنتين على الأقل للدمج، أو اضغط زر دمج كل لجان المستوى.', 'error');
      return;
    }

    const { committees, participantCommitteeMap } = buildMergedRound2Committees(
      comp,
      level,
      selectedIds,
      mergeNameMap[key]
    );

    updateLevelCfg(levelId, prev => ({
      ...prev,
      committeeMode: 'merged',
      committees,
      participantCommitteeMap,
    }));
    setMergeSelectionMap(prev => ({ ...prev, [key]: [] }));
    showToast(`تم دمج اللجان لمستوى «${level.name}» بنجاح.`, 'success');
  };

  const handleSwitchCommitteeMode = (
    levelId: number,
    mode: 'same' | 'merged' | 'custom'
  ) => {
    const level = (comp.levels || []).find(l => Number(l.id) === Number(levelId));
    if (!level) return;
    const r1Comms = resolveLevelCommittees(level, comp.evaluators || []);
    updateLevelCfg(levelId, prev => {
      if (mode === 'same') {
        return {
          ...prev,
          committeeMode: 'same',
          committees: undefined,
          participantCommitteeMap: undefined,
        };
      }
      if (mode === 'custom') {
        const existingComms =
          prev.committees && prev.committees.length > 0
            ? prev.committees
            : r1Comms.map(c => ({
                ...c,
                evaluatorIds: [...(c.evaluatorIds || [])],
              }));
        return {
          ...prev,
          committeeMode: 'custom',
          committees: existingComms,
          participantCommitteeMap: prev.participantCommitteeMap || {},
        };
      }
      return {
        ...prev,
        committeeMode: 'merged',
        committees:
          prev.committees && prev.committees.length > 0
            ? prev.committees
            : r1Comms.map(c => ({
                ...c,
                evaluatorIds: [...(c.evaluatorIds || [])],
              })),
        participantCommitteeMap: prev.participantCommitteeMap || {},
      };
    });
  };

  const handleAddCustomCommittee = (levelId: number) => {
    updateLevelCfg(levelId, prev => {
      const list = prev.committees ? [...prev.committees] : [];
      const nextId = Math.max(0, ...list.map(c => Number(c.id) || 0)) + 1;
      list.push({
        id: nextId,
        name: `لجنة تصفية ثانية ${nextId}`,
        evaluatorIds: [],
      });
      return { ...prev, committeeMode: 'custom', committees: list };
    });
  };

  const handleRemoveCustomCommittee = (levelId: number, commId: number) => {
    updateLevelCfg(levelId, prev => {
      const list = (prev.committees || []).filter(c => Number(c.id) !== Number(commId));
      const fallbackId = list[0]?.id;
      const nextMap: Record<string, number> = { ...(prev.participantCommitteeMap || {}) };
      Object.keys(nextMap).forEach(pid => {
        if (Number(nextMap[pid]) === Number(commId)) {
          if (fallbackId !== undefined) nextMap[pid] = Number(fallbackId);
          else delete nextMap[pid];
        }
      });
      return { ...prev, committees: list, participantCommitteeMap: nextMap };
    });
  };

  const handleToggleEvaluatorInCommittee = (
    levelId: number,
    commId: number,
    evaluatorId: number
  ) => {
    updateLevelCfg(levelId, prev => {
      const list = (prev.committees || []).map(c => {
        if (Number(c.id) !== Number(commId)) return c;
        const ids = new Set((c.evaluatorIds || []).map(Number));
        if (ids.has(Number(evaluatorId))) ids.delete(Number(evaluatorId));
        else ids.add(Number(evaluatorId));
        return { ...c, evaluatorIds: Array.from(ids) };
      });
      return { ...prev, committees: list };
    });
  };

  const handleRenameCommittee = (levelId: number, commId: number, name: string) => {
    updateLevelCfg(levelId, prev => ({
      ...prev,
      committees: (prev.committees || []).map(c =>
        Number(c.id) === Number(commId) ? { ...c, name } : c
      ),
    }));
  };

  const handleAssignParticipantCommittee = (
    levelId: number,
    participantId: number,
    commId: number
  ) => {
    updateLevelCfg(levelId, prev => ({
      ...prev,
      participantCommitteeMap: {
        ...(prev.participantCommitteeMap || {}),
        [String(participantId)]: Number(commId),
      },
    }));
  };

  return (
    <div className="space-y-5" dir="rtl">
      {/* رأس الصفحة وحالة التصفية المفعّلة (تبادلية تلقائية بين الأولى والثانية) */}
      <div
        className={`rounded-3xl p-4 sm:p-6 border-2 shadow-sm transition-all ${
          activeRound === 2
            ? 'bg-gradient-to-br from-[#09152C] via-[#10264C] to-[#0E3B2E] border-amber-400 text-white'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                  activeRound === 2
                    ? 'bg-amber-400 text-[#09152C]'
                    : 'bg-[#09152C] text-amber-300'
                }`}
              >
                <Trophy size={20} />
              </span>
              <h3 className="text-lg sm:text-xl font-black">
                إدارة التصفية الثانية (النهائيات)
              </h3>
              <span
                className={`px-3 py-1 rounded-full text-xs font-black inline-flex items-center gap-1.5 ${
                  activeRound === 2
                    ? 'bg-emerald-500 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    activeRound === 2 ? 'bg-white animate-pulse' : 'bg-slate-400'
                  }`}
                />
                {activeRound === 2
                  ? 'التصفية الثانية مفعّلة حالياً (الأولى متوقفة تلقائياً)'
                  : 'التصفية الأولى مفعّلة حالياً'}
              </span>
            </div>
            <p
              className={`text-xs sm:text-sm font-bold leading-relaxed ${
                activeRound === 2 ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              اختر الأوائل من كل مستوى مع استبعاد الدرجات الضعيفة أو أقل من نسبة تحددها، وعدّل أو ادمج لجان التصفية الثانية. عند تفعيل التصفية الثانية يتم تلقائياً إيقاف التصفية الأولى مع حفظ جميع تقييماتها بأمان دون أي فقدان.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => handleSaveConfig()}
              className={`min-h-[48px] px-4 py-2.5 rounded-2xl font-black text-xs sm:text-sm inline-flex items-center gap-2 cursor-pointer transition active:scale-95 border ${
                isDirty
                  ? 'bg-amber-400 hover:bg-amber-300 text-[#09152C] border-amber-500 shadow-md'
                  : activeRound === 2
                  ? 'bg-white/15 hover:bg-white/25 text-white border-white/30'
                  : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border-slate-300 dark:border-slate-700'
              }`}
            >
              <Save size={16} />
              <span>{isDirty ? 'حفظ التعديلات*' : 'حفظ الإعدادات'}</span>
            </button>

            {activeRound === 2 ? (
              <button
                type="button"
                onClick={() => handleSaveConfig(false)}
                className="min-h-[48px] px-5 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs sm:text-sm inline-flex items-center gap-2 cursor-pointer shadow-md transition active:scale-95"
              >
                <Power size={17} />
                <span>العودة للتصفية الأولى</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (totalQualifiedCount === 0) {
                    showToast(
                      'يرجى تحديد متأهل واحد على الأقل قبل تفعيل التصفية الثانية.',
                      'error'
                    );
                    return;
                  }
                  handleSaveConfig(true);
                }}
                className="min-h-[48px] px-5 py-2.5 rounded-2xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs sm:text-sm inline-flex items-center gap-2 cursor-pointer shadow-md transition active:scale-95"
              >
                <Power size={17} />
                <span>تفعيل التصفية الثانية</span>
              </button>
            )}
          </div>
        </div>

        {/* مؤشرات سريعة */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-4">
          <div
            className={`rounded-2xl p-3 border ${
              activeRound === 2
                ? 'bg-white/10 border-white/20'
                : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
            }`}
          >
            <span
              className={`block text-[11px] font-bold ${
                activeRound === 2 ? 'text-amber-200' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              إجمالي المتأهلين للثانية
            </span>
            <span className="text-xl font-black tabular-nums">{totalQualifiedCount}</span>
          </div>
          <div
            className={`rounded-2xl p-3 border ${
              activeRound === 2
                ? 'bg-white/10 border-white/20'
                : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
            }`}
          >
            <span
              className={`block text-[11px] font-bold ${
                activeRound === 2 ? 'text-amber-200' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              تقييمات التصفية الأولى
            </span>
            <span className="text-xl font-black tabular-nums">{round1EvalCount}</span>
          </div>
          <div
            className={`rounded-2xl p-3 border ${
              activeRound === 2
                ? 'bg-white/10 border-white/20'
                : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
            }`}
          >
            <span
              className={`block text-[11px] font-bold ${
                activeRound === 2 ? 'text-amber-200' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              تقييمات التصفية الثانية
            </span>
            <span className="text-xl font-black tabular-nums">{round2EvalCount}</span>
          </div>
          <div
            className={`rounded-2xl p-3 border ${
              activeRound === 2
                ? 'bg-white/10 border-white/20'
                : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
            }`}
          >
            <span
              className={`block text-[11px] font-bold ${
                activeRound === 2 ? 'text-amber-200' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              عدد المستويات
            </span>
            <span className="text-xl font-black tabular-nums">
              {(comp.levels || []).length}
            </span>
          </div>
        </div>
      </div>

      {/* إعدادات سريعة شاملة لجميع المستويات */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 p-4 shadow-xs space-y-3">
        <div className="flex items-center gap-2">
          <Sliders size={18} className="text-emerald-700 dark:text-amber-300" />
          <h4 className="font-black text-sm sm:text-base text-slate-900 dark:text-white">
            معايير التأهل السريعة (تُطبق على جميع المستويات بضغطة زر)
          </h4>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <label className="block space-y-1">
            <span className="text-xs font-black text-slate-600 dark:text-slate-300">
              عدد الأوائل من كل مستوى (0 = الكل)
            </span>
            <input
              type="number"
              min={0}
              max={500}
              value={draftConfig.defaultTopCount ?? DEFAULT_ROUND2_TOP_COUNT}
              onChange={e => {
                setDraftConfig(prev => ({
                  ...prev,
                  defaultTopCount: Math.max(0, Number(e.target.value) || 0),
                }));
                setIsDirty(true);
              }}
              className="w-full min-h-[46px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-black text-sm text-slate-900 dark:text-white"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-black text-slate-600 dark:text-slate-300">
              الحد الأدنى للنسبة المئوية (%)
            </span>
            <input
              type="number"
              min={0}
              max={100}
              value={draftConfig.defaultMinScorePercent ?? DEFAULT_ROUND2_MIN_PERCENT}
              onChange={e => {
                setDraftConfig(prev => ({
                  ...prev,
                  defaultMinScorePercent: Math.max(
                    0,
                    Math.min(100, Number(e.target.value) || 0)
                  ),
                }));
                setIsDirty(true);
              }}
              className="w-full min-h-[46px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-black text-sm text-slate-900 dark:text-white"
            />
          </label>

          <button
            type="button"
            onClick={() => {
              setDraftConfig(prev => ({
                ...prev,
                defaultExcludeWeak: !(prev.defaultExcludeWeak !== false),
              }));
              setIsDirty(true);
            }}
            className={`min-h-[46px] px-3.5 rounded-xl border-2 font-black text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition ${
              draftConfig.defaultExcludeWeak !== false
                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-500 text-emerald-800 dark:text-emerald-300'
                : 'bg-slate-50 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Check size={16} />
            <span>استبعاد «ضعيف» وغير حافظ</span>
          </button>

          <button
            type="button"
            onClick={applyDefaultsToAllLevels}
            className="min-h-[46px] px-4 rounded-xl bg-[#09152C] hover:bg-[#132952] text-amber-300 font-black text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm transition active:scale-95"
          >
            <Sparkles size={16} />
            <span>تطبيق وحساب الكل</span>
          </button>
        </div>

        {round1EvalCount === 0 && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs font-bold">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <span>
              لا توجد تقييمات في التصفية الأولى حتى الآن. بعد انتهاء تقييمات التصفية الأولى يمكنك الضغط على «تطبيق وحساب الكل» لاختيار الأوائل تلقائياً.
            </span>
          </div>
        )}
      </div>

      {/* بطاقات المستويات (اختيار المتأهلين + إدارة ودمج اللجان لكل مستوى) */}
      <div className="space-y-3">
        {(comp.levels || []).map(lvl => {
          const key = String(lvl.id);
          const rankings = rankingsByLevel[key] || [];
          const cfg: Round2LevelSettings = draftConfig.levelConfigs[key] || {
            topCount: draftConfig.defaultTopCount ?? DEFAULT_ROUND2_TOP_COUNT,
            minScorePercent:
              draftConfig.defaultMinScorePercent ?? DEFAULT_ROUND2_MIN_PERCENT,
            excludeWeak: draftConfig.defaultExcludeWeak ?? true,
            qualifiedParticipantIds: [],
            excludedParticipantIds: [],
            includedParticipantIds: [],
            committeeMode: 'same',
          };
          const excludedSet = new Set((cfg.excludedParticipantIds || []).map(Number));
          const qualifiedSet = new Set(
            (cfg.qualifiedParticipantIds || []).map(Number).filter(id => !excludedSet.has(id))
          );
          const r1Committees = resolveLevelCommittees(lvl, comp.evaluators || []);
          const activeR2Committees: CompetitionCommittee[] =
            (cfg.committeeMode === 'merged' || cfg.committeeMode === 'custom') &&
            cfg.committees &&
            cfg.committees.length > 0
              ? cfg.committees
              : r1Committees;
          const isExpanded = Number(expandedLevelId) === Number(lvl.id);
          const searchQ = levelSearchMap[key] || '';
          const filteredRankings = rankings.filter(r =>
            searchQ.trim() ? matchesArabicSmartSearch(r.participant.name, searchQ) : true
          );
          const selectedForMerge = mergeSelectionMap[key] || [];

          const committeeModeLabel =
            cfg.committeeMode === 'merged'
              ? `لجان مدمجة (${activeR2Committees.length})`
              : cfg.committeeMode === 'custom'
              ? `توزيع مخصص (${activeR2Committees.length})`
              : `نفس لجان الأولى (${r1Committees.length})`;

          return (
            <div
              key={lvl.id}
              className="bg-white dark:bg-slate-900 rounded-2xl border-2 border-slate-200 dark:border-slate-700 overflow-hidden shadow-xs"
            >
              {/* عنوان المستوى */}
              <button
                type="button"
                onClick={() => setExpandedLevelId(isExpanded ? null : Number(lvl.id))}
                className="w-full p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-right hover:bg-slate-50 dark:hover:bg-slate-800/60 transition cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 flex items-center justify-center shrink-0 font-black">
                    <Layers size={18} />
                  </span>
                  <div className="min-w-0">
                    <h4 className="font-black text-sm sm:text-base text-slate-900 dark:text-white truncate">
                      {lvl.name}
                    </h4>
                    <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      إجمالي المسجلين: {rankings.length} • المُقيّمين بالأولى:{' '}
                      {rankings.filter(r => r.evalsCount > 0).length} • {committeeModeLabel}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="px-3 py-1 rounded-xl bg-[#09152C] text-amber-300 text-xs font-black tabular-nums">
                    متأهل: {qualifiedSet.size}
                  </span>
                  {isExpanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                </div>
              </button>

              {isExpanded && (
                <div className="p-3.5 sm:p-5 border-t border-slate-200 dark:border-slate-700 space-y-5 bg-slate-50/40 dark:bg-slate-950/30">
                  {/* ضوابط التأهل لهذا المستوى */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
                    <label className="block space-y-1">
                      <span className="text-[11px] font-black text-slate-600 dark:text-slate-300">
                        عدد الأوائل لهذا المستوى
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={500}
                        value={cfg.topCount}
                        onChange={e =>
                          updateLevelCfg(Number(lvl.id), prev => ({
                            ...prev,
                            topCount: Math.max(0, Number(e.target.value) || 0),
                          }))
                        }
                        className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-black text-sm"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-black text-slate-600 dark:text-slate-300">
                        الحد الأدنى للنسبة (%)
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={cfg.minScorePercent ?? DEFAULT_ROUND2_MIN_PERCENT}
                        onChange={e =>
                          updateLevelCfg(Number(lvl.id), prev => ({
                            ...prev,
                            minScorePercent: Math.max(
                              0,
                              Math.min(100, Number(e.target.value) || 0)
                            ),
                          }))
                        }
                        className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-black text-sm"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        updateLevelCfg(Number(lvl.id), prev => ({
                          ...prev,
                          excludeWeak: !(prev.excludeWeak !== false),
                        }))
                      }
                      className={`min-h-[42px] px-3 rounded-xl border-2 font-black text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                        cfg.excludeWeak !== false
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-500 text-emerald-800 dark:text-emerald-300'
                          : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Check size={14} />
                      <span>استبعاد الضعيف</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => recalculateLevel(Number(lvl.id))}
                      className="min-h-[42px] px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles size={14} />
                      <span>إعادة حساب المتأهلين</span>
                    </button>
                  </div>

                  {/* إدارة اللجان للتصفية الثانية في هذا المستوى */}
                  <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 p-3.5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <GitMerge size={17} className="text-emerald-700 dark:text-amber-300" />
                        <h5 className="font-black text-xs sm:text-sm text-slate-900 dark:text-white">
                          لجان التصفية الثانية لهذا المستوى
                        </h5>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            ['same', 'نفس اللجان'],
                            ['merged', 'دمج لجان'],
                            ['custom', 'توزيع مخصص'],
                          ] as const
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => handleSwitchCommitteeMode(Number(lvl.id), mode)}
                            className={`min-h-[38px] px-3 py-1 rounded-xl text-xs font-black border cursor-pointer transition ${
                              cfg.committeeMode === mode
                                ? 'bg-[#09152C] text-amber-300 border-amber-400'
                                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {cfg.committeeMode === 'same' && (
                      <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                        سيتم استخدام نفس لجان التصفية الأولى ({r1Committees.map(c => c.name).join('، ') || 'لجنة واحدة'}) لتقييم المتأهلين في هذا المستوى.
                      </p>
                    )}

                    {cfg.committeeMode === 'merged' && (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleMergeCommittees(Number(lvl.id), true)}
                            className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-[#09152C] font-black text-xs inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <GitMerge size={14} />
                            <span>دمج كل لجان المستوى في لجنة واحدة</span>
                          </button>
                        </div>

                        {r1Committees.length >= 2 && (
                          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5">
                            <p className="text-[11px] font-black text-slate-600 dark:text-slate-300">
                              أو اختر لجنتين أو أكثر من لجان التصفية الأولى لدمجها معاً:
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {r1Committees.map(c => {
                                const checked = selectedForMerge.includes(Number(c.id));
                                return (
                                  <button
                                    key={c.id}
                                    type="button"
                                    onClick={() => {
                                      setMergeSelectionMap(prev => {
                                        const cur = new Set(prev[key] || []);
                                        if (cur.has(Number(c.id))) cur.delete(Number(c.id));
                                        else cur.add(Number(c.id));
                                        return { ...prev, [key]: Array.from(cur) };
                                      });
                                    }}
                                    className={`min-h-[38px] px-3 rounded-xl text-xs font-black border inline-flex items-center gap-1.5 cursor-pointer ${
                                      checked
                                        ? 'bg-emerald-700 text-white border-emerald-700'
                                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                                    }`}
                                  >
                                    {checked && <Check size={14} />}
                                    <span>{c.name}</span>
                                  </button>
                                );
                              })}
                            </div>
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                value={mergeNameMap[key] || ''}
                                onChange={e =>
                                  setMergeNameMap(prev => ({ ...prev, [key]: e.target.value }))
                                }
                                placeholder="اسم اللجنة المدمجة (اختياري)..."
                                className="flex-1 min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold"
                              />
                              <button
                                type="button"
                                onClick={() => handleMergeCommittees(Number(lvl.id), false)}
                                className="min-h-[40px] px-4 rounded-xl bg-[#09152C] text-amber-300 font-black text-xs cursor-pointer"
                              >
                                دمج اللجان المحددة
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {activeR2Committees.map(c => (
                            <div
                              key={c.id}
                              className="p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-1"
                            >
                              <div className="font-black text-xs text-emerald-900 dark:text-emerald-200">
                                {c.name}
                              </div>
                              <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                                المقيمون:{' '}
                                {(c.evaluatorIds || []).length > 0
                                  ? (c.evaluatorIds || []).map(getEvaluatorName).join('، ')
                                  : 'لم يتم تحديد مقيمين'}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {cfg.committeeMode === 'custom' && (
                      <div className="space-y-2.5">
                        <button
                          type="button"
                          onClick={() => handleAddCustomCommittee(Number(lvl.id))}
                          className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus size={14} />
                          <span>إضافة لجنة جديدة للتصفية الثانية</span>
                        </button>

                        <div className="space-y-2.5">
                          {(cfg.committees || []).map(c => (
                            <div
                              key={c.id}
                              className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2"
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={c.name}
                                  onChange={e =>
                                    handleRenameCommittee(Number(lvl.id), Number(c.id), e.target.value)
                                  }
                                  className="flex-1 min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-black"
                                />
                                {(cfg.committees || []).length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleRemoveCustomCommittee(Number(lvl.id), Number(c.id))
                                    }
                                    className="min-h-[38px] min-w-[38px] rounded-xl bg-rose-50 text-rose-700 border border-rose-200 flex items-center justify-center cursor-pointer"
                                    title="حذف اللجنة"
                                  >
                                    <Trash2 size={15} />
                                  </button>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {(comp.evaluators || []).map(ev => {
                                  const selected = (c.evaluatorIds || []).some(
                                    id => Number(id) === Number(ev.id)
                                  );
                                  return (
                                    <button
                                      key={ev.id}
                                      type="button"
                                      onClick={() =>
                                        handleToggleEvaluatorInCommittee(
                                          Number(lvl.id),
                                          Number(c.id),
                                          Number(ev.id)
                                        )
                                      }
                                      className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1 cursor-pointer ${
                                        selected
                                          ? 'bg-[#09152C] text-amber-300 border-amber-400'
                                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                                      }`}
                                    >
                                      <UserCheck size={12} />
                                      <span>{ev.name}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* قائمة المتسابقين للتصفية الثانية (ترتيب الأولى + تأهل/استبعاد يدوي + بحث ذكي) */}
                  <div className="space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <h5 className="font-black text-xs sm:text-sm text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                        <Users size={16} className="text-emerald-700 dark:text-amber-300" />
                        <span>
                          قائمة التصفية الثانية ({qualifiedSet.size} متأهل من {rankings.length})
                        </span>
                      </h5>
                      <div className="relative w-full sm:w-64">
                        <Search
                          size={15}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400"
                        />
                        <input
                          type="text"
                          value={searchQ}
                          onChange={e =>
                            setLevelSearchMap(prev => ({ ...prev, [key]: e.target.value }))
                          }
                          placeholder="ابحث باسم المتسابق..."
                          className="w-full min-h-[40px] pr-9 pl-8 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold"
                        />
                        {searchQ && (
                          <button
                            type="button"
                            onClick={() =>
                              setLevelSearchMap(prev => ({ ...prev, [key]: '' }))
                            }
                            className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                            aria-label="مسح البحث"
                          >
                            <X size={14} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="max-h-[420px] overflow-y-auto space-y-1.5 pr-0.5">
                      {filteredRankings.length === 0 ? (
                        <div className="p-6 text-center text-xs font-bold text-slate-400 bg-white dark:bg-slate-900 rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
                          لا يوجد متسابقون مطابقون للبحث في هذا المستوى.
                        </div>
                      ) : (
                        filteredRankings.map(r => {
                          const pid = Number(r.participant.id);
                          const isQualified = qualifiedSet.has(pid);
                          const assignedCommId =
                            cfg.participantCommitteeMap?.[String(pid)] ??
                            r.originalCommitteeId;

                          return (
                            <div
                              key={pid}
                              className={`p-2.5 sm:p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition ${
                                isQualified
                                  ? 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-400 dark:border-emerald-700'
                                  : r.isWeak || r.isUnmemorized
                                  ? 'bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900/60 opacity-85'
                                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => toggleParticipantInRound2(Number(lvl.id), pid)}
                                className="flex items-center gap-2.5 text-right flex-1 min-w-0 cursor-pointer"
                              >
                                <span
                                  className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 ${
                                    isQualified
                                      ? 'bg-emerald-600 border-emerald-600 text-white'
                                      : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600'
                                  }`}
                                >
                                  {isQualified && <Check size={14} />}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {r.rank !== null && (
                                      <span className="px-1.5 py-0.5 rounded-md bg-[#09152C] text-amber-300 text-[10px] font-black tabular-nums">
                                        #{r.rank}
                                      </span>
                                    )}
                                    <span className="font-black text-xs sm:text-sm text-slate-900 dark:text-white truncate">
                                      {r.participant.name}
                                    </span>
                                    {r.isUnmemorized && (
                                      <span className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-black">
                                        غير حافظ
                                      </span>
                                    )}
                                    {!r.isUnmemorized && r.isWeak && (
                                      <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-black">
                                        ضعيف
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                                    {r.evalsCount > 0
                                      ? `درجة الأولى: ${r.averageScore} (${r.percentage}%) • ${r.evalsCount} مقيّم`
                                      : 'لم يُقيّم في التصفية الأولى'}{' '}
                                    • {r.originalCommitteeName}
                                  </div>
                                </div>
                              </button>

                              {isQualified &&
                                (cfg.committeeMode === 'merged' ||
                                  cfg.committeeMode === 'custom') &&
                                activeR2Committees.length > 0 && (
                                  <select
                                    value={assignedCommId}
                                    onChange={e =>
                                      handleAssignParticipantCommittee(
                                        Number(lvl.id),
                                        pid,
                                        Number(e.target.value)
                                      )
                                    }
                                    aria-label={`لجنة التصفية الثانية لـ ${r.participant.name}`}
                                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-bold shrink-0"
                                  >
                                    {activeR2Committees.map(c => (
                                      <option key={c.id} value={c.id}>
                                        {c.name}
                                      </option>
                                    ))}
                                  </select>
                                )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
