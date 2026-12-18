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
  runTransaction,
  Unsubscribe,
} from 'firebase/firestore';
import { getAuth, Auth } from 'firebase/auth';
import firebaseAppletConfig from '../firebase-applet-config.json';
import type { Competition, DeletedCompetitionBackupMeta } from '../types';
import {
  reconcileEvaluationForCompetition,
  reconcileLegacyParticipantIdForComp,
} from './cloudMergeCore';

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

export type CloudConnectionIssue = 'quota' | 'permission' | 'offline' | 'error';
export type FirebaseDatabaseSlot = 'primary' | 'backup';
export type FirebaseSwitchMode = 'auto' | 'primary' | 'backup';

export interface ActiveFirebaseSlotInfo {
  activeSlot: FirebaseDatabaseSlot;
  switchMode: FirebaseSwitchMode;
  hasBackup: boolean;
  primaryProjectId: string;
  backupProjectId: string | null;
  activeProjectId: string;
  activeDatabaseId: string;
  primaryCooldownUntil: number;
  backupCooldownUntil: number;
}

export const CUSTOM_FIREBASE_CONFIG_STORAGE_KEY = 'quran_custom_firebase_config_v1';
export const FIREBASE_SWITCH_MODE_KEY = 'quran_firebase_switch_mode_v1';
export const FIREBASE_ACTIVE_SLOT_KEY = 'quran_firebase_active_slot_v1';
export const FIREBASE_SLOT_COOLDOWN_KEY = 'quran_firebase_slot_cooldown_v1';

export const HARDCODED_FIREBASE_CONFIG: Record<string, any> = {
  ...firebaseAppletConfig,
};

const utf8ToBase64UrlSafe = (str: string): string => {
  try {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  } catch {
    return '';
  }
};

const base64ToUtf8Safe = (str: string): string => {
  try {
    const binaryString = atob(str);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return '';
  }
};

const extractBalancedBraces = (input: string): string | null => {
  const start = input.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString: '"' | "'" | '`' | null = null;
  let escaped = false;
  for (let i = start; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (inString) {
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inString = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return input.slice(start, i + 1);
      }
    }
  }
  return null;
};

const normalizeParsedFirebaseConfig = (raw: any): Record<string, any> | null => {
  if (!raw || typeof raw !== 'object') return null;
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
  const projectId = typeof raw.projectId === 'string' ? raw.projectId.trim() : '';
  if (!apiKey || !projectId) return null;

  const isDefaultBuiltIn =
    projectId === HARDCODED_FIREBASE_CONFIG.projectId &&
    apiKey === HARDCODED_FIREBASE_CONFIG.apiKey &&
    (!raw.firestoreDatabaseId ||
      raw.firestoreDatabaseId === HARDCODED_FIREBASE_CONFIG.firestoreDatabaseId);

  const normalized: Record<string, any> = {
    apiKey,
    projectId,
    authDomain:
      typeof raw.authDomain === 'string' && raw.authDomain.trim()
        ? raw.authDomain.trim()
        : `${projectId}.firebaseapp.com`,
    appId: typeof raw.appId === 'string' ? raw.appId.trim() : '',
    storageBucket:
      typeof raw.storageBucket === 'string' && raw.storageBucket.trim()
        ? raw.storageBucket.trim()
        : `${projectId}.firebasestorage.app`,
    messagingSenderId:
      typeof raw.messagingSenderId === 'string' ? raw.messagingSenderId.trim() : '',
    ...(typeof raw.databaseURL === 'string' && raw.databaseURL.trim()
      ? { databaseURL: raw.databaseURL.trim() }
      : {}),
    ...(typeof raw.measurementId === 'string' && raw.measurementId.trim()
      ? { measurementId: raw.measurementId.trim() }
      : {}),
    firestoreDatabaseId:
      typeof raw.firestoreDatabaseId === 'string' && raw.firestoreDatabaseId.trim()
        ? raw.firestoreDatabaseId.trim()
        : isDefaultBuiltIn
        ? HARDCODED_FIREBASE_CONFIG.firestoreDatabaseId
        : '(default)',
  };

  return normalized;
};

export const smartParseFirebaseConfig = (input: any): Record<string, any> | null => {
  if (!input) return null;
  if (typeof input === 'object') {
    return normalizeParsedFirebaseConfig(input);
  }
  const trimmed = String(input).trim();
  if (!trimmed) return null;

  const tryParseCandidate = (candidate: string): Record<string, any> | null => {
    try {
      const parsed = JSON.parse(candidate);
      const norm = normalizeParsedFirebaseConfig(parsed);
      if (norm) return norm;
    } catch {}

    // محاولة تحويل صيغة JavaScript object التي يزودها Firebase Console
    try {
      const sanitizedJs = candidate
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, (_m, inner) => JSON.stringify(inner))
        .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
        .replace(/,\s*([}\]])/g, '$1');
      const parsed = JSON.parse(sanitizedJs);
      const norm = normalizeParsedFirebaseConfig(parsed);
      if (norm) return norm;
    } catch {}

    return null;
  };

  const directBlock = extractBalancedBraces(trimmed) || trimmed;
  const directParsed = tryParseCandidate(directBlock);
  if (directParsed) return directParsed;

  const decodedB64 = base64ToUtf8Safe(trimmed);
  if (decodedB64) {
    const b64Block = extractBalancedBraces(decodedB64) || decodedB64;
    const b64Parsed = tryParseCandidate(b64Block);
    if (b64Parsed) return b64Parsed;
  }

  return null;
};

const isSameFirebaseConfig = (a: Record<string, any>, b: Record<string, any>): boolean => {
  const dbA = a?.firestoreDatabaseId || '(default)';
  const dbB = b?.firestoreDatabaseId || '(default)';
  return (
    String(a?.apiKey || '') === String(b?.apiKey || '') &&
    String(a?.projectId || '') === String(b?.projectId || '') &&
    String(dbA) === String(dbB)
  );
};

const readStoredBackupFirebaseConfig = (): Record<string, any> | null => {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const savedRaw = window.localStorage.getItem(CUSTOM_FIREBASE_CONFIG_STORAGE_KEY);
    if (!savedRaw) return null;
    const parsed = smartParseFirebaseConfig(savedRaw);
    if (parsed && !isSameFirebaseConfig(parsed, HARDCODED_FIREBASE_CONFIG)) {
      return parsed;
    }
  } catch {}
  return null;
};

const readStoredSwitchMode = (): FirebaseSwitchMode => {
  if (typeof window === 'undefined' || !window.localStorage) return 'auto';
  try {
    const raw = window.localStorage.getItem(FIREBASE_SWITCH_MODE_KEY);
    if (raw === 'primary' || raw === 'backup' || raw === 'auto') return raw;
  } catch {}
  return 'auto';
};

const readStoredSlotCooldowns = (): Record<FirebaseDatabaseSlot, number> => {
  const fallback = { primary: 0, backup: 0 };
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const raw = window.localStorage.getItem(FIREBASE_SLOT_COOLDOWN_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return {
      primary: Number(parsed?.primary || 0) || 0,
      backup: Number(parsed?.backup || 0) || 0,
    };
  } catch {
    return fallback;
  }
};

const persistSlotCooldowns = (cooldowns: Record<FirebaseDatabaseSlot, number>) => {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(FIREBASE_SLOT_COOLDOWN_KEY, JSON.stringify(cooldowns));
  } catch {}
};

const getConfigForSlot = (slot: FirebaseDatabaseSlot): Record<string, any> | null => {
  if (slot === 'primary') return HARDCODED_FIREBASE_CONFIG;
  return readStoredBackupFirebaseConfig();
};

const processBootFbSyncParam = () => {
  if (typeof window === 'undefined') return;
  try {
    const urlParams = new URLSearchParams(window.location.search);
    const fbSyncParam = urlParams.get('fbSync');
    if (!fbSyncParam) return;
    if (fbSyncParam === 'default' || fbSyncParam === 'reset') {
      window.localStorage?.removeItem(CUSTOM_FIREBASE_CONFIG_STORAGE_KEY);
      window.localStorage?.setItem(FIREBASE_SWITCH_MODE_KEY, 'auto');
      window.localStorage?.setItem(FIREBASE_ACTIVE_SLOT_KEY, 'primary');
      return;
    }

    let rawJsonText = fbSyncParam;
    const decoded = base64ToUtf8Safe(fbSyncParam);
    if (decoded) rawJsonText = decoded;

    try {
      const bundle = JSON.parse(rawJsonText);
      if (bundle && typeof bundle === 'object' && bundle.backup) {
        const parsedBackup = smartParseFirebaseConfig(bundle.backup);
        if (parsedBackup && !isSameFirebaseConfig(parsedBackup, HARDCODED_FIREBASE_CONFIG)) {
          window.localStorage?.setItem(
            CUSTOM_FIREBASE_CONFIG_STORAGE_KEY,
            JSON.stringify(parsedBackup)
          );
          const mode: FirebaseSwitchMode =
            bundle.mode === 'primary' || bundle.mode === 'backup' || bundle.mode === 'auto'
              ? bundle.mode
              : 'auto';
          window.localStorage?.setItem(FIREBASE_SWITCH_MODE_KEY, mode);
          if (bundle.preferredSlot === 'backup' || bundle.preferredSlot === 'primary') {
            window.localStorage?.setItem(FIREBASE_ACTIVE_SLOT_KEY, bundle.preferredSlot);
          }
          return;
        }
      }
    } catch {}

    const parsedFromUrl = smartParseFirebaseConfig(fbSyncParam);
    if (parsedFromUrl) {
      if (isSameFirebaseConfig(parsedFromUrl, HARDCODED_FIREBASE_CONFIG)) {
        window.localStorage?.removeItem(CUSTOM_FIREBASE_CONFIG_STORAGE_KEY);
      } else {
        window.localStorage?.setItem(
          CUSTOM_FIREBASE_CONFIG_STORAGE_KEY,
          JSON.stringify(parsedFromUrl)
        );
        window.localStorage?.setItem(FIREBASE_SWITCH_MODE_KEY, 'auto');
        window.localStorage?.setItem(FIREBASE_ACTIVE_SLOT_KEY, 'backup');
      }
    }
  } catch {}
};

processBootFbSyncParam();

const resolveInitialBootSlot = (): FirebaseDatabaseSlot => {
  const backup = readStoredBackupFirebaseConfig();
  if (!backup) return 'primary';

  const mode = readStoredSwitchMode();
  if (mode === 'primary') return 'primary';
  if (mode === 'backup') return 'backup';

  const cooldowns = readStoredSlotCooldowns();
  const now = Date.now();
  const primaryInCooldown = now < cooldowns.primary;
  const backupInCooldown = now < cooldowns.backup;

  if (primaryInCooldown && !backupInCooldown) return 'backup';
  if (backupInCooldown && !primaryInCooldown) return 'primary';

  try {
    const savedSlot = window.localStorage?.getItem(FIREBASE_ACTIVE_SLOT_KEY);
    if (savedSlot === 'backup') return 'backup';
  } catch {}
  return 'primary';
};

const INITIAL_BOOT_SLOT: FirebaseDatabaseSlot = resolveInitialBootSlot();
export let ACTIVE_FIREBASE_CONFIG: Record<string, any> =
  getConfigForSlot(INITIAL_BOOT_SLOT) || HARDCODED_FIREBASE_CONFIG;

const slotAppCache = new Map<string, FirebaseApp>();
const slotFirestoreCache = new Map<string, Firestore>();

const getConfigCacheKey = (slot: FirebaseDatabaseSlot, cfg: Record<string, any>): string => {
  const dbId = cfg.firestoreDatabaseId || '(default)';
  return `${slot}::${cfg.projectId}::${dbId}::${cfg.apiKey}`;
};

const getOrCreateSlotAppAndFirestore = (
  slot: FirebaseDatabaseSlot
): { app: FirebaseApp; firestore: Firestore; config: Record<string, any> } | null => {
  const cfg = getConfigForSlot(slot);
  if (!cfg) return null;
  const key = getConfigCacheKey(slot, cfg);
  const existingFs = slotFirestoreCache.get(key);
  const existingApp = slotAppCache.get(key);
  if (existingFs && existingApp) {
    return { app: existingApp, firestore: existingFs, config: cfg };
  }

  let appInstance: FirebaseApp;
  if (slot === 'primary' && getApps().some(a => a.name === '[DEFAULT]')) {
    appInstance = getApp();
  } else {
    const namedAppId =
      slot === 'primary' && getApps().length === 0
        ? '[DEFAULT]'
        : `quran_${key.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60)}`;
    const found = getApps().find(a => a.name === namedAppId);
    if (found) {
      appInstance = found;
    } else if (namedAppId === '[DEFAULT]') {
      appInstance = initializeApp(cfg);
    } else {
      appInstance = initializeApp(cfg, namedAppId);
    }
  }

  const targetDbId =
    cfg.firestoreDatabaseId && cfg.firestoreDatabaseId !== '(default)'
      ? String(cfg.firestoreDatabaseId)
      : undefined;

  let fsInstance: Firestore;
  try {
    fsInstance = targetDbId
      ? initializeFirestore(
          appInstance,
          { experimentalAutoDetectLongPolling: true },
          targetDbId
        )
      : initializeFirestore(appInstance, {
          experimentalAutoDetectLongPolling: true,
        });
  } catch {
    fsInstance = targetDbId
      ? getFirestore(appInstance, targetDbId)
      : getFirestore(appInstance);
  }

  slotAppCache.set(key, appInstance);
  slotFirestoreCache.set(key, fsInstance);
  return { app: appInstance, firestore: fsInstance, config: cfg };
};

const primarySlotHandle = getOrCreateSlotAppAndFirestore('primary')!;
const initialSlotHandle =
  getOrCreateSlotAppAndFirestore(INITIAL_BOOT_SLOT) || primarySlotHandle;

export let rawFirestore: Firestore = initialSlotHandle.firestore;
export const auth: Auth = getAuth(primarySlotHandle.app);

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
 * Validate Connection to Firestore on demand (no automatic boot call to preserve daily read quota)
 */
export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(rawFirestore, 'appConfig', 'main'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore offline: Please check your Firebase configuration.');
      return false;
    }
    return false;
  }
}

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
  relaySyncedAt?: number;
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

interface BootHarvestSnapshot {
  competitions: any[];
  users: any[];
  globalEvaluators: any[];
  config: Record<string, any> | null;
}

const readBootPhoneStorageSnapshot = (): BootHarvestSnapshot => {
  const empty: BootHarvestSnapshot = {
    competitions: [],
    users: [],
    globalEvaluators: [],
    config: null,
  };
  if (typeof window === 'undefined' || !window.localStorage) return empty;
  try {
    let appDataComps: any[] = [];
    let appDataUsers: any[] = [];
    const rawApp =
      window.localStorage.getItem('competitionAppData') ||
      window.localStorage.getItem('halaqaAppData');
    if (rawApp) {
      try {
        const parsedApp = JSON.parse(rawApp);
        if (parsedApp && typeof parsedApp === 'object') {
          appDataComps = normalizeToArray(parsedApp.competitions);
          appDataUsers = normalizeToArray(parsedApp.users);
        }
      } catch {}
    }

    let rawCompsList: any[] = [];
    try {
      const rawComps = window.localStorage.getItem('competitions');
      if (rawComps) rawCompsList = normalizeToArray(JSON.parse(rawComps));
    } catch {}

    let globalEvaluators: any[] = [];
    try {
      const rawEvals = window.localStorage.getItem('competitionGlobalEvaluators');
      if (rawEvals) globalEvaluators = normalizeToArray(JSON.parse(rawEvals));
    } catch {}

    const appName = window.localStorage.getItem('competitionAppName');
    const supPass = window.localStorage.getItem('competitionSupervisorPassword');
    const customLogo = window.localStorage.getItem('competitionCustomLogo');
    const hasConfig = Boolean(appName || supPass || customLogo);

    const combinedComps =
      appDataComps.length > 0 && rawCompsList.length > 0
        ? mergeTwoCompetitionListsZeroLoss(appDataComps, rawCompsList)
        : appDataComps.length > 0
        ? appDataComps
        : rawCompsList;

    return {
      competitions: combinedComps,
      users: appDataUsers,
      globalEvaluators,
      config: hasConfig
        ? {
            ...(appName ? { appName } : {}),
            ...(supPass ? { supervisorPassword: supPass } : {}),
            ...(customLogo !== null ? { customLogo } : {}),
          }
        : null,
    };
  } catch {
    return empty;
  }
};

const harvestLocalPhoneEvaluationsOnBoot = (): BootHarvestSnapshot => {
  const snapshot = readBootPhoneStorageSnapshot();
  if (typeof window === 'undefined' || snapshot.competitions.length === 0) {
    return snapshot;
  }
  // مهم جداً: لا نعيد ضخ التقييمات المخزنة في كاش القراءة المحلي (localStorage.competitions)
  // إلى طابور الرفع المعلق، لأن التقييمات الفعلية غير المرفوعة تُحفظ مباشرة في PENDING_CLOUD_EVALUATIONS_KEY
  // عند الضغط على الحفظ. بدلاً من ذلك ننظف أي عناصر قديمة في الطابور سبق تصفيرها أو حذفها.
  try {
    const existingPending = getPendingCloudEvaluations();
    if (existingPending.length > 0) {
      const compById = new Map<string, any>();
      for (const comp of snapshot.competitions) {
        if (comp && comp.id) compById.set(String(comp.id), comp);
      }
      const filteredPending = existingPending.filter(item => {
        if (!item || !item.compId || !item.newEval) return false;
        const localComp = compById.get(String(item.compId));
        if (localComp && isEvaluationSuppressedByTombstone(localComp, item.newEval)) {
          return false;
        }
        return true;
      });
      if (filteredPending.length !== existingPending.length) {
        savePendingCloudEvaluations(filteredPending);
      }
    }
  } catch {}
  return snapshot;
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

const DOC_SAFE_BYTE_LIMIT = 80000; // تقسيم وتجزئة تلقائية مبكرة للمسابقات الكبيرة لخفض استهلاك حصة فايرستور بعشرات الأضعاف
const EVAL_SHARD_COUNT = 6; // تقسيم تلقائي للتقييمات على 6 مستندات صغيرة مستقلة لكل مسابقة كبيرة

const getEvalShardIndex = (participantId: number | string): number => {
  const n = Number(participantId);
  if (Number.isFinite(n)) return Math.abs(Math.trunc(n)) % EVAL_SHARD_COUNT;
  let h = 0;
  const s = String(participantId || '');
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % EVAL_SHARD_COUNT;
};

const getEvalShardDocId = (compId: string | number, shardIdx: number): string =>
  `${String(compId)}__evals_${shardIdx}`;

/**
 * تنظيف وتقليص حجم سجل التقييم بحذف مفاتيح الأخطاء الصفرية غير المؤثرة
 * مع الحفاظ الكامل على كل الدرجات والأخطاء المسجلة فعلياً
 */
const compactEvaluationForCloud = (ev: any): any => {
  const clean = sanitizeForFirebase(ev);
  if (!clean || typeof clean !== 'object') return clean;
  if (Array.isArray(clean.segments)) {
    clean.segments = clean.segments.map((seg: any) => {
      if (!seg || typeof seg !== 'object') return seg;
      const compactedErrors: Record<string, number> = {};
      if (seg.errorsCount && typeof seg.errorsCount === 'object') {
        Object.entries(seg.errorsCount).forEach(([k, v]) => {
          const num = Number(v);
          if (Number.isFinite(num) && num > 0) {
            compactedErrors[k] = num;
          }
        });
      }
      return {
        ...seg,
        errorsCount: compactedErrors,
      };
    });
  }
  return clean;
};

const stripInternalShardMeta = (comp: any): any => {
  if (!comp || typeof comp !== 'object') return comp;
  if (comp._evalShardsCount === undefined && comp._isIncompleteStub === undefined) return comp;
  const copy = { ...comp };
  delete copy._evalShardsCount;
  delete copy._isIncompleteStub;
  return copy;
};

const mergeEvaluationIntoArray = (evals: any[], cleanEval: any): any[] => {
  const next = Array.isArray(evals) ? [...evals] : [];
  const existingIdx = next.findIndex(
    (ev: any) =>
      Number(ev?.participantId) === Number(cleanEval.participantId) &&
      Number(ev?.evaluatorId) === Number(cleanEval.evaluatorId)
  );
  if (existingIdx >= 0) {
    if (Number(cleanEval.timestamp || 0) >= Number(next[existingIdx]?.timestamp || 0)) {
      next[existingIdx] = cleanEval;
    }
  } else {
    next.push(cleanEval);
  }
  return next;
};

const mergeEvaluationsArraysUnique = (arrays: any[][], compForTombstone?: any): any[] => {
  const byPair = new Map<string, any>();
  for (const arr of arrays) {
    if (!Array.isArray(arr)) continue;
    for (const rawEv of arr) {
      if (!rawEv || rawEv.participantId === undefined || rawEv.evaluatorId === undefined) continue;
      const ev = compForTombstone ? reconcileEvaluationForCompetition(compForTombstone, rawEv) : rawEv;
      if (compForTombstone && isEvaluationSuppressedByTombstone(compForTombstone, ev)) {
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

const partitionEvaluationsByShard = (evals: any[]): any[][] => {
  const buckets: any[][] = Array.from({ length: EVAL_SHARD_COUNT }, () => []);
  for (const ev of Array.isArray(evals) ? evals : []) {
    if (!ev) continue;
    const idx = getEvalShardIndex(ev.participantId);
    buckets[idx].push(ev);
  }
  return buckets;
};

const applyParticipantPatchToArray = (
  participants: any[],
  participantPatch?: {
    participantId: number | string;
    juzsOrSurahs?: string;
    isUnmemorized?: boolean;
    passageSeed?: number;
  }
): { participants: any[]; changed: boolean } => {
  const list = Array.isArray(participants) ? participants : [];
  if (!participantPatch) return { participants: list, changed: false };
  let changed = false;
  const updated = list.map((p: any) => {
    if (Number(p?.id) !== Number(participantPatch.participantId)) return p;
    const nextJuzs =
      participantPatch.juzsOrSurahs !== undefined ? participantPatch.juzsOrSurahs : p.juzsOrSurahs;
    const nextUnmem =
      participantPatch.isUnmemorized !== undefined ? participantPatch.isUnmemorized : p.isUnmemorized;
    const nextSeed =
      participantPatch.passageSeed !== undefined ? participantPatch.passageSeed : p.passageSeed;
    if (
      String(nextJuzs || '').trim() === String(p.juzsOrSurahs || '').trim() &&
      Boolean(nextUnmem) === Boolean(p.isUnmemorized) &&
      Number(nextSeed || 0) === Number(p.passageSeed || 0)
    ) {
      return p;
    }
    changed = true;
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
  return { participants: changed ? updated : list, changed };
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
    const reconciledEval = reconcileEvaluationForCompetition(c, cleanEval);
    if (respectTombstones && isEvaluationSuppressedByTombstone(c, reconciledEval)) {
      return c;
    }
    const currentEvals = mergeEvaluationIntoArray(c.evaluations, reconciledEval);
    const reconciledPatch = participantPatch
      ? {
          ...participantPatch,
          participantId: reconcileLegacyParticipantIdForComp(
            c,
            participantPatch.participantId,
            reconciledEval?.levelId,
            reconciledEval?.participantName
          ),
        }
      : undefined;
    const { participants: updatedParticipants } = applyParticipantPatchToArray(
      c.participants,
      reconciledPatch
    );

    return {
      ...c,
      evaluations: currentEvals,
      participants: updatedParticipants,
    };
  });
};

const purgeStaleLocalDraftsForCompetitions = (comps: any[]) => {
  if (typeof window === 'undefined' || !window.localStorage || !Array.isArray(comps) || comps.length === 0) {
    return;
  }
  try {
    const compMetaById = new Map<
      string,
      { resetAt: number; tombstones: Record<string, number> }
    >();
    for (const c of comps) {
      if (!c?.id) continue;
      const resetAt = Number(c.evaluationsResetAt || 0);
      const tombstones =
        c.deletedEvalTombstones && typeof c.deletedEvalTombstones === 'object'
          ? (c.deletedEvalTombstones as Record<string, number>)
          : {};
      if (resetAt > 0 || Object.keys(tombstones).length > 0) {
        compMetaById.set(String(c.id), { resetAt, tombstones });
      }
    }
    if (compMetaById.size === 0) return;

    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k || !k.startsWith('quran_eval_draft_')) continue;
      const rest = k.slice('quran_eval_draft_'.length);
      const parts = rest.split('_');
      if (parts.length < 3) continue;
      const participantId = parts[parts.length - 1];
      const evaluatorId = parts[parts.length - 2];
      const compId = parts.slice(0, parts.length - 2).join('_');
      const meta = compMetaById.get(compId);
      if (!meta) continue;
      try {
        const raw = window.localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const draftTs = Number(parsed?.updatedAt || 0);
        const pairDeletedAt = Number(
          meta.tombstones[evalPairTombstoneKey(evaluatorId, participantId)] || 0
        );
        const cutoff = Math.max(meta.resetAt, pairDeletedAt);
        if (cutoff > 0 && draftTs <= cutoff) {
          keysToRemove.push(k);
        }
      } catch {}
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {}
};

const mergeAllPendingEvaluationsIntoList = (comps: any[]): any[] => {
  purgeStaleLocalDraftsForCompetitions(comps);
  const pending = getPendingCloudEvaluations();
  if (pending.length === 0) return comps;
  let merged = [...comps];
  const validPending: PendingCloudEvaluationItem[] = [];
  let queueModified = false;

  for (const item of pending) {
    const targetComp = merged.find((c: any) => String(c?.id) === String(item.compId));
    const reconciledEval = targetComp
      ? reconcileEvaluationForCompetition(targetComp, item.newEval)
      : item.newEval;
    if (targetComp && isEvaluationSuppressedByTombstone(targetComp, reconciledEval)) {
      queueModified = true;
      continue;
    }
    let effectiveItem = item;
    if (targetComp && Number(reconciledEval?.participantId) !== Number(item.newEval?.participantId)) {
      queueModified = true;
      effectiveItem = {
        ...item,
        key: `${item.compId}_${reconciledEval.evaluatorId}_${reconciledEval.participantId}`,
        newEval: reconciledEval,
        ...(item.participantPatch
          ? {
              participantPatch: {
                ...item.participantPatch,
                participantId: reconciledEval.participantId,
              },
            }
          : {}),
      };
    }
    validPending.push(effectiveItem);
    merged = mergeSingleEvalIntoCompetitionsList(
      merged,
      effectiveItem.compId,
      effectiveItem.newEval,
      effectiveItem.participantPatch,
      true
    );
  }

  if (queueModified) {
    savePendingCloudEvaluations(validPending);
  }
  return merged;
};

const mergeTwoCompetitionListsZeroLoss = (primaryList: any[], secondaryList: any[]): any[] => {
  const byId = new Map<string, any>();
  const orderedIds: string[] = [];

  const register = (comp: any, isSecondary: boolean) => {
    if (!comp || !comp.id || comp._isIncompleteStub) return;
    const cid = String(comp.id);
    if (!byId.has(cid)) {
      orderedIds.push(cid);
      byId.set(cid, stripInternalShardMeta(comp));
      return;
    }
    const existing = byId.get(cid);
    const now = Date.now();
    const mergedResetAt =
      Math.max(Number(existing?.evaluationsResetAt || 0), Number(comp?.evaluationsResetAt || 0)) ||
      undefined;
    const mergedTombstones = pruneEvalTombstones(
      {
        ...(existing?.deletedEvalTombstones || {}),
        ...(comp?.deletedEvalTombstones || {}),
      },
      now
    );
    const existingParts = Array.isArray(existing?.participants) ? existing.participants : [];
    const compParts = Array.isArray(comp?.participants) ? comp.participants : [];
    const finalParticipants =
      compParts.length > existingParts.length ? compParts : existingParts;

    const tombstoneMeta = {
      id: cid,
      participants: finalParticipants,
      evaluationsResetAt: mergedResetAt,
      deletedEvalTombstones: mergedTombstones,
    };
    const mergedEvals = mergeEvaluationsArraysUnique(
      [existing?.evaluations || [], comp?.evaluations || []],
      tombstoneMeta
    );

    const existingLevels = Array.isArray(existing?.levels) ? existing.levels : [];
    const compLevels = Array.isArray(comp?.levels) ? comp.levels : [];
    const baseObj =
      isSecondary && compLevels.length > existingLevels.length
        ? { ...existing, ...comp }
        : existingLevels.length > 0
        ? { ...comp, ...existing }
        : { ...existing, ...comp };

    const eLiveTs = Number(existing?.liveShare?.updatedAt || 0);
    const cLiveTs = Number(comp?.liveShare?.updatedAt || 0);
    const freshestLiveShare =
      eLiveTs > cLiveTs
        ? existing?.liveShare
        : comp?.liveShare ?? existing?.liveShare;

    byId.set(
      cid,
      stripInternalShardMeta({
        ...baseObj,
        ...(freshestLiveShare !== undefined ? { liveShare: freshestLiveShare } : {}),
        participants: finalParticipants,
        evaluations: mergedEvals,
        ...(mergedResetAt !== undefined ? { evaluationsResetAt: mergedResetAt } : {}),
        ...(Object.keys(mergedTombstones).length > 0
          ? { deletedEvalTombstones: mergedTombstones }
          : {}),
      })
    );
  };

  normalizeToArray(primaryList).forEach(c => register(c, false));
  normalizeToArray(secondaryList).forEach(c => register(c, true));

  return mergeAllPendingEvaluationsIntoList(orderedIds.map(id => byId.get(id)).filter(Boolean));
};

const INITIAL_BOOT_PHONE_HARVEST = harvestLocalPhoneEvaluationsOnBoot();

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
  private lastWrittenShardHashByKey: Map<string, string> = new Map();
  private splitCompUnsubs: Map<string, Unsubscribe> = new Map();
  private splitCompDataById: Map<string, any> = new Map();
  private splitCompBaseById: Map<string, any> = new Map();
  private evalShardUnsubs: Map<string, Map<number, Unsubscribe>> = new Map();
  private evalShardsByCompId: Map<string, Map<number, any[]>> = new Map();
  private evalShardLoadedByCompId: Map<string, Set<number>> = new Map();
  private lastSplitStubs: any[] = [];
  private activeCloudWriteCount = 0;
  private hasDeferredSplitEmit = false;
  private hasDeferredCloudRefresh = false;
  private hasConfirmedCloudSnapshot = false;
  private connectionIssue: CloudConnectionIssue | null = null;
  private connectionIssueListeners: Set<(issue: CloudConnectionIssue | null) => void> = new Set();
  private retryTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
  private initialSnapshotWaiters: Map<string, Array<() => void>> = new Map();
  private activeSlot: FirebaseDatabaseSlot = INITIAL_BOOT_SLOT;
  private switchMode: FirebaseSwitchMode = readStoredSwitchMode();
  private slotCooldownUntil: Record<FirebaseDatabaseSlot, number> = readStoredSlotCooldowns();
  private isSwitchingSlot = false;
  private slotInfoListeners: Set<(info: ActiveFirebaseSlotInfo) => void> = new Set();

  // طبقة التبديل السحابي التلقائي الصامت (Firestore ↔ Netlify Blobs / Server Cloud Relay)
  private activeTransport: 'firestore' | 'relay' = 'firestore';
  private relayEndpoint: string | null = null;
  private relaySseEndpoint: string | null = null;
  private relayProbeDone = false;
  private relayProbePromise: Promise<string | null> | null = null;
  private relayUpdatedAt = 0;
  private relayPollTimer: ReturnType<typeof setInterval> | null = null;
  private relayEventSource: EventSource | null = null;
  private firestoreRecoveryTimer: ReturnType<typeof setInterval> | null = null;
  private hasSeededRelayOnConnect = false;
  private relayMirrorTimer: ReturnType<typeof setTimeout> | null = null;
  private isViewerSlotPaused = false;
  private lastConfirmedCloudCompsById: Map<string, any> = new Map();

  private getSlotDb(slot: FirebaseDatabaseSlot = this.activeSlot): Firestore {
    const handle = getOrCreateSlotAppAndFirestore(slot);
    return handle ? handle.firestore : rawFirestore;
  }

  public getActiveSlotInfo(): ActiveFirebaseSlotInfo {
    const backup = readStoredBackupFirebaseConfig();
    const activeCfg = getConfigForSlot(this.activeSlot) || HARDCODED_FIREBASE_CONFIG;
    return {
      activeSlot: this.activeSlot,
      switchMode: this.switchMode,
      hasBackup: Boolean(backup),
      primaryProjectId: String(HARDCODED_FIREBASE_CONFIG.projectId || ''),
      backupProjectId: backup ? String(backup.projectId || '') : null,
      activeProjectId: String(activeCfg.projectId || ''),
      activeDatabaseId: String(activeCfg.firestoreDatabaseId || '(default)'),
      primaryCooldownUntil: this.slotCooldownUntil.primary,
      backupCooldownUntil: this.slotCooldownUntil.backup,
    };
  }

  public subscribeSlotInfo(cb: (info: ActiveFirebaseSlotInfo) => void): () => void {
    this.slotInfoListeners.add(cb);
    try {
      cb(this.getActiveSlotInfo());
    } catch {}
    return () => {
      this.slotInfoListeners.delete(cb);
    };
  }

  private emitSlotInfo() {
    const info = this.getActiveSlotInfo();
    this.slotInfoListeners.forEach(cb => {
      try {
        cb(info);
      } catch {}
    });
  }

  private setSlotCooldown(slot: FirebaseDatabaseSlot, untilMs: number) {
    this.slotCooldownUntil = {
      ...this.slotCooldownUntil,
      [slot]: untilMs,
    };
    persistSlotCooldowns(this.slotCooldownUntil);
    this.emitSlotInfo();
  }

  private tryAutoFailoverOnIssue(issue: CloudConnectionIssue): boolean {
    if (issue === 'offline') return false;

    // 1. إذا وُجدت قاعدة Firebase احتياطية مهيّأة ننتقل إليها أولاً
    if (this.switchMode === 'auto' && !this.isSwitchingSlot) {
      const altSlot: FirebaseDatabaseSlot = this.activeSlot === 'primary' ? 'backup' : 'primary';
      if (getConfigForSlot(altSlot)) {
        const now = Date.now();
        if (now >= (this.slotCooldownUntil[altSlot] || 0)) {
          void this.switchDatabaseSlot(altSlot, {
            reason: 'auto_failover',
            mergeBeforeSwitch: true,
          });
          return true;
        }
      }
    }

    // 2. التبديل الصامت الفوري إلى سحابة Netlify / الخادم البديلة بدون أن يشعر المستخدمون بأي تغير
    void this.activateRelayFailoverMode();
    return true;
  }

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

  private setConnectionIssue(issue: CloudConnectionIssue | null) {
    if (this.connectionIssue === issue) return;
    this.connectionIssue = issue;
    this.connectionIssueListeners.forEach(cb => {
      try {
        cb(issue);
      } catch {}
    });
  }

  public getConnectionIssue(): CloudConnectionIssue | null {
    return this.connectionIssue;
  }

  public subscribeConnectionIssue(cb: (issue: CloudConnectionIssue | null) => void): () => void {
    this.connectionIssueListeners.add(cb);
    try {
      cb(this.connectionIssue);
    } catch {}
    return () => {
      this.connectionIssueListeners.delete(cb);
    };
  }

  private resolveWaitersFor(keys: string[]) {
    for (const k of keys) {
      const list = this.initialSnapshotWaiters.get(k);
      if (list && list.length > 0) {
        this.initialSnapshotWaiters.delete(k);
        list.forEach(fn => {
          try {
            fn();
          } catch {}
        });
      }
    }
  }

  private waitForCacheKey(waitKey: string, timeoutMs: number = 1600): Promise<void> {
    return new Promise(resolve => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, timeoutMs);
      if (!this.initialSnapshotWaiters.has(waitKey)) {
        this.initialSnapshotWaiters.set(waitKey, []);
      }
      this.initialSnapshotWaiters.get(waitKey)!.push(finish);
    });
  }

  private markQuotaExceededIfApplicable(err: any, allowFailover: boolean = true): boolean {
    if (this.isQuotaExceededError(err)) {
      const cooldownUntil = Date.now() + 5 * 60 * 1000;
      this.quotaExceededUntil = cooldownUntil;
      this.setSlotCooldown(this.activeSlot, cooldownUntil);
      if (this.activeTransport !== 'relay') {
        this.isOnline = false;
        this.setConnectionIssue('quota');
        this.notify('.info/connected', false);
      }
      this.resolveWaitersFor([
        'data',
        'data/competitions',
        'config',
        'data/users',
        'data/globalEvaluators',
      ]);
      if (allowFailover) {
        this.tryAutoFailoverOnIssue('quota');
      }
      return true;
    }
    return false;
  }

  private handleSnapshotError(
    contextLabel: string,
    err: any,
    allowFailover: boolean = true
  ): boolean {
    console.warn(`${contextLabel} realtime snapshot error:`, err?.message || err);
    if (this.markQuotaExceededIfApplicable(err, allowFailover)) {
      return true;
    }
    const code = String(err?.code || '').toLowerCase();
    const msg = String(err?.message || err || '').toLowerCase();
    const issue: CloudConnectionIssue =
      code.includes('permission-denied') || msg.includes('permission')
        ? 'permission'
        : (typeof navigator !== 'undefined' && !navigator.onLine) ||
          code.includes('unavailable') ||
          msg.includes('offline') ||
          msg.includes('network')
        ? 'offline'
        : 'error';
    if (issue === 'permission' || issue === 'error') {
      this.setSlotCooldown(this.activeSlot, Date.now() + 2 * 60 * 1000);
    }
    if (this.activeTransport !== 'relay' || issue === 'offline') {
      this.isOnline = false;
      this.setConnectionIssue(issue);
      this.notify('.info/connected', false);
    }
    this.resolveWaitersFor([
      'data',
      'data/competitions',
      'config',
      'data/users',
      'data/globalEvaluators',
    ]);
    if (allowFailover && (issue === 'permission' || issue === 'error')) {
      this.tryAutoFailoverOnIssue(issue);
    }
    return false;
  }

  public isQuotaCoolingDown(): boolean {
    if (this.activeTransport === 'relay') return false;
    return Date.now() < this.quotaExceededUntil;
  }

  constructor() {
    void this.ensureRelayProbed().then(ep => {
      if (ep && this.isQuotaCoolingDown() && !this.isViewerSlotPaused) {
        void this.activateRelayFailoverMode();
      }
    });
    this.initDocListeners();
    this.initBroadcastChannel();
    this.initOnlineRecovery();
  }

  private async ensureRelayProbed(): Promise<string | null> {
    if (this.relayProbeDone) return this.relayEndpoint;
    if (this.relayProbePromise) return this.relayProbePromise;
    if (typeof window === 'undefined' || typeof fetch !== 'function') {
      this.relayProbeDone = true;
      return null;
    }

    this.relayProbePromise = (async () => {
      const candidates = ['/.netlify/functions/cloud-sync', '/api/cloud-sync'];
      for (const endpoint of candidates) {
        try {
          const resp = await withTimeout(
            fetch(`${endpoint}?since=0`, {
              method: 'GET',
              headers: { Accept: 'application/json' },
              cache: 'no-store',
            }),
            3500
          );
          const ct = String(resp.headers.get('content-type') || '').toLowerCase();
          if (resp.ok && ct.includes('application/json')) {
            const data = await resp.json();
            if (data && data.ok === true) {
              this.relayEndpoint = endpoint;
              this.relaySseEndpoint =
                endpoint === '/api/cloud-sync' ? '/api/cloud-sync/stream' : null;
              this.relayProbeDone = true;
              return endpoint;
            }
          }
        } catch {}
      }
      this.relayProbeDone = true;
      return null;
    })();

    return this.relayProbePromise;
  }

  private applyRelayStatePayload(state: any) {
    if (!state || typeof state !== 'object') return;
    if (Number(state.updatedAt || 0) > this.relayUpdatedAt) {
      this.relayUpdatedAt = Number(state.updatedAt);
    }

    this.hasConfirmedCloudSnapshot = true;
    this.hasLoadedCompetitionsFromCloud = true;

    const remoteComps = normalizeToArray(state.competitions).filter(
      (c: any) => c && !c._isIncompleteStub
    );
    this.recordConfirmedCloudComps(remoteComps);
    this.cloudCompetitionsDocExists = remoteComps.length > 0;
    const localComps = this.getBestLocalCompetitionsSnapshot();
    const mergedComps =
      remoteComps.length > 0
        ? mergeTwoCompetitionListsZeroLoss(remoteComps, localComps)
        : mergeAllPendingEvaluationsIntoList(localComps);

    if (mergedComps.length > 0 || remoteComps.length > 0) {
      const ts = Number(state.updatedAt || Date.now());
      if (ts > this.lastCompUpdatedAt) this.lastCompUpdatedAt = ts;
      this.memoryCache['data/competitions'] = mergedComps;
      this.syncRemoteCompHashes(mergedComps);
      this.resolveWaitersFor(['data/competitions', 'data']);
      this.notify('data/competitions', mergedComps);
    } else {
      this.resolveWaitersFor(['data/competitions', 'data']);
    }

    const remoteUsers = normalizeToArray(state.users);
    if (remoteUsers.length > 0) {
      this.memoryCache['data/users'] = remoteUsers;
      this.resolveWaitersFor(['data/users', 'data']);
      this.notify('data/users', remoteUsers);
    }

    const remoteEvaluators = normalizeToArray(state.globalEvaluators);
    if (remoteEvaluators.length > 0) {
      this.memoryCache['data/globalEvaluators'] = remoteEvaluators;
      this.resolveWaitersFor(['data/globalEvaluators']);
      this.notify('data/globalEvaluators', remoteEvaluators);
      this.notify('data/evaluators', remoteEvaluators);
    }

    if (state.config && typeof state.config === 'object') {
      this.memoryCache['config'] = state.config;
      this.resolveWaitersFor(['config']);
      this.notify('config', state.config);
      if (state.config.appName !== undefined) this.notify('config/appName', state.config.appName);
      if (state.config.customLogo !== undefined)
        this.notify('config/customLogo', state.config.customLogo);
      if (state.config.supervisorPassword !== undefined)
        this.notify('config/supervisorPassword', state.config.supervisorPassword);
    }

    this.notify('data', {
      competitions: this.memoryCache['data/competitions'] || [],
      users: this.memoryCache['data/users'] || [],
      globalEvaluators: this.memoryCache['data/globalEvaluators'] || [],
    });

    this.isOnline = true;
    this.setConnectionIssue(null);
    this.notify('.info/connected', true);
  }

  private async postOperationToRelay(op: Record<string, any>): Promise<any | null> {
    const endpoint = await this.ensureRelayProbed();
    if (!endpoint || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return null;
    }
    try {
      const resp = await withTimeout(
        fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(op),
        }),
        9000
      );
      if (!resp.ok) return null;
      const data = await resp.json();
      if (data && data.ok && data.state) {
        if (this.activeTransport === 'relay') {
          this.applyRelayStatePayload(data.state);
        } else if (Number(data.updatedAt || 0) > this.relayUpdatedAt) {
          this.relayUpdatedAt = Number(data.updatedAt);
        }
        return data;
      }
      return null;
    } catch {
      return null;
    }
  }

  private mirrorFullStateToRelayBackground() {
    if (!this.relayEndpoint) return;
    const comps = this.getBestLocalCompetitionsSnapshot();
    const users =
      normalizeToArray(this.memoryCache['data/users']).length > 0
        ? normalizeToArray(this.memoryCache['data/users'])
        : INITIAL_BOOT_PHONE_HARVEST.users;
    const globalEvaluators =
      normalizeToArray(this.memoryCache['data/globalEvaluators']).length > 0
        ? normalizeToArray(this.memoryCache['data/globalEvaluators'])
        : INITIAL_BOOT_PHONE_HARVEST.globalEvaluators;
    const config = this.memoryCache['config'] || INITIAL_BOOT_PHONE_HARVEST.config || null;
    if (comps.length === 0 && users.length === 0 && !config) return;
    void this.postOperationToRelay({
      type: 'sync_state',
      ...(comps.length > 0 ? { competitions: sanitizeForFirebase(comps) } : {}),
      ...(users.length > 0 ? { users: sanitizeForFirebase(users) } : {}),
      ...(globalEvaluators.length > 0
        ? { globalEvaluators: sanitizeForFirebase(globalEvaluators) }
        : {}),
      ...(config ? { config: sanitizeForFirebase(config) } : {}),
    });
  }

  private scheduleMirrorToRelayBackground(delayMs: number = 900) {
    if (this.activeTransport === 'relay') return;
    if (this.relayMirrorTimer) clearTimeout(this.relayMirrorTimer);
    this.relayMirrorTimer = setTimeout(() => {
      this.relayMirrorTimer = null;
      void this.ensureRelayProbed().then(ep => {
        if (ep) this.mirrorFullStateToRelayBackground();
      });
    }, delayMs);
  }

  private isRelayTransportActive(): boolean {
    return this.activeTransport === 'relay';
  }

  private async pollRelayOnce(forceFresh: boolean = false): Promise<any | null> {
    if (this.isViewerSlotPaused || !this.relayEndpoint || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return null;
    }
    try {
      const sinceParam = forceFresh ? 0 : this.relayUpdatedAt;
      const resp = await withTimeout(
        fetch(`${this.relayEndpoint}?since=${sinceParam}`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        }),
        6000
      );
      if (!resp.ok) return null;
      const data = await resp.json();
      if (!data || !data.ok) return null;
      if (data.unchanged && !forceFresh) {
        this.isOnline = true;
        this.setConnectionIssue(null);
        this.notify('.info/connected', true);
        return null;
      }
      if (data.state) {
        this.applyRelayStatePayload(data.state);
        return data.state;
      }
      return null;
    } catch {
      return null;
    }
  }

  private stopRelayTransportLoops() {
    if (this.relayPollTimer) {
      clearInterval(this.relayPollTimer);
      this.relayPollTimer = null;
    }
    if (this.relayEventSource) {
      try {
        this.relayEventSource.close();
      } catch {}
      this.relayEventSource = null;
    }
    if (this.firestoreRecoveryTimer) {
      clearInterval(this.firestoreRecoveryTimer);
      this.firestoreRecoveryTimer = null;
    }
  }

  private async activateRelayFailoverMode() {
    if (this.isViewerSlotPaused) return;
    const endpoint = await this.ensureRelayProbed();
    if (!endpoint || this.isViewerSlotPaused) return;
    if (this.activeTransport === 'relay') {
      void this.pollRelayOnce();
      this.startRelayLoopsIfNeeded();
      return;
    }

    this.activeTransport = 'relay';

    // إيقاف مستمعي Firestore المعلقين حتى لا تستهلك الحصة أو تصدر أخطاء
    this.retryTimers.forEach(t => clearTimeout(t));
    this.retryTimers.clear();
    this.unsubs.forEach(unsub => {
      try {
        unsub();
      } catch {}
    });
    this.unsubs.clear();
    this.clearSplitCompetitionListeners();

    this.setConnectionIssue(null);

    // 1. جلب أحدث حالة من السحابة البديلة ودمجها مع بيانات الهاتف المحلية
    await this.pollRelayOnce();

    // 2. دفع أي بيانات أو تقييمات موجودة على الهاتف إلى السحابة فوراً بعد التحديث
    if (!this.hasSeededRelayOnConnect) {
      this.hasSeededRelayOnConnect = true;
      const localComps = this.getBestLocalCompetitionsSnapshot();
      const users =
        normalizeToArray(this.memoryCache['data/users']).length > 0
          ? normalizeToArray(this.memoryCache['data/users'])
          : INITIAL_BOOT_PHONE_HARVEST.users;
      const evals =
        normalizeToArray(this.memoryCache['data/globalEvaluators']).length > 0
          ? normalizeToArray(this.memoryCache['data/globalEvaluators'])
          : INITIAL_BOOT_PHONE_HARVEST.globalEvaluators;
      const cfg = this.memoryCache['config'] || INITIAL_BOOT_PHONE_HARVEST.config;
      if (localComps.length > 0 || users.length > 0 || evals.length > 0 || cfg) {
        await this.postOperationToRelay({
          type: 'sync_state',
          ...(localComps.length > 0 ? { competitions: sanitizeForFirebase(localComps) } : {}),
          ...(users.length > 0 ? { users: sanitizeForFirebase(users) } : {}),
          ...(evals.length > 0 ? { globalEvaluators: sanitizeForFirebase(evals) } : {}),
          ...(cfg ? { config: sanitizeForFirebase(cfg) } : {}),
        });
      }
    }

    await this.flushPendingEvaluations().catch(() => {});

    // 3. تشغيل المزامنة اللحظية عبر SSE (في بيئة الخادم) + الاستطلاع الذكي السريع (في Netlify)
    this.startRelayLoopsIfNeeded();
  }

  private startRelayLoopsIfNeeded() {
    if (this.isViewerSlotPaused || this.activeTransport !== 'relay') return;

    if (this.relaySseEndpoint && typeof EventSource !== 'undefined' && !this.relayEventSource) {
      try {
        const es = new EventSource(this.relaySseEndpoint);
        es.onmessage = ev => {
          try {
            const parsed = JSON.parse(ev.data);
            if (parsed?.state) {
              this.applyRelayStatePayload(parsed.state);
            }
          } catch {}
        };
        this.relayEventSource = es;
      } catch {}
    }

    if (!this.relayPollTimer) {
      this.relayPollTimer = setInterval(() => {
        if (this.isViewerSlotPaused || this.activeTransport !== 'relay') return;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        void this.pollRelayOnce();
      }, 3500);
    }

    // 4. فحص هادئ كل 5 دقائق لعودة حصة Firestore ثم الدمج التلقائي دون أن يشعر المستخدمون
    if (!this.firestoreRecoveryTimer) {
      this.firestoreRecoveryTimer = setInterval(() => {
        void this.tryRestoreFirestoreFromRelay();
      }, 5 * 60 * 1000);
    }
  }

  private async tryRestoreFirestoreFromRelay() {
    if (this.isViewerSlotPaused || this.activeTransport !== 'relay') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    try {
      const activeFs = this.getSlotDb();
      await withTimeout(getDocFromServer(doc(activeFs, 'appConfig', 'main')), 4500);

      // عادت قاعدة Firebase للعمل! نقوم بدمج كل ما جُمع في السحابة البديلة داخل Firestore بسلاسة
      this.quotaExceededUntil = 0;
      this.setSlotCooldown(this.activeSlot, 0);
      await this.pollRelayOnce();

      const relayComps = this.getBestLocalCompetitionsSnapshot();
      const now = Date.now();
      if (relayComps.length > 0) {
        await withTimeout(
          this.persistCompetitionListToFirestore(relayComps, now, undefined, {
            targetDb: activeFs,
          }),
          10000
        );
      }

      const users = normalizeToArray(this.memoryCache['data/users']);
      if (users.length > 0) {
        await this.safeWriteDoc('appData', 'users', { list: sanitizeForFirebase(users), updatedAt: now }, false, activeFs).catch(() => {});
      }
      const globalEvals = normalizeToArray(this.memoryCache['data/globalEvaluators']);
      if (globalEvals.length > 0) {
        await this.safeWriteDoc('appData', 'evaluators', { list: sanitizeForFirebase(globalEvals), updatedAt: now }, false, activeFs).catch(() => {});
      }
      if (this.memoryCache['config']) {
        await this.safeWriteDoc('appConfig', 'main', { ...sanitizeForFirebase(this.memoryCache['config']), updatedAt: now }, true, activeFs).catch(() => {});
      }

      this.activeTransport = 'firestore';
      this.stopRelayTransportLoops();
      this.initDocListeners();
      void this.flushPendingEvaluations().catch(() => {});
    } catch {
      // ما زالت حصة Firebase متوقفة — نبقى على السحابة البديلة بهدوء
    }
  }

  private initOnlineRecovery() {
    if (typeof window === 'undefined') return;
    window.addEventListener('online', () => {
      if (this.connectionIssue === 'offline') {
        this.setConnectionIssue(null);
      }
      if (this.activeTransport === 'relay') {
        void this.pollRelayOnce();
      } else {
        this.initDocListeners();
      }
      this.flushPendingEvaluations().catch(() => {});
    });
    window.addEventListener('offline', () => {
      this.isOnline = false;
      this.setConnectionIssue('offline');
      this.notify('.info/connected', false);
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && navigator.onLine) {
          if (this.activeTransport === 'relay') {
            void this.pollRelayOnce();
          }
          if (getPendingCloudEvaluations().length > 0 && !this.isFlushingPending) {
            void this.flushPendingEvaluations().catch(() => {});
          }
        }
      });
    }
    setInterval(() => {
      if (
        typeof navigator !== 'undefined' &&
        navigator.onLine &&
        !this.isQuotaCoolingDown()
      ) {
        const pending = getPendingCloudEvaluations();
        if (pending.length > 0 && !this.isFlushingPending) {
          this.flushPendingEvaluations().catch(() => {});
        }
      }
    }, 15000);
  }

  private markConnected() {
    const wasOffline = !this.isOnline;
    this.hasConfirmedCloudSnapshot = true;
    this.quotaExceededUntil = 0;
    if (this.slotCooldownUntil[this.activeSlot] > 0) {
      this.setSlotCooldown(this.activeSlot, 0);
    }
    this.isOnline = true;
    this.setConnectionIssue(null);
    this.notify('.info/connected', true);
    if (wasOffline) {
      this.flushPendingEvaluations().catch(() => {});
    }
  }

  private scheduleListenerRetry(
    docKey: string,
    retryFn: () => void,
    isQuota: boolean
  ) {
    if (this.isViewerSlotPaused || this.activeTransport === 'relay') {
      return;
    }
    const existing = this.retryTimers.get(docKey);
    if (existing) clearTimeout(existing);
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return;
    }
    const delayMs = isQuota ? 180000 : 10000;
    const timer = setTimeout(() => {
      this.retryTimers.delete(docKey);
      if (this.isViewerSlotPaused || this.activeTransport === 'relay') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      retryFn();
    }, delayMs);
    this.retryTimers.set(docKey, timer);
  }

  public setViewerSlotPaused(paused: boolean) {
    if (this.isViewerSlotPaused === paused) return;
    this.isViewerSlotPaused = paused;
    if (paused) {
      this.retryTimers.forEach(t => clearTimeout(t));
      this.retryTimers.clear();
      this.unsubs.forEach(unsub => {
        try {
          unsub();
        } catch {}
      });
      this.unsubs.clear();
      this.clearSplitCompetitionListeners();
      this.stopRelayTransportLoops();
      return;
    }

    if (this.activeTransport === 'relay') {
      void this.pollRelayOnce();
      this.startRelayLoopsIfNeeded();
    } else {
      this.initDocListeners();
    }
  }

  public async acquireDashboardSlot(
    compId: string,
    sessionId: string,
    maxViewers: number
  ): Promise<{
    enforced: boolean;
    allowed: boolean;
    activeCount: number;
    maxViewers: number;
  }> {
    const cleanMax = Math.min(20, Math.max(1, Math.round(Number(maxViewers) || 5)));
    const endpoint = await this.ensureRelayProbed();
    if (!endpoint) {
      return { enforced: false, allowed: true, activeCount: 1, maxViewers: cleanMax };
    }
    try {
      const resp = await withTimeout(
        fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            type: 'acquire_dashboard_slot',
            compId: String(compId),
            sessionId: String(sessionId),
            maxViewers: cleanMax,
          }),
          cache: 'no-store',
        }),
        4500
      );
      if (!resp.ok) {
        return { enforced: false, allowed: true, activeCount: 1, maxViewers: cleanMax };
      }
      const data = await resp.json();
      if (!data || data.ok !== true || typeof data.allowed !== 'boolean') {
        return { enforced: false, allowed: true, activeCount: 1, maxViewers: cleanMax };
      }
      return {
        enforced: true,
        allowed: Boolean(data.allowed),
        activeCount: Number(data.activeCount || 0),
        maxViewers: Number(data.maxViewers || cleanMax),
      };
    } catch {
      return { enforced: false, allowed: true, activeCount: 1, maxViewers: cleanMax };
    }
  }

  public releaseDashboardSlot(compId: string, sessionId: string) {
    const endpoint = this.relayEndpoint;
    if (!endpoint || !compId || !sessionId || typeof window === 'undefined') return;
    const payload = JSON.stringify({
      type: 'release_dashboard_slot',
      compId: String(compId),
      sessionId: String(sessionId),
    });
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        const blob = new Blob([payload], { type: 'application/json' });
        if (navigator.sendBeacon(endpoint, blob)) {
          return;
        }
      }
    } catch {}
    void fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  }

  public reconnectNow() {
    if (this.isViewerSlotPaused) return;
    this.quotaExceededUntil = 0;
    this.setSlotCooldown(this.activeSlot, 0);
    if (this.activeTransport === 'relay') {
      void this.pollRelayOnce();
      void this.tryRestoreFirestoreFromRelay();
      void this.flushPendingEvaluations().catch(() => {});
      return;
    }
    this.retryTimers.forEach(t => clearTimeout(t));
    this.retryTimers.clear();
    this.unsubs.forEach(unsub => {
      try {
        unsub();
      } catch {}
    });
    this.unsubs.clear();
    this.clearSplitCompetitionListeners();
    this.setConnectionIssue(null);
    this.initDocListeners();
    this.flushPendingEvaluations().catch(() => {});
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
    if (this.isViewerSlotPaused || this.activeTransport === 'relay') return;
    this.listenToCompetitions();
    this.listenToConfig();
    this.listenToUsers();
    this.listenToEvaluators();
  }

  private async readDocPreferServer(docRef: ReturnType<typeof doc>, preferServer: boolean) {
    if (preferServer) {
      try {
        return await withTimeout(getDocFromServer(docRef), 8000);
      } catch (err: any) {
        if (this.isQuotaExceededError(err)) {
          throw err;
        }
        return await getDoc(docRef);
      }
    }
    return await getDoc(docRef);
  }

  private async hydrateCompetitionsList(
    rawList: any[],
    preferServer: boolean = false
  ): Promise<any[]> {
    const items = normalizeToArray(rawList);
    const needsHydration = items.some((c: any) => Boolean(c?._storedInSeparateDoc));
    if (!needsHydration) return items.map(stripInternalShardMeta);

    const hydrated = await Promise.all(
      items.map(async (item: any) => {
        if (!item?._storedInSeparateDoc || !item?.id) return stripInternalShardMeta(item);
        const compId = String(item.id);
        try {
          const activeFs = this.getSlotDb();
          const docRef = doc(activeFs, 'competitions', compId);
          const snap = await this.readDocPreferServer(docRef, preferServer);
          if (snap.exists()) {
            const payload = snap.data();
            const fullComp = payload?.competition;
            if (fullComp && typeof fullComp === 'object') {
              const shardsCount = Number(fullComp._evalShardsCount || 0);
              let mergedEvaluations = Array.isArray(fullComp.evaluations)
                ? fullComp.evaluations
                : [];
              if (shardsCount > 0) {
                const shardResults = await Promise.all(
                  Array.from({ length: shardsCount }, (_, idx) =>
                    this.readDocPreferServer(
                      doc(activeFs, 'competitions', getEvalShardDocId(compId, idx)),
                      preferServer
                    )
                      .then(sSnap => ({ ok: true as const, snap: sSnap }))
                      .catch(() => ({ ok: false as const, snap: null }))
                  )
                );
                const shardArrays: any[][] = [mergedEvaluations];
                const shardMap = new Map<number, any[]>();
                const loadedSet = new Set<number>();
                const prevShards = this.evalShardsByCompId.get(compId);
                shardResults.forEach((res, idx) => {
                  if (res.ok && res.snap) {
                    const arr =
                      res.snap.exists() && Array.isArray(res.snap.data()?.evaluations)
                        ? res.snap.data()!.evaluations
                        : [];
                    shardArrays.push(arr);
                    shardMap.set(idx, arr);
                    loadedSet.add(idx);
                  } else if (prevShards?.has(idx)) {
                    const cachedBucket = prevShards.get(idx) || [];
                    shardArrays.push(cachedBucket);
                    shardMap.set(idx, cachedBucket);
                    loadedSet.add(idx);
                  }
                });
                this.splitCompBaseById.set(compId, fullComp);
                this.evalShardsByCompId.set(compId, shardMap);
                this.evalShardLoadedByCompId.set(compId, loadedSet);
                mergedEvaluations = mergeEvaluationsArraysUnique(shardArrays, fullComp);
              }
              return stripInternalShardMeta({
                ...fullComp,
                evaluations: mergedEvaluations,
                isActive:
                  item.isActive !== undefined ? Boolean(item.isActive) : Boolean(fullComp.isActive),
              });
            }
          }
        } catch (err) {
          console.warn('Could not hydrate split competition doc:', item.id, err);
        }
        const cachedFull =
          this.splitCompDataById.get(compId) ||
          normalizeToArray(this.memoryCache['data/competitions']).find(
            (c: any) => String(c?.id) === compId && !c?._isIncompleteStub
          );
        if (cachedFull && Array.isArray(cachedFull.levels) && cachedFull.levels.length > 0) {
          return stripInternalShardMeta({
            ...cachedFull,
            isActive:
              item.isActive !== undefined ? Boolean(item.isActive) : Boolean(cachedFull.isActive),
          });
        }
        return {
          ...stripInternalShardMeta(item),
          _isIncompleteStub: true,
        };
      })
    );
    return hydrated;
  }

  /**
   * قراءة ودمج كافة التقييمات الموجودة للمسابقة عبر جميع طبقات Firestore:
   * (appData/competitions + competitions/{id} + الأجزاء competitions/{id}__evals_0..5)
   * حتى لا تضيع أي تقييمات في حال تم حفظ نسخة قديمة أو أُعيد تجميع المستندات.
   */
  private async fetchServerCompMapWithAllEvalLayers(
    targetCompIds?: Set<string>,
    scanAllShardsForTargets: boolean = false,
    targetDb?: Firestore
  ): Promise<Map<string, any>> {
    const dbToUse = targetDb || this.getSlotDb();
    const serverById = new Map<string, any>();
    try {
      const appSnap = await this.readDocPreferServer(
        doc(dbToUse, 'appData', 'competitions'),
        true
      );
      if (appSnap.exists()) {
        const rawList = normalizeToArray(appSnap.data()?.list ?? appSnap.data());
        for (const item of rawList) {
          if (item?.id) {
            serverById.set(String(item.id), item);
          }
        }
      }
    } catch (err: any) {
      if (this.isQuotaExceededError(err)) {
        throw err;
      }
      console.warn('Could not read appData/competitions from server for merge:', err);
    }

    const lastStubIds = new Set(
      (this.lastSplitStubs || [])
        .filter((s: any) => Boolean(s?._storedInSeparateDoc && s?.id))
        .map((s: any) => String(s.id))
    );
    const idsToInspect = new Set<string>();
    serverById.forEach((val, id) => {
      if (val?._storedInSeparateDoc || scanAllShardsForTargets) {
        idsToInspect.add(id);
      }
    });
    if (scanAllShardsForTargets && targetCompIds) {
      targetCompIds.forEach(id => {
        if (id) idsToInspect.add(String(id));
      });
    } else if (serverById.size === 0 && targetCompIds) {
      targetCompIds.forEach(id => {
        if (id && lastStubIds.has(String(id))) idsToInspect.add(String(id));
      });
    }

    await Promise.all(
      Array.from(idsToInspect).map(async compId => {
        const baseFromList = serverById.get(compId);
        let splitComp: any = null;
        try {
          const splitSnap = await this.readDocPreferServer(
            doc(dbToUse, 'competitions', compId),
            true
          );
          if (splitSnap.exists() && splitSnap.data()?.competition) {
            splitComp = splitSnap.data()!.competition;
          }
        } catch {}

        const declaredShards = Number(splitComp?._evalShardsCount || 0);
        const shardsToRead = scanAllShardsForTargets
          ? Math.max(declaredShards, EVAL_SHARD_COUNT)
          : splitComp
          ? Math.max(declaredShards, EVAL_SHARD_COUNT)
          : 0;

        const shardArrays: any[][] = [];
        if (shardsToRead > 0) {
          const shardSnaps = await Promise.all(
            Array.from({ length: shardsToRead }, (_, idx) =>
              this.readDocPreferServer(
                doc(dbToUse, 'competitions', getEvalShardDocId(compId, idx)),
                true
              ).catch(() => null)
            )
          );
          shardSnaps.forEach(sSnap => {
            if (sSnap && sSnap.exists() && Array.isArray(sSnap.data()?.evaluations)) {
              shardArrays.push(sSnap.data()!.evaluations);
            }
          });
        }

        const primaryComp =
          splitComp ||
          (baseFromList && !baseFromList._storedInSeparateDoc ? baseFromList : null);
        if (!primaryComp && shardArrays.length === 0) return;

        const mergedResetAt =
          Math.max(
            Number(baseFromList?.evaluationsResetAt || 0),
            Number(splitComp?.evaluationsResetAt || 0)
          ) || undefined;
        const mergedTombstones = {
          ...(baseFromList?.deletedEvalTombstones || {}),
          ...(splitComp?.deletedEvalTombstones || {}),
        };
        const resolvedBase = primaryComp || baseFromList || { id: compId };
        const tombstoneMeta = {
          ...resolvedBase,
          evaluationsResetAt: mergedResetAt,
          deletedEvalTombstones: mergedTombstones,
        };

        const evalArrays: any[][] = [];
        if (Array.isArray(baseFromList?.evaluations)) evalArrays.push(baseFromList.evaluations);
        if (Array.isArray(splitComp?.evaluations)) evalArrays.push(splitComp.evaluations);
        evalArrays.push(...shardArrays);

        const mergedEvals = mergeEvaluationsArraysUnique(evalArrays, tombstoneMeta);
        const resolvedComp = stripInternalShardMeta({
          ...resolvedBase,
          evaluations: mergedEvals,
          ...(mergedResetAt ? { evaluationsResetAt: mergedResetAt } : {}),
          ...(Object.keys(mergedTombstones).length > 0
            ? { deletedEvalTombstones: mergedTombstones }
            : {}),
        });
        serverById.set(compId, resolvedComp);
      })
    );

    return serverById;
  }

  private recordConfirmedCloudComps(comps: any[]) {
    for (const c of normalizeToArray(comps)) {
      if (c && c.id && !c._storedInSeparateDoc && !c._isIncompleteStub) {
        this.lastConfirmedCloudCompsById.set(String(c.id), stripInternalShardMeta(c));
      }
    }
  }

  private isPendingItemAlreadyInCloud(item: PendingCloudEvaluationItem): boolean {
    if (this.activeTransport !== 'firestore') return false;
    const cloudComp = this.lastConfirmedCloudCompsById.get(String(item.compId));
    if (!cloudComp) return false;
    if (isEvaluationSuppressedByTombstone(cloudComp, item.newEval)) {
      return true;
    }
    const cloudEvals = Array.isArray(cloudComp.evaluations) ? cloudComp.evaluations : [];
    const match = cloudEvals.find(
      (ev: any) =>
        Number(ev?.participantId) === Number(item.newEval?.participantId) &&
        Number(ev?.evaluatorId) === Number(item.newEval?.evaluatorId)
    );
    if (!match) return false;
    return Number(match.timestamp || 0) >= Number(item.newEval?.timestamp || 0);
  }

  private syncRemoteCompHashes(comps: any[]) {
    for (const c of comps) {
      if (c && c.id && !c._storedInSeparateDoc) {
        try {
          this.lastWrittenCompHashById.set(
            String(c.id),
            JSON.stringify(sanitizeForFirebase(stripInternalShardMeta(c)))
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
    forceWriteCompIds?: Set<string>,
    options?: { allowEvaluationDeletion?: boolean; targetDb?: Firestore; skipCacheMutation?: boolean }
  ): Promise<{ byteSize: number; isSplit: boolean }> {
    const dbToUse = options?.targetDb || this.getSlotDb();
    const isTargetActive = dbToUse === this.getSlotDb();
    const allowEvalDelete = Boolean(options?.allowEvaluationDeletion);
    const rawCleanInput = normalizeToArray(sanitizeForFirebase(listToSave)).filter(
      (c: any) => !c?._isIncompleteStub
    );

    let cleanList = rawCleanInput.map(stripInternalShardMeta);

    // حماية إلزامية: أي تعديل على إعدادات المسابقة أو اللجان أو المشاركين لا يجوز أن يمسح تقييمات أحدث محفوظة في السحابة
    if (!allowEvalDelete && cleanList.length > 0) {
      const targetIds = new Set<string>(
        cleanList.map((c: any) => String(c?.id || '')).filter(Boolean)
      );
      let serverMap = new Map<string, any>();
      if (typeof navigator === 'undefined' || navigator.onLine) {
        try {
          serverMap = await withTimeout(
            this.fetchServerCompMapWithAllEvalLayers(targetIds, false, dbToUse),
            6500
          );
        } catch (err: any) {
          if (this.isQuotaExceededError(err)) {
            this.markQuotaExceededIfApplicable(err);
            throw err;
          }
          serverMap = new Map<string, any>();
        }
      }

      const cachedComps = normalizeToArray(this.memoryCache['data/competitions']);
      const cachedById = new Map<string, any>();
      cachedComps.forEach((c: any) => {
        if (c?.id && !c?._isIncompleteStub) cachedById.set(String(c.id), c);
      });

      cleanList = cleanList.map((comp: any) => {
        const compId = String(comp?.id || '');
        const serverComp = serverMap.get(compId);
        const confirmedComp = this.lastConfirmedCloudCompsById.get(compId);
        const cachedComp = cachedById.get(compId) || this.splitCompDataById.get(compId);
        const mergedResetAt =
          Math.max(
            Number(comp?.evaluationsResetAt || 0),
            Number(serverComp?.evaluationsResetAt || 0),
            Number(confirmedComp?.evaluationsResetAt || 0),
            Number(cachedComp?.evaluationsResetAt || 0)
          ) || undefined;
        const mergedTombstones = pruneEvalTombstones(
          {
            ...(cachedComp?.deletedEvalTombstones || {}),
            ...(confirmedComp?.deletedEvalTombstones || {}),
            ...(serverComp?.deletedEvalTombstones || {}),
            ...(comp?.deletedEvalTombstones || {}),
          },
          now
        );
        const incomingParts = Array.isArray(comp?.participants) ? comp.participants : [];
        const serverParts = Array.isArray(serverComp?.participants) ? serverComp.participants : [];
        const finalParticipants =
          incomingParts.length === 0 && serverParts.length > 0 ? serverParts : incomingParts;

        const tombstoneMeta = {
          id: compId,
          participants: finalParticipants,
          evaluationsResetAt: mergedResetAt,
          deletedEvalTombstones: mergedTombstones,
        };
        const mergedEvals = mergeEvaluationsArraysUnique(
          [
            serverComp?.evaluations || [],
            confirmedComp?.evaluations || [],
            cachedComp?.evaluations || [],
            comp?.evaluations || [],
          ],
          tombstoneMeta
        );

        const incomingLiveTs = Number(comp?.liveShare?.updatedAt || 0);
        const serverLiveTs = Number(serverComp?.liveShare?.updatedAt || 0);
        const finalLiveShare =
          serverLiveTs > incomingLiveTs
            ? serverComp?.liveShare
            : comp?.liveShare ?? serverComp?.liveShare;

        return stripInternalShardMeta({
          ...comp,
          ...(finalLiveShare !== undefined ? { liveShare: finalLiveShare } : {}),
          participants: finalParticipants,
          evaluations: mergedEvals,
          ...(mergedResetAt !== undefined ? { evaluationsResetAt: mergedResetAt } : {}),
          ...(Object.keys(mergedTombstones).length > 0
            ? { deletedEvalTombstones: mergedTombstones }
            : {}),
        });
      });

      cleanList = mergeAllPendingEvaluationsIntoList(cleanList);
    }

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
      if (fullByteSize <= DOC_SAFE_BYTE_LIMIT) {
        await this.safeWriteDoc('appData', 'competitions', fullPayload, false, dbToUse);
        if (isTargetActive && !options?.skipCacheMutation) {
          this.syncRemoteCompHashes(cleanList);
        }
        if (allowEvalDelete && forceWriteCompIds) {
          await Promise.all(
            Array.from(forceWriteCompIds).flatMap(cId => [
              deleteDoc(doc(dbToUse, 'competitions', cId)).catch(() => {}),
              ...Array.from({ length: EVAL_SHARD_COUNT }, (_, idx) =>
                deleteDoc(doc(dbToUse, 'competitions', getEvalShardDocId(cId, idx))).catch(() => {})
              ),
            ])
          );
        }
        return { byteSize: fullByteSize, isSplit: false };
      }

      for (const comp of cleanList) {
        if (!comp?.id) continue;
        const compId = String(comp.id);
        const serialized = JSON.stringify(comp);
        const mustForce =
          !isTargetActive || Boolean(forceWriteCompIds && forceWriteCompIds.has(compId));
        if (!mustForce && this.lastWrittenCompHashById.get(compId) === serialized) {
          continue;
        }

        const compDocPayload = {
          competition: comp,
          updatedAt: now,
        };
        const compBytes = this.measureUtf8ByteSize(compDocPayload);

        if (compBytes <= DOC_SAFE_BYTE_LIMIT) {
          await this.safeWriteDoc('competitions', compId, compDocPayload, false, dbToUse);
          if (allowEvalDelete) {
            await Promise.all(
              Array.from({ length: EVAL_SHARD_COUNT }, (_, idx) =>
                deleteDoc(doc(dbToUse, 'competitions', getEvalShardDocId(compId, idx))).catch(
                  () => {}
                )
              )
            );
          }
          if (isTargetActive && !options?.skipCacheMutation) {
            this.clearEvalShardListenersForComp(compId);
            this.lastWrittenCompHashById.set(compId, serialized);
            this.splitCompDataById.set(compId, comp);
          }
        } else {
          const buckets = partitionEvaluationsByShard(comp.evaluations);
          const shardMap = new Map<number, any[]>();
          for (let idx = 0; idx < EVAL_SHARD_COUNT; idx++) {
            const shardKey = `${compId}__${idx}`;
            const shardSerialized = JSON.stringify(buckets[idx]);
            shardMap.set(idx, buckets[idx]);
            if (
              isTargetActive &&
              !mustForce &&
              this.lastWrittenShardHashByKey.get(shardKey) === shardSerialized
            ) {
              continue;
            }
            await this.safeWriteDoc(
              'competitions',
              getEvalShardDocId(compId, idx),
              {
                compId,
                shardIndex: idx,
                evaluations: buckets[idx],
                updatedAt: now,
              },
              false,
              dbToUse
            );
            if (isTargetActive && !options?.skipCacheMutation) {
              this.lastWrittenShardHashByKey.set(shardKey, shardSerialized);
            }
          }

          const baseComp = {
            ...comp,
            evaluations: [],
            _evalShardsCount: EVAL_SHARD_COUNT,
          };
          await this.safeWriteDoc(
            'competitions',
            compId,
            {
              competition: baseComp,
              updatedAt: now,
            },
            false,
            dbToUse
          );
          if (isTargetActive && !options?.skipCacheMutation) {
            this.splitCompBaseById.set(compId, baseComp);
            this.evalShardsByCompId.set(compId, shardMap);
            this.evalShardLoadedByCompId.set(
              compId,
              new Set(Array.from({ length: EVAL_SHARD_COUNT }, (_, i) => i))
            );
            this.lastWrittenCompHashById.set(compId, serialized);
            this.splitCompDataById.set(compId, comp);
          }
        }
      }

      const splitStubs = cleanList.map((c: any) => ({
        id: String(c?.id || ''),
        name: String(c?.name || ''),
        seasonText: String(c?.seasonText || ''),
        isActive: Boolean(c?.isActive),
        _storedInSeparateDoc: true,
      }));

      if (isTargetActive && !options?.skipCacheMutation) {
        this.lastSplitStubs = splitStubs;
      }

      const splitPayload = {
        list: splitStubs,
        compIds: cleanList.map((c: any) => String(c?.id || '')).filter(Boolean),
        updatedAt: now,
        storageVersion: 2,
        isSplit: true,
      };
      await this.safeWriteDoc('appData', 'competitions', splitPayload, false, dbToUse);
      return { byteSize: fullByteSize, isSplit: true };
    } finally {
      this.activeCloudWriteCount = Math.max(0, this.activeCloudWriteCount - 1);
      if (this.activeCloudWriteCount === 0) {
        if (this.hasDeferredSplitEmit) {
          this.hasDeferredSplitEmit = false;
          this.emitMergedSplitCompetitions();
        }
        if (this.hasDeferredCloudRefresh) {
          this.hasDeferredCloudRefresh = false;
          void this.refreshLatestFromCloudAfterDeferredSnapshot();
        }
      }
    }
  }

  private clearEvalShardListenersForComp(compId: string) {
    const map = this.evalShardUnsubs.get(compId);
    if (map) {
      map.forEach(unsub => {
        try {
          unsub();
        } catch {}
      });
      this.evalShardUnsubs.delete(compId);
    }
    this.evalShardsByCompId.delete(compId);
    this.evalShardLoadedByCompId.delete(compId);
    this.splitCompBaseById.delete(compId);
  }

  private clearSplitCompetitionListeners() {
    this.splitCompUnsubs.forEach(unsub => {
      try {
        unsub();
      } catch {}
    });
    this.splitCompUnsubs.clear();
    this.evalShardUnsubs.forEach(shardMap => {
      shardMap.forEach(unsub => {
        try {
          unsub();
        } catch {}
      });
    });
    this.evalShardUnsubs.clear();
    this.evalShardsByCompId.clear();
    this.evalShardLoadedByCompId.clear();
    this.splitCompBaseById.clear();
    this.splitCompDataById.clear();
    this.lastSplitStubs = [];
  }

  private rebuildShardedCompetition(compId: string): any | null {
    const baseComp = this.splitCompBaseById.get(compId);
    if (!baseComp) return null;
    const expectedCount = Number(baseComp._evalShardsCount || 0);
    if (expectedCount <= 0) return stripInternalShardMeta(baseComp);
    const loadedSet = this.evalShardLoadedByCompId.get(compId);
    if (!loadedSet || loadedSet.size < expectedCount) {
      return null;
    }
    const shardMap = this.evalShardsByCompId.get(compId);
    const arrays: any[][] = [Array.isArray(baseComp.evaluations) ? baseComp.evaluations : []];
    for (let i = 0; i < expectedCount; i++) {
      const bucket = shardMap?.get(i);
      if (Array.isArray(bucket)) arrays.push(bucket);
    }
    const mergedEvaluations = mergeEvaluationsArraysUnique(arrays, baseComp);
    return stripInternalShardMeta({
      ...baseComp,
      evaluations: mergedEvaluations,
    });
  }

  private syncEvalShardListeners(compId: string, shardCount: number) {
    if (!this.evalShardUnsubs.has(compId)) {
      this.evalShardUnsubs.set(compId, new Map());
    }
    if (!this.evalShardsByCompId.has(compId)) {
      this.evalShardsByCompId.set(compId, new Map());
    }
    if (!this.evalShardLoadedByCompId.has(compId)) {
      this.evalShardLoadedByCompId.set(compId, new Set());
    }
    const compShardUnsubs = this.evalShardUnsubs.get(compId)!;

    // إزالة أي مستمعين لأجزاء إضافية لم تعد مستخدمة
    compShardUnsubs.forEach((unsub, idx) => {
      if (idx >= shardCount) {
        try {
          unsub();
        } catch {}
        compShardUnsubs.delete(idx);
        this.evalShardsByCompId.get(compId)?.delete(idx);
        this.evalShardLoadedByCompId.get(compId)?.delete(idx);
      }
    });

    const activeFs = this.getSlotDb();
    for (let idx = 0; idx < shardCount; idx++) {
      if (compShardUnsubs.has(idx)) continue;
      const shardDocRef = doc(activeFs, 'competitions', getEvalShardDocId(compId, idx));
      const unsub = onSnapshot(
        shardDocRef,
        snap => {
          this.markConnected();
          const arr =
            snap.exists() && Array.isArray(snap.data()?.evaluations)
              ? snap.data()!.evaluations
              : [];
          if (!this.evalShardsByCompId.has(compId)) {
            this.evalShardsByCompId.set(compId, new Map());
          }
          if (!this.evalShardLoadedByCompId.has(compId)) {
            this.evalShardLoadedByCompId.set(compId, new Set());
          }
          this.evalShardsByCompId.get(compId)!.set(idx, arr);
          this.evalShardLoadedByCompId.get(compId)!.add(idx);
          try {
            this.lastWrittenShardHashByKey.set(`${compId}__${idx}`, JSON.stringify(arr));
          } catch {}
          if (this.activeCloudWriteCount > 0) {
            this.hasDeferredSplitEmit = true;
            return;
          }
          const rebuilt = this.rebuildShardedCompetition(compId);
          if (rebuilt) {
            this.splitCompDataById.set(compId, rebuilt);
            this.syncRemoteCompHashes([rebuilt]);
            this.emitMergedSplitCompetitions();
          }
        },
        err => {
          this.handleSnapshotError(`Eval shard (${compId}/${idx})`, err);
        }
      );
      compShardUnsubs.set(idx, unsub);
    }
  }

  private emitMergedSplitCompetitions() {
    if (this.lastSplitStubs.length === 0) return;
    const resolved = this.lastSplitStubs.map((stub: any) => {
      if (!stub?._storedInSeparateDoc || !stub?.id) return stripInternalShardMeta(stub);
      const fullComp = this.splitCompDataById.get(String(stub.id));
      if (fullComp && typeof fullComp === 'object' && !fullComp._isIncompleteStub) {
        return stripInternalShardMeta({
          ...fullComp,
          isActive:
            stub.isActive !== undefined ? Boolean(stub.isActive) : Boolean(fullComp.isActive),
        });
      }
      return stub;
    });
    const allReady = resolved.every((c: any) => !c?._storedInSeparateDoc && !c?._isIncompleteStub);
    if (!allReady && Array.isArray(this.memoryCache['data/competitions']) && this.memoryCache['data/competitions'].length > 0) {
      return;
    }
    if (!allReady) {
      return;
    }
    this.recordConfirmedCloudComps(resolved);
    const list = mergeAllPendingEvaluationsIntoList(resolved);
    this.memoryCache['data/competitions'] = list;
    this.notify('data/competitions', list);
    this.notify('data', {
      competitions: list,
      users: this.memoryCache['data/users'] || [],
      globalEvaluators: this.memoryCache['data/globalEvaluators'] || [],
    });
    if (getPendingCloudEvaluations().length > 0 && !this.isQuotaCoolingDown()) {
      this.flushPendingEvaluations().catch(() => {});
    }
  }

  private syncSplitCompetitionListeners(stubs: any[]) {
    this.lastSplitStubs = stubs;
    const activeIds = new Set<string>(
      stubs
        .filter((s: any) => Boolean(s?._storedInSeparateDoc && s?.id))
        .map((s: any) => String(s.id))
    );

    this.splitCompUnsubs.forEach((unsub, compId) => {
      if (!activeIds.has(compId)) {
        try {
          unsub();
        } catch {}
        this.splitCompUnsubs.delete(compId);
        this.splitCompDataById.delete(compId);
        this.clearEvalShardListenersForComp(compId);
      }
    });

    const activeFs = this.getSlotDb();
    activeIds.forEach(compId => {
      if (this.splitCompUnsubs.has(compId)) return;
      const compDocRef = doc(activeFs, 'competitions', compId);
      const unsub = onSnapshot(
        compDocRef,
        snap => {
          this.markConnected();
          if (snap.exists()) {
            const payload = snap.data();
            if (payload?.competition && typeof payload.competition === 'object') {
              const compObj = payload.competition;
              const shardsCount = Number(compObj._evalShardsCount || 0);
              if (shardsCount > 0) {
                this.splitCompBaseById.set(compId, compObj);
                this.syncEvalShardListeners(compId, shardsCount);
                if (this.activeCloudWriteCount > 0) {
                  this.hasDeferredSplitEmit = true;
                  return;
                }
                const rebuilt = this.rebuildShardedCompetition(compId);
                if (rebuilt) {
                  this.splitCompDataById.set(compId, rebuilt);
                  this.syncRemoteCompHashes([rebuilt]);
                  this.emitMergedSplitCompetitions();
                }
              } else {
                this.clearEvalShardListenersForComp(compId);
                const cleanComp = stripInternalShardMeta(compObj);
                this.splitCompDataById.set(compId, cleanComp);
                if (this.activeCloudWriteCount > 0) {
                  this.hasDeferredSplitEmit = true;
                  return;
                }
                this.syncRemoteCompHashes([cleanComp]);
                this.emitMergedSplitCompetitions();
              }
            }
          }
        },
        err => {
          this.handleSnapshotError(`Split competition (${compId})`, err);
        }
      );
      this.splitCompUnsubs.set(compId, unsub);
    });
  }

  private async refreshLatestFromCloudAfterDeferredSnapshot() {
    try {
      const snap = await getDoc(doc(this.getSlotDb(), 'appData', 'competitions'));
      if (!snap.exists()) return;
      const rawList = normalizeToArray(snap.data()?.list);
      const hydrated = await this.hydrateCompetitionsList(rawList, true);
      if (hydrated.some((c: any) => c?._isIncompleteStub)) return;
      this.recordConfirmedCloudComps(hydrated);
      const merged = mergeAllPendingEvaluationsIntoList(hydrated);
      this.syncRemoteCompHashes(hydrated);
      this.memoryCache['data/competitions'] = merged;
      this.notify('data/competitions', merged);
      this.notify('data', {
        competitions: merged,
        users: this.memoryCache['data/users'] || [],
        globalEvaluators: this.memoryCache['data/globalEvaluators'] || [],
      });
    } catch {}
  }

  public listenToCompetitions() {
    if (this.unsubs.has('appData/competitions')) {
      return;
    }

    const slotAtStart = this.activeSlot;
    const compDoc = doc(this.getSlotDb(slotAtStart), 'appData', 'competitions');
    const unsubComp = onSnapshot(
      compDoc,
      snapshot => {
        if (this.activeSlot !== slotAtStart) return;
        this.markConnected();
        this.hasLoadedCompetitionsFromCloud = true;
        this.cloudCompetitionsDocExists = snapshot.exists();
        if (this.activeCloudWriteCount > 0) {
          this.hasDeferredCloudRefresh = true;
          this.resolveWaitersFor(['data/competitions', 'data']);
          return;
        }
        if (!snapshot.exists()) {
          this.clearSplitCompetitionListeners();
          this.resolveWaitersFor(['data/competitions', 'data']);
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
          if (resolvedList.some((c: any) => Boolean(c?._isIncompleteStub))) {
            return;
          }
          this.recordConfirmedCloudComps(resolvedList);
          this.syncRemoteCompHashes(resolvedList);
          const list = mergeAllPendingEvaluationsIntoList(resolvedList);
          this.memoryCache['data/competitions'] = list;
          this.resolveWaitersFor(['data/competitions', 'data']);
          this.notify('data/competitions', list);
          this.notify('data', {
            competitions: list,
            users: this.memoryCache['data/users'] || [],
            globalEvaluators: this.memoryCache['data/globalEvaluators'] || [],
          });
          if (getPendingCloudEvaluations().length > 0 && !this.isQuotaCoolingDown()) {
            this.flushPendingEvaluations().catch(() => {});
          }
          this.scheduleMirrorToRelayBackground(1200);
        };

        if (rawList.some((c: any) => Boolean(c?._storedInSeparateDoc))) {
          this.syncSplitCompetitionListeners(rawList);
          this.emitMergedSplitCompetitions();
          if (this.memoryCache['data/competitions'] !== undefined) {
            this.resolveWaitersFor(['data/competitions', 'data']);
          }
          setTimeout(() => {
            if (
              gen !== this.hydrateGeneration ||
              this.activeSlot !== slotAtStart ||
              this.activeCloudWriteCount > 0 ||
              this.isQuotaCoolingDown()
            ) {
              return;
            }
            const missingAny = rawList.some(
              (s: any) =>
                Boolean(s?._storedInSeparateDoc && s?.id) &&
                !this.splitCompDataById.has(String(s.id))
            );
            if (missingAny) {
              this.hydrateCompetitionsList(rawList, true)
                .then(hydrated => {
                  if (gen !== this.hydrateGeneration || this.activeCloudWriteCount > 0) return;
                  hydrated.forEach((c: any) => {
                    if (c?.id && !c?._storedInSeparateDoc && !c?._isIncompleteStub) {
                      this.splitCompDataById.set(String(c.id), c);
                    }
                  });
                  applyHydratedList(hydrated);
                })
                .catch(() => {});
            } else {
              this.resolveWaitersFor(['data/competitions', 'data']);
            }
          }, 1800);
        } else {
          this.clearSplitCompetitionListeners();
          applyHydratedList(rawList);
        }
      },
      err => {
        if (this.activeSlot !== slotAtStart) return;
        const isQuota = this.handleSnapshotError('Competitions', err);
        this.unsubs.delete('appData/competitions');
        if (!this.isSwitchingSlot) {
          this.scheduleListenerRetry('appData/competitions', () => this.listenToCompetitions(), isQuota);
        }
      }
    );
    this.unsubs.set('appData/competitions', unsubComp);
  }

  private listenToConfig() {
    if (this.unsubs.has('appConfig/main')) {
      return;
    }

    const slotAtStart = this.activeSlot;
    const configDoc = doc(this.getSlotDb(slotAtStart), 'appConfig', 'main');
    const unsubCfg = onSnapshot(
      configDoc,
      snapshot => {
        if (this.activeSlot !== slotAtStart) return;
        this.markConnected();
        if (!snapshot.exists()) {
          this.resolveWaitersFor(['config']);
          return;
        }
        const cfg = snapshot.data() || {};
        this.memoryCache['config'] = cfg;
        this.resolveWaitersFor(['config']);
        this.notify('config', cfg);
        if (cfg.appName !== undefined) this.notify('config/appName', cfg.appName);
        if (cfg.customLogo !== undefined) this.notify('config/customLogo', cfg.customLogo);
        if (cfg.supervisorPassword !== undefined)
          this.notify('config/supervisorPassword', cfg.supervisorPassword);
      },
      err => {
        if (this.activeSlot !== slotAtStart) return;
        const isQuota = this.handleSnapshotError('Config', err);
        this.unsubs.delete('appConfig/main');
        if (!this.isSwitchingSlot) {
          this.scheduleListenerRetry('appConfig/main', () => this.listenToConfig(), isQuota);
        }
      }
    );
    this.unsubs.set('appConfig/main', unsubCfg);
  }

  private listenToUsers() {
    if (this.unsubs.has('appData/users')) {
      return;
    }

    const slotAtStart = this.activeSlot;
    const userDoc = doc(this.getSlotDb(slotAtStart), 'appData', 'users');
    const unsubUsers = onSnapshot(
      userDoc,
      snapshot => {
        if (this.activeSlot !== slotAtStart) return;
        this.markConnected();
        if (!snapshot.exists()) {
          this.resolveWaitersFor(['data/users', 'data']);
          return;
        }
        const data = snapshot.data();
        const list = normalizeToArray(data?.list);
        this.memoryCache['data/users'] = list;
        this.resolveWaitersFor(['data/users', 'data']);
        this.notify('data/users', list);
        this.notify('data', {
          competitions: this.memoryCache['data/competitions'] || [],
          users: list,
          globalEvaluators: this.memoryCache['data/globalEvaluators'] || [],
        });
      },
      err => {
        if (this.activeSlot !== slotAtStart) return;
        const isQuota = this.handleSnapshotError('Users', err);
        this.unsubs.delete('appData/users');
        if (!this.isSwitchingSlot) {
          this.scheduleListenerRetry('appData/users', () => this.listenToUsers(), isQuota);
        }
      }
    );
    this.unsubs.set('appData/users', unsubUsers);
  }

  private listenToEvaluators() {
    if (this.unsubs.has('appData/evaluators')) {
      return;
    }

    const slotAtStart = this.activeSlot;
    const evaluatorsDoc = doc(this.getSlotDb(slotAtStart), 'appData', 'evaluators');
    const unsubEvaluators = onSnapshot(
      evaluatorsDoc,
      snapshot => {
        if (this.activeSlot !== slotAtStart) return;
        this.markConnected();
        if (!snapshot.exists()) {
          this.resolveWaitersFor(['data/globalEvaluators']);
          return;
        }
        const data = snapshot.data();
        const list = normalizeToArray(data?.list);
        this.memoryCache['data/globalEvaluators'] = list;
        this.resolveWaitersFor(['data/globalEvaluators']);
        this.notify('data/globalEvaluators', list);
        this.notify('data/evaluators', list);
      },
      err => {
        if (this.activeSlot !== slotAtStart) return;
        const isQuota = this.handleSnapshotError('Evaluators', err);
        this.unsubs.delete('appData/evaluators');
        if (!this.isSwitchingSlot) {
          this.scheduleListenerRetry('appData/evaluators', () => this.listenToEvaluators(), isQuota);
        }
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
    if (this.activeTransport === 'relay') {
      void this.pollRelayOnce();
    } else if (this.unsubs.size < 4 && !this.isQuotaCoolingDown()) {
      this.initDocListeners();
    }
    this.notify(
      '.info/connected',
      Boolean(
        (typeof navigator === 'undefined' || navigator.onLine) &&
          this.isOnline &&
          this.hasConfirmedCloudSnapshot &&
          !this.connectionIssue
      )
    );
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
    merge: boolean = false,
    targetDb?: Firestore
  ) {
    const dbToUse = targetDb || this.getSlotDb();
    const docRef = doc(dbToUse, collectionName, docId);
    try {
      if (merge) {
        await setDoc(docRef, payload, { merge: true });
      } else {
        await setDoc(docRef, payload);
      }
    } catch (err: any) {
      if (dbToUse === this.getSlotDb() && this.markQuotaExceededIfApplicable(err)) {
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
              val: () =>
                Boolean(
                  navigator.onLine &&
                    this.isOnline &&
                    this.hasConfirmedCloudSnapshot &&
                    !this.connectionIssue
                ),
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
          if (this.isRelayTransportActive()) {
            await this.pollRelayOnce();
            if (cleanPath === 'data') {
              if (
                this.memoryCache['data/competitions'] !== undefined ||
                this.memoryCache['data/users'] !== undefined
              ) {
                resultVal = {
                  competitions: this.memoryCache['data/competitions'] || [],
                  users: this.memoryCache['data/users'] || [],
                  globalEvaluators: this.memoryCache['data/globalEvaluators'] || [],
                };
              }
            } else {
              const cacheKey = cleanPath === 'data/evaluators' ? 'data/globalEvaluators' : cleanPath;
              resultVal = this.memoryCache[cacheKey] ?? null;
            }
          } else if (cleanPath === 'data') {
            if (
              (this.memoryCache['data/competitions'] === undefined ||
                this.memoryCache['data/users'] === undefined) &&
              !this.isQuotaCoolingDown()
            ) {
              // انتظار قصير لمستمعي onSnapshot النشطين لتجنب قراءات getDoc المكررة عند بدء التشغيل
              await this.waitForCacheKey('data', 1600);
            }
            if (this.isRelayTransportActive()) {
              await this.pollRelayOnce();
            }
            if (
              this.memoryCache['data/competitions'] !== undefined ||
              this.memoryCache['data/users'] !== undefined ||
              this.isQuotaCoolingDown() ||
              this.isRelayTransportActive()
            ) {
              if (
                this.memoryCache['data/competitions'] !== undefined ||
                this.memoryCache['data/users'] !== undefined
              ) {
                resultVal = {
                  competitions: this.memoryCache['data/competitions'] || [],
                  users: this.memoryCache['data/users'] || [],
                  globalEvaluators: this.memoryCache['data/globalEvaluators'] || [],
                };
              }
            } else {
              const activeFs = this.getSlotDb();
              const [compSnap, userSnap, evalSnap] = await Promise.all([
                getDoc(doc(activeFs, 'appData', 'competitions')),
                getDoc(doc(activeFs, 'appData', 'users')),
                getDoc(doc(activeFs, 'appData', 'evaluators')),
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
            if (this.memoryCache['data/competitions'] === undefined && !this.isQuotaCoolingDown()) {
              await this.waitForCacheKey('data/competitions', 1600);
            }
            if (
              this.memoryCache['data/competitions'] !== undefined ||
              this.isQuotaCoolingDown() ||
              this.isRelayTransportActive()
            ) {
              resultVal = this.memoryCache['data/competitions'] ?? null;
            } else {
              const snap = await getDoc(doc(this.getSlotDb(), 'appData', 'competitions'));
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
            if (this.memoryCache['config'] === undefined && !this.isQuotaCoolingDown()) {
              await this.waitForCacheKey('config', 1400);
            }
            if (
              this.memoryCache['config'] !== undefined ||
              this.isQuotaCoolingDown() ||
              this.isRelayTransportActive()
            ) {
              resultVal = this.memoryCache['config'] ?? null;
            } else {
              const snap = await getDoc(doc(this.getSlotDb(), 'appConfig', 'main'));
              if (snap.exists()) {
                resultVal = snap.data() || {};
                this.memoryCache['config'] = resultVal;
              }
            }
          } else if (cleanPath === 'data/users') {
            if (this.memoryCache['data/users'] === undefined && !this.isQuotaCoolingDown()) {
              await this.waitForCacheKey('data/users', 1400);
            }
            if (
              this.memoryCache['data/users'] !== undefined ||
              this.isQuotaCoolingDown() ||
              this.isRelayTransportActive()
            ) {
              resultVal = this.memoryCache['data/users'] ?? null;
            } else {
              const snap = await getDoc(doc(this.getSlotDb(), 'appData', 'users'));
              if (snap.exists()) {
                resultVal = normalizeToArray(snap.data()?.list);
                this.memoryCache['data/users'] = resultVal;
              }
            }
          } else if (cleanPath === 'data/globalEvaluators' || cleanPath === 'data/evaluators') {
            if (this.memoryCache['data/globalEvaluators'] === undefined && !this.isQuotaCoolingDown()) {
              await this.waitForCacheKey('data/globalEvaluators', 1400);
            }
            if (
              this.memoryCache['data/globalEvaluators'] !== undefined ||
              this.isQuotaCoolingDown() ||
              this.isRelayTransportActive()
            ) {
              resultVal = this.memoryCache['data/globalEvaluators'] ?? null;
            } else {
              const snap = await getDoc(doc(this.getSlotDb(), 'appData', 'evaluators'));
              if (snap.exists()) {
                resultVal = normalizeToArray(snap.data()?.list);
                this.memoryCache['data/globalEvaluators'] = resultVal;
              }
            }
          }
        } catch (e) {
          this.handleSnapshotError(`Once (${cleanPath})`, e);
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

        const pushToRelayPath = async (): Promise<boolean> => {
          if (cleanPath === 'data/competitions') {
            const listToSave = normalizeToArray(sanitized);
            const now = Date.now();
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
            const resp = await this.postOperationToRelay({
              type: 'sync_state',
              competitions: listToSave,
              authoritativeReplace: true,
            });
            return Boolean(resp?.ok);
          }
          if (cleanPath.startsWith('data/competitions/')) {
            const subId = cleanPath.replace('data/competitions/', '');
            let currentList: any[] = [...prevCompetitionsSnapshot];
            const index = currentList.findIndex((item: any) => String(item?.id) === String(subId));
            if (value === null) {
              currentList = currentList.filter((item: any) => String(item?.id) !== String(subId));
            } else if (index > -1) {
              currentList[index] = sanitized;
            } else {
              currentList.push(sanitized);
            }
            const now = Date.now();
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
            const resp = await this.postOperationToRelay({
              type: 'sync_state',
              competitions: currentList,
              authoritativeReplace: true,
            });
            return Boolean(resp?.ok);
          }
          if (cleanPath === 'config') {
            const resp = await this.postOperationToRelay({
              type: 'sync_state',
              config: sanitized,
            });
            return Boolean(resp?.ok);
          }
          if (cleanPath.startsWith('config/')) {
            const field = cleanPath.replace('config/', '');
            const mergedCfg = {
              ...(this.memoryCache['config'] && typeof this.memoryCache['config'] === 'object'
                ? this.memoryCache['config']
                : {}),
              [field]: sanitized,
            };
            this.memoryCache['config'] = mergedCfg;
            const resp = await this.postOperationToRelay({
              type: 'sync_state',
              config: mergedCfg,
            });
            return Boolean(resp?.ok);
          }
          if (cleanPath === 'data/users') {
            const listToSave = normalizeToArray(sanitized);
            this.memoryCache['data/users'] = listToSave;
            const resp = await this.postOperationToRelay({
              type: 'sync_state',
              users: listToSave,
            });
            return Boolean(resp?.ok);
          }
          if (cleanPath === 'data/globalEvaluators' || cleanPath === 'data/evaluators') {
            const listToSave = normalizeToArray(sanitized);
            this.memoryCache['data/globalEvaluators'] = listToSave;
            const resp = await this.postOperationToRelay({
              type: 'sync_state',
              globalEvaluators: listToSave,
            });
            return Boolean(resp?.ok);
          }
          if (cleanPath === 'data' && sanitized && typeof sanitized === 'object') {
            const payload: Record<string, any> = {
              type: 'sync_state',
              authoritativeReplace: true,
            };
            if (sanitized.competitions !== undefined) {
              const compsList = normalizeToArray(sanitized.competitions);
              this.lastCompUpdatedAt = Date.now();
              this.memoryCache['data/competitions'] = compsList;
              payload.competitions = compsList;
            }
            if (sanitized.users !== undefined) {
              const usersList = normalizeToArray(sanitized.users);
              this.memoryCache['data/users'] = usersList;
              payload.users = usersList;
            }
            if (sanitized.globalEvaluators !== undefined || sanitized.evaluators !== undefined) {
              const evalList = normalizeToArray(sanitized.globalEvaluators || sanitized.evaluators);
              this.memoryCache['data/globalEvaluators'] = evalList;
              payload.globalEvaluators = evalList;
            }
            const resp = await this.postOperationToRelay(payload);
            return Boolean(resp?.ok);
          }
          return true;
        };

        if (this.activeTransport === 'relay') {
          if (cleanPath === 'data/competitions') {
            await this.saveSafetyBackupIfCompetitionsRemoved(
              prevCompetitionsSnapshot,
              normalizeToArray(sanitized)
            );
          }
          const relayOk = await pushToRelayPath();
          if (!relayOk) {
            throw new Error('RELAY_WRITE_FAILED');
          }
          return;
        }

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
          this.scheduleMirrorToRelayBackground(450);
        } catch (err) {
          // تبديل صامت وفوري إلى السحابة البديلة عند تعذر الكتابة في Firebase
          await this.activateRelayFailoverMode();
          if (this.relayEndpoint) {
            const relayOk = await pushToRelayPath();
            if (relayOk) return;
          }
          console.error('Firestore Realtime set error:', err);
          handleFirestoreError(err, OperationType.WRITE, cleanPath);
        }
      },

      remove: async () => {
        delete this.memoryCache[cleanPath];
        this.notify(cleanPath, null);
        if (this.activeTransport === 'relay') {
          if (cleanPath === 'data/competitions') {
            await this.postOperationToRelay({
              type: 'sync_state',
              competitions: [],
              authoritativeReplace: true,
            });
          }
          return;
        }
        try {
          if (cleanPath === 'data/competitions') {
            await this.safeWriteDoc('appData', 'competitions', {
              list: [],
              updatedAt: Date.now(),
            });
            void this.postOperationToRelay({
              type: 'sync_state',
              competitions: [],
              authoritativeReplace: true,
            });
          }
        } catch (err) {
          await this.activateRelayFailoverMode();
          if (this.relayEndpoint && cleanPath === 'data/competitions') {
            const resp = await this.postOperationToRelay({
              type: 'sync_state',
              competitions: [],
              authoritativeReplace: true,
            });
            if (resp?.ok) return;
          }
          handleFirestoreError(err, OperationType.DELETE, cleanPath);
        }
      },
    };
  }

  /**
   * معاملة ذرّية حقيقية (Firestore runTransaction) لدمج تقييم واحد أو دفعة تقييمات لنفس المسابقة:
   * - تضمن عدم تعارض أو مسح درجات مقيمين آخرين حتى لو ضغط 30 مقيماً زر الحفظ في نفس الثانية.
   * - في وضع التجزئة تكتب فقط الجزء المتأثر (1 كتابة واحدة بدلاً من إعادة كتابة المسابقة أو القائمة كاملة).
   * - إذا تجاوز حجم المسابقة 650 كيلوبايت تقوم تلقائياً بتقسيم التقييمات إلى 6 أجزاء دون أي توقف أو تجاوز لحد 1 ميجابايت.
   */
  private async commitEvaluationsBatchAtomic(
    compId: string,
    items: PendingCloudEvaluationItem[],
    respectTombstonesForAll: boolean,
    liveSubmittedKey?: string
  ): Promise<{
    syncedKeys: string[];
    droppedKeys: string[];
    updatedCompetitions: any[] | null;
  }> {
    const syncTime = Date.now();
    const activeFs = this.getSlotDb();
    const appDataCompsRef = doc(activeFs, 'appData', 'competitions');

    // حماية صارمة ضد عودة أي تقييم قديم أُنشئ قبل تاريخ التصفير (evaluationsResetAt) أو قبل حذفه:
    // كل التقييمات المعلّقة تخضع دائماً للفحص، بينما التقييم الجديد المُعتمد لحظياً (liveSubmittedKey)
    // يُضمن أن يكون طابعه الزمني أحدث من تاريخ التصفير في حال وجود فارق بسيط في ساعة الهاتف.
    const filterItemsAgainstServerComp = (
      serverCompObj: any
    ): { activeItems: PendingCloudEvaluationItem[]; droppedKeys: string[] } => {
      const activeItems: PendingCloudEvaluationItem[] = [];
      const droppedKeys: string[] = [];
      const resetAt = Number(serverCompObj?.evaluationsResetAt || 0);
      const tombstones =
        serverCompObj?.deletedEvalTombstones &&
        typeof serverCompObj.deletedEvalTombstones === 'object'
          ? (serverCompObj.deletedEvalTombstones as Record<string, number>)
          : {};

      for (const rawItem of items) {
        const reconciledEv = reconcileEvaluationForCompetition(serverCompObj, rawItem.newEval);
        const item: PendingCloudEvaluationItem =
          Number(reconciledEv?.participantId) !== Number(rawItem.newEval?.participantId)
            ? {
                ...rawItem,
                newEval: reconciledEv,
                ...(rawItem.participantPatch
                  ? {
                      participantPatch: {
                        ...rawItem.participantPatch,
                        participantId: reconciledEv.participantId,
                      },
                    }
                  : {}),
              }
            : rawItem;
        const isCurrentLiveSubmit = Boolean(liveSubmittedKey && item.key === liveSubmittedKey);
        const suppressed = isEvaluationSuppressedByTombstone(serverCompObj, item.newEval);
        if (suppressed) {
          if (isCurrentLiveSubmit) {
            const pairKey = evalPairTombstoneKey(
              item.newEval?.evaluatorId,
              item.newEval?.participantId
            );
            const pairDeletedAt = Number(tombstones[pairKey] || 0);
            const idKey =
              item.newEval?.id !== undefined && item.newEval?.id !== null
                ? `id_${String(item.newEval.id)}`
                : '';
            const idDeletedAt = idKey ? Number(tombstones[idKey] || 0) : 0;
            const safeTimestamp = Math.max(
              Number(item.newEval?.timestamp || 0),
              syncTime,
              resetAt + 1,
              pairDeletedAt + 1,
              idDeletedAt + 1
            );
            activeItems.push({
              ...item,
              newEval: {
                ...item.newEval,
                timestamp: safeTimestamp,
              },
            });
          } else if (respectTombstonesForAll || !isCurrentLiveSubmit) {
            droppedKeys.push(item.key);
          }
        } else {
          activeItems.push(item);
        }
      }
      return { activeItems, droppedKeys };
    };

    this.activeCloudWriteCount++;
    try {
      const runTxAttempt = () =>
        withTimeout(
          runTransaction(activeFs, async transaction => {
            const appSnap = await transaction.get(appDataCompsRef);
          if (!appSnap.exists()) {
            throw new Error('APP_DATA_NOT_INITIALIZED');
          }

          const rawData = appSnap.data();
          const rawList = normalizeToArray(rawData?.list ?? rawData);
          const targetEntry = rawList.find((c: any) => String(c?.id) === String(compId));
          if (!targetEntry) {
            throw new Error('TARGET_COMP_NOT_FOUND');
          }

          const isStoredSeparately = Boolean(targetEntry._storedInSeparateDoc);

          // الحالة (أ): المسابقة مخزنة في مستندها المستقل competitions/{compId}
          if (isStoredSeparately) {
            const compDocRef = doc(activeFs, 'competitions', String(compId));
            const compSnap = await transaction.get(compDocRef);
            if (!compSnap.exists() || !compSnap.data()?.competition) {
              throw new Error('SPLIT_COMP_NOT_FOUND');
            }
            const serverComp = compSnap.data()!.competition;
            const shardsCount = Number(serverComp._evalShardsCount || 0);

            const { activeItems, droppedKeys } = filterItemsAgainstServerComp(serverComp);

            if (activeItems.length === 0) {
              return {
                mode: 'noop' as const,
                syncedKeys: [] as string[],
                droppedKeys,
              };
            }

            // الحالة (أ-1): التقييمات مقسّمة مسبقاً على أجزاء (Shards) -> نقرأ ونكتب فقط الجزء/الأجزاء المتأثرة!
            if (shardsCount > 0) {
              const shardIndices = Array.from(
                new Set(activeItems.map(it => getEvalShardIndex(it.newEval.participantId) % shardsCount))
              );
              const shardSnaps = new Map<number, any[]>();
              for (const idx of shardIndices) {
                const sSnap = await transaction.get(
                  doc(activeFs, 'competitions', getEvalShardDocId(compId, idx))
                );
                const arr =
                  sSnap.exists() && Array.isArray(sSnap.data()?.evaluations)
                    ? sSnap.data()!.evaluations
                    : [];
                shardSnaps.set(idx, arr);
              }

              // دمج التقييمات في أجزائها وتحديث بيانات المتسابق فقط إن تغيّرت فعلياً
              let nextParticipants = Array.isArray(serverComp.participants)
                ? serverComp.participants
                : [];
              let participantsChanged = false;

              for (const item of activeItems) {
                const cleanEv = compactEvaluationForCloud(item.newEval);
                const idx = getEvalShardIndex(cleanEv.participantId) % shardsCount;
                const currentBucket = (shardSnaps.get(idx) || []).filter(
                  (ev: any) => !isEvaluationSuppressedByTombstone(serverComp, ev)
                );
                shardSnaps.set(idx, mergeEvaluationIntoArray(currentBucket, cleanEv));

                if (item.participantPatch) {
                  const patched = applyParticipantPatchToArray(
                    nextParticipants,
                    item.participantPatch
                  );
                  if (patched.changed) {
                    nextParticipants = patched.participants;
                    participantsChanged = true;
                  }
                }
              }

              // الكتابة الذرّية للأجزاء المتأثرة فقط
              shardSnaps.forEach((bucketEvals, idx) => {
                transaction.set(doc(activeFs, 'competitions', getEvalShardDocId(compId, idx)), {
                  compId: String(compId),
                  shardIndex: idx,
                  evaluations: sanitizeForFirebase(bucketEvals),
                  updatedAt: syncTime,
                });
              });

              let updatedBaseComp = serverComp;
              if (participantsChanged) {
                updatedBaseComp = sanitizeForFirebase({
                  ...serverComp,
                  participants: nextParticipants,
                  evaluations: [],
                  _evalShardsCount: shardsCount,
                });
                transaction.set(compDocRef, {
                  competition: updatedBaseComp,
                  updatedAt: syncTime,
                });
              }

              return {
                mode: 'sharded' as const,
                syncedKeys: activeItems.map(i => i.key),
                droppedKeys,
                updatedBaseComp,
                updatedShards: shardSnaps,
              };
            }

            // الحالة (أ-2): المسابقة في مستند مستقل غير مقسّم التقييمات بعد
            let mergedComp = stripInternalShardMeta(serverComp);
            mergedComp = {
              ...mergedComp,
              evaluations: (Array.isArray(mergedComp.evaluations)
                ? mergedComp.evaluations
                : []
              ).filter((ev: any) => !isEvaluationSuppressedByTombstone(serverComp, ev)),
            };
            for (const item of activeItems) {
              const cleanEv = compactEvaluationForCloud(item.newEval);
              const nextEvals = mergeEvaluationIntoArray(mergedComp.evaluations, cleanEv);
              const patched = applyParticipantPatchToArray(
                mergedComp.participants,
                item.participantPatch
              );
              mergedComp = {
                ...mergedComp,
                evaluations: nextEvals,
                participants: patched.participants,
              };
            }
            mergedComp = sanitizeForFirebase(mergedComp);

            const compPayload = {
              competition: mergedComp,
              updatedAt: syncTime,
            };
            const compBytes = this.measureUtf8ByteSize(compPayload);

            if (compBytes <= DOC_SAFE_BYTE_LIMIT) {
              // كتابة ذرّية واحدة لمستند المسابقة فقط (دون لمس appData/competitions!)
              transaction.set(compDocRef, compPayload);
              return {
                mode: 'split' as const,
                syncedKeys: activeItems.map(i => i.key),
                droppedKeys,
                updatedComp: mergedComp,
              };
            }

            // ترقية تلقائية ذرّية إلى التجزئة على 6 أجزاء قبل الاقتراب من حد 1 ميجابايت
            const buckets = partitionEvaluationsByShard(mergedComp.evaluations);
            const shardMap = new Map<number, any[]>();
            for (let idx = 0; idx < EVAL_SHARD_COUNT; idx++) {
              const cleanBucket = sanitizeForFirebase(buckets[idx]);
              shardMap.set(idx, cleanBucket);
              transaction.set(doc(activeFs, 'competitions', getEvalShardDocId(compId, idx)), {
                compId: String(compId),
                shardIndex: idx,
                evaluations: cleanBucket,
                updatedAt: syncTime,
              });
            }
            const baseComp = sanitizeForFirebase({
              ...mergedComp,
              evaluations: [],
              _evalShardsCount: EVAL_SHARD_COUNT,
            });
            transaction.set(compDocRef, {
              competition: baseComp,
              updatedAt: syncTime,
            });

            return {
              mode: 'promoted_to_sharded' as const,
              syncedKeys: activeItems.map(i => i.key),
              droppedKeys,
              updatedComp: mergedComp,
              updatedBaseComp: baseComp,
              updatedShards: shardMap,
            };
          }

          // الحالة (ب): قائمة المسابقات كاملة داخل المستند الواحد appData/competitions
          const { activeItems, droppedKeys } = filterItemsAgainstServerComp(targetEntry);

          if (activeItems.length === 0) {
            return {
              mode: 'noop' as const,
              syncedKeys: [] as string[],
              droppedKeys,
            };
          }

          let mergedList = rawList.map(stripInternalShardMeta).map((c: any) => {
            if (String(c?.id) !== String(compId)) return c;
            return {
              ...c,
              evaluations: (Array.isArray(c.evaluations) ? c.evaluations : []).filter(
                (ev: any) => !isEvaluationSuppressedByTombstone(c, ev)
              ),
            };
          });
          for (const item of activeItems) {
            const cleanEv = compactEvaluationForCloud(item.newEval);
            mergedList = mergeSingleEvalIntoCompetitionsList(
              mergedList,
              compId,
              cleanEv,
              item.participantPatch,
              true
            );
          }
          const cleanList = normalizeToArray(sanitizeForFirebase(mergedList)).map(
            stripInternalShardMeta
          );

          const fullPayload = {
            list: cleanList,
            compIds: cleanList.map((c: any) => String(c?.id || '')).filter(Boolean),
            updatedAt: syncTime,
            storageVersion: 2,
            isSplit: false,
          };
          const fullBytes = this.measureUtf8ByteSize(fullPayload);

          if (fullBytes <= DOC_SAFE_BYTE_LIMIT) {
            transaction.set(appDataCompsRef, fullPayload);
            return {
              mode: 'single' as const,
              syncedKeys: activeItems.map(i => i.key),
              droppedKeys,
              updatedList: cleanList,
            };
          }

          // ترقية تلقائية ذرّية من المستند الواحد إلى وضع المستندات المقسّمة (مع تقسيم التقييمات إن لزم)
          const splitStubs = cleanList.map((c: any) => ({
            id: String(c?.id || ''),
            name: String(c?.name || ''),
            seasonText: String(c?.seasonText || ''),
            isActive: Boolean(c?.isActive),
            _storedInSeparateDoc: true,
          }));

          for (const comp of cleanList) {
            if (!comp?.id) continue;
            const cId = String(comp.id);
            const cDocRef = doc(activeFs, 'competitions', cId);
            const cPayload = { competition: comp, updatedAt: syncTime };
            if (this.measureUtf8ByteSize(cPayload) <= DOC_SAFE_BYTE_LIMIT) {
              transaction.set(cDocRef, cPayload);
            } else {
              const buckets = partitionEvaluationsByShard(comp.evaluations);
              for (let idx = 0; idx < EVAL_SHARD_COUNT; idx++) {
                transaction.set(doc(activeFs, 'competitions', getEvalShardDocId(cId, idx)), {
                  compId: cId,
                  shardIndex: idx,
                  evaluations: sanitizeForFirebase(buckets[idx]),
                  updatedAt: syncTime,
                });
              }
              transaction.set(cDocRef, {
                competition: sanitizeForFirebase({
                  ...comp,
                  evaluations: [],
                  _evalShardsCount: EVAL_SHARD_COUNT,
                }),
                updatedAt: syncTime,
              });
            }
          }

          transaction.set(appDataCompsRef, {
            list: splitStubs,
            compIds: cleanList.map((c: any) => String(c?.id || '')).filter(Boolean),
            updatedAt: syncTime,
            storageVersion: 2,
            isSplit: true,
          });

          return {
            mode: 'promoted_to_split' as const,
            syncedKeys: activeItems.map(i => i.key),
            droppedKeys,
            updatedList: cleanList,
            splitStubs,
          };
        }),
        18000
      );

      let txResult: Awaited<ReturnType<typeof runTxAttempt>> | undefined;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          txResult = await runTxAttempt();
          break;
        } catch (txErr: any) {
          const code = String(txErr?.code || '').toLowerCase();
          const msg = String(txErr?.message || txErr || '').toLowerCase();
          const isRetryable =
            !this.isQuotaExceededError(txErr) &&
            !msg.includes('app_data_not_initialized') &&
            !msg.includes('target_comp_not_found') &&
            !msg.includes('split_comp_not_found') &&
            (code.includes('aborted') ||
              code.includes('failed-precondition') ||
              code.includes('unavailable') ||
              code.includes('deadline-exceeded') ||
              msg.includes('cloud_timeout'));
          if (!isRetryable || attempt === 2) {
            throw txErr;
          }
          await new Promise(r => setTimeout(r, 180 + Math.floor(Math.random() * 280)));
        }
      }
      if (!txResult) {
        throw new Error('TRANSACTION_EMPTY_RESULT');
      }

      // تحديث الذاكرة المحلية والكاش بعد نجاح المعاملة الذرّية
      let finalList: any[] | null = null;
      const cachedList = normalizeToArray(this.memoryCache['data/competitions']);

      if (txResult.mode === 'single' || txResult.mode === 'promoted_to_split') {
        finalList = txResult.updatedList;
        this.syncRemoteCompHashes(finalList);
        if (txResult.mode === 'promoted_to_split' && txResult.splitStubs) {
          this.lastSplitStubs = txResult.splitStubs;
          finalList.forEach((c: any) => {
            if (c?.id) this.splitCompDataById.set(String(c.id), c);
          });
          this.syncSplitCompetitionListeners(txResult.splitStubs);
        }
      } else if (txResult.mode === 'split') {
        this.splitCompDataById.set(compId, txResult.updatedComp);
        this.syncRemoteCompHashes([txResult.updatedComp]);
        finalList = cachedList.map((c: any) =>
          String(c?.id) === String(compId)
            ? { ...txResult.updatedComp, isActive: Boolean(c?.isActive ?? txResult.updatedComp.isActive) }
            : c
        );
      } else if (txResult.mode === 'promoted_to_sharded') {
        this.splitCompBaseById.set(compId, txResult.updatedBaseComp);
        this.evalShardsByCompId.set(compId, txResult.updatedShards);
        this.evalShardLoadedByCompId.set(
          compId,
          new Set(Array.from({ length: EVAL_SHARD_COUNT }, (_, i) => i))
        );
        txResult.updatedShards.forEach((bucket, idx) => {
          try {
            this.lastWrittenShardHashByKey.set(`${compId}__${idx}`, JSON.stringify(bucket));
          } catch {}
        });
        this.splitCompDataById.set(compId, txResult.updatedComp);
        this.syncRemoteCompHashes([txResult.updatedComp]);
        this.syncEvalShardListeners(compId, EVAL_SHARD_COUNT);
        finalList = cachedList.map((c: any) =>
          String(c?.id) === String(compId)
            ? { ...txResult.updatedComp, isActive: Boolean(c?.isActive ?? txResult.updatedComp.isActive) }
            : c
        );
      } else if (txResult.mode === 'sharded') {
        this.splitCompBaseById.set(compId, txResult.updatedBaseComp);
        if (!this.evalShardsByCompId.has(compId)) {
          this.evalShardsByCompId.set(compId, new Map());
        }
        const shardMap = this.evalShardsByCompId.get(compId)!;
        txResult.updatedShards.forEach((bucket, idx) => {
          shardMap.set(idx, bucket);
          try {
            this.lastWrittenShardHashByKey.set(`${compId}__${idx}`, JSON.stringify(bucket));
          } catch {}
        });
        const rebuilt = this.rebuildShardedCompetition(compId);
        if (rebuilt) {
          this.splitCompDataById.set(compId, rebuilt);
          this.syncRemoteCompHashes([rebuilt]);
          finalList = cachedList.map((c: any) =>
            String(c?.id) === String(compId)
              ? { ...rebuilt, isActive: Boolean(c?.isActive ?? rebuilt.isActive) }
              : c
          );
        } else {
          // دمج الأجزاء المحدّثة في النسخة المحلية الحالية
          const touchedEvals: any[] = [];
          txResult.updatedShards.forEach(b => touchedEvals.push(...b));
          finalList = cachedList.map((c: any) => {
            if (String(c?.id) !== String(compId)) return c;
            return {
              ...c,
              participants: txResult.updatedBaseComp?.participants || c.participants,
              evaluations: mergeEvaluationsArraysUnique([c.evaluations || [], touchedEvals], c),
            };
          });
        }
      }

      if (finalList && finalList.length > 0) {
        const mergedFinal = mergeAllPendingEvaluationsIntoList(finalList);
        this.lastCompUpdatedAt = syncTime;
        this.memoryCache['data/competitions'] = mergedFinal;
        this.notify('data/competitions', mergedFinal);
        if (broadcastChannel) {
          try {
            broadcastChannel.postMessage({
              path: 'data/competitions',
              value: mergedFinal,
              updatedAt: syncTime,
            });
          } catch {}
        }
        return {
          syncedKeys: txResult.syncedKeys,
          droppedKeys: txResult.droppedKeys,
          updatedCompetitions: mergedFinal,
        };
      }

      return {
        syncedKeys: txResult.syncedKeys,
        droppedKeys: txResult.droppedKeys,
        updatedCompetitions: null,
      };
    } finally {
      this.activeCloudWriteCount = Math.max(0, this.activeCloudWriteCount - 1);
      if (this.activeCloudWriteCount === 0) {
        if (this.hasDeferredSplitEmit) {
          this.hasDeferredSplitEmit = false;
          this.emitMergedSplitCompetitions();
        }
        if (this.hasDeferredCloudRefresh) {
          this.hasDeferredCloudRefresh = false;
          void this.refreshLatestFromCloudAfterDeferredSnapshot();
        }
      }
    }
  }

  /**
   * حفظ ذرّي لتقييم متسابق واحد فقط عند الضغط على زر الحفظ والاعتماد النهائي:
   * 1. يحفظ التقييم المعتمد فوراً في الذاكرة المحلية وفي طابور المزامنة المضمونة (localStorage) حتى لا يضيع أبداً عند انقطاع الإنترنت.
   * 2. يرفعه إلى السحابة عبر معاملة ذرّية (Firestore runTransaction) تمنع أي تعارض أو مسح عند الحفظ المتزامن من عدة مقيمين في نفس اللحظة.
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
    let baseComps: any[] = normalizeToArray(this.memoryCache['data/competitions']);
    if (baseComps.length === 0 && typeof window !== 'undefined') {
      try {
        const rawLocal = localStorage.getItem('competitions');
        if (rawLocal) baseComps = normalizeToArray(JSON.parse(rawLocal));
      } catch {}
    }

    const targetCompSnapshot = baseComps.find((c: any) => String(c?.id) === String(compId));
    const rawCleanEval = compactEvaluationForCloud(newEval);
    const cleanEval = targetCompSnapshot
      ? reconcileEvaluationForCompetition(targetCompSnapshot, rawCleanEval)
      : rawCleanEval;
    const reconciledParticipantPatch =
      participantPatch && targetCompSnapshot
        ? {
            ...participantPatch,
            participantId: reconcileLegacyParticipantIdForComp(
              targetCompSnapshot,
              participantPatch.participantId,
              cleanEval?.levelId,
              cleanEval?.participantName
            ),
          }
        : participantPatch;

    const queueKey = `${compId}_${cleanEval.evaluatorId}_${cleanEval.participantId}`;
    const newItem: PendingCloudEvaluationItem = {
      key: queueKey,
      compId: String(compId),
      newEval: cleanEval,
      participantPatch: reconciledParticipantPatch,
      queuedAt: Date.now(),
    };

    // 1. وضع التقييم المعتمد في طابور الحماية المحلي لضمان رفعه حتى لو انقطع الإنترنت أو أُغلق التطبيق
    const existingQueue = getPendingCloudEvaluations().filter(item => item.key !== queueKey);
    existingQueue.push(newItem);
    savePendingCloudEvaluations(existingQueue);

    // 2. تحديث النسخة المحلية فوراً وإشعار الواجهة بدون انتظار الشبكة
    const localUpdatedComps = mergeAllPendingEvaluationsIntoList(
      mergeSingleEvalIntoCompetitionsList(baseComps, compId, cleanEval, reconciledParticipantPatch)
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

    // 3. إذا كان الجهاز غير متصل بالإنترنت حالياً، نكتفي بالحفظ المحلي المضمون وسيُرفع تلقائياً فور الاستقرار
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { competitions: localUpdatedComps, syncedToCloud: false };
    }

    const itemsForThisComp = existingQueue.filter(i => String(i.compId) === String(compId));

    const commitItemsViaRelay = async (): Promise<{
      competitions: any[];
      syncedToCloud: boolean;
    } | null> => {
      if (!this.relayEndpoint) await this.activateRelayFailoverMode();
      if (!this.relayEndpoint) return null;
      const syncedKeys: string[] = [];
      const droppedRelayKeys: string[] = [];
      let latestComps = localUpdatedComps;
      const cachedTargetComp = this.getBestLocalCompetitionsSnapshot().find(
        (c: any) => String(c?.id) === String(compId)
      );
      for (const item of itemsForThisComp) {
        if (
          item.key !== queueKey &&
          cachedTargetComp &&
          isEvaluationSuppressedByTombstone(cachedTargetComp, item.newEval)
        ) {
          droppedRelayKeys.push(item.key);
          continue;
        }
        const resp = await this.postOperationToRelay({
          type: 'commit_evaluation',
          compId: String(item.compId),
          newEval: compactEvaluationForCloud(item.newEval),
          ...(item.participantPatch ? { participantPatch: item.participantPatch } : {}),
        });
        if (resp?.ok) {
          syncedKeys.push(item.key);
          if (resp.state?.competitions) {
            latestComps = resp.state.competitions;
          }
        }
      }
      if (syncedKeys.length > 0 || droppedRelayKeys.length > 0) {
        const syncedSet = new Set(syncedKeys);
        const droppedSet = new Set(droppedRelayKeys);
        const nowRelay = Date.now();
        // لا نحذف التقييم من طابور Firestore بعد الكتابة في Relay فقط، بل نوسمه بأنه محفوظ في Relay حتى يتم تأكيده في Firestore لاحقاً
        const updatedQueue = getPendingCloudEvaluations()
          .filter(i => !droppedSet.has(i.key))
          .map(i => (syncedSet.has(i.key) ? { ...i, relaySyncedAt: nowRelay } : i));
        savePendingCloudEvaluations(updatedQueue);
        if (syncedKeys.length > 0) {
          return { competitions: latestComps, syncedToCloud: true };
        }
      }
      return null;
    };

    if (this.activeTransport === 'relay' || this.isQuotaCoolingDown()) {
      const relayRes = await commitItemsViaRelay();
      if (relayRes) return relayRes;
      return { competitions: localUpdatedComps, syncedToCloud: false };
    }

    // 4. الرفع الذرّي عبر runTransaction (مع احترام صارم لتاريخ التصفير والمحذوفات لأي عناصر قديمة في الطابور)
    try {
      const txRes = await this.commitEvaluationsBatchAtomic(
        String(compId),
        itemsForThisComp,
        true,
        queueKey
      );

      const doneKeys = new Set([...txRes.syncedKeys, ...txRes.droppedKeys]);
      const remaining = getPendingCloudEvaluations().filter(i => !doneKeys.has(i.key));
      savePendingCloudEvaluations(remaining);
      this.scheduleMirrorToRelayBackground(450);

      return {
        competitions: txRes.updatedCompetitions || localUpdatedComps,
        syncedToCloud: true,
      };
    } catch (err: any) {
      if (this.markQuotaExceededIfApplicable(err)) {
        const relayRes = await commitItemsViaRelay();
        if (relayRes) return relayRes;
        return { competitions: localUpdatedComps, syncedToCloud: false };
      }
      const msg = String(err?.message || err || '');
      // إذا لم يكن مستند المسابقات قد أُنشئ بعد في السحابة، ننشئه مباشرة بالمسار الاحتياطي الآمن
      if (msg.includes('APP_DATA_NOT_INITIALIZED') || msg.includes('TARGET_COMP_NOT_FOUND')) {
        try {
          const syncTime = Date.now();
          await withTimeout(
            this.persistCompetitionListToFirestore(
              localUpdatedComps,
              syncTime,
              new Set([String(compId)])
            ),
            9000
          );
          const syncedKeys = new Set(itemsForThisComp.map(i => i.key));
          const remaining = getPendingCloudEvaluations().filter(i => !syncedKeys.has(i.key));
          savePendingCloudEvaluations(remaining);
          this.scheduleMirrorToRelayBackground(450);
          return { competitions: localUpdatedComps, syncedToCloud: true };
        } catch (fallbackErr) {
          this.markQuotaExceededIfApplicable(fallbackErr);
        }
      }
      const relayRes = await commitItemsViaRelay();
      if (relayRes) return relayRes;
      console.warn('Cloud evaluation sync deferred until connection stabilizes:', err);
      return { competitions: localUpdatedComps, syncedToCloud: false };
    }
  }

  /**
   * رفع جميع التقييمات المعتمدة المحفوظة محلياً عند عودة الاتصال بالإنترنت عبر معاملة ذرّية أو السحابة البديلة
   * (مع تجاهل وإزالة أي تقييم حذفه المشرف لاحقاً حتى لا يعود بعد حذفه)
   */
  public async flushPendingEvaluations(): Promise<{ synced: number; remaining: number }> {
    const pending = getPendingCloudEvaluations();
    if (pending.length === 0) return { synced: 0, remaining: 0 };
    if (this.isFlushingPending) {
      return { synced: 0, remaining: pending.length };
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { synced: 0, remaining: pending.length };
    }

    this.isFlushingPending = true;
    try {
      const doneKeys = new Set<string>();
      let totalSynced = 0;

      // تصفية التقييمات المرفوعة مسبقاً بالفعل إلى السحابة لتجنب أي عمليات كتابة مكررة تستهلك الحصة عند تحديث الصفحات
      const itemsNeedingUpload: PendingCloudEvaluationItem[] = [];
      for (const item of pending) {
        if (this.hasConfirmedCloudSnapshot && this.isPendingItemAlreadyInCloud(item)) {
          doneKeys.add(item.key);
        } else {
          itemsNeedingUpload.push(item);
        }
      }

      if (itemsNeedingUpload.length === 0) {
        const remainingList = getPendingCloudEvaluations().filter(p => !doneKeys.has(p.key));
        savePendingCloudEvaluations(remainingList);
        return { synced: 0, remaining: remainingList.length };
      }

      const relayDoneKeys = new Set<string>();
      const flushViaRelay = async (itemsToFlush: PendingCloudEvaluationItem[]) => {
        if (!this.relayEndpoint) {
          await this.ensureRelayProbed();
        }
        if (!this.relayEndpoint) return;
        const cachedComps = this.getBestLocalCompetitionsSnapshot();
        for (const item of itemsToFlush) {
          if (doneKeys.has(item.key) || item.relaySyncedAt) continue;
          const targetComp = cachedComps.find(
            (c: any) => String(c?.id) === String(item.compId)
          );
          if (targetComp && isEvaluationSuppressedByTombstone(targetComp, item.newEval)) {
            doneKeys.add(item.key);
            continue;
          }
          const resp = await this.postOperationToRelay({
            type: 'commit_evaluation',
            compId: String(item.compId),
            newEval: compactEvaluationForCloud(item.newEval),
            ...(item.participantPatch ? { participantPatch: item.participantPatch } : {}),
          });
          if (resp?.ok) {
            relayDoneKeys.add(item.key);
            totalSynced++;
          }
        }
      };

      if (this.activeTransport === 'relay' || this.isQuotaCoolingDown()) {
        if (this.activeTransport !== 'relay') {
          await this.activateRelayFailoverMode();
        }
        await flushViaRelay(itemsNeedingUpload);
      } else {
        // تجميع التقييمات المعلّقة حسب المسابقة ورفع كل مسابقة بمعاملة ذرّية مستقلة
        const byComp = new Map<string, PendingCloudEvaluationItem[]>();
        for (const item of itemsNeedingUpload) {
          const cId = String(item.compId);
          if (!byComp.has(cId)) byComp.set(cId, []);
          byComp.get(cId)!.push(item);
        }

        let switchedToRelay = false;
        for (const [cId, compItems] of byComp.entries()) {
          if (switchedToRelay) {
            await flushViaRelay(compItems);
            continue;
          }
          try {
            const txRes = await this.commitEvaluationsBatchAtomic(cId, compItems, true);
            txRes.syncedKeys.forEach(k => doneKeys.add(k));
            txRes.droppedKeys.forEach(k => doneKeys.add(k));
            totalSynced += txRes.syncedKeys.length;
          } catch (err) {
            if (this.markQuotaExceededIfApplicable(err)) {
              switchedToRelay = true;
              await this.activateRelayFailoverMode();
              await flushViaRelay(compItems);
            } else {
              console.warn('Deferred pending evaluation flush for competition:', cId, err);
            }
          }
        }
        if (totalSynced > 0 && this.activeTransport === 'firestore') {
          this.scheduleMirrorToRelayBackground(500);
        }
      }

      const nowRelay = Date.now();
      const remainingList = getPendingCloudEvaluations()
        .filter(p => !doneKeys.has(p.key))
        .map(p => (relayDoneKeys.has(p.key) ? { ...p, relaySyncedAt: nowRelay } : p));
      savePendingCloudEvaluations(remainingList);
      return { synced: totalSynced, remaining: remainingList.length };
    } catch {
      return { synced: 0, remaining: pending.length };
    } finally {
      this.isFlushingPending = false;
    }
  }

  /**
   * حذف ذرّي وموثّق للتقييمات في قاعدة البيانات السحابية (Firestore أو السحابة البديلة):
   */
  public async deleteEvaluationsInCloud(
    req: DeleteEvaluationsRequest
  ): Promise<{ ok: boolean; competitions: any[]; deletedCount: number; error?: string }> {
    purgePendingQueueForDelete(req);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {
        ok: false,
        competitions: this.getBestLocalCompetitionsSnapshot(),
        deletedCount: 0,
        error: 'أنت غير متصل بالإنترنت حالياً. يرجى الاتصال بالإنترنت لتأكيد حذف التقييمات من قاعدة البيانات السحابية.',
      };
    }

    if (this.activeTransport === 'relay' || this.isQuotaCoolingDown()) {
      if (this.activeTransport !== 'relay') await this.activateRelayFailoverMode();
      const resp = await this.postOperationToRelay({
        type: 'delete_evaluations',
        request: req,
      });
      if (resp?.ok && resp.state) {
        const nextList = normalizeToArray(resp.state.competitions);
        this.applyRelayStatePayload(resp.state);
        return {
          ok: true,
          competitions: nextList,
          deletedCount: Number(resp.deletedCount || 0),
        };
      }
      return {
        ok: false,
        competitions: this.getBestLocalCompetitionsSnapshot(),
        deletedCount: 0,
        error: 'تعذر تأكيد الحذف في السحابة حالياً، يرجى المحاولة مرة أخرى.',
      };
    }

    // 1. قراءة أحدث نسخة سحابية من الخادم عبر جميع الطبقات والمستندات الفرعية
    let baseComps: any[] = normalizeToArray(this.memoryCache['data/competitions']);
    if (baseComps.length === 0 && typeof window !== 'undefined') {
      try {
        const rawLocal = localStorage.getItem('competitions');
        if (rawLocal) baseComps = normalizeToArray(JSON.parse(rawLocal));
      } catch {}
    }

    try {
      const serverMap = await withTimeout(
        this.fetchServerCompMapWithAllEvalLayers(new Set([String(req.compId)]), true),
        8000
      );
      if (serverMap.size > 0) {
        const baseIds = new Set(baseComps.map((c: any) => String(c?.id || '')));
        const mergedRemote = Array.from(serverMap.values()).filter(
          (c: any) => c?.id && !c?._storedInSeparateDoc
        );
        if (mergedRemote.length > 0) {
          baseComps = mergedRemote.map((rc: any) => {
            const localMatch = baseComps.find((lc: any) => String(lc?.id) === String(rc.id));
            return localMatch && (!rc.participants || rc.participants.length === 0)
              ? { ...localMatch, ...rc, participants: localMatch.participants }
              : rc;
          });
          baseComps.forEach((lc: any) => {
            if (!baseIds.has(String(lc?.id))) baseIds.add(String(lc?.id));
          });
        }
      }
    } catch (readErr) {
      console.warn('Could not read latest server list before evaluation delete, using local cache:', readErr);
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
      if (Array.isArray(req.targetPairs)) {
        req.targetPairs.forEach(tp => {
          if (tp.participantId) affectedParticipantIds.add(Number(tp.participantId));
        });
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
              remForPart.length > 0 &&
              remForPart.some(
                (e: any) =>
                  Boolean(e.isUnmemorized) ||
                  ((e.segments || []).length > 0 &&
                    (e.segments || []).every((s: any) => Boolean(s.isUnmemorized)))
              );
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

    try {
      await withTimeout(
        this.persistCompetitionListToFirestore(sanitizedList, now, new Set([String(req.compId)]), {
          allowEvaluationDeletion: true,
        }),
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
      void this.postOperationToRelay({
        type: 'delete_evaluations',
        request: req,
      });

      return { ok: true, competitions: sanitizedList, deletedCount };
    } catch (err: any) {
      await this.activateRelayFailoverMode();
      if (this.relayEndpoint) {
        const resp = await this.postOperationToRelay({
          type: 'delete_evaluations',
          request: req,
        });
        if (resp?.ok && resp.state) {
          this.applyRelayStatePayload(resp.state);
          return {
            ok: true,
            competitions: normalizeToArray(resp.state.competitions),
            deletedCount: Number(resp.deletedCount ?? deletedCount),
          };
        }
      }
      const msg = String(err?.message || err || 'تعذر تأكيد الحذف في قاعدة البيانات السحابية');
      return { ok: false, competitions: baseComps, deletedCount: 0, error: msg };
    }
  }

  private syncInternalSplitCachesFromList(comps: any[]) {
    const cleanComps = normalizeToArray(comps)
      .filter((c: any) => c && c.id && !c._isIncompleteStub)
      .map(stripInternalShardMeta);

    this.recordConfirmedCloudComps(cleanComps);
    this.syncRemoteCompHashes(cleanComps);

    for (const c of cleanComps) {
      const cid = String(c.id);
      const isTrackedSplit =
        this.splitCompDataById.has(cid) ||
        this.splitCompBaseById.has(cid) ||
        this.evalShardsByCompId.has(cid) ||
        this.lastSplitStubs.some((s: any) => String(s?.id) === cid && Boolean(s?._storedInSeparateDoc));

      if (!isTrackedSplit) continue;

      this.splitCompDataById.set(cid, c);
      if (this.splitCompBaseById.has(cid) || this.evalShardsByCompId.has(cid)) {
        const existingBase = this.splitCompBaseById.get(cid);
        const shardCount = Math.max(
          EVAL_SHARD_COUNT,
          Number(existingBase?._evalShardsCount || EVAL_SHARD_COUNT)
        );
        this.splitCompBaseById.set(cid, {
          ...c,
          evaluations: [],
          _evalShardsCount: shardCount,
        });
        const buckets = partitionEvaluationsByShard(c.evaluations);
        const shardMap = new Map<number, any[]>();
        const loadedSet = new Set<number>();
        for (let idx = 0; idx < shardCount; idx++) {
          const bucket = buckets[idx] || [];
          shardMap.set(idx, bucket);
          loadedSet.add(idx);
          try {
            this.lastWrittenShardHashByKey.set(`${cid}__${idx}`, JSON.stringify(bucket));
          } catch {}
        }
        this.evalShardsByCompId.set(cid, shardMap);
        this.evalShardLoadedByCompId.set(cid, loadedSet);
      }
    }
  }

  /**
   * فحص عميق ومزامنة شاملة للتقييمات عبر جميع طبقات السحابة (Firestore بجميع أجزائه + السحابة البديلة Relay)
   * وتحديث الكاش المحلي والواجهة وجميع التبويبات المفتوحة فوراً.
   */
  public async recoverCloudEvaluations(
    targetCompId?: string,
    options?: { healCloudIfRecovered?: boolean }
  ): Promise<{
    ok: boolean;
    competitions: any[];
    totalEvaluations: number;
    recoveredCount: number;
    flushedPendingCount: number;
    error?: string;
  }> {
    let currentList: any[] = this.getBestLocalCompetitionsSnapshot();
    const getCompCount = (list: any[]): number => {
      const match = targetCompId
        ? list.find((c: any) => String(c?.id) === String(targetCompId))
        : list.find((c: any) => Boolean(c?.isActive)) || list[0];
      return Array.isArray(match?.evaluations) ? match.evaluations.length : 0;
    };
    const beforeCount = getCompCount(currentList);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {
        ok: false,
        competitions: currentList,
        totalEvaluations: beforeCount,
        recoveredCount: 0,
        flushedPendingCount: 0,
        error: 'أنت غير متصل بالإنترنت حالياً.',
      };
    }

    try {
      // 1. رفع أي تقييمات معلقة من هذا الجهاز أولاً
      const flushRes = await this.flushPendingEvaluations().catch(() => ({
        synced: 0,
        remaining: 0,
      }));
      currentList = this.getBestLocalCompetitionsSnapshot();

      const targetIds = new Set<string>(
        [
          ...(targetCompId ? [String(targetCompId)] : []),
          ...currentList.map((c: any) => String(c?.id || '')),
          ...(this.lastSplitStubs || []).map((s: any) => String(s?.id || '')),
        ].filter(Boolean)
      );

      // 2. القراءة المتوازية من Firestore (كافة المستندات والأجزاء) ومن Relay (since=0) بدون تجاوز أي منهما
      let firestoreOk = false;
      let firestoreComps: any[] = [];
      let firestoreErrMsg = '';
      const firestoreById = new Map<string, any>();

      const fetchFirestoreAll = async () => {
        try {
          const serverMap = await withTimeout(
            this.fetchServerCompMapWithAllEvalLayers(targetIds, true),
            18000
          );
          firestoreOk = true;
          firestoreComps = Array.from(serverMap.values())
            .filter((c: any) => c && c.id && !c._storedInSeparateDoc && !c._isIncompleteStub)
            .map(stripInternalShardMeta);
          firestoreComps.forEach(c => firestoreById.set(String(c.id), c));

          // استعادة الاتصال الطبيعي بـ Firestore إذا كان في وضع الاحتياط وعاد للعمل بنجاح
          this.quotaExceededUntil = 0;
          if (this.slotCooldownUntil[this.activeSlot] > 0) {
            this.setSlotCooldown(this.activeSlot, 0);
          }
          this.isOnline = true;
          this.setConnectionIssue(null);
          if (this.activeTransport === 'relay') {
            this.activeTransport = 'firestore';
            this.stopRelayTransportLoops();
            this.initDocListeners();
          }
        } catch (err: any) {
          firestoreErrMsg = String(err?.message || err || '');
          this.markQuotaExceededIfApplicable(err, false);
        }
      };

      let relayOk = false;
      let relayState: any = null;
      let relayComps: any[] = [];
      const fetchRelayAll = async () => {
        try {
          const ep = await this.ensureRelayProbed();
          if (!ep) return;
          const resp = await withTimeout(
            fetch(`${ep}?since=0`, {
              method: 'GET',
              headers: { Accept: 'application/json' },
              cache: 'no-store',
            }),
            7000
          );
          if (!resp.ok) return;
          const data = await resp.json();
          if (data?.ok && data.state && typeof data.state === 'object') {
            relayOk = true;
            relayState = data.state;
            if (Number(relayState.updatedAt || 0) > this.relayUpdatedAt) {
              this.relayUpdatedAt = Number(relayState.updatedAt);
            }
            relayComps = normalizeToArray(relayState.competitions)
              .filter((c: any) => c && c.id && !c._storedInSeparateDoc && !c._isIncompleteStub)
              .map(stripInternalShardMeta);
          }
        } catch {}
      };

      await Promise.all([fetchFirestoreAll(), fetchRelayAll()]);

      if (!firestoreOk && !relayOk) {
        return {
          ok: false,
          competitions: currentList,
          totalEvaluations: beforeCount,
          recoveredCount: 0,
          flushedPendingCount: flushRes.synced,
          error: firestoreErrMsg || 'تعذر الاتصال بالسحابة حالياً، حاول مرة أخرى.',
        };
      }

      // 3. دمج صفري للفقدان بين (Firestore + Relay + المحلي + الطابور المعلق)
      // نُقدّم النسخة السحابية على المحلية في الإعدادات مع الاحتفاظ بكافة التقييمات والمشاركين دون فقدان
      const remoteMerged =
        firestoreComps.length > 0 && relayComps.length > 0
          ? mergeTwoCompetitionListsZeroLoss(firestoreComps, relayComps)
          : firestoreComps.length > 0
          ? firestoreComps
          : relayComps;

      const mergedWithLocal =
        remoteMerged.length > 0
          ? mergeTwoCompetitionListsZeroLoss(remoteMerged, currentList)
          : currentList;

      const finalWithPending = mergeAllPendingEvaluationsIntoList(mergedWithLocal);
      const now = Date.now();

      // 4. تحديث كافة الكاشات الداخلية بما فيها كاش المستندات المجزأة لمنع استبدال البيانات بلقطة قديمة
      this.lastCompUpdatedAt = Math.max(now, this.lastCompUpdatedAt + 1);
      this.hasLoadedCompetitionsFromCloud = true;
      this.hasConfirmedCloudSnapshot = true;
      this.memoryCache['data/competitions'] = finalWithPending;
      this.syncInternalSplitCachesFromList(finalWithPending);

      if (relayState) {
        const remoteUsers = normalizeToArray(relayState.users);
        if (remoteUsers.length > 0 && normalizeToArray(this.memoryCache['data/users']).length === 0) {
          this.memoryCache['data/users'] = remoteUsers;
          this.notify('data/users', remoteUsers);
        }
        const remoteEvals = normalizeToArray(relayState.globalEvaluators);
        if (
          remoteEvals.length > 0 &&
          normalizeToArray(this.memoryCache['data/globalEvaluators']).length === 0
        ) {
          this.memoryCache['data/globalEvaluators'] = remoteEvals;
          this.notify('data/globalEvaluators', remoteEvals);
          this.notify('data/evaluators', remoteEvals);
        }
      }

      this.resolveWaitersFor(['data/competitions', 'data']);
      this.notify('.info/connected', true);
      this.notify('data/competitions', finalWithPending);
      this.notify('data', {
        competitions: finalWithPending,
        users: this.memoryCache['data/users'] || [],
        globalEvaluators: this.memoryCache['data/globalEvaluators'] || [],
      });

      if (broadcastChannel) {
        try {
          broadcastChannel.postMessage({
            path: 'data/competitions',
            value: finalWithPending,
            updatedAt: this.lastCompUpdatedAt,
          });
        } catch {}
      }

      // 5. معالجة أي نقص في Firestore أو Relay فقط عند الحاجة الفعلية (للحفاظ على حصة القراءة/الكتابة)
      if (options?.healCloudIfRecovered && firestoreOk) {
        const healIds = new Set<string>();
        finalWithPending.forEach((c: any) => {
          const cid = String(c?.id || '');
          if (!cid) return;
          const fsComp = firestoreById.get(cid);
          const fsEvalsCount = Array.isArray(fsComp?.evaluations) ? fsComp.evaluations.length : 0;
          const finalEvalsCount = Array.isArray(c?.evaluations) ? c.evaluations.length : 0;
          if (!fsComp || finalEvalsCount > fsEvalsCount) {
            healIds.add(cid);
          }
        });
        if (healIds.size > 0) {
          await this.persistCompetitionListToFirestore(finalWithPending, now, healIds).catch(
            () => {}
          );
        }
      }

      // تحديث Relay في الخلفية إذا كان متأخراً عن النسخة المدمجة حتى تتحدث شاشات الداشبورد المعتمدة عليه فوراً
      if (this.relayEndpoint) {
        const relayNeedsSync = finalWithPending.some((c: any) => {
          const rMatch = relayComps.find((rc: any) => String(rc?.id) === String(c?.id));
          const rCount = Array.isArray(rMatch?.evaluations) ? rMatch.evaluations.length : 0;
          const fCount = Array.isArray(c?.evaluations) ? c.evaluations.length : 0;
          return !rMatch || fCount > rCount;
        });
        if (relayNeedsSync || Number(relayState?.updatedAt || 0) === 0) {
          void this.postOperationToRelay({
            type: 'sync_state',
            competitions: sanitizeForFirebase(finalWithPending),
          });
        }
      }

      const afterCount = getCompCount(finalWithPending);
      const recoveredCount = Math.max(0, afterCount - beforeCount);

      return {
        ok: true,
        competitions: finalWithPending,
        totalEvaluations: afterCount,
        recoveredCount,
        flushedPendingCount: flushRes.synced,
      };
    } catch (err: any) {
      return {
        ok: false,
        competitions: currentList,
        totalEvaluations: beforeCount,
        recoveredCount: 0,
        flushedPendingCount: 0,
        error: String(err?.message || err || 'تعذر الاتصال بالسحابة للمزامنة'),
      };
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

      if (this.activeTransport === 'relay' || this.isQuotaCoolingDown()) {
        if (this.activeTransport !== 'relay') await this.activateRelayFailoverMode();
        const resp = await this.postOperationToRelay({
          type: 'sync_state',
          competitions: sanitizedList,
          authoritativeReplace: true,
        });
        if (resp?.ok) {
          return { ok: true, byteSize };
        }
        return {
          ok: false,
          byteSize,
          error: 'تعذر حفظ التعديلات في السحابة حالياً، تم الحفظ محلياً مؤقتاً.',
        };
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
      this.scheduleMirrorToRelayBackground(450);
      return { ok: true, byteSize };
    } catch (err: any) {
      await this.activateRelayFailoverMode();
      if (this.relayEndpoint) {
        const resp = await this.postOperationToRelay({
          type: 'sync_state',
          competitions: sanitizedList,
          authoritativeReplace: true,
        });
        if (resp?.ok) {
          return { ok: true, byteSize };
        }
      }
      const msg = String(err?.message || err || 'تعذر الاتصال بقاعدة البيانات السحابية');
      if (msg.includes('exceeds the maximum allowed size') || msg.includes('1048576')) {
        return {
          ok: false,
          byteSize,
          error:
            'تجاوز حجم مسابقة واحدة الحد الأقصى للمستند السحابي (1 ميجابايت). يرجى تقليل حجم صور الختم أو التوقيع إن وُجدت ثم إعادة المحاولة.',
        };
      }
      return {
        ok: false,
        byteSize,
        error: msg,
      };
    }
  }

  public setSwitchMode(mode: FirebaseSwitchMode) {
    this.switchMode = mode;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(FIREBASE_SWITCH_MODE_KEY, mode);
      } catch {}
    }
    this.emitSlotInfo();
    if (mode === 'primary' && this.activeSlot !== 'primary') {
      void this.switchDatabaseSlot('primary', { reason: 'manual', mergeBeforeSwitch: true });
    } else if (mode === 'backup' && this.activeSlot !== 'backup' && getConfigForSlot('backup')) {
      void this.switchDatabaseSlot('backup', { reason: 'manual', mergeBeforeSwitch: true });
    }
  }

  private getBestLocalCompetitionsSnapshot(): any[] {
    let comps = normalizeToArray(this.memoryCache['data/competitions']).filter(
      (c: any) => c && !c._isIncompleteStub
    );
    if (comps.length === 0 && typeof window !== 'undefined' && window.localStorage) {
      try {
        const raw = window.localStorage.getItem('competitions');
        if (raw) {
          comps = normalizeToArray(JSON.parse(raw)).filter(
            (c: any) => c && !c._isIncompleteStub
          );
        }
      } catch {}
    }
    if (comps.length === 0 && INITIAL_BOOT_PHONE_HARVEST.competitions.length > 0) {
      comps = INITIAL_BOOT_PHONE_HARVEST.competitions.filter(
        (c: any) => c && !c._isIncompleteStub
      );
    }
    return mergeAllPendingEvaluationsIntoList(comps);
  }

  public async switchDatabaseSlot(
    targetSlot: FirebaseDatabaseSlot,
    options?: { reason?: 'manual' | 'auto_failover' | 'config_saved'; mergeBeforeSwitch?: boolean }
  ): Promise<{ ok: boolean; activeSlot: FirebaseDatabaseSlot; mergedCompetitions: number; error?: string }> {
    const targetHandle = getOrCreateSlotAppAndFirestore(targetSlot);
    if (!targetHandle) {
      return {
        ok: false,
        activeSlot: this.activeSlot,
        mergedCompetitions: 0,
        error: 'لم يتم إدخال إعدادات القاعدة البديلة بعد.',
      };
    }
    if (this.isSwitchingSlot) {
      return {
        ok: false,
        activeSlot: this.activeSlot,
        mergedCompetitions: 0,
        error: 'عملية التبديل جارية حالياً.',
      };
    }

    this.isSwitchingSlot = true;
    try {
      // 1. أخذ لقطة كاملة من البيانات والتقييمات المعلقة الحالية قبل فصل القاعدة القديمة لمنع أي فقدان
      const localComps = this.getBestLocalCompetitionsSnapshot();
      const localUsers = normalizeToArray(this.memoryCache['data/users']);
      const localEvaluators = normalizeToArray(this.memoryCache['data/globalEvaluators']);
      const localConfig =
        this.memoryCache['config'] && typeof this.memoryCache['config'] === 'object'
          ? this.memoryCache['config']
          : null;

      // 2. فصل المستمعين والرسومات المؤقتة للقاعدة السابقة
      this.retryTimers.forEach(t => clearTimeout(t));
      this.retryTimers.clear();
      this.unsubs.forEach(unsub => {
        try {
          unsub();
        } catch {}
      });
      this.unsubs.clear();
      this.clearSplitCompetitionListeners();
      this.lastWrittenCompHashById.clear();
      this.lastWrittenShardHashByKey.clear();

      // 3. تفعيل القاعدة المستهدفة
      this.activeSlot = targetSlot;
      rawFirestore = targetHandle.firestore;
      ACTIVE_FIREBASE_CONFIG = targetHandle.config;
      this.hasConfirmedCloudSnapshot = false;
      this.quotaExceededUntil = 0;
      this.hasLoadedCompetitionsFromCloud = false;
      this.cloudCompetitionsDocExists = null;
      this.setConnectionIssue(null);
      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          window.localStorage.setItem(FIREBASE_ACTIVE_SLOT_KEY, targetSlot);
        } catch {}
      }
      this.emitSlotInfo();
      this.notify('.info/connected', false);

      const targetDb = targetHandle.firestore;
      const shouldMerge = options?.mergeBeforeSwitch !== false;

      if (shouldMerge && (typeof navigator === 'undefined' || navigator.onLine)) {
        try {
          const [serverMap, userSnap, evalSnap, cfgSnap] = await withTimeout(
            Promise.all([
              this.fetchServerCompMapWithAllEvalLayers(undefined, true, targetDb),
              this.readDocPreferServer(doc(targetDb, 'appData', 'users'), true).catch(() => null),
              this.readDocPreferServer(doc(targetDb, 'appData', 'evaluators'), true).catch(() => null),
              this.readDocPreferServer(doc(targetDb, 'appConfig', 'main'), true).catch(() => null),
            ]),
            9500
          );

          const remoteComps = Array.from(serverMap.values()).filter(
            (c: any) => c && !c._storedInSeparateDoc && !c._isIncompleteStub
          );
          const mergedComps = mergeTwoCompetitionListsZeroLoss(remoteComps, localComps);
          const now = Date.now();

          const remoteEvalTotal = remoteComps.reduce(
            (s, c) => s + (Array.isArray(c?.evaluations) ? c.evaluations.length : 0),
            0
          );
          const mergedEvalTotal = mergedComps.reduce(
            (s, c) => s + (Array.isArray(c?.evaluations) ? c.evaluations.length : 0),
            0
          );

          if (
            mergedComps.length > 0 &&
            (remoteComps.length === 0 ||
              mergedComps.length > remoteComps.length ||
              mergedEvalTotal > remoteEvalTotal)
          ) {
            await withTimeout(
              this.persistCompetitionListToFirestore(mergedComps, now, undefined, {
                targetDb,
              }),
              10000
            ).catch(() => {});
          }

          if (mergedComps.length > 0) {
            this.lastCompUpdatedAt = now;
            this.memoryCache['data/competitions'] = mergedComps;
            this.syncRemoteCompHashes(mergedComps);
            this.notify('data/competitions', mergedComps);
          }

          const remoteUsers =
            userSnap && userSnap.exists() ? normalizeToArray(userSnap.data()?.list) : [];
          const finalUsers = remoteUsers.length > 0 ? remoteUsers : localUsers;
          if (remoteUsers.length === 0 && finalUsers.length > 0) {
            await this.safeWriteDoc(
              'appData',
              'users',
              { list: sanitizeForFirebase(finalUsers), updatedAt: now },
              false,
              targetDb
            ).catch(() => {});
          }
          if (finalUsers.length > 0) {
            this.memoryCache['data/users'] = finalUsers;
            this.notify('data/users', finalUsers);
          }

          const remoteEvals =
            evalSnap && evalSnap.exists() ? normalizeToArray(evalSnap.data()?.list) : [];
          const finalEvaluators =
            remoteEvals.length >= localEvaluators.length ? remoteEvals : localEvaluators;
          if (remoteEvals.length < finalEvaluators.length && finalEvaluators.length > 0) {
            await this.safeWriteDoc(
              'appData',
              'evaluators',
              { list: sanitizeForFirebase(finalEvaluators), updatedAt: now },
              false,
              targetDb
            ).catch(() => {});
          }
          if (finalEvaluators.length > 0) {
            this.memoryCache['data/globalEvaluators'] = finalEvaluators;
            this.notify('data/globalEvaluators', finalEvaluators);
          }

          const remoteCfg = cfgSnap && cfgSnap.exists() ? cfgSnap.data() || null : null;
          if (!remoteCfg && localConfig) {
            await this.safeWriteDoc(
              'appConfig',
              'main',
              { ...sanitizeForFirebase(localConfig), updatedAt: now },
              true,
              targetDb
            ).catch(() => {});
          } else if (remoteCfg) {
            this.memoryCache['config'] = remoteCfg;
            this.notify('config', remoteCfg);
          }

          this.notify('data', {
            competitions: this.memoryCache['data/competitions'] || [],
            users: this.memoryCache['data/users'] || [],
            globalEvaluators: this.memoryCache['data/globalEvaluators'] || [],
          });
        } catch (mergeErr: any) {
          this.handleSnapshotError(`SwitchSlot(${targetSlot})`, mergeErr, false);
        }
      }

      // 4. تشغيل المستمعين الفوريين onSnapshot على القاعدة الجديدة ومحاولة تفريغ الطابور المحلي
      this.initDocListeners();
      if (!this.isQuotaCoolingDown()) {
        void this.flushPendingEvaluations().catch(() => {});
      }

      return {
        ok: true,
        activeSlot: this.activeSlot,
        mergedCompetitions: normalizeToArray(this.memoryCache['data/competitions']).length,
      };
    } catch (err: any) {
      return {
        ok: false,
        activeSlot: this.activeSlot,
        mergedCompetitions: 0,
        error: String(err?.message || err || 'تعذر التبديل إلى قاعدة البيانات المستهدفة'),
      };
    } finally {
      this.isSwitchingSlot = false;
      this.emitSlotInfo();
    }
  }

  public async syncBothDatabasesBidirectional(): Promise<{
    ok: boolean;
    syncedPrimary: boolean;
    syncedBackup: boolean;
    totalEvaluations: number;
    error?: string;
  }> {
    const primaryHandle = getOrCreateSlotAppAndFirestore('primary');
    const backupHandle = getOrCreateSlotAppAndFirestore('backup');
    if (!primaryHandle || !backupHandle) {
      return {
        ok: false,
        syncedPrimary: false,
        syncedBackup: false,
        totalEvaluations: 0,
        error: 'يرجى ربط القاعدة البديلة أولاً حتى تتم المزامنة بين القاعدتين.',
      };
    }

    const readSlotSafe = async (slot: FirebaseDatabaseSlot, fs: Firestore) => {
      try {
        const [compMap, usersSnap, evalSnap, cfgSnap] = await withTimeout(
          Promise.all([
            this.fetchServerCompMapWithAllEvalLayers(undefined, true, fs),
            this.readDocPreferServer(doc(fs, 'appData', 'users'), true).catch(() => null),
            this.readDocPreferServer(doc(fs, 'appData', 'evaluators'), true).catch(() => null),
            this.readDocPreferServer(doc(fs, 'appConfig', 'main'), true).catch(() => null),
          ]),
          9000
        );
        const comps = Array.from(compMap.values()).filter(
          (c: any) => c && !c._storedInSeparateDoc && !c._isIncompleteStub
        );
        this.setSlotCooldown(slot, 0);
        return {
          reachable: true,
          comps,
          users: usersSnap && usersSnap.exists() ? normalizeToArray(usersSnap.data()?.list) : [],
          evaluators:
            evalSnap && evalSnap.exists() ? normalizeToArray(evalSnap.data()?.list) : [],
          config: cfgSnap && cfgSnap.exists() ? cfgSnap.data() : null,
        };
      } catch (err: any) {
        if (this.isQuotaExceededError(err)) {
          this.setSlotCooldown(slot, Date.now() + 5 * 60 * 1000);
        }
        return { reachable: false, comps: [], users: [], evaluators: [], config: null };
      }
    };

    const [pState, bState] = await Promise.all([
      readSlotSafe('primary', primaryHandle.firestore),
      readSlotSafe('backup', backupHandle.firestore),
    ]);

    const localComps = this.getBestLocalCompetitionsSnapshot();
    const mergedPB = mergeTwoCompetitionListsZeroLoss(pState.comps, bState.comps);
    const mergedAll = mergeTwoCompetitionListsZeroLoss(mergedPB, localComps);
    const now = Date.now();

    const writeMergedTo = async (
      slot: FirebaseDatabaseSlot,
      fs: Firestore,
      state: { reachable: boolean; users: any[]; evaluators: any[]; config: any }
    ): Promise<boolean> => {
      if (!state.reachable) return false;
      try {
        if (mergedAll.length > 0) {
          await withTimeout(
            this.persistCompetitionListToFirestore(mergedAll, now, undefined, {
              targetDb: fs,
              skipCacheMutation: slot !== this.activeSlot,
            }),
            10000
          );
        }
        const mergedUsers =
          state.users.length > 0
            ? state.users
            : pState.users.length > 0
            ? pState.users
            : bState.users.length > 0
            ? bState.users
            : normalizeToArray(this.memoryCache['data/users']);
        if (state.users.length === 0 && mergedUsers.length > 0) {
          await this.safeWriteDoc(
            'appData',
            'users',
            { list: sanitizeForFirebase(mergedUsers), updatedAt: now },
            false,
            fs
          ).catch(() => {});
        }
        const bestEvaluators =
          pState.evaluators.length >= bState.evaluators.length
            ? pState.evaluators
            : bState.evaluators;
        if (bestEvaluators.length > state.evaluators.length) {
          await this.safeWriteDoc(
            'appData',
            'evaluators',
            { list: sanitizeForFirebase(bestEvaluators), updatedAt: now },
            false,
            fs
          ).catch(() => {});
        }
        const bestCfg = pState.config || bState.config || this.memoryCache['config'];
        if (!state.config && bestCfg) {
          await this.safeWriteDoc(
            'appConfig',
            'main',
            { ...sanitizeForFirebase(bestCfg), updatedAt: now },
            true,
            fs
          ).catch(() => {});
        }
        return true;
      } catch (err: any) {
        if (this.isQuotaExceededError(err)) {
          this.setSlotCooldown(slot, Date.now() + 5 * 60 * 1000);
        }
        return false;
      }
    };

    const [syncedPrimary, syncedBackup] = await Promise.all([
      writeMergedTo('primary', primaryHandle.firestore, pState),
      writeMergedTo('backup', backupHandle.firestore, bState),
    ]);

    if (mergedAll.length > 0) {
      this.lastCompUpdatedAt = now;
      this.memoryCache['data/competitions'] = mergedAll;
      this.syncRemoteCompHashes(mergedAll);
      this.notify('data/competitions', mergedAll);
      this.notify('data', {
        competitions: mergedAll,
        users: this.memoryCache['data/users'] || [],
        globalEvaluators: this.memoryCache['data/globalEvaluators'] || [],
      });
    }

    const totalEvaluations = mergedAll.reduce(
      (sum, c) => sum + (Array.isArray(c?.evaluations) ? c.evaluations.length : 0),
      0
    );

    if (!syncedPrimary && !syncedBackup) {
      return {
        ok: false,
        syncedPrimary: false,
        syncedBackup: false,
        totalEvaluations,
        error: 'تعذر الوصول إلى القاعدتين حالياً (قد تكون الحصة اليومية مستنفدة في القاعدتين).',
      };
    }

    return {
      ok: true,
      syncedPrimary,
      syncedBackup,
      totalEvaluations,
    };
  }
}

// إنشاء مثيل وحيد للمحول الفوري المباشر لقاعدة بيانات Firestore
const realtimeAdapterInstance = new FirestoreRealtimeDbAdapter();

export const persistCompetitionsDirectlyToCloud = (list: any[]) => {
  return realtimeAdapterInstance.persistCompetitionsDirectly(list);
};

export const recoverCloudEvaluationsFromFirestore = (
  targetCompId?: string,
  options?: { healCloudIfRecovered?: boolean }
) => {
  return realtimeAdapterInstance.recoverCloudEvaluations(targetCompId, options);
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
  segmentsCount: number,
  resetMeta?: {
    evaluationsResetAt?: number;
    deletedEvalTombstones?: Record<string, number>;
  }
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
    const draftUpdatedAt = Number(parsed.updatedAt || 0);
    const resetAt = Number(resetMeta?.evaluationsResetAt || 0);
    const pairDeletedAt = Number(
      resetMeta?.deletedEvalTombstones?.[
        evalPairTombstoneKey(evaluatorId, participantId)
      ] || 0
    );
    const cutoff = Math.max(resetAt, pairDeletedAt);
    if (cutoff > 0 && draftUpdatedAt <= cutoff) {
      try {
        localStorage.removeItem(draftKey);
      } catch {}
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

export const getCloudConnectionIssue = (): CloudConnectionIssue | null => {
  return realtimeAdapterInstance.getConnectionIssue();
};

export const subscribeCloudConnectionIssue = (
  cb: (issue: CloudConnectionIssue | null) => void
): (() => void) => {
  return realtimeAdapterInstance.subscribeConnectionIssue(cb);
};

export const getActiveFirebaseSlotInfo = (): ActiveFirebaseSlotInfo => {
  return realtimeAdapterInstance.getActiveSlotInfo();
};

export const subscribeActiveFirebaseSlotInfo = (
  cb: (info: ActiveFirebaseSlotInfo) => void
): (() => void) => {
  return realtimeAdapterInstance.subscribeSlotInfo(cb);
};

export const setFirebaseSwitchMode = (mode: FirebaseSwitchMode) => {
  realtimeAdapterInstance.setSwitchMode(mode);
};

export const switchFirebaseDatabaseSlot = (targetSlot: FirebaseDatabaseSlot) => {
  return realtimeAdapterInstance.switchDatabaseSlot(targetSlot, {
    reason: 'manual',
    mergeBeforeSwitch: true,
  });
};

export const syncBothFirebaseDatabasesNow = () => {
  return realtimeAdapterInstance.syncBothDatabasesBidirectional();
};

export const reconnectFirebaseCloud = () => {
  realtimeAdapterInstance.reconnectNow();
};

export const setDashboardViewerSlotPaused = (paused: boolean) => {
  realtimeAdapterInstance.setViewerSlotPaused(paused);
};

export const acquireDashboardViewerSlot = (
  compId: string,
  sessionId: string,
  maxViewers: number
) => {
  return realtimeAdapterInstance.acquireDashboardSlot(compId, sessionId, maxViewers);
};

export const releaseDashboardViewerSlot = (compId: string, sessionId: string) => {
  realtimeAdapterInstance.releaseDashboardSlot(compId, sessionId);
};

export const isUsingCustomFirebaseConfig = (): boolean => {
  return realtimeAdapterInstance.getActiveSlotInfo().activeSlot === 'backup';
};

export const getActiveFirebaseProjectInfo = () => {
  const info = realtimeAdapterInstance.getActiveSlotInfo();
  return {
    projectId: info.activeProjectId,
    databaseId: info.activeDatabaseId,
    isCustom: info.activeSlot === 'backup',
  };
};

export const getFirebaseConfig = (): any => {
  return ACTIVE_FIREBASE_CONFIG;
};

export const saveFirebaseConfig = (config: any): boolean => {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  if (!config) {
    window.localStorage.removeItem(CUSTOM_FIREBASE_CONFIG_STORAGE_KEY);
    return false;
  }
  const normalized = smartParseFirebaseConfig(config);
  if (!normalized) return false;

  if (isSameFirebaseConfig(normalized, HARDCODED_FIREBASE_CONFIG)) {
    window.localStorage.removeItem(CUSTOM_FIREBASE_CONFIG_STORAGE_KEY);
    return true;
  }
  window.localStorage.setItem(CUSTOM_FIREBASE_CONFIG_STORAGE_KEY, JSON.stringify(normalized));
  window.localStorage.setItem(FIREBASE_SWITCH_MODE_KEY, 'auto');
  return true;
};

export const saveBackupFirebaseAndSwitchNow = async (configInput: any) => {
  const normalized = smartParseFirebaseConfig(configInput);
  if (!normalized) {
    return {
      ok: false,
      activeSlot: realtimeAdapterInstance.getActiveSlotInfo().activeSlot,
      mergedCompetitions: 0,
      error: 'صيغة إعدادات Firebase غير صالحة. تأكد من apiKey و projectId.',
    };
  }
  if (isSameFirebaseConfig(normalized, HARDCODED_FIREBASE_CONFIG)) {
    return {
      ok: false,
      activeSlot: realtimeAdapterInstance.getActiveSlotInfo().activeSlot,
      mergedCompetitions: 0,
      error: 'هذه نفس إعدادات القاعدة الأساسية المدمجة؛ يرجى إدخال إعدادات مشروع Firebase بديل مختلف.',
    };
  }
  saveFirebaseConfig(normalized);
  realtimeAdapterInstance.setSwitchMode('auto');
  return realtimeAdapterInstance.switchDatabaseSlot('backup', {
    reason: 'config_saved',
    mergeBeforeSwitch: true,
  });
};

export const clearCustomFirebaseConfig = async () => {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem(CUSTOM_FIREBASE_CONFIG_STORAGE_KEY);
    window.localStorage.setItem(FIREBASE_SWITCH_MODE_KEY, 'auto');
    window.localStorage.setItem(FIREBASE_ACTIVE_SLOT_KEY, 'primary');
  }
  await realtimeAdapterInstance.switchDatabaseSlot('primary', {
    reason: 'manual',
    mergeBeforeSwitch: true,
  });
};

export const buildFirebaseSyncShareUrl = (baseUrl?: string): string => {
  const originUrl =
    baseUrl ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : '');
  try {
    const urlObj = new URL(originUrl);
    const backup = readStoredBackupFirebaseConfig();
    if (!backup) {
      urlObj.searchParams.set('fbSync', 'default');
    } else {
      const info = realtimeAdapterInstance.getActiveSlotInfo();
      const payload = {
        backup,
        mode: info.switchMode,
        preferredSlot: info.activeSlot,
      };
      const encoded = utf8ToBase64UrlSafe(JSON.stringify(payload));
      if (encoded) urlObj.searchParams.set('fbSync', encoded);
    }
    return urlObj.toString();
  } catch {
    return originUrl;
  }
};

export const initFirebase = (_config?: any): boolean => {
  realtimeAdapterInstance.goOnline();
  return true;
};

export const createSupervisorAutoCloudConfig = (_supervisorIdentifier?: string) => {
  return ACTIVE_FIREBASE_CONFIG;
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

