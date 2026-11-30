export enum UserRole {
  SUPERVISOR = "supervisor",
  COMPETITION_EVALUATOR = "competition_evaluator",
}

export interface User {
  id: number;
  name: string;
  role: UserRole;
  competitionId?: string;
  updatedAt?: number;
}

export type ErrorCategoryColorKey =
  | 'rose'
  | 'teal'
  | 'amber'
  | 'purple'
  | 'blue'
  | 'emerald'
  | 'indigo'
  | 'orange';

export interface CompetitionErrorCategory {
  id: string;
  name: string;
  color: ErrorCategoryColorKey;
}

export interface CompetitionErrorType {
  id: number;
  name: string;
  deduction: number;
  category?: string;
  color?: ErrorCategoryColorKey;
}

export interface CompetitionCommittee {
  id: number;
  name: string;
  evaluatorIds: number[];
}

export interface CompetitionLevel {
  id: number;
  name: string;
  juzsOrSurahs: string;
  juzCount?: number;
  isConsecutiveJuzs?: boolean;
  isUnspecifiedJuzs?: boolean;
  segmentsCount: number;
  linesPerSegment: number;
  errors: CompetitionErrorType[];
  errorCategories?: CompetitionErrorCategory[];
  maxScore: number;
  committees?: CompetitionCommittee[];
  headEvaluatorId?: number;
}

export interface CompetitionEvaluator {
  id: number;
  name: string;
  pin?: string;
  levelIds: number[];
  allowedEditLevelIds?: number[];
}

export interface GlobalEvaluator {
  id: number;
  name: string;
  pin: string;
  notes?: string;
  createdAt?: number;
}

export interface CompetitionParticipant {
  id: number;
  name: string;
  levelId: number;
  committeeId?: number;
  juzsOrSurahs?: string;
  isUnmemorized?: boolean;
  passageSeed?: number;
  requestNumber?: string;
  civilId?: string;
  phone?: string;
  gender?: string;
  wilayat?: string;
  registrationDate?: string;
}

export interface CompetitionSegmentEvaluation {
  segmentNumber: number;
  errorsCount: Record<string, number>; // errorId -> count
  score: number;
  passageDescription?: string;
  isUnmemorized?: boolean;
}

export interface CompetitionEvaluation {
  id: number;
  participantId: number;
  evaluatorId: number;
  evaluatorName?: string;
  levelId: number;
  segments: CompetitionSegmentEvaluation[];
  totalScore: number;
  timestamp: number;
  notes?: string;
  isUnmemorized?: boolean;
}

export type PassageSelectionMode = 'random' | 'international' | 'manual';

export type PassageDifficultyTier = 'hard' | 'medium' | 'easy';

export interface ManualPassageRange {
  id: string;
  juzNumber: number;
  startSurahId: number;
  startAyah: number;
  endSurahId: number;
  endAyah: number;
  notes?: string;
}

export interface CompetitionLiveShareConfig {
  enabled: boolean;
  token: string;
  showTopPerformers: boolean;
  topPerformersCount?: number;
  customSubtitle?: string;
  cameraLinkEnabled?: boolean;
  cameraToken?: string;
  updatedAt?: number;
}

export type EvaluatorPasswordMode = 'shared' | 'individual';

export interface Competition {
  id: string;
  name: string;
  seasonText?: string;
  levels: CompetitionLevel[];
  errors?: CompetitionErrorType[];
  errorCategories?: CompetitionErrorCategory[];
  evaluators: CompetitionEvaluator[];
  participants: CompetitionParticipant[];
  evaluations: CompetitionEvaluation[];
  isActive: boolean;
  evaluatorPasswordMode?: EvaluatorPasswordMode;
  sharedEvaluatorPassword?: string;
  passageMode?: PassageSelectionMode;
  previewLinesPerSegment?: number;
  manualPassages?: ManualPassageRange[];
  liveShare?: CompetitionLiveShareConfig;
}

export interface FullBackupData {
  version?: string;
  exportedAt?: string;
  competitions?: Competition[];
  users?: User[];
  globalEvaluators?: GlobalEvaluator[];
  customLogo: string | null;
  supervisorPassword?: string;
  appName?: string;
  activeCompetitionId?: string | null;
  setupPdfColumns?: Record<string, any>;
  darkMode?: boolean;
  backupSummary?: Record<string, any>;
  firebaseConfig?: any;
  configUpdatedAt?: number;
  isDistributable?: boolean;
  isPublishedConnected?: boolean;
}

export interface DeletedCompetitionBackupMeta {
  backupId: string;
  competitionId: string;
  competitionName: string;
  seasonText?: string;
  deletedAt: number;
  deletedAtIso: string;
  reason?: string;
  levelsCount: number;
  committeesCount: number;
  evaluatorsCount: number;
  participantsCount: number;
  evaluationsCount: number;
  source?: 'cloud' | 'local';
}

