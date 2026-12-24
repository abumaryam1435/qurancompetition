import React, { useState, useMemo, createContext, useCallback, useEffect, useRef } from 'react';
import {
  User,
  UserRole,
  FullBackupData,
  Competition,
  GlobalEvaluator,
} from './types';
import {
  INITIAL_USERS,
  DEFAULT_APP_NAME,
  DEFAULT_FAVICON_URL,
  REMEMBERED_LOGIN_PASSWORD_KEY,
  REMEMBER_ME_PREFERENCE_KEY,
  CUSTOM_LOGO_KEY,
} from './constants';
import { safeLocalStorage } from './utils/storage';
import LoginScreen from './components/LoginScreen';
import { SupervisorDashboard } from './components/SupervisorDashboard';
import EvaluatorDashboard from './components/competition/EvaluatorDashboard';
import Header from './components/Header';
import MobileInstallModal from './components/MobileInstallModal';
import ChangePasswordModal from './components/ChangePasswordModal';
import {
  initFirebase,
  getDb,
  getFirebaseConfig,
  saveFirebaseConfig,
  sanitizeForFirebase,
  disconnectFirebase,
  persistCompetitionsDirectlyToCloud,
  archiveDeletedCompetitionToCloud,
  clearPendingCloudEvaluations,
  getCloudConnectionIssue,
  subscribeCloudConnectionIssue,
  flushPendingEvaluationsToCloud,
  CloudConnectionIssue,
  ActiveFirebaseSlotInfo,
  getActiveFirebaseSlotInfo,
  subscribeActiveFirebaseSlotInfo,
  setDashboardViewerSlotPaused,
  recoverCloudEvaluationsFromFirestore,
} from './utils/firebase';
import { initSwipeNavigation } from './utils/navigationHistory';
import { reconcileEvaluationForCompetition } from './utils/cloudMergeCore';
import {
  ensureOfficialDhahirahCommitteesApplied,
  needsOfficialDhahirahCloudRepair,
} from './utils/dhahirahCommitteeDistribution';
import LiveExecutiveDashboard from './components/competition/LiveExecutiveDashboard';
import AttendanceCertificatePublicPage from './components/competition/AttendanceCertificatePublicPage';
import {
  parseLiveViewParamsFromLocation,
  parseAttendanceCertParamsFromLocation,
  LiveViewUrlParams,
  AttendanceCertUrlParams,
  normalizeDashboardMaxViewers,
} from './utils/liveShareUrl';
import { normalizeAttendanceCertificateConfig } from './utils/attendanceCertificate';

initSwipeNavigation();

declare global {
  interface Window {
    embeddedAppData?: string;
    isSnapshotMode?: boolean;
  }
}

interface ToastMessage {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}

interface SyncTask {
  path: string;
  value: any;
  timestamp: number;
}

const base64ToUtf8 = (str: string): string => {
  try {
    const binaryString = atob(str);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch (e) {
    return '';
  }
};

const toArray = <T,>(val: any): T[] => {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter(item => item !== null && item !== undefined);
  if (typeof val === 'object') return Object.values(val).filter(item => item !== null && item !== undefined) as T[];
  return [];
};

const normalizeCompetition = (c: any): Competition =>
  ensureOfficialDhahirahCommitteesApplied({
    id: String(c?.id || Date.now()),
    name: c?.name || 'مسابقة قرآنية',
    seasonText: c?.seasonText || 'الموسم الثالث عشر - لعام 1447 هـ / 2026 م',
    isActive: Boolean(c?.isActive),
    evaluatorPasswordMode:
      c?.evaluatorPasswordMode === 'individual' ? 'individual' : 'shared',
    sharedEvaluatorPassword:
      c?.sharedEvaluatorPassword !== undefined &&
      String(c.sharedEvaluatorPassword).trim() !== ''
        ? String(c.sharedEvaluatorPassword).trim()
        : '1234',
    passageMode:
      c?.passageMode === 'international' || c?.passageMode === 'manual' || c?.passageMode === 'random'
        ? c.passageMode
        : 'random',
    previewLinesPerSegment: Number(c?.previewLinesPerSegment) > 0 ? Number(c.previewLinesPerSegment) : undefined,
    manualPassages: toArray<any>(c?.manualPassages)
      .filter(mp => mp && Number(mp.juzNumber) >= 1 && Number(mp.juzNumber) <= 30)
      .map((mp, idx) => ({
        id: String(mp.id || `mp-${mp.juzNumber}-${idx}-${Date.now()}`),
        juzNumber: Number(mp.juzNumber),
        startSurahId: Number(mp.startSurahId || 1),
        startAyah: Number(mp.startAyah || 1),
        endSurahId: Number(mp.endSurahId || mp.startSurahId || 1),
        endAyah: Number(mp.endAyah || mp.startAyah || 1),
        notes: mp.notes ? String(mp.notes) : undefined,
      })),
    errors: toArray<any>(c?.errors),
    errorCategories: toArray<any>(c?.errorCategories),
    levels: toArray<any>(c?.levels).map(l => ({
      ...l,
      id: Number(l?.id || Date.now()),
      segmentsCount: Number(l?.segmentsCount || 5),
      linesPerSegment: Number(l?.linesPerSegment || 7),
      maxScore: Number(l?.maxScore || 100),
      errors: toArray<any>(l?.errors),
      errorCategories: toArray<any>(l?.errorCategories),
      committees: l?.committees
        ? toArray<any>(l.committees).map((comm, cIdx) => ({
            id: Number(comm?.id || cIdx + 1),
            name: String(comm?.name || `اللجنة ${cIdx + 1}`),
            evaluatorIds: toArray<number>(comm?.evaluatorIds).map(Number),
            headEvaluatorId:
              comm?.headEvaluatorId !== undefined &&
              comm?.headEvaluatorId !== null &&
              Number(comm.headEvaluatorId) > 0
                ? Number(comm.headEvaluatorId)
                : undefined,
          }))
        : undefined,
      headEvaluatorId:
        l?.headEvaluatorId !== undefined &&
        l?.headEvaluatorId !== null &&
        Number(l.headEvaluatorId) > 0
          ? Number(l.headEvaluatorId)
          : undefined,
    })),
    evaluators: toArray<any>(c?.evaluators).map(ev => ({
      ...ev,
      id: Number(ev?.id || Date.now()),
      levelIds: toArray<number>(ev?.levelIds).map(Number),
      allowedEditLevelIds: ev?.allowedEditLevelIds
        ? toArray<number>(ev.allowedEditLevelIds).map(Number)
        : undefined,
    })),
    ...(() => {
      const resetAt =
        c?.evaluationsResetAt !== undefined && Number.isFinite(Number(c.evaluationsResetAt))
          ? Number(c.evaluationsResetAt)
          : 0;
      const tombstones =
        c?.deletedEvalTombstones &&
        typeof c.deletedEvalTombstones === 'object' &&
        !Array.isArray(c.deletedEvalTombstones)
          ? (c.deletedEvalTombstones as Record<string, number>)
          : null;

      const rawParticipants = toArray<any>(c?.participants).map(p => ({
        ...p,
        id: Number(p?.id || Date.now()),
        levelId: Number(p?.levelId || 0),
        committeeId:
          p?.committeeId !== undefined && p?.committeeId !== null
            ? Number(p.committeeId)
            : undefined,
      }));
      const reconcileTarget = { id: c?.id, participants: rawParticipants };

      const evalByPair = new Map<string, any>();
      toArray<any>(c?.evaluations).forEach((rawEv, evIdx) => {
        const ev = reconcileEvaluationForCompetition(reconcileTarget, rawEv);
        const rawId = ev?.id;
        const hasValidRawId =
          rawId !== undefined && rawId !== null && String(rawId).trim() !== '';
        const numericId = hasValidRawId ? Number(rawId) : NaN;
        const stableFallbackId = Number(
          `${Number(ev?.timestamp || 1)}${Number(ev?.participantId || 0)}${Number(ev?.evaluatorId || 0)}${evIdx}`.slice(0, 15)
        );
        const normalizedEv = {
          ...ev,
          id: Number.isFinite(numericId)
            ? numericId
            : hasValidRawId
            ? (String(rawId) as any)
            : stableFallbackId,
          participantId: Number(ev?.participantId || 0),
          evaluatorId: Number(ev?.evaluatorId || 0),
          levelId: Number(ev?.levelId || 0),
          totalScore: Number(ev?.totalScore || 0),
          timestamp: Number(ev?.timestamp || 0),
          notes: ev?.notes ? String(ev.notes) : undefined,
          isUnmemorized: Boolean(ev?.isUnmemorized),
          round: Number(ev?.round) === 2 ? (2 as const) : undefined,
          segments: toArray<any>(ev?.segments).map((seg, idx) => ({
            ...seg,
            segmentNumber: Number(seg?.segmentNumber || idx + 1),
            score: Number(seg?.score || 0),
            isUnmemorized: Boolean(seg?.isUnmemorized),
            errorsCount: seg?.errorsCount && typeof seg.errorsCount === 'object' ? seg.errorsCount : {},
          })),
        };
        const evTs = Number(normalizedEv.timestamp || 0);
        if (resetAt > 0 && evTs <= resetAt) return;
        const roundSuffix = normalizedEv.round === 2 ? '_r2' : '';
        if (tombstones) {
          const pairKey = `${Number(normalizedEv.evaluatorId || 0)}_${Number(normalizedEv.participantId || 0)}${roundSuffix}`;
          const pairDeletedAt = Number(tombstones[pairKey] || 0);
          if (pairDeletedAt > 0 && evTs <= pairDeletedAt) return;
          const idDeletedAt = Number(tombstones[`id_${String(normalizedEv.id)}`] || 0);
          if (idDeletedAt > 0 && evTs <= idDeletedAt) return;
        }
        const dedupeKey = `${normalizedEv.evaluatorId}_${normalizedEv.participantId}${roundSuffix}`;
        const prev = evalByPair.get(dedupeKey);
        if (!prev || Number(normalizedEv.timestamp || 0) >= Number(prev.timestamp || 0)) {
          evalByPair.set(dedupeKey, normalizedEv);
        }
      });

      const normalizedEvaluations = Array.from(evalByPair.values());

      const unmemorizedParticipantIds = new Set<number>();
      normalizedEvaluations.forEach(ev => {
        if (
          Boolean(ev.isUnmemorized) ||
          (ev.segments.length > 0 && ev.segments.every((seg: any) => Boolean(seg.isUnmemorized)))
        ) {
          unmemorizedParticipantIds.add(Number(ev.participantId));
        }
      });

      const normalizedParticipants = rawParticipants.map(p => ({
        ...p,
        isUnmemorized: unmemorizedParticipantIds.has(Number(p.id)),
      }));

      return {
        participants: normalizedParticipants,
        evaluations: normalizedEvaluations,
      };
    })(),
    evaluationsResetAt:
      c?.evaluationsResetAt !== undefined && Number.isFinite(Number(c.evaluationsResetAt))
        ? Number(c.evaluationsResetAt)
        : undefined,
    deletedEvalTombstones:
      c?.deletedEvalTombstones && typeof c.deletedEvalTombstones === 'object' && !Array.isArray(c.deletedEvalTombstones)
        ? c.deletedEvalTombstones
        : undefined,
    liveShare:
      c?.liveShare && typeof c.liveShare === 'object'
        ? {
            enabled: Boolean(c.liveShare.enabled),
            token: String(c.liveShare.token || ''),
            showTopPerformers: Boolean(c.liveShare.showTopPerformers),
            topPerformersCount:
              Number(c.liveShare.topPerformersCount) > 0
                ? Number(c.liveShare.topPerformersCount)
                : 3,
            customSubtitle: c.liveShare.customSubtitle
              ? String(c.liveShare.customSubtitle)
              : '',
            maxViewers: normalizeDashboardMaxViewers(c.liveShare.maxViewers),
            updatedAt: Number(c.liveShare.updatedAt || Date.now()),
          }
        : undefined,
    attendanceCertificate: normalizeAttendanceCertificateConfig(c?.attendanceCertificate),
    activeRound: Number(c?.activeRound) === 2 && c?.round2Config?.enabled ? (2 as const) : (1 as const),
    round2Config:
      c?.round2Config && typeof c.round2Config === 'object'
        ? {
            enabled: Boolean(c.round2Config.enabled),
            defaultTopCount:
              Number(c.round2Config.defaultTopCount) > 0
                ? Number(c.round2Config.defaultTopCount)
                : 10,
            defaultMinScorePercent:
              c.round2Config.defaultMinScorePercent !== undefined &&
              Number.isFinite(Number(c.round2Config.defaultMinScorePercent))
                ? Number(c.round2Config.defaultMinScorePercent)
                : 60,
            defaultExcludeWeak:
              c.round2Config.defaultExcludeWeak !== undefined
                ? Boolean(c.round2Config.defaultExcludeWeak)
                : true,
            levelConfigs:
              c.round2Config.levelConfigs && typeof c.round2Config.levelConfigs === 'object'
                ? c.round2Config.levelConfigs
                : {},
            activatedAt: c.round2Config.activatedAt ? Number(c.round2Config.activatedAt) : undefined,
            updatedAt: c.round2Config.updatedAt ? Number(c.round2Config.updatedAt) : undefined,
          }
        : undefined,
  });

interface AppDataState {
  users: User[];
  competitions: Competition[];
}

export interface AppContextType {
  users: User[];
  competitions: Competition[];
  updateCompetitions: (competitions: Competition[]) => void;
  setCompetitionsLocally: (competitions: Competition[]) => void;
  globalEvaluators: GlobalEvaluator[];
  updateGlobalEvaluators: (evaluators: GlobalEvaluator[]) => void;
  activeCompetitionId: string | null;
  setActiveCompetitionId: (id: string | null) => void;
  isSyncing: boolean;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  deleteAllData: () => Promise<void>;
  customLogo: string | null;
  setCustomLogo: (logo: string | null) => void;
  importFullBackup: (
    backupData: FullBackupData,
    options?: { pendingEvalStrategy?: 'keep_newer' | 'keep_all' | 'clear_all' }
  ) => Promise<{
    ok: boolean;
    syncedToCloud: boolean;
    error?: string;
    clearedPendingCount?: number;
  }>;
  supervisorPassword: string;
  setSupervisorPassword: (password: string) => void;
  logout: () => void;
  initiateLogoutCheck: () => void;
  isLoading: boolean;
  isLoadingFirebase: boolean;
  appName: string;
  setAppName: (name: string) => void;
  darkMode: boolean;
  toggleDarkMode: () => void;
  firebaseConnectionStatus: 'connected' | 'connecting' | 'disconnected' | 'offline';
  cloudConnectionIssue: CloudConnectionIssue | null;
  activeSlotInfo: ActiveFirebaseSlotInfo;
  firebaseConfig: any;
  setFirebaseConfig: (config: any) => void;
  isDistributable: boolean;
  isPublishedConnected: boolean;
  currentUser: User | null;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  disconnectFirebaseDatabase: () => void;
}

export const AppContext = createContext<AppContextType | null>(null);

const APP_DATA_KEY = 'competitionAppData';
const SUPERVISOR_PASSWORD_KEY = 'competitionSupervisorPassword';
const APP_NAME_KEY = 'competitionAppName';
const DARK_MODE_KEY = 'competitionDarkMode';
const SYNC_QUEUE_KEY = 'competitionSyncQueue';
const CURRENT_USER_KEY = 'competitionCurrentUser';
const SESSION_TIMESTAMP_KEY = 'competitionSessionTimestamp';
const SESSION_TIMEOUT_MS = 24 * 60 * 60 * 1000;

let embeddedData: Partial<FullBackupData> | null = null;
if (window.embeddedAppData) {
  try {
    const jsonString = base64ToUtf8(window.embeddedAppData);
    if (jsonString) {
      embeddedData = JSON.parse(jsonString);
      if (embeddedData?.firebaseConfig && (embeddedData.firebaseConfig.apiKey || embeddedData.firebaseConfig.databaseURL)) {
        saveFirebaseConfig(embeddedData.firebaseConfig);
      }
    }
  } catch (e) {}
}

// تنظيف معامل ?fbSync=... من شريط العنوان بعد معالجته تلقائياً عند بدء التشغيل مع الحفاظ على باقي المعاملات
try {
  const urlParams = new URLSearchParams(window.location.search);
  const fbSyncParam = urlParams.get('fbSync');
  if (fbSyncParam) {
    urlParams.delete('fbSync');
    const remainingSearch = urlParams.toString();
    const cleanUrl =
      window.location.origin +
      window.location.pathname +
      (remainingSearch ? `?${remainingSearch}` : '') +
      window.location.hash;
    window.history.replaceState({}, document.title, cleanUrl);
  }
} catch (e) {}

const getInitialState = (): {
  data: AppDataState;
  logo: string | null;
  supPass: string;
  appName: string;
  isDist: boolean;
  isPubConn: boolean;
  fbConfig: any;
} => {
  const currentSavedFbConfig = getFirebaseConfig();

  if (embeddedData) {
    return {
      data: {
        users: toArray<User>(embeddedData.users).length ? toArray<User>(embeddedData.users) : INITIAL_USERS,
        competitions: toArray<Competition>((embeddedData as any).competitions).map(normalizeCompetition),
      },
      logo: embeddedData.customLogo || null,
      supPass: embeddedData.supervisorPassword || '123',
      appName: embeddedData.appName || DEFAULT_APP_NAME,
      isDist: !!embeddedData.isDistributable,
      isPubConn: !!embeddedData.isPublishedConnected,
      fbConfig: currentSavedFbConfig,
    };
  }

  let savedData: Partial<AppDataState> = {};
  try {
    const raw = safeLocalStorage.getItem(APP_DATA_KEY) || safeLocalStorage.getItem('halaqaAppData');
    if (raw) savedData = JSON.parse(raw);
  } catch (e) {}

  let savedComp: Competition[] = [];
  try {
    const rawComp = safeLocalStorage.getItem('competitions');
    if (rawComp) savedComp = JSON.parse(rawComp);
  } catch (e) {}

  const initialComps = toArray<Competition>((savedData as any).competitions || savedComp).map(normalizeCompetition);

  return {
    data: {
      users: toArray<User>(savedData.users).length ? toArray<User>(savedData.users) : INITIAL_USERS,
      competitions: initialComps,
    },
    logo: safeLocalStorage.getItem(CUSTOM_LOGO_KEY) || null,
    supPass: safeLocalStorage.getItem(SUPERVISOR_PASSWORD_KEY) || '123',
    appName: safeLocalStorage.getItem(APP_NAME_KEY) || DEFAULT_APP_NAME,
    isDist: false,
    isPubConn: false,
    fbConfig: currentSavedFbConfig || null,
  };
};

const App: React.FC = () => {
  const initialState = useMemo(() => getInitialState(), []);

  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    try {
      const savedUser = safeLocalStorage.getItem(CURRENT_USER_KEY);
      const savedTimestamp = safeLocalStorage.getItem(SESSION_TIMESTAMP_KEY);

      if (savedUser && savedTimestamp) {
        const now = Date.now();
        const sessionStart = parseInt(savedTimestamp, 10);
        if (now - sessionStart < SESSION_TIMEOUT_MS) {
          return JSON.parse(savedUser);
        } else {
          safeLocalStorage.removeItem(CURRENT_USER_KEY);
          safeLocalStorage.removeItem(SESSION_TIMESTAMP_KEY);
        }
      }
      return null;
    } catch (e) {
      return null;
    }
  });

  const [data, setData] = useState<AppDataState>(initialState.data);
  const [activeCompetitionId, setActiveCompetitionIdState] = useState<string | null>(() => {
    const saved = safeLocalStorage.getItem('activeCompetitionId');
    if (saved) return saved;
    const comps = initialState.data.competitions || [];
    const active = comps.find(c => c.isActive);
    return active ? active.id : comps[0]?.id || null;
  });

  const setActiveCompetitionId = useCallback((id: string | null) => {
    setActiveCompetitionIdState(id);
    if (id) safeLocalStorage.setItem('activeCompetitionId', id);
    else safeLocalStorage.removeItem('activeCompetitionId');
  }, []);

  const [globalEvaluators, setGlobalEvaluatorsState] = useState<GlobalEvaluator[]>(() => {
    try {
      const raw = safeLocalStorage.getItem('competitionGlobalEvaluators');
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    const map = new Map<string, GlobalEvaluator>();
    const comps = initialState.data.competitions || [];
    comps.forEach(c => {
      (c.evaluators || []).forEach(e => {
        if (e.name && !map.has(e.name.trim().toLowerCase())) {
          map.set(e.name.trim().toLowerCase(), {
            id: e.id || Date.now() + Math.floor(Math.random() * 1000),
            name: e.name.trim(),
            pin: e.pin || '1234',
            createdAt: Date.now(),
          });
        }
      });
    });
    return Array.from(map.values());
  });

  const [customLogo, setCustomLogoState] = useState<string | null>(initialState.logo);
  const [supervisorPassword, setSupervisorPasswordState] = useState<string>(initialState.supPass);
  const [appName, setAppNameState] = useState<string>(initialState.appName);
  const [darkMode, setDarkMode] = useState<boolean>(() => safeLocalStorage.getItem(DARK_MODE_KEY) === 'true');
  const [showMobileInstallModal, setShowMobileInstallModal] = useState(false);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);

  const [isLoading] = useState(false);
  const [isLoadingFirebase, setIsLoadingFirebase] = useState<boolean>(
    () => (initialState.data.competitions || []).length === 0
  );
  const [liveViewParams, setLiveViewParams] = useState<LiveViewUrlParams | null>(() =>
    parseLiveViewParamsFromLocation()
  );
  const [attendanceCertParams, setAttendanceCertParams] =
    useState<AttendanceCertUrlParams | null>(() => parseAttendanceCertParamsFromLocation());

  useEffect(() => {
    const syncLiveParams = () => {
      setLiveViewParams(parseLiveViewParamsFromLocation());
      setAttendanceCertParams(parseAttendanceCertParamsFromLocation());
    };
    window.addEventListener('popstate', syncLiveParams);
    window.addEventListener('hashchange', syncLiveParams);
    return () => {
      window.removeEventListener('popstate', syncLiveParams);
      window.removeEventListener('hashchange', syncLiveParams);
    };
  }, []);

  // سلاسة النقر على خانات الكتابة:
  // النقر للمرة الأولى على الخانة يظلل النص المكتوب بالكامل للكتابة عليه مباشرة،
  // والنقر للمرة الثانية يزيل التظليل الكامل ويضع المؤشر في موضع النقر للتعديل الجزئي بسهولة.
  useEffect(() => {
    const isSelectableInput = (
      target: EventTarget | null
    ): target is HTMLInputElement | HTMLTextAreaElement => {
      if (!target || !(target instanceof HTMLElement)) return false;
      if (target instanceof HTMLTextAreaElement) {
        return !target.readOnly && !target.disabled;
      }
      if (target instanceof HTMLInputElement) {
        const nonTextTypes = new Set([
          'checkbox',
          'radio',
          'file',
          'button',
          'submit',
          'reset',
          'range',
          'color',
          'hidden',
          'image',
        ]);
        return !nonTextTypes.has(target.type) && !target.readOnly && !target.disabled;
      }
      return false;
    };

    const selectEntireField = (el: HTMLInputElement | HTMLTextAreaElement) => {
      if (!el.value) return;
      try {
        el.select();
      } catch {}
      requestAnimationFrame(() => {
        try {
          if (document.activeElement === el && el.dataset.selectOnFirstClick === '1') {
            el.select();
          }
        } catch {}
      });
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (!isSelectableInput(e.target)) return;
      const el = e.target;
      const isAlreadyFocused = document.activeElement === el;

      if (!isAlreadyFocused) {
        // النقرة الأولى على الخانة (لم تكن في حالة تركيز): نظلل النص بالكامل إن وُجد
        if (el.value && el.value.length > 0) {
          el.dataset.selectOnFirstClick = '1';
        } else {
          delete el.dataset.selectOnFirstClick;
        }
        el.dataset.hasUserClicked = '1';
      } else if (el.dataset.hasUserClicked !== '1') {
        // إذا كانت الخانة في حالة تركيز تلقائي (autoFocus) ولم ينقر عليها المستخدم بعد:
        // نفحص هل النص مظلل بالكامل حالياً؟ إذا كان مظللاً بالكامل، فإن هذه النقرة تضع المؤشر للتعديل؛
        // وإذا لم يكن مظللاً، نظلله بالكامل في هذه النقرة الأولى.
        let isAllSelected = false;
        try {
          if (
            typeof el.selectionStart === 'number' &&
            typeof el.selectionEnd === 'number' &&
            el.value.length > 0
          ) {
            isAllSelected =
              el.selectionStart === 0 && el.selectionEnd === el.value.length;
          }
        } catch {}

        el.dataset.hasUserClicked = '1';
        if (!isAllSelected && el.value && el.value.length > 0) {
          el.dataset.selectOnFirstClick = '1';
        } else {
          delete el.dataset.selectOnFirstClick;
        }
      } else {
        // النقرة الثانية (أو ما بعدها) على نفس الخانة: نترك المتصفح يضع المؤشر في مكان النقر ويلغي التظليل الكامل
        delete el.dataset.selectOnFirstClick;
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      if (!isSelectableInput(e.target)) return;
      const el = e.target;
      if (el.value && el.value.length > 0) {
        try {
          el.select();
        } catch {}
      }
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (!isSelectableInput(e.target)) return;
      const el = e.target;
      if (el.dataset.selectOnFirstClick === '1') {
        // منع المتصفح من إلغاء التظليل الكامل عند إفلات زر الفأرة في النقرة الأولى فقط
        e.preventDefault();
        selectEntireField(el);
        // نحذف العلامة بعد انتهاء النقرة الأولى حتى تعمل النقرة الثانية كوضع مؤشر عادي للتعديل
        setTimeout(() => {
          delete el.dataset.selectOnFirstClick;
        }, 0);
      }
    };

    const handleFocusOut = (e: FocusEvent) => {
      if (!isSelectableInput(e.target)) return;
      const el = e.target;
      delete el.dataset.selectOnFirstClick;
      delete el.dataset.hasUserClicked;
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('mouseup', handleMouseUp, true);
    document.addEventListener('focusout', handleFocusOut, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('mouseup', handleMouseUp, true);
      document.removeEventListener('focusout', handleFocusOut, true);
    };
  }, []);

  const [firebaseConnectionStatus, setFirebaseConnectionStatus] = useState<
    'connected' | 'connecting' | 'disconnected' | 'offline'
  >(() => {
    const issue = getCloudConnectionIssue();
    if (issue === 'offline') return 'offline';
    if (issue) return 'disconnected';
    return 'connecting';
  });
  const [cloudConnectionIssue, setCloudConnectionIssue] = useState<CloudConnectionIssue | null>(
    () => getCloudConnectionIssue()
  );
  const [activeSlotInfo, setActiveSlotInfo] = useState<ActiveFirebaseSlotInfo>(() =>
    getActiveFirebaseSlotInfo()
  );
  const [firebaseConfigState, setFirebaseConfigState] = useState<any>(() => getFirebaseConfig());
  const [isDistributable] = useState<boolean>(initialState.isDist);
  const [isPublishedConnected] = useState<boolean>(initialState.isPubConn);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [syncQueue, setSyncQueue] = useState<SyncTask[]>(() => {
    try {
      const savedQueue = safeLocalStorage.getItem(SYNC_QUEUE_KEY);
      const parsed: SyncTask[] = savedQueue ? JSON.parse(savedQueue) : [];
      // منع استرجاع أي مهمة قديمة للكتابة الكاملة على data/competitions من جلسة سابقة
      // حتى لا تمسح أو تستبدل بيانات المسابقات والمتسابقين الأحدث في السحابة عند فتح التطبيق
      return Array.isArray(parsed)
        ? parsed.filter(
            t =>
              t &&
              t.path !== 'data/competitions' &&
              t.path !== 'data' &&
              !String(t.path || '').startsWith('data/competitions/')
          )
        : [];
    } catch {
      return [];
    }
  });

  const isProcessingQueue = useRef(false);
  const autoRepairedDhahirahIdsRef = useRef<Set<string>>(new Set());

  const writeData = useCallback(
    async (path: string, value: any) => {
      if (path === 'data/globalEvaluators' || path === 'data/evaluators') {
        const evals = toArray<GlobalEvaluator>(value);
        setGlobalEvaluatorsState(evals);
        safeLocalStorage.setItem('competitionGlobalEvaluators', JSON.stringify(evals));
      }

      setData(prev => {
        const parts = path.split('/');
        if (parts[0] === 'data' && parts[1]) {
          const collection = parts[1] as keyof AppDataState;
          const idStr = parts[2];

          if (!idStr) {
            if (collection === 'competitions') {
              return { ...prev, competitions: toArray<Competition>(value).map(normalizeCompetition) };
            }
            return { ...prev, [collection]: toArray<any>(value) };
          }

          const currentList = [...(prev[collection] || [])];
          const itemId = isNaN(Number(idStr)) ? idStr : Number(idStr);

          if (value === null) {
            return { ...prev, [collection]: currentList.filter((item: any) => item && item.id !== itemId) };
          } else {
            const index = currentList.findIndex((item: any) => item && item.id === itemId);
            if (index > -1) currentList[index] = value;
            else currentList.push(value);
            return { ...prev, [collection]: currentList };
          }
        }
        return prev;
      });

      if (firebaseConfigState?.isAutoCloud && firebaseConfigState?.roomId) {
        const roomId = firebaseConfigState.roomId;
        try {
          const res = await fetch(`/api/realtime-sync/${encodeURIComponent(roomId)}/set`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path, value: sanitizeForFirebase(value) }),
          });
          if (!res.ok) throw new Error('Sync request failed');
        } catch {
          setSyncQueue(prev => [...prev.filter(t => t.path !== path), { path, value, timestamp: Date.now() }]);
        }
        return;
      }

      const db = getDb();
      if (db) {
        try {
          if (value === null) await db.ref(path).remove();
          else await db.ref(path).set(sanitizeForFirebase(value));
          setFirebaseConnectionStatus('connected');
        } catch (err: any) {
          const msg = String(err?.message || err || '');
          if (msg.includes('exceeds the maximum allowed size') || msg.includes('1048576')) {
            const id = Date.now() + Math.random();
            setToasts(prev => [
              ...prev,
              {
                id,
                type: 'error',
                message:
                  'تعذر الحفظ السحابي لتجاوز حجم بيانات المسابقات 1 ميجابايت. احذف المسابقات التجريبية الزائدة بعد حفظ نسخة احتياطية.',
              },
            ]);
            setTimeout(() => {
              setToasts(prev => prev.filter(t => t.id !== id));
            }, 6000);
          } else {
            setSyncQueue(prev => [...prev.filter(t => t.path !== path), { path, value, timestamp: Date.now() }]);
          }
        }
      } else if (firebaseConfigState && (firebaseConfigState.apiKey || firebaseConfigState.databaseURL)) {
        setSyncQueue(prev => [...prev.filter(t => t.path !== path), { path, value, timestamp: Date.now() }]);
      }
    },
    [firebaseConfigState]
  );

  const updateGlobalEvaluators = useCallback(
    (newList: GlobalEvaluator[]) => {
      setGlobalEvaluatorsState(newList);
      safeLocalStorage.setItem('competitionGlobalEvaluators', JSON.stringify(newList));
      writeData('data/globalEvaluators', newList);
    },
    [writeData]
  );

  useEffect(() => {
    if (!currentUser) return;
    const checkSessionInterval = setInterval(() => {
      const savedTimestamp = safeLocalStorage.getItem(SESSION_TIMESTAMP_KEY);
      if (savedTimestamp) {
        const now = Date.now();
        const sessionStart = parseInt(savedTimestamp, 10);
        if (now - sessionStart >= SESSION_TIMEOUT_MS) {
          handleLogout();
          showToast('انتهت الجلسة لمرور 24 ساعة، يرجى تسجيل الدخول مجدداً.', 'info');
        }
      }
    }, 60 * 1000);

    return () => clearInterval(checkSessionInterval);
  }, [currentUser]);

  useEffect(() => {
    const unsub = subscribeCloudConnectionIssue(issue => {
      setCloudConnectionIssue(issue);
      if (issue === 'offline') {
        setFirebaseConnectionStatus('offline');
        setIsLoadingFirebase(false);
      } else if (issue === 'quota' || issue === 'permission' || issue === 'error') {
        setFirebaseConnectionStatus('disconnected');
        setIsLoadingFirebase(false);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const unsub = subscribeActiveFirebaseSlotInfo(info => {
      setActiveSlotInfo(info);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (firebaseConnectionStatus === 'connected') {
      void flushPendingEvaluationsToCloud().catch(() => {});
    }
  }, [firebaseConnectionStatus]);

  useEffect(() => {
    const isValidFb =
      firebaseConfigState &&
      (firebaseConfigState.apiKey || firebaseConfigState.databaseURL || firebaseConfigState.roomId);

    if (isValidFb) {
      if (firebaseConfigState.isAutoCloud && firebaseConfigState.roomId) {
        setFirebaseConnectionStatus('connecting');
      } else if (initFirebase(firebaseConfigState)) {
        const issue = getCloudConnectionIssue();
        if (issue === 'offline') {
          setFirebaseConnectionStatus('offline');
        } else if (issue) {
          setFirebaseConnectionStatus('disconnected');
        } else {
          setFirebaseConnectionStatus(prev => (prev === 'connected' ? 'connected' : 'connecting'));
        }
      } else {
        setFirebaseConnectionStatus('disconnected');
        setIsLoadingFirebase(false);
      }
    } else {
      setFirebaseConnectionStatus('disconnected');
      setIsLoadingFirebase(false);
    }
  }, [firebaseConfigState]);

  const showToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4000);
  }, []);

  useEffect(() => {
    try {
      // عدم تخزين مهام الكتابة الكاملة للمسابقات في التخزين المحلي لمنع الاستبدال المتأخر للبيانات السحابية
      const safeToPersist = syncQueue.filter(
        t =>
          t &&
          t.path !== 'data/competitions' &&
          t.path !== 'data' &&
          !String(t.path || '').startsWith('data/competitions/')
      );
      safeLocalStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(safeToPersist));
    } catch (e) {}
  }, [syncQueue]);

  useEffect(() => {
    if (firebaseConnectionStatus === 'connected' && syncQueue.length > 0 && !isProcessingQueue.current) {
      isProcessingQueue.current = true;
      const processQueue = async () => {
        const currentQueue = [...syncQueue];

        if (firebaseConfigState?.isAutoCloud && firebaseConfigState?.roomId) {
          const roomId = firebaseConfigState.roomId;
          const remainingTasks: SyncTask[] = [];
          for (const task of currentQueue) {
            try {
              const res = await fetch(`/api/realtime-sync/${encodeURIComponent(roomId)}/set`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ path: task.path, value: sanitizeForFirebase(task.value) }),
              });
              if (!res.ok) remainingTasks.push(task);
            } catch {
              remainingTasks.push(task);
            }
          }
          setSyncQueue(remainingTasks);
          isProcessingQueue.current = false;
          return;
        }

        const db = getDb();
        if (!db) {
          isProcessingQueue.current = false;
          return;
        }

        // الانتظار حتى تكتمل القراءة السحابية الأولى قبل تنفيذ أي مهمة في الطابور
        if (
          typeof db.hasInitialCloudCompetitions === 'function' &&
          !db.hasInitialCloudCompetitions()
        ) {
          isProcessingQueue.current = false;
          return;
        }

        const remainingTasks: SyncTask[] = [];
        for (const task of currentQueue) {
          try {
            if (
              (task.path === 'data/competitions' || task.path === 'data') &&
              typeof db.getLastCompUpdatedAt === 'function' &&
              db.getLastCompUpdatedAt() >= Number(task.timestamp || 0)
            ) {
              // تخطي أي مهمة قديمة مخزنة محلياً حتى لا تمسح مسابقات أحدث موجودة في السحابة
              continue;
            }
            if (task.value === null) {
              await db.ref(task.path).remove();
            } else {
              await db.ref(task.path).set(sanitizeForFirebase(task.value));
            }
          } catch (err) {
            remainingTasks.push(task);
          }
        }
        setSyncQueue(remainingTasks);
        isProcessingQueue.current = false;
      };
      processQueue();
    }
  }, [firebaseConnectionStatus, syncQueue, firebaseConfigState]);

  useEffect(() => {
    const isAutoCloud = Boolean(firebaseConfigState?.isAutoCloud && firebaseConfigState?.roomId);
    const hasCustomFb = Boolean(firebaseConfigState && (firebaseConfigState.apiKey || firebaseConfigState.databaseURL));

    if (!isAutoCloud && !hasCustomFb) {
      setFirebaseConnectionStatus('disconnected');
      setIsLoadingFirebase(false);
      return;
    }

    // الوضع السحابي الفوري التلقائي بضغطة زر لكل مشرف (Auto-Cloud SSE)
    if (isAutoCloud) {
      const roomId = firebaseConfigState.roomId;
      let es: EventSource | null = null;
      let isMounted = true;

      const applyRoomPayload = (payload: any) => {
        if (!isMounted || !payload) return;
        const d = payload.data || {};
        const cfg = payload.config || {};

        if (d.competitions !== undefined) {
          const incomingComps = toArray<Competition>(d.competitions).map(normalizeCompetition);
          setData(prev => ({ ...prev, competitions: incomingComps }));
          setActiveCompetitionIdState(prevId => {
            if (prevId && incomingComps.some(c => c.id === prevId)) return prevId;
            const active = incomingComps.find(c => c.isActive);
            return active ? active.id : incomingComps[0]?.id || null;
          });
        }
        if (d.users !== undefined) {
          const incomingUsers = toArray<User>(d.users);
          if (incomingUsers.length > 0) {
            setData(prev => ({ ...prev, users: incomingUsers }));
          }
        }
        if (cfg.appName) setAppNameState(cfg.appName);
        if (cfg.customLogo !== undefined) setCustomLogoState(cfg.customLogo);
        if (cfg.supervisorPassword) setSupervisorPasswordState(cfg.supervisorPassword);
      };

      setFirebaseConnectionStatus('connecting');
      fetch(`/api/realtime-sync/${encodeURIComponent(roomId)}`)
        .then(r => r.json())
        .then(payload => {
          if (!isMounted) return;
          applyRoomPayload(payload);
          setFirebaseConnectionStatus('connected');
          setIsLoadingFirebase(false);
        })
        .catch(() => {
          if (!isMounted) return;
          setIsLoadingFirebase(false);
        });

      try {
        es = new EventSource(`/api/realtime-sync/${encodeURIComponent(roomId)}/stream`);
        es.onopen = () => {
          if (isMounted) {
            setFirebaseConnectionStatus('connected');
            setIsLoadingFirebase(false);
          }
        };
        es.onmessage = ev => {
          try {
            const parsed = JSON.parse(ev.data);
            applyRoomPayload(parsed);
          } catch {}
        };
        es.onerror = () => {
          if (isMounted) {
            setFirebaseConnectionStatus(navigator.onLine ? 'connecting' : 'offline');
          }
        };
      } catch {}

      return () => {
        isMounted = false;
        if (es) es.close();
      };
    }

    const db = getDb();
    if (!db) {
      if (!initFirebase(firebaseConfigState)) {
        setFirebaseConnectionStatus('disconnected');
        setIsLoadingFirebase(false);
        return;
      }
    }

    const activeDb = getDb();
    if (!activeDb) {
      setIsLoadingFirebase(false);
      return;
    }

    const connectedRef = activeDb.ref('.info/connected');
    const dataRef = activeDb.ref('data');
    const configRef = activeDb.ref('config');

    const loadingTimeout = setTimeout(() => {
      setIsLoadingFirebase(false);
    }, 8000);

    const onConnectedChange = (snap: any) => {
      const isOnline = snap.val() === true;
      const issue = getCloudConnectionIssue();
      if (isOnline && !issue) {
        setFirebaseConnectionStatus('connected');
      } else if (issue === 'offline' || !navigator.onLine) {
        setFirebaseConnectionStatus('offline');
      } else if (issue) {
        setFirebaseConnectionStatus('disconnected');
      } else {
        setFirebaseConnectionStatus('connecting');
      }
    };

    connectedRef.on('value', onConnectedChange);

    const handleSnapshotValue = (key: keyof AppDataState, val: any) => {
      const incomingList = toArray<any>(val);
      setData(prev => {
        if (key === 'users' && incomingList.length === 0) {
          return { ...prev, users: INITIAL_USERS };
        }
        if (key === 'competitions') {
          if (
            incomingList.some(
              rawComp =>
                Boolean((rawComp as any)?._isIncompleteStub) ||
                Boolean(
                  (rawComp as any)?._storedInSeparateDoc &&
                    (!Array.isArray((rawComp as any)?.participants) ||
                      (rawComp as any).participants.length === 0)
                )
            )
          ) {
            // تجاهل المسودات غير المكتملة وانتظار قراءة المستند الكامل للمسابقة
            return prev;
          }
          const repairCandidates = incomingList.filter(
            rawComp =>
              rawComp &&
              !(rawComp as any)._isIncompleteStub &&
              !(rawComp as any)._storedInSeparateDoc &&
              Array.isArray(rawComp.participants) &&
              rawComp.participants.length >= 50 &&
              !autoRepairedDhahirahIdsRef.current.has(String(rawComp.id)) &&
              needsOfficialDhahirahCloudRepair(rawComp)
          );
          const normalizedComps = incomingList.map(normalizeCompetition);
          if (repairCandidates.length > 0) {
            repairCandidates.forEach(c => autoRepairedDhahirahIdsRef.current.add(String(c.id)));
            persistCompetitionsDirectlyToCloud(normalizedComps).catch(() => {});
          }
          setActiveCompetitionIdState(prevId => {
            if (prevId && normalizedComps.some(c => c.id === prevId)) return prevId;
            const active = normalizedComps.find(c => c.isActive);
            return active ? active.id : normalizedComps[0]?.id || null;
          });
          return { ...prev, competitions: normalizedComps };
        }
        return { ...prev, [key]: incomingList };
      });
    };

    const keys: (keyof AppDataState)[] = ['users', 'competitions'];

    const evalRef = activeDb.ref('data/globalEvaluators');
    const onEvaluatorsValue = (snap: any) => {
      if (snap.exists()) {
        const evals = toArray<GlobalEvaluator>(snap.val());
        setGlobalEvaluatorsState(evals);
        safeLocalStorage.setItem('competitionGlobalEvaluators', JSON.stringify(evals));
      }
    };
    evalRef.on('value', onEvaluatorsValue);

    dataRef.once('value', async snap => {
      const fullVal = snap.exists() ? snap.val() : null;
      const cloudComps =
        fullVal && typeof fullVal === 'object' ? toArray<any>(fullVal.competitions) : [];
      const cloudHasCompetitions = cloudComps.length > 0;

      if (snap.exists() && fullVal && typeof fullVal === 'object') {
        if (fullVal.users !== undefined) handleSnapshotValue('users', fullVal.users);
        if (cloudHasCompetitions) handleSnapshotValue('competitions', cloudComps);
        if (fullVal.globalEvaluators) {
          onEvaluatorsValue({ exists: () => true, val: () => fullVal.globalEvaluators });
        }
        if (!getCloudConnectionIssue()) {
          setFirebaseConnectionStatus('connected');
        }
      }

      // السحابة هي المرجع الوحيد المعتمد: لا نقوم بسحب أي نسخ احتياطية أو بيانات من الهاتف إلى السحابة تلقائياً،
      // ولا ننشئ بيانات تجريبية تلقائياً. الاستعادة تتم حصرياً عبر زر "استيراد نسخة احتياطية" من طرف المشرف.
      const cloudDocExists =
        typeof activeDb.getCloudCompetitionsDocExists === 'function'
          ? activeDb.getCloudCompetitionsDocExists()
          : null;
      const confirmedCloudEmpty =
        cloudDocExists === false || (cloudDocExists === true && !cloudHasCompetitions);
      if (confirmedCloudEmpty && !cloudHasCompetitions) {
        handleSnapshotValue('competitions', []);
      }

      setIsLoadingFirebase(false);
      clearTimeout(loadingTimeout);
    });

    configRef.once('value', snap => {
      if (snap.exists()) {
        const cfg = snap.val();
        if (cfg) {
          if (cfg.appName) setAppNameState(cfg.appName);
          if (cfg.customLogo !== undefined) setCustomLogoState(cfg.customLogo);
          if (cfg.supervisorPassword) setSupervisorPasswordState(cfg.supervisorPassword);
        }
      }
    });

    keys.forEach(key => {
      activeDb.ref(`data/${key}`).on('value', snap => {
        if (snap.exists()) {
          handleSnapshotValue(key, snap.val());
          setIsLoadingFirebase(false);
          setFirebaseConnectionStatus('connected');
        }
      });
    });

    const onConfigValue = (snap: any) => {
      if (snap.exists()) {
        const cfg = snap.val();
        if (cfg.appName) setAppNameState(cfg.appName);
        if (cfg.customLogo !== undefined) setCustomLogoState(cfg.customLogo);
        if (cfg.supervisorPassword) setSupervisorPasswordState(cfg.supervisorPassword);
      }
    };
    configRef.on('value', onConfigValue);

    return () => {
      clearTimeout(loadingTimeout);
      connectedRef.off('value', onConnectedChange);
      keys.forEach(key => activeDb.ref(`data/${key}`).off());
      evalRef.off('value', onEvaluatorsValue);
      configRef.off('value', onConfigValue);
    };
  }, [firebaseConfigState]);

  useEffect(() => {
    try {
      safeLocalStorage.setItem(APP_DATA_KEY, JSON.stringify(data));
      safeLocalStorage.setItem('competitions', JSON.stringify(data.competitions || []));
      if (customLogo) safeLocalStorage.setItem(CUSTOM_LOGO_KEY, customLogo);
      else safeLocalStorage.removeItem(CUSTOM_LOGO_KEY);
      safeLocalStorage.setItem(SUPERVISOR_PASSWORD_KEY, supervisorPassword);
      safeLocalStorage.setItem(APP_NAME_KEY, appName);
    } catch (e) {}
  }, [data, customLogo, supervisorPassword, appName]);

  useEffect(() => {
    if (darkMode) document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
    safeLocalStorage.setItem(DARK_MODE_KEY, String(darkMode));
  }, [darkMode]);

  useEffect(() => {
    document.title = appName || DEFAULT_APP_NAME;
    const iconHref = customLogo || DEFAULT_FAVICON_URL;
    const favicons = document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]');
    favicons.forEach(el => {
      (el as HTMLLinkElement).href = iconHref;
    });
    const appleIcons = document.querySelectorAll('link[rel="apple-touch-icon"]');
    appleIcons.forEach(el => {
      (el as HTMLLinkElement).href = customLogo || '/icon-180.png';
    });
  }, [appName, customLogo]);

  const handleLogout = useCallback(() => {
    setCurrentUser(null);
    safeLocalStorage.removeItem(CURRENT_USER_KEY);
    safeLocalStorage.removeItem(SESSION_TIMESTAMP_KEY);
  }, []);

  const initiateLogoutCheck = useCallback(() => {
    handleLogout();
  }, [handleLogout]);

  const handleLogin = (user: User, rememberMe: boolean = true) => {
    if (!user) return;
    setCurrentUser(user);
    if (rememberMe) {
      safeLocalStorage.setItem(CURRENT_USER_KEY, JSON.stringify(user));
      safeLocalStorage.setItem(SESSION_TIMESTAMP_KEY, Date.now().toString());
    } else {
      safeLocalStorage.removeItem(CURRENT_USER_KEY);
      safeLocalStorage.removeItem(SESSION_TIMESTAMP_KEY);
    }
  };

  const handleImportFullBackup = useCallback(
    async (
      d: FullBackupData,
      options?: { pendingEvalStrategy?: 'keep_newer' | 'keep_all' | 'clear_all' }
    ): Promise<{
      ok: boolean;
      syncedToCloud: boolean;
      error?: string;
      clearedPendingCount?: number;
    }> => {
      if (!d || !Array.isArray(d.competitions)) {
        return {
          ok: false,
          syncedToCloud: false,
          error: 'بيانات النسخة الاحتياطية غير صالحة أو لا تحتوي على قائمة مسابقات صحيحة.',
        };
      }

      const seenCompIds = new Set<string>();
      const normalizedComps = d.competitions
        .filter(c => c && typeof c === 'object')
        .map((raw, idx) => {
          const normalized = normalizeCompetition(raw);
          let safeId = String(normalized.id || `comp_${Date.now()}_${idx}`);
          while (seenCompIds.has(safeId)) {
            safeId = `${safeId}_${idx + 1}`;
          }
          seenCompIds.add(safeId);
          return { ...normalized, id: safeId };
        });

      const usersList = Array.isArray(d.users) && d.users.length > 0 ? d.users : INITIAL_USERS;
      const evaluatorsList = Array.isArray(d.globalEvaluators) ? d.globalEvaluators : [];
      const strategy = options?.pendingEvalStrategy || 'keep_newer';

      let clearedPendingCount = 0;
      if (strategy === 'clear_all') {
        clearedPendingCount = clearPendingCloudEvaluations();
      } else if (strategy === 'keep_newer') {
        const exportedTs = d.exportedAt ? new Date(d.exportedAt).getTime() : 0;
        if (Number.isFinite(exportedTs) && exportedTs > 0) {
          clearedPendingCount = clearPendingCloudEvaluations({ keepNewerThanMs: exportedTs });
        }
      }

      // 1. حفظ المسابقات بشكل ذرّي وموثوق أولاً بدون كتابة مزدوجة متعارضة
      let syncedToCloud = false;
      let cloudError: string | undefined;

      const persistRes = await persistCompetitionsDirectlyToCloud(normalizedComps, {
        authoritativeReplace: true,
        allowEvaluationDeletion: true,
      });

      if (persistRes.ok) {
        syncedToCloud = true;
      } else {
        cloudError = persistRes.error || 'تعذر حفظ بيانات المسابقات في السحابة حالياً.';
      }

      // 2. حفظ المستخدمين والمقيمين العامين والإعدادات بالتسلسل بعد المسابقات
      const db = getDb();
      if (db && persistRes.ok) {
        try {
          await db.ref('data/users').set(sanitizeForFirebase(usersList));
          await db.ref('data/globalEvaluators').set(sanitizeForFirebase(evaluatorsList));
          await db.ref('config').set(
            sanitizeForFirebase({
              appName: d.appName || DEFAULT_APP_NAME,
              customLogo: d.customLogo ?? null,
              supervisorPassword: d.supervisorPassword || '123',
            })
          );
        } catch (err: any) {
          syncedToCloud = false;
          cloudError =
            String(err?.message || err || '') ||
            'تم حفظ المسابقات لكن تعذر حفظ بعض الإعدادات أو المستخدمين في السحابة.';
        }
      }

      if (!persistRes.ok) {
        return {
          ok: false,
          syncedToCloud: false,
          error: cloudError,
          clearedPendingCount,
        };
      }

      // 3. تحديث حالة الواجهة بعد تأكيد نجاح الحفظ السحابي
      setData({
        users: usersList,
        competitions: normalizedComps,
      });
      setGlobalEvaluatorsState(evaluatorsList);
      safeLocalStorage.setItem('competitionGlobalEvaluators', JSON.stringify(evaluatorsList));

      if (d.activeCompetitionId !== undefined) {
        const matched = normalizedComps.find(c => String(c.id) === String(d.activeCompetitionId));
        if (matched) {
          setActiveCompetitionId(matched.id);
        } else if (normalizedComps[0]) {
          setActiveCompetitionId(normalizedComps[0].id);
        } else {
          setActiveCompetitionId(null);
        }
      } else if (normalizedComps[0]) {
        setActiveCompetitionId(normalizedComps[0].id);
      }
      if (d.setupPdfColumns && typeof d.setupPdfColumns === 'object') {
        try {
          safeLocalStorage.setItem(
            'competitionSetupPdfVisibleColumns_v1',
            JSON.stringify(d.setupPdfColumns)
          );
        } catch {
          // ignore storage error
        }
      }
      if (typeof d.darkMode === 'boolean') {
        setDarkMode(d.darkMode);
      }
      if (d.appName) setAppNameState(d.appName);
      if (d.customLogo !== undefined) setCustomLogoState(d.customLogo);
      if (d.supervisorPassword) setSupervisorPasswordState(d.supervisorPassword);

      return {
        ok: syncedToCloud,
        syncedToCloud,
        error: cloudError,
        clearedPendingCount,
      };
    },
    [setActiveCompetitionId]
  );

  const setAppName = useCallback(
    (n: string) => {
      setAppNameState(n);
      writeData('config/appName', n);
    },
    [writeData]
  );

  const setCustomLogo = useCallback(
    (l: string | null) => {
      setCustomLogoState(l);
      writeData('config/customLogo', l);
    },
    [writeData]
  );

  const setSupervisorPassword = useCallback(
    (p: string) => {
      setSupervisorPasswordState(p);
      if (safeLocalStorage.getItem(REMEMBER_ME_PREFERENCE_KEY) !== 'false' && safeLocalStorage.getItem(REMEMBERED_LOGIN_PASSWORD_KEY)) {
        safeLocalStorage.setItem(REMEMBERED_LOGIN_PASSWORD_KEY, p);
      }
      writeData('config/supervisorPassword', p);
    },
    [writeData]
  );

  const toggleDarkMode = useCallback(() => setDarkMode(prev => !prev), []);

  const disconnectFirebaseDatabase = useCallback(() => {
    disconnectFirebase();
    setFirebaseConfigState(null);
    try {
      safeLocalStorage.removeItem(SYNC_QUEUE_KEY);
    } catch (e) {}
    setSyncQueue([]);
    setFirebaseConnectionStatus('disconnected');
    showToast('تم إيقاف المزامنة السحابية. التطبيق يعمل الآن محلياً ومستقلاً.', 'success');
  }, [showToast]);

  const deleteAllData = useCallback(async () => {
    const existingComps = data.competitions || [];
    for (const comp of existingComps) {
      const res = await archiveDeletedCompetitionToCloud(comp, 'مسح جميع بيانات المسابقات', {
        downloadToDevice: true,
      });
      if (!res.ok) {
        const errText =
          'تعذر حفظ النسخة الاحتياطية الإلزامية على الجهاز قبل المسح. يرجى التحقق من مساحة التخزين في المتصفح وإعادة المحاولة.';
        showToast(errText, 'error');
        throw new Error(errText);
      }
    }

    const supervisor = (data.users || []).find(u => u.role === UserRole.SUPERVISOR) || INITIAL_USERS[0];
    setData({
      users: [supervisor],
      competitions: [],
    });
    writeData('data/users', [supervisor]);
    writeData('data/competitions', null);
    writeData('config', {
      appName: DEFAULT_APP_NAME,
      supervisorPassword: '123',
      customLogo: null,
    });
    showToast(
      existingComps.length > 0
        ? `تم حفظ وتنزيل نسخة احتياطية إلزامية على جهازك لـ (${existingComps.length}) مسابقة ومسح البيانات بنجاح`
        : 'تم مسح جميع بيانات المسابقات وإعادة ضبط المصنع بنجاح',
      'success'
    );
  }, [data.users, data.competitions, writeData, showToast]);

  const updateCompetitions = useCallback(
    (newCompetitions: Competition[]) => {
      const normalized = (newCompetitions || []).map(normalizeCompetition);
      writeData('data/competitions', normalized);
    },
    [writeData]
  );

  const setCompetitionsLocally = useCallback((newCompetitions: Competition[]) => {
    const normalized = (newCompetitions || []).map(normalizeCompetition);
    setData(prev => ({ ...prev, competitions: normalized }));
  }, []);

  const [isSyncingLiveDash, setIsSyncingLiveDash] = useState(false);

  const handleSyncLiveDashboard = useCallback(async () => {
    if (!liveViewParams?.competitionId || isSyncingLiveDash) return;
    setIsSyncingLiveDash(true);
    try {
      const res = await recoverCloudEvaluationsFromFirestore(
        liveViewParams.competitionId,
        { healCloudIfRecovered: false }
      );
      if (res.ok) {
        if (res.competitions && res.competitions.length > 0) {
          setCompetitionsLocally(res.competitions);
        }
        showToast(
          `تم تحديث بيانات الداشبورد (${res.totalEvaluations} تقييم).`,
          'success'
        );
      } else {
        showToast(res.error || 'تعذر جلب التحديثات من السحابة حالياً.', 'error');
      }
    } finally {
      setIsSyncingLiveDash(false);
    }
  }, [liveViewParams?.competitionId, isSyncingLiveDash, setCompetitionsLocally, showToast]);

  const contextValue = useMemo(
    () => ({
      users: data.users || [],
      competitions: [...(data.competitions || [])]
        .map(normalizeCompetition)
        .sort((a, b) => {
          const numA = Number(a.id) || 0;
          const numB = Number(b.id) || 0;
          if (numB !== numA) return numB - numA;
          return 0;
        }),
      updateCompetitions,
      setCompetitionsLocally,
      globalEvaluators,
      updateGlobalEvaluators,
      activeCompetitionId,
      setActiveCompetitionId,
      isSyncing: isLoadingFirebase,
      theme: (darkMode ? 'dark' : 'light') as 'light' | 'dark',
      toggleTheme: toggleDarkMode,
      deleteAllData,
      customLogo,
      setCustomLogo,
      importFullBackup: handleImportFullBackup,
      supervisorPassword,
      setSupervisorPassword,
      logout: handleLogout,
      initiateLogoutCheck,
      isLoading,
      isLoadingFirebase,
      appName,
      setAppName,
      darkMode,
      toggleDarkMode,
      firebaseConnectionStatus,
      cloudConnectionIssue,
      activeSlotInfo,
      firebaseConfig: firebaseConfigState,
      setFirebaseConfig: setFirebaseConfigState,
      isDistributable,
      isPublishedConnected,
      currentUser,
      showToast,
      disconnectFirebaseDatabase,
    }),
    [
      data,
      globalEvaluators,
      updateGlobalEvaluators,
      activeCompetitionId,
      setActiveCompetitionId,
      updateCompetitions,
      setCompetitionsLocally,
      deleteAllData,
      customLogo,
      setCustomLogo,
      handleImportFullBackup,
      supervisorPassword,
      setSupervisorPassword,
      handleLogout,
      initiateLogoutCheck,
      isLoading,
      isLoadingFirebase,
      appName,
      setAppName,
      darkMode,
      toggleDarkMode,
      firebaseConnectionStatus,
      cloudConnectionIssue,
      activeSlotInfo,
      firebaseConfigState,
      isDistributable,
      isPublishedConnected,
      currentUser,
      showToast,
      disconnectFirebaseDatabase,
    ]
  );

  return (
    <AppContext.Provider value={contextValue}>
      <div
        className={`min-h-screen min-h-[100dvh] w-full max-w-[100vw] overflow-x-hidden flex-1 transition-colors duration-300 flex flex-col ${
          darkMode ? 'bg-[#070E1C] text-white' : 'bg-[#FAF8F5] text-slate-900'
        }`}
      >
        {/* حاوية رسائل التنبيه المتوافقة مع شاشات الهواتف */}
        <div className="fixed top-3 sm:top-6 left-1/2 -translate-x-1/2 z-[10001] flex flex-col gap-2.5 w-[92vw] max-w-sm px-2 pointer-events-none">
          {toasts.map(toast => (
            <div
              key={toast.id}
              className={`pointer-events-auto p-3 sm:p-4 rounded-2xl shadow-2xl text-center text-xs sm:text-sm font-extrabold text-white animate-fade-in border-b-4 ${
                toast.type === 'success'
                  ? 'bg-green-600 border-green-800'
                  : toast.type === 'error'
                  ? 'bg-red-600 border-red-800'
                  : 'bg-blue-600 border-blue-800'
              }`}
            >
              {toast.message}
            </div>
          ))}
        </div>

        {liveViewParams ? (
          <LiveExecutiveDashboard
            competitionId={liveViewParams.competitionId}
            token={liveViewParams.token}
            competitions={contextValue.competitions}
            isLoadingFirebase={isLoadingFirebase}
            firebaseConnectionStatus={firebaseConnectionStatus}
            darkMode={darkMode}
            onToggleDarkMode={toggleDarkMode}
            onViewerSlotBlocked={blocked => setDashboardViewerSlotPaused(blocked)}
            onSyncData={handleSyncLiveDashboard}
            isSyncingData={isSyncingLiveDash}
          />
        ) : attendanceCertParams ? (
          <AttendanceCertificatePublicPage
            competitionId={attendanceCertParams.competitionId}
            certToken={attendanceCertParams.certToken}
            competitions={contextValue.competitions}
            isLoadingFirebase={isLoadingFirebase}
            darkMode={darkMode}
            onToggleDarkMode={toggleDarkMode}
            showToast={showToast}
          />
        ) : (
          (() => {
            const isEvaluatorUser = Boolean(
              currentUser &&
                (currentUser.role === UserRole.COMPETITION_EVALUATOR ||
                  (currentUser.role as string) === 'evaluator' ||
                  Boolean((currentUser as any).competitionId))
            );

            return (
              <>
                {!currentUser ? (
                  <LoginScreen onLogin={handleLogin} />
                ) : isEvaluatorUser ? (
                  <EvaluatorDashboard evaluatorUser={currentUser} onLogout={initiateLogoutCheck} />
                ) : (
                  <>
                    <Header />
                    <main className="px-2 sm:px-6 lg:px-8 py-3 sm:py-6 flex-1 pb-12 w-full max-w-full overflow-x-hidden">
                      <SupervisorDashboard />
                    </main>
                  </>
                )}
              </>
            );
          })()
        )}
        {showMobileInstallModal && <MobileInstallModal onClose={() => setShowMobileInstallModal(false)} />}
        {showChangePasswordModal && (
          <ChangePasswordModal
            onClose={() => setShowChangePasswordModal(false)}
            supervisorPassword={supervisorPassword}
            setSupervisorPassword={p => {
              setSupervisorPasswordState(p);
              writeData('config/supervisorPassword', p);
            }}
          />
        )}
      </div>
    </AppContext.Provider>
  );
};

export default App;
