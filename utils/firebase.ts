import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import {
  getFirestore,
  initializeFirestore,
  Firestore,
  doc,
  setDoc,
  getDoc,
  deleteDoc,
  onSnapshot,
  getDocFromServer,
  Unsubscribe,
} from 'firebase/firestore';
import { getAuth, Auth } from 'firebase/auth';
import firebaseAppletConfig from '../firebase-applet-config.json';
import type { Competition, DeletedCompetitionBackupMeta } from '../types';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

/**
 * إعدادات الاتصال الفعلي الموحد بقاعدة بيانات Firebase Firestore
 * تُقرأ مباشرة من firebase-applet-config.json الخاص بحساب المستخدم الحالي
 * لضمان التزامن الفوري اللحظي (Realtime) بين المشرف وجميع المقيمين من أي جهاز وفي أي متصفح
 */
export const HARDCODED_FIREBASE_CONFIG = {
  ...firebaseAppletConfig,
};

let firebaseApp: FirebaseApp;
if (getApps().length > 0) {
  firebaseApp = getApp();
} else {
  firebaseApp = initializeApp(HARDCODED_FIREBASE_CONFIG);
}

/* CRITICAL: The app will break without this line */
let firestoreInstance: Firestore;
try {
  firestoreInstance = initializeFirestore(
    firebaseApp,
    {
      experimentalAutoDetectLongPolling: true,
    },
    HARDCODED_FIREBASE_CONFIG.firestoreDatabaseId
  );
} catch {
  firestoreInstance = getFirestore(
    firebaseApp,
    HARDCODED_FIREBASE_CONFIG.firestoreDatabaseId
  );
}

export const rawFirestore: Firestore = firestoreInstance;
export const auth: Auth = getAuth(firebaseApp);

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map(provider => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

/**
 * Validate Connection to Firestore on boot (runs once on startup)
 */
export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(rawFirestore, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore offline: Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}

testFirestoreConnection().catch(() => {});

export const sanitizeForFirebase = (obj: any): any => {
  if (obj === undefined) return null;
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    return obj.map(item => sanitizeForFirebase(item));
  }
  const cleaned: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      cleaned[k] = sanitizeForFirebase(v);
    }
  }
  return cleaned;
};

const normalizeToArray = (val: any): any[] => {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter(item => item !== null && item !== undefined);
  if (typeof val === 'object') {
    return Object.values(val).filter(item => item !== null && item !== undefined);
  }
  return [];
};

const broadcastChannel =
  typeof window !== 'undefined' && 'BroadcastChannel' in window
    ? new BroadcastChannel('quran_competition_firestore_sync')
    : null;

const PENDING_CLOUD_EVALUATIONS_KEY = 'quran_pending_cloud_evaluations_v1';

export interface PendingCloudEvaluationItem {
  key: string;
  compId: string;
  newEval: any;
  participantPatch?: {
    participantId: number | string;
    juzsOrSurahs?: string;
    isUnmemorized?: boolean;
    passageSeed?: number;
  };
  queuedAt: number;
}

export const getPendingCloudEvaluations = (): PendingCloudEvaluationItem[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PENDING_CLOUD_EVALUATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const savePendingCloudEvaluations = (items: PendingCloudEvaluationItem[]) => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PENDING_CLOUD_EVALUATIONS_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent('quran-pending-evals-changed'));
  } catch {}
};

const evalPairTombstoneKey = (evaluatorId: any, participantId: any): string =>
  `${Number(evaluatorId || 0)}_${Number(participantId || 0)}`;

const isEvaluationSuppressedByTombstone = (comp: any, evalItem: any): boolean => {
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

const pruneEvalTombstones = (
  raw: Record<string, number> | undefined,
  now: number
): Record<string, number> => {
  if (!raw || typeof raw !== 'object') return {};
  const maxAgeMs = 7 * 24 * 60 * 60 * 1000; // 7 أيام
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

export interface DeleteEvaluationsRequest {
  compId: string;
  mode: 'single' | 'selected' | 'participant' | 'all';
  evaluationId?: string | number;
  evaluationIds?: Array<string | number>;
  participantId?: number;
  targetPairs?: Array<{ evaluatorId: number; participantId: number; id?: string | number }>;
}

const matchesDeleteRequest = (ev: any, req: DeleteEvaluationsRequest): boolean => {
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

const purgePendingQueueForDelete = (req: DeleteEvaluationsRequest) => {
  const pending = getPendingCloudEvaluations();
  if (pending.length === 0) return;
  const remaining = pending.filter(item => {
    if (String(item.compId) !== String(req.compId)) return true;
    return !matchesDeleteRequest(item.newEval, req);
  });
  if (remaining.length !== pending.length) {
    savePendingCloudEvaluations(remaining);
  }
};

const mergeSingleEvalIntoCompetitionsList = (
  comps: any[],
  compId: number | string,
  cleanEval: any,
  participantPatch?: {
    participantId: number | string;
    juzsOrSurahs?: string;
    isUnmemorized?: boolean;
    passageSeed?: number;
  },
  respectTombstones: boolean = false
): any[] => {
  return comps.map((c: any) => {
    if (String(c?.id) !== String(compId)) return c;
    if (respectTombstones && isEvaluationSuppressedByTombstone(c, cleanEval)) {
      return c;
    }
    const currentEvals = Array.isArray(c.evaluations) ? [...c.evaluations] : [];
    const existingIdx = currentEvals.findIndex(
      (ev: any) =>
        Number(ev?.participantId) === Number(cleanEval.participantId) &&
        Number(ev?.evaluatorId) === Number(cleanEval.evaluatorId)
    );
    if (existingIdx >= 0) {
      if (Number(cleanEval.timestamp || 0) >= Number(currentEvals[existingIdx]?.timestamp || 0)) {
        currentEvals[existingIdx] = cleanEval;
      }
    } else {
      currentEvals.push(cleanEval);
    }

    let updatedParticipants = Array.isArray(c.participants) ? [...c.participants] : [];
    if (participantPatch) {
      updatedParticipants = updatedParticipants.map((p: any) => {
        if (Number(p?.id) !== Number(participantPatch.participantId)) return p;
        return sanitizeForFirebase({
          ...p,
          ...(participantPatch.juzsOrSurahs !== undefined
            ? { juzsOrSurahs: participantPatch.juzsOrSurahs }
            : {}),
          ...(participantPatch.isUnmemorized !== undefined
            ? { isUnmemorized: participantPatch.isUnmemorized }
            : {}),
          ...(participantPatch.passageSeed !== undefined
            ? { passageSeed: participantPatch.passageSeed }
            : {}),
        });
      });
    }

    return {
      ...c,
      evaluations: currentEvals,
      participants: updatedParticipants,
    };
  });
};

const mergeAllPendingEvaluationsIntoList = (comps: any[]): any[] => {
  const pending = getPendingCloudEvaluations();
  if (pending.length === 0) return comps;
  let merged = [...comps];
  const validPending: PendingCloudEvaluationItem[] = [];
  let droppedAny = false;

  for (const item of pending) {
    const targetComp = merged.find((c: any) => String(c?.id) === String(item.compId));
    if (targetComp && isEvaluationSuppressedByTombstone(targetComp, item.newEval)) {
      droppedAny = true;
      continue;
    }
    validPending.push(item);
    merged = mergeSingleEvalIntoCompetitionsList(
      merged,
      item.compId,
      item.newEval,
      item.participantPatch,
      true
    );
  }

  if (droppedAny) {
    savePendingCloudEvaluations(validPending);
  }
  return merged;
};

const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> => {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('CLOUD_TIMEOUT'));
    }, ms);
    promise
      .then(val => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch(err => {
        clearTimeout(timer);
        reject(err);
      });
  });
};

/**
 * محول فوري حقيقي (Realtime Adapter) يعمل فوق Firestore بمزامنة لحظية مستقرة عبر onSnapshot
 * بدون تكرار فتح وإغلاق المستمعين لتجنب تعارض WatchChangeAggregator (ID: b815 / ca9).
 */
class FirestoreRealtimeDbAdapter {
  private listeners: Map<string, Set<(snap: { val: () => any; exists: () => boolean }) => void>> =
    new Map();
  private unsubs: Map<string, Unsubscribe> = new Map();
  private isOnline = true;
  private memoryCache: Record<string, any> = {};
  private lastCompUpdatedAt = 0;
  private hasLoadedCompetitionsFromCloud = false;
  private cloudCompetitionsDocExists: boolean | null = null;
  private isFlushingPending = false;
  private hydrateGeneration = 0;
  private quotaExceededUntil = 0;
  private lastWrittenCompHashById: Map<string, string> = new Map();
  private splitCompUnsubs: Map<string, Unsubscribe> = new Map();
  private splitCompDataById: Map<string, any> = new Map();
  private lastSplitStubs: any[] = [];
  private activeCloudWriteCount = 0;

  private isQuotaExceededError(err: any): boolean {
    const code = String(err?.code || '').toLowerCase();
    const msg = String(err?.message || err || '').toLowerCase();
    return (
      code.includes('resource-exhausted') ||
      msg.includes('resource-exhausted') ||
      msg.includes('quota limit exceeded') ||
      msg.includes('quota exceeded')
    );
  }

  private markQuotaExceededIfApplicable(err: any): boolean {
    if (this.isQuotaExceededError(err)) {
      // إيقاف إعادة المحاولات التلقائية مؤقتاً لمنع إغراق السحابة عند نفاد الحصة اليومية
      this.quotaExceededUntil = Date.now() + 5 * 60 * 1000;
      return true;
    }
    return false;
  }

  public isQuotaCoolingDown(): boolean {
    return Date.now() < this.quotaExceededUntil;
  }

  constructor() {
    this.initDocListeners();
    this.initBroadcastChannel();
    this.initOnlineRecovery();
  }

  private initOnlineRecovery() {
    if (typeof window === 'undefined') return;
    window.addEventListener('online', () => {
      this.markConnected();
      this.flushPendingEvaluations().catch(() => {});
    });
    setInterval(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        const pending = getPendingCloudEvaluations();
        if (pending.length > 0 && !this.isFlushingPending) {
          this.flushPendingEvaluations().catch(() => {});
        }
      }
    }, 10000);
  }

  private markConnected() {
    const wasOffline = !this.isOnline;
    if (!this.isOnline) {
      this.isOnline = true;
    }
    this.notify('.info/connected', true);
    if (wasOffline) {
      this.flushPendingEvaluations().catch(() => {});
    }
  }

  private initBroadcastChannel() {
    if (!broadcastChannel) return;
    broadcastChannel.onmessage = event => {
      try {
        const { path, value, updatedAt } = event.data || {};
        if (path && value !== undefined) {
          if (path === 'data/competitions' && updatedAt && updatedAt <= this.lastCompUpdatedAt) {
            return;
          }
          if (updatedAt) this.lastCompUpdatedAt = updatedAt;
          this.memoryCache[path] = value;
          this.notify(path, value);
        }
      } catch (e) {
        console.warn('Broadcast channel sync note:', e);
      }
    };
  }

  private initDocListeners() {
    this.listenToCompetitions();
    this.listenToConfig();
    this.listenToUsers();
    this.listenToEvaluators();
  }

  private async hydrateCompetitionsList(
    rawList: any[],
    preferServer: boolean = false
  ): Promise<any[]> {
    const items = normalizeToArray(rawList);
    const needsHydration = items.some((c: any) => Boolean(c?._storedInSeparateDoc));
    if (!needsHydration) return items;

    const hydrated = await Promise.all(
      items.map(async (item: any) => {
        if (!item?._storedInSeparateDoc || !item?.id) return item;
        try {
          const docRef = doc(rawFirestore, 'competitions', String(item.id));
          let snap;
          if (preferServer) {
            try {
              snap = await withTimeout(getDocFromServer(docRef), 5000);
            } catch {
              snap = await getDoc(docRef);
            }
          } else {
            snap = await getDoc(docRef);
          }
          if (snap.exists()) {
            const payload = snap.data();
            const fullComp = payload?.competition;
            if (fullComp && typeof fullComp === 'object') {
              return {
                ...fullComp,
                isActive:
                  item.isActive !== undefined ? Boolean(item.isActive) : Boolean(fullComp.isActive),
              };
            }
          }
        } catch (err) {
          console.warn('Could not hydrate split competition doc:', item.id, err);
        }
        return item;
      })
    );
    return hydrated;
  }

  private syncRemoteCompHashes(comps: any[]) {
    for (const c of comps) {
      if (c && c.id && !c._storedInSeparateDoc) {
        try {
          this.lastWrittenCompHashById.set(
            String(c.id),
            JSON.stringify(sanitizeForFirebase(c))
          );
        } catch {}
      }
    }
  }

  private measureUtf8ByteSize(obj: any): number {
    try {
      const json = JSON.stringify(obj);
      return typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(json).length
        : json.length;
    } catch {
      return 0;
    }
  }

  private async persistCompetitionListToFirestore(
    listToSave: any[],
    now: number,
    forceWriteCompIds?: Set<string>
  ): Promise<{ byteSize: number; isSplit: boolean }> {
    const cleanList = normalizeToArray(sanitizeForFirebase(listToSave));

    const fullPayload = {
      list: cleanList,
      compIds: cleanList.map((c: any) => String(c?.id || '')).filter(Boolean),
      updatedAt: now,
      storageVersion: 2,
      isSplit: false,
    };
    const fullByteSize = this.measureUtf8ByteSize(fullPayload);

    this.activeCloudWriteCount++;
    try {
      // إذا كان الحجم الإجمالي مريحاً تحت 780 كيلوبايت نحفظ في مستند واحد فقط لتقليل استهلاك وحدات الكتابة اليومية
      if (fullByteSize <= 780000) {
        await this.safeWriteDoc('appData', 'competitions', fullPayload);
        this.syncRemoteCompHashes(cleanList);
        return { byteSize: fullByteSize, isSplit: false };
      }

      // عند تجاوز 780 كيلوبايت نوزّع المسابقات المتغيّرة (أو المفروض كتابتها قسراً مثل الحذف) في مستنداتها المستقلة competitions/{id}
      for (const comp of cleanList) {
        if (!comp?.id) continue;
        const compId = String(comp.id);
        const serialized = JSON.stringify(comp);
        const mustForce = Boolean(forceWriteCompIds && forceWriteCompIds.has(compId));
        if (!mustForce && this.lastWrittenCompHashById.get(compId) === serialized) {
          continue;
        }
        await this.safeWriteDoc('competitions', compId, {
          competition: comp,
          updatedAt: now,
        });
        this.lastWrittenCompHashById.set(compId, serialized);
        this.splitCompDataById.set(compId, comp);
      }

      const splitStubs = cleanList.map((c: any) => ({
        id: String(c?.id || ''),
        name: String(c?.name || ''),
        seasonText: String(c?.seasonText || ''),
        isActive: Boolean(c?.isActive),
        _storedInSeparateDoc: true,
      }));

      this.lastSplitStubs = splitStubs;

      const splitPayload = {
        list: splitStubs,
        compIds: cleanList.map((c: any) => String(c?.id || '')).filter(Boolean),
        updatedAt: now,
        storageVersion: 2,
        isSplit: true,
      };
      await this.safeWriteDoc('appData', 'competitions', splitPayload);
      return { byteSize: fullByteSize, isSplit: true };
    } finally {
      this.activeCloudWriteCount = Math.max(0, this.activeCloudWriteCount - 1);
    }
  }

  private clearSplitCompetitionListeners() {
    this.splitCompUnsubs.forEach(unsub => {
      try {
        unsub();
      } catch {}
    });
    this.splitCompUnsubs.clear();
    this.splitCompDataById.clear();
    this.lastSplitStubs = [];
  }

  private emitMergedSplitCompetitions() {
    if (this.lastSplitStubs.length === 0) return;
    const resolved = this.lastSplitStubs.map((stub: any) => {
      if (!stub?._storedInSeparateDoc || !stub?.id) return stub;
      const fullComp = this.splitCompDataById.get(String(stub.id));
      if (fullComp && typeof fullComp === 'object') {
        return {
          ...fullComp,
          isActive:
            stub.isActive !== undefined ? Boolean(stub.isActive) : Boolean(fullComp.isActive),
        };
      }
      return stub;
    });
    // لا نُطلق إشعاراً غير مكتمل ما دام هناك مستند لم يُحمَّل بعد ونسخة سابقة كاملة موجودة
    const allReady = resolved.every((c: any) => !c?._storedInSeparateDoc);
    if (!allReady && Array.isArray(this.memoryCache['data/competitions']) && this.memoryCache['data/competitions'].length > 0) {
      return;
    }
    const list = mergeAllPendingEvaluationsIntoList(resolved);
    this.memoryCache['data/competitions'] = list;
    this.notify('data/competitions', list);
    this.notify('data', {
      competitions: list,
      users: this.memoryCache['data/users'] || [],
      globalEvaluators: this.memoryCache['data/globalEvaluators'] || [],
    });
  }

  private syncSplitCompetitionListeners(stubs: any[]) {
    this.lastSplitStubs = stubs;
    const activeIds = new Set<string>(
      stubs
        .filter((s: any) => Boolean(s?._storedInSeparateDoc && s?.id))
        .map((s: any) => String(s.id))
    );

    // إلغاء المستمعين للمسابقات التي أُزيلت
    this.splitCompUnsubs.forEach((unsub, compId) => {
      if (!activeIds.has(compId)) {
        try {
          unsub();
        } catch {}
        this.splitCompUnsubs.delete(compId);
        this.splitCompDataById.delete(compId);
      }
    });

    // إضافة مستمع لحظي onSnapshot لكل مسابقة مقسّمة لضمان المزامنة الفورية المباشرة
    activeIds.forEach(compId => {
      if (this.splitCompUnsubs.has(compId)) return;
      const compDocRef = doc(rawFirestore, 'competitions', compId);
      const unsub = onSnapshot(
        compDocRef,
        snap => {
          this.markConnected();
          if (this.activeCloudWriteCount > 0) return;
          if (snap.exists()) {
            const payload = snap.data();
            if (payload?.competition && typeof payload.competition === 'object') {
              const compObj = payload.competition;
              this.splitCompDataById.set(compId, compObj);
              this.syncRemoteCompHashes([compObj]);
              this.emitMergedSplitCompetitions();
            }
          }
        },
        err => {
          console.warn('Split competition realtime snapshot note:', compId, err?.message || err);
        }
      );
      this.splitCompUnsubs.set(compId, unsub);
    });
  }

  public listenToCompetitions() {
    if (this.unsubs.has('appData/competitions')) {
      return;
    }

    const compDoc = doc(rawFirestore, 'appData', 'competitions');
    const unsubComp = onSnapshot(
      compDoc,
      snapshot => {
        this.markConnected();
        this.hasLoadedCompetitionsFromCloud = true;
        this.cloudCompetitionsDocExists = snapshot.exists();
        if (this.activeCloudWriteCount > 0) return;
        if (!snapshot.exists()) {
          this.clearSplitCompetitionListeners();
          return;
        }
        const data = snapshot.data();
        const serverUpdatedAt = Number(data?.updatedAt || 0);
        if (serverUpdatedAt > this.lastCompUpdatedAt) {
          this.lastCompUpdatedAt = serverUpdatedAt;
        }
        const rawList = normalizeToArray(data?.list);
        const gen = ++this.hydrateGeneration;

        const applyHydratedList = (resolvedList: any[]) => {
          if (gen !== this.hydrateGeneration || this.activeCloudWriteCount > 0) return;
          this.syncRemoteCompHashes(resolvedList);
          const list = mergeAllPendingEvaluationsIntoList(resolvedList);
          this.memoryCache['data/competitions'] = list;
          this.notify('data/competitions', list);
          this.notify('data', {
            competitions: list,
            users: this.memoryCache['data/users'] || [],
            globalEvaluators: this.memoryCache['data/globalEvaluators'] || [],
          });
          if (getPendingCloudEvaluations().length > 0) {
            this.flushPendingEvaluations().catch(() => {});
          }
        };

        if (rawList.some((c: any) => Boolean(c?._storedInSeparateDoc))) {
          this.syncSplitCompetitionListeners(rawList);
          this.hydrateCompetitionsList(rawList)
            .then(hydrated => {
              if (this.activeCloudWriteCount > 0) return;
              hydrated.forEach((c: any) => {
                if (c?.id && !c?._storedInSeparateDoc) {
                  this.splitCompDataById.set(String(c.id), c);
                }
              });
              applyHydratedList(hydrated);
            })
            .catch(() => applyHydratedList(rawList));
        } else {
          this.clearSplitCompetitionListeners();
          applyHydratedList(rawList);
        }
      },
      err => {
        console.warn('Competitions realtime snapshot note:', err?.message || err);
        this.unsubs.delete('appData/competitions');
        setTimeout(() => {
          this.listenToCompetitions();
        }, 3000);
      }
    );
    this.unsubs.set('appData/competitions', unsubComp);
  }

  private listenToConfig() {
    if (this.unsubs.has('appConfig/main')) {
      return;
    }

    const configDoc = doc(rawFirestore, 'appConfig', 'main');
    const unsubCfg = onSnapshot(
      configDoc,
      snapshot => {
        this.markConnected();
        if (!snapshot.exists()) return;
        const cfg = snapshot.data() || {};
        this.memoryCache['config'] = cfg;
        this.notify('config', cfg);
        if (cfg.appName !== undefined) this.notify('config/appName', cfg.appName);
        if (cfg.customLogo !== undefined) this.notify('config/customLogo', cfg.customLogo);
        if (cfg.supervisorPassword !== undefined)
          this.notify('config/supervisorPassword', cfg.supervisorPassword);
      },
      err => {
        console.warn('Config realtime snapshot note:', err?.message || err);
        this.unsubs.delete('appConfig/main');
        setTimeout(() => this.listenToConfig(), 3000);
      }
    );
    this.unsubs.set('appConfig/main', unsubCfg);
  }

  private listenToUsers() {
    if (this.unsubs.has('appData/users')) {
      return;
    }

    const userDoc = doc(rawFirestore, 'appData', 'users');
    const unsubUsers = onSnapshot(
      userDoc,
      snapshot => {
        this.markConnected();
        if (!snapshot.exists()) return;
        const data = snapshot.data();
        const list = normalizeToArray(data?.list);
        this.memoryCache['data/users'] = list;
        this.notify('data/users', list);
        this.notify('data', {
          competitions: this.memoryCache['data/competitions'] || [],
          users: list,
          globalEvaluators: this.memoryCache['data/globalEvaluators'] || [],
        });
      },
      err => {
        console.warn('Users realtime snapshot note:', err?.message || err);
        this.unsubs.delete('appData/users');
        setTimeout(() => this.listenToUsers(), 3000);
      }
    );
    this.unsubs.set('appData/users', unsubUsers);
  }

  private listenToEvaluators() {
    if (this.unsubs.has('appData/evaluators')) {
      return;
    }

    const evaluatorsDoc = doc(rawFirestore, 'appData', 'evaluators');
    const unsubEvaluators = onSnapshot(
      evaluatorsDoc,
      snapshot => {
        this.markConnected();
        if (!snapshot.exists()) return;
        const data = snapshot.data();
        const list = normalizeToArray(data?.list);
        this.memoryCache['data/globalEvaluators'] = list;
        this.notify('data/globalEvaluators', list);
        this.notify('data/evaluators', list);
      },
      err => {
        console.warn('Evaluators realtime snapshot note:', err?.message || err);
        this.unsubs.delete('appData/evaluators');
        setTimeout(() => this.listenToEvaluators(), 3000);
      }
    );
    this.unsubs.set('appData/evaluators', unsubEvaluators);
  }

  private notify(cleanPath: string, value: any) {
    const cbs = this.listeners.get(cleanPath);
    if (!cbs || cbs.size === 0) return;
    const snap = {
      val: () => (value !== undefined ? value : null),
      exists: () => value !== null && value !== undefined,
    };
    cbs.forEach(cb => {
      try {
        cb(snap);
      } catch (e) {
        console.error('Realtime callback error:', e);
      }
    });
  }

  public goOnline() {
    this.isOnline = true;
    this.initDocListeners();
    this.notify('.info/connected', true);
  }

  public goOffline() {
    this.isOnline = false;
    this.notify('.info/connected', false);
  }

  public getLastCompUpdatedAt(): number {
    return this.lastCompUpdatedAt;
  }

  public hasInitialCloudCompetitions(): boolean {
    return this.hasLoadedCompetitionsFromCloud;
  }

  public getCloudCompetitionsDocExists(): boolean | null {
    return this.cloudCompetitionsDocExists;
  }

  private async saveSafetyBackupIfCompetitionsRemoved(prevList: any[], nextList: any[]) {
    try {
      if (!Array.isArray(prevList) || prevList.length === 0) return;
      const nextById = new Map<string, any>();
      nextList.forEach((c: any) => {
        if (c?.id !== undefined && c?.id !== null) nextById.set(String(c.id), c);
      });

      const removedCompetitions = prevList.filter((c: any) => !nextById.has(String(c?.id)));
      const sharplyShrunkCompetitions = prevList.filter((prevComp: any) => {
        const nextComp = nextById.get(String(prevComp?.id));
        if (!nextComp) return false;
        const prevP = Array.isArray(prevComp?.participants) ? prevComp.participants.length : 0;
        const nextP = Array.isArray(nextComp?.participants) ? nextComp.participants.length : 0;
        return prevP >= 10 && prevP - nextP >= 10;
      });

      const atRiskComps = [...removedCompetitions, ...sharplyShrunkCompetitions];
      if (atRiskComps.length === 0) return;

      const now = Date.now();

      // حفظ نسخة أمان محلية فقط على الجهاز (دون أي كتابة إلى Firebase لتوفير الحصة اليومية)
      for (const compItem of atRiskComps) {
        if (!compItem || !compItem.id) continue;
        const lastArchivedAt = recentlyArchivedCompetitionIds.get(String(compItem.id)) || 0;
        if (now - lastArchivedAt < 15000) continue;
        const isRemoved = !nextById.has(String(compItem.id));
        await archiveDeletedCompetitionToCloud(
          compItem as Competition,
          isRemoved
            ? 'نسخة أمان محلية تلقائية عند إزالة المسابقة'
            : 'نسخة أمان محلية تلقائية قبل تغيير كبير في قائمة المتسابقين',
          { downloadToDevice: false }
        );
      }
    } catch (err) {
      console.warn('Local safety backup snapshot skipped:', err);
    }
  }

  private async safeWriteDoc(
    collectionName: string,
    docId: string,
    payload: Record<string, any>,
    merge: boolean = false
  ) {
    const docRef = doc(rawFirestore, collectionName, docId);
    try {
      if (merge) {
        await setDoc(docRef, payload, { merge: true });
      } else {
        await setDoc(docRef, payload);
      }
    } catch (err: any) {
      if (this.markQuotaExceededIfApplicable(err)) {
        throw err;
      }
      const msg = String(err?.message || err || '');
      // في حال حدوث انقطاع لحظي في دفق WebChannel مثل missing stream token أو Unexpected state، نعيد المحاولة بعد مهلة قصيرة
      if (
        msg.includes('missing stream token') ||
        msg.includes('Unexpected state') ||
        msg.includes('INTERNAL ASSERTION FAILED')
      ) {
        await new Promise(resolve => setTimeout(resolve, 600));
        try {
          if (merge) {
            await setDoc(docRef, payload, { merge: true });
          } else {
            await setDoc(docRef, payload);
          }
          return;
        } catch (retryErr: any) {
          const retryMsg = String(retryErr?.message || retryErr || '');
          if (
            retryMsg.includes('missing stream token') ||
            retryMsg.includes('Unexpected state') ||
            retryMsg.includes('INTERNAL ASSERTION FAILED')
          ) {
            console.warn('Transient Firestore stream state during write, local state preserved:', retryMsg);
            return;
          }
          throw retryErr;
        }
      }
      throw err;
    }
  }

  public ref(pathStr: string = '') {
    const cleanPath = String(pathStr || '').replace(/^\/+|\/+$/g, '');

    return {
      on: (
        _eventType: string,
        callback: (snap: { val: () => any; exists: () => boolean }) => void,
        _errorCallback?: (err: any) => void
      ) => {
        if (!this.listeners.has(cleanPath)) {
          this.listeners.set(cleanPath, new Set());
        }
        this.listeners.get(cleanPath)!.add(callback);

        if (cleanPath === '.info/connected') {
          setTimeout(() => {
            callback({
              val: () => navigator.onLine && this.isOnline,
              exists: () => true,
            });
          }, 0);
          return callback;
        }

        // إرجاع القيمة المخبأة فوراً إن وجدت
        const cachedVal = this.memoryCache[cleanPath];
        if (cachedVal !== undefined) {
          setTimeout(() => {
            callback({
              val: () => cachedVal,
              exists: () => cachedVal !== null && cachedVal !== undefined,
            });
          }, 0);
        } else if (cleanPath === 'data') {
          const comps = this.memoryCache['data/competitions'];
          const users = this.memoryCache['data/users'];
          const evals = this.memoryCache['data/globalEvaluators'];
          if (comps !== undefined || users !== undefined || evals !== undefined) {
            setTimeout(() => {
              callback({
                val: () => ({
                  competitions: comps || [],
                  users: users || [],
                  globalEvaluators: evals || [],
                }),
                exists: () => true,
              });
            }, 0);
          }
        }

        return callback;
      },

      once: async (
        _eventType: string,
        callback?: (snap: { val: () => any; exists: () => boolean }) => void
      ) => {
        let resultVal: any = null;
        try {
          if (cleanPath === 'data') {
            if (
              this.memoryCache['data/competitions'] !== undefined &&
              this.memoryCache['data/users'] !== undefined
            ) {
              resultVal = {
                competitions: this.memoryCache['data/competitions'] || [],
                users: this.memoryCache['data/users'] || [],
                globalEvaluators: this.memoryCache['data/globalEvaluators'] || [],
              };
            } else {
              const [compSnap, userSnap, evalSnap] = await Promise.all([
                getDoc(doc(rawFirestore, 'appData', 'competitions')),
                getDoc(doc(rawFirestore, 'appData', 'users')),
                getDoc(doc(rawFirestore, 'appData', 'evaluators')),
              ]);
              const rawComps = compSnap.exists() ? normalizeToArray(compSnap.data()?.list) : undefined;
              const comps = rawComps !== undefined ? await this.hydrateCompetitionsList(rawComps) : undefined;
              const users = userSnap.exists() ? normalizeToArray(userSnap.data()?.list) : undefined;
              const evals = evalSnap.exists() ? normalizeToArray(evalSnap.data()?.list) : undefined;

              this.hasLoadedCompetitionsFromCloud = true;
              this.cloudCompetitionsDocExists = compSnap.exists();
              if (compSnap.exists()) {
                const serverTs = Number(compSnap.data()?.updatedAt || 0);
                if (serverTs > this.lastCompUpdatedAt) this.lastCompUpdatedAt = serverTs;
              }
              if (comps !== undefined) this.memoryCache['data/competitions'] = comps;
              if (users !== undefined) this.memoryCache['data/users'] = users;
              if (evals !== undefined) this.memoryCache['data/globalEvaluators'] = evals;

              if (comps !== undefined || users !== undefined || evals !== undefined) {
                resultVal = {
                  competitions: comps ?? this.memoryCache['data/competitions'] ?? [],
                  users: users ?? this.memoryCache['data/users'] ?? [],
                  globalEvaluators: evals ?? this.memoryCache['data/globalEvaluators'] ?? [],
                };
              }
            }
          } else if (cleanPath === 'data/competitions') {
            if (this.memoryCache['data/competitions'] !== undefined) {
              resultVal = this.memoryCache['data/competitions'];
            } else {
              const snap = await getDoc(doc(rawFirestore, 'appData', 'competitions'));
              this.hasLoadedCompetitionsFromCloud = true;
              if (snap.exists()) {
                const serverTs = Number(snap.data()?.updatedAt || 0);
                if (serverTs > this.lastCompUpdatedAt) this.lastCompUpdatedAt = serverTs;
                const list = await this.hydrateCompetitionsList(normalizeToArray(snap.data()?.list));
                this.memoryCache['data/competitions'] = list;
                resultVal = list;
              }
            }
          } else if (cleanPath === 'config') {
            if (this.memoryCache['config'] !== undefined) {
              resultVal = this.memoryCache['config'];
            } else {
              const snap = await getDoc(doc(rawFirestore, 'appConfig', 'main'));
              if (snap.exists()) {
                resultVal = snap.data() || {};
                this.memoryCache['config'] = resultVal;
              }
            }
          } else if (cleanPath === 'data/users') {
            if (this.memoryCache['data/users'] !== undefined) {
              resultVal = this.memoryCache['data/users'];
            } else {
              const snap = await getDoc(doc(rawFirestore, 'appData', 'users'));
              if (snap.exists()) {
                resultVal = normalizeToArray(snap.data()?.list);
                this.memoryCache['data/users'] = resultVal;
              }
            }
          } else if (cleanPath === 'data/globalEvaluators' || cleanPath === 'data/evaluators') {
            if (this.memoryCache['data/globalEvaluators'] !== undefined) {
              resultVal = this.memoryCache['data/globalEvaluators'];
            } else {
              const snap = await getDoc(doc(rawFirestore, 'appData', 'evaluators'));
              if (snap.exists()) {
                resultVal = normalizeToArray(snap.data()?.list);
                this.memoryCache['data/globalEvaluators'] = resultVal;
              }
            }
          }
        } catch (e) {
          resultVal = this.memoryCache[cleanPath] || null;
        }

        const snapshot = {
          val: () => resultVal,
          exists: () => resultVal !== null && resultVal !== undefined,
        };

        if (callback) callback(snapshot);
        return snapshot;
      },

      off: (_eventType?: string, callback?: any) => {
        if (callback) {
          this.listeners.get(cleanPath)?.delete(callback);
        } else {
          this.listeners.delete(cleanPath);
        }
      },

      set: async (value: any) => {
        const prevCompetitionsSnapshot =
          cleanPath === 'data/competitions' || cleanPath.startsWith('data/competitions/')
            ? normalizeToArray(this.memoryCache['data/competitions'])
            : [];
        const sanitized = sanitizeForFirebase(value);
        this.memoryCache[cleanPath] = sanitized;
        this.notify(cleanPath, sanitized);

        try {
          if (cleanPath === 'data/competitions') {
            const listToSave = normalizeToArray(sanitized);
            await this.saveSafetyBackupIfCompetitionsRemoved(prevCompetitionsSnapshot, listToSave);
            const now = Date.now();
            const prevUpdatedAt = this.lastCompUpdatedAt;
            this.lastCompUpdatedAt = now;
            this.memoryCache['data/competitions'] = listToSave;
            if (broadcastChannel) {
              try {
                broadcastChannel.postMessage({
                  path: 'data/competitions',
                  value: listToSave,
                  updatedAt: now,
                });
              } catch {}
            }
            try {
              await this.persistCompetitionListToFirestore(listToSave, now);
            } catch (writeErr) {
              this.lastCompUpdatedAt = prevUpdatedAt;
              throw writeErr;
            }
          } else if (cleanPath.startsWith('data/competitions/')) {
            const subId = cleanPath.replace('data/competitions/', '');
            let currentList: any[] = [...prevCompetitionsSnapshot];
            const index = currentList.findIndex((item: any) => String(item?.id) === String(subId));
            if (value === null) {
              currentList = currentList.filter((item: any) => String(item?.id) !== String(subId));
              await this.saveSafetyBackupIfCompetitionsRemoved(
                prevCompetitionsSnapshot,
                currentList
              );
            } else if (index > -1) {
              currentList[index] = sanitized;
            } else {
              currentList.push(sanitized);
            }
            const now = Date.now();
            const prevUpdatedAt = this.lastCompUpdatedAt;
            this.lastCompUpdatedAt = now;
            this.memoryCache['data/competitions'] = currentList;
            if (broadcastChannel) {
              try {
                broadcastChannel.postMessage({
                  path: 'data/competitions',
                  value: currentList,
                  updatedAt: now,
                });
              } catch {}
            }
            try {
              await this.persistCompetitionListToFirestore(
                currentList,
                now,
                new Set([String(subId)])
              );
            } catch (writeErr) {
              this.lastCompUpdatedAt = prevUpdatedAt;
              throw writeErr;
            }
          } else if (cleanPath === 'config') {
            await this.safeWriteDoc(
              'appConfig',
              'main',
              {
                ...sanitized,
                updatedAt: Date.now(),
              },
              true
            );
          } else if (cleanPath.startsWith('config/')) {
            const field = cleanPath.replace('config/', '');
            await this.safeWriteDoc(
              'appConfig',
              'main',
              {
                [field]: sanitized,
                updatedAt: Date.now(),
              },
              true
            );
          } else if (cleanPath === 'data/users') {
            const listToSave = normalizeToArray(sanitized);
            this.memoryCache['data/users'] = listToSave;
            await this.safeWriteDoc('appData', 'users', {
              list: listToSave,
              updatedAt: Date.now(),
            });
          } else if (cleanPath === 'data/globalEvaluators' || cleanPath === 'data/evaluators') {
            const listToSave = normalizeToArray(sanitized);
            this.memoryCache['data/globalEvaluators'] = listToSave;
            await this.safeWriteDoc('appData', 'evaluators', {
              list: listToSave,
              updatedAt: Date.now(),
            });
          } else if (cleanPath === 'data') {
            if (sanitized && typeof sanitized === 'object') {
              if (sanitized.competitions !== undefined) {
                const compsList = normalizeToArray(sanitized.competitions);
                const now = Date.now();
                this.lastCompUpdatedAt = now;
                this.memoryCache['data/competitions'] = compsList;
                await this.persistCompetitionListToFirestore(compsList, now);
              }
              if (sanitized.users !== undefined) {
                const usersList = normalizeToArray(sanitized.users);
                this.memoryCache['data/users'] = usersList;
                await this.safeWriteDoc('appData', 'users', {
                  list: usersList,
                  updatedAt: Date.now(),
                });
              }
              if (sanitized.globalEvaluators !== undefined || sanitized.evaluators !== undefined) {
                const evalList = normalizeToArray(
                  sanitized.globalEvaluators || sanitized.evaluators
                );
                this.memoryCache['data/globalEvaluators'] = evalList;
                await this.safeWriteDoc('appData', 'evaluators', {
                  list: evalList,
                  updatedAt: Date.now(),
                });
              }
            }
          }
        } catch (err) {
          console.error('Firestore Realtime set error:', err);
          handleFirestoreError(err, OperationType.WRITE, cleanPath);
        }
      },

      remove: async () => {
        delete this.memoryCache[cleanPath];
        this.notify(cleanPath, null);
        try {
          if (cleanPath === 'data/competitions') {
            await this.safeWriteDoc('appData', 'competitions', {
              list: [],
              updatedAt: Date.now(),
            });
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, cleanPath);
        }
      },
    };
  }

  /**
   * حفظ ذرّي لتقييم متسابق واحد فقط عند الضغط على زر الحفظ والاعتماد النهائي:
   * 1. يحفظ التقييم المعتمد فوراً في الذاكرة المحلية وفي طابور المزامنة المضمونة (localStorage) حتى لا يضيع أبداً عند انقطاع الإنترنت.
   * 2. يرفعه إلى السحابة مع دمجه في أحدث نسخة، وإذا كان الإنترنت مقطوعاً يُرفع تلقائياً فور عودة الإنترنت.
   */
  public async commitSingleEvaluation(
    compId: number | string,
    newEval: any,
    participantPatch?: {
      participantId: number | string;
      juzsOrSurahs?: string;
      isUnmemorized?: boolean;
      passageSeed?: number;
    }
  ): Promise<{ competitions: any[]; syncedToCloud: boolean }> {
    const cleanEval = sanitizeForFirebase(newEval);
    const queueKey = `${compId}_${cleanEval.evaluatorId}_${cleanEval.participantId}`;

    // 1. وضع التقييم المعتمد في طابور الحماية المحلي لضمان رفعه حتى لو انقطع الإنترنت أو أُغلق التطبيق
    const existingQueue = getPendingCloudEvaluations().filter(item => item.key !== queueKey);
    existingQueue.push({
      key: queueKey,
      compId: String(compId),
      newEval: cleanEval,
      participantPatch,
      queuedAt: Date.now(),
    });
    savePendingCloudEvaluations(existingQueue);

    // 2. تحديث النسخة المحلية فوراً وإشعار الواجهة بدون انتظار الشبكة
    let baseComps: any[] = normalizeToArray(this.memoryCache['data/competitions']);
    if (baseComps.length === 0 && typeof window !== 'undefined') {
      try {
        const rawLocal = localStorage.getItem('competitions');
        if (rawLocal) baseComps = normalizeToArray(JSON.parse(rawLocal));
      } catch {}
    }

    const localUpdatedComps = mergeAllPendingEvaluationsIntoList(
      mergeSingleEvalIntoCompetitionsList(baseComps, compId, cleanEval, participantPatch)
    );

    const now = Date.now();
    this.lastCompUpdatedAt = now;
    this.memoryCache['data/competitions'] = localUpdatedComps;
    this.notify('data/competitions', localUpdatedComps);

    if (broadcastChannel) {
      try {
        broadcastChannel.postMessage({
          path: 'data/competitions',
          value: localUpdatedComps,
          updatedAt: now,
        });
      } catch {}
    }

    // 3. إذا كان الجهاز غير متصل بالإنترنت حالياً، نكتفي بالحفظ المحلي المضمون وسيُرفع تلقائياً فور عودة الإنترنت
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { competitions: localUpdatedComps, syncedToCloud: false };
    }

    // 4. محاولة الرفع الذرّي للسحابة مع مهلة زمنية قصيرة لعدم تعليق الواجهة عند ضعف الشبكة
    try {
      let freshComps: any[] = localUpdatedComps;
      try {
        let snap;
        try {
          snap = await withTimeout(getDocFromServer(doc(rawFirestore, 'appData', 'competitions')), 4500);
        } catch {
          snap = await withTimeout(getDoc(doc(rawFirestore, 'appData', 'competitions')), 4500);
        }
        if (snap.exists()) {
          const remoteData = snap.data();
          const remoteList = await this.hydrateCompetitionsList(
            normalizeToArray(remoteData?.list ?? remoteData),
            true
          );
          if (remoteList.length > 0) {
            freshComps = remoteList;
          }
        }
      } catch {
        // نعتمد على النسخة المحلية المدمجة
      }

      const mergedForCloud = mergeAllPendingEvaluationsIntoList(
        mergeSingleEvalIntoCompetitionsList(freshComps, compId, cleanEval, participantPatch, false)
      );

      const syncTime = Date.now();
      this.lastCompUpdatedAt = syncTime;
      this.memoryCache['data/competitions'] = mergedForCloud;
      this.notify('data/competitions', mergedForCloud);

      await withTimeout(
        this.persistCompetitionListToFirestore(mergedForCloud, syncTime, new Set([String(compId)])),
        7500
      );

      // بعد نجاح الرفع للسحابة، نزيل التقييمات التي تم رفعها من طابور الانتظار
      const syncedKeys = new Set(existingQueue.map(i => i.key));
      const remaining = getPendingCloudEvaluations().filter(i => !syncedKeys.has(i.key));
      savePendingCloudEvaluations(remaining);

      return { competitions: mergedForCloud, syncedToCloud: true };
    } catch (err) {
      console.warn('Cloud evaluation sync deferred until connection stabilizes:', err);
      return { competitions: localUpdatedComps, syncedToCloud: false };
    }
  }

  /**
   * رفع جميع التقييمات المعتمدة المحفوظة محلياً عند عودة الاتصال بالإنترنت
   * (مع تجاهل وإزالة أي تقييم حذفه المشرف لاحقاً حتى لا يعود بعد حذفه)
   */
  public async flushPendingEvaluations(): Promise<{ synced: number; remaining: number }> {
    const pending = getPendingCloudEvaluations();
    if (pending.length === 0) return { synced: 0, remaining: 0 };
    if (this.isFlushingPending || this.isQuotaCoolingDown()) {
      return { synced: 0, remaining: pending.length };
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { synced: 0, remaining: pending.length };
    }

    this.isFlushingPending = true;
    try {
      let freshComps: any[] = normalizeToArray(this.memoryCache['data/competitions']);
      let snap;
      try {
        snap = await withTimeout(getDocFromServer(doc(rawFirestore, 'appData', 'competitions')), 5000);
      } catch {
        snap = await withTimeout(getDoc(doc(rawFirestore, 'appData', 'competitions')), 5000);
      }
      if (snap.exists()) {
        const remoteData = snap.data();
        const remoteList = await this.hydrateCompetitionsList(
          normalizeToArray(remoteData?.list ?? remoteData),
          true
        );
        if (remoteList.length > 0) {
          freshComps = remoteList;
        }
      }

      if (freshComps.length === 0) {
        return { synced: 0, remaining: pending.length };
      }

      // تصفية أي تقييمات في الطابور تم حذفها من قِبل المشرف (حماية ضد عودة التقييمات المحذوفة)
      const activePending = pending.filter(item => {
        const targetComp = freshComps.find((c: any) => String(c?.id) === String(item.compId));
        return !(targetComp && isEvaluationSuppressedByTombstone(targetComp, item.newEval));
      });

      if (activePending.length !== pending.length) {
        savePendingCloudEvaluations(activePending);
      }
      if (activePending.length === 0) {
        return { synced: 0, remaining: 0 };
      }

      const affectedCompIds = new Set(activePending.map(p => String(p.compId)));
      const merged = mergeAllPendingEvaluationsIntoList(freshComps);
      const syncTime = Date.now();
      this.lastCompUpdatedAt = syncTime;
      this.memoryCache['data/competitions'] = merged;
      this.notify('data/competitions', merged);

      await withTimeout(
        this.persistCompetitionListToFirestore(merged, syncTime, affectedCompIds),
        8000
      );

      const syncedKeys = new Set(activePending.map(p => p.key));
      const remaining = getPendingCloudEvaluations().filter(p => !syncedKeys.has(p.key));
      savePendingCloudEvaluations(remaining);
      return { synced: activePending.length, remaining: remaining.length };
    } catch {
      return { synced: 0, remaining: pending.length };
    } finally {
      this.isFlushingPending = false;
    }
  }

  /**
   * حذف ذرّي وموثّق للتقييمات في قاعدة بيانات Firestore:
   * 1. يزيل التقييمات المطابقة من الطابور المحلي فوراً.
   * 2. يقرأ أحدث نسخة من الخادم حتى لا يمسح تقييمات مقيمين آخرين جرت في نفس اللحظة.
   * 3. يحذف التقييمات المطلوبة ويسجّل طابع الحذف (evaluationsResetAt / deletedEvalTombstones) لمنع أي جهاز آخر من إعادتها.
   * 4. يفرض الكتابة المباشرة لـ Firestore (دون تخطي الكاش) وينتظر تأكيد الحفظ الفعلي قبل إبلاغ المشرف بالنجاح.
   */
  public async deleteEvaluationsInCloud(
    req: DeleteEvaluationsRequest
  ): Promise<{ ok: boolean; competitions: any[]; deletedCount: number; error?: string }> {
    purgePendingQueueForDelete(req);

    // 1. قراءة أحدث نسخة سحابية من الخادم
    let baseComps: any[] = normalizeToArray(this.memoryCache['data/competitions']);
    if (baseComps.length === 0 && typeof window !== 'undefined') {
      try {
        const rawLocal = localStorage.getItem('competitions');
        if (rawLocal) baseComps = normalizeToArray(JSON.parse(rawLocal));
      } catch {}
    }

    if (typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        let snap;
        try {
          snap = await withTimeout(getDocFromServer(doc(rawFirestore, 'appData', 'competitions')), 6000);
        } catch {
          snap = await withTimeout(getDoc(doc(rawFirestore, 'appData', 'competitions')), 6000);
        }
        if (snap.exists()) {
          const remoteData = snap.data();
          const remoteList = await this.hydrateCompetitionsList(
            normalizeToArray(remoteData?.list ?? remoteData),
            true
          );
          if (remoteList.length > 0) {
            baseComps = remoteList;
          }
        }
      } catch (readErr) {
        console.warn('Could not read latest server list before evaluation delete, using local cache:', readErr);
      }
    }

    const now = Date.now();
    let deletedCount = 0;

    const updatedComps = baseComps.map((c: any) => {
      if (String(c?.id) !== String(req.compId)) return c;

      const currentEvals = Array.isArray(c.evaluations) ? c.evaluations : [];
      const toRemove = currentEvals.filter((ev: any) => matchesDeleteRequest(ev, req));
      const remainingEvals = currentEvals.filter((ev: any) => !matchesDeleteRequest(ev, req));
      deletedCount = toRemove.length;

      const affectedParticipantIds = new Set<number>(
        toRemove.map((ev: any) => Number(ev.participantId)).filter(Boolean)
      );
      if (req.mode === 'participant' && req.participantId) {
        affectedParticipantIds.add(Number(req.participantId));
      }

      const updatedParticipants = (Array.isArray(c.participants) ? c.participants : []).map(
        (p: any) => {
          if (req.mode === 'all') {
            return { ...p, isUnmemorized: false };
          }
          if (affectedParticipantIds.has(Number(p.id))) {
            const remForPart = remainingEvals.filter(
              (e: any) => Number(e.participantId) === Number(p.id)
            );
            const stillUnmemorized =
              remForPart.length > 0 && remForPart.every((e: any) => Boolean(e.isUnmemorized));
            return { ...p, isUnmemorized: stillUnmemorized };
          }
          return p;
        }
      );

      let nextResetAt = c.evaluationsResetAt ? Number(c.evaluationsResetAt) : undefined;
      let nextTombstones = pruneEvalTombstones(c.deletedEvalTombstones, now);

      if (req.mode === 'all') {
        nextResetAt = now;
        nextTombstones = {};
      } else {
        for (const ev of toRemove) {
          nextTombstones[evalPairTombstoneKey(ev.evaluatorId, ev.participantId)] = now;
          if (ev.id !== undefined && ev.id !== null) {
            nextTombstones[`id_${String(ev.id)}`] = now;
          }
        }
        if (Array.isArray(req.targetPairs)) {
          for (const tp of req.targetPairs) {
            nextTombstones[evalPairTombstoneKey(tp.evaluatorId, tp.participantId)] = now;
            if (tp.id !== undefined && tp.id !== null) {
              nextTombstones[`id_${String(tp.id)}`] = now;
            }
          }
        }
        nextTombstones = pruneEvalTombstones(nextTombstones, now);
      }

      return sanitizeForFirebase({
        ...c,
        evaluations: remainingEvals,
        participants: updatedParticipants,
        ...(nextResetAt !== undefined ? { evaluationsResetAt: nextResetAt } : {}),
        ...(Object.keys(nextTombstones).length > 0
          ? { deletedEvalTombstones: nextTombstones }
          : { deletedEvalTombstones: {} }),
      });
    });

    const sanitizedList = normalizeToArray(sanitizeForFirebase(updatedComps));

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {
        ok: false,
        competitions: baseComps,
        deletedCount: 0,
        error: 'أنت غير متصل بالإنترنت حالياً. يرجى الاتصال بالإنترنت لتأكيد حذف التقييمات من قاعدة البيانات السحابية.',
      };
    }

    try {
      await withTimeout(
        this.persistCompetitionListToFirestore(sanitizedList, now, new Set([String(req.compId)])),
        15000
      );

      this.lastCompUpdatedAt = now;
      this.memoryCache['data/competitions'] = sanitizedList;
      this.notify('data/competitions', sanitizedList);
      if (broadcastChannel) {
        try {
          broadcastChannel.postMessage({
            path: 'data/competitions',
            value: sanitizedList,
            updatedAt: now,
          });
        } catch {}
      }

      return { ok: true, competitions: sanitizedList, deletedCount };
    } catch (err: any) {
      const msg = String(err?.message || err || 'تعذر تأكيد الحذف في قاعدة البيانات السحابية');
      if (this.markQuotaExceededIfApplicable(err)) {
        return {
          ok: false,
          competitions: baseComps,
          deletedCount: 0,
          error:
            'تم بلوغ الحد الأقصى اليومي للكتابة في الباقة المجانية لفايربيس (Quota exceeded)، لذا لم يُحفظ الحذف في السحابة.',
        };
      }
      return { ok: false, competitions: baseComps, deletedCount: 0, error: msg };
    }
  }

  public async persistCompetitionsDirectly(
    list: any[]
  ): Promise<{ ok: boolean; byteSize: number; error?: string }> {
    const sanitizedList = normalizeToArray(sanitizeForFirebase(list));
    const prevSnapshot = normalizeToArray(this.memoryCache['data/competitions']);
    const now = Date.now();

    let byteSize = this.measureUtf8ByteSize({ list: sanitizedList, updatedAt: now });

    try {
      await this.saveSafetyBackupIfCompetitionsRemoved(prevSnapshot, sanitizedList);
      const prevUpdatedAt = this.lastCompUpdatedAt;
      this.lastCompUpdatedAt = now;
      this.memoryCache['data/competitions'] = sanitizedList;
      this.notify('data/competitions', sanitizedList);
      if (broadcastChannel) {
        try {
          broadcastChannel.postMessage({
            path: 'data/competitions',
            value: sanitizedList,
            updatedAt: now,
          });
        } catch {}
      }

      const forceIds = new Set<string>(
        sanitizedList.map((c: any) => String(c?.id || '')).filter(Boolean)
      );
      let persisted;
      try {
        persisted = await withTimeout(
          this.persistCompetitionListToFirestore(sanitizedList, now, forceIds),
          15000
        );
      } catch (persistErr) {
        this.lastCompUpdatedAt = prevUpdatedAt;
        throw persistErr;
      }
      byteSize = persisted.byteSize;
      return { ok: true, byteSize };
    } catch (err: any) {
      const msg = String(err?.message || err || 'تعذر الاتصال بقاعدة البيانات السحابية');
      if (this.markQuotaExceededIfApplicable(err)) {
        return {
          ok: false,
          byteSize,
          error:
            'تم بلوغ الحد الأقصى اليومي لعمليات الكتابة في الباقة المجانية لقاعدة بيانات فايربيس (Quota exceeded). تُجدَّد الحصة تلقائياً في اليوم التالي، أو يمكنك ترقية قاعدة البيانات من لوحة تحكم Firebase.',
        };
      }
      if (msg.includes('exceeds the maximum allowed size') || msg.includes('1048576')) {
        return {
          ok: false,
          byteSize,
          error:
            'تجاوز حجم مسابقة واحدة الحد الأقصى للمستند السحابي (1 ميجابايت). يرجى تقليل حجم صور الختم أو التوقيع إن وُجدت ثم إعادة المحاولة.',
        };
      }
      return { ok: false, byteSize, error: msg };
    }
  }
}

// إنشاء مثيل وحيد للمحول الفوري المباشر لقاعدة بيانات Firestore
const realtimeAdapterInstance = new FirestoreRealtimeDbAdapter();

export const persistCompetitionsDirectlyToCloud = (list: any[]) => {
  return realtimeAdapterInstance.persistCompetitionsDirectly(list);
};

export const deleteCompetitionEvaluationsInCloud = (req: DeleteEvaluationsRequest) => {
  return realtimeAdapterInstance.deleteEvaluationsInCloud(req);
};

export const commitParticipantEvaluationToCloud = (
  compId: number | string,
  newEval: any,
  participantPatch?: {
    participantId: number | string;
    juzsOrSurahs?: string;
    isUnmemorized?: boolean;
    passageSeed?: number;
  }
) => {
  return realtimeAdapterInstance.commitSingleEvaluation(compId, newEval, participantPatch);
};

export const flushPendingEvaluationsToCloud = () => {
  return realtimeAdapterInstance.flushPendingEvaluations();
};

export const getPendingCloudEvaluationsForEvaluator = (
  compId: number | string,
  evaluatorId: number | string
): PendingCloudEvaluationItem[] => {
  return getPendingCloudEvaluations().filter(
    item =>
      String(item.compId) === String(compId) &&
      Number(item.newEval?.evaluatorId) === Number(evaluatorId)
  );
};

/**
 * فحص حالة المسودة المحلية لطالب معين (لمعرفة هل تم تقييم بعض المقاطع أو كلها محلياً دون اعتماد التقييم بعد)
 */
export const getParticipantLocalDraftStatus = (
  compId: number | string,
  evaluatorId: number | string,
  participantId: number | string,
  segmentsCount: number
): {
  hasDraft: boolean;
  completedSegmentsCount: number;
  totalSegmentsCount: number;
  isAllSegmentsDoneLocally: boolean;
} => {
  const total = Math.max(1, Number(segmentsCount) || 5);
  if (typeof window === 'undefined') {
    return {
      hasDraft: false,
      completedSegmentsCount: 0,
      totalSegmentsCount: total,
      isAllSegmentsDoneLocally: false,
    };
  }
  try {
    const draftKey = `quran_eval_draft_${compId}_${evaluatorId}_${participantId}`;
    const raw = localStorage.getItem(draftKey);
    if (!raw) {
      return {
        hasDraft: false,
        completedSegmentsCount: 0,
        totalSegmentsCount: total,
        isAllSegmentsDoneLocally: false,
      };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return {
        hasDraft: false,
        completedSegmentsCount: 0,
        totalSegmentsCount: total,
        isAllSegmentsDoneLocally: false,
      };
    }
    const completedPassages = Array.isArray(parsed.completedPassages)
      ? parsed.completedPassages.filter((n: any) => Number(n) >= 1 && Number(n) <= total)
      : [];
    const hasSegmentErrorsOrUnmem =
      Array.isArray(parsed.segments) &&
      parsed.segments.some(
        (s: any) =>
          Boolean(s?.isUnmemorized) ||
          (s?.errorsCount &&
            Object.values(s.errorsCount).some((cnt: any) => Number(cnt) > 0))
      );
    const hasNotes = Boolean(parsed.evaluationNotes && String(parsed.evaluationNotes).trim());
    const hasSelectedJuzs = Array.isArray(parsed.selectedJuzs) && parsed.selectedJuzs.length > 0;
    const hasMeaningfulProgress =
      completedPassages.length > 0 || hasSegmentErrorsOrUnmem || hasNotes || hasSelectedJuzs;

    return {
      hasDraft: hasMeaningfulProgress,
      completedSegmentsCount: completedPassages.length,
      totalSegmentsCount: total,
      isAllSegmentsDoneLocally: completedPassages.length >= total,
    };
  } catch {
    return {
      hasDraft: false,
      completedSegmentsCount: 0,
      totalSegmentsCount: total,
      isAllSegmentsDoneLocally: false,
    };
  }
};

export const getDb = () => {
  return realtimeAdapterInstance;
};

export const getStorage = () => {
  return null;
};

export const disconnectFirebase = async () => {
  try {
    realtimeAdapterInstance.goOffline();
  } catch (e) {
    console.warn('Error disconnecting firebase:', e);
  }
};

export const getFirebaseConfig = (): any => {
  return HARDCODED_FIREBASE_CONFIG;
};

export const saveFirebaseConfig = (_config: any): void => {
  // موحد تلقائياً مع قاعدة بيانات Firestore المعتمدة
};

export const initFirebase = (_config?: any): boolean => {
  realtimeAdapterInstance.goOnline();
  return true;
};

export const smartParseFirebaseConfig = (_input: string): any => {
  return HARDCODED_FIREBASE_CONFIG;
};

export const createSupervisorAutoCloudConfig = (_supervisorIdentifier?: string) => {
  return HARDCODED_FIREBASE_CONFIG;
};

/* ============================================================================
 * سجل النسخ الاحتياطية الإلزامية المحلية على الجهاز عند حذف المسابقات
 * يتم الحفظ في ذاكرة الجهاز المحلية وتنزيل ملف JSON دون أي كتابة إلى Firebase
 * ============================================================================ */

const DELETED_COMPETITIONS_LOCAL_ARCHIVE_KEY = 'quran_deleted_competitions_archive_v1';
const recentlyArchivedCompetitionIds = new Map<string, number>();

interface LocalDeletedArchiveStore {
  entries: DeletedCompetitionBackupMeta[];
  payloads: Record<string, Competition>;
}

const readLocalDeletedArchive = (): LocalDeletedArchiveStore => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { entries: [], payloads: {} };
    }
    const raw = window.localStorage.getItem(DELETED_COMPETITIONS_LOCAL_ARCHIVE_KEY);
    if (!raw) return { entries: [], payloads: {} };
    const parsed = JSON.parse(raw);
    return {
      entries: Array.isArray(parsed?.entries) ? parsed.entries : [],
      payloads: parsed?.payloads && typeof parsed.payloads === 'object' ? parsed.payloads : {},
    };
  } catch {
    return { entries: [], payloads: {} };
  }
};

const writeLocalDeletedArchive = (store: LocalDeletedArchiveStore): boolean => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    window.localStorage.setItem(DELETED_COMPETITIONS_LOCAL_ARCHIVE_KEY, JSON.stringify(store));
    return true;
  } catch {
    // إذا امتلأت الذاكرة المحلية نحتفظ بأحدث 5 نسخ محلية فقط
    try {
      const trimmedEntries = store.entries.slice(0, 5);
      const trimmedPayloads: Record<string, Competition> = {};
      trimmedEntries.forEach(entry => {
        if (store.payloads[entry.backupId]) {
          trimmedPayloads[entry.backupId] = store.payloads[entry.backupId];
        }
      });
      window.localStorage.setItem(
        DELETED_COMPETITIONS_LOCAL_ARCHIVE_KEY,
        JSON.stringify({ entries: trimmedEntries, payloads: trimmedPayloads })
      );
      return true;
    } catch {
      return false;
    }
  }
};

const buildDeletedCompetitionMeta = (
  comp: Competition,
  backupId: string,
  now: number,
  reason: string,
  source: 'cloud' | 'local'
): DeletedCompetitionBackupMeta => {
  const levels = Array.isArray(comp.levels) ? comp.levels : [];
  const committeesCount = levels.reduce(
    (sum, lvl) => sum + (Array.isArray(lvl?.committees) ? lvl.committees.length : 0),
    0
  );
  return {
    backupId,
    competitionId: String(comp.id || ''),
    competitionName: String(comp.name || 'مسابقة بدون اسم'),
    seasonText: comp.seasonText ? String(comp.seasonText) : undefined,
    deletedAt: now,
    deletedAtIso: new Date(now).toISOString(),
    reason,
    levelsCount: levels.length,
    committeesCount,
    evaluatorsCount: Array.isArray(comp.evaluators) ? comp.evaluators.length : 0,
    participantsCount: Array.isArray(comp.participants) ? comp.participants.length : 0,
    evaluationsCount: Array.isArray(comp.evaluations) ? comp.evaluations.length : 0,
    source,
  };
};

const downloadCompetitionBackupJsonToDevice = (
  comp: Competition,
  meta: DeletedCompetitionBackupMeta
): boolean => {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    const payload = {
      version: '3.0',
      exportedAt: new Date(meta.deletedAt).toISOString(),
      backupMeta: meta,
      competitions: [comp],
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = (comp.name || 'competition').replace(/[^\u0600-\u06FFa-zA-Z0-9_-]+/g, '_');
    const dateStamp = new Date(meta.deletedAt).toISOString().split('T')[0];
    a.download = `backup_deleted_${safeName}_${dateStamp}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return true;
  } catch (err) {
    console.warn('Could not trigger local JSON backup download:', err);
    return false;
  }
};

/**
 * حفظ نسخة احتياطية إلزامية محلياً على الجهاز عند الحذف (في سجل الاستعادة المحلي + تنزيل ملف JSON)
 * تم إلغاء التخزين السحابي للنسخ الاحتياطية في Firebase بالكامل لتوفير الحصة اليومية المجانية.
 */
export const archiveDeletedCompetitionToCloud = async (
  comp: Competition,
  reason: string = 'حذف مسابقة',
  options?: { downloadToDevice?: boolean }
): Promise<{
  ok: boolean;
  savedToCloud: boolean;
  savedLocally: boolean;
  downloadedToDevice: boolean;
  meta: DeletedCompetitionBackupMeta;
  error?: string;
}> => {
  const now = Date.now();
  const safeCompId = String(comp?.id || 'comp').replace(/[^a-zA-Z0-9_-]/g, '');
  const backupId = `${now}_${safeCompId}_${Math.random().toString(36).slice(2, 7)}`;
  const sanitizedComp = sanitizeForFirebase(comp) as Competition;
  const localMeta = buildDeletedCompetitionMeta(sanitizedComp, backupId, now, reason, 'local');

  // تسجيل منع التكرار المؤقت
  recentlyArchivedCompetitionIds.set(String(comp?.id || ''), now);

  // 1) حفظ النسخة الاحتياطية في السجل المحلي على الجهاز
  const localStore = readLocalDeletedArchive();
  const nextLocalEntries = [
    localMeta,
    ...localStore.entries.filter(e => e.backupId !== backupId),
  ].slice(0, 20);
  const nextLocalPayloads: Record<string, Competition> = {
    ...localStore.payloads,
    [backupId]: sanitizedComp,
  };
  const savedLocally = writeLocalDeletedArchive({
    entries: nextLocalEntries,
    payloads: nextLocalPayloads,
  });

  // 2) تنزيل ملف النسخة الاحتياطية الإلزامي مباشرة على الجهاز عند الحذف الصريح
  const shouldDownload = options?.downloadToDevice !== false;
  const downloadedToDevice = shouldDownload
    ? downloadCompetitionBackupJsonToDevice(sanitizedComp, localMeta)
    : false;

  const ok = savedLocally || downloadedToDevice;
  return {
    ok,
    savedToCloud: false,
    savedLocally,
    downloadedToDevice,
    meta: localMeta,
    ...(ok ? {} : { error: 'تعذر حفظ النسخة الاحتياطية محلياً على الجهاز قبل الحذف.' }),
  };
};

export const listDeletedCompetitionBackupsFromCloud = async (): Promise<
  DeletedCompetitionBackupMeta[]
> => {
  // قراءة النسخ المحلية على الجهاز فقط (دون أي استهلاك لحصة Firebase)
  const localStore = readLocalDeletedArchive();
  return localStore.entries
    .filter(entry => Boolean(entry?.backupId))
    .map(entry => ({ ...entry, source: 'local' as const }))
    .sort((a, b) => Number(b.deletedAt || 0) - Number(a.deletedAt || 0));
};

export const loadDeletedCompetitionBackupFromCloud = async (
  backupId: string
): Promise<Competition | null> => {
  if (!backupId) return null;
  const localStore = readLocalDeletedArchive();
  return localStore.payloads[backupId] || null;
};

export const purgeDeletedCompetitionBackupFromCloud = async (
  backupId: string
): Promise<boolean> => {
  if (!backupId) return false;
  const localStore = readLocalDeletedArchive();
  const nextPayloads = { ...localStore.payloads };
  delete nextPayloads[backupId];
  return writeLocalDeletedArchive({
    entries: localStore.entries.filter(e => e.backupId !== backupId),
    payloads: nextPayloads,
  });
};

