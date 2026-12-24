import {
  Competition,
  CompetitionCommittee,
  CompetitionLevel,
  CompetitionParticipant,
  CompetitionRound,
  Round2LevelSettings,
} from '../types';
import { getEvalRound } from './cloudMergeCore';
import {
  compareArabicNames,
  resolveLevelCommittees,
  resolveParticipantCommitteeId,
} from './juzUtils';

export const DEFAULT_ROUND2_TOP_COUNT = 10;
export const DEFAULT_ROUND2_MIN_PERCENT = 60;

export const getCompetitionActiveRound = (comp?: Competition | null): CompetitionRound => {
  if (!comp) return 1;
  return comp.activeRound === 2 && Boolean(comp.round2Config?.enabled) ? 2 : 1;
};

export interface Round1ParticipantRank {
  participant: CompetitionParticipant;
  evalsCount: number;
  averageScore: number | null;
  percentage: number | null;
  isUnmemorized: boolean;
  isWeak: boolean;
  rank: number | null;
  originalCommitteeId: number;
  originalCommitteeName: string;
}

export const computeRound1RankingsForLevel = (
  comp: Competition,
  levelId: number
): Round1ParticipantRank[] => {
  const level = (comp.levels || []).find(l => Number(l.id) === Number(levelId));
  const maxScore = Math.max(1, Number(level?.maxScore) || 100);
  const committees = resolveLevelCommittees(level, comp.evaluators || []);

  const levelParticipants = (comp.participants || []).filter(
    p => Number(p.levelId) === Number(levelId)
  );
  const round1Evals = (comp.evaluations || []).filter(ev => getEvalRound(ev) === 1);

  const items: Round1ParticipantRank[] = levelParticipants.map(p => {
    const pEvals = round1Evals.filter(ev => Number(ev.participantId) === Number(p.id));
    const evalsCount = pEvals.length;
    const isUnmemorized =
      evalsCount > 0 &&
      pEvals.some(
        ev =>
          Boolean(ev.isUnmemorized) ||
          ((ev.segments || []).length > 0 &&
            (ev.segments || []).every(s => Boolean(s.isUnmemorized)))
      );

    let averageScore: number | null = null;
    let percentage: number | null = null;
    if (evalsCount > 0) {
      if (isUnmemorized) {
        averageScore = 0;
        percentage = 0;
      } else {
        const sum = pEvals.reduce((acc, ev) => acc + Number(ev.totalScore || 0), 0);
        averageScore = Number((sum / evalsCount).toFixed(2));
        percentage = Number(((averageScore / maxScore) * 100).toFixed(2));
      }
    }

    const isWeak =
      evalsCount > 0 && (isUnmemorized || (percentage !== null && percentage < 60));
    const origCommId = resolveParticipantCommitteeId(p, committees);
    const origComm = committees.find(c => Number(c.id) === Number(origCommId));

    return {
      participant: p,
      evalsCount,
      averageScore,
      percentage,
      isUnmemorized,
      isWeak,
      rank: null,
      originalCommitteeId: Number(origCommId || committees[0]?.id || 1),
      originalCommitteeName: origComm?.name || 'اللجنة الأولى',
    };
  });

  // Sort evaluated memorized first by score desc, then unmemorized, then unevaluated alphabetically
  items.sort((a, b) => {
    const aEval = a.evalsCount > 0 && !a.isUnmemorized;
    const bEval = b.evalsCount > 0 && !b.isUnmemorized;
    if (aEval && !bEval) return -1;
    if (!aEval && bEval) return 1;
    if (aEval && bEval) {
      const diff = (b.averageScore ?? 0) - (a.averageScore ?? 0);
      if (diff !== 0) return diff;
    }
    if (a.evalsCount > 0 && b.evalsCount === 0) return -1;
    if (a.evalsCount === 0 && b.evalsCount > 0) return 1;
    return compareArabicNames(a.participant.name, b.participant.name);
  });

  let currentRank = 0;
  let lastScore: number | null = null;
  items.forEach((item, idx) => {
    if (item.evalsCount > 0 && !item.isUnmemorized && item.averageScore !== null) {
      if (lastScore === null || item.averageScore < lastScore) {
        currentRank = idx + 1;
        lastScore = item.averageScore;
      }
      item.rank = currentRank;
    }
  });

  return items;
};

export const computeQualifiedIdsFromRankings = (
  rankings: Round1ParticipantRank[],
  options: {
    topCount: number;
    minScorePercent: number;
    excludeWeak: boolean;
    excludedIds?: number[];
    includedIds?: number[];
  }
): number[] => {
  const excludedSet = new Set((options.excludedIds || []).map(Number));
  const includedSet = new Set((options.includedIds || []).map(Number));
  const minPct = Number.isFinite(Number(options.minScorePercent))
    ? Math.max(0, Math.min(100, Number(options.minScorePercent)))
    : 0;
  const topN = Number(options.topCount) > 0 ? Math.floor(Number(options.topCount)) : 0;

  const eligible = rankings.filter(r => {
    if (r.evalsCount === 0) return false;
    if (r.isUnmemorized) return false;
    if (options.excludeWeak && r.isWeak) return false;
    if (r.percentage === null || r.percentage < minPct) return false;
    return true;
  });

  const autoSelected = topN > 0 ? eligible.slice(0, topN) : eligible;
  const resultSet = new Set<number>();
  autoSelected.forEach(r => {
    const pid = Number(r.participant.id);
    if (!excludedSet.has(pid)) resultSet.add(pid);
  });

  includedSet.forEach(pid => {
    if (!excludedSet.has(pid) && rankings.some(r => Number(r.participant.id) === pid)) {
      resultSet.add(pid);
    }
  });

  return Array.from(resultSet);
};

export const getRound2LevelSettings = (
  comp: Competition,
  levelId: number
): Round2LevelSettings | undefined => {
  return comp.round2Config?.levelConfigs?.[String(levelId)];
};

export const getRound2QualifiedIdSet = (
  comp: Competition,
  levelId: number
): Set<number> => {
  const cfg = getRound2LevelSettings(comp, levelId);
  if (!cfg) return new Set<number>();
  const excluded = new Set((cfg.excludedParticipantIds || []).map(Number));
  const set = new Set<number>();
  (cfg.qualifiedParticipantIds || []).forEach(id => {
    const num = Number(id);
    if (!excluded.has(num)) set.add(num);
  });
  return set;
};

export const isParticipantQualifiedForRound2 = (
  comp: Competition,
  participant: { id: number; levelId: number }
): boolean => {
  const set = getRound2QualifiedIdSet(comp, Number(participant.levelId));
  return set.has(Number(participant.id));
};

export const resolveRoundCommitteesForLevel = (
  comp: Competition,
  level: CompetitionLevel | undefined,
  round: CompetitionRound
): CompetitionCommittee[] => {
  if (!level) return [];
  if (round === 2) {
    const r2Cfg = getRound2LevelSettings(comp, Number(level.id));
    if (
      r2Cfg &&
      (r2Cfg.committeeMode === 'merged' || r2Cfg.committeeMode === 'custom') &&
      Array.isArray(r2Cfg.committees) &&
      r2Cfg.committees.length > 0
    ) {
      return r2Cfg.committees;
    }
  }
  return resolveLevelCommittees(level, comp.evaluators || []);
};

export const resolveRoundParticipantCommitteeId = (
  comp: Competition,
  participant: CompetitionParticipant,
  committees: CompetitionCommittee[],
  round: CompetitionRound
): number => {
  if (round === 2) {
    const r2Cfg = getRound2LevelSettings(comp, Number(participant.levelId));
    if (r2Cfg && (r2Cfg.committeeMode === 'merged' || r2Cfg.committeeMode === 'custom')) {
      const mapped = r2Cfg.participantCommitteeMap?.[String(participant.id)];
      if (
        mapped !== undefined &&
        committees.some(c => Number(c.id) === Number(mapped))
      ) {
        return Number(mapped);
      }
    }
  }
  return resolveParticipantCommitteeId(participant, committees);
};

export const buildMergedRound2Committees = (
  comp: Competition,
  level: CompetitionLevel,
  selectedR1CommitteeIds: number[],
  mergedName?: string
): {
  committees: CompetitionCommittee[];
  participantCommitteeMap: Record<string, number>;
} => {
  const r1Committees = resolveLevelCommittees(level, comp.evaluators || []);
  const selectedSet = new Set(selectedR1CommitteeIds.map(Number));
  const toMerge = r1Committees.filter(c => selectedSet.has(Number(c.id)));
  const remaining = r1Committees.filter(c => !selectedSet.has(Number(c.id)));

  if (toMerge.length === 0) {
    return {
      committees: r1Committees.map(c => ({
        ...c,
        evaluatorIds: [...(c.evaluatorIds || [])],
      })),
      participantCommitteeMap: {},
    };
  }

  const mergedEvaluatorIds = Array.from(
    new Set(
      toMerge.flatMap(c => [
        ...(c.evaluatorIds || []).map(Number),
        ...(c.headEvaluatorId !== undefined ? [Number(c.headEvaluatorId)] : []),
      ])
    )
  ).filter(id => Number.isFinite(id) && id > 0);

  const nextId =
    Math.max(0, ...r1Committees.map(c => Number(c.id) || 0)) + 1;
  const fallbackName =
    toMerge.length === r1Committees.length
      ? 'لجنة التصفية الثانية الموحدة'
      : `اللجنة المدمجة (${toMerge.map(c => c.name).join(' + ')})`;

  const mergedCommittee: CompetitionCommittee = {
    id: nextId,
    name: (mergedName || '').trim() || fallbackName,
    headEvaluatorId: toMerge[0]?.headEvaluatorId ?? mergedEvaluatorIds[0],
    evaluatorIds: mergedEvaluatorIds,
  };

  const nextCommittees: CompetitionCommittee[] = [
    ...remaining.map(c => ({
      ...c,
      evaluatorIds: [...(c.evaluatorIds || [])],
    })),
    mergedCommittee,
  ];

  const participantCommitteeMap: Record<string, number> = {};
  (comp.participants || [])
    .filter(p => Number(p.levelId) === Number(level.id))
    .forEach(p => {
      const origCommId = Number(resolveParticipantCommitteeId(p, r1Committees));
      participantCommitteeMap[String(p.id)] = selectedSet.has(origCommId)
        ? nextId
        : origCommId;
    });

  return {
    committees: nextCommittees,
    participantCommitteeMap,
  };
};

export const countEvaluationsForRound = (
  comp: Competition,
  round: CompetitionRound
): number => {
  return (comp.evaluations || []).filter(ev => getEvalRound(ev) === round).length;
};
