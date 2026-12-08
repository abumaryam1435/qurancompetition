export interface EvaluationTombstoneMeta {
  evaluationsResetAt?: number;
  deletedEvalTombstones?: Record<string, number>;
}

export interface ParticipantCloudPatch {
  participantId: number | string;
  juzsOrSurahs?: string;
  isUnmemorized?: boolean;
  passageSeed?: number;
}

export interface CloudSyncStatePayload {
  competitions: any[];
  users: any[];
  globalEvaluators: any[];
  config: Record<string, any> | null;
  updatedAt: number;
}

export const normalizeToArraySafe = (val: any): any[] => {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter(item => item !== null && item !== undefined);
  if (typeof val === 'object') {
    return Object.values(val).filter(item => item !== null && item !== undefined);
  }
  return [];
};

export const evalPairTombstoneKey = (evaluatorId: any, participantId: any): string =>
  `${Number(evaluatorId || 0)}_${Number(participantId || 0)}`;

export const isEvalSuppressedByTombstone = (comp: any, evalItem: any): boolean => {
  if (!comp || !evalItem) return false;
  const evalTs = Number(evalItem?.timestamp || 0);
  const resetAt = Number(comp?.evaluationsResetAt || 0);
  if (resetAt > 0 && evalTs <= resetAt) {
    return true;
  }
  const tombstones = comp?.deletedEvalTombstones;
  if (tombstones && typeof tombstones === 'object') {
    const pairKey = evalPairTombstoneKey(evalItem?.evaluatorId, evalItem?.participantId);
    const pairDeletedAt = Number(tombstones[pairKey] || 0);
    if (pairDeletedAt > 0 && evalTs <= pairDeletedAt) {
      return true;
    }
    if (evalItem?.id !== undefined && evalItem?.id !== null) {
      const idKey = `id_${String(evalItem.id)}`;
      const idDeletedAt = Number(tombstones[idKey] || 0);
      if (idDeletedAt > 0 && evalTs <= idDeletedAt) {
        return true;
      }
    }
  }
  return false;
};

export const pruneEvalTombstonesMap = (
  raw: Record<string, number> | undefined,
  now: number
): Record<string, number> => {
  if (!raw || typeof raw !== 'object') return {};
  const maxAgeMs = 7 * 24 * 60 * 60 * 1000;
  const entries = Object.entries(raw)
    .filter(([, ts]) => Number.isFinite(Number(ts)) && now - Number(ts) <= maxAgeMs)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, 400);
  const pruned: Record<string, number> = {};
  for (const [k, v] of entries) {
    pruned[k] = Number(v);
  }
  return pruned;
};

export const stripInternalShardMetaSafe = (comp: any): any => {
  if (!comp || typeof comp !== 'object') return comp;
  if (
    comp._evalShardsCount === undefined &&
    comp._isIncompleteStub === undefined &&
    comp._storedInSeparateDoc === undefined
  ) {
    return comp;
  }
  const copy = { ...comp };
  delete copy._evalShardsCount;
  delete copy._isIncompleteStub;
  delete copy._storedInSeparateDoc;
  return copy;
};

export const mergeEvaluationsArraysSafe = (arrays: any[][], compForTombstone?: any): any[] => {
  const byPair = new Map<string, any>();
  for (const arr of arrays) {
    if (!Array.isArray(arr)) continue;
    for (const ev of arr) {
      if (!ev || ev.participantId === undefined || ev.evaluatorId === undefined) continue;
      if (compForTombstone && isEvalSuppressedByTombstone(compForTombstone, ev)) {
        continue;
      }
      const key = `${Number(ev.evaluatorId)}_${Number(ev.participantId)}`;
      const prev = byPair.get(key);
      if (!prev || Number(ev.timestamp || 0) >= Number(prev.timestamp || 0)) {
        byPair.set(key, ev);
      }
    }
  }
  return Array.from(byPair.values());
};

export const applyParticipantPatchSafe = (
  participants: any[],
  patch?: ParticipantCloudPatch
): { participants: any[]; changed: boolean } => {
  const list = Array.isArray(participants) ? participants : [];
  if (!patch) return { participants: list, changed: false };
  let changed = false;
  const updated = list.map((p: any) => {
    if (Number(p?.id) !== Number(patch.participantId)) return p;
    const nextJuzs = patch.juzsOrSurahs !== undefined ? patch.juzsOrSurahs : p.juzsOrSurahs;
    const nextUnmem = patch.isUnmemorized !== undefined ? patch.isUnmemorized : p.isUnmemorized;
    const nextSeed = patch.passageSeed !== undefined ? patch.passageSeed : p.passageSeed;
    if (
      String(nextJuzs || '').trim() === String(p.juzsOrSurahs || '').trim() &&
      Boolean(nextUnmem) === Boolean(p.isUnmemorized) &&
      Number(nextSeed || 0) === Number(p.passageSeed || 0)
    ) {
      return p;
    }
    changed = true;
    return {
      ...p,
      ...(patch.juzsOrSurahs !== undefined ? { juzsOrSurahs: patch.juzsOrSurahs } : {}),
      ...(patch.isUnmemorized !== undefined ? { isUnmemorized: patch.isUnmemorized } : {}),
      ...(patch.passageSeed !== undefined ? { passageSeed: patch.passageSeed } : {}),
    };
  });
  return { participants: changed ? updated : list, changed };
};

export const mergeSingleCompetitionPairZeroLoss = (
  primaryComp: any,
  incomingComp: any,
  preferIncomingStructure: boolean = false
): any => {
  if (!primaryComp) return stripInternalShardMetaSafe(incomingComp);
  if (!incomingComp) return stripInternalShardMetaSafe(primaryComp);

  const now = Date.now();
  const mergedResetAt =
    Math.max(
      Number(primaryComp?.evaluationsResetAt || 0),
      Number(incomingComp?.evaluationsResetAt || 0)
    ) || undefined;
  const mergedTombstones = pruneEvalTombstonesMap(
    {
      ...(primaryComp?.deletedEvalTombstones || {}),
      ...(incomingComp?.deletedEvalTombstones || {}),
    },
    now
  );
  const tombstoneMeta: EvaluationTombstoneMeta = {
    evaluationsResetAt: mergedResetAt,
    deletedEvalTombstones: mergedTombstones,
  };
  const mergedEvals = mergeEvaluationsArraysSafe(
    [primaryComp?.evaluations || [], incomingComp?.evaluations || []],
    tombstoneMeta
  );

  const primaryParts = Array.isArray(primaryComp?.participants) ? primaryComp.participants : [];
  const incomingParts = Array.isArray(incomingComp?.participants) ? incomingComp.participants : [];
  const finalParticipants = preferIncomingStructure
    ? incomingParts.length > 0 || primaryParts.length === 0
      ? incomingParts
      : primaryParts
    : incomingParts.length > primaryParts.length
    ? incomingParts
    : primaryParts;

  const primaryLevels = Array.isArray(primaryComp?.levels) ? primaryComp.levels : [];
  const incomingLevels = Array.isArray(incomingComp?.levels) ? incomingComp.levels : [];
  const baseObj = preferIncomingStructure
    ? { ...primaryComp, ...incomingComp }
    : incomingLevels.length > primaryLevels.length
    ? { ...primaryComp, ...incomingComp }
    : primaryLevels.length > 0
    ? { ...incomingComp, ...primaryComp }
    : { ...primaryComp, ...incomingComp };

  return stripInternalShardMetaSafe({
    ...baseObj,
    participants: finalParticipants,
    evaluations: mergedEvals,
    ...(mergedResetAt !== undefined ? { evaluationsResetAt: mergedResetAt } : {}),
    ...(Object.keys(mergedTombstones).length > 0
      ? { deletedEvalTombstones: mergedTombstones }
      : {}),
  });
};

export const mergeCompetitionsZeroLoss = (
  primaryList: any[],
  secondaryList: any[],
  options?: { preferSecondaryStructure?: boolean; authoritativeSecondaryIds?: string[] }
): any[] => {
  const byId = new Map<string, any>();
  const orderedIds: string[] = [];

  const register = (comp: any, isSecondary: boolean) => {
    if (!comp || !comp.id || comp._isIncompleteStub) return;
    const cid = String(comp.id);
    if (!byId.has(cid)) {
      orderedIds.push(cid);
      byId.set(cid, stripInternalShardMetaSafe(comp));
      return;
    }
    const existing = byId.get(cid);
    byId.set(
      cid,
      mergeSingleCompetitionPairZeroLoss(
        existing,
        comp,
        isSecondary && Boolean(options?.preferSecondaryStructure)
      )
    );
  };

  normalizeToArraySafe(primaryList).forEach(c => register(c, false));
  normalizeToArraySafe(secondaryList).forEach(c => register(c, true));

  if (Array.isArray(options?.authoritativeSecondaryIds)) {
    const allowed = new Set(options.authoritativeSecondaryIds.map(String));
    return orderedIds
      .filter(id => allowed.has(id))
      .map(id => byId.get(id))
      .filter(Boolean);
  }

  return orderedIds.map(id => byId.get(id)).filter(Boolean);
};

export const applySingleEvaluationToStateCompetitions = (
  competitions: any[],
  compId: string | number,
  cleanEval: any,
  participantPatch?: ParticipantCloudPatch
): any[] => {
  return normalizeToArraySafe(competitions).map((comp: any) => {
    if (String(comp?.id) !== String(compId)) return comp;
    if (isEvalSuppressedByTombstone(comp, cleanEval)) return comp;

    const currentEvals = Array.isArray(comp.evaluations) ? [...comp.evaluations] : [];
    const existingIdx = currentEvals.findIndex(
      (ev: any) =>
        Number(ev?.participantId) === Number(cleanEval?.participantId) &&
        Number(ev?.evaluatorId) === Number(cleanEval?.evaluatorId)
    );
    if (existingIdx >= 0) {
      if (Number(cleanEval?.timestamp || 0) >= Number(currentEvals[existingIdx]?.timestamp || 0)) {
        currentEvals[existingIdx] = cleanEval;
      }
    } else {
      currentEvals.push(cleanEval);
    }

    const { participants } = applyParticipantPatchSafe(comp.participants, participantPatch);
    return {
      ...comp,
      evaluations: currentEvals,
      participants,
    };
  });
};

export interface DeleteEvalOpRequest {
  compId: string;
  mode: 'single' | 'selected' | 'participant' | 'all';
  evaluationId?: string | number;
  evaluationIds?: Array<string | number>;
  participantId?: number;
  targetPairs?: Array<{ evaluatorId: number; participantId: number; id?: string | number }>;
}

const matchesDeleteOp = (ev: any, req: DeleteEvalOpRequest): boolean => {
  if (!ev) return false;
  if (req.mode === 'all') return true;
  if (req.mode === 'participant') {
    return Number(ev.participantId) === Number(req.participantId);
  }
  const targetIdSet = new Set<string>();
  if (req.evaluationId !== undefined && req.evaluationId !== null) {
    targetIdSet.add(String(req.evaluationId));
  }
  if (Array.isArray(req.evaluationIds)) {
    req.evaluationIds.forEach(id => {
      if (id !== undefined && id !== null) targetIdSet.add(String(id));
    });
  }
  if (targetIdSet.size > 0 && ev.id !== undefined && ev.id !== null && targetIdSet.has(String(ev.id))) {
    return true;
  }
  if (Array.isArray(req.targetPairs) && req.targetPairs.length > 0) {
    return req.targetPairs.some(
      tp =>
        Number(tp.evaluatorId) === Number(ev.evaluatorId) &&
        Number(tp.participantId) === Number(ev.participantId)
    );
  }
  return false;
};

export const applyDeleteEvaluationOpToCompetitions = (
  competitions: any[],
  req: DeleteEvalOpRequest,
  now: number
): any[] => {
  return normalizeToArraySafe(competitions).map((comp: any) => {
    if (String(comp?.id) !== String(req.compId)) return comp;
    const currentEvals = Array.isArray(comp.evaluations) ? comp.evaluations : [];
    const removedEvals = currentEvals.filter((ev: any) => matchesDeleteOp(ev, req));
    const nextEvals = currentEvals.filter((ev: any) => !matchesDeleteOp(ev, req));
    const prevTombstones = pruneEvalTombstonesMap(comp.deletedEvalTombstones, now);
    const nextTombstones: Record<string, number> = { ...prevTombstones };

    const affectedParticipantIds = new Set<number>(
      removedEvals.map((ev: any) => Number(ev.participantId)).filter(Boolean)
    );
    if (req.mode === 'participant' && req.participantId) {
      affectedParticipantIds.add(Number(req.participantId));
    }
    if (Array.isArray(req.targetPairs)) {
      req.targetPairs.forEach(tp => {
        if (tp.participantId) affectedParticipantIds.add(Number(tp.participantId));
      });
    }

    const updatedParticipants = (Array.isArray(comp.participants) ? comp.participants : []).map(
      (p: any) => {
        if (req.mode === 'all') {
          return p?.isUnmemorized ? { ...p, isUnmemorized: false } : p;
        }
        if (affectedParticipantIds.has(Number(p?.id))) {
          const remForPart = nextEvals.filter(
            (e: any) => Number(e.participantId) === Number(p.id)
          );
          const stillUnmemorized =
            remForPart.length > 0 &&
            remForPart.some(
              (e: any) =>
                Boolean(e.isUnmemorized) ||
                ((e.segments || []).length > 0 &&
                  (e.segments || []).every((s: any) => Boolean(s.isUnmemorized)))
            );
          return Boolean(p?.isUnmemorized) === stillUnmemorized
            ? p
            : { ...p, isUnmemorized: stillUnmemorized };
        }
        return p;
      }
    );

    let nextResetAt = Number(comp.evaluationsResetAt || 0) || undefined;
    if (req.mode === 'all') {
      nextResetAt = Math.max(Number(nextResetAt || 0), now);
    } else {
      removedEvals.forEach((ev: any) => {
        nextTombstones[evalPairTombstoneKey(ev.evaluatorId, ev.participantId)] = now;
        if (ev.id !== undefined && ev.id !== null) {
          nextTombstones[`id_${String(ev.id)}`] = now;
        }
      });
      if (Array.isArray(req.targetPairs)) {
        req.targetPairs.forEach(tp => {
          nextTombstones[evalPairTombstoneKey(tp.evaluatorId, tp.participantId)] = now;
          if (tp.id !== undefined && tp.id !== null) {
            nextTombstones[`id_${String(tp.id)}`] = now;
          }
        });
      }
      if (req.evaluationId !== undefined && req.evaluationId !== null) {
        nextTombstones[`id_${String(req.evaluationId)}`] = now;
      }
      if (Array.isArray(req.evaluationIds)) {
        req.evaluationIds.forEach(id => {
          if (id !== undefined && id !== null) {
            nextTombstones[`id_${String(id)}`] = now;
          }
        });
      }
    }

    return {
      ...comp,
      participants: updatedParticipants,
      evaluations: nextEvals,
      ...(nextResetAt !== undefined ? { evaluationsResetAt: nextResetAt } : {}),
      ...(Object.keys(nextTombstones).length > 0
        ? { deletedEvalTombstones: pruneEvalTombstonesMap(nextTombstones, now) }
        : {}),
    };
  });
};

export const createEmptyCloudSyncState = (): CloudSyncStatePayload => ({
  competitions: [],
  users: [],
  globalEvaluators: [],
  config: null,
  updatedAt: 0,
});

export const applyCloudSyncOperation = (
  existingInput: Partial<CloudSyncStatePayload> | null | undefined,
  op: any
): CloudSyncStatePayload => {
  const now = Date.now();
  const base: CloudSyncStatePayload = {
    competitions: normalizeToArraySafe(existingInput?.competitions),
    users: normalizeToArraySafe(existingInput?.users),
    globalEvaluators: normalizeToArraySafe(existingInput?.globalEvaluators),
    config:
      existingInput?.config && typeof existingInput.config === 'object'
        ? existingInput.config
        : null,
    updatedAt: Number(existingInput?.updatedAt || 0),
  };

  if (!op || typeof op !== 'object') {
    return base;
  }

  const next: CloudSyncStatePayload = {
    ...base,
    updatedAt: Math.max(now, base.updatedAt + 1),
  };

  if (op.type === 'commit_evaluation' && op.compId && op.newEval) {
    next.competitions = applySingleEvaluationToStateCompetitions(
      base.competitions,
      op.compId,
      op.newEval,
      op.participantPatch
    );
    return next;
  }

  if (op.type === 'delete_evaluations' && op.request?.compId) {
    next.competitions = applyDeleteEvaluationOpToCompetitions(
      base.competitions,
      op.request as DeleteEvalOpRequest,
      now
    );
    return next;
  }

  if (op.type === 'set_users' && Array.isArray(op.users)) {
    if (op.users.length > 0) next.users = op.users;
    return next;
  }

  if (op.type === 'set_global_evaluators' && Array.isArray(op.globalEvaluators)) {
    next.globalEvaluators = op.globalEvaluators;
    return next;
  }

  if (op.type === 'set_config' && op.config && typeof op.config === 'object') {
    next.config = { ...(base.config || {}), ...op.config };
    return next;
  }

  // Default / sync_state / replace_competitions
  if (op.competitions !== undefined) {
    const incomingComps = normalizeToArraySafe(op.competitions);
    if (op.allowEmptyReset && incomingComps.length === 0) {
      next.competitions = [];
    } else if (op.authoritativeReplace) {
      next.competitions = mergeCompetitionsZeroLoss(base.competitions, incomingComps, {
        preferSecondaryStructure: true,
        authoritativeSecondaryIds: incomingComps.map((c: any) => String(c?.id || '')).filter(Boolean),
      });
    } else {
      next.competitions = mergeCompetitionsZeroLoss(base.competitions, incomingComps);
    }
  }

  if (Array.isArray(op.users) && op.users.length > 0) {
    next.users = op.users;
  }
  if (Array.isArray(op.globalEvaluators) && op.globalEvaluators.length > 0) {
    next.globalEvaluators = op.globalEvaluators;
  }
  if (op.config && typeof op.config === 'object') {
    next.config = { ...(base.config || {}), ...op.config };
  }

  return next;
};
