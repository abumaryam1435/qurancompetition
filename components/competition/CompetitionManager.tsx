import React, { useState, useContext, useRef, useEffect } from 'react';
import { AppContext } from '../../App';
import {
  Competition,
  CompetitionLevel,
  CompetitionCommittee,
  CompetitionEvaluator,
  CompetitionParticipant,
  CompetitionErrorCategory,
  CompetitionErrorType,
  CompetitionRound,
  ErrorCategoryColorKey,
  EvaluatorPasswordMode,
} from '../../types';
import {
  Plus,
  Trash2,
  Award,
  Users,
  FileText,
  Settings,
  UserCheck,
  ChevronRight,
  ChevronDown,
  Save,
  Upload,
  Download,
  Sliders,
  Check,
  UserPlus,
  FileSpreadsheet,
  Copy,
  BookOpen,
  Edit,
  KeyRound,
  AlertTriangle,
  Sparkles,
  BarChart3,
  Printer,
  Trophy,
  Medal,
  ShieldCheck,
  Filter,
  ArrowUpDown,
  Search,
  RefreshCw,
  FileCheck,
  Lock,
  Unlock,
  Columns3,
  Eye,
  EyeOff,
  X,
  Monitor,
  Crown,
  History,
  ClipboardList,
} from 'lucide-react';
import LiveShareControlPanel from './LiveShareControlPanel';
import LiveExecutiveDashboard from './LiveExecutiveDashboard';
import DeletedCompetitionsRestoreModal from './DeletedCompetitionsRestoreModal';
import AttendanceCertificateTab from './AttendanceCertificateTab';
import { Minus } from 'lucide-react';
import {
  CopyCompetitionSettingsOptions,
  CopyCompetitionSettingsPanel,
  DEFAULT_COPY_SETTINGS_OPTIONS,
  applyCompetitionSettingsCopy,
} from './CopyCompetitionSettingsPanel';
import { TopPerformersExportModal } from './TopPerformersExportModal';
import TableSortDropdown, { ReportTableSortOrder } from './TableSortDropdown';
import TableColumnSelector, {
  ALL_REPORT_TABLE_COLUMNS,
  ReportTableColumnKey,
  mapTableColsToTopReportCols,
} from './TableColumnSelector';
import ReportTextAlignSelector, { AlignedTextCell } from './ReportTextAlignSelector';
import {
  ReportTextAlignMode,
  loadSavedReportTextAlignMode,
  measureTextBlockWidthPx,
  saveReportTextAlignMode,
} from '../../utils/textAlignUtils';
import {
  evalPairTombstoneKey,
  getEvalRound,
  reconcileEvaluationForCompetition,
} from '../../utils/cloudMergeCore';
import {
  countEvaluationsForRound,
  getCompetitionActiveRound,
  isParticipantQualifiedForRound2,
} from '../../utils/round2Utils';
import Round2Manager from './Round2Manager';
import { ensureLiveShareConfig, generateLiveShareToken } from '../../utils/liveShareUrl';
import DhahirahCommitteeRestoreCard from './DhahirahCommitteeRestoreCard';
import { exportCommitteesDistributionPDF } from '../../utils/committeesPdfExport';
import { exportCommitteeBlankGradingSheetsPDF } from '../../utils/committeeGradingSheetsPdfExport';
import {
  archiveDeletedCompetitionToCloud,
  deleteCompetitionEvaluationsInCloud,
  listDeletedCompetitionBackupsFromCloud,
  recoverCloudEvaluationsFromFirestore,
} from '../../utils/firebase';
import * as XLSX from 'xlsx';
import { surahNames } from '../../utils/quranData';
import {
  DEFAULT_ERROR_CATEGORIES,
  DEFAULT_COMPETITION_ERRORS,
  ERROR_CATEGORY_COLOR_OPTIONS,
  ERROR_CATEGORY_COLOR_STYLES,
  resolveLevelErrorCategories,
  resolveCompetitionErrorCategories,
  resolveCompetitionErrors,
  resolveErrorCategoryName,
  getErrorColorStyle,
  parseJuzsToNumbers,
  formatJuzsFromNumbers,
  formatJuzsOrSurahsDisplay,
  isUnspecifiedJuzCount,
  extractJuzCount,
  compareArabicNames,
  sortByArabicName,
  matchesArabicSmartSearchAny,
  getArabicCommitteeOrdinalName,
  resolveLevelCommittees,
  resolveParticipantCommitteeId,
  distributeParticipantsAlphabeticallyAcrossCommittees,
} from '../../utils/juzUtils';
import ConfirmDeleteModal from '../ConfirmDeleteModal';
import {
  createStyledWorkbook,
  createStyledSheetFromRows,
  createComprehensiveMergedSheet,
  appendStyledSheet,
  writeStyledWorkbookFile,
  getLevelSheetTheme,
} from '../../utils/excelStyledExport';
import { jsPDF } from 'jspdf';
import { exportComprehensiveWorkbookStylePdf } from '../../utils/comprehensivePdfExport';
import {
  isServerPdfAvailable,
  tryServerPdfDownload,
  getCachedCompiledCss,
  inlineAndDecodeImages,
  exportDomElementToFastPdf,
  appendDomElementToJsPdf,
  appendHighResArabicTableToPdf,
  sanitizePdfFileName,
  getOfficialCrestDataUrls,
  buildOfficialCrestsBannerHtml,
} from '../../utils/fastPdfExport';
import MultiSelectFilterDropdown from './MultiSelectFilterDropdown';
import { OfficialBannerCrestsBand } from './EvaluatorReportHeader';

/**
 * تنظيف اسم المتسابق عند اللصق من قوائم مرقمة (مثل واتساب أو وورد: "1- أحمد" أو "١. محمد")
 */
const cleanParticipantLine = (line: string): string => {
  return line
    .trim()
    .replace(/^[\d٠-٩]+[\s\-.)،:]+/, '')
    .replace(/^[•\-*]+[\s]*/, '')
    .trim();
};

/**
 * نسخ عميق للمستويات وجميع إعداداتها وبنود الخصم لضمان عدم تأثر المسابقة الأصلية عند التعديل
 */
const deepCloneLevels = (sourceLevels: CompetitionLevel[]): CompetitionLevel[] => {
  return (sourceLevels || []).map((lvl, idx) => ({
    ...lvl,
    id: lvl.id || idx + 1,
    committees: lvl.committees
      ? lvl.committees.map(c => ({
          ...c,
          evaluatorIds: [...(c.evaluatorIds || [])],
        }))
      : undefined,
    errorCategories: lvl.errorCategories
      ? lvl.errorCategories.map(cat => ({ ...cat }))
      : DEFAULT_ERROR_CATEGORIES.map(cat => ({ ...cat })),
    errors: (lvl.errors || []).map((err, eIdx) => ({
      ...err,
      id: err.id || eIdx + 1,
      category: resolveErrorCategoryName(err),
    })),
  }));
};

export interface CreateCompetitionOptions extends CopyCompetitionSettingsOptions {
  sourceCompetitionId?: string;
}

/**
 * سمات لونية مميزة لكل مستوى في صفحة إعدادات المسابقة لتسهيل متابعة بيانات كل مستوى في شاشات الهاتف والحواسيب
 */
export interface LevelVisualTheme {
  nameAr: string;
  outerFrame: string;
  headerGradient: string;
  headerBadge: string;
  innerBoxBorder: string;
  participantsBox: string;
  accentBadge: string;
  quickNavBtn: string;
  inputFocusBorder: string;
}

export const LEVEL_VISUAL_THEMES: LevelVisualTheme[] = [
  // 1. المستوى الأول — الزمردي الملكي (Emerald)
  {
    nameAr: 'الزمردي',
    outerFrame:
      'border-[3px] border-emerald-500 dark:border-emerald-500/80 bg-gradient-to-b from-emerald-50/90 via-emerald-50/40 to-white dark:from-emerald-950/35 dark:via-slate-900 dark:to-slate-900 shadow-md shadow-emerald-900/10 ring-2 ring-emerald-500/15',
    headerGradient:
      'bg-gradient-to-l from-emerald-900 via-emerald-700 to-teal-700 text-white border-b-2 border-emerald-400/50',
    headerBadge: 'bg-amber-400 text-slate-950',
    innerBoxBorder: 'border-2 border-emerald-200 dark:border-emerald-800/70',
    participantsBox:
      'bg-emerald-50/80 dark:bg-emerald-950/25 border-2 border-emerald-300 dark:border-emerald-800/70',
    accentBadge:
      'bg-emerald-100 dark:bg-emerald-950 text-emerald-900 dark:text-emerald-200 border border-emerald-400 dark:border-emerald-700',
    quickNavBtn:
      'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/70 text-emerald-950 dark:text-emerald-200 border-2 border-emerald-500',
    inputFocusBorder: 'border-emerald-400 dark:border-emerald-700 focus:ring-emerald-600',
  },
  // 2. المستوى الثاني — الذهبي الكهرماني (Amber)
  {
    nameAr: 'الكهرماني الذهبي',
    outerFrame:
      'border-[3px] border-amber-500 dark:border-amber-500/80 bg-gradient-to-b from-amber-50/90 via-amber-50/40 to-white dark:from-amber-950/35 dark:via-slate-900 dark:to-slate-900 shadow-md shadow-amber-900/10 ring-2 ring-amber-500/15',
    headerGradient:
      'bg-gradient-to-l from-amber-800 via-amber-600 to-orange-600 text-white border-b-2 border-amber-300/60',
    headerBadge: 'bg-white text-amber-950',
    innerBoxBorder: 'border-2 border-amber-200 dark:border-amber-800/70',
    participantsBox:
      'bg-amber-50/80 dark:bg-amber-950/25 border-2 border-amber-300 dark:border-amber-800/70',
    accentBadge:
      'bg-amber-100 dark:bg-amber-950 text-amber-950 dark:text-amber-200 border border-amber-400 dark:border-amber-700',
    quickNavBtn:
      'bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/70 text-amber-950 dark:text-amber-200 border-2 border-amber-500',
    inputFocusBorder: 'border-amber-400 dark:border-amber-700 focus:ring-amber-600',
  },
  // 3. المستوى الثالث — الأزرق السماوي الملكي (Sky / Blue)
  {
    nameAr: 'الأزرق الملكي',
    outerFrame:
      'border-[3px] border-sky-500 dark:border-sky-500/80 bg-gradient-to-b from-sky-50/90 via-sky-50/40 to-white dark:from-sky-950/35 dark:via-slate-900 dark:to-slate-900 shadow-md shadow-sky-900/10 ring-2 ring-sky-500/15',
    headerGradient:
      'bg-gradient-to-l from-sky-900 via-sky-700 to-blue-700 text-white border-b-2 border-sky-300/60',
    headerBadge: 'bg-amber-300 text-slate-950',
    innerBoxBorder: 'border-2 border-sky-200 dark:border-sky-800/70',
    participantsBox:
      'bg-sky-50/80 dark:bg-sky-950/25 border-2 border-sky-300 dark:border-sky-800/70',
    accentBadge:
      'bg-sky-100 dark:bg-sky-950 text-sky-950 dark:text-sky-200 border border-sky-400 dark:border-sky-700',
    quickNavBtn:
      'bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/70 text-sky-950 dark:text-sky-200 border-2 border-sky-500',
    inputFocusBorder: 'border-sky-400 dark:border-sky-700 focus:ring-sky-600',
  },
  // 4. المستوى الرابع — البنفسجي الملكي (Violet / Purple)
  {
    nameAr: 'البنفسجي',
    outerFrame:
      'border-[3px] border-violet-500 dark:border-violet-500/80 bg-gradient-to-b from-violet-50/90 via-violet-50/40 to-white dark:from-violet-950/35 dark:via-slate-900 dark:to-slate-900 shadow-md shadow-violet-900/10 ring-2 ring-violet-500/15',
    headerGradient:
      'bg-gradient-to-l from-violet-900 via-violet-700 to-purple-700 text-white border-b-2 border-violet-300/60',
    headerBadge: 'bg-amber-300 text-slate-950',
    innerBoxBorder: 'border-2 border-violet-200 dark:border-violet-800/70',
    participantsBox:
      'bg-violet-50/80 dark:bg-violet-950/25 border-2 border-violet-300 dark:border-violet-800/70',
    accentBadge:
      'bg-violet-100 dark:bg-violet-950 text-violet-950 dark:text-violet-200 border border-violet-400 dark:border-violet-700',
    quickNavBtn:
      'bg-violet-50 hover:bg-violet-100 dark:bg-violet-950/70 text-violet-950 dark:text-violet-200 border-2 border-violet-500',
    inputFocusBorder: 'border-violet-400 dark:border-violet-700 focus:ring-violet-600',
  },
  // 5. المستوى الخامس — الياقوتي الوردي (Rose)
  {
    nameAr: 'الياقوتي',
    outerFrame:
      'border-[3px] border-rose-500 dark:border-rose-500/80 bg-gradient-to-b from-rose-50/90 via-rose-50/40 to-white dark:from-rose-950/35 dark:via-slate-900 dark:to-slate-900 shadow-md shadow-rose-900/10 ring-2 ring-rose-500/15',
    headerGradient:
      'bg-gradient-to-l from-rose-900 via-rose-700 to-pink-700 text-white border-b-2 border-rose-300/60',
    headerBadge: 'bg-amber-300 text-slate-950',
    innerBoxBorder: 'border-2 border-rose-200 dark:border-rose-800/70',
    participantsBox:
      'bg-rose-50/80 dark:bg-rose-950/25 border-2 border-rose-300 dark:border-rose-800/70',
    accentBadge:
      'bg-rose-100 dark:bg-rose-950 text-rose-950 dark:text-rose-200 border border-rose-400 dark:border-rose-700',
    quickNavBtn:
      'bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/70 text-rose-950 dark:text-rose-200 border-2 border-rose-500',
    inputFocusBorder: 'border-rose-400 dark:border-rose-700 focus:ring-rose-600',
  },
  // 6. المستوى السادس — الفيروزي المميز (Teal / Cyan)
  {
    nameAr: 'الفيروزي',
    outerFrame:
      'border-[3px] border-teal-500 dark:border-teal-500/80 bg-gradient-to-b from-teal-50/90 via-teal-50/40 to-white dark:from-teal-950/35 dark:via-slate-900 dark:to-slate-900 shadow-md shadow-teal-900/10 ring-2 ring-teal-500/15',
    headerGradient:
      'bg-gradient-to-l from-teal-900 via-teal-700 to-cyan-700 text-white border-b-2 border-teal-300/60',
    headerBadge: 'bg-amber-300 text-slate-950',
    innerBoxBorder: 'border-2 border-teal-200 dark:border-teal-800/70',
    participantsBox:
      'bg-teal-50/80 dark:bg-teal-950/25 border-2 border-teal-300 dark:border-teal-800/70',
    accentBadge:
      'bg-teal-100 dark:bg-teal-950 text-teal-950 dark:text-teal-200 border border-teal-400 dark:border-teal-700',
    quickNavBtn:
      'bg-teal-50 hover:bg-teal-100 dark:bg-teal-950/70 text-teal-950 dark:text-teal-200 border-2 border-teal-500',
    inputFocusBorder: 'border-teal-400 dark:border-teal-700 focus:ring-teal-600',
  },
  // 7. المستوى السابع — النيلي العميق (Indigo)
  {
    nameAr: 'النيلي',
    outerFrame:
      'border-[3px] border-indigo-500 dark:border-indigo-500/80 bg-gradient-to-b from-indigo-50/90 via-indigo-50/40 to-white dark:from-indigo-950/35 dark:via-slate-900 dark:to-slate-900 shadow-md shadow-indigo-900/10 ring-2 ring-indigo-500/15',
    headerGradient:
      'bg-gradient-to-l from-indigo-900 via-indigo-700 to-blue-800 text-white border-b-2 border-indigo-300/60',
    headerBadge: 'bg-amber-300 text-slate-950',
    innerBoxBorder: 'border-2 border-indigo-200 dark:border-indigo-800/70',
    participantsBox:
      'bg-indigo-50/80 dark:bg-indigo-950/25 border-2 border-indigo-300 dark:border-indigo-800/70',
    accentBadge:
      'bg-indigo-100 dark:bg-indigo-950 text-indigo-950 dark:text-indigo-200 border border-indigo-400 dark:border-indigo-700',
    quickNavBtn:
      'bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/70 text-indigo-950 dark:text-indigo-200 border-2 border-indigo-500',
    inputFocusBorder: 'border-indigo-400 dark:border-indigo-700 focus:ring-indigo-600',
  },
];

export const getLevelVisualTheme = (index: number): LevelVisualTheme => {
  return LEVEL_VISUAL_THEMES[Math.abs(index) % LEVEL_VISUAL_THEMES.length];
};

/**
 * حقول قالب الإكسل المعتمدة بالترتيب (الأصل من اليمين إلى اليسار):
 * رقم الطلب ، الاسم الكامل ، الرقم المدني ، رقم الهاتف ، الجنس ، الولاية ، مستوى المشاركة ، وقت وتاريخ التسجيل
 */
export const EXCEL_TEMPLATE_HEADERS = [
  'رقم الطلب',
  'الاسم الكامل',
  'الرقم المدني',
  'رقم الهاتف',
  'الجنس',
  'الولاية',
  'مستوى المشاركة',
  'وقت وتاريخ التسجيل',
] as const;

const normalizeArabicText = (str: string): string => {
  return String(str || '')
    .trim()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');
};

const inferInitialScopeFromLevelName = (levelName: string): string => {
  const norm = normalizeArabicText(levelName);
  if (norm.includes('30') || norm.includes('ثلاثين') || norm.includes('ثلاثون') || norm.includes('كاملا') || norm.includes('كامل')) {
    return 'الأجزاء: من 1 إلى 30';
  }
  if (norm.includes('25') || norm.includes('خمسه وعشرين') || norm.includes('خمس وعشرين')) {
    return 'الأجزاء: من 1 إلى 25';
  }
  if (norm.includes('20') || norm.includes('عشرين') || norm.includes('عشرون')) {
    return 'الأجزاء: من 1 إلى 20';
  }
  if (norm.includes('15') || norm.includes('خمسه عشر') || norm.includes('خمس عشر')) {
    return 'الأجزاء: من 1 إلى 15';
  }
  if (norm.includes('10') || norm.includes('عشره') || norm.includes('عشر اجزاء')) {
    return 'الأجزاء: من 1 إلى 10';
  }
  if (norm.includes('5') || norm.includes('خمسه') || norm.includes('خمس اجزاء')) {
    return 'الأجزاء: من 1 إلى 5';
  }
  if (norm.includes('3') || norm.includes('ثلاثه') || norm.includes('ثلاث اجزاء')) {
    return 'الأجزاء: من 28 إلى 30';
  }
  if (norm.includes('جزءين') || norm.includes('جزئين') || norm.includes('2')) {
    return 'الأجزاء: من 29 إلى 30';
  }
  if (norm.includes('عم') || norm.includes('جزء واحد')) {
    return 'الأجزاء: 30';
  }
  if (norm.includes('تبارك')) {
    return 'الأجزاء: من 29 إلى 30';
  }
  return 'الأجزاء: من 1 إلى 5';
};

type ExcelFieldKey =
  | 'requestNumber'
  | 'name'
  | 'civilId'
  | 'phone'
  | 'gender'
  | 'wilayat'
  | 'levelName'
  | 'registrationDate'
  | 'scope';

const detectHeaderFieldKey = (rawHeader: string): ExcelFieldKey | null => {
  const h = normalizeArabicText(rawHeader);
  if (!h) return null;
  if (h.includes('رقم الطلب') || h === 'الطلب' || h === 'رقم التسجيل' || h === 'تسلسل' || h === 'م') {
    return 'requestNumber';
  }
  if (
    h.includes('الاسم الكامل') ||
    h.includes('الاسم بالكامل') ||
    h.includes('اسم المتسابق') ||
    h.includes('اسم المشارك') ||
    h === 'الاسم' ||
    h === 'المتسابق' ||
    h === 'المشارك' ||
    h.includes('الاسم الثلاثي') ||
    h.includes('الاسم الرباعي')
  ) {
    return 'name';
  }
  if (h.includes('الرقم المدني') || h.includes('المدني') || h.includes('رقم الهويه') || h === 'الهويه') {
    return 'civilId';
  }
  if (h.includes('رقم الهاتف') || h.includes('الهاتف') || h.includes('الجوال') || h.includes('النقال')) {
    return 'phone';
  }
  if (h === 'الجنس' || h.includes('الجنس') || h === 'النوع') {
    return 'gender';
  }
  if (h === 'الولايه' || h.includes('الولايه') || h.includes('المحافظه') || h.includes('المنطقه')) {
    return 'wilayat';
  }
  if (
    h.includes('مستوي المشاركه') ||
    h === 'المستوي' ||
    h.includes('اسم المستوي') ||
    h.includes('فرع المسابقه') ||
    h === 'الفرع' ||
    h === 'الفئه'
  ) {
    return 'levelName';
  }
  if (
    h.includes('وقت وتاريخ التسجيل') ||
    h.includes('تاريخ التسجيل') ||
    h.includes('وقت التسجيل') ||
    h.includes('تاريخ الطلب') ||
    h === 'التاريخ'
  ) {
    return 'registrationDate';
  }
  if (h.includes('الاجزاء او السور') || h === 'النطاق' || h === 'الاجزاء' || h === 'السور') {
    return 'scope';
  }
  return null;
};

/**
 * تحميل قالب الإكسل المعتمد بالحقول الـ 8 مرتبة من اليمين إلى اليسار
 */
const downloadCompetitionExcelTemplate = (
  comp: Competition,
  customLevels?: CompetitionLevel[]
) => {
  const activeLevels =
    customLevels && customLevels.length > 0
      ? customLevels
      : comp.levels && comp.levels.length > 0
      ? comp.levels
      : [];

  const sampleWilayats = ['عبري', 'ينقل', 'ضنك'];
  const sampleNames = [
    'عبدالرحمن بن محمد بن سالم الغافري',
    'فاطمة بنت عبدالله بن سعيد الهنائية',
    'أحمد بن خالد بن علي المعمري',
  ];

  const rows =
    activeLevels.length > 0
      ? activeLevels.map((lvl, idx) => ({
          'رقم الطلب': `${1001 + idx}`,
          'الاسم الكامل': sampleNames[idx % sampleNames.length],
          'الرقم المدني': `${10203040 + idx}`,
          'رقم الهاتف': `9911223${idx}`,
          'الجنس': idx % 2 === 1 ? 'أنثى' : 'ذكر',
          'الولاية': sampleWilayats[idx % sampleWilayats.length],
          'مستوى المشاركة': lvl.name,
          'وقت وتاريخ التسجيل': '2026-11-03 08:30:00',
        }))
      : [
          {
            'رقم الطلب': '1001',
            'الاسم الكامل': 'عبدالرحمن بن محمد بن سالم الغافري',
            'الرقم المدني': '10203040',
            'رقم الهاتف': '99112233',
            'الجنس': 'ذكر',
            'الولاية': 'عبري',
            'مستوى المشاركة': 'المستوى الأول (خمسة أجزاء)',
            'وقت وتاريخ التسجيل': '2026-11-03 08:30:00',
          },
          {
            'رقم الطلب': '1002',
            'الاسم الكامل': 'فاطمة بنت عبدالله بن سعيد الهنائية',
            'الرقم المدني': '10203041',
            'رقم الهاتف': '99112234',
            'الجنس': 'أنثى',
            'الولاية': 'ينقل',
            'مستوى المشاركة': 'المستوى الثاني (ثلاثة أجزاء)',
            'وقت وتاريخ التسجيل': '2026-11-03 09:15:00',
          },
        ];

  const ws = XLSX.utils.json_to_sheet(rows, {
    header: [...EXCEL_TEMPLATE_HEADERS],
  });

  // جعل اتجاه ورقة الإكسل من اليمين إلى اليسار كأصل معتمد
  ws['!views'] = [{ rightToLeft: true }];
  ws['!cols'] = [
    { wch: 14 }, // رقم الطلب
    { wch: 32 }, // الاسم الكامل
    { wch: 16 }, // الرقم المدني
    { wch: 16 }, // رقم الهاتف
    { wch: 12 }, // الجنس
    { wch: 16 }, // الولاية
    { wch: 30 }, // مستوى المشاركة
    { wch: 24 }, // وقت وتاريخ التسجيل
  ];

  const wb = XLSX.utils.book_new();
  if (!wb.Workbook) wb.Workbook = {};
  if (!wb.Workbook.Views) wb.Workbook.Views = [{}];
  wb.Workbook.Views[0].RTL = true;

  XLSX.utils.book_append_sheet(wb, ws, 'المشاركين_والمستويات');
  XLSX.writeFile(wb, `قالب_متسابقي_${comp.name || 'المسابقة'}.xlsx`);
};

/**
 * قراءة واستيراد ملف الإكسل بذكاء (يقبل الترتيب من اليمين إلى اليسار أو من اليسار إلى اليمين)
 * ويقوم بتفعيل المستويات وإضافة مستويات جديدة تلقائياً إذا لم تكن موجودة
 */
const parseAndImportCompetitionExcel = (
  ws: XLSX.WorkSheet,
  comp: Competition,
  currentLevels: CompetitionLevel[],
  targetLevelId?: number | null
): {
  updatedLevels: CompetitionLevel[];
  newParticipants: CompetitionParticipant[];
  addedLevelsCount: number;
} => {
  const rawMatrix = XLSX.utils.sheet_to_json(ws, {
    header: 1,
    defval: '',
    raw: false,
  }) as any[][];

  const compErrorCategories = resolveCompetitionErrorCategories(comp);
  const compErrors = resolveCompetitionErrors(comp);

  // البحث عن صف العناوين في أول 10 صفوف
  let headerRowIndex = -1;
  const colMap: Record<number, ExcelFieldKey> = {};

  for (let r = 0; r < Math.min(10, rawMatrix.length); r++) {
    const row = rawMatrix[r] || [];
    const tempMap: Record<number, ExcelFieldKey> = {};
    let matchedCount = 0;

    row.forEach((cell, colIdx) => {
      const detected = detectHeaderFieldKey(String(cell || ''));
      if (detected) {
        tempMap[colIdx] = detected;
        matchedCount++;
      }
    });

    if (matchedCount >= 2 || (matchedCount === 1 && Object.values(tempMap).includes('name'))) {
      headerRowIndex = r;
      Object.assign(colMap, tempMap);
      break;
    }
  }

  // إذا لم يكن هناك صف عناوين صريح، نستنتج ترتيب الأعمدة (من اليمين أو من اليسار)
  const standardOrder: ExcelFieldKey[] = [
    'requestNumber',
    'name',
    'civilId',
    'phone',
    'gender',
    'wilayat',
    'levelName',
    'registrationDate',
  ];

  const dataStartRow = headerRowIndex >= 0 ? headerRowIndex + 1 : 0;

  if (headerRowIndex === -1 && rawMatrix.length > 0) {
    const firstNonEmpty = rawMatrix.find(
      row => Array.isArray(row) && row.some(c => String(c || '').trim() !== '')
    );
    if (firstNonEmpty) {
      const nonEmptyCols = firstNonEmpty.length;
      if (nonEmptyCols >= 7) {
        const col0 = String(firstNonEmpty[0] || '').trim();
        const col1 = String(firstNonEmpty[1] || '').trim();
        const colLast = String(firstNonEmpty[nonEmptyCols - 1] || '').trim();
        const colBeforeLast = String(firstNonEmpty[nonEmptyCols - 2] || '').trim();

        const looksLikeDate = (v: string) =>
          /(\d{4}[-/]\d{1,2}|\d{1,2}[-/]\d{4}|\d{1,2}:\d{2})/.test(v);
        const looksLikeArabicName = (v: string) =>
          /[\u0600-\u06FF]{2,}\s+[\u0600-\u06FF]{2,}/.test(v);

        const isReversedLTR =
          (looksLikeDate(col0) && !looksLikeDate(colLast)) ||
          (!looksLikeArabicName(col1) && looksLikeArabicName(colBeforeLast));

        if (isReversedLTR) {
          const reversed = [...standardOrder].reverse();
          reversed.forEach((key, idx) => {
            colMap[idx] = key;
          });
        } else {
          standardOrder.forEach((key, idx) => {
            colMap[idx] = key;
          });
        }
      } else {
        colMap[0] = 'name';
        if (nonEmptyCols >= 2) colMap[1] = 'levelName';
        if (nonEmptyCols >= 3) colMap[2] = 'scope';
      }
    }
  }

  let updatedLevels = [...currentLevels];
  const initialLevelsCount = updatedLevels.length;

  // هل المسابقة تحتوي فقط على المستوى الافتراضي الأولي الفارغ بدون أي مشاركين سابقين؟
  const hadOnlyDefaultEmptyLevel =
    updatedLevels.length === 1 &&
    (comp.participants || []).length === 0 &&
    updatedLevels[0].name === 'المستوى الأول (خمسة أجزاء)';
  let defaultLevelWasMatched = false;

  const newParticipants: CompetitionParticipant[] = [];
  const baseId = Date.now();
  let addedLevelsCount = 0;

  for (let r = dataStartRow; r < rawMatrix.length; r++) {
    const row = rawMatrix[r];
    if (!Array.isArray(row) || row.every(c => String(c || '').trim() === '')) {
      continue;
    }

    const extracted: Partial<Record<ExcelFieldKey, string>> = {};
    Object.entries(colMap).forEach(([colIdxStr, fieldKey]) => {
      const val = String(row[Number(colIdxStr)] ?? '').trim();
      if (val && !extracted[fieldKey]) {
        extracted[fieldKey] = val;
      }
    });

    // إذا لم يُلتقط الاسم من colMap، نبحث عن أول خلية نصية مناسبة
    const rawName = extracted.name || '';
    const pName = cleanParticipantLine(rawName);

    // تخطي صفوف العناوين المكررة أو الفارغة
    if (
      !pName ||
      detectHeaderFieldKey(pName) === 'name' ||
      pName === 'الاسم الكامل' ||
      pName === 'الاسم بالكامل' ||
      pName === 'اسم المتسابق'
    ) {
      continue;
    }

    const rawLevelName = (extracted.levelName || '').trim();
    const rawScope = (extracted.scope || '').trim();

    let matchedLevel: CompetitionLevel | undefined;

    if (targetLevelId && !rawLevelName) {
      matchedLevel = updatedLevels.find(l => Number(l.id) === Number(targetLevelId));
    }

    if (!matchedLevel && rawLevelName) {
      const normTarget = normalizeArabicText(rawLevelName);
      matchedLevel = updatedLevels.find(l => {
        const normExisting = normalizeArabicText(l.name);
        return (
          normExisting === normTarget ||
          (normExisting.length > 4 &&
            normTarget.length > 4 &&
            (normExisting.includes(normTarget) || normTarget.includes(normExisting)))
        );
      });

      if (matchedLevel && hadOnlyDefaultEmptyLevel && matchedLevel.id === updatedLevels[0]?.id) {
        defaultLevelWasMatched = true;
      }

      // إذا لم يكن المستوى موجوداً في المسابقة، ننشئ مستوى جديداً تلقائياً
      if (!matchedLevel) {
        const newLvId =
          updatedLevels.length > 0
            ? Math.max(...updatedLevels.map(l => Number(l.id) || 0)) + 1
            : 1;
        matchedLevel = {
          id: newLvId,
          name: rawLevelName,
          juzsOrSurahs: rawScope || inferInitialScopeFromLevelName(rawLevelName),
          segmentsCount: 5,
          linesPerSegment: 7,
          maxScore: 100,
          errorCategories: compErrorCategories.map(c => ({ ...c })),
          errors: compErrors.map(e => ({ ...e })),
        };
        updatedLevels.push(matchedLevel);
        addedLevelsCount++;
      }
    }

    if (!matchedLevel) {
      matchedLevel =
        (targetLevelId
          ? updatedLevels.find(l => Number(l.id) === Number(targetLevelId))
          : undefined) || updatedLevels[0];

      if (!matchedLevel) {
        matchedLevel = {
          id: 1,
          name: 'المستوى الأول',
          juzsOrSurahs: 'الأجزاء: من 1 إلى 5',
          segmentsCount: 5,
          linesPerSegment: 7,
          maxScore: 100,
          errorCategories: compErrorCategories.map(c => ({ ...c })),
          errors: compErrors.map(e => ({ ...e })),
        };
        updatedLevels.push(matchedLevel);
        addedLevelsCount++;
      } else if (hadOnlyDefaultEmptyLevel && matchedLevel.id === updatedLevels[0]?.id) {
        defaultLevelWasMatched = true;
      }
    }

    newParticipants.push({
      id: baseId + r,
      name: pName,
      levelId: matchedLevel.id,
      juzsOrSurahs: rawScope || matchedLevel.juzsOrSurahs,
      requestNumber: extracted.requestNumber || undefined,
      civilId: extracted.civilId || undefined,
      phone: extracted.phone || undefined,
      gender: extracted.gender || undefined,
      wilayat: extracted.wilayat || undefined,
      registrationDate: extracted.registrationDate || undefined,
    });
  }

  // إذا كانت المسابقة تحتوي فقط على المستوى الافتراضي الأولي الفارغ وتم استيراد مستويات جديدة من ملف الإكسل، نحذف المستوى الافتراضي الفارغ غير المستخدم
  if (
    hadOnlyDefaultEmptyLevel &&
    !defaultLevelWasMatched &&
    updatedLevels.length > initialLevelsCount
  ) {
    const unusedDefaultId = currentLevels[0].id;
    updatedLevels = updatedLevels.filter(l => l.id !== unusedDefaultId);
  }

  return {
    updatedLevels,
    newParticipants,
    addedLevelsCount,
  };
};

/**
 * استخراج المستويات المسندة لكل مقيم بوضوح (مثل: المستوى الأول، المستوى الثاني...)
 */
function getEvaluatorAssignedLevelsInfo(
  ev: CompetitionEvaluator,
  levels: CompetitionLevel[],
  participants: CompetitionParticipant[] = []
) {
  const safeLevels = levels || [];
  const rawIds = Array.isArray(ev.levelIds) ? ev.levelIds.map(Number) : [];
  const assignedLevels =
    rawIds.length > 0
      ? safeLevels.filter(l => {
          if (rawIds.includes(Number(l.id))) return true;
          return (l.committees || []).some(c =>
            (c.evaluatorIds || []).map(Number).includes(Number(ev.id))
          );
        })
      : safeLevels;

  const assignedLevelNames = assignedLevels.map(l => l.name);
  const isAllLevels =
    safeLevels.length > 0 && assignedLevels.length === safeLevels.length;

  const formattedLabel =
    assignedLevelNames.length > 0
      ? assignedLevelNames.join(' ، ')
      : 'جميع المستويات';

  const assignedLevelIdsSet = new Set(assignedLevels.map(l => Number(l.id)));
  const participantsCount = (participants || []).filter(p => {
    if (!assignedLevelIdsSet.has(Number(p.levelId))) return false;
    const lvl = safeLevels.find(l => Number(l.id) === Number(p.levelId));
    const committees = resolveLevelCommittees(lvl, [ev]);
    if (committees.length > 1) {
      const myCommittees = committees.filter(c =>
        (c.evaluatorIds || []).map(Number).includes(Number(ev.id))
      );
      const pCommId = resolveParticipantCommitteeId(p, committees);
      if (myCommittees.length > 0) {
        return myCommittees.some(c => Number(c.id) === Number(pCommId));
      }
      return Number(pCommId) === Number(committees[0]?.id || 1);
    }
    return true;
  }).length;

  return {
    assignedLevels,
    assignedLevelNames,
    formattedLabel,
    isAllLevels,
    participantsCount,
  };
}

function getCompetitionPasswordMode(comp: Competition): EvaluatorPasswordMode {
  return comp.evaluatorPasswordMode === 'individual' ? 'individual' : 'shared';
}

function getCompetitionSharedPassword(comp: Competition): string {
  const val = String(comp.sharedEvaluatorPassword ?? '').trim();
  return val || '1234';
}

function getEffectiveEvaluatorPassword(comp: Competition, ev: CompetitionEvaluator): string {
  return getCompetitionPasswordMode(comp) === 'shared'
    ? getCompetitionSharedPassword(comp)
    : String(ev.pin || '').trim() || '-';
}

function getLevelHeadEvaluator(
  comp: Competition,
  level: CompetitionLevel
): CompetitionEvaluator | null {
  if (!level.headEvaluatorId) return null;
  return (
    (comp.evaluators || []).find(
      ev => Number(ev.id) === Number(level.headEvaluatorId)
    ) || null
  );
}

/**
 * تصدير كافة بيانات إعداد المسابقة وتوزيع المقيمين على المستويات بصيغة إكسل (Excel) منسقة من اليمين لليسار
 */
function exportCompetitionSetupExcel(
  comp: Competition,
  showToast?: (msg: string, type?: 'success' | 'error' | 'info') => void
) {
  const levels = comp.levels || [];
  const evaluators = sortByArabicName(comp.evaluators || []);
  const participants = sortByArabicName(comp.participants || []);
  const compCategories = resolveCompetitionErrorCategories(comp);
  const compErrors = resolveCompetitionErrors(comp);
  const passwordMode = getCompetitionPasswordMode(comp);
  const sharedPassword = getCompetitionSharedPassword(comp);

  // الورقة 1: بيانات المقيمين والمستويات المسندة لكل مقيم
  const evaluatorsSheetData =
    evaluators.length > 0
      ? evaluators.map((ev, idx) => {
          const info = getEvaluatorAssignedLevelsInfo(ev, levels, participants);
          const allowedEditNames = (ev.allowedEditLevelIds || [])
            .map(lvlId => levels.find(l => Number(l.id) === Number(lvlId))?.name)
            .filter(Boolean);
          const editPermissionText =
            allowedEditNames.length > 0
              ? `مسموح بالتعديل في (${allowedEditNames.join(' ، ')})`
              : 'مقفل بعد الاعتماد (الافتراضي)';

          return {
            'م': idx + 1,
            'اسم المقيم': ev.name,
            'رمز الدخول (PIN)':
              passwordMode === 'shared'
                ? `${sharedPassword} (موحدة للمسابقة)`
                : ev.pin || '',
            'المستويات المسندة للمقيم': info.formattedLabel,
            'نطاق الإسناد': info.isAllLevels
              ? `جميع المستويات (${info.assignedLevels.length})`
              : `${info.assignedLevels.length} من ${levels.length} مستويات`,
            'صلاحية تعديل التقييمات بعد الحفظ': editPermissionText,
            'عدد المتسابقين المشمولين بتحكيمه': info.participantsCount,
          };
        })
      : [
          {
            'م': 1,
            'اسم المقيم': 'لم يتم إضافة مقيمين بعد',
            'رمز الدخول (PIN)': '-',
            'المستويات المسندة للمقيم': '-',
            'نطاق الإسناد': '-',
            'صلاحية تعديل التقييمات بعد الحفظ': '-',
            'عدد المتسابقين المشمولين بتحكيمه': 0,
          },
        ];

  // الورقة 2: تقسيم اللجان وإعدادات كل مستوى
  const levelsSheetData = levels.map((lvl, idx) => {
    const lvlCommittees = resolveLevelCommittees(lvl, evaluators);
    const levelEvaluators = evaluators.filter(ev => {
      const ids = Array.isArray(ev.levelIds) ? ev.levelIds.map(Number) : [];
      const inComm = lvlCommittees.some(c =>
        (c.evaluatorIds || []).map(Number).includes(Number(ev.id))
      );
      return ids.length === 0 || ids.includes(Number(lvl.id)) || inComm;
    });
    const levelParticipants = participants.filter(
      p => Number(p.levelId) === Number(lvl.id)
    );
    const headEval = getLevelHeadEvaluator(comp, lvl);
    const committeesDetailText = lvlCommittees
      .map(c => {
        const cHead = c.headEvaluatorId
          ? evaluators.find(ev => Number(ev.id) === Number(c.headEvaluatorId))
          : null;
        const cEvals = evaluators
          .filter(ev => (c.evaluatorIds || []).map(Number).includes(Number(ev.id)))
          .map(e => e.name);
        const headSuffix = cHead ? ` [رئيس اللجنة: ${cHead.name}]` : '';
        return `${c.name}${headSuffix}: ${cEvals.length > 0 ? cEvals.join('، ') : 'لم يسند مقيم'}`;
      })
      .join(' | ');
    return {
      'م': idx + 1,
      'اسم المستوى': lvl.name,
      'رئيس المستوى': headEval ? headEval.name : 'لم يُحدد',
      'المقرر (الأجزاء أو السور)': formatJuzsOrSurahsDisplay(lvl.juzsOrSurahs),
      'عدد المقاطع': lvl.segmentsCount,
      'عدد الأسطر لكل مقطع': lvl.linesPerSegment,
      'الدرجة النهائية': lvl.maxScore,
      'عدد اللجان': lvlCommittees.length,
      'توزيع اللجان': committeesDetailText,
      'عدد المقيمين في هذا المستوى': levelEvaluators.length,
      'أسماء مقيمي هذا المستوى':
        levelEvaluators.length > 0
          ? levelEvaluators.map(e => e.name).join(' ، ')
          : 'لم يسند مقيمون بعد',
      'عدد المتسابقين المسجلين': levelParticipants.length,
    };
  });

  // الورقة 3: الإعدادات العامة للمسابقة وأزرار خصم الأخطاء
  const passageModeLabel =
    comp.passageMode === 'international'
      ? 'تصنيف المسابقات العالمية (الأكثر صعوبة / متوسطة / الأقل)'
      : comp.passageMode === 'manual'
      ? `التحديد اليدوي للمشرف (${(comp.manualPassages || []).length} نطاق)`
      : 'المقاطع العشوائية المتوازنة';

  const generalAndErrorsData: Record<string, any>[] = [
    {
      'البند': 'اسم المسابقة',
      'القيمة / التفاصيل': comp.name,
      'ملاحظات إضافية': comp.seasonText || '',
    },
    {
      'البند': 'حالة تفعيل المسابقة للمقيمين',
      'القيمة / التفاصيل': comp.isActive ? 'مفعّلة (متاحة للدخول والتقييم)' : 'غير مفعّلة (محجوبة)',
      'ملاحظات إضافية': `نظام المقاطع: ${passageModeLabel}`,
    },
    {
      'البند': 'نظام كلمات مرور المقيمين',
      'القيمة / التفاصيل':
        passwordMode === 'shared'
          ? `كلمة مرور واحدة موحدة (${sharedPassword})`
          : 'كلمة مرور خاصة لكل مقيم',
      'ملاحظات إضافية':
        passwordMode === 'shared'
          ? 'يدخل جميع مقيمي المسابقة بكلمة المرور الموحدة'
          : 'يدخل كل مقيم برمز الدخول الخاص به',
    },
    {
      'البند': 'إحصائية الإعدادات',
      'القيمة / التفاصيل': `المستويات: ${levels.length} | المقيمون: ${evaluators.length} | المشاركون: ${participants.length}`,
      'ملاحظات إضافية': `بنود الخصم: ${compErrors.length} أزرار في ${compCategories.length} أصناف`,
    },
    ...compErrors.map((err, i) => {
      const cat = compCategories.find(
        c => c.id === err.category || c.name === err.category
      );
      return {
        'البند': `زر خصم (${i + 1}): ${err.name}`,
        'القيمة / التفاصيل': `خصم (-${err.deduction}) درجة`,
        'ملاحظات إضافية': `الصنف: ${cat?.name || err.category || 'حفظ'}`,
      };
    }),
  ];

  // الورقة 4: كشف المشاركين المسجلين في المسابقة
  const participantsSheetData =
    participants.length > 0
      ? participants.map((p, idx) => {
          const lvl = levels.find(l => Number(l.id) === Number(p.levelId));
          return {
            'رقم الطلب': p.requestNumber || String(idx + 1),
            'الاسم الكامل': p.name,
            'الرقم المدني': p.civilId || '',
            'رقم الهاتف': p.phone || '',
            'الجنس': p.gender || '',
            'الولاية': p.wilayat || '',
            'مستوى المشاركة': lvl?.name || 'غير محدد',
            'المقرر المعتمد': formatJuzsOrSurahsDisplay(
              p.juzsOrSurahs || lvl?.juzsOrSurahs || ''
            ),
            'وقت وتاريخ التسجيل': p.registrationDate || '',
          };
        })
      : [
          {
            'رقم الطلب': '-',
            'الاسم الكامل': 'لا يوجد مشاركون مسجلون بعد',
            'الرقم المدني': '',
            'رقم الهاتف': '',
            'الجنس': '',
            'الولاية': '',
            'مستوى المشاركة': '',
            'المقرر المعتمد': '',
            'وقت وتاريخ التسجيل': '',
          },
        ];

  const wb = createStyledWorkbook();

  const wsEvals = createStyledSheetFromRows(evaluatorsSheetData, {
    titleBanner: `${comp.name} — كشف المقيمين والمستويات المسندة إليهم`,
    colWidths: [8, 28, 18, 45, 22, 26, 18],
    theme: getLevelSheetTheme(0),
  });
  appendStyledSheet(wb, wsEvals, 'المقيمون ومستوياتهم', 1);

  const wsLevels = createStyledSheetFromRows(levelsSheetData, {
    titleBanner: `${comp.name} — إعدادات المستويات ورؤساء المستويات وتقسيم اللجان`,
    colWidths: [8, 26, 26, 30, 14, 16, 14, 14, 48, 18, 42, 18],
    theme: getLevelSheetTheme(1),
  });
  appendStyledSheet(wb, wsLevels, 'المستويات وتقسيم اللجان', 2);

  const wsGeneral = createStyledSheetFromRows(generalAndErrorsData, {
    titleBanner: `${comp.name} — الإعدادات العامة وبنود خصم الأخطاء`,
    colWidths: [30, 42, 42],
    theme: getLevelSheetTheme(3),
  });
  appendStyledSheet(wb, wsGeneral, 'الإعدادات وبنود الخصم', 3);

  const wsParticipants = createStyledSheetFromRows(participantsSheetData, {
    titleBanner: `${comp.name} — كشف المتسابقين المسجلين (${participants.length} متسابق)`,
    colWidths: [14, 32, 16, 16, 12, 16, 26, 28, 22],
    theme: getLevelSheetTheme(4),
  });
  appendStyledSheet(wb, wsParticipants, 'كشف المشاركين الشامل', 4);

  // إضافة ورقة مستقلة لكل مستوى تحتوي على متسابقي ذلك المستوى
  levels.forEach((lvl, idx) => {
    const lvlParts = participants.filter(p => Number(p.levelId) === Number(lvl.id));
    const lvlRows =
      lvlParts.length > 0
        ? lvlParts.map((p, pIdx) => ({
            'رقم الطلب': p.requestNumber || pIdx + 1,
            'الاسم الكامل': p.name || '',
            'الرقم المدني': p.civilId || '',
            'رقم الهاتف': p.phone || '',
            'الجنس': p.gender || '',
            'الولاية': p.wilayat || '',
            'مستوى المشاركة': lvl.name || '',
            'المقرر المعتمد': formatJuzsOrSurahsDisplay(p.juzsOrSurahs || lvl.juzsOrSurahs || ''),
            'وقت وتاريخ التسجيل': p.registrationDate || '',
          }))
        : [
            {
              'رقم الطلب': '-',
              'الاسم الكامل': 'لا يوجد متسابقون مسجلون في هذا المستوى حالياً',
              'الرقم المدني': '-',
              'رقم الهاتف': '-',
              'الجنس': '-',
              'الولاية': '-',
              'مستوى المشاركة': lvl.name,
              'المقرر المعتمد': formatJuzsOrSurahsDisplay(lvl.juzsOrSurahs),
              'وقت وتاريخ التسجيل': '-',
            },
          ];

    const wsLvl = createStyledSheetFromRows(lvlRows, {
      titleBanner: `${comp.name} — متسابقو ${lvl.name}`,
      subtitleBanner: `المقرر: ${formatJuzsOrSurahsDisplay(lvl.juzsOrSurahs)} | عدد المتسابقين: ${lvlParts.length}`,
      colWidths: [14, 32, 16, 16, 12, 16, 26, 28, 22],
      theme: getLevelSheetTheme(idx),
    });
    appendStyledSheet(wb, wsLvl, lvl.name || `المستوى ${idx + 1}`, idx + 5);
  });

  const safeName = (comp.name || 'المسابقة').replace(/[\\/:*?"<>|]/g, '_');
  writeStyledWorkbookFile(wb, `إعدادات_ومراجعة_${safeName}.xlsx`);
  showToast?.(
    'تم تصدير ملف إكسل المنسق والملون لإعدادات المسابقة وأوراق المستويات بنجاح!',
    'success'
  );
}

let isExportingSetupPdf = false;

export interface SetupPdfColumnConfig {
  evaluators: {
    index: boolean;
    name: boolean;
    pin: boolean;
    levels: boolean;
    levelsCount: boolean;
    editPerm: boolean;
    studentsCount: boolean;
  };
  levels: {
    index: boolean;
    name: boolean;
    juzs: boolean;
    segments: boolean;
    maxScore: boolean;
    participants: boolean;
    evaluators: boolean;
  };
  participants: {
    requestNumber: boolean;
    name: boolean;
    civilId: boolean;
    phone: boolean;
    gender: boolean;
    wilayat: boolean;
    level: boolean;
    juzs: boolean;
  };
}

const SETUP_PDF_COLUMNS_STORAGE_KEY = 'competitionSetupPdfVisibleColumns_v1';

const DEFAULT_SETUP_PDF_COLUMNS: SetupPdfColumnConfig = {
  evaluators: {
    index: true,
    name: true,
    pin: false, // رمز الدخول مخفي افتراضياً لخصوصية المقيمين
    levels: true,
    levelsCount: true,
    editPerm: true,
    studentsCount: true,
  },
  levels: {
    index: true,
    name: true,
    juzs: true,
    segments: true,
    maxScore: true,
    participants: true,
    evaluators: true,
  },
  participants: {
    requestNumber: true,
    name: true,
    civilId: true,
    phone: true,
    gender: true,
    wilayat: true,
    level: true,
    juzs: true,
  },
};

const EVALUATOR_PDF_COLUMN_DEFS: {
  key: keyof SetupPdfColumnConfig['evaluators'];
  label: string;
  thStyle: string;
}[] = [
  { key: 'index', label: 'م', thStyle: 'padding: 8px 10px; border: 1px solid #cbd5e1; width: 38px; text-align: center;' },
  { key: 'name', label: 'اسم المقيم', thStyle: 'padding: 8px 10px; border: 1px solid #cbd5e1;' },
  { key: 'pin', label: 'رمز الدخول', thStyle: 'padding: 8px 10px; border: 1px solid #cbd5e1; width: 100px; text-align: center;' },
  { key: 'levels', label: 'المستويات المسندة إليه (في أي المستويات هو)', thStyle: 'padding: 8px 10px; border: 1px solid #cbd5e1;' },
  { key: 'levelsCount', label: 'عدد المستويات', thStyle: 'padding: 8px 10px; border: 1px solid #cbd5e1; width: 85px; text-align: center;' },
  { key: 'editPerm', label: 'صلاحية التعديل', thStyle: 'padding: 8px 10px; border: 1px solid #cbd5e1; width: 110px; text-align: center;' },
  { key: 'studentsCount', label: 'عدد الطلاب', thStyle: 'padding: 8px 10px; border: 1px solid #cbd5e1; width: 85px; text-align: center;' },
];

const LEVEL_PDF_COLUMN_DEFS: {
  key: keyof SetupPdfColumnConfig['levels'];
  label: string;
  thStyle: string;
}[] = [
  { key: 'index', label: 'م', thStyle: 'padding: 8px 10px; border: 1px solid #cbd5e1; width: 38px; text-align: center;' },
  { key: 'name', label: 'اسم المستوى', thStyle: 'padding: 8px 10px; border: 1px solid #cbd5e1; width: 140px;' },
  { key: 'juzs', label: 'المقرر (الأجزاء / السور)', thStyle: 'padding: 8px 10px; border: 1px solid #cbd5e1; width: 150px;' },
  { key: 'segments', label: 'المقاطع والأسطر', thStyle: 'padding: 8px 10px; border: 1px solid #cbd5e1; width: 115px; text-align: center;' },
  { key: 'maxScore', label: 'الدرجة', thStyle: 'padding: 8px 10px; border: 1px solid #cbd5e1; width: 65px; text-align: center;' },
  { key: 'participants', label: 'المشاركون', thStyle: 'padding: 8px 10px; border: 1px solid #cbd5e1; width: 65px; text-align: center;' },
  { key: 'evaluators', label: 'المقيمون المسندون لهذا المستوى', thStyle: 'padding: 8px 10px; border: 1px solid #cbd5e1;' },
];

const PARTICIPANT_PDF_COLUMN_DEFS: {
  key: keyof SetupPdfColumnConfig['participants'];
  label: string;
  thStyle: string;
  widthPx: number;
  align: 'right' | 'center' | 'left';
  dir: 'rtl' | 'ltr';
  bold?: boolean;
  color?: string;
  fontSize?: number;
}[] = [
  { key: 'requestNumber', label: 'رقم الطلب', thStyle: 'padding: 6px 8px; border: 1px solid #cbd5e1; width: 55px; text-align: center;', widthPx: 68, align: 'center', dir: 'ltr', bold: true, fontSize: 11 },
  { key: 'name', label: 'الاسم الكامل', thStyle: 'padding: 6px 8px; border: 1px solid #cbd5e1;', widthPx: 220, align: 'right', dir: 'rtl', bold: true, color: '#0f172a', fontSize: 11.5 },
  { key: 'civilId', label: 'الرقم المدني', thStyle: 'padding: 6px 8px; border: 1px solid #cbd5e1; width: 90px; text-align: center;', widthPx: 100, align: 'center', dir: 'ltr', fontSize: 11 },
  { key: 'phone', label: 'الهاتف', thStyle: 'padding: 6px 8px; border: 1px solid #cbd5e1; width: 85px; text-align: center;', widthPx: 95, align: 'center', dir: 'ltr', fontSize: 11 },
  { key: 'gender', label: 'الجنس', thStyle: 'padding: 6px 8px; border: 1px solid #cbd5e1; width: 55px; text-align: center;', widthPx: 58, align: 'center', dir: 'rtl', fontSize: 11 },
  { key: 'wilayat', label: 'الولاية', thStyle: 'padding: 6px 8px; border: 1px solid #cbd5e1; width: 80px; text-align: center;', widthPx: 85, align: 'center', dir: 'rtl', fontSize: 11 },
  { key: 'level', label: 'المستوى', thStyle: 'padding: 6px 8px; border: 1px solid #cbd5e1; width: 120px;', widthPx: 154, align: 'right', dir: 'rtl', bold: true, color: '#065f46', fontSize: 11 },
  { key: 'juzs', label: 'المقرر', thStyle: 'padding: 6px 8px; border: 1px solid #cbd5e1;', widthPx: 210, align: 'right', dir: 'rtl', color: '#334155', fontSize: 10.5 },
];

function cloneDefaultSetupPdfColumns(): SetupPdfColumnConfig {
  return {
    evaluators: { ...DEFAULT_SETUP_PDF_COLUMNS.evaluators },
    levels: { ...DEFAULT_SETUP_PDF_COLUMNS.levels },
    participants: { ...DEFAULT_SETUP_PDF_COLUMNS.participants },
  };
}

function loadSetupPdfColumns(): SetupPdfColumnConfig {
  const base = cloneDefaultSetupPdfColumns();
  try {
    if (typeof localStorage === 'undefined') return base;
    const raw = localStorage.getItem(SETUP_PDF_COLUMNS_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      if (parsed.evaluators) Object.assign(base.evaluators, parsed.evaluators);
      if (parsed.levels) Object.assign(base.levels, parsed.levels);
      if (parsed.participants) Object.assign(base.participants, parsed.participants);
    }
  } catch {
    // ignore storage errors
  }
  return base;
}

function saveSetupPdfColumns(cfg: SetupPdfColumnConfig): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SETUP_PDF_COLUMNS_STORAGE_KEY, JSON.stringify(cfg));
    }
  } catch {
    // ignore storage errors
  }
}

function countVisibleSetupPdfColumns(cfg: SetupPdfColumnConfig): { visible: number; total: number } {
  const allFlags = [
    ...Object.values(cfg.evaluators),
    ...Object.values(cfg.levels),
    ...Object.values(cfg.participants),
  ];
  return {
    visible: allFlags.filter(Boolean).length,
    total: allFlags.length,
  };
}

function escapePdfHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * تصدير وطباعة بيانات إعداد المسابقة وتقسيم المقيمين والمستويات بصيغة PDF رسمية منسقة
 */
async function exportCompetitionSetupPDF(
  comp: Competition,
  showToast?: (msg: string, type?: 'success' | 'error' | 'info') => void,
  visibleColumns?: SetupPdfColumnConfig
) {
  if (isExportingSetupPdf) {
    showToast?.('جاري تجهيز ملف إعدادات المسابقة، يرجى الانتظار قليلاً...', 'info');
    return;
  }
  isExportingSetupPdf = true;

  try {
    const colCfg = visibleColumns || loadSetupPdfColumns();
    const activeEvalCols = EVALUATOR_PDF_COLUMN_DEFS.filter(c => colCfg.evaluators[c.key]);
    const activeLevelCols = LEVEL_PDF_COLUMN_DEFS.filter(c => colCfg.levels[c.key]);
    const activeParticipantCols = PARTICIPANT_PDF_COLUMN_DEFS.filter(c => colCfg.participants[c.key]);

    const levels = comp.levels || [];
    const evaluators = sortByArabicName(comp.evaluators || []);
    const participants = sortByArabicName(comp.participants || []);
    const compCategories = resolveCompetitionErrorCategories(comp);
    const compErrors = resolveCompetitionErrors(comp);

    showToast?.('جارِ تجهيز وثيقة إعدادات المسابقة وتقسيم اللجان بصيغة PDF...', 'info');

    const crestDataUrls = await getOfficialCrestDataUrls();
    const portraitCrestsBanner = buildOfficialCrestsBannerHtml({
      variant: 'portrait',
      crestDataUrls,
    });

    const passageModeLabel =
      comp.passageMode === 'international'
        ? 'تصنيف المسابقات العالمية (الأكثر صعوبة / متوسطة / الأقل)'
        : comp.passageMode === 'manual'
        ? `التحديد اليدوي للمشرف (${(comp.manualPassages || []).length} نطاق)`
        : 'المقاطع العشوائية المتوازنة';

    const dateStr = new Date().toLocaleDateString('ar-OM', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });

    const evaluatorsHeaderHtml = activeEvalCols
      .map(c => `<th style="${c.thStyle}">${escapePdfHtml(c.label)}</th>`)
      .join('');

    const evaluatorsRowsHtml =
      activeEvalCols.length === 0
        ? ''
        : evaluators.length > 0
        ? evaluators
            .map((ev, idx) => {
              const info = getEvaluatorAssignedLevelsInfo(ev, levels, participants);
              const badgesHtml = info.assignedLevels
                .map(
                  l =>
                    `<span style="display:inline-block;background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0;border-radius:6px;padding:2px 8px;margin:2px;font-size:11px;font-weight:800;">${escapePdfHtml(l.name)}</span>`
                )
                .join(' ');
              const allowedEditCount = (ev.allowedEditLevelIds || []).length;
              const editPermHtml =
                allowedEditCount > 0
                  ? `<span style="color:#047857;font-weight:800;font-size:10px;background:#ecfdf5;padding:2px 6px;border-radius:4px;border:1px solid #a7f3d0;">مسموح (${allowedEditCount})</span>`
                  : `<span style="color:#64748b;font-weight:700;font-size:10px;background:#f1f5f9;padding:2px 6px;border-radius:4px;border:1px solid #cbd5e1;">مقفل بعد الحفظ</span>`;

              const effectivePin = getEffectiveEvaluatorPassword(comp, ev);
              const isSharedMode = getCompetitionPasswordMode(comp) === 'shared';
              const cellMap: Record<keyof SetupPdfColumnConfig['evaluators'], string> = {
                index: `<td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:center;font-weight:800;">${idx + 1}</td>`,
                name: `<td style="padding:8px 10px;border:1px solid #cbd5e1;font-weight:800;color:#0f172a;">${escapePdfHtml(ev.name)}</td>`,
                pin: `<td dir="ltr" style="padding:8px 10px;border:1px solid #cbd5e1;text-align:center;font-family:monospace;font-weight:900;color:#b45309;background:#fffbeb;">${escapePdfHtml(effectivePin)}${isSharedMode ? '<div dir="rtl" style="font-family:sans-serif;font-size:9px;color:#047857;margin-top:2px;">موحدة</div>' : ''}</td>`,
                levels: `<td style="padding:8px 10px;border:1px solid #cbd5e1;">${badgesHtml || 'جميع المستويات'}</td>`,
                levelsCount: `<td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:center;font-weight:800;">${info.assignedLevels.length} من ${levels.length}</td>`,
                editPerm: `<td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:center;">${editPermHtml}</td>`,
                studentsCount: `<td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:center;font-weight:800;color:#047857;">${info.participantsCount}</td>`,
              };

              return `
                <tr style="background:${idx % 2 === 0 ? '#ffffff' : '#f8fafc'};">
                  ${activeEvalCols.map(c => cellMap[c.key]).join('')}
                </tr>
              `;
            })
            .join('')
        : `<tr><td colspan="${activeEvalCols.length}" style="padding:14px;border:1px solid #cbd5e1;text-align:center;color:#64748b;font-weight:700;">لا يوجد مقيمون مضافون لهذه المسابقة حالياً</td></tr>`;

    const levelsHeaderHtml = activeLevelCols
      .map(c => `<th style="${c.thStyle}">${escapePdfHtml(c.label)}</th>`)
      .join('');

    const levelsRowsHtml =
      activeLevelCols.length === 0
        ? ''
        : levels.length > 0
        ? levels
            .map((lvl, idx) => {
              const levelEvaluators = evaluators.filter(ev => {
                const ids = Array.isArray(ev.levelIds) ? ev.levelIds.map(Number) : [];
                const inCommittee = (lvl.committees || []).some(c =>
                  (c.evaluatorIds || []).map(Number).includes(Number(ev.id))
                );
                return ids.length === 0 || ids.includes(Number(lvl.id)) || inCommittee;
              });
              const levelParticipantsCount = participants.filter(
                p => Number(p.levelId) === Number(lvl.id)
              ).length;
              const headEval = getLevelHeadEvaluator(comp, lvl);
              const evalBadges =
                levelEvaluators.length > 0
                  ? levelEvaluators
                      .map(e => {
                        const isHead = headEval && Number(headEval.id) === Number(e.id);
                        return `<span style="display:inline-block;background:${
                          isHead ? '#fef3c7' : '#eff6ff'
                        };color:${isHead ? '#92400e' : '#1e40af'};border:1px solid ${
                          isHead ? '#f59e0b' : '#bfdbfe'
                        };border-radius:6px;padding:2px 8px;margin:2px;font-size:11px;font-weight:800;">${
                          isHead ? '★ ' : ''
                        }${escapePdfHtml(e.name)}${isHead ? ' (رئيس المستوى)' : ''}</span>`;
                      })
                      .join(' ')
                  : `<span style="color:#dc2626;font-size:11px;font-weight:700;">لم يسند مقيمون بعد</span>`;

              const cellMap: Record<keyof SetupPdfColumnConfig['levels'], string> = {
                index: `<td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:center;font-weight:800;">${idx + 1}</td>`,
                name: `<td style="padding:8px 10px;border:1px solid #cbd5e1;font-weight:800;color:#064e3b;"><div>${escapePdfHtml(lvl.name)}</div>${
                  headEval
                    ? `<div style="font-size:10px;color:#b45309;margin-top:2px;">★ رئيس المستوى: ${escapePdfHtml(headEval.name)}</div>`
                    : ''
                }</td>`,
                juzs: `<td style="padding:8px 10px;border:1px solid #cbd5e1;font-weight:700;">${escapePdfHtml(formatJuzsOrSurahsDisplay(lvl.juzsOrSurahs))}</td>`,
                segments: `<td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:center;font-weight:800;">${lvl.segmentsCount} مقاطع × ${lvl.linesPerSegment} أسطر</td>`,
                maxScore: `<td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:center;font-weight:800;">${lvl.maxScore}</td>`,
                participants: `<td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:center;font-weight:800;color:#047857;">${levelParticipantsCount}</td>`,
                evaluators: `<td style="padding:8px 10px;border:1px solid #cbd5e1;">${evalBadges}</td>`,
              };

              return `
                <tr style="background:${idx % 2 === 0 ? '#ffffff' : '#f8fafc'};">
                  ${activeLevelCols.map(c => cellMap[c.key]).join('')}
                </tr>
              `;
            })
            .join('')
        : '';

    const errorsBadgesHtml = compErrors
      .map(err => {
        const cat = compCategories.find(
          c => c.id === err.category || c.name === err.category
        );
        return `<div style="display:inline-flex;align-items:center;gap:6px;background:#fff1f2;border:1px solid #fecdd3;border-radius:8px;padding:5px 10px;margin:3px;">
          <span style="font-weight:900;color:#881337;font-size:12px;">${escapePdfHtml(err.name)}</span>
          <span dir="ltr" style="font-weight:800;color:#be123c;font-size:11px;">(-${err.deduction})</span>
          <span style="background:#ffe4e6;color:#9f1239;padding:1px 6px;border-radius:4px;font-size:10px;font-weight:700;">صنف: ${escapePdfHtml(cat?.name || err.category || 'حفظ')}</span>
        </div>`;
      })
      .join('');

    const participantsHeaderHtml = activeParticipantCols
      .map(c => `<th style="${c.thStyle}">${escapePdfHtml(c.label)}</th>`)
      .join('');

    const participantsRowsHtml =
      participants.length > 0 && activeParticipantCols.length > 0
        ? participants
            .map((p, idx) => {
              const lvl = levels.find(l => Number(l.id) === Number(p.levelId));
              const cellMap: Record<keyof SetupPdfColumnConfig['participants'], string> = {
                requestNumber: `<td style="padding:6px 8px;border:1px solid #cbd5e1;text-align:center;font-weight:700;">${escapePdfHtml(p.requestNumber || idx + 1)}</td>`,
                name: `<td style="padding:6px 8px;border:1px solid #cbd5e1;font-weight:800;">${escapePdfHtml(p.name)}</td>`,
                civilId: `<td dir="ltr" style="padding:6px 8px;border:1px solid #cbd5e1;text-align:center;">${escapePdfHtml(p.civilId || '-')}</td>`,
                phone: `<td dir="ltr" style="padding:6px 8px;border:1px solid #cbd5e1;text-align:center;">${escapePdfHtml(p.phone || '-')}</td>`,
                gender: `<td style="padding:6px 8px;border:1px solid #cbd5e1;text-align:center;">${escapePdfHtml(p.gender || '-')}</td>`,
                wilayat: `<td style="padding:6px 8px;border:1px solid #cbd5e1;text-align:center;">${escapePdfHtml(p.wilayat || '-')}</td>`,
                level: `<td style="padding:6px 8px;border:1px solid #cbd5e1;font-weight:800;color:#065f46;">${escapePdfHtml(lvl?.name || '-')}</td>`,
                juzs: `<td style="padding:6px 8px;border:1px solid #cbd5e1;font-size:11px;">${escapePdfHtml(formatJuzsOrSurahsDisplay(p.juzsOrSurahs || lvl?.juzsOrSurahs || ''))}</td>`,
              };
              return `
                <tr style="background:${idx % 2 === 0 ? '#ffffff' : '#f8fafc'};">
                  ${activeParticipantCols.map(c => cellMap[c.key]).join('')}
                </tr>
              `;
            })
            .join('')
        : '';

    const sectionTitleStyle =
      'background:#064e3b;color:#ffffff;padding:8px 14px;border-radius:8px;font-size:14px;font-weight:900;margin:16px 0 8px 0;display:flex;align-items:center;justify-content:space-between;';
    const tableStyle =
      'width:100%;border-collapse:collapse;font-size:12px;page-break-inside:auto;background:#ffffff;';

    const evaluatorsSectionMarkup =
      activeEvalCols.length > 0
        ? `
        <!-- أولاً: جدول المقيمين والمستويات المسندة لكل مقيم -->
        <div class="section-title pdf-avoid-break" style="${sectionTitleStyle}">
          <span>أولاً: بيانات المقيمين وتوزيع المستويات المسندة لكل مقيم</span>
          <span style="font-size: 11px; color: #fde68a;">إجمالي المقيمين: ${evaluators.length}</span>
        </div>
        <table style="${tableStyle}">
          <thead>
            <tr style="background: #ecfdf5; color: #064e3b;">
              ${evaluatorsHeaderHtml}
            </tr>
          </thead>
          <tbody>
            ${evaluatorsRowsHtml}
          </tbody>
        </table>`
        : '';

    const levelsSectionMarkup =
      activeLevelCols.length > 0
        ? `
        <!-- ثانياً: جدول المستويات وتقسيم لجان التقييم -->
        <div class="section-title pdf-avoid-break" style="${sectionTitleStyle}">
          <span>ثانياً: إعدادات المستويات وتقسيم لجان المقيمين حسب كل مستوى</span>
          <span style="font-size: 11px; color: #fde68a;">إجمالي المستويات: ${levels.length}</span>
        </div>
        <table style="${tableStyle}">
          <thead>
            <tr style="background: #ecfdf5; color: #064e3b;">
              ${levelsHeaderHtml}
            </tr>
          </thead>
          <tbody>
            ${levelsRowsHtml}
          </tbody>
        </table>`
        : '';

    const overviewMarkup = `
      <div style="border: 2px solid #065f46; border-radius: 14px; padding: 14px; background: #ffffff; color: #0f172a; font-family: 'Tajawal', 'Cairo', sans-serif; direction: rtl; text-align: right; box-sizing: border-box;">
        <!-- الترويسة الرسمية بالشعارات الثلاثة (محافظة الظاهرة • المسابقة • وزارة الأوقاف) -->
        ${portraitCrestsBanner}
        <!-- شريط عنوان الوثيقة وبيانات المسابقة -->
        <div style="background: linear-gradient(135deg, #064e3b, #0f2347); color: #ffffff; padding: 13px 18px; border-radius: 0 0 12px 12px; border: 1px solid rgba(212,175,55,0.6); border-top: none; border-bottom: 4px solid #d4af37; display: flex; justify-content: space-between; align-items: center; gap: 16px;">
          <div>
            <div style="font-size: 11.5px; color: #fcd34d; font-weight: 800;">سلطنة عُمان • وزارة الأوقاف والشؤون الدينية</div>
            <div style="font-size: 11.5px; color: #e2e8f0; font-weight: 700; margin-bottom: 5px;">إدارة الأوقاف والشؤون الدينية بمحافظة الظاهرة</div>
            <div style="font-size: 19px; font-weight: 900; color: #ffffff;">وثيقة إعدادات ومراجعة المسابقة وتوزيع اللجان</div>
            <div style="font-size: 13.5px; font-weight: 800; color: #fde68a; margin-top: 2px;">${escapePdfHtml(comp.name)} ${comp.seasonText ? `— ${escapePdfHtml(comp.seasonText)}` : ''}</div>
          </div>
          <div style="text-align: left; font-size: 11px; color: #e2e8f0; line-height: 1.7; flex-shrink: 0;">
            <div><strong>تاريخ الإصدار:</strong> ${escapePdfHtml(dateStr)}</div>
            <div><strong>حالة المسابقة:</strong> ${comp.isActive ? 'مفعّلة للمقيمين' : 'غير مفعّلة'}</div>
            <div><strong>نظام المقاطع:</strong> ${escapePdfHtml(passageModeLabel)}</div>
          </div>
        </div>

        <!-- ملخص الإحصائيات السريع -->
        <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 12px;">
          <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 10px; padding: 10px; text-align: center;">
            <div style="font-size: 11px; color: #166534; font-weight: 800;">إجمالي المستويات</div>
            <div style="font-size: 20px; color: #14532d; font-weight: 900;">${levels.length}</div>
          </div>
          <div style="background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 10px; padding: 10px; text-align: center;">
            <div style="font-size: 11px; color: #1e40af; font-weight: 800;">إجمالي المقيمين</div>
            <div style="font-size: 20px; color: #1e3a8a; font-weight: 900;">${evaluators.length}</div>
          </div>
          <div style="background: #fffbeb; border: 1px solid #fde68a; border-radius: 10px; padding: 10px; text-align: center;">
            <div style="font-size: 11px; color: #92400e; font-weight: 800;">إجمالي المتسابقين</div>
            <div style="font-size: 20px; color: #78350f; font-weight: 900;">${participants.length}</div>
          </div>
          <div style="background: #fff1f2; border: 1px solid #fecdd3; border-radius: 10px; padding: 10px; text-align: center;">
            <div style="font-size: 11px; color: #9f1239; font-weight: 800;">بنود خصم الأخطاء</div>
            <div style="font-size: 20px; color: #881337; font-weight: 900;">${compErrors.length}</div>
          </div>
        </div>

        ${evaluatorsSectionMarkup}
        ${levelsSectionMarkup}

        <!-- ثالثاً: بنود خصم الأخطاء المعتمدة -->
        <div class="section-title pdf-avoid-break" style="${sectionTitleStyle}">
          <span>ثالثاً: إعدادات أزرار وأصناف خصم الأخطاء في المسابقة</span>
          <span style="font-size: 11px; color: #fde68a;">موحدة لجميع مستويات المسابقة</span>
        </div>
        <div class="pdf-avoid-break" style="border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; background: #f8fafc;">
          ${errorsBadgesHtml}
        </div>
      </div>
    `;

    const safeName = (comp.name || 'المسابقة').replace(/[\\/:*?"<>|]/g, '_');
    const fileName = `إعدادات_ومراجعة_${safeName}`;

    if (await isServerPdfAvailable()) {
      const serverParticipantsSection =
        participants.length > 0 && activeParticipantCols.length > 0
          ? `
        <div style="border: 2px solid #065f46; border-radius: 14px; padding: 14px; background: #ffffff; margin-top: 16px; page-break-before: always;">
          ${portraitCrestsBanner}
          <div class="section-title" style="${sectionTitleStyle};margin-top:8px;">
            <span>رابعاً: كشف المتسابقين المسجلين في المسابقة</span>
            <span style="font-size: 11px; color: #fde68a;">إجمالي المتسابقين: ${participants.length}</span>
          </div>
          <table style="${tableStyle}">
            <thead>
              <tr style="background: #ecfdf5; color: #064e3b;">
                ${participantsHeaderHtml}
              </tr>
            </thead>
            <tbody>
              ${participantsRowsHtml}
            </tbody>
          </table>
        </div>`
          : '';

      const fullServerHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <base href="${window.location.origin}/" />
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap" rel="stylesheet">
  <style>
    @page { size: A4 portrait; margin: 8mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { margin: 0; padding: 0; font-family: 'Tajawal', 'Cairo', sans-serif; direction: rtl; text-align: right; color: #0f172a; background: #ffffff; }
    tr { page-break-inside: avoid; break-inside: avoid; }
    thead { display: table-header-group; }
  </style>
</head>
<body dir="rtl">
  <div id="root">${overviewMarkup}${serverParticipantsSection}</div>
</body>
</html>`;

      const downloaded = await tryServerPdfDownload(fullServerHtml, 'portrait', fileName);
      if (downloaded) {
        showToast?.('تم تصدير وثيقة إعدادات المسابقة بصيغة PDF بنجاح!', 'success');
        return;
      }
    }

    // تصدير هجين فائق السرعة وعالي الدقة للمتصفح وNetlify (حتى لأكثر من 1000 متسابق في ثوانٍ معدودة):
    // 1. الأقسام الإعدادية والتنسيقية (المقيمون والمستويات والأخطاء) عبر DOM بدقة عالية
    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const overviewContainer = document.createElement('div');
    overviewContainer.style.width = '990px';
    overviewContainer.style.background = '#ffffff';
    overviewContainer.setAttribute('dir', 'rtl');
    overviewContainer.innerHTML = overviewMarkup;

    await appendDomElementToJsPdf({
      pdf,
      element: overviewContainer,
      orientation: 'portrait',
      renderWidthPx: 990,
      marginMm: 6,
      atomicSelector: 'tr, .section-title, .pdf-avoid-break',
      startOnNewPage: false,
      inlineStyledOnly: true,
    });

    // 2. كشف المتسابقين (500 - 1000+ متسابق) عبر محرك الجداول عالي الدقة 2x Retina بسرعة فائقة
    if (participants.length > 0 && activeParticipantCols.length > 0) {
      const levelById = new Map<number, CompetitionLevel>();
      levels.forEach(l => levelById.set(Number(l.id), l));

      const rawTotalW = Math.max(1, activeParticipantCols.reduce((s, c) => s + c.widthPx, 0));
      let usedW = 0;
      const normalizedCols = activeParticipantCols.map((col, idx) => {
        const w =
          idx === activeParticipantCols.length - 1
            ? Math.max(40, 990 - usedW)
            : Math.max(36, Math.round((col.widthPx / rawTotalW) * 990));
        usedW += w;
        return {
          header: col.label,
          widthPx: w,
          align: col.align,
          dir: col.dir,
          bold: col.bold,
          color: col.color,
          fontSize: col.fontSize,
        };
      });

      const tableRows: string[][] = participants.map((p, idx) => {
        const lvl = levelById.get(Number(p.levelId));
        const valMap: Record<keyof SetupPdfColumnConfig['participants'], string> = {
          requestNumber: String(p.requestNumber || idx + 1),
          name: p.name || '-',
          civilId: p.civilId || '-',
          phone: p.phone || '-',
          gender: p.gender || '-',
          wilayat: p.wilayat || '-',
          level: lvl?.name || '-',
          juzs: formatJuzsOrSurahsDisplay(p.juzsOrSurahs || lvl?.juzsOrSurahs || '') || '-',
        };
        return activeParticipantCols.map(c => valMap[c.key]);
      });

      await appendHighResArabicTableToPdf({
        pdf,
        startOnNewPage: true,
        marginMm: 6,
        sectionTitle: 'رابعاً: كشف المتسابقين المسجلين في المسابقة',
        sectionSubtitle: `إجمالي المتسابقين: ${participants.length}`,
        runningHeaderTitle: comp.name || 'إعدادات المسابقة',
        showOfficialCrestsHeader: true,
        columns: normalizedCols,
        rows: tableRows,
      });
    }

    pdf.save(`${sanitizePdfFileName(fileName)}.pdf`);
    showToast?.('تم تصدير وثيقة إعدادات المسابقة بصيغة PDF بنجاح!', 'success');
  } catch (e) {
    console.error('Setup PDF export error:', e);
    showToast?.('تعذر تصدير PDF، يرجى المحاولة مرة أخرى', 'error');
  } finally {
    isExportingSetupPdf = false;
  }
}

function SetupPdfColumnsModal({
  isOpen,
  columns,
  onChange,
  onExportNow,
  onClose,
}: {
  isOpen: boolean;
  columns: SetupPdfColumnConfig;
  onChange: (next: SetupPdfColumnConfig) => void;
  onExportNow: () => void;
  onClose: () => void;
}) {
  if (!isOpen) return null;

  const counts = countVisibleSetupPdfColumns(columns);

  const toggleEvaluatorCol = (key: keyof SetupPdfColumnConfig['evaluators']) => {
    onChange({
      ...columns,
      evaluators: { ...columns.evaluators, [key]: !columns.evaluators[key] },
    });
  };

  const toggleLevelCol = (key: keyof SetupPdfColumnConfig['levels']) => {
    onChange({
      ...columns,
      levels: { ...columns.levels, [key]: !columns.levels[key] },
    });
  };

  const toggleParticipantCol = (key: keyof SetupPdfColumnConfig['participants']) => {
    onChange({
      ...columns,
      participants: { ...columns.participants, [key]: !columns.participants[key] },
    });
  };

  const setGroupAll = (
    group: 'evaluators' | 'levels' | 'participants',
    visible: boolean
  ) => {
    if (group === 'evaluators') {
      const next = { ...columns.evaluators };
      EVALUATOR_PDF_COLUMN_DEFS.forEach(c => {
        next[c.key] = visible;
      });
      onChange({ ...columns, evaluators: next });
    } else if (group === 'levels') {
      const next = { ...columns.levels };
      LEVEL_PDF_COLUMN_DEFS.forEach(c => {
        next[c.key] = visible;
      });
      onChange({ ...columns, levels: next });
    } else {
      const next = { ...columns.participants };
      PARTICIPANT_PDF_COLUMN_DEFS.forEach(c => {
        next[c.key] = visible;
      });
      onChange({ ...columns, participants: next });
    }
  };

  const applyAllVisible = () => {
    const next = cloneDefaultSetupPdfColumns();
    next.evaluators.pin = true;
    onChange(next);
  };

  const applyDefaultWithoutPin = () => {
    onChange(cloneDefaultSetupPdfColumns());
  };

  const applyPublicSafePreset = () => {
    const next = cloneDefaultSetupPdfColumns();
    next.evaluators.pin = false;
    next.participants.civilId = false;
    next.participants.phone = false;
    onChange(next);
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[100] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] overflow-hidden bg-white dark:bg-slate-900 rounded-2xl border-2 border-amber-300 dark:border-amber-700/70 shadow-2xl flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 sm:px-5 sm:py-4 bg-gradient-to-l from-[#064e3b] to-[#0f2347] text-white flex items-center justify-between gap-3 border-b-2 border-amber-400">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-black flex items-center gap-2">
              <Columns3 size={18} className="text-amber-300 shrink-0" />
              <span>تحديد الأعمدة الظاهرة في ملف PDF لإعدادات المسابقة</span>
            </h3>
            <p className="text-[11px] sm:text-xs font-bold text-amber-100/90 mt-0.5">
              اختر الأعمدة التي ترغب في إظهارها أو إخفائها في التصدير ({counts.visible} من {counts.total} عمود ظاهر حالياً)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition cursor-pointer shrink-0"
            aria-label="إغلاق"
          >
            <X size={18} />
          </button>
        </div>

        {/* Presets */}
        <div className="px-4 py-2.5 sm:px-5 bg-amber-50/70 dark:bg-slate-800/80 border-b border-amber-200/70 dark:border-slate-700 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-black text-slate-600 dark:text-slate-300 ml-1">
            اختصارات سريعة:
          </span>
          <button
            type="button"
            onClick={applyDefaultWithoutPin}
            className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-black transition cursor-pointer"
          >
            الافتراضي (إخفاء رمز الدخول)
          </button>
          <button
            type="button"
            onClick={applyPublicSafePreset}
            className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-black transition cursor-pointer"
          >
            نسخة النشر العام (إخفاء الرمز + المدني + الهاتف)
          </button>
          <button
            type="button"
            onClick={applyAllVisible}
            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-600 text-[11px] font-bold transition cursor-pointer"
          >
            إظهار الكل (مع رمز الدخول)
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {/* 1. Evaluators */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs sm:text-sm font-black text-emerald-900 dark:text-emerald-300">
                أولاً: أعمدة جدول المقيمين
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setGroupAll('evaluators', true)}
                  className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  إظهار الكل
                </button>
                <span className="text-slate-300 dark:text-slate-600">|</span>
                <button
                  type="button"
                  onClick={() => setGroupAll('evaluators', false)}
                  className="text-[11px] font-bold text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
                >
                  إخفاء الجدول
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-3 gap-2">
              {EVALUATOR_PDF_COLUMN_DEFS.map(col => {
                const active = columns.evaluators[col.key];
                return (
                  <button
                    key={col.key}
                    type="button"
                    onClick={() => toggleEvaluatorCol(col.key)}
                    className={`min-h-[40px] px-3 py-2 rounded-xl border text-right text-xs font-extrabold flex items-center justify-between gap-2 transition cursor-pointer ${
                      active
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-950 dark:bg-emerald-950/60 dark:border-emerald-700 dark:text-emerald-200'
                        : 'bg-white border-slate-200 text-slate-400 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-500 line-through'
                    }`}
                  >
                    <span className="truncate">{col.label}</span>
                    {active ? (
                      <Eye size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <EyeOff size={15} className="text-slate-400 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Levels */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs sm:text-sm font-black text-emerald-900 dark:text-emerald-300">
                ثانياً: أعمدة جدول المستويات واللجان
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setGroupAll('levels', true)}
                  className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  إظهار الكل
                </button>
                <span className="text-slate-300 dark:text-slate-600">|</span>
                <button
                  type="button"
                  onClick={() => setGroupAll('levels', false)}
                  className="text-[11px] font-bold text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
                >
                  إخفاء الجدول
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-3 gap-2">
              {LEVEL_PDF_COLUMN_DEFS.map(col => {
                const active = columns.levels[col.key];
                return (
                  <button
                    key={col.key}
                    type="button"
                    onClick={() => toggleLevelCol(col.key)}
                    className={`min-h-[40px] px-3 py-2 rounded-xl border text-right text-xs font-extrabold flex items-center justify-between gap-2 transition cursor-pointer ${
                      active
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-950 dark:bg-emerald-950/60 dark:border-emerald-700 dark:text-emerald-200'
                        : 'bg-white border-slate-200 text-slate-400 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-500 line-through'
                    }`}
                  >
                    <span className="truncate">{col.label}</span>
                    {active ? (
                      <Eye size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <EyeOff size={15} className="text-slate-400 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Participants */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs sm:text-sm font-black text-emerald-900 dark:text-emerald-300">
                ثالثاً: أعمدة كشف المتسابقين
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setGroupAll('participants', true)}
                  className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  إظهار الكل
                </button>
                <span className="text-slate-300 dark:text-slate-600">|</span>
                <button
                  type="button"
                  onClick={() => setGroupAll('participants', false)}
                  className="text-[11px] font-bold text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
                >
                  إخفاء الكشف
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-4 gap-2">
              {PARTICIPANT_PDF_COLUMN_DEFS.map(col => {
                const active = columns.participants[col.key];
                return (
                  <button
                    key={col.key}
                    type="button"
                    onClick={() => toggleParticipantCol(col.key)}
                    className={`min-h-[40px] px-3 py-2 rounded-xl border text-right text-xs font-extrabold flex items-center justify-between gap-2 transition cursor-pointer ${
                      active
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-950 dark:bg-emerald-950/60 dark:border-emerald-700 dark:text-emerald-200'
                        : 'bg-white border-slate-200 text-slate-400 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-500 line-through'
                    }`}
                  >
                    <span className="truncate">{col.label}</span>
                    {active ? (
                      <Eye size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <EyeOff size={15} className="text-slate-400 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 sm:px-5 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 font-black text-xs sm:text-sm cursor-pointer transition"
          >
            حفظ وإغلاق
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onExportNow();
            }}
            className="min-h-[42px] px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer transition active:scale-95"
          >
            <Printer size={16} />
            <span>تصدير الإعدادات PDF بالأعمدة المختارة</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export default function CompetitionManager({
  onOpenPassagesPage,
  onOpenEvaluatorsPage,
  resetToListTrigger,
}: {
  onOpenPassagesPage?: () => void;
  onOpenEvaluatorsPage?: () => void;
  resetToListTrigger?: number;
} = {}) {
  const context = useContext(AppContext);
  if (!context) return null;

  const {
    competitions,
    updateCompetitions,
    setCompetitionsLocally,
    globalEvaluators,
    activeCompetitionId,
    setActiveCompetitionId,
    showToast,
    isLoadingFirebase,
    firebaseConnectionStatus,
    darkMode,
    toggleDarkMode,
  } = context;

  // عند فتح صفحة تبويب المسابقات القرآنية، نظهر أولاً قائمة المسابقات المسجلة، وعند النقر على أي مسابقة أو قلم التعديل تظهر تفاصيلها
  const [isViewingDetails, setIsViewingDetails] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<
    'general' | 'settings' | 'evaluators' | 'participants' | 'round2' | 'reports' | 'attendance'
  >('settings');
  const [setupPdfColumns, setSetupPdfColumns] = useState<SetupPdfColumnConfig>(() =>
    loadSetupPdfColumns()
  );
  const [showSetupPdfColumnsModal, setShowSetupPdfColumnsModal] = useState<boolean>(false);
  const [liveShareModalCompId, setLiveShareModalCompId] = useState<string | null>(null);
  const [livePreviewTarget, setLivePreviewTarget] = useState<{
    compId: string;
    token: string;
  } | null>(null);
  const [showRestoreArchiveModal, setShowRestoreArchiveModal] = useState<boolean>(false);
  const [deletedArchiveCount, setDeletedArchiveCount] = useState<number>(0);
  const [pendingActivationSwitch, setPendingActivationSwitch] = useState<{
    targetComp: Competition;
    currentlyActiveComps: Competition[];
  } | null>(null);
  const [isRecoveringCloudSync, setIsRecoveringCloudSync] = useState<boolean>(false);

  const handleChangeSetupPdfColumns = (next: SetupPdfColumnConfig) => {
    setSetupPdfColumns(next);
    saveSetupPdfColumns(next);
  };

  const setupPdfColCounts = countVisibleSetupPdfColumns(setupPdfColumns);

  React.useEffect(() => {
    let isMounted = true;
    listDeletedCompetitionBackupsFromCloud()
      .then(list => {
        if (isMounted) setDeletedArchiveCount(list.length);
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, []);

  React.useEffect(() => {
    if (resetToListTrigger !== undefined && resetToListTrigger > 0) {
      setIsViewingDetails(false);
    }
  }, [resetToListTrigger]);

  const handleDeleteCompetitionWithBackup = async (id: string) => {
    const targetComp = competitions.find(c => c.id === id);
    if (!targetComp) return;

    const archiveResult = await archiveDeletedCompetitionToCloud(
      targetComp,
      'حذف مسابقة من لوحة المشرف',
      { downloadToDevice: true }
    );

    if (!archiveResult.ok) {
      throw new Error(
        'تعذر حفظ النسخة الاحتياطية الإلزامية على الجهاز قبل الحذف. يرجى المحاولة مرة أخرى لضمان عدم فقدان المسابقة.'
      );
    }

    updateCompetitions(competitions.filter(c => c.id !== id));
    if (activeCompetitionId === id) {
      setActiveCompetitionId(null);
      setIsViewingDetails(false);
    }
    setDeletedArchiveCount(prev => prev + 1);
    showToast(
      `تم حفظ وتنزيل نسخة احتياطية كاملة على جهازك وحذف مسابقة «${targetComp.name}» بنجاح (ويمكن استعادتها من سجل الاستعادة المحلي)`,
      'success'
    );
  };

  const handleRestoreCompetitionFromArchive = (restoredComp: Competition) => {
    const hasSameId = competitions.some(c => String(c.id) === String(restoredComp.id));
    const hasAnotherActive = competitions.some(c => c.isActive);
    const compToInsert: Competition = hasSameId
      ? {
          ...restoredComp,
          id: String(Date.now()),
          name: `${restoredComp.name} (مستعادة)`,
          isActive: hasAnotherActive ? false : Boolean(restoredComp.isActive),
        }
      : {
          ...restoredComp,
          isActive: hasAnotherActive ? false : Boolean(restoredComp.isActive),
        };

    updateCompetitions([compToInsert, ...competitions]);
  };

  const activeCompetition = competitions.find(c => c.id === activeCompetitionId);

  const handleCreateCompetition = (
    name: string,
    options?: CreateCompetitionOptions,
    openDetailsImmediately: boolean = false
  ) => {
    const sourceComp = options?.sourceCompetitionId
      ? competitions.find(c => c.id === options.sourceCompetitionId)
      : undefined;

    const baseTime = Date.now();
    const hasAlreadyActiveCompetition = competitions.some(c => c.isActive);

    const compErrorCategories: CompetitionErrorCategory[] =
      DEFAULT_ERROR_CATEGORIES.map(c => ({ ...c }));
    const compErrors: CompetitionErrorType[] =
      DEFAULT_COMPETITION_ERRORS.map(e => ({ ...e }));

    const defaultLevels: CompetitionLevel[] = [
      {
        id: 1,
        name: 'المستوى الأول (خمسة أجزاء)',
        juzsOrSurahs: 'الأجزاء: من 1 إلى 5',
        segmentsCount: 5,
        linesPerSegment: 7,
        maxScore: 100,
        errorCategories: compErrorCategories.map(c => ({ ...c })),
        errors: compErrors.map(e => ({ ...e })),
      },
    ];

    const effectiveName = name.trim() || (options?.copyName && sourceComp?.name ? sourceComp.name : '');
    if (!effectiveName) return;

    const newComp: Competition = sourceComp
      ? {
          ...applyCompetitionSettingsCopy({
            sourceComp,
            options,
            overrideName: effectiveName,
          }),
          isActive: !hasAlreadyActiveCompetition,
          liveShare:
            options?.copyPassageAndOtherSettings && sourceComp.liveShare
              ? {
                  ...sourceComp.liveShare,
                  enabled: false,
                  token: generateLiveShareToken(12),
                  updatedAt: baseTime,
                }
              : undefined,
        }
      : {
          id: baseTime.toString(),
          name: effectiveName,
          seasonText: 'الموسم الثالث عشر - لعام 1447 هـ / 2026 م',
          isActive: !hasAlreadyActiveCompetition,
          evaluatorPasswordMode: 'shared',
          sharedEvaluatorPassword: '1234',
          passageMode: 'random',
          manualPassages: [],
          errors: compErrors,
          errorCategories: compErrorCategories,
          levels: defaultLevels,
          evaluators: [],
          participants: [],
          evaluations: [],
        };

    // وضع أحدث مسابقة في أعلى القائمة
    updateCompetitions([newComp, ...competitions]);
    setActiveCompetitionId(newComp.id);
    setActiveTab('settings');

    if (openDetailsImmediately) {
      setIsViewingDetails(true);
    }

    const inactiveHint = hasAlreadyActiveCompetition
      ? ' (أُضيفت غير مفعّلة لوجود مسابقة أخرى مفعّلة حالياً، ويمكنك تفعيلها متى شئت)'
      : '';

    if (sourceComp) {
      showToast(
        `تم نسخ الإعدادات المختارة من "${sourceComp.name}" إلى "${effectiveName}" بنجاح!${inactiveHint}`,
        'success'
      );
    } else {
      showToast(
        `تمت إضافة المسابقة الجديدة أعلى القائمة بنجاح!${inactiveHint}`,
        'success'
      );
    }
  };

  const handleUpdateActiveComp = (updatedComp: Competition) => {
    updateCompetitions(
      competitions.map(c => (c.id === updatedComp.id ? updatedComp : c))
    );
  };

  const handleToggleCompetitionActive = (compId: string, targetState?: boolean) => {
    const targetComp = competitions.find(c => c.id === compId);
    if (!targetComp) return;
    const nextActive = targetState !== undefined ? targetState : !targetComp.isActive;

    // منع تفعيل أكثر من مسابقة في نفس الوقت — طلب تأكيد المشرف قبل إلغاء تفعيل السابقة
    if (nextActive) {
      const otherActiveComps = competitions.filter(c => c.id !== compId && c.isActive);
      if (otherActiveComps.length > 0) {
        setPendingActivationSwitch({
          targetComp,
          currentlyActiveComps: otherActiveComps,
        });
        return;
      }

      updateCompetitions(
        competitions.map(c => ({
          ...c,
          isActive: c.id === compId,
        }))
      );
      if ((targetComp.participants || []).length === 0) {
        showToast(
          `تم تفعيل «${targetComp.name}»، تنبيه: لا يوجد بها متسابقون حالياً! افتح المسابقة واضغط على زر استعادة الـ 526 متسابقاً وتوزيع اللجان.`,
          'info'
        );
      } else {
        showToast(
          `تم تفعيل المسابقة "${targetComp.name}"! يمكن للمقيمين الآن تسجيل الدخول والاطلاع على أسماء المشاركين.`,
          'success'
        );
      }
      return;
    }

    updateCompetitions(
      competitions.map(c =>
        c.id === compId ? { ...c, isActive: false } : c
      )
    );
    showToast(
      `تم إيقاف تفعيل المسابقة "${targetComp.name}". لن يتمكن المقيمون من الدخول أو رؤية أسماء المشاركين.`,
      'info'
    );
  };

  const handleConfirmActivationSwitch = () => {
    if (!pendingActivationSwitch) return;
    const { targetComp, currentlyActiveComps } = pendingActivationSwitch;
    updateCompetitions(
      competitions.map(c => ({
        ...c,
        isActive: c.id === targetComp.id,
      }))
    );
    const prevNames = currentlyActiveComps.map(c => `«${c.name}»`).join(' و ');
    setPendingActivationSwitch(null);
    if ((targetComp.participants || []).length === 0) {
      showToast(
        `تم تفعيل «${targetComp.name}» وإيقاف ${prevNames} — تنبيه: لا يوجد متسابقون في المسابقة المفعّلة حالياً، افتحها لاستعادة كشف الـ 526 وتوزيع اللجان.`,
        'info'
      );
    } else {
      showToast(
        `تم إلغاء تفعيل ${prevNames} وتفعيل مسابقة «${targetComp.name}» بنجاح!`,
        'success'
      );
    }
  };

  const liveShareModalComp = liveShareModalCompId
    ? competitions.find(c => c.id === liveShareModalCompId) || null
    : null;

  const handleSyncAndRecoverEvaluations = async (compId: string) => {
    if (isRecoveringCloudSync) return;
    setIsRecoveringCloudSync(true);
    try {
      const res = await recoverCloudEvaluationsFromFirestore(compId, {
        healCloudIfRecovered: true,
      });
      if (res.ok) {
        if (res.competitions && res.competitions.length > 0) {
          setCompetitionsLocally(res.competitions);
        }
        if (res.recoveredCount > 0 || res.flushedPendingCount > 0) {
          showToast(
            `تمت المزامنة الكاملة! تم جلب (${res.recoveredCount}) تقييم ورفع (${res.flushedPendingCount}) تقييم — الإجمالي في الداشبورد والتقارير الآن: (${res.totalEvaluations}) تقييم.`,
            'success'
          );
        } else {
          showToast(
            `تم تحديث البيانات من جميع مصادر السحابة وتحديث الداشبورد والتقارير (إجمالي التقييمات: ${res.totalEvaluations}).`,
            'success'
          );
        }
      } else {
        showToast(res.error || 'تعذر الاتصال بالسحابة حالياً، حاول مرة أخرى.', 'error');
      }
    } finally {
      setIsRecoveringCloudSync(false);
    }
  };

  const liveShareOverlays = (
    <>
      {liveShareModalComp && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-6"
          onClick={() => setLiveShareModalCompId(null)}
          dir="rtl"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl sm:rounded-3xl max-w-2xl w-full shadow-2xl overflow-hidden max-h-[94vh] flex flex-col"
          >
            <div className="px-3.5 py-3 sm:px-6 sm:py-3.5 bg-[#09152C] text-white flex items-start sm:items-center justify-between gap-2.5 border-b border-[#D4AF37]/50">
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-[#F3E5AB]">
                  إعدادات رابط المتابعة المباشرة (الداشبورد)
                </div>
                <h3 className="font-black text-sm sm:text-base leading-snug break-words">
                  {liveShareModalComp.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setLiveShareModalCompId(null)}
                className="min-h-[36px] min-w-[36px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition shrink-0"
                aria-label="إغلاق"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-2.5 sm:p-5 overflow-y-auto">
              <LiveShareControlPanel
                comp={liveShareModalComp}
                onUpdate={handleUpdateActiveComp}
                onPreview={(compId, token) => {
                  setLiveShareModalCompId(null);
                  setLivePreviewTarget({ compId, token });
                }}
                showToast={showToast}
                compact
              />
            </div>
          </div>
        </div>
      )}

      {livePreviewTarget && (
        <div className="fixed inset-0 z-[9998] overflow-y-auto bg-[#FAF8F5] dark:bg-[#070E1C]">
          <LiveExecutiveDashboard
            competitionId={livePreviewTarget.compId}
            token={livePreviewTarget.token}
            competitions={competitions}
            isLoadingFirebase={isLoadingFirebase}
            firebaseConnectionStatus={firebaseConnectionStatus}
            darkMode={darkMode}
            onToggleDarkMode={toggleDarkMode}
            isPreviewMode={true}
            onExitPreview={() => setLivePreviewTarget(null)}
            onSyncData={() => handleSyncAndRecoverEvaluations(livePreviewTarget.compId)}
            isSyncingData={isRecoveringCloudSync}
          />
        </div>
      )}

      <DeletedCompetitionsRestoreModal
        isOpen={showRestoreArchiveModal}
        onClose={() => setShowRestoreArchiveModal(false)}
        existingCompetitions={competitions}
        onRestoreCompetition={handleRestoreCompetitionFromArchive}
        showToast={showToast}
        onEntriesCountChange={setDeletedArchiveCount}
      />

      {/* نافذة تأكيد تبديل المسابقة المفعّلة (منع تفعيل أكثر من مسابقة في نفس الوقت) */}
      {pendingActivationSwitch && (
        <div
          className="fixed inset-0 z-[10005] flex justify-center items-center p-3 sm:p-6 overflow-hidden animate-in fade-in duration-200"
          role="dialog"
          aria-modal="true"
          dir="rtl"
        >
          <div
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setPendingActivationSwitch(null)}
            aria-hidden="true"
          />
          <div
            className="relative bg-white dark:bg-slate-900 rounded-3xl shadow-2xl w-[94vw] sm:w-full max-w-md border-2 border-amber-400/50 dark:border-amber-600/50 z-[10006] overflow-hidden animate-in zoom-in-95 duration-200"
            onClick={e => e.stopPropagation()}
          >
            <div className="bg-gradient-to-l from-amber-600 via-amber-500 to-emerald-700 p-4 sm:p-5 text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-white/20 border border-white/30 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5 text-white" />
                </div>
                <h3 className="text-sm sm:text-base font-black leading-snug">
                  تأكيد تبديل المسابقة المفعّلة
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingActivationSwitch(null)}
                className="p-1.5 rounded-full hover:bg-white/20 transition cursor-pointer shrink-0"
                aria-label="إغلاق"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-3.5">
              <p className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-200 leading-relaxed">
                لا يمكن تفعيل أكثر من مسابقة واحدة في نفس الوقت. هل تريد إلغاء تفعيل المسابقة السابقة وتفعيل المسابقة الحالية بدلاً منها؟
              </p>

              <div className="space-y-2">
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 space-y-1">
                  <span className="text-[11px] font-black text-red-700 dark:text-red-300 block">
                    المسابقة المفعّلة حالياً (سيتم إلغاء تفعيلها):
                  </span>
                  {pendingActivationSwitch.currentlyActiveComps.map(c => (
                    <div
                      key={c.id}
                      className="text-xs sm:text-sm font-black text-red-950 dark:text-red-100 break-words"
                    >
                      • {c.name}
                    </div>
                  ))}
                </div>

                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 space-y-1">
                  <span className="text-[11px] font-black text-emerald-700 dark:text-emerald-300 block">
                    المسابقة المطلوب تفعيلها الآن:
                  </span>
                  <div className="text-xs sm:text-sm font-black text-emerald-950 dark:text-emerald-100 break-words">
                    ✓ {pendingActivationSwitch.targetComp.name}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={handleConfirmActivationSwitch}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 active:scale-95 text-white font-black text-xs sm:text-sm transition flex items-center justify-center gap-1.5 shadow-md cursor-pointer"
                >
                  <Check size={16} className="shrink-0" />
                  <span>إلغاء السابقة وتفعيل الحالية</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPendingActivationSwitch(null)}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 active:scale-95 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm transition flex items-center justify-center cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );

  if (!isViewingDetails || !activeCompetition) {
    return (
      <>
        <CompetitionGeneralSettings
          competitions={competitions}
          onCreate={handleCreateCompetition}
          onSelect={id => {
            setActiveCompetitionId(id);
            setIsViewingDetails(true);
          }}
          onToggleActive={id => handleToggleCompetitionActive(id)}
          onOpenLiveShare={id => setLiveShareModalCompId(id)}
          onDelete={handleDeleteCompetitionWithBackup}
          deletedArchiveCount={deletedArchiveCount}
          onOpenRestoreArchive={() => setShowRestoreArchiveModal(true)}
        />
        {liveShareOverlays}
      </>
    );
  }

  return (
    <div
      className="bg-white dark:bg-slate-900 rounded-2xl shadow-lg p-3.5 sm:p-6 min-h-[560px] text-slate-800 dark:text-slate-100 border border-emerald-100/80 dark:border-slate-800"
      dir="rtl"
    >
      <div className="flex flex-col gap-3.5 mb-4 sm:mb-6 border-b border-slate-100 dark:border-slate-800 pb-4">
        {/* الصف العلوي: اسم المسابقة وحالتها بالكامل + زر العودة في الحاسوب */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Award size={22} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-400">
                  المسابقة المفتوحة للتعديل والإدارة:
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black whitespace-nowrap ${
                    activeCompetition.isActive
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                      : 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 border border-red-300 dark:border-red-800'
                  }`}
                >
                  {activeCompetition.isActive
                    ? '● مفعّلة للمقيمين'
                    : '○ غير مفعّلة (محجوبة عن المقيمين)'}
                </span>
              </div>
              <h2 className="text-base sm:text-2xl font-black text-emerald-950 dark:text-emerald-300 leading-snug break-words mt-0.5">
                {activeCompetition.name}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsViewingDetails(false)}
            className="hidden sm:inline-flex min-h-[44px] text-xs sm:text-sm bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold py-2 px-4 rounded-xl items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>العودة لقائمة المسابقات</span>
            <ChevronRight size={16} className="rotate-180 shrink-0" />
          </button>
        </div>

        {/* شريط الإجراءات السريعة — شبكة عمودين مريحة للهاتف وصف أفقي رحب للحاسوب */}
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2">
          <button
            type="button"
            onClick={() => exportCompetitionSetupExcel(activeCompetition, showToast)}
            className="min-h-[44px] text-xs font-black py-2 px-3 rounded-xl flex items-center justify-center gap-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 transition active:scale-95 cursor-pointer whitespace-nowrap"
            title="تصدير كافة بيانات إعداد المسابقة وتوزيع المقيمين بصيغة إكسل"
          >
            <FileSpreadsheet size={15} className="shrink-0" />
            <span>تصدير Excel</span>
          </button>

          <button
            type="button"
            onClick={() => exportCompetitionSetupPDF(activeCompetition, showToast, setupPdfColumns)}
            className="min-h-[44px] text-xs font-black py-2 px-3 rounded-xl flex items-center justify-center gap-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800 transition active:scale-95 cursor-pointer whitespace-nowrap"
            title="تصدير وطباعة بيانات إعداد المسابقة وتوزيع المقيمين بصيغة PDF"
          >
            <Printer size={15} className="shrink-0" />
            <span>تصدير PDF</span>
          </button>

          <button
            type="button"
            onClick={() => exportCommitteesDistributionPDF(activeCompetition, showToast)}
            className="min-h-[44px] text-xs font-black py-2 px-3 rounded-xl flex items-center justify-center gap-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-300 dark:bg-indigo-950/60 dark:text-indigo-200 dark:border-indigo-800 transition active:scale-95 cursor-pointer whitespace-nowrap"
            title="تصدير كشف توزيع اللجان وأعضائها والمستويات ورؤساء المستويات بصيغة PDF"
          >
            <Users size={15} className="shrink-0" />
            <span>توزيع اللجان PDF</span>
          </button>

          <button
            type="button"
            onClick={() => exportCommitteeBlankGradingSheetsPDF(activeCompetition, showToast)}
            className="min-h-[44px] text-xs font-black py-2 px-3 rounded-xl flex items-center justify-center gap-1.5 bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-300 dark:bg-teal-950/60 dark:text-teal-200 dark:border-teal-800 transition active:scale-95 cursor-pointer whitespace-nowrap"
            title="تصدير كشوفات رصد درجات المتسابقين الفارغة لكل لجنة في كل مستوى (بأسماء المقيمين والمتوسط) بصيغة PDF"
          >
            <ClipboardList size={15} className="shrink-0" />
            <span>كشوفات الرصد PDF</span>
          </button>

          <button
            type="button"
            onClick={() => setShowSetupPdfColumnsModal(true)}
            className="min-h-[44px] text-xs font-black py-2 px-3 rounded-xl flex items-center justify-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 transition active:scale-95 cursor-pointer whitespace-nowrap"
            title="إظهار أو إخفاء الأعمدة في ملف PDF لإعدادات المسابقة"
          >
            <Columns3 size={15} className="text-amber-600 dark:text-amber-400 shrink-0" />
            <span>الأعمدة ({setupPdfColCounts.visible}/{setupPdfColCounts.total})</span>
          </button>

          <button
            type="button"
            onClick={() => setLiveShareModalCompId(activeCompetition.id)}
            className={`min-h-[44px] text-xs font-black py-2 px-2.5 sm:px-3.5 rounded-xl flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer border whitespace-nowrap ${
              activeCompetition.liveShare?.enabled
                ? 'bg-[#09152C] hover:bg-[#132A52] text-[#F3E5AB] border-[#D4AF37]/80 shadow-xs'
                : 'bg-sky-50 hover:bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-800'
            }`}
            title="إدارة رابط الداشبورد والحد الأقصى للمشاهدين المتزامنين"
          >
            <Monitor size={15} className="shrink-0" />
            <span>
              {activeCompetition.liveShare?.enabled
                ? 'لوحة المتابعة ✓'
                : 'لوحة المتابعة'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleToggleCompetitionActive(activeCompetition.id)}
            className={`min-h-[44px] text-xs font-black py-2 px-3 rounded-xl flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer border whitespace-nowrap ${
              activeCompetition.isActive
                ? 'bg-red-50 hover:bg-red-100 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-900/60'
                : 'bg-emerald-700 hover:bg-emerald-800 text-white border-emerald-700 shadow-xs'
            }`}
          >
            <Check size={15} className="shrink-0" />
            <span>
              {activeCompetition.isActive
                ? 'إيقاف المسابقة'
                : 'تفعيل المسابقة'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setIsViewingDetails(false)}
            className="sm:hidden col-span-2 min-h-[44px] text-xs bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold py-2 px-3.5 rounded-xl flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer whitespace-nowrap"
          >
            <span>العودة لقائمة المسابقات</span>
            <ChevronRight size={16} className="rotate-180 shrink-0" />
          </button>
        </div>
      </div>

      {/* أزرار التنقل بين صفحات المشرف داخل المسابقة — مصممة لشاشة الهاتف مع إظهار اسم كل زر بوضوح */}
      <div className="grid grid-cols-3 sm:flex sm:flex-wrap gap-1.5 sm:gap-2 mb-5 sm:mb-6 border-b border-slate-100 dark:border-slate-800 pb-4">
        <TabButton
          active={activeTab === 'general'}
          onClick={() => setActiveTab('general')}
          icon={<Sliders size={17} />}
          label="إعدادات عامة"
        />
        <TabButton
          active={activeTab === 'settings'}
          onClick={() => setActiveTab('settings')}
          icon={<Settings size={17} />}
          label={`المستويات (${(activeCompetition.levels || []).length})`}
        />
        {onOpenPassagesPage && (
          <TabButton
            active={false}
            onClick={onOpenPassagesPage}
            icon={<BookOpen size={17} />}
            label="المقاطع المقترحة"
          />
        )}
        <TabButton
          active={activeTab === 'evaluators'}
          onClick={() => setActiveTab('evaluators')}
          icon={<UserCheck size={17} />}
          label={`المقيمين (${(activeCompetition.evaluators || []).length})`}
        />
        <TabButton
          active={activeTab === 'participants'}
          onClick={() => setActiveTab('participants')}
          icon={<Users size={17} />}
          label={`المشاركين (${(activeCompetition.participants || []).length})`}
        />
        <TabButton
          active={activeTab === 'round2'}
          onClick={() => setActiveTab('round2')}
          icon={<Trophy size={17} />}
          label={
            getCompetitionActiveRound(activeCompetition) === 2
              ? 'التصفية الثانية ●'
              : 'التصفية الثانية'
          }
        />
        <TabButton
          active={activeTab === 'reports'}
          onClick={() => setActiveTab('reports')}
          icon={<FileText size={17} />}
          label="التقارير والنتائج"
        />
        <div className={onOpenPassagesPage ? 'col-span-3 sm:col-span-1' : ''}>
          <TabButton
            active={activeTab === 'attendance'}
            onClick={() => setActiveTab('attendance')}
            icon={<Award size={17} />}
            label="شهادات الحضور"
            fullWidthMobile={Boolean(onOpenPassagesPage)}
          />
        </div>
      </div>

      {/* تنبيه فوري عند فتح مسابقة بدون متسابقين لإتاحة استعادة كشف الـ 526 وتوزيع اللجان بضغطة زر */}
      {(activeCompetition.participants || []).length === 0 && (
        <div className="mb-4">
          <DhahirahCommitteeRestoreCard
            comp={activeCompetition}
            allCompetitions={competitions}
            globalEvaluators={globalEvaluators}
            onUpdate={handleUpdateActiveComp}
            showToast={showToast}
            compact={true}
          />
        </div>
      )}

      {/* Content */}
      <div className="mt-2 sm:mt-4">
        {activeTab === 'general' && (
          <CompetitionSettings
            comp={activeCompetition}
            allCompetitions={competitions}
            onUpdate={handleUpdateActiveComp}
            onToggleActive={targetState =>
              handleToggleCompetitionActive(activeCompetition.id, targetState)
            }
            onOpenPassagesPage={onOpenPassagesPage}
            setupPdfColumns={setupPdfColumns}
            onOpenSetupPdfColumns={() => setShowSetupPdfColumnsModal(true)}
            onPreviewLiveShare={(compId, token) =>
              setLivePreviewTarget({ compId, token })
            }
            onCloneCompetition={(newName, opts) =>
              handleCreateCompetition(
                newName,
                {
                  sourceCompetitionId: activeCompetition.id,
                  ...opts,
                },
                true
              )
            }
          />
        )}
        {activeTab === 'settings' && (
          <LevelEditor
            comp={activeCompetition}
            allCompetitions={competitions}
            onUpdate={handleUpdateActiveComp}
          />
        )}
        {activeTab === 'evaluators' && (
          <CompetitionEvaluators
            comp={activeCompetition}
            onUpdate={handleUpdateActiveComp}
            onOpenEvaluatorsPage={onOpenEvaluatorsPage}
            setupPdfColumns={setupPdfColumns}
            onOpenSetupPdfColumns={() => setShowSetupPdfColumnsModal(true)}
          />
        )}
        {activeTab === 'participants' && (
          <CompetitionParticipants
            comp={activeCompetition}
            onUpdate={handleUpdateActiveComp}
          />
        )}
        {activeTab === 'round2' && (
          <Round2Manager
            comp={activeCompetition}
            onUpdate={handleUpdateActiveComp}
            showToast={showToast}
          />
        )}
        {activeTab === 'reports' && (
          <CompetitionReports
            comp={activeCompetition}
            onUpdate={handleUpdateActiveComp}
          />
        )}
        {activeTab === 'attendance' && (
          <AttendanceCertificateTab
            comp={activeCompetition}
            allCompetitions={competitions}
            onUpdate={handleUpdateActiveComp}
            showToast={showToast}
            darkMode={darkMode}
            onToggleDarkMode={toggleDarkMode}
          />
        )}
      </div>

      <SetupPdfColumnsModal
        isOpen={showSetupPdfColumnsModal}
        columns={setupPdfColumns}
        onChange={handleChangeSetupPdfColumns}
        onExportNow={() => exportCompetitionSetupPDF(activeCompetition, showToast, setupPdfColumns)}
        onClose={() => setShowSetupPdfColumnsModal(false)}
      />
      {liveShareOverlays}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  label,
  fullWidthMobile,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  fullWidthMobile?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${
        fullWidthMobile
          ? 'w-full min-h-[44px] sm:min-h-[46px] flex-row gap-2 px-3 sm:px-4'
          : 'w-full sm:w-auto min-h-[54px] sm:min-h-[46px] flex-col sm:flex-row gap-1 sm:gap-2 px-1.5 sm:px-4'
      } flex items-center justify-center py-2 sm:py-2.5 rounded-xl font-black text-[11px] sm:text-sm transition-all active:scale-95 cursor-pointer text-center leading-tight ${
        active
          ? 'bg-emerald-700 text-white shadow-md shadow-emerald-700/20'
          : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
      }`}
    >
      <span className="shrink-0">{icon}</span>
      <span className="block whitespace-normal sm:whitespace-nowrap">{label}</span>
    </button>
  );
}

function CompetitionGeneralSettings({
  competitions,
  onCreate,
  onSelect,
  onToggleActive,
  onOpenLiveShare,
  onDelete,
  deletedArchiveCount,
  onOpenRestoreArchive,
}: {
  competitions: Competition[];
  onCreate: (
    n: string,
    options?: CreateCompetitionOptions,
    openDetailsImmediately?: boolean
  ) => void;
  onSelect: (id: string) => void;
  onToggleActive: (id: string) => void;
  onOpenLiveShare: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
  deletedArchiveCount: number;
  onOpenRestoreArchive: () => void;
}) {
  const [showAddForm, setShowAddForm] = useState<boolean>(competitions.length === 0);
  const [newName, setNewName] = useState('');
  const [sourceCompetitionId, setSourceCompetitionId] = useState<string>('');
  const [addCopyOptions, setAddCopyOptions] = useState<Required<CopyCompetitionSettingsOptions>>({
    ...DEFAULT_COPY_SETTINGS_OPTIONS,
  });

  // حالة النسخ السريع المباشر من بطاقة أي مسابقة مسجلة
  const [cloningCompId, setCloningCompId] = useState<string | null>(null);
  const [cloneNewName, setCloneNewName] = useState<string>('');
  const [cloneCopyOptions, setCloneCopyOptions] = useState<Required<CopyCompetitionSettingsOptions>>({
    ...DEFAULT_COPY_SETTINGS_OPTIONS,
  });
  const [deleteTargetComp, setDeleteTargetComp] = useState<Competition | null>(null);

  const selectedSourceComp = competitions.find(c => c.id === sourceCompetitionId);

  // ترتيب المسابقات بحيث تظهر أحدث مسابقة في الأعلى دائماً
  const sortedCompetitions = React.useMemo(() => {
    return [...competitions].sort((a, b) => {
      const numA = Number(a.id) || 0;
      const numB = Number(b.id) || 0;
      if (numB !== numA) return numB - numA;
      return competitions.indexOf(b) - competitions.indexOf(a);
    });
  }, [competitions]);

  return (
    <div
      className="bg-white dark:bg-slate-900 rounded-2xl shadow-lg p-4 sm:p-6 max-w-5xl mx-auto mt-2 sm:mt-4 text-slate-800 dark:text-slate-100 border border-emerald-100 dark:border-slate-800 space-y-5"
      dir="rtl"
    >
      {/* الرأس وزر إضافة مسابقة جديدة أعلى القائمة */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
        <div>
          <h2 className="text-lg sm:text-2xl font-black flex items-center gap-2 text-emerald-950 dark:text-emerald-300">
            <Award className="text-emerald-600 shrink-0" />
            <span>المسابقات القرآنية المسجلة ({competitions.length})</span>
          </h2>
          <p className="text-xs font-bold text-slate-500 dark:text-slate-400 mt-0.5">
            تظهر أحدث مسابقة في الأعلى — انقر على أي مسابقة أو على قلم التعديل لفتح تفاصيلها والتعديل عليها
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
          <button
            type="button"
            onClick={onOpenRestoreArchive}
            className="flex-1 sm:flex-initial min-h-[48px] px-3.5 sm:px-4 py-2.5 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition active:scale-95 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:hover:bg-amber-900/60 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800 cursor-pointer"
            title="عرض سجل المسابقات المحذوفة المحفوظة محلياً على الجهاز واستعادتها"
          >
            <History size={17} className="shrink-0" />
            <span>سجل الاستعادة</span>
            {deletedArchiveCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-amber-600 text-white text-[10px] font-black leading-none">
                {deletedArchiveCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowAddForm(prev => !prev)}
            className={`flex-1 sm:flex-initial min-h-[48px] px-4 sm:px-5 py-2.5 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition active:scale-95 shadow-md cursor-pointer shrink-0 ${
              showAddForm
                ? 'bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200'
                : 'bg-emerald-700 hover:bg-emerald-800 text-white'
            }`}
          >
            <Plus size={19} className={showAddForm ? 'rotate-45 transition-transform' : 'transition-transform'} />
            <span>{showAddForm ? 'إغلاق نموذج الإضافة' : 'إضافة مسابقة جديدة'}</span>
          </button>
        </div>
      </div>

      {/* نموذج إضافة مسابقة جديدة يظهر أعلى القائمة عند النقر على زر "إضافة مسابقة جديدة" */}
      {showAddForm && (
        <div className="p-4 sm:p-5 rounded-2xl bg-emerald-50/70 dark:bg-slate-800/70 border-2 border-emerald-300 dark:border-emerald-800/70 space-y-3.5 animate-in fade-in duration-150">
          <div className="flex items-center justify-between">
            <label className="block text-xs sm:text-sm font-black text-emerald-950 dark:text-emerald-300">
              إضافة مسابقة قرآنية جديدة
            </label>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              placeholder="مثال: المسابقة الرمضانية لحفظ القرآن الكريم..."
              className="flex-1 min-h-[48px] border border-slate-300 dark:border-slate-700 p-3 rounded-xl focus:ring-2 focus:ring-emerald-600 bg-white dark:bg-slate-900 font-bold text-sm sm:text-base"
            />
            <button
              type="button"
              onClick={() => {
                const resolved =
                  newName.trim() ||
                  (selectedSourceComp && addCopyOptions.copyName ? selectedSourceComp.name : '');
                if (resolved) {
                  onCreate(
                    resolved,
                    {
                      sourceCompetitionId: sourceCompetitionId || undefined,
                      ...addCopyOptions,
                    },
                    false
                  );
                  setNewName('');
                  setSourceCompetitionId('');
                  setAddCopyOptions({ ...DEFAULT_COPY_SETTINGS_OPTIONS });
                  setShowAddForm(false);
                }
              }}
              className="w-full sm:w-auto min-h-[48px] bg-emerald-700 hover:bg-emerald-800 text-white px-6 py-3 rounded-xl font-black flex items-center justify-center gap-2 transition active:scale-95 shadow-md cursor-pointer"
            >
              <Plus size={20} />
              <span>
                {sourceCompetitionId ? 'إضافة بنسخ الإعدادات' : 'إضافة المسابقة'}
              </span>
            </button>
          </div>

          {/* خيار نسخ الإعدادات والمستويات من مسابقة سابقة عند الإنشاء */}
          {competitions.length > 0 && (
            <div className="pt-2 border-t border-emerald-200/60 dark:border-slate-700 space-y-2.5">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                  <Copy size={14} className="text-emerald-700 dark:text-emerald-400" />
                  <span>نسخ إعدادات مسابقة سابقة (اختياري):</span>
                </label>
                <select
                  value={sourceCompetitionId}
                  onChange={e => setSourceCompetitionId(e.target.value)}
                  className="w-full min-h-[44px] border border-slate-300 dark:border-slate-700 p-2.5 rounded-xl bg-white dark:bg-slate-900 font-bold text-xs sm:text-sm"
                >
                  <option value="">
                    -- بدون نسخ (إنشاء مسابقة بإعدادات افتراضية جديدة) --
                  </option>
                  {sortedCompetitions.map(c => (
                    <option key={c.id} value={c.id}>
                      نسخ من: {c.name} ({(c.levels || []).length} مستويات • {(c.evaluators || []).length} مقيم)
                    </option>
                  ))}
                </select>
              </div>

              {selectedSourceComp && (
                <CopyCompetitionSettingsPanel
                  sourceComp={selectedSourceComp}
                  options={addCopyOptions}
                  onChange={setAddCopyOptions}
                  onApplyCopiedName={copiedName => {
                    if (!newName.trim()) {
                      setNewName(copiedName);
                    }
                  }}
                />
              )}
            </div>
          )}
        </div>
      )}

      {/* قائمة المسابقات المسجلة (الأحدث في الأعلى) */}
      {sortedCompetitions.length > 0 ? (
        <div className="space-y-3">
          {sortedCompetitions.map((comp, idx) => {
            const isCloningThis = cloningCompId === comp.id;
            const isNewest = idx === 0;
            return (
              <div
                key={comp.id}
                onClick={() => onSelect(comp.id)}
                className="group p-4 sm:p-5 border-2 border-slate-200 hover:border-emerald-500 dark:border-slate-700 dark:hover:border-emerald-500 rounded-2xl bg-slate-50/70 hover:bg-emerald-50/30 dark:bg-slate-800/60 dark:hover:bg-slate-800 transition-all cursor-pointer space-y-3 shadow-2xs hover:shadow-md"
              >
                <div className="flex flex-col gap-3.5">
                  {/* القسم العلوي للبطاقة: اسم المسابقة وشاراتها والموسم والإحصائيات بصفوف مريحة في الهاتف والكمبيوتر */}
                  <div className="min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-black text-base sm:text-xl text-emerald-950 dark:text-white group-hover:text-emerald-700 dark:group-hover:text-emerald-300 transition-colors leading-snug">
                        {comp.name}
                      </span>
                      {isNewest && (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800 whitespace-nowrap">
                          الأحدث
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black whitespace-nowrap ${
                          comp.isActive
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                            : 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 border border-red-300 dark:border-red-800'
                        }`}
                      >
                        {comp.isActive
                          ? '● مفعّلة للمقيمين'
                          : '○ غير مفعّلة (محجوبة عن المقيمين)'}
                      </span>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1.5 sm:gap-x-4 sm:gap-y-1">
                      {comp.seasonText && (
                        <div className="text-xs sm:text-sm font-bold text-amber-800 dark:text-amber-300">
                          {comp.seasonText}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                        <span className="whitespace-nowrap">
                          المستويات: {(comp.levels || []).length}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                          •
                        </span>
                        <span className="whitespace-nowrap">
                          المقيمين: {(comp.evaluators || []).length}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                          •
                        </span>
                        <span className="whitespace-nowrap">
                          المشاركين: {(comp.participants || []).length}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* شريط أزرار البطاقة: شبكة متناسقة من عمودين في الهاتف وصف أفقي متكامل في الحاسوب دون ضغط النص */}
                  <div
                    className="pt-3 border-t border-slate-200/80 dark:border-slate-700/70 grid grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2"
                    onClick={e => e.stopPropagation()}
                  >
                    {/* قلم التعديل لفتح تفاصيل المسابقة والتعديل عليها */}
                    <button
                      type="button"
                      onClick={() => onSelect(comp.id)}
                      className="min-h-[44px] bg-emerald-700 text-white hover:bg-emerald-800 px-3.5 sm:px-4 py-2.5 rounded-xl font-extrabold text-xs sm:text-sm transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer shadow-xs whitespace-nowrap"
                      title="فتح وتعديل تفاصيل المسابقة"
                    >
                      <Edit size={16} className="shrink-0" />
                      <span>تعديل</span>
                    </button>

                    {/* زر التفعيل / الإيقاف */}
                    <button
                      type="button"
                      onClick={() => onToggleActive(comp.id)}
                      className={`min-h-[44px] px-3 py-2.5 rounded-xl font-extrabold text-xs transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer border whitespace-nowrap ${
                        comp.isActive
                          ? 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800/60'
                          : 'bg-emerald-100 text-emerald-900 border-emerald-300 hover:bg-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700'
                      }`}
                      title={
                        comp.isActive
                          ? 'إيقاف تفعيل المسابقة'
                          : 'تفعيل المسابقة'
                      }
                    >
                      <Check size={15} className="shrink-0" />
                      <span>{comp.isActive ? 'إيقاف' : 'تفعيل'}</span>
                    </button>

                    {/* زر رابط المتابعة المباشرة (الداشبورد) */}
                    <button
                      type="button"
                      onClick={() => onOpenLiveShare(comp.id)}
                      className={`min-h-[44px] px-2.5 sm:px-3 py-2.5 rounded-xl font-extrabold text-xs transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer border ${
                        comp.liveShare?.enabled
                          ? 'bg-[#09152C] text-[#F3E5AB] border-[#D4AF37]/80 hover:bg-[#132A52]'
                          : 'bg-sky-50 text-sky-900 border-sky-200 hover:bg-sky-100 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-800/70'
                      }`}
                      title="إدارة رابط الداشبورد والحد الأقصى للمشاهدين المتزامنين"
                    >
                      <Monitor size={15} className="shrink-0" />
                      <span>
                        {comp.liveShare?.enabled
                          ? 'لوحة المتابعة ✓'
                          : 'لوحة المتابعة'}
                      </span>
                    </button>

                    {/* زر نسخ لمسابقة جديدة */}
                    <button
                      type="button"
                      onClick={() => {
                        if (isCloningThis) {
                          setCloningCompId(null);
                        } else {
                          setCloningCompId(comp.id);
                          setCloneNewName(`${comp.name} (نسخة جديدة)`);
                          setCloneCopyOptions({ ...DEFAULT_COPY_SETTINGS_OPTIONS });
                        }
                      }}
                      className={`min-h-[44px] px-3 py-2.5 rounded-xl font-extrabold text-xs transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer border whitespace-nowrap ${
                        isCloningThis
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800/60'
                      }`}
                      title="نسخ إعدادات هذه المسابقة لمسابقة جديدة"
                    >
                      <Copy size={15} className="shrink-0" />
                      <span>نسخ</span>
                    </button>

                    {/* زر الحذف */}
                    <button
                      type="button"
                      onClick={() => setDeleteTargetComp(comp)}
                      className="min-h-[44px] px-3 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 border border-red-200 dark:border-red-900/50 py-2.5 rounded-xl transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer font-extrabold text-xs whitespace-nowrap"
                      title="حذف المسابقة"
                    >
                      <Trash2 size={16} className="shrink-0" />
                      <span>حذف</span>
                    </button>
                  </div>
                </div>

                {/* نافذة النسخ السريع المضمنة لنسخ المسابقة بإعداداتها الكاملة أو المخصصة */}
                {isCloningThis && (
                  <div
                    onClick={e => e.stopPropagation()}
                    className="p-3.5 rounded-xl bg-amber-50/80 dark:bg-slate-900 border border-amber-300 dark:border-amber-800/70 space-y-3"
                  >
                    <div className="text-xs font-black text-amber-950 dark:text-amber-300 flex items-center gap-1.5">
                      <Copy size={15} />
                      <span>
                        نسخ إعدادات "{comp.name}" ({(comp.levels || []).length} مستويات) إلى مسابقة جديدة:
                      </span>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={cloneNewName}
                        onChange={e => setCloneNewName(e.target.value)}
                        placeholder="اسم المسابقة الجديدة..."
                        className="flex-1 min-h-[44px] border border-amber-300 dark:border-slate-700 p-2.5 rounded-xl bg-white dark:bg-slate-800 font-bold text-xs sm:text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const targetName =
                            cloneNewName.trim() ||
                            (cloneCopyOptions.copyName ? comp.name : '');
                          if (!targetName) return;
                          onCreate(
                            targetName,
                            {
                              sourceCompetitionId: comp.id,
                              ...cloneCopyOptions,
                            },
                            true
                          );
                          setCloningCompId(null);
                        }}
                        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer shadow-xs"
                      >
                        <Check size={16} />
                        <span>إنشاء النسخة والانتقال للتعديل</span>
                      </button>
                    </div>

                    <CopyCompetitionSettingsPanel
                      sourceComp={comp}
                      options={cloneCopyOptions}
                      onChange={setCloneCopyOptions}
                      compact
                      onApplyCopiedName={copiedName => setCloneNewName(copiedName)}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="p-8 text-center text-slate-500 dark:text-slate-400 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl font-bold text-sm">
          لا توجد مسابقات مسجلة حالياً. اضغط على زر "إضافة مسابقة جديدة" بالأعلى لإضافة أول مسابقة.
        </div>
      )}

      {/* نافذة التأكيد المحمية لحذف المسابقة مع النسخ الاحتياطي الإلزامي على الجهاز */}
      <ConfirmDeleteModal
        isOpen={!!deleteTargetComp}
        title="تأكيد حذف المسابقة مع حفظ نسخة على الجهاز"
        message="لحماية المسابقة من الحذف بالخطأ، يرجى تأكيد رغبتك في حذف هذه المسابقة وجميع بياناتها الحالية (المستويات، اللجان، المقيمين، المشاركين، التقييمات)."
        itemTitle={deleteTargetComp?.name}
        requireConfirmWord="حذف"
        backupNote="سيتم تلقائياً وبشكل إلزامي حفظ نسخة احتياطية كاملة من هذه المسابقة على جهازك (تنزيل ملف JSON + حفظها في سجل الاستعادة المحلي) قبل حذفها، دون استهلاك حصة فايربيس."
        confirmLabel="حفظ نسخة على الجهاز وحذف المسابقة"
        busyLabel="جاري حفظ النسخة على الجهاز..."
        cancelLabel="إلغاء وتراجع"
        onConfirm={async () => {
          if (deleteTargetComp) {
            await onDelete(deleteTargetComp.id);
          }
        }}
        onClose={() => setDeleteTargetComp(null)}
      />
    </div>
  );
}

function CompetitionSettings({
  comp,
  allCompetitions,
  onUpdate,
  onToggleActive,
  onOpenPassagesPage,
  setupPdfColumns,
  onOpenSetupPdfColumns,
  onPreviewLiveShare,
  onCloneCompetition,
}: {
  comp: Competition;
  allCompetitions: Competition[];
  onUpdate: (c: Competition) => void;
  onToggleActive: (targetState: boolean) => void;
  onOpenPassagesPage?: () => void;
  setupPdfColumns: SetupPdfColumnConfig;
  onOpenSetupPdfColumns: () => void;
  onPreviewLiveShare: (compId: string, token: string) => void;
  onCloneCompetition: (
    newName: string,
    options: CopyCompetitionSettingsOptions
  ) => void;
}) {
  const [name, setName] = useState(comp.name);
  const [seasonText, setSeasonText] = useState(comp.seasonText || 'الموسم الثالث عشر - لعام 1447 هـ / 2026 م');
  const [sharedPasswordInput, setSharedPasswordInput] = useState(getCompetitionSharedPassword(comp));
  const [showSharedPassword, setShowSharedPassword] = useState(false);
  const [cloneName, setCloneName] = useState(`${comp.name} (نسخة جديدة)`);
  const [cloneCopyOptions, setCloneCopyOptions] = useState<Required<CopyCompetitionSettingsOptions>>({
    ...DEFAULT_COPY_SETTINGS_OPTIONS,
  });
  const [importSourceCompId, setImportSourceCompId] = useState<string>('');
  const [importCopyOptions, setImportCopyOptions] = useState<Required<CopyCompetitionSettingsOptions>>({
    ...DEFAULT_COPY_SETTINGS_OPTIONS,
  });
  const context = useContext(AppContext);

  const passwordMode = getCompetitionPasswordMode(comp);
  const activeSharedPassword = getCompetitionSharedPassword(comp);
  const otherCompetitions = React.useMemo(
    () => (allCompetitions || []).filter(c => String(c.id) !== String(comp.id)),
    [allCompetitions, comp.id]
  );
  const selectedImportSourceComp = otherCompetitions.find(
    c => String(c.id) === String(importSourceCompId)
  );

  useEffect(() => {
    setName(comp.name);
    setSeasonText(comp.seasonText || 'الموسم الثالث عشر - لعام 1447 هـ / 2026 م');
    setSharedPasswordInput(getCompetitionSharedPassword(comp));
    setCloneName(`${comp.name} (نسخة جديدة)`);
  }, [comp.id, comp.name, comp.seasonText, comp.sharedEvaluatorPassword]);

  const handleSave = () => {
    if (!name.trim()) return;
    onUpdate({ ...comp, name: name.trim(), seasonText: seasonText.trim() });
    context?.showToast('تم حفظ الإعدادات العامة ونص الموسم!', 'success');
  };

  const handleSwitchPasswordMode = (nextMode: EvaluatorPasswordMode) => {
    if (nextMode === passwordMode) return;
    const cleanShared = sharedPasswordInput.trim() || activeSharedPassword || '1234';
    onUpdate({
      ...comp,
      evaluatorPasswordMode: nextMode,
      sharedEvaluatorPassword: cleanShared,
    });
    context?.showToast(
      nextMode === 'shared'
        ? `تم تفعيل كلمة المرور الموحدة لجميع مقيمي المسابقة (${cleanShared}).`
        : 'تم التبديل إلى نظام كلمة المرور الخاصة لكل مقيم (PIN).',
      'success'
    );
  };

  const handleSaveSharedPassword = () => {
    const cleanShared = sharedPasswordInput.trim();
    if (!cleanShared) {
      context?.showToast('يرجى إدخال كلمة مرور موحدة غير فارغة للمسابقة.', 'error');
      return;
    }
    onUpdate({
      ...comp,
      evaluatorPasswordMode: 'shared',
      sharedEvaluatorPassword: cleanShared,
    });
    context?.showToast('تم حفظ كلمة المرور الموحدة لجميع مقيمي المسابقة بنجاح!', 'success');
  };

  const handleCopySharedPassword = async () => {
    const textToCopy = sharedPasswordInput.trim() || activeSharedPassword;
    try {
      await navigator.clipboard.writeText(textToCopy);
      context?.showToast('تم نسخ كلمة المرور الموحدة للمسابقة!', 'success');
    } catch {
      context?.showToast(`كلمة المرور الموحدة: ${textToCopy}`, 'info');
    }
  };

  const handleCloneNow = () => {
    const resolvedName =
      cloneName.trim() || (cloneCopyOptions.copyName ? comp.name : '');
    if (!resolvedName) {
      context?.showToast('يرجى كتابة اسم للمسابقة الجديدة', 'error');
      return;
    }
    onCloneCompetition(resolvedName, cloneCopyOptions);
  };

  const handleApplyImportedSettings = () => {
    if (!selectedImportSourceComp) {
      context?.showToast('يرجى اختيار المسابقة المصدر أولاً', 'error');
      return;
    }
    const updatedComp = applyCompetitionSettingsCopy({
      sourceComp: selectedImportSourceComp,
      targetComp: comp,
      options: importCopyOptions,
    });
    onUpdate(updatedComp);
    context?.showToast(
      `تم نسخ الإعدادات المختارة من «${selectedImportSourceComp.name}» وتطبيقها على المسابقة الحالية مع الحفاظ الكامل على التقييمات!`,
      'success'
    );
  };

  const currentPassageMode = comp.passageMode || 'random';

  return (
    <div className="max-w-5xl space-y-6">
      {/* بطاقة رابط المتابعة المباشرة لمدير الأوقاف والمسؤولين وشاشات العرض */}
      <LiveShareControlPanel
        comp={comp}
        onUpdate={onUpdate}
        onPreview={onPreviewLiveShare}
        showToast={context?.showToast}
      />

      {/* بطاقة استعادة وحفظ توزيع اللجان والمقيمين الرسمي المعتمد لمسابقة محافظة الظاهرة */}
      <DhahirahCommitteeRestoreCard
        comp={comp}
        allCompetitions={context?.competitions || [comp]}
        globalEvaluators={context?.globalEvaluators || []}
        onUpdate={onUpdate}
        showToast={context?.showToast}
      />

      {/* بطاقة تصدير ومراجعة بيانات إعداد المسابقة وتقسيم المقيمين على المستويات */}
      <div className="p-4 sm:p-5 rounded-2xl border-2 border-emerald-300 dark:border-emerald-800/80 bg-gradient-to-br from-emerald-50/90 via-white to-amber-50/40 dark:from-slate-800/90 dark:via-slate-900 dark:to-slate-800/80 space-y-4 shadow-xs">
        <div className="flex flex-col gap-3.5 border-b border-emerald-200/80 dark:border-slate-700 pb-4">
          <div className="space-y-1">
            <h3 className="text-sm sm:text-base font-black text-emerald-950 dark:text-emerald-300 flex items-center gap-2 leading-snug">
              <Printer size={19} className="text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span>مراجعة وتصدير بيانات إعداد المسابقة وتقسيم المقيمين على المستويات</span>
            </h3>
            <p className="text-xs font-bold text-slate-600 dark:text-slate-300 leading-relaxed">
              تصدير شامل ومنسق لإعدادات المسابقة، المستويات، توزيع المقيمين ولجان التحكيم، بنود الخصم، وكشف المتسابقين بصيغتي Excel و PDF للطباعة أو المراجعة والاحتفاظ بها.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2">
            <button
              type="button"
              onClick={() => exportCompetitionSetupExcel(comp, context?.showToast)}
              className="min-h-[44px] px-3 sm:px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 sm:gap-2 transition active:scale-95 shadow-sm cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet size={16} className="shrink-0" />
              <span className="sm:hidden">تصدير Excel</span>
              <span className="hidden sm:inline">تصدير إعداد المسابقة (Excel)</span>
            </button>
            <button
              type="button"
              onClick={onOpenSetupPdfColumns}
              className="min-h-[44px] px-3 sm:px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer whitespace-nowrap"
              title="إظهار أو إخفاء الأعمدة في ملف PDF"
            >
              <Columns3 size={16} className="text-amber-600 dark:text-amber-400 shrink-0" />
              <span>أعمدة PDF</span>
            </button>
            <button
              type="button"
              onClick={() => exportCompetitionSetupPDF(comp, context?.showToast, setupPdfColumns)}
              className="col-span-2 sm:col-span-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition active:scale-95 shadow-sm cursor-pointer whitespace-nowrap"
            >
              <Printer size={17} className="shrink-0" />
              <span>تصدير / طباعة الإعدادات (PDF)</span>
            </button>
            <button
              type="button"
              onClick={() => exportCommitteesDistributionPDF(comp, context?.showToast)}
              className="col-span-2 sm:col-span-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition active:scale-95 shadow-sm cursor-pointer whitespace-nowrap"
              title="تصدير وثيقة توزيع اللجان وأعضائها والمستويات ورؤساء المستويات بصيغة PDF"
            >
              <Users size={17} className="shrink-0" />
              <span>تصدير توزيع اللجان (PDF)</span>
            </button>
            <button
              type="button"
              onClick={() => exportCommitteeBlankGradingSheetsPDF(comp, context?.showToast)}
              className="col-span-2 sm:col-span-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition active:scale-95 shadow-sm cursor-pointer whitespace-nowrap"
              title="تصدير كشوفات رصد درجات المتسابقين الفارغة لكل لجنة في كل مستوى (بأسماء المقيمين والمتوسط) للتوثيق الورقي الاحتياطي"
            >
              <ClipboardList size={17} className="shrink-0" />
              <span>تصدير كشوفات الرصد (PDF)</span>
            </button>
          </div>
        </div>

        {/* ملخص مراجعة تقسيم المقيمين حسب المستويات للمشرف */}
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <h4 className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <UserCheck size={16} className="text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span>بيانات المقيمين وتوزيعهم على المستويات ({(comp.evaluators || []).length} مقيم)</span>
            </h4>
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              يظهر لكل مقيم المستويات المسندة إليه بالتفصيل
            </span>
          </div>

          {(comp.evaluators || []).length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {sortByArabicName(comp.evaluators || []).map((ev, idx) => {
                const info = getEvaluatorAssignedLevelsInfo(
                  ev,
                  comp.levels || [],
                  comp.participants || []
                );
                return (
                  <div
                    key={ev.id}
                    className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-slate-700 flex flex-col justify-between gap-2 shadow-2xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-6 h-6 rounded-lg bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 text-xs font-black flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <span className="font-black text-xs sm:text-sm text-slate-900 dark:text-white truncate">
                          {ev.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/70 text-amber-900 dark:text-amber-300 font-mono text-[11px] font-black border border-amber-200 dark:border-amber-800">
                          {passwordMode === 'shared'
                            ? `موحدة: ${activeSharedPassword}`
                            : `الرمز: ${ev.pin || '-'}`}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] font-extrabold">
                          {info.participantsCount} متسابق
                        </span>
                      </div>
                    </div>

                    <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800">
                      <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
                        المستويات المسندة للمقيم ({info.assignedLevels.length} من {(comp.levels || []).length}):
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {info.assignedLevels.length > 0 ? (
                          info.assignedLevels.map(lvl => {
                            const lvlIndex = Math.max(
                              0,
                              (comp.levels || []).findIndex(l => l.id === lvl.id)
                            );
                            const lvlTheme = getLevelVisualTheme(lvlIndex);
                            return (
                              <span
                                key={lvl.id}
                                className={`px-2 py-0.5 rounded-lg text-[11px] font-black ${lvlTheme.accentBadge}`}
                              >
                                {lvl.name}
                              </span>
                            );
                          })
                        ) : (
                          <span className="text-xs font-bold text-slate-400">
                            لا توجد مستويات مضافة بعد
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-white/80 dark:bg-slate-900/60 border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs font-bold text-slate-500">
              لم يتم اختيار مقيمين لهذه المسابقة بعد. يمكنك إسنادهم وتحديد مستويات كل مقيم من تبويب "المقيمين".
            </div>
          )}
        </div>

        {/* بطاقات ملخص المستويات بإطار ولون مميز لكل مستوى لسهولة المتابعة في الهاتف والحاسوب */}
        {(comp.levels || []).length > 0 && (
          <div className="space-y-3 pt-3 border-t border-emerald-200/80 dark:border-slate-700">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Award size={16} className="text-amber-600 dark:text-amber-400" />
                <span>ملخص مستويات المسابقة ({(comp.levels || []).length} مستويات — كل مستوى بإطار ولون مميز)</span>
              </h4>
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                لتعديل بيانات أي مستوى انتقل لتبويب «المستويات» بالأعلى
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(comp.levels || []).map((lvl, lvlIdx) => {
                const lvlTheme = getLevelVisualTheme(lvlIdx);
                const lvlParticipantsCount = (comp.participants || []).filter(
                  p => Number(p.levelId) === Number(lvl.id)
                ).length;
                return (
                  <div
                    key={lvl.id}
                    className={`rounded-2xl overflow-hidden ${lvlTheme.outerFrame}`}
                  >
                    <div className={`px-3.5 py-2.5 flex items-center justify-between gap-2 ${lvlTheme.headerGradient}`}>
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`px-2 py-0.5 rounded-lg text-[11px] font-black shrink-0 ${lvlTheme.headerBadge}`}>
                          المستوى {lvlIdx + 1}
                        </span>
                        <span className="font-black text-xs sm:text-sm truncate">
                          {lvl.name}
                        </span>
                      </div>
                      <span className="px-2 py-0.5 rounded-lg bg-black/25 text-white text-[11px] font-black shrink-0">
                        {lvlParticipantsCount} متسابق
                      </span>
                    </div>
                    <div className="p-3 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-600 dark:text-slate-400">المقرر القرآني:</span>
                        <span className={`px-2 py-0.5 rounded-lg font-black text-[11px] ${lvlTheme.accentBadge}`}>
                          {formatJuzsOrSurahsDisplay(lvl.juzsOrSurahs) || 'غير محدد'}
                        </span>
                      </div>
                      {(() => {
                        const headEv = getLevelHeadEvaluator(comp, lvl);
                        return (
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-600 dark:text-slate-400 flex items-center gap-1">
                              <Crown size={13} className="text-amber-500 shrink-0" />
                              <span>رئيس المستوى:</span>
                            </span>
                            {headEv ? (
                              <span className="px-2 py-0.5 rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-800 font-black text-[11px]">
                                {headEv.name}
                              </span>
                            ) : (
                              <span className="text-[11px] font-bold text-slate-400">غير محدد</span>
                            )}
                          </div>
                        );
                      })()}
                      <div className="grid grid-cols-3 gap-1.5 pt-1 text-center">
                        <div className="p-1.5 rounded-lg bg-white/90 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700">
                          <span className="text-[10px] font-bold text-slate-500 block">المقاطع</span>
                          <span className="font-black text-xs text-slate-900 dark:text-white">{lvl.segmentsCount}</span>
                        </div>
                        <div className="p-1.5 rounded-lg bg-white/90 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700">
                          <span className="text-[10px] font-bold text-slate-500 block">الأسطر/مقطع</span>
                          <span className="font-black text-xs text-slate-900 dark:text-white">{lvl.linesPerSegment || 7}</span>
                        </div>
                        <div className="p-1.5 rounded-lg bg-white/90 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700">
                          <span className="text-[10px] font-bold text-slate-500 block">الدرجة العظمى</span>
                          <span className="font-black text-xs text-slate-900 dark:text-white">{lvl.maxScore}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className="w-full max-w-2xl space-y-6">
      {/* إدارة كلمات مرور المقيمين في هذه المسابقة */}
      <div className="p-4 sm:p-5 rounded-2xl border-2 border-amber-300 dark:border-amber-800/70 bg-gradient-to-br from-amber-50/70 via-white to-emerald-50/40 dark:from-slate-800/90 dark:via-slate-900 dark:to-slate-800/80 space-y-4 shadow-xs">
        <div className="space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <KeyRound size={20} className="text-amber-600 dark:text-amber-400 shrink-0" />
              <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white leading-snug">
                إدارة كلمات مرور المقيمين في هذه المسابقة
              </h3>
            </div>
            <span
              className={`self-start sm:self-auto px-3 py-1 rounded-full text-[11px] font-black shrink-0 whitespace-nowrap shadow-xs ${
                passwordMode === 'shared'
                  ? 'bg-emerald-700 text-white'
                  : 'bg-indigo-700 text-white'
              }`}
            >
              {passwordMode === 'shared' ? 'كلمة مرور موحدة (الافتراضي)' : 'كلمة مرور لكل مقيم'}
            </span>
          </div>
          <p className="text-xs font-bold text-slate-600 dark:text-slate-300 leading-relaxed block w-full">
            الافتراضي هو تعيين كلمة مرور واحدة موحدة لجميع المقيمين في هذه المسابقة، ويمكنك في أي وقت التبديل إلى كلمة مرور خاصة لكل مقيم.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => handleSwitchPasswordMode('shared')}
            className={`p-3.5 rounded-xl border-2 text-right transition cursor-pointer flex items-start gap-2.5 w-full ${
              passwordMode === 'shared'
                ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
            }`}
          >
            <div
              className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 ${
                passwordMode === 'shared'
                  ? 'border-white bg-white text-emerald-700'
                  : 'border-slate-300 dark:border-slate-600'
              }`}
            >
              {passwordMode === 'shared' && <Check size={13} strokeWidth={3} />}
            </div>
            <div className="space-y-0.5 min-w-0 flex-1">
              <div className="font-black text-xs sm:text-sm flex flex-wrap items-center gap-1.5">
                <span>كلمة مرور واحدة للمسابقة</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-md font-black ${
                    passwordMode === 'shared'
                      ? 'bg-white/20 text-white'
                      : 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
                  }`}
                >
                  الافتراضي
                </span>
              </div>
              <p
                className={`text-[11px] font-bold leading-snug ${
                  passwordMode === 'shared'
                    ? 'text-emerald-100'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                يدخل جميع المقيمين في هذه المسابقة بكلمة مرور واحدة محددة هنا
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchPasswordMode('individual')}
            className={`p-3.5 rounded-xl border-2 text-right transition cursor-pointer flex items-start gap-2.5 w-full ${
              passwordMode === 'individual'
                ? 'bg-indigo-700 text-white border-indigo-700 shadow-sm'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
            }`}
          >
            <div
              className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 ${
                passwordMode === 'individual'
                  ? 'border-white bg-white text-indigo-700'
                  : 'border-slate-300 dark:border-slate-600'
              }`}
            >
              {passwordMode === 'individual' && <Check size={13} strokeWidth={3} />}
            </div>
            <div className="space-y-0.5 min-w-0 flex-1">
              <div className="font-black text-xs sm:text-sm">
                كلمة مرور خاصة لكل مقيم
              </div>
              <p
                className={`text-[11px] font-bold leading-snug ${
                  passwordMode === 'individual'
                    ? 'text-indigo-100'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                يدخل كل مقيم برمز الدخول الخاص به (PIN) من بطاقة المقيم
              </p>
            </div>
          </button>
        </div>

        {passwordMode === 'shared' ? (
          <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-slate-700 space-y-3">
            <label className="block text-xs font-black text-slate-800 dark:text-slate-200">
              كلمة المرور الموحدة لجميع المقيمين في هذه المسابقة:
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <input
                  type={showSharedPassword ? 'text' : 'password'}
                  dir="ltr"
                  value={sharedPasswordInput}
                  onChange={e => setSharedPasswordInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveSharedPassword();
                    }
                  }}
                  placeholder="أدخل كلمة المرور الموحدة..."
                  className="w-full min-h-[46px] border-2 border-emerald-300 dark:border-slate-700 pr-3 pl-11 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-emerald-600 font-mono font-black text-base text-center tracking-wider text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowSharedPassword(prev => !prev)}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-500 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer"
                  title={showSharedPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                >
                  {showSharedPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCopySharedPassword}
                  className="min-h-[46px] px-3.5 py-2.5 rounded-xl bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/80 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-800 font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer"
                >
                  <Copy size={16} />
                  <span>نسخ</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveSharedPassword}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 transition active:scale-95 shadow-sm cursor-pointer"
                >
                  <Save size={16} />
                  <span>حفظ كلمة المرور</span>
                </button>
              </div>
            </div>
            <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 leading-relaxed">
              تقبل كلمة المرور أرقاماً أو حروفاً أو رموزاً. تبقى كلمات المرور الخاصة بكل مقيم محفوظة في الخلفية عند رغبتك بالتبديل لاحقاً.
            </p>
          </div>
        ) : (
          <div className="p-3.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/70 text-xs font-bold text-indigo-950 dark:text-indigo-200 leading-relaxed">
            تم تفعيل خيار <span className="font-black">كلمة مرور خاصة لكل مقيم</span>؛ حيث يسجل كل مقيم دخوله برمزه الخاص (PIN). يمكنك مراجعة أو تعديل رمز أي مقيم من تبويب <span className="font-black">«المقيمين»</span> بالأعلى.
          </div>
        )}
      </div>

      {/* خيار تفعيل المسابقة أو عدم التفعيل للمقيمين والمعلمين */}
      <div
        className={`p-4 sm:p-5 rounded-2xl border-2 space-y-3.5 transition ${
          comp.isActive
            ? 'border-emerald-300 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/20'
            : 'border-red-300 dark:border-red-900/60 bg-red-50/50 dark:bg-red-950/20'
        }`}
      >
        <div className="space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck
                size={20}
                className={`shrink-0 ${comp.isActive ? 'text-emerald-600' : 'text-red-600'}`}
              />
              <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white leading-snug">
                حالة تفعيل المسابقة للمقيمين والمعلمين
              </h3>
            </div>
            <span
              className={`self-start sm:self-auto px-3 py-1 rounded-full text-xs font-black shrink-0 whitespace-nowrap shadow-xs ${
                comp.isActive
                  ? 'bg-emerald-700 text-white'
                  : 'bg-red-600 text-white'
              }`}
            >
              {comp.isActive ? 'مفعّلة حالياً ✓' : 'غير مفعّلة ✕'}
            </span>
          </div>
          <p className="text-xs font-bold text-slate-600 dark:text-slate-300 leading-relaxed block w-full">
            إذا لم يتم تفعيل المسابقة: لن يتمكن المقيمون من تسجيل الدخول للتطبيق، ولن تظهر أسماء المشاركين للمعلمين/المقيمين حتى يتم تفعيلها.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => {
              if (!comp.isActive) {
                onToggleActive(true);
              }
            }}
            className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition cursor-pointer border-2 ${
              comp.isActive
                ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
            }`}
          >
            <Check size={17} />
            <span>تفعيل المسابقة (إتاحة الدخول والأسماء)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (comp.isActive) {
                onToggleActive(false);
              }
            }}
            className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition cursor-pointer border-2 ${
              !comp.isActive
                ? 'bg-red-600 text-white border-red-600 shadow-sm'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-red-400'
            }`}
          >
            <AlertTriangle size={17} />
            <span>عدم التفعيل (حجب الدخول والأسماء)</span>
          </button>
        </div>
      </div>

      <div className="p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/50 space-y-4">
        <div>
          <label className="block text-xs sm:text-sm font-black text-slate-700 dark:text-slate-300 mb-2">
            اسم المسابقة القرآنية الحالية
          </label>
          <input
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            className="w-full min-h-[48px] border border-slate-300 dark:border-slate-700 p-3 rounded-xl bg-white dark:bg-slate-900 focus:ring-2 focus:ring-emerald-600 font-bold text-sm sm:text-base"
          />
        </div>

        <div>
          <label className="block text-xs sm:text-sm font-black text-slate-700 dark:text-slate-300 mb-2">
            نص الموسم (يتم طباعته أعلى التقارير الرسمية تحت الديباجة)
          </label>
          <input
            type="text"
            value={seasonText}
            onChange={e => setSeasonText(e.target.value)}
            placeholder="مثال: الموسم الثالث عشر - لعام 1447 هـ / 2026 م"
            className="w-full min-h-[48px] border border-slate-300 dark:border-slate-700 p-3 rounded-xl bg-white dark:bg-slate-900 focus:ring-2 focus:ring-emerald-600 font-bold text-sm sm:text-base"
          />
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mt-1 block">
            هذا النص يظهر أسفل الديباجة الرسمية في كافة التقارير الشاملة والشهادات والرسوم البيانية عند التصدير للـ PDF
          </span>
        </div>

        <button
          type="button"
          onClick={handleSave}
          className="w-full sm:w-auto min-h-[48px] bg-emerald-700 text-white px-6 py-3 rounded-xl font-black flex items-center justify-center gap-2 hover:bg-emerald-800 transition active:scale-95 shadow-md cursor-pointer"
        >
          <Save size={18} />
          <span>حفظ التعديلات</span>
        </button>
      </div>

      {/* قسم اختيار تصنيف المقاطع المقترحة التي تظهر عند التقييم لهذه المسابقة */}
      <div className="p-4 sm:p-5 rounded-2xl border-2 border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-slate-800/60 space-y-4">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 flex items-center justify-center shrink-0 mt-0.5">
            <BookOpen size={18} />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-black text-emerald-950 dark:text-emerald-300">
              تصنيف المقاطع المقترحة المعتمدة للتقييم في هذه المسابقة
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
              اختر التبويب المعتمد لتوليد المقاطع التي تظهر للمقيمين أثناء التقييم، أو افتح صفحة المقاطع المقترحة لاستعراض الأجزاء وتخصيص النطاقات اليدوية.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2">
          {[
            {
              id: 'random' as const,
              title: '١. المقاطع العشوائية الحالية (الافتراضي)',
              desc: 'توزيع عشوائي متوازن لكل جزء وفق عدد الأسطر الفعلية المحددة.',
            },
            {
              id: 'international' as const,
              title: '٢. تصنيف المسابقات العالمية (الأكثر صعوبة / متوسطة / الأقل)',
              desc: 'تتناوب المقاطع تلقائياً من الفئات الثلاث في كل تقييم لضمان التنوع والعدالة.',
            },
            {
              id: 'manual' as const,
              title: `٣. التحديد اليدوي للمشرف (${(comp.manualPassages || []).length} نطاق مضاف)`,
              desc: 'تظهر المقاطع بالتناوب من النطاقات اليدوية التي يحددها المشرف لكل جزء.',
            },
          ].map(opt => {
            const isSelected = currentPassageMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onUpdate({ ...comp, passageMode: opt.id });
                  context?.showToast(`تم اعتماد "${opt.title}" للتقييم في المسابقة!`, 'success');
                }}
                className={`w-full text-right p-3 rounded-xl border-2 transition flex items-center justify-between gap-3 cursor-pointer ${
                  isSelected
                    ? 'border-emerald-700 bg-white dark:bg-slate-900 shadow-xs'
                    : 'border-slate-200 dark:border-slate-700 bg-white/60 dark:bg-slate-900/50 hover:border-emerald-300'
                }`}
              >
                <div>
                  <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white block">
                    {opt.title}
                  </span>
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mt-0.5">
                    {opt.desc}
                  </span>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-black shrink-0 ${
                    isSelected
                      ? 'bg-emerald-700 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isSelected ? 'معتمد ✓' : 'اختيار'}
                </span>
              </button>
            );
          })}
        </div>

        {onOpenPassagesPage && (
          <button
            type="button"
            onClick={onOpenPassagesPage}
            className="w-full min-h-[46px] bg-emerald-800 hover:bg-emerald-900 text-white px-4 py-2.5 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition active:scale-95 shadow-sm cursor-pointer"
          >
            <BookOpen size={17} />
            <span>فتح صفحة إدارة المقاطع المقترحة (التبويبات الثلاثة)</span>
          </button>
        )}
      </div>

      {/* قسم نسخ إعدادات هذه المسابقة بجميع عناصرها أو بشكل مخصص لمسابقة جديدة */}
      <div className="p-4 sm:p-5 rounded-2xl border-2 border-amber-200 dark:border-amber-900/50 bg-amber-50/50 dark:bg-slate-800/70 space-y-4">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0 mt-0.5">
            <Copy size={18} />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-black text-amber-950 dark:text-amber-300">
              نسخ إعدادات هذه المسابقة لمسابقة جديدة (كاملة أو مخصصة)
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              يمكنك نسخ جميع الإعدادات (الاسم، المستويات، المقيمين وأرقامهم السرية، توزيع اللجان، أزرار الأخطاء ودرجات الخصم، وغيرها) أو اختيار عناصر محددة.
            </p>
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
            اسم المسابقة الجديدة
          </label>
          <input
            type="text"
            value={cloneName}
            onChange={e => setCloneName(e.target.value)}
            placeholder="أدخل اسم المسابقة الجديدة..."
            className="w-full min-h-[46px] border border-amber-300 dark:border-slate-700 p-3 rounded-xl bg-white dark:bg-slate-900 font-bold text-sm"
          />
        </div>

        <CopyCompetitionSettingsPanel
          sourceComp={comp}
          options={cloneCopyOptions}
          onChange={setCloneCopyOptions}
          onApplyCopiedName={copiedName => setCloneName(copiedName)}
        />

        <button
          type="button"
          onClick={handleCloneNow}
          className="w-full sm:w-auto min-h-[48px] bg-amber-600 hover:bg-amber-700 text-white px-6 py-3 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition active:scale-95 shadow-md cursor-pointer"
        >
          <Copy size={18} />
          <span>نسخ لمسابقة جديدة والانتقال لتعديلها</span>
        </button>
      </div>

      {/* قسم جلب ونسخ الإعدادات من مسابقة أخرى إلى هذه المسابقة الحالية */}
      {otherCompetitions.length > 0 && (
        <div className="p-4 sm:p-5 rounded-2xl border-2 border-indigo-200 dark:border-indigo-900/50 bg-indigo-50/40 dark:bg-slate-800/70 space-y-4">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 flex items-center justify-center shrink-0 mt-0.5">
              <RefreshCw size={18} />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black text-indigo-950 dark:text-indigo-300">
                استيراد / نسخ إعدادات من مسابقة أخرى إلى هذه المسابقة الحالية
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                اختر مسابقة مصدر لجلب جميع إعداداتها أو أجزاء محددة منها (مثل أسماء المقيمين وأرقامهم السرية، توزيع اللجان، المستويات، أزرار الأخطاء...) إلى «{comp.name}» مع الحفاظ على التقييمات المرصودة.
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              اختر المسابقة التي تريد النسخ منها:
            </label>
            <select
              value={importSourceCompId}
              onChange={e => setImportSourceCompId(e.target.value)}
              className="w-full min-h-[46px] border border-indigo-300 dark:border-slate-700 p-2.5 rounded-xl bg-white dark:bg-slate-900 font-bold text-xs sm:text-sm"
            >
              <option value="">-- اختر المسابقة المصدر --</option>
              {otherCompetitions.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name} ({(c.levels || []).length} مستويات • {(c.evaluators || []).length} مقيم • {(c.participants || []).length} متسابق)
                </option>
              ))}
            </select>
          </div>

          {selectedImportSourceComp && (
            <>
              <CopyCompetitionSettingsPanel
                sourceComp={selectedImportSourceComp}
                options={importCopyOptions}
                onChange={setImportCopyOptions}
              />

              <button
                type="button"
                onClick={handleApplyImportedSettings}
                className="w-full sm:w-auto min-h-[48px] bg-indigo-700 hover:bg-indigo-800 text-white px-6 py-3 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition active:scale-95 shadow-md cursor-pointer"
              >
                <Check size={18} />
                <span>تطبيق الإعدادات المختارة على هذه المسابقة</span>
              </button>
            </>
          )}
        </div>
      )}
      </div>
    </div>
  );
}

function LevelEditor({
  comp,
  allCompetitions,
  onUpdate,
}: {
  comp: Competition;
  allCompetitions: Competition[];
  onUpdate: (c: Competition) => void;
}) {
  const [levels, setLevels] = useState<CompetitionLevel[]>(comp.levels || []);
  // إعدادات أزرار الخصم وأصنافها خاصة بالمسابقة كلها لجميع مستوياتها
  const [compErrorCategories, setCompErrorCategories] = useState<CompetitionErrorCategory[]>(() =>
    resolveCompetitionErrorCategories(comp)
  );
  const [compErrors, setCompErrors] = useState<CompetitionErrorType[]>(() =>
    resolveCompetitionErrors(comp)
  );
  // نص الأسماء المتعددة الأسطر لكل مستوى على حدة
  const [bulkNamesByLevel, setBulkNamesByLevel] = useState<Record<number, string>>({});
  const [targetImportLevelId, setTargetImportLevelId] = useState<number | null>(null);
  const [importFromCompId, setImportFromCompId] = useState<string>('');
  const [deleteConfirmLevel, setDeleteConfirmLevel] = useState<CompetitionLevel | null>(null);
  const [deleteConfirmError, setDeleteConfirmError] = useState<CompetitionErrorType | null>(null);
  const [deleteConfirmLevelParticipant, setDeleteConfirmLevelParticipant] = useState<{ id: number; name: string } | null>(null);
  const [deleteConfirmLevelAllParticipants, setDeleteConfirmLevelAllParticipants] = useState<CompetitionLevel | null>(null);
  const [editingLevelParticipant, setEditingLevelParticipant] = useState<CompetitionParticipant | null>(null);
  const [editingDeductions, setEditingDeductions] = useState<Record<string, string>>({});
  const [newCategoryName, setNewCategoryName] = useState<string>('');
  const [newCategoryColor, setNewCategoryColor] = useState<ErrorCategoryColorKey>('amber');
  const [activeCommitteeByLevel, setActiveCommitteeByLevel] = useState<Record<number, number>>({});
  const [selectedParticipantIdsByLevel, setSelectedParticipantIdsByLevel] = useState<Record<number, number[]>>({});
  const [showAddEvalInCommitteeByLevel, setShowAddEvalInCommitteeByLevel] = useState<Record<number, boolean>>({});
  const [selectedGlobalEvalForCommitteeByLevel, setSelectedGlobalEvalForCommitteeByLevel] = useState<Record<number, string>>({});
  const [newEvalNameByLevel, setNewEvalNameByLevel] = useState<Record<number, string>>({});
  const [newEvalPinByLevel, setNewEvalPinByLevel] = useState<Record<number, string>>({});
  const excelInputRef = useRef<HTMLInputElement>(null);
  const context = useContext(AppContext);
  const sortedGlobalEvaluators = React.useMemo(
    () => sortByArabicName(context?.globalEvaluators || []),
    [context?.globalEvaluators]
  );

  const otherCompetitions = (allCompetitions || []).filter(c => c.id !== comp.id);

  // تحديث المستويات وإعدادات أزرار الخصم عند تبديل المسابقة النشطة
  React.useEffect(() => {
    setLevels(comp.levels || []);
    setCompErrorCategories(resolveCompetitionErrorCategories(comp));
    setCompErrors(resolveCompetitionErrors(comp));
    setEditingDeductions({});
    setActiveCommitteeByLevel({});
    setSelectedParticipantIdsByLevel({});
    setShowAddEvalInCommitteeByLevel({});
  }, [comp.id]);

  // مزامنة إعدادات أزرار الخصم الموحدة للمسابقة مع جميع مستوياتها
  const buildSyncedLevels = (
    targetLevels: CompetitionLevel[],
    targetErrors: CompetitionErrorType[],
    targetCategories: CompetitionErrorCategory[]
  ): CompetitionLevel[] => {
    return targetLevels.map(lvl => ({
      ...lvl,
      errors: targetErrors.map(e => ({ ...e })),
      errorCategories: targetCategories.map(c => ({ ...c })),
    }));
  };

  const updateCompetitionErrorsAndCategories = (
    nextErrors: CompetitionErrorType[],
    nextCategories: CompetitionErrorCategory[]
  ) => {
    setCompErrors(nextErrors);
    setCompErrorCategories(nextCategories);
    const syncedLevels = buildSyncedLevels(levels, nextErrors, nextCategories);
    setLevels(syncedLevels);
  };

  const handleSave = () => {
    const syncedLevels = buildSyncedLevels(levels, compErrors, compErrorCategories).map(lvl => ({
      ...lvl,
      juzsOrSurahs: lvl.juzsOrSurahs.startsWith('الأجزاء:')
        ? formatJuzsOrSurahsDisplay(lvl.juzsOrSurahs)
        : lvl.juzsOrSurahs,
    }));
    const syncedParticipants = (comp.participants || []).map(p => {
      const matchedLvl = syncedLevels.find(l => Number(l.id) === Number(p.levelId));
      if (!matchedLvl) return p;
      const lvlUnspecified = Boolean(matchedLvl.isUnspecifiedJuzs) || isUnspecifiedJuzCount(matchedLvl.juzsOrSurahs);
      if (lvlUnspecified && p.juzsOrSurahs && p.juzsOrSurahs.startsWith('الأجزاء:')) {
        const pJuzs = parseJuzsToNumbers(p.juzsOrSurahs.replace('الأجزاء:', ''));
        if (!matchedLvl.juzCount || pJuzs.length === matchedLvl.juzCount) {
          return p;
        }
      }
      return { ...p, juzsOrSurahs: matchedLvl.juzsOrSurahs };
    });
    setLevels(syncedLevels);
    onUpdate({
      ...comp,
      errors: compErrors,
      errorCategories: compErrorCategories,
      levels: syncedLevels,
      participants: syncedParticipants,
    });
    context?.showToast('تم حفظ إعدادات المستويات وأزرار الخصم للمسابقة بنجاح!', 'success');
  };

  const handleCancel = () => {
    setLevels(comp.levels || []);
    setCompErrorCategories(resolveCompetitionErrorCategories(comp));
    setCompErrors(resolveCompetitionErrors(comp));
    setEditingDeductions({});
    context?.showToast('تم إلغاء التعديلات غير المحفوظة', 'info');
  };

  // نسخ/استيراد المستويات من مسابقة سابقة إلى هذه المسابقة
  const handleCopyLevelsFromCompetition = (mode: 'replace' | 'append') => {
    const sourceComp = otherCompetitions.find(c => c.id === importFromCompId);
    if (!sourceComp || !(sourceComp.levels || []).length) {
      context?.showToast('يرجى اختيار مسابقة سابقة تحتوي على مستويات أولاً', 'error');
      return;
    }

    const cloned = deepCloneLevels(sourceComp.levels);
    const nextCategories =
      mode === 'replace'
        ? resolveCompetitionErrorCategories(sourceComp)
        : compErrorCategories;
    const nextErrors =
      mode === 'replace' ? resolveCompetitionErrors(sourceComp) : compErrors;

    let nextLevels: CompetitionLevel[];

    if (mode === 'replace') {
      nextLevels = buildSyncedLevels(
        cloned.map((lvl, idx) => ({
          ...lvl,
          id: idx + 1,
        })),
        nextErrors,
        nextCategories
      );
      setCompErrorCategories(nextCategories);
      setCompErrors(nextErrors);
    } else {
      const maxExistingId =
        levels.length > 0 ? Math.max(...levels.map(l => l.id)) : 0;
      nextLevels = buildSyncedLevels(
        [
          ...levels,
          ...cloned.map((lvl, idx) => ({
            ...lvl,
            id: maxExistingId + idx + 1,
          })),
        ],
        nextErrors,
        nextCategories
      );
    }

    setLevels(nextLevels);
    onUpdate({
      ...comp,
      errors: nextErrors,
      errorCategories: nextCategories,
      levels: nextLevels,
    });
    context?.showToast(
      mode === 'replace'
        ? `تم نسخ واستبدال المستويات (${cloned.length}) من "${sourceComp.name}" بنجاح! يمكنك التعديل عليها الآن.`
        : `تمت إضافة ${cloned.length} مستويات من "${sourceComp.name}" بنجاح!`,
      'success'
    );
  };

  // تكرار مستوى واحد داخل نفس المسابقة للتعديل السريع عليه
  const duplicateSingleLevel = (levelToCopy: CompetitionLevel) => {
    const newId =
      levels.length > 0 ? Math.max(...levels.map(l => l.id)) + 1 : 1;
    const duplicated: CompetitionLevel = {
      ...levelToCopy,
      id: newId,
      name: `${levelToCopy.name} (نسخة)`,
      errorCategories: compErrorCategories.map(c => ({ ...c })),
      errors: compErrors.map(e => ({ ...e })),
    };
    const nextLevels = [...levels, duplicated];
    setLevels(nextLevels);
    onUpdate({
      ...comp,
      errors: compErrors,
      errorCategories: compErrorCategories,
      levels: nextLevels,
    });
    context?.showToast(`تم نسخ "${levelToCopy.name}" للمستوى الجديد`, 'success');
  };

  const addLevel = () => {
    const newId =
      levels.length > 0 ? Math.max(...levels.map(l => l.id)) + 1 : 1;
    const nextLevels: CompetitionLevel[] = [
      ...levels,
      {
        id: newId,
        name: `المستوى ${newId}`,
        juzsOrSurahs: 'الأجزاء: من 28 إلى 30',
        segmentsCount: 5,
        linesPerSegment: 7,
        maxScore: 100,
        errorCategories: compErrorCategories.map(c => ({ ...c })),
        errors: compErrors.map(e => ({ ...e })),
      },
    ];
    setLevels(nextLevels);
    onUpdate({
      ...comp,
      errors: compErrors,
      errorCategories: compErrorCategories,
      levels: nextLevels,
    });
  };

  const updateLevel = (id: number, updated: Partial<CompetitionLevel>) => {
    setLevels(levels.map(l => (l.id === id ? { ...l, ...updated } : l)));
  };

  const removeLevel = (id: number) => {
    const nextLevels = levels.filter(l => l.id !== id);
    setLevels(nextLevels);
    onUpdate({
      ...comp,
      errors: compErrors,
      errorCategories: compErrorCategories,
      levels: nextLevels,
    });
  };

  // دوال إدارة اللجان المتعددة داخل كل مستوى
  const handleAddCommitteeToLevel = (level: CompetitionLevel) => {
    const currentCommittees = resolveLevelCommittees(level, comp.evaluators || []);
    const nextCommitteeId =
      currentCommittees.reduce((maxId, c) => Math.max(maxId, Number(c.id) || 0), 0) + 1;
    const newCommittee: CompetitionCommittee = {
      id: nextCommitteeId,
      name: getArabicCommitteeOrdinalName(currentCommittees.length),
      evaluatorIds: [],
    };
    const updatedCommittees = [...currentCommittees, newCommittee];
    const nextLevels = levels.map(l =>
      Number(l.id) === Number(level.id) ? { ...l, committees: updatedCommittees } : l
    );
    setLevels(nextLevels);
    setActiveCommitteeByLevel(prev => ({ ...prev, [level.id]: newCommittee.id }));
    onUpdate({
      ...comp,
      levels: nextLevels,
    });
  };

  const handleRemoveCommitteeFromLevel = (level: CompetitionLevel, committeeId: number) => {
    const currentCommittees = resolveLevelCommittees(level, comp.evaluators || []);
    if (currentCommittees.length <= 1) return;
    const remainingCommittees = currentCommittees
      .filter(c => Number(c.id) !== Number(committeeId))
      .map((c, idx) => ({
        ...c,
        name: getArabicCommitteeOrdinalName(idx),
      }));
    const fallbackCommitteeId = remainingCommittees[0]?.id || 1;
    const nextLevels = levels.map(l =>
      Number(l.id) === Number(level.id) ? { ...l, committees: remainingCommittees } : l
    );
    const updatedParticipants = (comp.participants || []).map(p => {
      if (
        Number(p.levelId) === Number(level.id) &&
        Number(p.committeeId) === Number(committeeId)
      ) {
        return { ...p, committeeId: fallbackCommitteeId };
      }
      return p;
    });
    setLevels(nextLevels);
    setActiveCommitteeByLevel(prev => ({ ...prev, [level.id]: fallbackCommitteeId }));
    setSelectedParticipantIdsByLevel(prev => ({ ...prev, [level.id]: [] }));
    onUpdate({
      ...comp,
      levels: nextLevels,
      participants: updatedParticipants,
    });
  };

  const handleToggleEvaluatorInCommittee = (
    level: CompetitionLevel,
    committeeId: number,
    evaluatorId: number
  ) => {
    const currentCommittees = resolveLevelCommittees(level, comp.evaluators || []);
    const updatedCommittees = currentCommittees.map(c => {
      if (Number(c.id) !== Number(committeeId)) return c;
      const exists = (c.evaluatorIds || []).map(Number).includes(Number(evaluatorId));
      const nextIds = exists
        ? (c.evaluatorIds || []).filter(id => Number(id) !== Number(evaluatorId))
        : [...(c.evaluatorIds || []), Number(evaluatorId)];
      return { ...c, evaluatorIds: nextIds };
    });
    const nextLevels = levels.map(l =>
      Number(l.id) === Number(level.id) ? { ...l, committees: updatedCommittees } : l
    );
    const updatedEvaluators = (comp.evaluators || []).map(ev => {
      if (Number(ev.id) !== Number(evaluatorId)) return ev;
      if (!ev.levelIds || ev.levelIds.length === 0) return ev;
      if (!ev.levelIds.map(Number).includes(Number(level.id))) {
        return { ...ev, levelIds: [...ev.levelIds, Number(level.id)] };
      }
      return ev;
    });
    setLevels(nextLevels);
    onUpdate({
      ...comp,
      levels: nextLevels,
      evaluators: updatedEvaluators,
    });
  };

  const handleAddGlobalEvaluatorToCommittee = (
    level: CompetitionLevel,
    committeeId: number
  ) => {
    const selectedGlobalIdStr = selectedGlobalEvalForCommitteeByLevel[level.id] || '';
    const gEval = sortedGlobalEvaluators.find(
      g => String(g.id) === String(selectedGlobalIdStr)
    );
    if (!gEval) {
      context?.showToast('يرجى اختيار مقيم من القائمة أولاً', 'error');
      return;
    }

    const currentCompEvaluators = [...(comp.evaluators || [])];
    const existingIdx = currentCompEvaluators.findIndex(
      e => e.name.trim().toLowerCase() === gEval.name.trim().toLowerCase()
    );

    let targetCompEvalId: number;
    if (existingIdx >= 0) {
      const existingEv = currentCompEvaluators[existingIdx];
      targetCompEvalId = Number(existingEv.id);
      const curLvlIds = existingEv.levelIds || [];
      if (curLvlIds.length > 0 && !curLvlIds.map(Number).includes(Number(level.id))) {
        currentCompEvaluators[existingIdx] = {
          ...existingEv,
          levelIds: [...curLvlIds, Number(level.id)],
        };
      }
    } else {
      targetCompEvalId = Date.now();
      currentCompEvaluators.push({
        id: targetCompEvalId,
        name: gEval.name.trim(),
        pin: gEval.pin,
        levelIds: [Number(level.id)],
      });
    }

    const currentCommittees = resolveLevelCommittees(level, currentCompEvaluators);
    const updatedCommittees = currentCommittees.map(c => {
      if (Number(c.id) !== Number(committeeId)) return c;
      const exists = (c.evaluatorIds || [])
        .map(Number)
        .includes(Number(targetCompEvalId));
      return exists
        ? c
        : { ...c, evaluatorIds: [...(c.evaluatorIds || []), Number(targetCompEvalId)] };
    });

    const nextLevels = levels.map(l =>
      Number(l.id) === Number(level.id) ? { ...l, committees: updatedCommittees } : l
    );

    setLevels(nextLevels);
    setSelectedGlobalEvalForCommitteeByLevel(prev => ({ ...prev, [level.id]: '' }));
    onUpdate({
      ...comp,
      levels: nextLevels,
      evaluators: currentCompEvaluators,
    });
    const commObj = updatedCommittees.find(c => Number(c.id) === Number(committeeId));
    context?.showToast(
      `تمت إضافة المقيم «${gEval.name}» إلى ${commObj?.name || 'اللجنة'} في «${level.name}»`,
      'success'
    );
  };

  const handleCreateAndAddNewEvaluatorToCommittee = (
    level: CompetitionLevel,
    committeeId: number
  ) => {
    const rawName = (newEvalNameByLevel[level.id] || '').trim();
    if (!rawName) {
      context?.showToast('يرجى كتابة اسم المقيم أولاً', 'error');
      return;
    }
    const rawPin =
      (newEvalPinByLevel[level.id] || '').trim() ||
      String(Math.floor(1000 + Math.random() * 9000));

    // إضافة للسجل العام للمقيمين إذا لم يكن موجوداً
    const existingInGlobal = (context?.globalEvaluators || []).find(
      g => g.name.trim().toLowerCase() === rawName.toLowerCase()
    );
    const effectivePin = existingInGlobal ? existingInGlobal.pin : rawPin;
    if (!existingInGlobal && context?.updateGlobalEvaluators) {
      context.updateGlobalEvaluators([
        ...(context.globalEvaluators || []),
        {
          id: Date.now() + 1,
          name: rawName,
          pin: effectivePin,
        },
      ]);
    }

    const currentCompEvaluators = [...(comp.evaluators || [])];
    const existingIdx = currentCompEvaluators.findIndex(
      e => e.name.trim().toLowerCase() === rawName.toLowerCase()
    );

    let targetCompEvalId: number;
    if (existingIdx >= 0) {
      const existingEv = currentCompEvaluators[existingIdx];
      targetCompEvalId = Number(existingEv.id);
      const curLvlIds = existingEv.levelIds || [];
      if (curLvlIds.length > 0 && !curLvlIds.map(Number).includes(Number(level.id))) {
        currentCompEvaluators[existingIdx] = {
          ...existingEv,
          levelIds: [...curLvlIds, Number(level.id)],
        };
      }
    } else {
      targetCompEvalId = Date.now();
      currentCompEvaluators.push({
        id: targetCompEvalId,
        name: rawName,
        pin: effectivePin,
        levelIds: [Number(level.id)],
      });
    }

    const currentCommittees = resolveLevelCommittees(level, currentCompEvaluators);
    const updatedCommittees = currentCommittees.map(c => {
      if (Number(c.id) !== Number(committeeId)) return c;
      const exists = (c.evaluatorIds || [])
        .map(Number)
        .includes(Number(targetCompEvalId));
      return exists
        ? c
        : { ...c, evaluatorIds: [...(c.evaluatorIds || []), Number(targetCompEvalId)] };
    });

    const nextLevels = levels.map(l =>
      Number(l.id) === Number(level.id) ? { ...l, committees: updatedCommittees } : l
    );

    setLevels(nextLevels);
    setNewEvalNameByLevel(prev => ({ ...prev, [level.id]: '' }));
    setNewEvalPinByLevel(prev => ({ ...prev, [level.id]: '' }));
    onUpdate({
      ...comp,
      levels: nextLevels,
      evaluators: currentCompEvaluators,
    });
    const commObj = updatedCommittees.find(c => Number(c.id) === Number(committeeId));
    context?.showToast(
      `تمت إضافة المقيم «${rawName}» إلى ${commObj?.name || 'اللجنة'} في «${level.name}»`,
      'success'
    );
  };

  const handleAutoDistributeLevelParticipants = (level: CompetitionLevel) => {
    const currentCommittees = resolveLevelCommittees(level, comp.evaluators || []);
    if (currentCommittees.length === 0) return;
    const updatedParticipants = distributeParticipantsAlphabeticallyAcrossCommittees(
      comp.participants || [],
      level.id,
      currentCommittees
    );
    const nextLevels = levels.map(l =>
      Number(l.id) === Number(level.id) ? { ...l, committees: currentCommittees } : l
    );
    setLevels(nextLevels);
    setSelectedParticipantIdsByLevel(prev => ({ ...prev, [level.id]: [] }));
    onUpdate({
      ...comp,
      levels: nextLevels,
      participants: updatedParticipants,
    });
    context?.showToast(
      `تم تقسيم وتوزيع المتسابقين بالتساوي هجائياً على (${currentCommittees.length}) لجان`,
      'success'
    );
  };

  const handleMoveSelectedParticipantsToCommittee = (
    level: CompetitionLevel,
    targetCommitteeId: number
  ) => {
    const selectedIds = selectedParticipantIdsByLevel[level.id] || [];
    if (selectedIds.length === 0) return;
    const selectedSet = new Set(selectedIds.map(Number));
    const currentCommittees = resolveLevelCommittees(level, comp.evaluators || []);
    const targetComm = currentCommittees.find(
      c => Number(c.id) === Number(targetCommitteeId)
    );
    const updatedParticipants = (comp.participants || []).map(p => {
      if (Number(p.levelId) === Number(level.id) && selectedSet.has(Number(p.id))) {
        return { ...p, committeeId: Number(targetCommitteeId) };
      }
      return p;
    });
    const nextLevels = levels.map(l =>
      Number(l.id) === Number(level.id) ? { ...l, committees: currentCommittees } : l
    );
    setLevels(nextLevels);
    setSelectedParticipantIdsByLevel(prev => ({ ...prev, [level.id]: [] }));
    setActiveCommitteeByLevel(prev => ({ ...prev, [level.id]: Number(targetCommitteeId) }));
    onUpdate({
      ...comp,
      levels: nextLevels,
      participants: updatedParticipants,
    });
    context?.showToast(
      `تم نقل (${selectedIds.length}) متسابق إلى ${targetComm?.name || 'اللجنة المحددة'}`,
      'success'
    );
  };

  const handleSetLevelHeadEvaluator = (
    level: CompetitionLevel,
    headEvaluatorIdRaw: string
  ) => {
    const parsedId = headEvaluatorIdRaw ? Number(headEvaluatorIdRaw) : undefined;
    const nextLevels = levels.map(l =>
      Number(l.id) === Number(level.id) ? { ...l, headEvaluatorId: parsedId } : l
    );
    setLevels(nextLevels);
    onUpdate({
      ...comp,
      levels: nextLevels,
    });
    const chosenEv = parsedId
      ? (comp.evaluators || []).find(e => Number(e.id) === parsedId)
      : null;
    context?.showToast(
      chosenEv
        ? `تم تعيين «${chosenEv.name}» رئيساً لـ «${level.name}» بنجاح!`
        : `تم إلغاء تعيين رئيس مستوى «${level.name}».`,
      chosenEv ? 'success' : 'info'
    );
  };

  const handleSetCommitteeHeadEvaluator = (
    level: CompetitionLevel,
    committeeId: number,
    headEvaluatorIdRaw: string
  ) => {
    const parsedId = headEvaluatorIdRaw ? Number(headEvaluatorIdRaw) : undefined;
    const currentCommittees = resolveLevelCommittees(level, comp.evaluators || []);
    const targetComm = currentCommittees.find(c => Number(c.id) === Number(committeeId));
    const updatedCommittees = currentCommittees.map(c =>
      Number(c.id) === Number(committeeId) ? { ...c, headEvaluatorId: parsedId } : c
    );
    const nextLevels = levels.map(l =>
      Number(l.id) === Number(level.id) ? { ...l, committees: updatedCommittees } : l
    );
    setLevels(nextLevels);
    onUpdate({
      ...comp,
      levels: nextLevels,
    });
    const chosenEv = parsedId
      ? (comp.evaluators || []).find(e => Number(e.id) === parsedId)
      : null;
    context?.showToast(
      chosenEv
        ? `تم تعيين «${chosenEv.name}» رئيساً لـ «${targetComm?.name || 'اللجنة'}» بنجاح!`
        : `تم إلغاء تعيين رئيس «${targetComm?.name || 'اللجنة'}».`,
      chosenEv ? 'success' : 'info'
    );
  };

  // إضافة متسابقين دفعة واحدة (لصق أو كتابة متعددة الأسطر) لمستوى محدد
  const handleAddBulkParticipantsToLevel = (level: CompetitionLevel) => {
    const rawText = bulkNamesByLevel[level.id] || '';
    const lines = rawText
      .split(/\r?\n/)
      .map(cleanParticipantLine)
      .filter(Boolean);

    if (lines.length === 0) {
      context?.showToast('يرجى كتابة أو لصق اسم متسابق واحد على الأقل', 'error');
      return;
    }

    const currentCommittees = resolveLevelCommittees(level, comp.evaluators || []);
    const targetCommId =
      activeCommitteeByLevel[level.id] || currentCommittees[0]?.id || 1;
    const baseTime = Date.now();
    const newParticipants: CompetitionParticipant[] = lines.map((pName, idx) => ({
      id: baseTime + idx,
      name: pName,
      levelId: level.id,
      committeeId: targetCommId,
      juzsOrSurahs: level.juzsOrSurahs,
    }));

    const updatedParticipants = [...(comp.participants || []), ...newParticipants];
    onUpdate({
      ...comp,
      levels,
      participants: updatedParticipants,
    });

    setBulkNamesByLevel(prev => ({ ...prev, [level.id]: '' }));
    context?.showToast(
      `تمت إضافة ${newParticipants.length} متسابق إلى "${level.name}" بنجاح!`,
      'success'
    );
  };

  const handleRemoveParticipantFromLevel = (participantId: number) => {
    onUpdate({
      ...comp,
      levels,
      participants: (comp.participants || []).filter(p => Number(p.id) !== Number(participantId)),
      evaluations: (comp.evaluations || []).filter(e => Number(e.participantId) !== Number(participantId)),
    });
  };

  // تحميل قالب إكسل بالحقول المعتمدة (رقم الطلب، الاسم الكامل، الرقم المدني، رقم الهاتف، الجنس، الولاية، مستوى المشاركة، وقت وتاريخ التسجيل)
  const handleDownloadLevelExcelTemplate = () => {
    downloadCompetitionExcelTemplate(comp, levels);
  };

  // استيراد ملف إكسل وتفعيل المستويات وأسماء المشاركين في كل مستوى
  const handleExcelImportForLevels = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const fallbackLevelId = targetImportLevelId;
    const reader = new FileReader();
    reader.onload = evt => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];

        const { updatedLevels, newParticipants, addedLevelsCount } =
          parseAndImportCompetitionExcel(ws, comp, levels, fallbackLevelId);

        if (newParticipants.length > 0) {
          setLevels(updatedLevels);
          onUpdate({
            ...comp,
            isActive: true,
            levels: updatedLevels,
            participants: [...(comp.participants || []), ...newParticipants],
          });
          context?.showToast(
            addedLevelsCount > 0
              ? `تم استيراد ${newParticipants.length} متسابق وتفعيل المستويات وإضافة (${addedLevelsCount}) مستويات جديدة من ملف الإكسل! يمكنك تعديل أجزائها الآن.`
              : `تم استيراد ${newParticipants.length} متسابق وتوزيعهم على المستويات الموافقة في الاسم بنجاح!`,
            'success'
          );
        } else {
          context?.showToast('لم يتم العثور على أسماء متسابقين صالحة في ملف الإكسل', 'error');
        }
      } catch {
        context?.showToast('حدث خطأ أثناء قراءة ملف الإكسل', 'error');
      }
      setTargetImportLevelId(null);
      if (excelInputRef.current) excelInputRef.current.value = '';
    };
    reader.readAsBinaryString(file);
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Input خفي لاستيراد ملف الإكسل */}
      <input
        ref={excelInputRef}
        type="file"
        accept=".xlsx, .xls"
        onChange={handleExcelImportForLevels}
        className="hidden"
      />

      {/* شريط علوي لإعداد المستويات واستيراد إكسل الشامل */}
      <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3 bg-emerald-50/60 dark:bg-slate-800/60 p-3.5 sm:p-4 rounded-2xl border border-emerald-200/70 dark:border-slate-700">
        <div>
          <h3 className="text-base sm:text-lg font-black text-emerald-950 dark:text-emerald-300">
            إعداد المستويات وإدراج المتسابقين
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            استورد ملف الإكسل المعتمد (رقم الطلب، الاسم الكامل، الرقم المدني، رقم الهاتف، الجنس، الولاية، مستوى المشاركة، وقت وتاريخ التسجيل) لتفعيل المستويات وإدراج المتسابقين تلقائياً
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownloadLevelExcelTemplate}
            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center justify-center gap-1.5 hover:bg-slate-50 transition active:scale-95 cursor-pointer"
            title="تحميل قالب إكسل المعتمد (من اليمين: رقم الطلب، الاسم الكامل، الرقم المدني، رقم الهاتف، الجنس، الولاية، مستوى المشاركة، وقت وتاريخ التسجيل)"
          >
            <Download size={16} className="shrink-0 text-emerald-700 dark:text-emerald-400" />
            <span>تحميل قالب الإكسل المعتمد</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setTargetImportLevelId(null);
              excelInputRef.current?.click();
            }}
            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs flex items-center justify-center gap-1.5 transition active:scale-95 shadow-xs cursor-pointer"
          >
            <Upload size={16} className="shrink-0" />
            <span>استيراد إكسل وتفعيل المستويات</span>
          </button>

          <button
            type="button"
            onClick={addLevel}
            className="col-span-2 sm:col-span-1 min-h-[44px] bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 transition active:scale-95 shadow-sm cursor-pointer"
          >
            <Plus size={18} />
            <span>إضافة مستوى جديد</span>
          </button>
        </div>
      </div>

      {/* بطاقة استعادة وتثبيت توزيع اللجان والمقيمين الرسمي المعتمد لمسابقة محافظة الظاهرة */}
      <DhahirahCommitteeRestoreCard
        comp={comp}
        allCompetitions={context?.competitions || [comp]}
        globalEvaluators={context?.globalEvaluators || []}
        onUpdate={onUpdate}
        showToast={context?.showToast}
        compact
      />

      {/* شريط نسخ المستويات وإعداداتها من أي مسابقة سابقة للتعديل عليها */}
      {otherCompetitions.length > 0 && (
        <div className="p-3.5 sm:p-4 rounded-2xl bg-amber-50/70 dark:bg-slate-800/70 border border-amber-200 dark:border-slate-700 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
              <Copy size={18} />
            </div>
            <div>
              <h4 className="text-xs sm:text-sm font-black text-amber-950 dark:text-amber-300">
                نسخ إعدادات المستويات من مسابقة سابقة والتعديل عليها
              </h4>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                اختر أي مسابقة سابقة لنسخ مستوياتها (الأجزاء، المقاطع، الدرجات، وبنود الخصم) إلى هذه المسابقة
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <select
              value={importFromCompId}
              onChange={e => setImportFromCompId(e.target.value)}
              className="min-h-[44px] border border-amber-300 dark:border-slate-600 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 font-bold text-xs sm:text-sm"
            >
              <option value="">-- اختر المسابقة السابقة --</option>
              {otherCompetitions.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name} ({(c.levels || []).length} مستويات)
                </option>
              ))}
            </select>

            <div className="grid grid-cols-2 sm:flex gap-2">
              <button
                type="button"
                disabled={!importFromCompId}
                onClick={() => handleCopyLevelsFromCompetition('replace')}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-black text-xs flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer"
              >
                <Copy size={15} />
                <span>نسخ واستبدال المستويات</span>
              </button>
              <button
                type="button"
                disabled={!importFromCompId}
                onClick={() => handleCopyLevelsFromCompetition('append')}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-slate-600 disabled:opacity-40 text-amber-900 dark:text-amber-300 hover:bg-amber-100/60 font-black text-xs flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer"
              >
                <Plus size={15} />
                <span>إضافة للمستويات الحالية</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== إعدادات أزرار خصم الأخطاء وأصنافها للمسابقة كاملة (لجميع المستويات) ==================== */}
      <div className="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-2xl border-2 border-indigo-200 dark:border-slate-700 space-y-4 shadow-xs">
        {(() => {
          const handleAddCategory = () => {
            const trimmed = newCategoryName.trim();
            if (!trimmed) {
              context?.showToast('يرجى كتابة اسم الصنف الجديد أولاً', 'error');
              return;
            }
            if (compErrorCategories.some(c => c.name.trim() === trimmed)) {
              context?.showToast('هذا الصنف موجود بالفعل في هذه المسابقة', 'info');
              return;
            }
            const nextCategories: CompetitionErrorCategory[] = [
              ...compErrorCategories,
              {
                id: `cat-${Date.now()}`,
                name: trimmed,
                color: newCategoryColor,
              },
            ];
            updateCompetitionErrorsAndCategories(compErrors, nextCategories);
            setNewCategoryName('');
            const nextUnusedColor =
              ERROR_CATEGORY_COLOR_OPTIONS.find(
                opt => !nextCategories.some(c => c.color === opt.key)
              )?.key || 'purple';
            setNewCategoryColor(nextUnusedColor);
            context?.showToast(`تمت إضافة صنف «${trimmed}» لهذه المسابقة بنجاح`, 'success');
          };

          const handleChangeCategoryColor = (
            catName: string,
            newColor: ErrorCategoryColorKey
          ) => {
            const nextCategories = compErrorCategories.map(c =>
              c.name === catName ? { ...c, color: newColor } : c
            );
            const nextErrors = compErrors.map(er =>
              resolveErrorCategoryName(er) === catName
                ? { ...er, category: catName, color: newColor }
                : er
            );
            updateCompetitionErrorsAndCategories(nextErrors, nextCategories);
          };

          const handleDeleteCategory = (catName: string) => {
            if (compErrorCategories.length <= 1) {
              context?.showToast('يجب الإبقاء على صنف واحد على الأقل', 'error');
              return;
            }
            const remaining = compErrorCategories.filter(c => c.name !== catName);
            const fallbackCat = remaining[0];
            const nextErrors = compErrors.map(er =>
              resolveErrorCategoryName(er) === catName
                ? {
                    ...er,
                    category: fallbackCat.name,
                    color: fallbackCat.color,
                  }
                : er
            );
            updateCompetitionErrorsAndCategories(nextErrors, remaining);
            context?.showToast(`تم حذف الصنف «${catName}» من المسابقة`, 'info');
          };

          return (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h4 className="text-sm sm:text-base font-black text-indigo-950 dark:text-indigo-300 flex items-center gap-2">
                    <Sliders size={18} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span>
                      إعدادات أزرار خصم الأخطاء وأصنافها لهذه المسابقة (تُطبّق موحدة على جميع المستويات)
                    </span>
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    إعدادات أزرار الخصم هنا خاصة بمسابقة «{comp.name}» بجميع مستوياتها، ومستقلة عن أي مسابقة أخرى.
                  </p>
                </div>
              </div>

              {/* 1. إدارة أصناف الأخطاء وألوانها للمسابقة */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 space-y-3">
                <div>
                  <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-100 block">
                    أصناف أزرار الخصم وألوانها (افتراضياً: التنبيه والفتح والتشكيل في صنف «حفظ»، والتجويد في صنف «التجويد»)
                  </span>
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    حدد لكل صنف لوناً مميزاً؛ يظهر للمقيم أثناء التقييم لون الزر فقط حسب صنفه دون إظهار اسم الصنف.
                  </span>
                </div>

                {/* قائمة الأصناف الحالية مع إمكانية تغيير لون كل صنف */}
                <div className="flex flex-wrap gap-2">
                  {compErrorCategories.map(cat => {
                    const st =
                      ERROR_CATEGORY_COLOR_STYLES[cat.color] ||
                      ERROR_CATEGORY_COLOR_STYLES.rose;
                    return (
                      <div
                        key={cat.id || cat.name}
                        className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl border text-xs font-black ${st.chip}`}
                      >
                        <span className={`w-3 h-3 rounded-full shrink-0 ${st.dot}`} />
                        <span>صنف: {cat.name}</span>
                        <select
                          value={cat.color}
                          onChange={e =>
                            handleChangeCategoryColor(
                              cat.name,
                              e.target.value as ErrorCategoryColorKey
                            )
                          }
                          className="bg-white/90 dark:bg-slate-900 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg px-1.5 py-0.5 text-[11px] font-bold cursor-pointer"
                          title="تغيير لون هذا الصنف"
                        >
                          {ERROR_CATEGORY_COLOR_OPTIONS.map(opt => (
                            <option key={opt.key} value={opt.key}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        {compErrorCategories.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCategory(cat.name)}
                            className="w-5 h-5 rounded-full hover:bg-black/10 flex items-center justify-center text-current cursor-pointer"
                            title={`حذف صنف ${cat.name}`}
                          >
                            ×
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* إضافة صنف جديد للمسابقة */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                  <input
                    type="text"
                    value={newCategoryName}
                    onChange={e => setNewCategoryName(e.target.value)}
                    placeholder="اسم صنف جديد (مثال: الوقف والابتداء، الأداء...)"
                    className="flex-1 min-h-[38px] border border-slate-300 dark:border-slate-600 px-3 py-1.5 rounded-xl text-xs font-bold bg-white dark:bg-slate-900"
                  />
                  <div className="flex items-center gap-2">
                    <select
                      value={newCategoryColor}
                      onChange={e =>
                        setNewCategoryColor(e.target.value as ErrorCategoryColorKey)
                      }
                      className="min-h-[38px] border border-slate-300 dark:border-slate-600 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-white dark:bg-slate-900 cursor-pointer"
                    >
                      {ERROR_CATEGORY_COLOR_OPTIONS.map(opt => (
                        <option key={opt.key} value={opt.key}>
                          لون: {opt.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleAddCategory}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center justify-center gap-1 transition active:scale-95 cursor-pointer shrink-0"
                    >
                      <Plus size={14} />
                      <span>إضافة صنف</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* 2. أزرار خصم الأخطاء وتعيين الصنف لكل زر في المسابقة */}
              <div className="flex flex-col xs:flex-row justify-between items-stretch xs:items-center gap-2 pt-1">
                <span className="text-xs sm:text-sm font-black text-slate-700 dark:text-slate-200">
                  أزرار خصم الأخطاء المعتمدة لجميع مستويات المسابقة (الافتراضي: التنبيه، الفتح، التشكيل، التجويد)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const newErrId =
                      compErrors.length > 0
                        ? Math.max(...compErrors.map(e => e.id)) + 1
                        : 1;
                    const defaultCat = compErrorCategories[0] || DEFAULT_ERROR_CATEGORIES[0];
                    const nextErrors: CompetitionErrorType[] = [
                      ...compErrors,
                      {
                        id: newErrId,
                        name: 'خطأ جديد',
                        deduction: 1,
                        category: defaultCat.name,
                        color: defaultCat.color,
                      },
                    ];
                    updateCompetitionErrorsAndCategories(nextErrors, compErrorCategories);
                  }}
                  className="min-h-[40px] text-xs bg-emerald-50 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 px-3 py-2 rounded-xl hover:bg-emerald-100 font-extrabold flex items-center justify-center gap-1 transition active:scale-95 cursor-pointer shrink-0"
                >
                  <Plus size={15} />
                  <span>إضافة زر خطأ</span>
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                {compErrors.map(err => {
                  const currentCatName = resolveErrorCategoryName(err);
                  const errStyle = getErrorColorStyle(err, compErrorCategories);

                  return (
                    <div
                      key={err.id}
                      className={`flex flex-wrap sm:flex-nowrap items-center gap-2 p-2.5 rounded-xl border-2 transition ${errStyle.card}`}
                    >
                      <div className="flex-1 min-w-[110px]">
                        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1 mb-0.5">
                          <span
                            className={`w-2.5 h-2.5 rounded-full inline-block ${errStyle.dot}`}
                          />
                          <span>اسم زر الخطأ</span>
                        </span>
                        <input
                          type="text"
                          value={err.name}
                          onChange={e => {
                            const updatedErrs = compErrors.map(er =>
                              er.id === err.id
                                ? { ...er, name: e.target.value }
                                : er
                            );
                            updateCompetitionErrorsAndCategories(
                              updatedErrs,
                              compErrorCategories
                            );
                          }}
                          className="w-full min-h-[40px] border border-slate-300 dark:border-slate-600 px-2.5 py-1.5 rounded-lg text-xs sm:text-sm font-bold bg-white dark:bg-slate-900"
                          placeholder="اسم الخطأ"
                        />
                      </div>

                      <div className="w-32 sm:w-36 shrink-0">
                        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-0.5">
                          الصنف (لون الزر)
                        </span>
                        <select
                          value={currentCatName}
                          onChange={e => {
                            const chosenCatName = e.target.value;
                            const matchedCat = compErrorCategories.find(
                              c => c.name === chosenCatName
                            );
                            const updatedErrs = compErrors.map(er =>
                              er.id === err.id
                                ? {
                                    ...er,
                                    category: chosenCatName,
                                    color: matchedCat?.color || er.color,
                                  }
                                : er
                            );
                            updateCompetitionErrorsAndCategories(
                              updatedErrs,
                              compErrorCategories
                            );
                          }}
                          className="w-full min-h-[40px] border border-slate-300 dark:border-slate-600 px-2 py-1.5 rounded-lg text-xs font-black bg-white dark:bg-slate-900 cursor-pointer"
                        >
                          {compErrorCategories.map(cat => (
                            <option key={cat.id || cat.name} value={cat.name}>
                              {cat.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="w-20 sm:w-24 shrink-0">
                        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-0.5">
                          مقدار الخصم
                        </span>
                        <input
                          type="text"
                          inputMode="decimal"
                          dir="ltr"
                          value={
                            editingDeductions[`comp_${err.id}`] !== undefined
                              ? editingDeductions[`comp_${err.id}`]
                              : String(err.deduction ?? 0)
                          }
                          onChange={e => {
                            const normalized = e.target.value
                              .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
                              .replace(',', '.');
                            if (!/^\d*\.?\d*$/.test(normalized)) return;
                            const key = `comp_${err.id}`;
                            setEditingDeductions(prev => ({ ...prev, [key]: normalized }));
                            const parsed =
                              normalized === '' || normalized === '.'
                                ? 0
                                : Number(normalized);
                            if (!Number.isNaN(parsed)) {
                              const updatedErrs = compErrors.map(er =>
                                er.id === err.id
                                  ? { ...er, deduction: parsed }
                                  : er
                              );
                              updateCompetitionErrorsAndCategories(
                                updatedErrs,
                                compErrorCategories
                              );
                            }
                          }}
                          onBlur={() => {
                            const key = `comp_${err.id}`;
                            setEditingDeductions(prev => {
                              const next = { ...prev };
                              delete next[key];
                              return next;
                            });
                          }}
                          className="w-full min-h-[40px] border border-slate-300 dark:border-slate-600 px-2 py-1.5 rounded-lg text-xs sm:text-sm font-bold text-center bg-white dark:bg-slate-900"
                          placeholder="الخصم"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => setDeleteConfirmError(err)}
                        className="min-h-[40px] min-w-[38px] mt-4 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-lg flex items-center justify-center transition active:scale-95 shrink-0 cursor-pointer"
                        title="حذف نوع الخطأ"
                      >
                        <Trash2 size={17} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          );
        })()}
      </div>

      {/* شريط التنقل السريع بين المستويات بألوانها المميزة لسهولة المتابعة في شاشة الهاتف والحاسوب */}
      {levels.length > 0 && (
        <div className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-700 shadow-xs space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 flex items-center gap-2">
              <Award size={17} className="text-amber-500 shrink-0" />
              <span>دليل المستويات والانتقال السريع ({levels.length} مستويات — كل مستوى بإطار ولون مستقل):</span>
            </span>
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              اضغط على اسم أي مستوى للانتقال المباشر إلى إطاره
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {levels.map((lvl, idx) => {
              const lvlTheme = getLevelVisualTheme(idx);
              const countInLvl = (comp.participants || []).filter(
                p => Number(p.levelId) === Number(lvl.id)
              ).length;
              return (
                <button
                  key={lvl.id}
                  type="button"
                  onClick={() => {
                    const el = document.getElementById(`level-setting-card-${lvl.id}`);
                    if (el) {
                      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }
                  }}
                  className={`min-h-[40px] px-3 py-1.5 rounded-xl font-black text-xs flex items-center gap-2 transition active:scale-95 cursor-pointer shadow-2xs ${lvlTheme.quickNavBtn}`}
                >
                  <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${lvlTheme.headerGradient}`}>
                    {idx + 1}
                  </span>
                  <span>{lvl.name}</span>
                  <span className="px-1.5 py-0.5 rounded-md bg-white/80 dark:bg-slate-800 text-[10px] font-extrabold text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                    {countInLvl} متسابق
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid gap-6 sm:gap-8">
        {levels.map((level, levelIdx) => {
          const levelTheme = getLevelVisualTheme(levelIdx);
          const levelParticipants = (comp.participants || []).filter(
            p => Number(p.levelId) === Number(level.id)
          );
          const rawBulkText = bulkNamesByLevel[level.id] || '';
          const detectedLinesCount = rawBulkText
            .split(/\r?\n/)
            .map(cleanParticipantLine)
            .filter(Boolean).length;

          return (
            <div
              id={`level-setting-card-${level.id}`}
              key={level.id}
              className={`rounded-3xl overflow-hidden transition-all scroll-mt-4 ${levelTheme.outerFrame}`}
            >
              {/* الشريط العلوي المميز للمستوى (رقم المستوى + اسم المستوى + ملخص سريع) */}
              <div className={`px-4 py-3 sm:px-5 sm:py-3.5 flex flex-wrap items-center justify-between gap-2.5 ${levelTheme.headerGradient}`}>
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className={`px-3 py-1 rounded-xl text-xs sm:text-sm font-black shadow-xs shrink-0 ${levelTheme.headerBadge}`}>
                    المستوى {levelIdx + 1}
                  </span>
                  <h4 className="font-black text-sm sm:text-base text-white truncate">
                    {level.name || `المستوى ${levelIdx + 1}`}
                  </h4>
                  <span className="px-2.5 py-0.5 rounded-lg bg-white/15 text-amber-200 border border-white/20 text-[11px] font-bold">
                    سمة اللون: {levelTheme.nameAr}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-black">
                  <span className="px-2.5 py-1 rounded-lg bg-black/25 text-white border border-white/15">
                    المقاطع: {level.segmentsCount}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-black/25 text-white border border-white/15">
                    الأسطر: {level.linesPerSegment || 7}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-black/25 text-white border border-white/15">
                    العظمى: {level.maxScore}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-white/20 text-white border border-white/25">
                    المتسابقون: {levelParticipants.length}
                  </span>
                </div>
              </div>

              {/* محتوى بيانات المستوى داخل الإطار الملون */}
              <div className="p-3.5 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
                  <div className="flex-1 min-w-0">
                    <label className="text-xs text-slate-700 dark:text-slate-200 font-black mb-1 block">
                      اسم المستوى (المستوى رقم {levelIdx + 1})
                    </label>
                    <input
                      type="text"
                      value={level.name}
                      onChange={e => updateLevel(level.id, { name: e.target.value })}
                      className={`w-full min-h-[46px] border-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 font-black text-sm sm:text-base focus:outline-none focus:ring-2 ${levelTheme.inputFocusBorder}`}
                    />
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => duplicateSingleLevel(level)}
                      className="flex-1 sm:flex-initial min-h-[44px] px-3.5 text-amber-900 dark:text-amber-300 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 dark:hover:bg-amber-900/60 border-2 border-amber-300 dark:border-amber-800/60 rounded-xl transition active:scale-95 flex items-center justify-center gap-1.5 shrink-0 cursor-pointer text-xs font-extrabold"
                      title="نسخ إعدادات هذا المستوى إلى مستوى جديد للتعديل عليه"
                    >
                      <Copy size={16} />
                      <span>نسخ المستوى</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmLevel(level)}
                      className="min-h-[44px] min-w-[44px] text-red-600 bg-white dark:bg-slate-900 hover:bg-red-50 dark:hover:bg-red-950/50 border-2 border-red-200 dark:border-red-900/50 p-2.5 rounded-xl transition active:scale-95 flex items-center justify-center shrink-0 cursor-pointer"
                      title="حذف المستوى"
                    >
                      <Trash2 size={19} />
                    </button>
                  </div>
                </div>

                <div className={`space-y-3 bg-white dark:bg-slate-900 p-3.5 sm:p-4 rounded-2xl shadow-2xs ${levelTheme.innerBoxBorder}`}>
                  <div>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2.5">
                      <label className="text-xs sm:text-sm text-slate-800 dark:text-slate-100 font-black block">
                        تحديد الأجزاء أو السور داخل «{level.name}»
                      </label>
                      <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-black ${levelTheme.accentBadge}`}>
                        <span>المقرر المحدد للمستوى:</span>
                        <strong>{formatJuzsOrSurahsDisplay(level.juzsOrSurahs) || 'غير محدد'}</strong>
                      </span>
                    </div>

                  {(() => {
                    const isSpecificSurahs = level.juzsOrSurahs.startsWith('السور:');
                    const isUnspecified =
                      !isSpecificSurahs &&
                      (Boolean(level.isUnspecifiedJuzs) || isUnspecifiedJuzCount(level.juzsOrSurahs));
                    const isSpecificFixedJuzs = !isSpecificSurahs && !isUnspecified;

                    const currentJuzNums: number[] = (() => {
                      if (isUnspecified) return [];
                      if (level.juzsOrSurahs.startsWith('الأجزاء:')) {
                        return parseJuzsToNumbers(level.juzsOrSurahs.replace('الأجزاء:', ''));
                      }
                      const raw = level.juzsOrSurahs.trim();
                      if (
                        raw.includes('القرآن كاملاً') ||
                        raw.includes('المصحف كاملاً') ||
                        raw.includes('30 جزء')
                      ) {
                        return Array.from({ length: 30 }, (_, i) => i + 1);
                      }
                      return [];
                    })();

                    const inferredJuzCount =
                      level.juzCount ||
                      extractJuzCount(level.name) ||
                      extractJuzCount(level.juzsOrSurahs) ||
                      (currentJuzNums.length > 0 ? currentJuzNums.length : 5);
                    const levelJuzCount = Math.min(30, Math.max(1, inferredJuzCount));
                    const isLessThan30 = levelJuzCount < 30;
                    const isConsecutive = level.isConsecutiveJuzs !== false; // الافتراضي: متتالية

                    const formattedJuzSummary = formatJuzsFromNumbers(currentJuzNums);
                    const all30Selected = !isUnspecified && currentJuzNums.length === 30;

                    const buildUnspecifiedScopeLabel = (count: number, consecutive: boolean) => {
                      if (count === 1) return 'جزء واحد (يحدده المقيم لكل متسابق)';
                      if (count === 2)
                        return `جزآن ${consecutive ? 'متتاليان' : 'غير متتاليين (متفرقان)'} (يحددهما المقيم)`;
                      const unit = count >= 3 && count <= 10 ? 'أجزاء' : 'جزءاً';
                      return `${count} ${unit} ${
                        consecutive ? 'متتالية' : 'غير متتالية (متفرقة)'
                      } (يحددها المقيم لكل متسابق)`;
                    };

                    const applyJuzSelection = (
                      nums: number[],
                      overrides?: Partial<CompetitionLevel>
                    ) => {
                      const sortedUnique = [...new Set(nums)]
                        .filter(n => n >= 1 && n <= 30)
                        .sort((a, b) => a - b);
                      const nextCount = overrides?.juzCount ?? levelJuzCount;
                      const nextConsecutive = overrides?.isConsecutiveJuzs ?? isConsecutive;

                      if (sortedUnique.length === 0) {
                        const effectiveCount = nextCount < 30 ? nextCount : 5;
                        updateLevel(level.id, {
                          juzCount: effectiveCount,
                          isConsecutiveJuzs: nextConsecutive,
                          isUnspecifiedJuzs: true,
                          juzsOrSurahs: buildUnspecifiedScopeLabel(effectiveCount, nextConsecutive),
                          ...overrides,
                        });
                        return;
                      }

                      const nextScope = `الأجزاء: ${formatJuzsFromNumbers(sortedUnique)}`;
                      updateLevel(level.id, {
                        juzCount: sortedUnique.length === 30 ? 30 : nextCount,
                        isConsecutiveJuzs: nextConsecutive,
                        isUnspecifiedJuzs: false,
                        juzsOrSurahs: nextScope,
                        ...overrides,
                      });
                    };

                    const handleSetLevelJuzCount = (newCount: number) => {
                      const clamped = Math.min(30, Math.max(1, newCount));
                      if (clamped === 30 && !isUnspecified) {
                        applyJuzSelection(
                          Array.from({ length: 30 }, (_, i) => i + 1),
                          {
                            juzCount: 30,
                            isConsecutiveJuzs: true,
                            isUnspecifiedJuzs: false,
                          }
                        );
                        return;
                      }

                      if (isUnspecified) {
                        const effectiveCount = Math.min(29, Math.max(1, clamped));
                        updateLevel(level.id, {
                          juzCount: effectiveCount,
                          isConsecutiveJuzs: isConsecutive,
                          isUnspecifiedJuzs: true,
                          juzsOrSurahs: buildUnspecifiedScopeLabel(effectiveCount, isConsecutive),
                        });
                        return;
                      }

                      if (isConsecutive) {
                        const firstSelected = currentJuzNums[0] || 1;
                        const start = Math.min(firstSelected, Math.max(1, 30 - clamped + 1));
                        const nextNums = Array.from({ length: clamped }, (_, i) => start + i);
                        applyJuzSelection(nextNums, {
                          juzCount: clamped,
                          isConsecutiveJuzs: true,
                        });
                      } else {
                        const trimmed = currentJuzNums.slice(0, clamped);
                        if (trimmed.length > 0) {
                          applyJuzSelection(trimmed, {
                            juzCount: clamped,
                            isConsecutiveJuzs: false,
                          });
                        } else {
                          updateLevel(level.id, {
                            juzCount: clamped,
                            isConsecutiveJuzs: false,
                            isUnspecifiedJuzs: true,
                            juzsOrSurahs: buildUnspecifiedScopeLabel(clamped, false),
                          });
                        }
                      }
                    };

                    const handleToggleConsecutive = (checked: boolean) => {
                      if (isUnspecified) {
                        const effectiveCount = levelJuzCount < 30 ? levelJuzCount : 5;
                        updateLevel(level.id, {
                          juzCount: effectiveCount,
                          isConsecutiveJuzs: checked,
                          isUnspecifiedJuzs: true,
                          juzsOrSurahs: buildUnspecifiedScopeLabel(effectiveCount, checked),
                        });
                        return;
                      }
                      if (checked && isLessThan30 && currentJuzNums.length > 0) {
                        const start = Math.min(
                          currentJuzNums[0],
                          Math.max(1, 30 - levelJuzCount + 1)
                        );
                        const consecutiveNums = Array.from(
                          { length: levelJuzCount },
                          (_, i) => start + i
                        );
                        applyJuzSelection(consecutiveNums, {
                          juzCount: levelJuzCount,
                          isConsecutiveJuzs: true,
                        });
                      } else {
                        updateLevel(level.id, {
                          juzCount: levelJuzCount,
                          isConsecutiveJuzs: checked,
                        });
                      }
                    };

                    return (
                      <>
                        {/* الخيارات الثلاثة الرئيسية لتحديد نوع مقرر المستوى */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-3">
                          {/* الخيار 1: أجزاء محددة وموحدة للمستوى */}
                          <label
                            className={`min-h-[48px] px-3 py-2.5 rounded-xl border font-extrabold text-xs sm:text-sm flex items-start sm:items-center gap-2 cursor-pointer transition active:scale-95 ${
                              isSpecificFixedJuzs
                                ? 'bg-emerald-50 border-2 border-emerald-600 text-emerald-950 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-500 shadow-2xs'
                                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 bg-slate-50/60 dark:bg-slate-800/40'
                            }`}
                          >
                            <input
                              type="radio"
                              name={`scopeType-${level.id}`}
                              checked={isSpecificFixedJuzs}
                              onChange={() => {
                                if (currentJuzNums.length > 0) {
                                  applyJuzSelection(currentJuzNums, { isUnspecifiedJuzs: false });
                                } else {
                                  const countToUse = levelJuzCount || 5;
                                  const start = Math.max(1, 30 - countToUse + 1);
                                  applyJuzSelection(
                                    Array.from({ length: countToUse }, (_, i) => start + i),
                                    {
                                      juzCount: countToUse,
                                      isConsecutiveJuzs: isConsecutive,
                                      isUnspecifiedJuzs: false,
                                    }
                                  );
                                }
                              }}
                              className="text-emerald-600 focus:ring-emerald-500 w-4 h-4 shrink-0 mt-0.5 sm:mt-0"
                            />
                            <div className="leading-snug">
                              <span className="block font-black">1. أجزاء محددة وموحدة للمستوى</span>
                              <span className="block text-[10px] font-bold text-slate-500 dark:text-slate-400">
                                نفس الأجزاء لجميع متسابقي هذا المستوى
                              </span>
                            </div>
                          </label>

                          {/* الخيار 2: أجزاء خاصة لكل متسابق يحددها المقيم عند التقييم */}
                          <label
                            className={`min-h-[48px] px-3 py-2.5 rounded-xl border font-extrabold text-xs sm:text-sm flex items-start sm:items-center gap-2 cursor-pointer transition active:scale-95 ${
                              isUnspecified
                                ? 'bg-amber-50 border-2 border-amber-500 text-amber-950 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-500 shadow-2xs ring-2 ring-amber-400/30'
                                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 bg-slate-50/60 dark:bg-slate-800/40'
                            }`}
                          >
                            <input
                              type="radio"
                              name={`scopeType-${level.id}`}
                              checked={isUnspecified}
                              onChange={() => {
                                const defaultUnspecifiedCount =
                                  levelJuzCount < 30 ? levelJuzCount : 5;
                                updateLevel(level.id, {
                                  juzCount: defaultUnspecifiedCount,
                                  isConsecutiveJuzs: isConsecutive,
                                  isUnspecifiedJuzs: true,
                                  juzsOrSurahs: buildUnspecifiedScopeLabel(
                                    defaultUnspecifiedCount,
                                    isConsecutive
                                  ),
                                });
                              }}
                              className="text-amber-600 focus:ring-amber-500 w-4 h-4 shrink-0 mt-0.5 sm:mt-0"
                            />
                            <div className="leading-snug">
                              <span className="block font-black">
                                2. أجزاء خاصة لكل متسابق (يحددها المقيم)
                              </span>
                              <span className="block text-[10px] font-bold text-amber-800 dark:text-amber-300">
                                مثل: 5 أجزاء متتالية أو غير متتالية يختارها المقيم للطالب
                              </span>
                            </div>
                          </label>

                          {/* الخيار 3: سور معينة محددة لهذا المستوى */}
                          <label
                            className={`min-h-[48px] px-3 py-2.5 rounded-xl border font-extrabold text-xs sm:text-sm flex items-start sm:items-center gap-2 cursor-pointer transition active:scale-95 ${
                              isSpecificSurahs
                                ? 'bg-emerald-50 border-2 border-emerald-600 text-emerald-950 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-500 shadow-2xs'
                                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 bg-slate-50/60 dark:bg-slate-800/40'
                            }`}
                          >
                            <input
                              type="radio"
                              name={`scopeType-${level.id}`}
                              checked={isSpecificSurahs}
                              onChange={() =>
                                updateLevel(level.id, {
                                  juzsOrSurahs: 'السور: البقرة',
                                  isUnspecifiedJuzs: false,
                                })
                              }
                              className="text-emerald-600 focus:ring-emerald-500 w-4 h-4 shrink-0 mt-0.5 sm:mt-0"
                            />
                            <div className="leading-snug">
                              <span className="block font-black">3. سور معينة لهذا المستوى</span>
                              <span className="block text-[10px] font-bold text-slate-500 dark:text-slate-400">
                                تحديد سورة أو عدة سور محددة
                              </span>
                            </div>
                          </label>
                        </div>

                        {/* ==================== اللوحة الخاصة بالخيار الثاني: أجزاء خاصة لكل متسابق يحددها المقيم أثناء التقييم ==================== */}
                        {isUnspecified && (
                          <div className="p-4 bg-amber-50/70 dark:bg-amber-950/30 rounded-2xl border-2 border-amber-400 dark:border-amber-600 space-y-4 shadow-xs">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-amber-200/80 dark:border-amber-800/60 pb-3">
                              <div>
                                <h4 className="text-xs sm:text-sm font-black text-amber-950 dark:text-amber-100">
                                  إعداد مستوى بأجزاء خاصة لكل متسابق (يحددها المقيم عند الدخول لصفحة الطالب)
                                </h4>
                                <p className="text-[11px] font-bold text-amber-800 dark:text-amber-300 mt-0.5">
                                  حدد عدد الأجزاء المطلوبة من المتسابق، وهل يشترط أن تكون متتالية أم غير متتالية (متفرقة).
                                </p>
                              </div>
                              <span className="px-3 py-1 rounded-xl bg-amber-500 text-slate-950 font-black text-xs shrink-0 self-start sm:self-center">
                                {buildUnspecifiedScopeLabel(levelJuzCount, isConsecutive)}
                              </span>
                            </div>

                            {/* 1. اختيار عدد الأجزاء المطلوبة لكل متسابق */}
                            <div className="space-y-2">
                              <label className="text-xs font-black text-slate-800 dark:text-slate-200 block">
                                أ) عدد الأجزاء المطلوبة من كل متسابق في هذا المستوى:
                              </label>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {[1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25].map(cnt => (
                                  <button
                                    key={cnt}
                                    type="button"
                                    onClick={() => handleSetLevelJuzCount(cnt)}
                                    className={`min-w-[40px] h-9 px-2.5 rounded-xl text-xs font-black transition active:scale-95 cursor-pointer border ${
                                      levelJuzCount === cnt
                                        ? 'bg-emerald-700 text-white border-emerald-800 shadow-xs ring-2 ring-emerald-400/50'
                                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-emerald-500'
                                    }`}
                                  >
                                    {cnt} {cnt === 1 ? 'جزء' : cnt === 2 ? 'جزآن' : cnt <= 10 ? 'أجزاء' : 'جزءاً'}
                                  </button>
                                ))}
                                <div className="flex items-center gap-1.5 bg-white dark:bg-slate-900 px-2.5 py-1 rounded-xl border border-slate-300 dark:border-slate-700">
                                  <span className="text-[11px] font-bold text-slate-500">عدد آخر:</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={29}
                                    value={levelJuzCount}
                                    onChange={e => {
                                      const val = parseInt(e.target.value, 10);
                                      if (!isNaN(val)) handleSetLevelJuzCount(val);
                                    }}
                                    className="w-14 h-7 px-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center text-xs font-black text-slate-900 dark:text-white"
                                  />
                                </div>
                              </div>
                            </div>

                            {/* 2. اختيار هل الأجزاء متتالية أم غير متتالية (متفرقة) */}
                            <div className="space-y-2">
                              <label className="text-xs font-black text-slate-800 dark:text-slate-200 block">
                                ب) هل يشترط أن تكون الـ ({levelJuzCount}) أجزاء متتالية أم غير متتالية؟
                              </label>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <button
                                  type="button"
                                  onClick={() => handleToggleConsecutive(true)}
                                  className={`p-3 rounded-xl border-2 text-right transition active:scale-95 cursor-pointer flex items-start gap-2.5 ${
                                    isConsecutive
                                      ? 'bg-emerald-50 dark:bg-emerald-950/70 border-emerald-600 text-emerald-950 dark:text-emerald-100 shadow-xs'
                                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isConsecutive}
                                    readOnly
                                    className="w-4 h-4 mt-0.5 rounded accent-emerald-600 pointer-events-none shrink-0"
                                  />
                                  <div className="space-y-0.5">
                                    <div className="text-xs sm:text-sm font-black">
                                      متتالية (الافتراضي) — {levelJuzCount} أجزاء متتالية
                                    </div>
                                    <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                                      عندما يدخل المقيم لتقييم الطالب ينقر فقط على رقم الجزء الأول (مثلاً 6) فتتحدد تلقائياً الأجزاء ({levelJuzCount} أجزاء متتالية: من 6 إلى {Math.min(30, 6 + levelJuzCount - 1)}).
                                    </div>
                                  </div>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleToggleConsecutive(false)}
                                  className={`p-3 rounded-xl border-2 text-right transition active:scale-95 cursor-pointer flex items-start gap-2.5 ${
                                    !isConsecutive
                                      ? 'bg-amber-100/90 dark:bg-amber-950/70 border-amber-600 text-amber-950 dark:text-amber-100 shadow-xs'
                                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={!isConsecutive}
                                    readOnly
                                    className="w-4 h-4 mt-0.5 rounded accent-amber-600 pointer-events-none shrink-0"
                                  />
                                  <div className="space-y-0.5">
                                    <div className="text-xs sm:text-sm font-black">
                                      غير متتالية (متفرقة) — {levelJuzCount} أجزاء متفرقة
                                    </div>
                                    <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                                      عندما يدخل المقيم لتقييم الطالب يختار أي {levelJuzCount} أجزاء متفرقة خاصة بالطالب يدوياً من المصحف.
                                    </div>
                                  </div>
                                </button>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* ==================== اللوحة الخاصة بالخيار الأول: أجزاء محددة وموحدة للمستوى ==================== */}
                        {isSpecificFixedJuzs && (
                          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/80 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3">
                            {/* شريط عدد أجزاء المستوى + خيار متتالية (يظهر للمستويات الأقل من 30 جزءاً) */}
                            <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2.5">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-black text-slate-700 dark:text-slate-200">
                                    عدد أجزاء المستوى:
                                  </span>
                                  <div className="flex flex-wrap items-center gap-1">
                                    {[1, 2, 3, 5, 10, 15, 20, 25, 30].map(cnt => (
                                      <button
                                        key={cnt}
                                        type="button"
                                        onClick={() => handleSetLevelJuzCount(cnt)}
                                        className={`min-w-[34px] h-8 px-2 rounded-lg text-xs font-black transition active:scale-95 cursor-pointer border ${
                                          levelJuzCount === cnt
                                            ? 'bg-emerald-700 text-white border-emerald-700 shadow-2xs'
                                            : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                                        }`}
                                      >
                                        {cnt === 30 ? '30 (كامل)' : cnt}
                                      </button>
                                    ))}
                                    <input
                                      type="number"
                                      min={1}
                                      max={30}
                                      value={levelJuzCount}
                                      onChange={e => {
                                        const val = parseInt(e.target.value, 10);
                                        if (!isNaN(val)) handleSetLevelJuzCount(val);
                                      }}
                                      className="w-16 h-8 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-center text-xs font-black text-slate-900 dark:text-white"
                                      title="عدد أجزاء المستوى"
                                    />
                                  </div>
                                </div>

                                {/* مربع علامة صح "متتالية" للمستويات الأقل من 30 جزءاً */}
                                {isLessThan30 && (
                                  <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/60 border-2 border-amber-400 dark:border-amber-600 text-amber-950 dark:text-amber-200 font-black text-xs sm:text-sm cursor-pointer select-none shadow-2xs transition active:scale-95">
                                    <input
                                      type="checkbox"
                                      checked={isConsecutive}
                                      onChange={e => handleToggleConsecutive(e.target.checked)}
                                      className="w-4 h-4 rounded accent-emerald-600 cursor-pointer"
                                    />
                                    <span>متتالية</span>
                                    <span className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
                                      ({isConsecutive ? 'تلقائياً عند اختيار جزء' : 'أجزاء متفرقة'})
                                    </span>
                                  </label>
                                )}
                              </div>

                              {isLessThan30 && (
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                                  <span>
                                    {isConsecutive
                                      ? `عند النقر على أي جزء بالأسفل، سيتم تحديده مع ${
                                          levelJuzCount - 1
                                        } أجزاء تليه تلقائياً (${levelJuzCount} أجزاء متتالية).`
                                      : `يمكنك النقر على أرقام الأجزاء لتحديد ${levelJuzCount} أجزاء متفرقة يدوياً.`}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => applyJuzSelection([])}
                                    className="px-3 py-1.5 rounded-xl font-black text-xs transition active:scale-95 cursor-pointer border shrink-0 flex items-center gap-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-700"
                                  >
                                    <span>
                                      تحويل إلى: أجزاء خاصة لكل متسابق (يحددها المقيم)
                                    </span>
                                  </button>
                                </div>
                              )}
                            </div>

                            {/* شريط عرض النطاق المتتالي + أزرار تحديد الكل وإلغاء التحديد */}
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-slate-700">
                              <div className="space-y-0.5">
                                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block">
                                  الأجزاء المختارة في هذا المستوى ({currentJuzNums.length} جزء):
                                </span>
                                <div className="text-sm sm:text-base font-black text-emerald-800 dark:text-emerald-300">
                                  {formattedJuzSummary
                                    ? formattedJuzSummary
                                    : 'لم يتم تحديد أي جزء بعد (اختر من الأجزاء بالأسفل)'}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    applyJuzSelection(
                                      Array.from({ length: 30 }, (_, i) => i + 1),
                                      {
                                        juzCount: 30,
                                        isConsecutiveJuzs: true,
                                        isUnspecifiedJuzs: false,
                                      }
                                    )
                                  }
                                  className={`min-h-[38px] px-3.5 py-1.5 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer border ${
                                    all30Selected
                                      ? 'bg-emerald-700 text-white border-emerald-700 shadow-2xs'
                                      : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700'
                                  }`}
                                >
                                  <Check size={15} />
                                  <span>تحديد الكل (من 1 إلى 30)</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => applyJuzSelection([])}
                                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800/60 font-black text-xs flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer"
                                >
                                  <span>جعلها يحددها المقيم لكل طالب</span>
                                </button>
                              </div>
                            </div>

                            {/* اختصارات سريعة للنطاقات المتتالية الشائعة */}
                            <div className="space-y-1.5">
                              <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block">
                                اختصارات سريعة للأجزاء المتتالية أو اضغط على رقم الجزء الأول بالأسفل:
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {[
                                  {
                                    label: 'من 1 إلى 30 (كامل)',
                                    nums: Array.from({ length: 30 }, (_, i) => i + 1),
                                  },
                                  {
                                    label: 'من 1 إلى 20',
                                    nums: Array.from({ length: 20 }, (_, i) => i + 1),
                                  },
                                  {
                                    label: 'من 1 إلى 15',
                                    nums: Array.from({ length: 15 }, (_, i) => i + 1),
                                  },
                                  {
                                    label: 'من 1 إلى 10',
                                    nums: Array.from({ length: 10 }, (_, i) => i + 1),
                                  },
                                  {
                                    label: 'من 1 إلى 5',
                                    nums: [1, 2, 3, 4, 5],
                                  },
                                  {
                                    label: 'من 6 إلى 10',
                                    nums: [6, 7, 8, 9, 10],
                                  },
                                  {
                                    label: 'من 26 إلى 30',
                                    nums: [26, 27, 28, 29, 30],
                                  },
                                  {
                                    label: 'من 28 إلى 30',
                                    nums: [28, 29, 30],
                                  },
                                  {
                                    label: 'من 29 إلى 30',
                                    nums: [29, 30],
                                  },
                                  {
                                    label: 'الجزء 30 (عم)',
                                    nums: [30],
                                  },
                                ].map((preset, idx) => {
                                  const presetFormatted = formatJuzsFromNumbers(preset.nums);
                                  const isPresetActive =
                                    !isUnspecified &&
                                    formattedJuzSummary === presetFormatted &&
                                    currentJuzNums.length === preset.nums.length;
                                  return (
                                    <button
                                      key={idx}
                                      type="button"
                                      onClick={() =>
                                        applyJuzSelection(preset.nums, {
                                          juzCount: preset.nums.length,
                                          isConsecutiveJuzs: true,
                                          isUnspecifiedJuzs: false,
                                        })
                                      }
                                      className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-black transition active:scale-95 cursor-pointer ${
                                        isPresetActive
                                          ? 'bg-amber-500 text-slate-950 shadow-2xs'
                                          : 'bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-slate-700 hover:bg-emerald-50'
                                      }`}
                                    >
                                      {preset.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {/* شبكة الأجزاء من 1 إلى 30 */}
                            <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
                              {Array.from({ length: 30 }, (_, i) => i + 1).map(juz => {
                                const isSelected = !isUnspecified && currentJuzNums.includes(juz);
                                const isFirstOfConsecutive =
                                  isSelected &&
                                  isLessThan30 &&
                                  isConsecutive &&
                                  currentJuzNums[0] === juz;
                                return (
                                  <button
                                    key={juz}
                                    type="button"
                                    onClick={() => {
                                      if (isLessThan30 && isConsecutive) {
                                        const start = Math.min(
                                          juz,
                                          Math.max(1, 30 - levelJuzCount + 1)
                                        );
                                        const consecutiveNums = Array.from(
                                          { length: levelJuzCount },
                                          (_, idx) => start + idx
                                        );
                                        applyJuzSelection(consecutiveNums, {
                                          juzCount: levelJuzCount,
                                          isConsecutiveJuzs: true,
                                          isUnspecifiedJuzs: false,
                                        });
                                        return;
                                      }

                                      const nextNums = isSelected
                                        ? currentJuzNums.filter(j => j !== juz)
                                        : [...currentJuzNums, juz].sort((a, b) => a - b);
                                      applyJuzSelection(nextNums, {
                                        juzCount:
                                          nextNums.length > 0 ? nextNums.length : levelJuzCount,
                                        isConsecutiveJuzs: false,
                                      });
                                    }}
                                    className={`min-h-[40px] p-1.5 text-xs sm:text-sm rounded-xl font-black transition active:scale-95 cursor-pointer relative ${
                                      isSelected
                                        ? isFirstOfConsecutive
                                          ? 'bg-emerald-800 text-white shadow-xs ring-2 ring-amber-400'
                                          : 'bg-emerald-700 text-white shadow-xs'
                                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                                    }`}
                                  >
                                    {juz}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* الخيار الثاني: سور معينة محددة (مع تحديد الكل وإلغاء الكل) */}
                        {isSpecificSurahs && (
                          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/80 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3">
                            {(() => {
                              const allSurahList = surahNames.slice(1);
                              const currentSurahs = level.juzsOrSurahs
                                .replace('السور:', '')
                                .split('،')
                                .map(s => s.trim())
                                .filter(Boolean);
                              const allSurahsSelected =
                                currentSurahs.length === allSurahList.length;

                              return (
                                <>
                                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-slate-700">
                                    <div className="text-xs font-black text-slate-700 dark:text-slate-200">
                                      اضغط لتحديد السور المطلوبة في هذا المستوى ({currentSurahs.length} سورة محددة):
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateLevel(level.id, {
                                            juzsOrSurahs: `السور: ${allSurahList.join('، ')}`,
                                          })
                                        }
                                        className={`min-h-[34px] px-3 py-1 rounded-xl font-black text-xs transition active:scale-95 cursor-pointer border ${
                                          allSurahsSelected
                                            ? 'bg-emerald-700 text-white border-emerald-700'
                                            : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700'
                                        }`}
                                      >
                                        تحديد الكل
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateLevel(level.id, { juzsOrSurahs: 'السور: ' })
                                        }
                                        disabled={currentSurahs.length === 0}
                                        className="min-h-[34px] px-3 py-1 rounded-xl bg-red-50 hover:bg-red-100 disabled:opacity-40 text-red-700 border border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800/60 font-black text-xs transition active:scale-95 cursor-pointer"
                                      >
                                        إلغاء الكل
                                      </button>
                                    </div>
                                  </div>

                                  <div className="flex flex-wrap gap-1.5 max-h-52 overflow-y-auto p-1">
                                    {allSurahList.map((surah, idx) => {
                                      const isSelected = currentSurahs.includes(surah);
                                      return (
                                        <button
                                          key={idx}
                                          type="button"
                                          onClick={() => {
                                            const next = isSelected
                                              ? currentSurahs.filter(s => s !== surah)
                                              : [...currentSurahs, surah];
                                            updateLevel(level.id, {
                                              juzsOrSurahs: `السور: ${next.join('، ')}`,
                                            });
                                          }}
                                          className={`min-h-[38px] px-3 py-1.5 text-xs rounded-xl font-bold transition active:scale-95 cursor-pointer ${
                                            isSelected
                                              ? 'bg-emerald-700 text-white shadow-xs'
                                              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
                                          }`}
                                        >
                                          {surah}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </>
                              );
                            })()}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>

                <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                    <div>
                      <label className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 font-bold mb-1 block">
                        عدد المقاطع للاختبار (الافتراضي 5 مقاطع)
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={level.segmentsCount}
                        onFocus={e => e.target.select()}
                        onChange={e =>
                          updateLevel(level.id, {
                            segmentsCount: Math.max(1, Number(e.target.value) || 1),
                          })
                        }
                        className="w-full min-h-[42px] border border-slate-300 dark:border-slate-700 p-2 rounded-xl bg-slate-50 dark:bg-slate-800 font-black text-center text-sm"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 font-bold mb-1 block">
                        الدرجة النهائية العظمى
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={level.maxScore}
                        onFocus={e => e.target.select()}
                        onChange={e =>
                          updateLevel(level.id, {
                            maxScore: Math.max(1, Number(e.target.value) || 100),
                          })
                        }
                        className="w-full min-h-[42px] border border-slate-300 dark:border-slate-700 p-2 rounded-xl bg-slate-50 dark:bg-slate-800 font-black text-center text-sm"
                      />
                    </div>
                  </div>

                  {/* اختيار عدد الأسطر الفعلي للمقطع مصمم خصيصاً لشاشة الهاتف */}
                  <div className="p-2.5 sm:p-3 rounded-xl bg-emerald-50/50 dark:bg-slate-800/70 border border-emerald-200/70 dark:border-slate-700 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] sm:text-xs font-black text-emerald-950 dark:text-emerald-300">
                        عدد الأسطر الفعلي للمقطع:
                      </span>
                      <div className="flex items-center gap-1 bg-white dark:bg-slate-900 p-1 rounded-lg border border-slate-200 dark:border-slate-700">
                        <button
                          type="button"
                          onClick={() =>
                            updateLevel(level.id, {
                              linesPerSegment: Math.max(1, (level.linesPerSegment || 7) - 1),
                            })
                          }
                          className="w-7 h-7 sm:w-8 sm:h-8 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 font-black text-sm text-slate-700 dark:text-slate-200 flex items-center justify-center active:scale-95 cursor-pointer"
                        >
                          -
                        </button>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={level.linesPerSegment}
                          onChange={e =>
                            updateLevel(level.id, {
                              linesPerSegment: Math.max(
                                1,
                                Math.min(20, Number(e.target.value) || 1)
                              ),
                            })
                          }
                          className="w-12 text-center font-black text-xs sm:text-sm bg-transparent text-emerald-900 dark:text-emerald-300 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            updateLevel(level.id, {
                              linesPerSegment: Math.min(20, (level.linesPerSegment || 7) + 1),
                            })
                          }
                          className="w-7 h-7 sm:w-8 sm:h-8 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 font-black text-sm text-slate-700 dark:text-slate-200 flex items-center justify-center active:scale-95 cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                      {[4, 5, 6, 7, 8, 10, 12, 15].map(preset => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() =>
                            updateLevel(level.id, { linesPerSegment: preset })
                          }
                          className={`min-h-[34px] py-1 px-1 rounded-lg text-[11px] font-black transition active:scale-95 cursor-pointer border ${
                            level.linesPerSegment === preset
                              ? 'bg-emerald-700 text-white border-emerald-700 shadow-2xs'
                              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {preset} أسطر
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

                {/* ==================== قسم اللجان وإضافة وتوزيع المتسابقين داخل هذا المستوى ==================== */}
                {(() => {
                  const levelCommittees = resolveLevelCommittees(
                    level,
                    comp.evaluators || []
                  );
                  const activeCommitteeId =
                    levelCommittees.some(
                      c => Number(c.id) === Number(activeCommitteeByLevel[level.id])
                    )
                      ? Number(activeCommitteeByLevel[level.id])
                      : Number(levelCommittees[0]?.id || 1);
                  const activeCommittee =
                    levelCommittees.find(
                      c => Number(c.id) === Number(activeCommitteeId)
                    ) || levelCommittees[0];

                  const sortedLevelEvaluators = sortByArabicName(comp.evaluators || []);
                  const sortedLevelParticipants = sortByArabicName(levelParticipants);

                  const activeCommitteeParticipants = sortedLevelParticipants.filter(
                    p =>
                      Number(resolveParticipantCommitteeId(p, levelCommittees)) ===
                      Number(activeCommittee?.id || 1)
                  );

                  const selectedIdsInLevel = (
                    selectedParticipantIdsByLevel[level.id] || []
                  ).filter(id =>
                    activeCommitteeParticipants.some(p => Number(p.id) === Number(id))
                  );

                  const isAllActiveCommitteeSelected =
                    activeCommitteeParticipants.length > 0 &&
                    selectedIdsInLevel.length === activeCommitteeParticipants.length;

                  const otherCommitteesInLevel = levelCommittees.filter(
                    c => Number(c.id) !== Number(activeCommittee?.id)
                  );

                  const levelHeadEvaluator = getLevelHeadEvaluator(comp, level);
                  const assignedLevelEvaluatorIds = new Set<number>([
                    ...levelCommittees.flatMap(c => (c.evaluatorIds || []).map(Number)),
                    ...sortedLevelEvaluators
                      .filter(ev => {
                        const ids = Array.isArray(ev.levelIds) ? ev.levelIds.map(Number) : [];
                        return ids.length === 0 || ids.includes(Number(level.id));
                      })
                      .map(ev => Number(ev.id)),
                  ]);
                  const evaluatorsInThisLevel = sortedLevelEvaluators.filter(ev =>
                    assignedLevelEvaluatorIds.has(Number(ev.id))
                  );
                  const otherCompEvaluators = sortedLevelEvaluators.filter(
                    ev => !assignedLevelEvaluatorIds.has(Number(ev.id))
                  );

                  return (
                    <div className={`p-3.5 sm:p-4 rounded-2xl space-y-3.5 ${levelTheme.participantsBox}`}>
                      {/* شريط تعيين رئيس المستوى من المقيمين */}
                      <div className="bg-amber-50/80 dark:bg-amber-950/30 p-3 rounded-2xl border-2 border-amber-300/90 dark:border-amber-800/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-2xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-2xs">
                            <Crown size={16} />
                          </div>
                          <div className="min-w-0">
                            <span className="text-xs font-black text-amber-950 dark:text-amber-200 block">
                              رئيس المستوى من المقيمين
                            </span>
                            <span className="text-[11px] font-bold text-amber-800/90 dark:text-amber-300/80 block leading-snug break-words">
                              {levelHeadEvaluator
                                ? `الرئيس الحالي: ${levelHeadEvaluator.name}`
                                : 'اختر أحد المقيمين لتعيينه رئيساً لهذا المستوى'}
                            </span>
                          </div>
                        </div>

                        <select
                          value={level.headEvaluatorId ? String(level.headEvaluatorId) : ''}
                          onChange={e => handleSetLevelHeadEvaluator(level, e.target.value)}
                          className="w-full sm:w-64 min-h-[42px] border-2 border-amber-400 dark:border-amber-700 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 font-black text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500 cursor-pointer"
                        >
                          <option value="">-- بدون تحديد رئيس للمستوى --</option>
                          {evaluatorsInThisLevel.length > 0 && (
                            <optgroup label="مقيمو هذا المستوى">
                              {evaluatorsInThisLevel.map(ev => (
                                <option key={ev.id} value={ev.id}>
                                  ★ {ev.name}
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {otherCompEvaluators.length > 0 && (
                            <optgroup label="بقية مقيمي المسابقة">
                              {otherCompEvaluators.map(ev => (
                                <option key={ev.id} value={ev.id}>
                                  {ev.name}
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                      </div>

                      {/* 1. شريط اللجان داخل المستوى + زر إضافة لجنة + زر التقسيم التلقائي بالتساوي */}
                      <div className="bg-white dark:bg-slate-900 p-3 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3 shadow-2xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {levelCommittees.map(comm => {
                              const isSelectedComm =
                                Number(comm.id) === Number(activeCommittee?.id);
                              const commPartCount = sortedLevelParticipants.filter(
                                p =>
                                  Number(
                                    resolveParticipantCommitteeId(p, levelCommittees)
                                  ) === Number(comm.id)
                              ).length;

                              return (
                                <div
                                  key={comm.id}
                                  className={`inline-flex items-center rounded-xl border text-xs font-black transition ${
                                    isSelectedComm
                                      ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-200'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveCommitteeByLevel(prev => ({
                                        ...prev,
                                        [level.id]: comm.id,
                                      }));
                                      setSelectedParticipantIdsByLevel(prev => ({
                                        ...prev,
                                        [level.id]: [],
                                      }));
                                    }}
                                    className="px-3 py-2 flex items-center gap-1.5 cursor-pointer"
                                  >
                                    {comm.headEvaluatorId && (
                                      <Crown
                                        size={12}
                                        className={
                                          isSelectedComm
                                            ? 'text-amber-300 shrink-0'
                                            : 'text-amber-500 shrink-0'
                                        }
                                      />
                                    )}
                                    <span>{comm.name}</span>
                                    <span
                                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${
                                        isSelectedComm
                                          ? 'bg-black/25 text-white'
                                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                                      }`}
                                    >
                                      {commPartCount}
                                    </span>
                                  </button>
                                  {levelCommittees.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleRemoveCommitteeFromLevel(level, comm.id)
                                      }
                                      className={`pl-2 pr-1 py-2 text-xs hover:opacity-80 cursor-pointer ${
                                        isSelectedComm
                                          ? 'text-red-200'
                                          : 'text-red-500'
                                      }`}
                                      title={`حذف ${comm.name}`}
                                    >
                                      ×
                                    </button>
                                  )}
                                </div>
                              );
                            })}

                            <button
                              type="button"
                              onClick={() => handleAddCommitteeToLevel(level)}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-800 text-xs font-black flex items-center gap-1 transition active:scale-95 cursor-pointer"
                            >
                              <Plus size={14} />
                              <span>إضافة لجنة</span>
                            </button>
                          </div>

                          {levelCommittees.length > 1 && sortedLevelParticipants.length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleAutoDistributeLevelParticipants(level)}
                              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black flex items-center gap-1.5 transition active:scale-95 cursor-pointer shadow-xs"
                            >
                              <ArrowUpDown size={14} />
                              <span>
                                تقسيم تلقائي بالتساوي ({levelCommittees.length} لجان)
                              </span>
                            </button>
                          )}
                        </div>

                        {/* تعيين رئيس اللجنة النشطة (يمكن أن يتكرر الاسم كرئيس مستوى ورئيس لجنة) */}
                        {activeCommittee && (() => {
                          const activeCommMemberIds = new Set(
                            (activeCommittee.evaluatorIds || []).map(Number)
                          );
                          const activeCommHeadEvaluator =
                            activeCommittee.headEvaluatorId !== undefined
                              ? sortedLevelEvaluators.find(
                                  e => Number(e.id) === Number(activeCommittee.headEvaluatorId)
                                ) || null
                              : null;
                          const commMembersForSelect = sortedLevelEvaluators.filter(ev =>
                            activeCommMemberIds.has(Number(ev.id))
                          );
                          const otherLevelEvalsForComm = evaluatorsInThisLevel.filter(
                            ev => !activeCommMemberIds.has(Number(ev.id))
                          );
                          const remainingCompEvalsForComm = otherCompEvaluators.filter(
                            ev => !activeCommMemberIds.has(Number(ev.id))
                          );
                          return (
                            <div className="bg-indigo-50/80 dark:bg-indigo-950/30 p-2.5 sm:p-3 rounded-xl border border-indigo-300/90 dark:border-indigo-800/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
                                  <Crown size={14} />
                                </div>
                                <div className="min-w-0">
                                  <span className="text-xs font-black text-indigo-950 dark:text-indigo-200 block">
                                    رئيس {activeCommittee.name}
                                  </span>
                                  <span className="text-[10.5px] font-bold text-indigo-800/90 dark:text-indigo-300/80 block leading-snug break-words">
                                    {activeCommHeadEvaluator
                                      ? `رئيس اللجنة: ${activeCommHeadEvaluator.name}`
                                      : 'يمكن اختيار أي مقيم (ولو كان رئيساً لمستوى أو لجنة أخرى)'}
                                  </span>
                                </div>
                              </div>

                              <select
                                value={
                                  activeCommittee.headEvaluatorId
                                    ? String(activeCommittee.headEvaluatorId)
                                    : ''
                                }
                                onChange={e =>
                                  handleSetCommitteeHeadEvaluator(
                                    level,
                                    activeCommittee.id,
                                    e.target.value
                                  )
                                }
                                className="w-full sm:w-64 min-h-[40px] border-2 border-indigo-300 dark:border-indigo-700 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 font-black text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 cursor-pointer"
                              >
                                <option value="">-- بدون تحديد رئيس للجنة --</option>
                                {commMembersForSelect.length > 0 && (
                                  <optgroup label={`أعضاء ${activeCommittee.name}`}>
                                    {commMembersForSelect.map(ev => (
                                      <option key={ev.id} value={ev.id}>
                                        ★ {ev.name}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                {otherLevelEvalsForComm.length > 0 && (
                                  <optgroup label="بقية مقيمي هذا المستوى">
                                    {otherLevelEvalsForComm.map(ev => (
                                      <option key={ev.id} value={ev.id}>
                                        {ev.name}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                {remainingCompEvalsForComm.length > 0 && (
                                  <optgroup label="بقية مقيمي المسابقة">
                                    {remainingCompEvalsForComm.map(ev => (
                                      <option key={ev.id} value={ev.id}>
                                        {ev.name}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                              </select>
                            </div>
                          );
                        })()}

                        {/* المقيمون في اللجنة النشطة (مرتبون هجائياً) + زر إضافة المقيمين في اللجنة */}
                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] sm:text-xs font-black text-slate-700 dark:text-slate-300">
                              مقيمو {activeCommittee?.name} ({(activeCommittee?.evaluatorIds || []).length}):
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setShowAddEvalInCommitteeByLevel(prev => ({
                                  ...prev,
                                  [level.id]: !prev[level.id],
                                }))
                              }
                              className="min-h-[34px] px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 transition active:scale-95 cursor-pointer shadow-2xs"
                            >
                              <UserPlus size={14} />
                              <span>
                                {showAddEvalInCommitteeByLevel[level.id]
                                  ? 'إغلاق إضافة المقيمين'
                                  : `إضافة مقيمين في ${activeCommittee?.name}`}
                              </span>
                            </button>
                          </div>

                          {showAddEvalInCommitteeByLevel[level.id] && (
                            <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-slate-800/80 border border-emerald-200 dark:border-slate-700 space-y-2.5">
                              {/* اختيار من قائمة المقيمين المعتمدين */}
                              {sortedGlobalEvaluators.length > 0 && (
                                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                                  <select
                                    value={selectedGlobalEvalForCommitteeByLevel[level.id] || ''}
                                    onChange={e =>
                                      setSelectedGlobalEvalForCommitteeByLevel(prev => ({
                                        ...prev,
                                        [level.id]: e.target.value,
                                      }))
                                    }
                                    className="flex-1 min-h-[40px] border border-emerald-300 dark:border-slate-600 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 font-bold text-xs text-slate-900 dark:text-white"
                                  >
                                    <option value="">
                                      -- اختر مقيماً لإضافته في {activeCommittee?.name} --
                                    </option>
                                    {sortedGlobalEvaluators.map(ge => (
                                      <option key={ge.id} value={ge.id}>
                                        {ge.name} (رمز الدخول: {ge.pin})
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    disabled={!selectedGlobalEvalForCommitteeByLevel[level.id]}
                                    onClick={() =>
                                      handleAddGlobalEvaluatorToCommittee(
                                        level,
                                        activeCommittee.id
                                      )
                                    }
                                    className="min-h-[40px] px-4 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white text-xs font-black flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer shrink-0"
                                  >
                                    <Plus size={15} />
                                    <span>إضافة في {activeCommittee?.name}</span>
                                  </button>
                                </div>
                              )}

                              {/* إضافة مقيم جديد مباشرة إلى اللجنة */}
                              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1.5 border-t border-emerald-200/60 dark:border-slate-700">
                                <input
                                  type="text"
                                  value={newEvalNameByLevel[level.id] || ''}
                                  onChange={e =>
                                    setNewEvalNameByLevel(prev => ({
                                      ...prev,
                                      [level.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="اسم مقيم جديد..."
                                  className="flex-1 min-h-[40px] border border-slate-300 dark:border-slate-600 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 font-bold text-xs text-slate-900 dark:text-white"
                                />
                                <input
                                  type="text"
                                  value={newEvalPinByLevel[level.id] || ''}
                                  onChange={e =>
                                    setNewEvalPinByLevel(prev => ({
                                      ...prev,
                                      [level.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="رمز الدخول (اختياري)"
                                  className="sm:w-36 min-h-[40px] border border-slate-300 dark:border-slate-600 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 font-mono font-bold text-xs text-slate-900 dark:text-white"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCreateAndAddNewEvaluatorToCommittee(
                                      level,
                                      activeCommittee.id
                                    )
                                  }
                                  className="min-h-[40px] px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer shrink-0"
                                >
                                  <UserPlus size={14} />
                                  <span>إضافة مقيم جديد للجنة</span>
                                </button>
                              </div>
                            </div>
                          )}

                          {sortedLevelEvaluators.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {sortedLevelEvaluators.map(ev => {
                                const isAssignedToComm = (
                                  activeCommittee?.evaluatorIds || []
                                )
                                  .map(Number)
                                  .includes(Number(ev.id));
                                const isLevelHead =
                                  level.headEvaluatorId !== undefined &&
                                  Number(level.headEvaluatorId) === Number(ev.id);
                                const isCommitteeHead =
                                  activeCommittee?.headEvaluatorId !== undefined &&
                                  Number(activeCommittee.headEvaluatorId) === Number(ev.id);
                                const isAnyHead = isLevelHead || isCommitteeHead;
                                const headBadgeText =
                                  isLevelHead && isCommitteeHead
                                    ? 'رئيس المستوى واللجنة'
                                    : isCommitteeHead
                                    ? 'رئيس اللجنة'
                                    : isLevelHead
                                    ? 'رئيس المستوى'
                                    : '';
                                return (
                                  <button
                                    key={ev.id}
                                    type="button"
                                    onClick={() =>
                                      handleToggleEvaluatorInCommittee(
                                        level,
                                        activeCommittee.id,
                                        ev.id
                                      )
                                    }
                                    className={`px-2.5 py-1 rounded-xl text-xs font-black flex items-center gap-1 transition active:scale-95 cursor-pointer border ${
                                      isAssignedToComm
                                        ? isAnyHead
                                          ? 'bg-amber-600 text-white border-amber-700 shadow-2xs'
                                          : 'bg-emerald-700 text-white border-emerald-700 shadow-2xs'
                                        : isAnyHead
                                        ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700'
                                        : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                                    }`}
                                  >
                                    {isAnyHead ? (
                                      <Crown
                                        size={12}
                                        className={`shrink-0 ${
                                          isAssignedToComm
                                            ? 'text-amber-200'
                                            : 'text-amber-500'
                                        }`}
                                      />
                                    ) : (
                                      <Check
                                        size={12}
                                        className={
                                          isAssignedToComm ? 'opacity-100' : 'opacity-25'
                                        }
                                      />
                                    )}
                                    <span>{ev.name}</span>
                                    {headBadgeText && (
                                      <span
                                        className={`text-[9px] px-1 py-0.2 rounded ${
                                          isAssignedToComm
                                            ? 'bg-black/20 text-white'
                                            : 'bg-amber-200/70 dark:bg-amber-900 text-amber-900 dark:text-amber-200'
                                        }`}
                                      >
                                        {headBadgeText}
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <span className="text-[11px] font-bold text-slate-400 block">
                              لا يوجد مقيمون مضافون للمسابقة بعد
                            </span>
                          )}
                        </div>
                      </div>

                      {/* 2. إضافة متسابقي هذا المستوى */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <UserPlus className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                          <h4 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white">
                            إضافة المتسابقين في «{level.name}» ({activeCommittee?.name})
                          </h4>
                        </div>

                        {detectedLinesCount > 0 && (
                          <span className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-xs font-black self-start sm:self-auto">
                            جاهز للإضافة: {detectedLinesCount} متسابق
                          </span>
                        )}
                      </div>

                      <textarea
                        rows={3}
                        value={rawBulkText}
                        onChange={e =>
                          setBulkNamesByLevel(prev => ({
                            ...prev,
                            [level.id]: e.target.value,
                          }))
                        }
                        placeholder={`الصق أو اكتب أسماء المتسابقين هنا (كل سطر اسم متسابق)...`}
                        className={`w-full p-3 rounded-xl border-2 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-bold text-xs sm:text-sm focus:outline-none focus:ring-2 leading-relaxed ${levelTheme.inputFocusBorder}`}
                      />

                      <div className="flex flex-col sm:flex-row flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleAddBulkParticipantsToLevel(level)}
                          className="w-full sm:w-auto min-h-[44px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm transition active:scale-95 cursor-pointer"
                        >
                          <Plus size={18} />
                          <span>
                            إضافة الأسماء
                            {detectedLinesCount > 0 ? ` (${detectedLinesCount})` : ''}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setTargetImportLevelId(level.id);
                            excelInputRef.current?.click();
                          }}
                          className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-xs transition active:scale-95 cursor-pointer"
                        >
                          <FileSpreadsheet size={17} />
                          <span>استيراد إكسل لهذا المستوى</span>
                        </button>
                      </div>

                      {/* 3. عرض المتسابقين في اللجنة النشطة مرتبين هجائياً مع التحديد والنقل الجماعي */}
                      {sortedLevelParticipants.length > 0 && (
                        <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-700 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-black text-slate-800 dark:text-slate-200">
                              {levelCommittees.length > 1
                                ? `متسابقو ${activeCommittee?.name} (${activeCommitteeParticipants.length} من ${sortedLevelParticipants.length}):`
                                : `المتسابقون في «${level.name}» (${sortedLevelParticipants.length}):`}
                            </span>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {levelCommittees.length > 1 &&
                                activeCommitteeParticipants.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isAllActiveCommitteeSelected) {
                                        setSelectedParticipantIdsByLevel(prev => ({
                                          ...prev,
                                          [level.id]: [],
                                        }));
                                      } else {
                                        setSelectedParticipantIdsByLevel(prev => ({
                                          ...prev,
                                          [level.id]: activeCommitteeParticipants.map(
                                            p => p.id
                                          ),
                                        }));
                                      }
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-[11px] font-black cursor-pointer"
                                  >
                                    {isAllActiveCommitteeSelected
                                      ? 'إلغاء التحديد'
                                      : 'تحديد الكل'}
                                  </button>
                                )}

                              <button
                                type="button"
                                onClick={() =>
                                  setDeleteConfirmLevelAllParticipants(level)
                                }
                                className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800/60 text-[11px] font-black transition active:scale-95 flex items-center gap-1 cursor-pointer"
                                title={`حذف جميع متسابقي ${level.name}`}
                              >
                                <Trash2 size={13} className="shrink-0" />
                                <span>
                                  حذف جميع متسابقي هذا المستوى ({sortedLevelParticipants.length})
                                </span>
                              </button>
                            </div>
                          </div>

                          {/* شريط النقل الجماعي للمتسابقين المحددين إلى لجنة أخرى داخل المستوى */}
                          {levelCommittees.length > 1 && selectedIdsInLevel.length > 0 && (
                            <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-300 dark:border-indigo-800 flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-black text-indigo-950 dark:text-indigo-200">
                                نقل المحددين ({selectedIdsInLevel.length}) إلى:
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {otherCommitteesInLevel.map(targetComm => (
                                  <button
                                    key={targetComm.id}
                                    type="button"
                                    onClick={() =>
                                      handleMoveSelectedParticipantsToCommittee(
                                        level,
                                        targetComm.id
                                      )
                                    }
                                    className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black transition active:scale-95 cursor-pointer shadow-2xs"
                                  >
                                    {targetComm.name}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {activeCommitteeParticipants.length > 0 ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-1.5 max-h-60 overflow-y-auto p-1">
                              {activeCommitteeParticipants.map((p, idx) => {
                                const isChecked = selectedIdsInLevel.includes(p.id);
                                return (
                                  <div
                                    key={p.id}
                                    onClick={() => {
                                      if (levelCommittees.length <= 1) return;
                                      setSelectedParticipantIdsByLevel(prev => {
                                        const cur = prev[level.id] || [];
                                        const next = cur.includes(p.id)
                                          ? cur.filter(id => id !== p.id)
                                          : [...cur, p.id];
                                        return { ...prev, [level.id]: next };
                                      });
                                    }}
                                    className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-bold transition ${
                                      levelCommittees.length > 1 ? 'cursor-pointer' : ''
                                    } ${
                                      isChecked
                                        ? 'bg-indigo-50/90 dark:bg-indigo-950/50 border-indigo-500 text-indigo-950 dark:text-indigo-100'
                                        : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                                    }`}
                                  >
                                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                      {levelCommittees.length > 1 && (
                                        <input
                                          type="checkbox"
                                          checked={isChecked}
                                          onChange={() => {}}
                                          className="w-4 h-4 rounded accent-indigo-600 shrink-0 cursor-pointer"
                                        />
                                      )}
                                      <span className="text-emerald-700 dark:text-emerald-400 font-black shrink-0">
                                        {idx + 1}.
                                      </span>
                                      <span className="truncate">{p.name}</span>
                                    </div>
                                    <div
                                      className="flex items-center gap-1 shrink-0"
                                      onClick={e => e.stopPropagation()}
                                    >
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setEditingLevelParticipant({ ...p })
                                        }
                                        className="w-6 h-6 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center transition cursor-pointer"
                                        title="تعديل"
                                      >
                                        <Edit size={12} />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setDeleteConfirmLevelParticipant({
                                            id: p.id,
                                            name: p.name,
                                          })
                                        }
                                        className="w-6 h-6 rounded-lg hover:bg-red-100 text-red-500 flex items-center justify-center transition cursor-pointer"
                                        title="حذف"
                                      >
                                        ×
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="p-3 rounded-xl bg-white/70 dark:bg-slate-900/50 border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs font-bold text-slate-500">
                              لا يوجد متسابقون في {activeCommittee?.name} حالياً
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          );
        })}
      </div>

      {/* Save / Cancel Bar */}
      <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2.5 pt-4 border-t border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={handleCancel}
          className="min-h-[48px] px-5 py-3 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs sm:text-sm font-black transition active:scale-95 flex items-center justify-center cursor-pointer"
        >
          إلغاء التعديلات
        </button>
        <button
          type="button"
          onClick={handleSave}
          className="min-h-[48px] px-6 py-3 rounded-xl bg-emerald-700 text-white hover:bg-emerald-800 text-xs sm:text-sm font-black flex items-center justify-center gap-2 shadow-md transition active:scale-95 cursor-pointer"
        >
          <Save size={18} />
          <span>حفظ إعدادات المستويات</span>
        </button>
      </div>

      {/* تأكيد حذف المستوى */}
      <ConfirmDeleteModal
        isOpen={!!deleteConfirmLevel}
        title="تأكيد حذف المستوى"
        message="هل أنت متأكد من حذف هذا المستوى؟ سيتم مسح جميع معاييره وبنود الخصم المرتبطة به."
        itemTitle={deleteConfirmLevel?.name}
        confirmLabel="نعم، حذف المستوى"
        onConfirm={() => {
          if (deleteConfirmLevel) {
            removeLevel(deleteConfirmLevel.id);
            setDeleteConfirmLevel(null);
          }
        }}
        onClose={() => setDeleteConfirmLevel(null)}
      />

      {/* تأكيد حذف بند الخصم */}
      <ConfirmDeleteModal
        isOpen={!!deleteConfirmError}
        title="تأكيد حذف بند الخصم"
        message="هل أنت متأكد من حذف هذا البند من بنود الخصم والأخطاء في هذه المسابقة؟"
        itemTitle={deleteConfirmError?.name}
        confirmLabel="نعم، حذف البند"
        onConfirm={() => {
          if (deleteConfirmError) {
            const nextErrors = compErrors.filter(
              er => er.id !== deleteConfirmError.id
            );
            updateCompetitionErrorsAndCategories(nextErrors, compErrorCategories);
            setDeleteConfirmError(null);
          }
        }}
        onClose={() => setDeleteConfirmError(null)}
      />

      {/* تأكيد حذف المتسابق من المستوى */}
      <ConfirmDeleteModal
        isOpen={!!deleteConfirmLevelParticipant}
        title="تأكيد حذف المتسابق من هذا المستوى"
        message="هل أنت متأكد من حذف هذا المتسابق؟ سيتم حذف بياناته وأي درجات أو تقييمات مرصودة له نهائياً."
        itemTitle={deleteConfirmLevelParticipant?.name}
        confirmLabel="نعم، حذف المتسابق"
        cancelLabel="إلغاء"
        isDangerous={true}
        onConfirm={() => {
          if (deleteConfirmLevelParticipant) {
            const pName = deleteConfirmLevelParticipant.name;
            handleRemoveParticipantFromLevel(deleteConfirmLevelParticipant.id);
            setDeleteConfirmLevelParticipant(null);
            context?.showToast(`تم حذف المتسابق «${pName}» من هذا المستوى بنجاح`, 'info');
          }
        }}
        onClose={() => setDeleteConfirmLevelParticipant(null)}
      />

      {/* تأكيد حذف جميع متسابقي هذا المستوى */}
      <ConfirmDeleteModal
        isOpen={!!deleteConfirmLevelAllParticipants}
        title="تأكيد حذف جميع متسابقي هذا المستوى"
        message={
          deleteConfirmLevelAllParticipants
            ? `تحذير: هل أنت متأكد من حذف جميع المتسابقين المسجلين في «${deleteConfirmLevelAllParticipants.name}» (${
                (comp.participants || []).filter(
                  p => Number(p.levelId) === Number(deleteConfirmLevelAllParticipants.id)
                ).length
              } متسابق)؟ سيتم حذف بياناتهم وكافة التقييمات التابعة لهم في هذا المستوى نهائياً.`
            : ''
        }
        itemTitle={deleteConfirmLevelAllParticipants?.name}
        confirmLabel="نعم، حذف جميع المتسابقين في هذا المستوى"
        cancelLabel="إلغاء"
        isDangerous={true}
        onConfirm={() => {
          if (deleteConfirmLevelAllParticipants) {
            const targetLvlId = Number(deleteConfirmLevelAllParticipants.id);
            const levelParticipantsToRemove = (comp.participants || []).filter(
              p => Number(p.levelId) === targetLvlId
            );
            const removedIds = new Set(levelParticipantsToRemove.map(p => Number(p.id)));
            const updatedParticipants = (comp.participants || []).filter(
              p => Number(p.levelId) !== targetLvlId
            );
            const updatedEvaluations = (comp.evaluations || []).filter(
              e => !removedIds.has(Number(e.participantId))
            );
            onUpdate({
              ...comp,
              levels,
              participants: updatedParticipants,
              evaluations: updatedEvaluations,
            });
            const lvlName = deleteConfirmLevelAllParticipants.name;
            const count = levelParticipantsToRemove.length;
            setDeleteConfirmLevelAllParticipants(null);
            context?.showToast(
              `تم حذف جميع المتسابقين (${count} متسابق) من «${lvlName}» بنجاح!`,
              'info'
            );
          }
        }}
        onClose={() => setDeleteConfirmLevelAllParticipants(null)}
      />

      {/* نافذة تعديل بيانات المتسابق من داخل المستوى (اختيار المستوى من قائمة مستويات المسابقة) */}
      {editingLevelParticipant && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
          onClick={() => setEditingLevelParticipant(null)}
        >
          <form
            onSubmit={e => {
              e.preventDefault();
              if (!editingLevelParticipant.name.trim()) {
                context?.showToast('يرجى إدخال اسم المتسابق', 'error');
                return;
              }
              const targetLvl = levels.find(
                l => Number(l.id) === Number(editingLevelParticipant.levelId)
              );
              const updatedParticipant: CompetitionParticipant = {
                ...editingLevelParticipant,
                name: editingLevelParticipant.name.trim(),
                levelId: Number(editingLevelParticipant.levelId),
                juzsOrSurahs: targetLvl?.juzsOrSurahs || editingLevelParticipant.juzsOrSurahs,
              };
              const updatedParticipants = (comp.participants || []).map(p =>
                Number(p.id) === Number(updatedParticipant.id) ? updatedParticipant : p
              );
              const updatedEvaluations = (comp.evaluations || []).map(ev =>
                Number(ev.participantId) === Number(updatedParticipant.id)
                  ? { ...ev, levelId: Number(updatedParticipant.levelId) }
                  : ev
              );
              onUpdate({
                ...comp,
                levels,
                participants: updatedParticipants,
                evaluations: updatedEvaluations,
              });
              setEditingLevelParticipant(null);
              context?.showToast(`تم تحديث بيانات المتسابق «${updatedParticipant.name}» بنجاح!`, 'success');
            }}
            onClick={e => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-lg w-full p-5 sm:p-6 space-y-4 shadow-2xl text-right"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 flex items-center justify-center">
                  <Edit size={18} />
                </div>
                <div>
                  <h4 className="font-black text-base text-slate-900 dark:text-white">
                    تعديل بيانات المتسابق
                  </h4>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    اختر مستوى المتسابق من قائمة المستويات المدرجة في هذه المسابقة
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingLevelParticipant(null)}
                className="text-slate-400 hover:text-slate-600 text-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3.5">
              <div>
                <label className="block text-xs font-black text-slate-700 dark:text-slate-300 mb-1.5">
                  اسم المتسابق
                </label>
                <input
                  type="text"
                  value={editingLevelParticipant.name}
                  onChange={e =>
                    setEditingLevelParticipant({
                      ...editingLevelParticipant,
                      name: e.target.value,
                    })
                  }
                  className="w-full min-h-[46px] border border-slate-300 dark:border-slate-700 p-3 rounded-xl bg-white dark:bg-slate-800 font-bold text-sm focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-black text-slate-700 dark:text-slate-300 mb-1.5">
                  تحديد المستوى (من قائمة المستويات المدرجة في المسابقة)
                </label>
                <div className="space-y-2 max-h-56 overflow-y-auto p-1">
                  {levels.map(lvl => {
                    const isSelected =
                      Number(editingLevelParticipant.levelId) === Number(lvl.id);
                    return (
                      <button
                        key={lvl.id}
                        type="button"
                        onClick={() =>
                          setEditingLevelParticipant({
                            ...editingLevelParticipant,
                            levelId: lvl.id,
                            juzsOrSurahs: lvl.juzsOrSurahs,
                          })
                        }
                        className={`w-full p-3 rounded-xl border-2 text-right transition flex items-center justify-between gap-2 cursor-pointer ${
                          isSelected
                            ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-950 dark:text-emerald-200 shadow-2xs'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-emerald-300'
                        }`}
                      >
                        <div>
                          <div className="font-black text-xs sm:text-sm">{lvl.name}</div>
                          <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                            {formatJuzsOrSurahsDisplay(lvl.juzsOrSurahs)}
                          </div>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-black shrink-0 ${
                            isSelected
                              ? 'bg-emerald-700 text-white'
                              : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {isSelected ? 'محدد ✓' : 'اختيار'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="submit"
                className="min-h-[46px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs sm:text-sm cursor-pointer shadow-xs flex items-center justify-center gap-1.5"
              >
                <Save size={16} />
                <span>حفظ التعديلات</span>
              </button>
              <button
                type="button"
                onClick={() => setEditingLevelParticipant(null)}
                className="min-h-[46px] rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function CompetitionEvaluators({
  comp,
  onUpdate,
  onOpenEvaluatorsPage,
  setupPdfColumns,
  onOpenSetupPdfColumns,
}: {
  comp: Competition;
  onUpdate: (c: Competition) => void;
  onOpenEvaluatorsPage?: () => void;
  setupPdfColumns: SetupPdfColumnConfig;
  onOpenSetupPdfColumns: () => void;
}) {
  const context = useContext(AppContext);
  const globalEvaluators = React.useMemo(
    () => sortByArabicName(context?.globalEvaluators || []),
    [context?.globalEvaluators]
  );
  const sortedCompEvaluators = React.useMemo(
    () => sortByArabicName(comp.evaluators || []),
    [comp.evaluators]
  );

  const [selectedGlobalId, setSelectedGlobalId] = useState<string>('');
  const [showNewDirectEvalForm, setShowNewDirectEvalForm] = useState<boolean>(false);
  const [newDirectEvalName, setNewDirectEvalName] = useState<string>('');
  const [newDirectEvalPin, setNewDirectEvalPin] = useState<string>('');
  const [selectedLevels, setSelectedLevels] = useState<number[]>([]);
  const [selectedCommitteesByLevel, setSelectedCommitteesByLevel] = useState<
    Record<number, number[]>
  >({});
  const [deleteConfirmEval, setDeleteConfirmEval] = useState<CompetitionEvaluator | null>(null);
  const [editingEval, setEditingEval] = useState<CompetitionEvaluator | null>(null);
  const [editingEvalCommitteesByLevel, setEditingEvalCommitteesByLevel] = useState<
    Record<number, number[]>
  >({});
  const [showGlobalModal, setShowGlobalModal] = useState(false);
  const [selectedGlobalIds, setSelectedGlobalIds] = useState<number[]>([]);
  const [quickSharedPassword, setQuickSharedPassword] = useState<string>(
    getCompetitionSharedPassword(comp)
  );
  const [showQuickSharedPassword, setShowQuickSharedPassword] = useState<boolean>(false);

  const compPasswordMode = getCompetitionPasswordMode(comp);
  const compSharedPassword = getCompetitionSharedPassword(comp);

  useEffect(() => {
    setQuickSharedPassword(getCompetitionSharedPassword(comp));
  }, [comp.id, comp.sharedEvaluatorPassword]);

  const selectedGlobalEvaluator = globalEvaluators.find(
    g => String(g.id) === selectedGlobalId
  );

  const isSelectedAlreadyInComp = selectedGlobalEvaluator
    ? (comp.evaluators || []).some(
        e => e.name.trim().toLowerCase() === selectedGlobalEvaluator.name.trim().toLowerCase()
      )
    : false;

  // استخراج اللجان الحالية لمقيم معين في كافة المستويات
  const buildEvaluatorCommitteesMap = (evaluatorId?: number): Record<number, number[]> => {
    const map: Record<number, number[]> = {};
    (comp.levels || []).forEach(lvl => {
      const comms = resolveLevelCommittees(lvl, comp.evaluators || []);
      const firstCommId = Number(comms[0]?.id || 1);
      if (!evaluatorId) {
        map[lvl.id] = [firstCommId];
        return;
      }
      const matchedIds = comms
        .filter(c => (c.evaluatorIds || []).map(Number).includes(Number(evaluatorId)))
        .map(c => Number(c.id));
      map[lvl.id] = matchedIds.length > 0 ? matchedIds : [firstCommId];
    });
    return map;
  };

  // إضافة لجنة جديدة داخل مستوى معين مباشرة من تبويب المقيمين
  const handleAddCommitteeInEvaluatorsTab = (lvl: CompetitionLevel) => {
    const currentCommittees = resolveLevelCommittees(lvl, comp.evaluators || []);
    const nextCommitteeId =
      currentCommittees.reduce((maxId, c) => Math.max(maxId, Number(c.id) || 0), 0) + 1;
    const newCommittee: CompetitionCommittee = {
      id: nextCommitteeId,
      name: getArabicCommitteeOrdinalName(currentCommittees.length),
      evaluatorIds: [],
    };
    const updatedCommittees = [...currentCommittees, newCommittee];
    const nextLevels = (comp.levels || []).map(l =>
      Number(l.id) === Number(lvl.id) ? { ...l, committees: updatedCommittees } : l
    );
    setSelectedCommitteesByLevel(prev => ({
      ...prev,
      [lvl.id]: [newCommittee.id],
    }));
    onUpdate({
      ...comp,
      levels: nextLevels,
    });
  };

  // تبديل انتماء مقيم للجنة معينة داخل مستوى معين مباشرة
  const handleToggleEvaluatorCommitteeInLevel = (
    ev: CompetitionEvaluator,
    lvl: CompetitionLevel,
    committeeId: number
  ) => {
    const currentCommittees = resolveLevelCommittees(lvl, comp.evaluators || []);
    const updatedCommittees = currentCommittees.map(c => {
      if (Number(c.id) !== Number(committeeId)) return c;
      const exists = (c.evaluatorIds || []).map(Number).includes(Number(ev.id));
      const nextIds = exists
        ? (c.evaluatorIds || []).filter(id => Number(id) !== Number(ev.id))
        : [...(c.evaluatorIds || []), Number(ev.id)];
      return { ...c, evaluatorIds: nextIds };
    });

    const nextLevels = (comp.levels || []).map(l =>
      Number(l.id) === Number(lvl.id) ? { ...l, committees: updatedCommittees } : l
    );

    const isStillInAnyCommittee = updatedCommittees.some(c =>
      (c.evaluatorIds || []).map(Number).includes(Number(ev.id))
    );

    const updatedEvaluators = (comp.evaluators || []).map(item => {
      if (Number(item.id) !== Number(ev.id)) return item;
      const allIds = (comp.levels || []).map(l => l.id);
      const currentIds =
        item.levelIds && item.levelIds.length > 0 ? item.levelIds : allIds;
      if (isStillInAnyCommittee && !currentIds.map(Number).includes(Number(lvl.id))) {
        return { ...item, levelIds: [...currentIds, Number(lvl.id)] };
      }
      return item;
    });

    onUpdate({
      ...comp,
      levels: nextLevels,
      evaluators: updatedEvaluators,
    });
  };

  // عند اختيار مقيم معتمد من القائمة المنسدلة
  const handleSelectGlobalEvaluator = (idStr: string) => {
    setSelectedGlobalId(idStr);
    if (!idStr) {
      setSelectedLevels([]);
      setSelectedCommitteesByLevel({});
      return;
    }

    const found = globalEvaluators.find(g => String(g.id) === idStr);
    if (found) {
      const existingInComp = (comp.evaluators || []).find(
        e => e.name.trim().toLowerCase() === found.name.trim().toLowerCase()
      );

      if (existingInComp && existingInComp.levelIds && existingInComp.levelIds.length > 0) {
        setSelectedLevels(existingInComp.levelIds);
      } else {
        setSelectedLevels((comp.levels || []).map(l => l.id));
      }
      setSelectedCommitteesByLevel(buildEvaluatorCommitteesMap(existingInComp?.id));
    }
  };

  const handleAssignFromDropdown = () => {
    const isDirectNew = showNewDirectEvalForm && newDirectEvalName.trim().length > 0;
    if (!selectedGlobalEvaluator && !isDirectNew) {
      context?.showToast('الرجاء اختيار مقيم من القائمة أو كتابة اسم مقيم جديد', 'error');
      return;
    }

    const assignedLevelIds =
      selectedLevels.length > 0
        ? selectedLevels
        : (comp.levels || []).map(l => l.id);

    let targetName = '';
    let targetPin = '';

    if (isDirectNew) {
      targetName = newDirectEvalName.trim();
      const existingGlobal = (context?.globalEvaluators || []).find(
        g => g.name.trim().toLowerCase() === targetName.toLowerCase()
      );
      targetPin =
        existingGlobal?.pin ||
        newDirectEvalPin.trim() ||
        String(Math.floor(1000 + Math.random() * 9000));

      if (!existingGlobal && context?.updateGlobalEvaluators) {
        context.updateGlobalEvaluators([
          ...(context.globalEvaluators || []),
          {
            id: Date.now() + 1,
            name: targetName,
            pin: targetPin,
          },
        ]);
      }
    } else if (selectedGlobalEvaluator) {
      targetName = selectedGlobalEvaluator.name.trim();
      targetPin = selectedGlobalEvaluator.pin;
    }

    const existingIndex = (comp.evaluators || []).findIndex(
      e => e.name.trim().toLowerCase() === targetName.toLowerCase()
    );

    let targetCompEvalId: number;
    const updatedEvaluators = [...(comp.evaluators || [])];

    if (existingIndex >= 0) {
      targetCompEvalId = Number(updatedEvaluators[existingIndex].id);
      updatedEvaluators[existingIndex] = {
        ...updatedEvaluators[existingIndex],
        pin: targetPin,
        levelIds: assignedLevelIds,
      };
    } else {
      targetCompEvalId = Date.now();
      updatedEvaluators.push({
        id: targetCompEvalId,
        name: targetName,
        pin: targetPin,
        levelIds: assignedLevelIds,
      });
    }

    // تحديث اللجان داخل كل مستوى بناءً على المستويات واللجان المحددة للمقيم
    const updatedLevels = (comp.levels || []).map(lvl => {
      const currentCommittees = resolveLevelCommittees(lvl, updatedEvaluators);
      const isLvlAssigned = assignedLevelIds.map(Number).includes(Number(lvl.id));
      const chosenCommIds =
        selectedCommitteesByLevel[lvl.id] && selectedCommitteesByLevel[lvl.id].length > 0
          ? selectedCommitteesByLevel[lvl.id].map(Number)
          : [Number(currentCommittees[0]?.id || 1)];

      const nextCommittees = currentCommittees.map(c => {
        const filtered = (c.evaluatorIds || []).filter(
          id => Number(id) !== Number(targetCompEvalId)
        );
        if (isLvlAssigned && chosenCommIds.includes(Number(c.id))) {
          return { ...c, evaluatorIds: [...filtered, Number(targetCompEvalId)] };
        }
        return { ...c, evaluatorIds: filtered };
      });

      return { ...lvl, committees: nextCommittees };
    });

    onUpdate({
      ...comp,
      evaluators: updatedEvaluators,
      levels: updatedLevels,
    });

    context?.showToast(
      existingIndex >= 0
        ? `تم تحديث المستويات واللجان للمقيم (${targetName}) بنجاح!`
        : `تمت إضافة المقيم (${targetName}) وتحديد المستوى واللجنة بنجاح!`,
      'success'
    );

    setSelectedGlobalId('');
    setNewDirectEvalName('');
    setNewDirectEvalPin('');
    setShowNewDirectEvalForm(false);
    setSelectedLevels([]);
    setSelectedCommitteesByLevel({});
  };

  // استيراد المحددين من القائمة العامة للمسابقة الحالية
  const handleImportFromGlobal = () => {
    if (selectedGlobalIds.length === 0) {
      context?.showToast('يرجى تحديد مقيم واحد على الأقل من القائمة', 'error');
      return;
    }

    const currentList = comp.evaluators || [];
    const defaultLevelIds = (comp.levels || []).map(l => l.id);

    let addedCount = 0;
    const nextList = [...currentList];
    const newlyAddedEvalIds: number[] = [];

    selectedGlobalIds.forEach(id => {
      const gEval = globalEvaluators.find(g => g.id === id);
      if (!gEval) return;
      if (!nextList.some(e => e.name.trim().toLowerCase() === gEval.name.trim().toLowerCase())) {
        const newId = Date.now() + Math.floor(Math.random() * 10000);
        nextList.push({
          id: newId,
          name: gEval.name,
          pin: gEval.pin,
          levelIds: defaultLevelIds,
        });
        newlyAddedEvalIds.push(newId);
        addedCount++;
      }
    });

    const updatedLevels = (comp.levels || []).map(lvl => {
      const comms = resolveLevelCommittees(lvl, nextList);
      const firstCommId = Number(comms[0]?.id || 1);
      const nextComms = comms.map(c => {
        if (Number(c.id) !== firstCommId) return c;
        const merged = Array.from(
          new Set([...(c.evaluatorIds || []).map(Number), ...newlyAddedEvalIds])
        );
        return { ...c, evaluatorIds: merged };
      });
      return { ...lvl, committees: nextComms };
    });

    onUpdate({ ...comp, evaluators: nextList, levels: updatedLevels });
    setShowGlobalModal(false);
    setSelectedGlobalIds([]);
    context?.showToast(`تم اختيار وإدراج (${addedCount}) مقيم من القائمة إلى هذه المسابقة!`, 'success');
  };

  const handleOpenEditEvalModal = (ev: CompetitionEvaluator) => {
    const allIds = (comp.levels || []).map(l => l.id);
    const assignedIds =
      ev.levelIds && ev.levelIds.length > 0 ? ev.levelIds : allIds;
    setEditingEval({ ...ev, levelIds: assignedIds });
    setEditingEvalCommitteesByLevel(buildEvaluatorCommitteesMap(ev.id));
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEval) return;

    const assignedLevelIds =
      editingEval.levelIds && editingEval.levelIds.length > 0
        ? editingEval.levelIds
        : (comp.levels || []).map(l => l.id);

    const updatedEvaluators = (comp.evaluators || []).map(ev =>
      ev.id === editingEval.id
        ? {
            ...editingEval,
            pin: String(editingEval.pin ?? '').trim() || ev.pin || '1234',
            levelIds: assignedLevelIds,
          }
        : ev
    );

    const updatedLevels = (comp.levels || []).map(lvl => {
      const currentCommittees = resolveLevelCommittees(lvl, updatedEvaluators);
      const isLvlAssigned = assignedLevelIds.map(Number).includes(Number(lvl.id));
      const chosenCommIds =
        editingEvalCommitteesByLevel[lvl.id] &&
        editingEvalCommitteesByLevel[lvl.id].length > 0
          ? editingEvalCommitteesByLevel[lvl.id].map(Number)
          : [Number(currentCommittees[0]?.id || 1)];

      const nextCommittees = currentCommittees.map(c => {
        const filtered = (c.evaluatorIds || []).filter(
          id => Number(id) !== Number(editingEval.id)
        );
        if (isLvlAssigned && chosenCommIds.includes(Number(c.id))) {
          return { ...c, evaluatorIds: [...filtered, Number(editingEval.id)] };
        }
        return { ...c, evaluatorIds: filtered };
      });

      return { ...lvl, committees: nextCommittees };
    });

    onUpdate({ ...comp, evaluators: updatedEvaluators, levels: updatedLevels });
    setEditingEval(null);
    context?.showToast('تم تحديث المستويات واللجان المسندة للمقيم بنجاح!', 'success');
  };

  const handleQuickToggleEditAllowedLevel = (ev: CompetitionEvaluator, lvlId: number) => {
    const currentAllowed = ev.allowedEditLevelIds || [];
    const isAllowed = currentAllowed.includes(lvlId);
    const nextAllowed = isAllowed
      ? currentAllowed.filter(id => id !== lvlId)
      : [...currentAllowed, lvlId];

    const updated = (comp.evaluators || []).map(item =>
      item.id === ev.id ? { ...item, allowedEditLevelIds: nextAllowed } : item
    );
    onUpdate({ ...comp, evaluators: updated });
    const lvlName = (comp.levels || []).find(l => l.id === lvlId)?.name || `المستوى ${lvlId}`;
    context?.showToast(
      isAllowed
        ? `تم قفل تعديل التقييمات للمقيم (${ev.name}) في (${lvlName})`
        : `تم السماح للمقيم (${ev.name}) بتعديل التقييمات بعد الحفظ في (${lvlName})!`,
      isAllowed ? 'info' : 'success'
    );
  };

  const handleToggleAllEditAllowed = (ev: CompetitionEvaluator, allowAll: boolean) => {
    const assigned = ev.levelIds && ev.levelIds.length > 0 ? ev.levelIds : (comp.levels || []).map(l => l.id);
    const nextAllowed = allowAll ? [...assigned] : [];
    const updated = (comp.evaluators || []).map(item =>
      item.id === ev.id ? { ...item, allowedEditLevelIds: nextAllowed } : item
    );
    onUpdate({ ...comp, evaluators: updated });
    context?.showToast(
      allowAll
        ? `تم فتح صلاحية تعديل التقييمات للمقيم (${ev.name}) في كافة المستويات المسندة إليه!`
        : `تم قفل تعديل التقييمات للمقيم (${ev.name}) في جميع المستويات (مقفل بعد الحفظ).`,
      allowAll ? 'success' : 'info'
    );
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* شريط التحكم السريع بنظام كلمات مرور مقيمي هذه المسابقة */}
      <div className="p-3.5 sm:p-4 rounded-2xl border-2 border-amber-300/90 dark:border-amber-800/70 bg-gradient-to-br from-amber-50/80 via-white to-emerald-50/40 dark:from-slate-800/90 dark:via-slate-900 dark:to-slate-800/80 space-y-3 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
              <KeyRound size={17} />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-black text-slate-900 dark:text-white">
                نظام كلمات مرور المقيمين في هذه المسابقة
              </div>
              <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                {compPasswordMode === 'shared'
                  ? 'النظام المفعّل حالياً: كلمة مرور واحدة موحدة لجميع المقيمين (الافتراضي)'
                  : 'النظام المفعّل حالياً: كلمة مرور خاصة (PIN) لكل مقيم'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (compPasswordMode !== 'shared') {
                  const clean = quickSharedPassword.trim() || compSharedPassword || '1234';
                  onUpdate({
                    ...comp,
                    evaluatorPasswordMode: 'shared',
                    sharedEvaluatorPassword: clean,
                  });
                  context?.showToast(`تم تفعيل كلمة المرور الموحدة للمسابقة (${clean}).`, 'success');
                }
              }}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer border ${
                compPasswordMode === 'shared'
                  ? 'bg-emerald-700 text-white border-emerald-700 shadow-2xs'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-emerald-400'
              }`}
            >
              كلمة مرور واحدة (الافتراضي)
            </button>
            <button
              type="button"
              onClick={() => {
                if (compPasswordMode !== 'individual') {
                  onUpdate({
                    ...comp,
                    evaluatorPasswordMode: 'individual',
                  });
                  context?.showToast('تم تفعيل خيار كلمة مرور خاصة لكل مقيم.', 'success');
                }
              }}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer border ${
                compPasswordMode === 'individual'
                  ? 'bg-indigo-700 text-white border-indigo-700 shadow-2xs'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-indigo-400'
              }`}
            >
              كلمة مرور لكل مقيم
            </button>
          </div>
        </div>

        {compPasswordMode === 'shared' && (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-amber-200/70 dark:border-slate-700">
            <span className="text-xs font-black text-emerald-900 dark:text-emerald-300 shrink-0">
              كلمة المرور الموحدة:
            </span>
            <div className="relative flex-1 max-w-xs">
              <input
                type={showQuickSharedPassword ? 'text' : 'password'}
                dir="ltr"
                value={quickSharedPassword}
                onChange={e => setQuickSharedPassword(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const clean = quickSharedPassword.trim();
                    if (!clean) {
                      context?.showToast('يرجى إدخال كلمة مرور موحدة غير فارغة.', 'error');
                      return;
                    }
                    onUpdate({
                      ...comp,
                      evaluatorPasswordMode: 'shared',
                      sharedEvaluatorPassword: clean,
                    });
                    context?.showToast('تم حفظ كلمة المرور الموحدة للمسابقة!', 'success');
                  }
                }}
                className="w-full min-h-[40px] border border-emerald-300 dark:border-slate-700 pr-3 pl-9 py-1.5 rounded-xl bg-white dark:bg-slate-800 font-mono font-black text-sm text-center text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={() => setShowQuickSharedPassword(prev => !prev)}
                className="absolute left-2 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-emerald-700 cursor-pointer"
                title={showQuickSharedPassword ? 'إخفاء' : 'إظهار'}
              >
                {showQuickSharedPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            <div className="grid grid-cols-2 sm:flex items-center gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  const val = quickSharedPassword.trim() || compSharedPassword;
                  try {
                    await navigator.clipboard.writeText(val);
                    context?.showToast('تم نسخ كلمة المرور الموحدة!', 'success');
                  } catch {
                    context?.showToast(`كلمة المرور الموحدة: ${val}`, 'info');
                  }
                }}
                className="min-h-[40px] px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/80 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-800 text-xs font-black flex items-center justify-center gap-1 cursor-pointer"
              >
                <Copy size={14} />
                <span>نسخ</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const clean = quickSharedPassword.trim();
                  if (!clean) {
                    context?.showToast('يرجى إدخال كلمة مرور موحدة غير فارغة.', 'error');
                    return;
                  }
                  onUpdate({
                    ...comp,
                    evaluatorPasswordMode: 'shared',
                    sharedEvaluatorPassword: clean,
                  });
                  context?.showToast('تم حفظ كلمة المرور الموحدة لجميع مقيمي المسابقة!', 'success');
                }}
                className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black flex items-center justify-center gap-1 cursor-pointer"
              >
                <Save size={14} />
                <span>حفظ</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* بطاقة استعادة وتوزيع اللجان والمقيمين لمسابقة الظاهرة الرسمية */}
      <DhahirahCommitteeRestoreCard
        comp={comp}
        allCompetitions={context?.competitions || [comp]}
        globalEvaluators={context?.globalEvaluators || []}
        onUpdate={onUpdate}
        showToast={context?.showToast}
        compact
      />

      {/* بطاقة إضافة واختيار المقيمين للمسابقة مع تحديد المستوى واللجنة */}
      <div className="bg-slate-50 dark:bg-slate-800/60 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h4 className="font-black text-sm sm:text-base text-emerald-950 dark:text-emerald-300 flex items-center gap-2">
              <UserCheck size={18} className="text-emerald-600 dark:text-emerald-400" />
              <span>إضافة المقيمين للمسابقة وتحديد المستوى واللجنة</span>
            </h4>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const nextState = !showNewDirectEvalForm;
                setShowNewDirectEvalForm(nextState);
                if (nextState) {
                  setSelectedGlobalId('');
                  if (selectedLevels.length === 0) {
                    setSelectedLevels((comp.levels || []).map(l => l.id));
                    setSelectedCommitteesByLevel(buildEvaluatorCommitteesMap());
                  }
                }
              }}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-black transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
            >
              <UserPlus size={16} />
              <span>{showNewDirectEvalForm ? 'الاختيار من القائمة' : 'إضافة مقيم جديد'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedGlobalIds([]);
                setShowGlobalModal(true);
              }}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/80 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-800 text-xs sm:text-sm font-black transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
            >
              <Users size={16} />
              <span>اختيار متعدد من القائمة ({globalEvaluators.length})</span>
            </button>

            {onOpenEvaluatorsPage && (
              <button
                type="button"
                onClick={onOpenEvaluatorsPage}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white hover:bg-emerald-50 dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 text-xs font-black transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                title="الانتقال إلى صفحة المقيمين المعتمدين"
              >
                <UserPlus size={15} />
                <span>صفحة المقيمين</span>
              </button>
            )}
          </div>
        </div>

        {/* 1. اختيار مقيم من القائمة أو كتابة اسم مقيم جديد */}
        <div className="p-3.5 sm:p-4 rounded-2xl bg-emerald-50/60 dark:bg-slate-900/80 border border-emerald-200 dark:border-slate-700 space-y-3">
          {showNewDirectEvalForm ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-black text-emerald-950 dark:text-emerald-300 mb-1">
                  اسم المقيم الجديد:
                </label>
                <input
                  type="text"
                  value={newDirectEvalName}
                  onChange={e => setNewDirectEvalName(e.target.value)}
                  placeholder="أدخل اسم المقيم..."
                  className="w-full min-h-[46px] border-2 border-emerald-300 dark:border-slate-700 p-2.5 rounded-xl bg-white dark:bg-slate-800 font-bold text-xs sm:text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-black text-emerald-950 dark:text-emerald-300 mb-1">
                  رمز الدخول (اختياري):
                </label>
                <input
                  type="text"
                  value={newDirectEvalPin}
                  onChange={e => setNewDirectEvalPin(e.target.value)}
                  placeholder="يتولد تلقائياً..."
                  className="w-full min-h-[46px] border-2 border-emerald-300 dark:border-slate-700 p-2.5 rounded-xl bg-white dark:bg-slate-800 font-mono font-bold text-xs sm:text-sm text-slate-900 dark:text-white"
                />
              </div>
            </div>
          ) : (
            <>
              <label className="block text-xs sm:text-sm font-black text-emerald-950 dark:text-emerald-300">
                اختر المقيم من قائمة المقيمين المعتمدين:
              </label>
              <select
                value={selectedGlobalId}
                onChange={e => handleSelectGlobalEvaluator(e.target.value)}
                className="w-full min-h-[48px] border-2 border-emerald-300 dark:border-slate-700 p-3 rounded-xl bg-white dark:bg-slate-800 font-bold text-xs sm:text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-600"
              >
                <option value="">-- اختر مقيماً من القائمة المنسدلة --</option>
                {globalEvaluators.map(ge => {
                  const existingEv = (comp.evaluators || []).find(
                    e => e.name.trim().toLowerCase() === ge.name.trim().toLowerCase()
                  );
                  const existingLevelsInfo = existingEv
                    ? getEvaluatorAssignedLevelsInfo(
                        existingEv,
                        comp.levels || [],
                        comp.participants || []
                      )
                    : null;
                  return (
                    <option key={ge.id} value={ge.id}>
                      {ge.name} (رمز الدخول: {ge.pin})
                      {existingLevelsInfo
                        ? ` - [مشارك في: ${existingLevelsInfo.assignedLevelNames.join('، ') || 'كافة المستويات'}]`
                        : ''}
                    </option>
                  );
                })}
              </select>

              {selectedGlobalEvaluator && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-white dark:bg-slate-800 border border-emerald-200 dark:border-slate-700">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                      المقيم المختار:
                    </span>
                    <span className="text-sm font-black text-emerald-950 dark:text-white">
                      {selectedGlobalEvaluator.name}
                    </span>
                    {isSelectedAlreadyInComp && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-[11px] font-black">
                        مضاف مسبقاً (سيتم تحديث مستوياته ولجانه)
                      </span>
                    )}
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 text-xs font-mono font-black border border-amber-300/70">
                    رمز الدخول: {selectedGlobalEvaluator.pin}
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        {/* 2. تحديد المستوى واللجنة للمقيم المختار */}
        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200">
              تحديد المستوى واللجنة ({selectedLevels.length} مستويات محددة):
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setSelectedLevels((comp.levels || []).map(l => l.id));
                  setSelectedCommitteesByLevel(prev => {
                    const next = { ...prev };
                    (comp.levels || []).forEach(l => {
                      if (!next[l.id] || next[l.id].length === 0) {
                        const comms = resolveLevelCommittees(l, comp.evaluators || []);
                        next[l.id] = [Number(comms[0]?.id || 1)];
                      }
                    });
                    return next;
                  });
                }}
                className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-100 transition cursor-pointer"
              >
                تحديد كافة المستويات
              </button>
              <button
                type="button"
                onClick={() => setSelectedLevels([])}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-xs font-bold hover:bg-slate-200 transition cursor-pointer"
              >
                إلغاء التحديد
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
            {(comp.levels || []).map(l => {
              const checked = selectedLevels.includes(l.id);
              const lvlCommittees = resolveLevelCommittees(l, comp.evaluators || []);
              const selectedCommsInLvl =
                selectedCommitteesByLevel[l.id] && selectedCommitteesByLevel[l.id].length > 0
                  ? selectedCommitteesByLevel[l.id].map(Number)
                  : [Number(lvlCommittees[0]?.id || 1)];

              return (
                <div
                  key={l.id}
                  className={`p-2.5 rounded-xl border transition space-y-2 ${
                    checked
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-600 shadow-2xs'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (checked) {
                        setSelectedLevels(selectedLevels.filter(id => id !== l.id));
                      } else {
                        setSelectedLevels([...selectedLevels, l.id]);
                        if (
                          !selectedCommitteesByLevel[l.id] ||
                          selectedCommitteesByLevel[l.id].length === 0
                        ) {
                          setSelectedCommitteesByLevel(prev => ({
                            ...prev,
                            [l.id]: [Number(lvlCommittees[0]?.id || 1)],
                          }));
                        }
                      }
                    }}
                    className={`w-full min-h-[40px] px-3 py-1.5 rounded-lg text-xs sm:text-sm font-black flex items-center justify-between transition cursor-pointer ${
                      checked
                        ? 'bg-emerald-700 text-white'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2 truncate">
                      <Check
                        size={15}
                        className={checked ? 'opacity-100' : 'opacity-30'}
                      />
                      <span className="truncate">{l.name}</span>
                    </div>
                  </button>

                  {checked && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-black text-emerald-950 dark:text-emerald-300">
                          اللجنة في هذا المستوى:
                        </span>
                        <button
                          type="button"
                          onClick={() => handleAddCommitteeInEvaluatorsTab(l)}
                          className="px-2 py-0.5 rounded-md bg-indigo-100 hover:bg-indigo-200 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200 text-[10px] font-black cursor-pointer flex items-center gap-0.5"
                        >
                          <Plus size={11} />
                          <span>إضافة لجنة</span>
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {lvlCommittees.map(comm => {
                          const isCommSelected = selectedCommsInLvl.includes(Number(comm.id));
                          return (
                            <button
                              key={comm.id}
                              type="button"
                              onClick={() => {
                                const exists = selectedCommsInLvl.includes(Number(comm.id));
                                const nextIds = exists
                                  ? selectedCommsInLvl.filter(id => id !== Number(comm.id))
                                  : [...selectedCommsInLvl, Number(comm.id)];
                                if (nextIds.length === 0) return;
                                setSelectedCommitteesByLevel(prev => ({
                                  ...prev,
                                  [l.id]: nextIds,
                                }));
                              }}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-black flex items-center gap-1 transition cursor-pointer border ${
                                isCommSelected
                                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                              }`}
                            >
                              <Check
                                size={11}
                                className={isCommSelected ? 'opacity-100' : 'opacity-25'}
                              />
                              <span>{comm.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          disabled={
            !selectedGlobalEvaluator &&
            !(showNewDirectEvalForm && newDirectEvalName.trim().length > 0)
          }
          onClick={handleAssignFromDropdown}
          className="w-full sm:w-auto min-h-[48px] bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 disabled:cursor-not-allowed text-white px-6 py-3 rounded-xl font-black text-sm flex items-center justify-center gap-2 transition active:scale-95 shadow-md cursor-pointer"
        >
          <Check size={18} />
          <span>
            {showNewDirectEvalForm
              ? 'إضافة المقيم الجديد واعتماد المستوى واللجنة'
              : isSelectedAlreadyInComp
              ? 'تحديث مستويات ولجان المقيم المختار'
              : 'اعتماد المقيم في المستوى واللجنة'}
          </span>
        </button>
      </div>

      {/* عرض قائمة مقيمي المسابقة المسجلين حالياً مع تقسيم المستويات واللجان وأزرار التصدير */}
      <div className="space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-emerald-50/70 dark:bg-slate-800/80 p-3.5 rounded-2xl border border-emerald-200/80 dark:border-slate-700">
          <div>
            <h4 className="font-black text-sm sm:text-base text-emerald-950 dark:text-emerald-300 flex items-center gap-2">
              <UserCheck size={18} className="text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span>بيانات مقيمي المسابقة وتوزيع مستوياتهم ولجانهم ({(comp.evaluators || []).length})</span>
            </h4>
          </div>

          <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => exportCompetitionSetupExcel(comp, context?.showToast)}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs flex items-center justify-center gap-1.5 transition active:scale-95 shadow-2xs cursor-pointer"
            >
              <FileSpreadsheet size={15} />
              <span>تصدير الإعدادات Excel</span>
            </button>
            <button
              type="button"
              onClick={onOpenSetupPdfColumns}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 font-black text-xs flex items-center justify-center gap-1.5 transition active:scale-95 shadow-2xs cursor-pointer"
              title="إظهار أو إخفاء الأعمدة في ملف PDF"
            >
              <Columns3 size={15} className="text-amber-600 dark:text-amber-400" />
              <span>الأعمدة</span>
            </button>
            <button
              type="button"
              onClick={() => exportCompetitionSetupPDF(comp, context?.showToast, setupPdfColumns)}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs flex items-center justify-center gap-1.5 transition active:scale-95 shadow-2xs cursor-pointer"
            >
              <Printer size={15} />
              <span>تصدير / طباعة PDF</span>
            </button>
            <button
              type="button"
              onClick={() => exportCommitteesDistributionPDF(comp, context?.showToast)}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white font-black text-xs flex items-center justify-center gap-1.5 transition active:scale-95 shadow-2xs cursor-pointer"
              title="تصدير وثيقة توزيع اللجان وأعضائها والمستويات ورؤساء المستويات بصيغة PDF"
            >
              <Users size={15} />
              <span>توزيع اللجان PDF</span>
            </button>
            <button
              type="button"
              onClick={() => exportCommitteeBlankGradingSheetsPDF(comp, context?.showToast)}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-black text-xs flex items-center justify-center gap-1.5 transition active:scale-95 shadow-2xs cursor-pointer"
              title="تصدير كشوفات رصد درجات المتسابقين الفارغة لكل لجنة في كل مستوى (بأسماء المقيمين والمتوسط) بصيغة PDF"
            >
              <ClipboardList size={15} />
              <span>كشوفات الرصد PDF</span>
            </button>
          </div>
        </div>

        {/* Mobile Cards for Evaluators */}
        <div className="md:hidden space-y-2.5">
          {sortedCompEvaluators.map((ev, idx) => {
            const info = getEvaluatorAssignedLevelsInfo(
              ev,
              comp.levels || [],
              comp.participants || []
            );

            const handleQuickToggleLevel = (lvlId: number) => {
              const allIds = (comp.levels || []).map(l => l.id);
              const currentIds =
                ev.levelIds && ev.levelIds.length > 0 ? ev.levelIds : allIds;
              const isAssigned = currentIds.includes(lvlId);
              const nextIds = isAssigned
                ? currentIds.filter(id => id !== lvlId)
                : [...currentIds, lvlId];

              if (nextIds.length === 0) {
                context?.showToast('يجب أن يكون للمقيم مستوى واحد على الأقل مسنداً إليه', 'error');
                return;
              }
              const updated = (comp.evaluators || []).map(item =>
                item.id === ev.id ? { ...item, levelIds: nextIds } : item
              );
              onUpdate({ ...comp, evaluators: updated });
            };

            return (
              <div
                key={ev.id}
                className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 space-y-3 shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 text-xs font-black flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <span className="font-black text-sm sm:text-base text-slate-900 dark:text-white truncate">
                        {ev.name}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                      <span className="px-2.5 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-mono text-xs font-bold border border-emerald-200 dark:border-emerald-800">
                        {compPasswordMode === 'shared'
                          ? `موحدة: ${compSharedPassword}`
                          : `رمز الدخول: ${ev.pin || '-'}`}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-amber-50 dark:bg-amber-950/70 text-amber-900 dark:text-amber-300 text-[11px] font-black border border-amber-200 dark:border-amber-800">
                        {info.assignedLevels.length} مستويات ({info.participantsCount} متسابق)
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleOpenEditEvalModal(ev)}
                      className="min-h-[38px] px-2.5 text-xs bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-900/40 rounded-xl flex items-center justify-center gap-1 transition active:scale-95 font-bold cursor-pointer"
                      title="تعديل المقيم والمستويات واللجان المسندة له"
                    >
                      <Edit size={14} />
                      <span>تعديل</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmEval(ev)}
                      className="min-h-[38px] min-w-[38px] text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 border border-red-200 dark:border-red-900/40 rounded-xl flex items-center justify-center transition active:scale-95 cursor-pointer"
                      title="حذف المقيم"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-700/80 space-y-2">
                  <span className="text-[11px] font-black text-emerald-900 dark:text-emerald-300 block">
                    المستويات واللجان المسندة:
                  </span>
                  <div className="space-y-1.5">
                    {(comp.levels || []).map(lvl => {
                      const isAssigned = info.assignedLevels.some(al => al.id === lvl.id);
                      const lvlCommittees = resolveLevelCommittees(lvl, comp.evaluators || []);
                      return (
                        <div
                          key={lvl.id}
                          className="p-2 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-1.5"
                        >
                          <button
                            type="button"
                            onClick={() => handleQuickToggleLevel(lvl.id)}
                            className={`px-2.5 py-1 rounded-xl text-xs font-black flex items-center gap-1 transition active:scale-95 cursor-pointer border ${
                              isAssigned
                                ? 'bg-emerald-700 text-white border-emerald-700 shadow-2xs'
                                : 'bg-white dark:bg-slate-800 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            <Check size={13} className={isAssigned ? 'opacity-100' : 'opacity-25'} />
                            <span>{lvl.name}</span>
                          </button>

                          {isAssigned && (
                            <div className="flex flex-wrap items-center gap-1">
                              {lvlCommittees.map(comm => {
                                const inComm = (comm.evaluatorIds || [])
                                  .map(Number)
                                  .includes(Number(ev.id));
                                return (
                                  <button
                                    key={comm.id}
                                    type="button"
                                    onClick={() =>
                                      handleToggleEvaluatorCommitteeInLevel(ev, lvl, comm.id)
                                    }
                                    className={`px-2 py-0.5 rounded-lg text-[10px] font-black flex items-center gap-1 transition cursor-pointer border ${
                                      inComm
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'bg-white dark:bg-slate-800 text-slate-500 border-slate-300 dark:border-slate-700'
                                    }`}
                                  >
                                    <Check
                                      size={10}
                                      className={inComm ? 'opacity-100' : 'opacity-25'}
                                    />
                                    <span>{comm.name}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* بطاقة التحكم بصلاحية تعديل التقييمات بعد الحفظ على الهاتف (ملونة ومميزة) */}
                <div className="bg-gradient-to-br from-indigo-50/90 via-purple-50/40 to-amber-50/50 dark:from-indigo-950/60 dark:via-purple-950/30 dark:to-amber-950/20 border-2 border-indigo-200 dark:border-indigo-800/80 p-3 rounded-2xl shadow-xs space-y-2.5 mt-2">
                  <div className="flex items-center justify-between gap-2 border-b border-indigo-100 dark:border-indigo-900/60 pb-2">
                    <span className="text-[11px] font-black text-indigo-950 dark:text-indigo-200 flex items-center gap-1.5">
                      <span className="p-1 rounded-lg bg-indigo-600 text-white shrink-0">
                        <Lock size={12} />
                      </span>
                      <span>صلاحية تعديل التقييمات بعد الحفظ:</span>
                    </span>
                    <div className="flex items-center gap-1.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => handleToggleAllEditAllowed(ev, true)}
                        className="px-2 py-0.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-black shadow-2xs flex items-center gap-1 cursor-pointer transition active:scale-95"
                      >
                        <Unlock size={10} />
                        <span>السماح للكل</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleAllEditAllowed(ev, false)}
                        className="px-2 py-0.5 rounded-lg bg-rose-100 hover:bg-rose-200 dark:bg-rose-950 text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-800 font-black shadow-2xs flex items-center gap-1 cursor-pointer transition active:scale-95"
                      >
                        <Lock size={10} />
                        <span>قفل الكل</span>
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {info.assignedLevels.map(lvl => {
                      const isAllowed = (ev.allowedEditLevelIds || []).includes(lvl.id);
                      return (
                        <button
                          key={lvl.id}
                          type="button"
                          onClick={() => handleQuickToggleEditAllowedLevel(ev, lvl.id)}
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-black flex items-center gap-1.5 transition active:scale-95 cursor-pointer border-2 shadow-2xs ${
                            isAllowed
                              ? 'bg-gradient-to-r from-emerald-500/20 to-emerald-500/10 dark:from-emerald-950 dark:to-emerald-900/80 text-emerald-950 dark:text-emerald-100 border-emerald-500 font-black'
                              : 'bg-white hover:bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                          }`}
                          title={isAllowed ? 'مسموح بالتعديل بعد الحفظ (اضغط للقفل)' : 'مقفل بعد الحفظ (اضغط للسماح بالتعديل)'}
                        >
                          {isAllowed ? (
                            <Unlock size={11} className="text-emerald-600 shrink-0" />
                          ) : (
                            <Lock size={11} className="text-slate-400 shrink-0" />
                          )}
                          <span>{lvl.name}</span>
                          <span
                            className={`text-[9px] font-black px-1.5 py-0.5 rounded-md ${
                              isAllowed
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {isAllowed ? 'مسموح' : 'مقفل'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
          {(comp.evaluators || []).length === 0 && (
            <div className="p-8 text-center text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-bold">
              لا يوجد مقيمون مضافون لهذه المسابقة حالياً. اختر من القائمة المنسدلة بالأعلى لإضافتهم.
            </div>
          )}
        </div>

        {/* Desktop Table for Evaluators */}
        <div className="hidden md:block border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden">
          <table className="w-full text-right">
            <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-sm">
              <tr>
                <th className="p-3.5 border-b dark:border-slate-700 w-12 text-center">#</th>
                <th className="p-3.5 border-b dark:border-slate-700">اسم المقيم</th>
                <th className="p-3.5 border-b dark:border-slate-700">رمز الدخول</th>
                <th className="p-3.5 border-b dark:border-slate-700">المستوى واللجنة المسندة</th>
                <th className="p-3.5 border-b dark:border-slate-700">صلاحية التعديل بعد الحفظ (بإذن المشرف)</th>
                <th className="p-3.5 border-b dark:border-slate-700 text-center">المتسابقون</th>
                <th className="p-3.5 border-b dark:border-slate-700 w-36 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {sortedCompEvaluators.map((ev, idx) => {
                const info = getEvaluatorAssignedLevelsInfo(
                  ev,
                  comp.levels || [],
                  comp.participants || []
                );

                const handleQuickToggleLevel = (lvlId: number) => {
                  const allIds = (comp.levels || []).map(l => l.id);
                  const currentIds =
                    ev.levelIds && ev.levelIds.length > 0 ? ev.levelIds : allIds;
                  const isAssigned = currentIds.includes(lvlId);
                  const nextIds = isAssigned
                    ? currentIds.filter(id => id !== lvlId)
                    : [...currentIds, lvlId];

                  if (nextIds.length === 0) {
                    context?.showToast('يجب أن يكون للمقيم مستوى واحد على الأقل مسنداً إليه', 'error');
                    return;
                  }
                  const updated = (comp.evaluators || []).map(item =>
                    item.id === ev.id ? { ...item, levelIds: nextIds } : item
                  );
                  onUpdate({ ...comp, evaluators: updated });
                };

                return (
                  <tr key={ev.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="p-3.5 text-center font-black text-slate-500">{idx + 1}</td>
                    <td className="p-3.5">
                      <span className="font-black text-slate-900 dark:text-white block">{ev.name}</span>
                      <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                        {info.assignedLevelNames.join(' ، ') || 'غير محدد'}
                      </span>
                    </td>
                    <td className="p-3.5 font-mono text-emerald-800 dark:text-emerald-300 font-black">
                      {compPasswordMode === 'shared' ? (
                        <div className="space-y-0.5">
                          <span>{compSharedPassword}</span>
                          <span className="block font-sans text-[10px] font-bold text-amber-700 dark:text-amber-400">
                            موحدة للمسابقة
                          </span>
                        </div>
                      ) : (
                        <span>{ev.pin || '-'}</span>
                      )}
                    </td>
                    <td className="p-3.5 text-sm text-slate-600 dark:text-slate-300">
                      <div className="space-y-1.5">
                        {(comp.levels || []).map(lvl => {
                          const isAssigned = info.assignedLevels.some(al => al.id === lvl.id);
                          const lvlCommittees = resolveLevelCommittees(lvl, comp.evaluators || []);
                          return (
                            <div
                              key={lvl.id}
                              className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl bg-slate-50/70 dark:bg-slate-900/50 border border-slate-200/70 dark:border-slate-700"
                            >
                              <button
                                type="button"
                                onClick={() => handleQuickToggleLevel(lvl.id)}
                                className={`px-2.5 py-1 rounded-lg text-xs font-black flex items-center gap-1 transition active:scale-95 cursor-pointer border ${
                                  isAssigned
                                    ? 'bg-emerald-700 text-white border-emerald-700 shadow-2xs'
                                    : 'bg-white dark:bg-slate-900 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-700 hover:border-emerald-300'
                                }`}
                              >
                                <Check size={12} className={isAssigned ? 'opacity-100' : 'opacity-25'} />
                                <span>{lvl.name}</span>
                              </button>

                              {isAssigned && (
                                <div className="flex flex-wrap items-center gap-1">
                                  {lvlCommittees.map(comm => {
                                    const inComm = (comm.evaluatorIds || [])
                                      .map(Number)
                                      .includes(Number(ev.id));
                                    return (
                                      <button
                                        key={comm.id}
                                        type="button"
                                        onClick={() =>
                                          handleToggleEvaluatorCommitteeInLevel(ev, lvl, comm.id)
                                        }
                                        className={`px-2 py-0.5 rounded-lg text-[10px] font-black flex items-center gap-1 transition cursor-pointer border ${
                                          inComm
                                            ? 'bg-indigo-600 text-white border-indigo-600'
                                            : 'bg-white dark:bg-slate-800 text-slate-500 border-slate-300 dark:border-slate-700'
                                        }`}
                                      >
                                        <Check
                                          size={10}
                                          className={inComm ? 'opacity-100' : 'opacity-25'}
                                        />
                                        <span>{comm.name}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </td>
                    <td className="p-3 bg-gradient-to-br from-indigo-50/40 via-purple-50/20 to-amber-50/30 dark:from-indigo-950/30 dark:via-purple-950/20 dark:to-amber-950/20 border-r border-l border-indigo-100 dark:border-indigo-900/40 text-sm">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap gap-1">
                          {info.assignedLevels.map(lvl => {
                            const isAllowed = (ev.allowedEditLevelIds || []).includes(lvl.id);
                            return (
                              <button
                                key={lvl.id}
                                type="button"
                                onClick={() => handleQuickToggleEditAllowedLevel(ev, lvl.id)}
                                className={`px-2 py-0.5 rounded-lg text-[11px] font-black flex items-center gap-1 transition active:scale-95 cursor-pointer border-2 shadow-2xs ${
                                  isAllowed
                                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 shadow-xs'
                                    : 'bg-white hover:bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600'
                                }`}
                                title={
                                  isAllowed
                                    ? 'مسموح بالتعديل بعد الحفظ (اضغط للقفل)'
                                    : 'مقفل بعد الحفظ (اضغط للسماح بالتعديل)'
                                }
                              >
                                {isAllowed ? (
                                  <Unlock size={11} className="text-white shrink-0" />
                                ) : (
                                  <Lock size={11} className="text-slate-400 shrink-0" />
                                )}
                                <span>{lvl.name}</span>
                                <span
                                  className={`text-[9px] font-black px-1 rounded ${
                                    isAllowed
                                      ? 'bg-emerald-800/80 text-white'
                                      : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  {isAllowed ? 'مسموح' : 'مقفل'}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-1.5 text-[10px]">
                          <button
                            type="button"
                            onClick={() => handleToggleAllEditAllowed(ev, true)}
                            className="px-2 py-0.5 rounded-md bg-emerald-100 hover:bg-emerald-200 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-black cursor-pointer transition"
                          >
                            السماح للكل
                          </button>
                          <span className="text-slate-300 dark:text-slate-600">•</span>
                          <button
                            type="button"
                            onClick={() => handleToggleAllEditAllowed(ev, false)}
                            className="px-2 py-0.5 rounded-md bg-rose-100 hover:bg-rose-200 dark:bg-rose-950 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800 font-black cursor-pointer transition"
                          >
                            قفل الكل
                          </button>
                        </div>
                      </div>
                    </td>
                    <td className="p-3.5 text-center">
                      <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/70 text-amber-900 dark:text-amber-300 text-xs font-black border border-amber-200 dark:border-amber-800">
                        {info.participantsCount} متسابق
                      </span>
                    </td>
                    <td className="p-3.5 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleOpenEditEvalModal(ev)}
                          className="min-h-[36px] px-2.5 py-1 inline-flex items-center gap-1 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded-xl transition cursor-pointer text-xs font-bold"
                          title="تعديل المقيم والمستويات واللجان المسندة له"
                        >
                          <Edit size={16} />
                          <span>تعديل المستوى واللجنة</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmEval(ev)}
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-xl transition cursor-pointer"
                          title="حذف المقيم"
                        >
                          <Trash2 size={18} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {(comp.evaluators || []).length === 0 && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-400 font-bold">
                    لا يوجد مقيمون مضافون لهذه المسابقة حالياً. اختر من القائمة المنسدلة بالأعلى لإضافتهم وتحديد مستوياتهم.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* قسم مراجعة تقسيم اللجان حسب المستويات للمشرف (مناسب للهاتف والكمبيوتر) */}
        {(comp.levels || []).length > 0 && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3 mt-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <h5 className="font-black text-xs sm:text-sm text-emerald-950 dark:text-emerald-300 flex items-center gap-1.5">
                <Award size={16} className="text-amber-600 shrink-0" />
                <span>مراجعة تقسيم لجان المقيمين ورؤساء المستويات ({(comp.levels || []).length} مستويات)</span>
              </h5>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => exportCommitteesDistributionPDF(comp, context?.showToast)}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white font-black text-xs flex items-center justify-center gap-1.5 transition active:scale-95 shadow-xs cursor-pointer shrink-0"
                >
                  <Printer size={15} />
                  <span>تصدير توزيع اللجان والمستويات (PDF)</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportCommitteeBlankGradingSheetsPDF(comp, context?.showToast)}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-black text-xs flex items-center justify-center gap-1.5 transition active:scale-95 shadow-xs cursor-pointer shrink-0"
                  title="تصدير كشوفات رصد درجات المتسابقين الفارغة لكل لجنة في كل مستوى (بأسماء المقيمين والمتوسط) بصيغة PDF"
                >
                  <ClipboardList size={15} />
                  <span>تصدير كشوفات الرصد الاحتياطية (PDF)</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(comp.levels || []).map((lvl, lvlIdx) => {
                const lvlTheme = getLevelVisualTheme(lvlIdx);
                const lvlCommittees = resolveLevelCommittees(lvl, comp.evaluators || []);
                const levelEvaluators = sortedCompEvaluators.filter(ev => {
                  const info = getEvaluatorAssignedLevelsInfo(
                    ev,
                    comp.levels || [],
                    comp.participants || []
                  );
                  return info.assignedLevels.some(al => al.id === lvl.id);
                });
                const levelParticipantsCount = (comp.participants || []).filter(
                  p => p.levelId === lvl.id
                ).length;
                const levelHeadEval = getLevelHeadEvaluator(comp, lvl);
                const otherEvalsForSelect = sortedCompEvaluators.filter(
                  ev => !levelEvaluators.some(le => Number(le.id) === Number(ev.id))
                );

                return (
                  <div
                    key={lvl.id}
                    className={`rounded-2xl overflow-hidden flex flex-col justify-between ${lvlTheme.outerFrame}`}
                  >
                    <div className={`px-3.5 py-2.5 flex items-center justify-between gap-2 ${lvlTheme.headerGradient}`}>
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black shrink-0 ${lvlTheme.headerBadge}`}>
                          المستوى {lvlIdx + 1}
                        </span>
                        <span className="font-black text-xs sm:text-sm truncate">
                          {lvl.name}
                        </span>
                      </div>
                      <span className="px-2 py-0.5 rounded-lg bg-black/25 text-white text-[10px] font-black shrink-0">
                        {levelParticipantsCount} متسابق
                      </span>
                    </div>

                    <div className="p-3 space-y-2">
                      <div className={`px-2.5 py-1 rounded-lg text-[11px] font-black ${lvlTheme.accentBadge}`}>
                        المقرر: {formatJuzsOrSurahsDisplay(lvl.juzsOrSurahs)}
                      </div>

                      {/* تعيين / عرض رئيس المستوى مباشرة */}
                      <div className="p-2 rounded-xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-800 space-y-1.5">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[10px] font-black text-amber-950 dark:text-amber-300 flex items-center gap-1">
                            <Crown size={12} className="text-amber-600 dark:text-amber-400 shrink-0" />
                            <span>رئيس المستوى:</span>
                          </span>
                          {levelHeadEval && (
                            <span className="text-[10px] font-black text-amber-900 dark:text-amber-200 truncate">
                              {levelHeadEval.name}
                            </span>
                          )}
                        </div>
                        <select
                          value={lvl.headEvaluatorId ? String(lvl.headEvaluatorId) : ''}
                          onChange={e => {
                            const val = e.target.value ? Number(e.target.value) : undefined;
                            const nextLevels = (comp.levels || []).map(item =>
                              Number(item.id) === Number(lvl.id)
                                ? { ...item, headEvaluatorId: val }
                                : item
                            );
                            onUpdate({ ...comp, levels: nextLevels });
                            const picked = val
                              ? (comp.evaluators || []).find(ev => Number(ev.id) === val)
                              : null;
                            context?.showToast(
                              picked
                                ? `تم تعيين «${picked.name}» رئيساً لـ «${lvl.name}»!`
                                : `تم إلغاء رئيس مستوى «${lvl.name}».`,
                              picked ? 'success' : 'info'
                            );
                          }}
                          className="w-full min-h-[34px] border border-amber-300 dark:border-amber-700 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 font-bold text-[11px] text-slate-900 dark:text-white cursor-pointer"
                        >
                          <option value="">-- اختر رئيس المستوى --</option>
                          {levelEvaluators.length > 0 && (
                            <optgroup label="مقيمو هذا المستوى">
                              {levelEvaluators.map(ev => (
                                <option key={ev.id} value={ev.id}>
                                  ★ {ev.name}
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {otherEvalsForSelect.length > 0 && (
                            <optgroup label="بقية مقيمي المسابقة">
                              {otherEvalsForSelect.map(ev => (
                                <option key={ev.id} value={ev.id}>
                                  {ev.name}
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        {lvlCommittees.map(comm => {
                          const commEvals = levelEvaluators.filter(ev =>
                            (comm.evaluatorIds || []).map(Number).includes(Number(ev.id))
                          );
                          const effectiveCommEvals =
                            lvlCommittees.length === 1 && commEvals.length === 0
                              ? levelEvaluators
                              : commEvals;
                          const commHeadEval = comm.headEvaluatorId
                            ? (comp.evaluators || []).find(
                                ev => Number(ev.id) === Number(comm.headEvaluatorId)
                              ) || null
                            : null;
                          const commEvalIdsSet = new Set(
                            effectiveCommEvals.map(ev => Number(ev.id))
                          );
                          const otherLevelEvalsForComm = levelEvaluators.filter(
                            ev => !commEvalIdsSet.has(Number(ev.id))
                          );
                          const otherCompEvalsForComm = otherEvalsForSelect.filter(
                            ev => !commEvalIdsSet.has(Number(ev.id))
                          );

                          return (
                            <div
                              key={comm.id}
                              className="p-2 rounded-xl bg-white/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-1.5 flex-wrap">
                                <span className="text-[10.5px] font-black text-indigo-800 dark:text-indigo-300">
                                  {comm.name} ({effectiveCommEvals.length} مقيم):
                                </span>
                                {commHeadEval && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800 text-[9.5px] font-black">
                                    <Crown size={10} className="text-amber-500 shrink-0" />
                                    <span>رئيس اللجنة: {commHeadEval.name}</span>
                                  </span>
                                )}
                              </div>

                              {/* اختيار رئيس اللجنة مباشرة (مع إمكانية تكرار الاسم كرئيس مستوى أو لجنة أخرى) */}
                              <select
                                value={comm.headEvaluatorId ? String(comm.headEvaluatorId) : ''}
                                onChange={e => {
                                  const val = e.target.value ? Number(e.target.value) : undefined;
                                  const nextComms = lvlCommittees.map(cm =>
                                    Number(cm.id) === Number(comm.id)
                                      ? { ...cm, headEvaluatorId: val }
                                      : cm
                                  );
                                  const nextLevels = (comp.levels || []).map(item =>
                                    Number(item.id) === Number(lvl.id)
                                      ? { ...item, committees: nextComms }
                                      : item
                                  );
                                  onUpdate({ ...comp, levels: nextLevels });
                                  const picked = val
                                    ? (comp.evaluators || []).find(ev => Number(ev.id) === val)
                                    : null;
                                  context?.showToast(
                                    picked
                                      ? `تم تعيين «${picked.name}» رئيساً لـ «${comm.name}»!`
                                      : `تم إلغاء رئيس «${comm.name}».`,
                                    picked ? 'success' : 'info'
                                  );
                                }}
                                className="w-full min-h-[32px] border border-indigo-200 dark:border-indigo-800 px-2 py-1 rounded-lg bg-indigo-50/50 dark:bg-slate-900 font-bold text-[10.5px] text-slate-900 dark:text-white cursor-pointer"
                              >
                                <option value="">-- اختر رئيس {comm.name} --</option>
                                {effectiveCommEvals.length > 0 && (
                                  <optgroup label={`أعضاء ${comm.name}`}>
                                    {effectiveCommEvals.map(ev => (
                                      <option key={ev.id} value={ev.id}>
                                        ★ {ev.name}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                {otherLevelEvalsForComm.length > 0 && (
                                  <optgroup label="بقية مقيمي هذا المستوى">
                                    {otherLevelEvalsForComm.map(ev => (
                                      <option key={ev.id} value={ev.id}>
                                        {ev.name}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                {otherCompEvalsForComm.length > 0 && (
                                  <optgroup label="بقية مقيمي المسابقة">
                                    {otherCompEvalsForComm.map(ev => (
                                      <option key={ev.id} value={ev.id}>
                                        {ev.name}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                              </select>

                              {effectiveCommEvals.length > 0 ? (
                                <div className="flex flex-wrap gap-1">
                                  {effectiveCommEvals.map(ev => {
                                    const isLvlHead =
                                      levelHeadEval && Number(levelHeadEval.id) === Number(ev.id);
                                    const isCommHead =
                                      commHeadEval && Number(commHeadEval.id) === Number(ev.id);
                                    const hasRole = Boolean(isLvlHead || isCommHead);
                                    const roleTags: string[] = [];
                                    if (isCommHead) roleTags.push('رئيس اللجنة');
                                    if (isLvlHead) roleTags.push('رئيس المستوى');
                                    return (
                                      <span
                                        key={ev.id}
                                        className={`px-2 py-1 rounded-lg text-[11px] font-black border inline-flex flex-col items-start leading-tight ${
                                          hasRole
                                            ? 'bg-amber-100 dark:bg-amber-950 text-amber-950 dark:text-amber-200 border-amber-400 dark:border-amber-700'
                                            : 'bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                                        }`}
                                      >
                                        <span className="inline-flex items-center gap-1">
                                          {hasRole && (
                                            <Crown
                                              size={11}
                                              className="text-amber-600 dark:text-amber-400 shrink-0"
                                            />
                                          )}
                                          <span>{ev.name}</span>
                                        </span>
                                        {roleTags.length > 0 && (
                                          <span className="text-[9px] font-extrabold text-amber-800 dark:text-amber-300 mt-0.5">
                                            {roleTags.join(' • ')}
                                          </span>
                                        )}
                                      </span>
                                    );
                                  })}
                                </div>
                              ) : (
                                <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400">
                                  لم يُسند مقيم لهذه اللجنة
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* نافذة تعديل المستويات واللجان المسندة للمقيم في المسابقة */}
      {editingEval && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
          onClick={() => setEditingEval(null)}
        >
          <form
            onSubmit={handleSaveEdit}
            onClick={e => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-lg w-full p-5 sm:p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h4 className="font-black text-base sm:text-lg text-emerald-950 dark:text-emerald-300">
                تحديد المستوى واللجنة للمقيم في المسابقة
              </h4>
              <button
                type="button"
                onClick={() => setEditingEval(null)}
                className="text-slate-400 hover:text-slate-600 text-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3.5 text-right">
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block">
                      المقيم المختار:
                    </span>
                    <span className="font-black text-sm sm:text-base text-slate-900 dark:text-white">
                      {editingEval.name}
                    </span>
                  </div>
                  <span className="px-2.5 py-1 rounded-xl bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 font-mono text-xs font-black border border-amber-300/70">
                    {compPasswordMode === 'shared'
                      ? `🔑 موحدة: ${compSharedPassword}`
                      : `🔑 ${editingEval.pin || '-'}`}
                  </span>
                </div>

                <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700 space-y-1">
                  <label className="text-[11px] font-black text-slate-700 dark:text-slate-300 block">
                    كلمة المرور الخاصة بهذا المقيم (PIN):
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={editingEval.pin || ''}
                    onChange={e =>
                      setEditingEval({ ...editingEval, pin: e.target.value })
                    }
                    placeholder="أدخل رمز الدخول الخاص بالمقيم..."
                    className="w-full min-h-[40px] border border-slate-300 dark:border-slate-700 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 font-mono font-black text-sm text-center text-slate-900 dark:text-white"
                  />
                  {compPasswordMode === 'shared' && (
                    <p className="text-[10px] font-bold text-amber-700 dark:text-amber-400">
                      ملاحظة: المسابقة تستخدم حالياً كلمة المرور الموحدة ({compSharedPassword})، وسيُفعّل هذا الرمز الخاص تلقائياً إذا اخترت «كلمة مرور لكل مقيم».
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300 block mb-1.5">
                  المستويات واللجان المسندة لهذا المقيم:
                </label>
                <div className="grid grid-cols-1 gap-2 max-h-56 overflow-y-auto p-1.5 border rounded-2xl dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40">
                  {(comp.levels || []).map(lvl => {
                    const checked = (editingEval.levelIds || []).includes(lvl.id);
                    const lvlCommittees = resolveLevelCommittees(lvl, comp.evaluators || []);
                    const selectedCommsInModal =
                      editingEvalCommitteesByLevel[lvl.id] &&
                      editingEvalCommitteesByLevel[lvl.id].length > 0
                        ? editingEvalCommitteesByLevel[lvl.id].map(Number)
                        : [Number(lvlCommittees[0]?.id || 1)];

                    return (
                      <div
                        key={lvl.id}
                        className={`p-2.5 rounded-xl border transition space-y-2 ${
                          checked
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-600'
                            : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            const current = editingEval.levelIds || [];
                            const next = checked
                              ? current.filter(id => id !== lvl.id)
                              : [...current, lvl.id];
                            setEditingEval({ ...editingEval, levelIds: next });
                          }}
                          className={`w-full p-2 rounded-lg text-xs font-black flex items-center justify-between cursor-pointer ${
                            checked
                              ? 'bg-emerald-700 text-white'
                              : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <span className="truncate">{lvl.name}</span>
                          <Check size={15} className={checked ? 'opacity-100' : 'opacity-30'} />
                        </button>

                        {checked && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <span className="text-[10px] font-black text-slate-600 dark:text-slate-300">
                              اللجنة:
                            </span>
                            {lvlCommittees.map(comm => {
                              const isCommSelected = selectedCommsInModal.includes(
                                Number(comm.id)
                              );
                              return (
                                <button
                                  key={comm.id}
                                  type="button"
                                  onClick={() => {
                                    const exists = selectedCommsInModal.includes(
                                      Number(comm.id)
                                    );
                                    const nextIds = exists
                                      ? selectedCommsInModal.filter(
                                          id => id !== Number(comm.id)
                                        )
                                      : [...selectedCommsInModal, Number(comm.id)];
                                    if (nextIds.length === 0) return;
                                    setEditingEvalCommitteesByLevel(prev => ({
                                      ...prev,
                                      [lvl.id]: nextIds,
                                    }));
                                  }}
                                  className={`px-2 py-0.5 rounded-lg text-[10px] font-black flex items-center gap-1 transition cursor-pointer border ${
                                    isCommSelected
                                      ? 'bg-indigo-600 text-white border-indigo-600'
                                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                                  }`}
                                >
                                  <Check
                                    size={10}
                                    className={isCommSelected ? 'opacity-100' : 'opacity-25'}
                                  />
                                  <span>{comm.name}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* بطاقة صلاحية تعديل التقييمات بعد الحفظ */}
              <div className="p-4 rounded-2xl bg-gradient-to-br from-indigo-50/90 via-purple-50/40 to-amber-50/60 dark:from-indigo-950/50 dark:via-purple-950/30 dark:to-amber-950/20 border-2 border-indigo-300 dark:border-indigo-700 shadow-md space-y-3.5">
                <div className="flex items-center justify-between gap-2 flex-wrap border-b border-indigo-100 dark:border-indigo-900/60 pb-2.5">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 rounded-xl bg-indigo-600 text-white shadow-xs">
                      <Lock size={16} />
                    </div>
                    <div>
                      <span className="font-black text-xs sm:text-sm text-indigo-950 dark:text-indigo-200 block">
                        صلاحية تعديل التقييمات بعد الحفظ
                      </span>
                      <span className="text-[10px] font-extrabold text-indigo-700 dark:text-indigo-400">
                        مسموح بالتعديل في ({(editingEval.allowedEditLevelIds || []).length}) مستويات
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const allAssigned =
                          editingEval.levelIds && editingEval.levelIds.length > 0
                            ? editingEval.levelIds
                            : (comp.levels || []).map(l => l.id);
                        setEditingEval({ ...editingEval, allowedEditLevelIds: [...allAssigned] });
                      }}
                      className="px-2.5 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black transition active:scale-95 shadow-xs flex items-center gap-1 cursor-pointer"
                    >
                      <Unlock size={12} />
                      <span>السماح للكل</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingEval({ ...editingEval, allowedEditLevelIds: [] });
                      }}
                      className="px-2.5 py-1 rounded-xl bg-rose-100 hover:bg-rose-200 dark:bg-rose-950/80 text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-800 text-[11px] font-black transition active:scale-95 shadow-xs flex items-center gap-1 cursor-pointer"
                    >
                      <Lock size={12} />
                      <span>قفل الكل</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto p-2 border-2 rounded-2xl dark:border-slate-700 bg-white dark:bg-slate-900 shadow-inner">
                  {(comp.levels || []).map(lvl => {
                    const isAssigned =
                      (editingEval.levelIds || []).length === 0 ||
                      (editingEval.levelIds || []).includes(lvl.id);
                    const isAllowedEdit = (editingEval.allowedEditLevelIds || []).includes(lvl.id);
                    return (
                      <button
                        key={lvl.id}
                        type="button"
                        disabled={!isAssigned}
                        onClick={() => {
                          const current = editingEval.allowedEditLevelIds || [];
                          const next = isAllowedEdit
                            ? current.filter(id => id !== lvl.id)
                            : [...current, lvl.id];
                          setEditingEval({ ...editingEval, allowedEditLevelIds: next });
                        }}
                        className={`p-2.5 rounded-xl text-xs font-bold border-2 transition flex items-center justify-between gap-1.5 cursor-pointer ${
                          !isAssigned
                            ? 'opacity-40 bg-slate-100 dark:bg-slate-800/40 text-slate-400 cursor-not-allowed border-dashed border-slate-300 dark:border-slate-700'
                            : isAllowedEdit
                            ? 'bg-gradient-to-r from-emerald-500/15 to-emerald-500/5 dark:from-emerald-950/80 dark:to-emerald-900/40 border-emerald-500 text-emerald-950 dark:text-emerald-100 font-black shadow-xs'
                            : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        <span className="truncate">{lvl.name}</span>
                        {isAllowedEdit ? (
                          <span className="bg-emerald-600 text-white px-2 py-0.5 rounded-md font-black text-[10px] flex items-center gap-1 shrink-0 shadow-2xs">
                            <Unlock size={11} />
                            <span>مسموح بالتعديل</span>
                          </span>
                        ) : (
                          <span className="bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded-md font-bold text-[10px] flex items-center gap-1 shrink-0">
                            <Lock size={11} />
                            <span>مقفل</span>
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="submit"
                className="min-h-[46px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs sm:text-sm cursor-pointer shadow-xs"
              >
                حفظ الإعدادات والصلاحيات
              </button>
              <button
                type="button"
                onClick={() => setEditingEval(null)}
                className="min-h-[46px] rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}

      {/* نافذة تأكيد حذف المقيم */}
      <ConfirmDeleteModal
        isOpen={!!deleteConfirmEval}
        title="تأكيد حذف المقيم"
        message="هل أنت متأكد من حذف هذا المقيم من المسابقة؟ لن يتمكن من تسجيل الدخول أو التقييم بعد حذفه."
        itemTitle={deleteConfirmEval?.name}
        confirmLabel="نعم، حذف المقيم"
        onConfirm={() => {
          if (deleteConfirmEval) {
            onUpdate({
              ...comp,
              evaluators: (comp.evaluators || []).filter(
                x => x.id !== deleteConfirmEval.id
              ),
            });
            setDeleteConfirmEval(null);
          }
        }}
        onClose={() => setDeleteConfirmEval(null)}
      />

      {/* نافذة استيراد جملة من المقيمين من السجل العام */}
      {showGlobalModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
          onClick={() => setShowGlobalModal(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-xl w-full p-5 sm:p-6 space-y-4 shadow-2xl text-right"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h4 className="font-black text-base sm:text-lg text-emerald-950 dark:text-emerald-300 flex items-center gap-2">
                  <Users size={18} className="text-amber-500" />
                  <span>تحديد جملة من السجل العام للمقيمين المعتمدين</span>
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  حدد المقيمين الذين ترغب بإضافتهم دفعة واحدة لمسابقة "{comp.name}"
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGlobalModal(false)}
                className="text-slate-400 hover:text-slate-600 text-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="max-h-[300px] overflow-y-auto space-y-2 p-1">
              {globalEvaluators.map(gEval => {
                const isAlreadyInComp = (comp.evaluators || []).some(
                  e => e.name.trim().toLowerCase() === gEval.name.trim().toLowerCase()
                );
                const isChecked = selectedGlobalIds.includes(gEval.id);

                return (
                  <div
                    key={gEval.id}
                    onClick={() => {
                      if (isAlreadyInComp) return;
                      if (isChecked) {
                        setSelectedGlobalIds(selectedGlobalIds.filter(id => id !== gEval.id));
                      } else {
                        setSelectedGlobalIds([...selectedGlobalIds, gEval.id]);
                      }
                    }}
                    className={`p-3 rounded-2xl border-2 transition-all cursor-pointer flex items-center justify-between gap-2 ${
                      isAlreadyInComp
                        ? 'opacity-50 border-slate-200 bg-slate-100 dark:bg-slate-800/40 cursor-not-allowed'
                        : isChecked
                        ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40'
                        : 'border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        disabled={isAlreadyInComp}
                        checked={isChecked || isAlreadyInComp}
                        onChange={() => {}}
                        className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 shrink-0"
                      />
                      <div>
                        <span className="font-black text-sm text-slate-900 dark:text-white block">
                          {gEval.name}
                        </span>
                        {gEval.notes && (
                          <span className="text-[11px] text-slate-500 font-medium block">
                            {gEval.notes}
                          </span>
                        )}
                      </div>
                    </div>

                    <span className="px-2 py-0.5 rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 text-xs font-mono font-bold">
                      🔑 {gEval.pin}
                    </span>
                  </div>
                );
              })}

              {globalEvaluators.length === 0 && (
                <div className="p-8 text-center text-slate-400 font-bold text-sm">
                  لا يوجد مقيمون في السجل العام حالياً. يمكنك إضافتهم أولاً من تبويب "المقيمون المعتمدون".
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
              <span className="text-xs font-bold text-slate-500">
                تم تحديد ({selectedGlobalIds.length}) مقيم
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowGlobalModal(false)}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs cursor-pointer"
                >
                  إلغاء
                </button>

                <button
                  type="button"
                  onClick={handleImportFromGlobal}
                  disabled={selectedGlobalIds.length === 0}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs sm:text-sm cursor-pointer shadow-sm active:scale-95 disabled:opacity-40"
                >
                  إدراج المحددين للمسابقة
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CompetitionParticipants({
  comp,
  onUpdate,
}: {
  comp: Competition;
  onUpdate: (c: Competition) => void;
}) {
  const [namesText, setNamesText] = useState('');
  const [levelId, setLevelId] = useState<number>(comp.levels[0]?.id || 0);
  const [deleteConfirmParticipant, setDeleteConfirmParticipant] = useState<CompetitionParticipant | null>(null);
  const [showDeleteAllParticipantsModal, setShowDeleteAllParticipantsModal] = useState<boolean>(false);
  const [editingParticipant, setEditingParticipant] = useState<CompetitionParticipant | null>(null);

  // فلاتر التصفية المتعددة لحقول المشاركين
  const [selectedLevelsFilter, setSelectedLevelsFilter] = useState<string[]>([]);
  const [selectedWilayatsFilter, setSelectedWilayatsFilter] = useState<string[]>([]);
  const [selectedGendersFilter, setSelectedGendersFilter] = useState<string[]>([]);
  const [selectedNamesFilter, setSelectedNamesFilter] = useState<string[]>([]);
  const [selectedReqNumsFilter, setSelectedReqNumsFilter] = useState<string[]>([]);
  const [selectedCivilIdsFilter, setSelectedCivilIdsFilter] = useState<string[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const context = useContext(AppContext);

  const handleSaveParticipantEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingParticipant || !editingParticipant.name.trim()) {
      context?.showToast('يرجى إدخال اسم المشارك', 'error');
      return;
    }

    const chosenLevel = (comp.levels || []).find(
      l => Number(l.id) === Number(editingParticipant.levelId)
    );

    const updatedParticipant: CompetitionParticipant = {
      ...editingParticipant,
      name: editingParticipant.name.trim(),
      levelId: Number(editingParticipant.levelId),
      juzsOrSurahs: chosenLevel?.juzsOrSurahs || editingParticipant.juzsOrSurahs?.trim() || undefined,
      requestNumber: editingParticipant.requestNumber?.trim() || undefined,
      civilId: editingParticipant.civilId?.trim() || undefined,
      phone: editingParticipant.phone?.trim() || undefined,
      gender: editingParticipant.gender?.trim() || undefined,
      wilayat: editingParticipant.wilayat?.trim() || undefined,
      registrationDate: editingParticipant.registrationDate?.trim() || undefined,
    };

    const updatedParticipants = (comp.participants || []).map(p =>
      Number(p.id) === Number(updatedParticipant.id) ? updatedParticipant : p
    );

    const updatedEvaluations = (comp.evaluations || []).map(ev =>
      Number(ev.participantId) === Number(updatedParticipant.id)
        ? { ...ev, levelId: Number(updatedParticipant.levelId) }
        : ev
    );

    onUpdate({
      ...comp,
      participants: updatedParticipants,
      evaluations: updatedEvaluations,
    });
    setEditingParticipant(null);
    context?.showToast(`تم حفظ تعديلات المشارك «${updatedParticipant.name}» بنجاح!`, 'success');
  };

  const selectedLevel = (comp.levels || []).find(l => l.id === Number(levelId));

  const parsedLines = namesText
    .split(/\r?\n/)
    .map(cleanParticipantLine)
    .filter(Boolean);

  const handleAdd = () => {
    if (parsedLines.length === 0 || !levelId) {
      context?.showToast('يرجى كتابة أو لصق اسم متسابق واحد على الأقل', 'error');
      return;
    }

    const baseId = Date.now();
    const newParts: CompetitionParticipant[] = parsedLines.map((pName, idx) => ({
      id: baseId + idx,
      name: pName,
      levelId: Number(levelId),
      juzsOrSurahs: selectedLevel?.juzsOrSurahs,
    }));

    onUpdate({
      ...comp,
      participants: [...(comp.participants || []), ...newParts],
    });
    setNamesText('');
    context?.showToast(
      `تمت إضافة ${newParts.length} متسابق بنجاح`,
      'success'
    );
  };

  const handleExportTemplate = () => {
    downloadCompetitionExcelTemplate(comp);
  };

  const handleImportExcel = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = evt => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];

        const { updatedLevels, newParticipants, addedLevelsCount } =
          parseAndImportCompetitionExcel(ws, comp, comp.levels || []);

        if (newParticipants.length > 0) {
          onUpdate({
            ...comp,
            isActive: true,
            levels: updatedLevels,
            participants: [...(comp.participants || []), ...newParticipants],
          });
          context?.showToast(
            addedLevelsCount > 0
              ? `تم استيراد ${newParticipants.length} متسابق وتفعيل المستويات وإضافة (${addedLevelsCount}) مستويات جديدة من ملف الإكسل!`
              : `تم استيراد ${newParticipants.length} متسابق وتوزيعهم على المستويات الموافقة في الاسم بنجاح!`,
            'success'
          );
        } else {
          context?.showToast(
            'لم يتم العثور على بيانات صحيحة في الملف.',
            'error'
          );
        }
      } catch {
        context?.showToast('حدث خطأ أثناء قراءة ملف الإكسل', 'error');
      }
      if (fileInputRef.current) fileInputRef.current.value = '';
    };
    reader.readAsBinaryString(file);
  };

  const allParticipants = React.useMemo(
    () => sortByArabicName(comp.participants || []),
    [comp.participants]
  );

  // خيارات الفلاتر المتعددة للمشاركين
  const levelOptions = React.useMemo(
    () =>
      (comp.levels || []).map(l => ({
        value: String(l.id),
        label: l.name,
        count: allParticipants.filter(p => Number(p.levelId) === Number(l.id)).length,
      })),
    [comp.levels, allParticipants]
  );

  const wilayatOptions = React.useMemo(() => {
    const counts: Record<string, number> = {};
    allParticipants.forEach(p => {
      const w = (p.wilayat || '').trim();
      if (w) counts[w] = (counts[w] || 0) + 1;
    });
    return Object.entries(counts).map(([val, cnt]) => ({
      value: val,
      label: val,
      count: cnt,
    }));
  }, [allParticipants]);

  const genderOptions = React.useMemo(() => {
    const counts: Record<string, number> = {};
    allParticipants.forEach(p => {
      const g = (p.gender || '').trim();
      if (g) counts[g] = (counts[g] || 0) + 1;
    });
    return Object.entries(counts).map(([val, cnt]) => ({
      value: val,
      label: val,
      count: cnt,
    }));
  }, [allParticipants]);

  const nameOptions = React.useMemo(
    () =>
      allParticipants.map(p => ({
        value: p.name,
        label: p.name,
      })),
    [allParticipants]
  );

  const reqNumOptions = React.useMemo(() => {
    const counts: Record<string, number> = {};
    allParticipants.forEach(p => {
      const rn = (p.requestNumber || '').trim();
      if (rn) counts[rn] = (counts[rn] || 0) + 1;
    });
    return Object.entries(counts).map(([val, cnt]) => ({
      value: val,
      label: val,
      count: cnt,
    }));
  }, [allParticipants]);

  const civilIdOptions = React.useMemo(() => {
    const counts: Record<string, number> = {};
    allParticipants.forEach(p => {
      const cid = (p.civilId || '').trim();
      if (cid) counts[cid] = (counts[cid] || 0) + 1;
    });
    return Object.entries(counts).map(([val, cnt]) => ({
      value: val,
      label: val,
      count: cnt,
    }));
  }, [allParticipants]);

  const filteredParticipantsList = React.useMemo(() => {
    return allParticipants.filter(p => {
      if (
        selectedLevelsFilter.length > 0 &&
        !selectedLevelsFilter.includes(String(p.levelId))
      ) {
        return false;
      }
      if (
        selectedWilayatsFilter.length > 0 &&
        !selectedWilayatsFilter.includes((p.wilayat || '').trim())
      ) {
        return false;
      }
      if (
        selectedGendersFilter.length > 0 &&
        !selectedGendersFilter.includes((p.gender || '').trim())
      ) {
        return false;
      }
      if (
        selectedNamesFilter.length > 0 &&
        !selectedNamesFilter.includes(p.name)
      ) {
        return false;
      }
      if (
        selectedReqNumsFilter.length > 0 &&
        !selectedReqNumsFilter.includes((p.requestNumber || '').trim())
      ) {
        return false;
      }
      if (
        selectedCivilIdsFilter.length > 0 &&
        !selectedCivilIdsFilter.includes((p.civilId || '').trim())
      ) {
        return false;
      }
      return true;
    });
  }, [
    allParticipants,
    selectedLevelsFilter,
    selectedWilayatsFilter,
    selectedGendersFilter,
    selectedNamesFilter,
    selectedReqNumsFilter,
    selectedCivilIdsFilter,
  ]);

  const hasActiveParticipantFilters =
    selectedLevelsFilter.length > 0 ||
    selectedWilayatsFilter.length > 0 ||
    selectedGendersFilter.length > 0 ||
    selectedNamesFilter.length > 0 ||
    selectedReqNumsFilter.length > 0 ||
    selectedCivilIdsFilter.length > 0;

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="bg-slate-50 dark:bg-slate-800/60 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-start">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
                أسماء المتسابقين (يقبل كتابة أو لصق عدة أسماء - كل سطر اسم)
              </label>
              {parsedLines.length > 0 && (
                <span className="text-[11px] font-black text-emerald-700 dark:text-emerald-400">
                  العدد: {parsedLines.length}
                </span>
              )}
            </div>
            <textarea
              rows={3}
              value={namesText}
              onChange={e => setNamesText(e.target.value)}
              className="w-full border border-slate-300 dark:border-slate-700 p-3 rounded-xl bg-white dark:bg-slate-900 font-bold text-xs sm:text-sm leading-relaxed focus:ring-2 focus:ring-emerald-600"
              placeholder={`اكتب اسم متسابق أو الصق قائمة أسماء (كل سطر اسم)...`}
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300 block">
              المستوى المشارك فيه (من قائمة المستويات المدرجة في المسابقة)
            </label>
            <select
              value={levelId}
              onChange={e => {
                setLevelId(Number(e.target.value));
              }}
              className="w-full min-h-[46px] border border-slate-300 dark:border-slate-700 p-3 rounded-xl bg-white dark:bg-slate-900 font-bold text-sm"
            >
              {(comp.levels || []).map(l => (
                <option key={l.id} value={l.id}>
                  {l.name} — ({formatJuzsOrSurahsDisplay(l.juzsOrSurahs)})
                </option>
              ))}
            </select>
            {selectedLevel && (
              <div className="px-3 py-2 rounded-xl bg-emerald-50/80 dark:bg-slate-900 border border-emerald-200 dark:border-slate-700 text-xs font-bold text-emerald-900 dark:text-emerald-300">
                مقرر المستوى المحدد تلقائياً: <strong>{formatJuzsOrSurahsDisplay(selectedLevel.juzsOrSurahs)}</strong>
              </div>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleAdd}
            className="w-full sm:w-auto min-h-[48px] bg-emerald-700 hover:bg-emerald-800 text-white px-6 py-3 rounded-xl font-black text-sm flex items-center justify-center gap-2 transition active:scale-95 shadow-md cursor-pointer"
          >
            <Plus size={18} />
            <span>
              إضافة المتسابقين
              {parsedLines.length > 0 ? ` (${parsedLines.length})` : ''}
            </span>
          </button>

          <div className="grid grid-cols-2 sm:flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleExportTemplate}
              className="min-h-[46px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 px-3.5 py-2.5 rounded-xl font-bold flex items-center justify-center gap-1.5 hover:bg-slate-50 text-xs sm:text-sm transition active:scale-95 cursor-pointer"
              title="تحميل قالب إكسل المعتمد بالحقول الـ 8 مرتبة من اليمين إلى اليسار"
            >
              <Download size={16} className="shrink-0" />
              <span>تحميل قالب الإكسل المعتمد</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[46px] bg-amber-600 hover:bg-amber-700 text-white px-4 py-2.5 rounded-xl font-bold flex items-center justify-center gap-1.5 text-xs sm:text-sm transition active:scale-95 shadow-xs cursor-pointer"
            >
              <Upload size={16} className="shrink-0" />
              <span>استيراد إكسل وتفعيل المستويات</span>
            </button>
            {allParticipants.length > 0 && (
              <button
                type="button"
                onClick={() => setShowDeleteAllParticipantsModal(true)}
                className="col-span-2 sm:col-span-1 min-h-[46px] bg-red-50 hover:bg-red-100 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-800 px-4 py-2.5 rounded-xl font-black flex items-center justify-center gap-1.5 text-xs sm:text-sm transition active:scale-95 cursor-pointer shadow-2xs"
                title="حذف جميع المشتركين من هذه المسابقة"
              >
                <Trash2 size={16} className="shrink-0 text-red-600 dark:text-red-400" />
                <span>حذف جميع المشتركين ({allParticipants.length})</span>
              </button>
            )}
            <input
              type="file"
              accept=".xlsx, .xls"
              ref={fileInputRef}
              onChange={handleImportExcel}
              className="hidden"
            />
          </div>
        </div>
      </div>

      {/* شريط التصفية المتعدد الحقول للمشاركين */}
      {allParticipants.length > 0 && (
        <div className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-3 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Filter size={16} className="text-emerald-700 dark:text-emerald-400" />
              <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200">
                أدوات التصفية المتعددة للمشاركين ({filteredParticipantsList.length} من {allParticipants.length})
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {hasActiveParticipantFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedLevelsFilter([]);
                    setSelectedWilayatsFilter([]);
                    setSelectedGendersFilter([]);
                    setSelectedNamesFilter([]);
                    setSelectedReqNumsFilter([]);
                    setSelectedCivilIdsFilter([]);
                  }}
                  className="px-3 py-1 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-xs font-black cursor-pointer"
                >
                  إلغاء جميع الفلاتر (عرض الكل)
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowDeleteAllParticipantsModal(true)}
                className="px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-800 text-xs font-black flex items-center gap-1.5 cursor-pointer transition active:scale-95 shadow-2xs"
                title="حذف جميع المشتركين من المسابقة"
              >
                <Trash2 size={14} className="shrink-0 text-red-600 dark:text-red-400" />
                <span>حذف جميع المشتركين ({allParticipants.length})</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2">
            <MultiSelectFilterDropdown
              label="مستوى المشاركة"
              options={levelOptions}
              selectedValues={selectedLevelsFilter}
              onChange={setSelectedLevelsFilter}
              placeholder="بحث في المستويات..."
            />
            <MultiSelectFilterDropdown
              label="الاسم الكامل"
              options={nameOptions}
              selectedValues={selectedNamesFilter}
              onChange={setSelectedNamesFilter}
              placeholder="بحث باسم المشارك..."
            />
            <MultiSelectFilterDropdown
              label="الولاية"
              options={wilayatOptions}
              selectedValues={selectedWilayatsFilter}
              onChange={setSelectedWilayatsFilter}
              placeholder="بحث في الولايات..."
            />
            <MultiSelectFilterDropdown
              label="الجنس"
              options={genderOptions}
              selectedValues={selectedGendersFilter}
              onChange={setSelectedGendersFilter}
              placeholder="بحث في الجنس..."
            />
            <MultiSelectFilterDropdown
              label="رقم الطلب"
              options={reqNumOptions}
              selectedValues={selectedReqNumsFilter}
              onChange={setSelectedReqNumsFilter}
              placeholder="بحث برقم الطلب..."
            />
            <MultiSelectFilterDropdown
              label="الرقم المدني"
              options={civilIdOptions}
              selectedValues={selectedCivilIdsFilter}
              onChange={setSelectedCivilIdsFilter}
              placeholder="بحث بالرقم المدني..."
            />
          </div>
        </div>
      )}

      {/* Mobile Cards for Participants */}
      <div className="md:hidden space-y-2.5">
        {filteredParticipantsList.map(p => {
          const levelObj = (comp.levels || []).find(l => l.id === p.levelId);
          const displayScope = formatJuzsOrSurahsDisplay(
            levelObj?.juzsOrSurahs || p.juzsOrSurahs
          );
          return (
            <div
              key={p.id}
              className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 flex items-center justify-between gap-3 shadow-xs"
            >
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {p.requestNumber && (
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 text-[11px] font-black">
                      طلب #{p.requestNumber}
                    </span>
                  )}
                  <span className="font-black text-base text-slate-900 dark:text-white">
                    {p.name}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="px-2.5 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-bold border border-emerald-200/70 dark:border-emerald-800">
                    {levelObj?.name}
                  </span>
                  {displayScope && (
                    <span className="text-slate-500 dark:text-slate-400 font-semibold leading-snug break-words">
                      ({displayScope})
                    </span>
                  )}
                  {p.wilayat && (
                    <span className="px-2 py-0.5 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-bold">
                      📍 {p.wilayat}
                    </span>
                  )}
                  {p.gender && (
                    <span className="px-2 py-0.5 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 font-bold">
                      {p.gender}
                    </span>
                  )}
                  {p.phone && (
                    <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 font-mono text-[11px]">
                      📞 {p.phone}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditingParticipant({ ...p })}
                  className="min-h-[42px] min-w-[42px] text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 rounded-xl flex items-center justify-center transition active:scale-95 cursor-pointer"
                  title="تعديل بيانات المشارك"
                >
                  <Edit size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteConfirmParticipant(p)}
                  className="min-h-[42px] min-w-[42px] text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 border border-red-200 dark:border-red-900/40 rounded-xl flex items-center justify-center transition active:scale-95 cursor-pointer"
                  title="حذف المشارك"
                >
                  <Trash2 size={18} />
                </button>
              </div>
            </div>
          );
        })}
        {filteredParticipantsList.length === 0 && (
          <div className="p-8 text-center text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-bold">
            لا يوجد مشاركون مطابقون حالياً
          </div>
        )}
      </div>

      {/* Desktop Table for Participants */}
      <div className="hidden md:block border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#09152C] text-amber-300 font-black">
              <tr>
                <th className="p-3 border-b border-white/15">رقم الطلب</th>
                <th className="p-3 border-b border-white/15">الاسم الكامل</th>
                <th className="p-3 border-b border-white/15">الرقم المدني</th>
                <th className="p-3 border-b border-white/15">رقم الهاتف</th>
                <th className="p-3 border-b border-white/15">الجنس</th>
                <th className="p-3 border-b border-white/15">الولاية</th>
                <th className="p-3 border-b border-white/15">مستوى المشاركة</th>
                <th className="p-3 border-b border-white/15">المقرر / الأجزاء</th>
                <th className="p-3 border-b border-white/15">وقت وتاريخ التسجيل</th>
                <th className="p-3 border-b border-white/15 w-28 text-center">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-bold">
              {filteredParticipantsList.map(p => {
                const levelObj = (comp.levels || []).find(l => l.id === p.levelId);
                return (
                  <tr key={p.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="p-3 font-mono text-slate-600 dark:text-slate-300">
                      {p.requestNumber || '-'}
                    </td>
                    <td className="p-3 font-black text-slate-900 dark:text-white text-sm">
                      {p.name}
                    </td>
                    <td className="p-3 font-mono text-slate-600 dark:text-slate-300">
                      {p.civilId || '-'}
                    </td>
                    <td className="p-3 font-mono text-slate-600 dark:text-slate-300">
                      {p.phone || '-'}
                    </td>
                    <td className="p-3">
                      {p.gender ? (
                        <span className="px-2 py-0.5 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 text-xs font-black">
                          {p.gender}
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="p-3">
                      {p.wilayat ? (
                        <span className="px-2 py-0.5 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 text-xs font-black">
                          {p.wilayat}
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="p-3 text-emerald-700 dark:text-emerald-400 font-black">
                      {levelObj?.name}
                    </td>
                    <td className="p-3 text-slate-600 dark:text-slate-300">
                      {formatJuzsOrSurahsDisplay(levelObj?.juzsOrSurahs || p.juzsOrSurahs) || '-'}
                    </td>
                    <td className="p-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {p.registrationDate || '-'}
                    </td>
                    <td className="p-3 text-center">
                      <div className="inline-flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingParticipant({ ...p })}
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/50 border border-amber-200/80 dark:border-amber-800/60 rounded-xl transition cursor-pointer"
                          title="تعديل بيانات المشارك"
                        >
                          <Edit size={16} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmParticipant(p)}
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 border border-red-200/80 dark:border-red-900/40 rounded-xl transition cursor-pointer"
                          title="حذف المشارك"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredParticipantsList.length === 0 && (
                <tr>
                  <td colSpan={10} className="p-8 text-center text-slate-400 font-bold">
                    لا يوجد مشاركون مطابقون حالياً
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* نافذة تعديل بيانات المشارك (تضم جميع حقول قالب الإكسل + اختيار المستوى من قائمة المستويات المدرجة في المسابقة) */}
      {editingParticipant && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
          onClick={() => setEditingParticipant(null)}
        >
          <form
            onSubmit={handleSaveParticipantEdit}
            onClick={e => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-xl w-full p-5 sm:p-6 space-y-4 shadow-2xl text-right max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 flex items-center justify-center">
                  <Edit size={18} />
                </div>
                <div>
                  <h4 className="font-black text-base text-slate-900 dark:text-white">
                    تعديل بيانات المشارك
                  </h4>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    تعديل البيانات الأساسية وتحديد المستوى من قائمة المستويات المدرجة في المسابقة
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingParticipant(null)}
                className="text-slate-400 hover:text-slate-600 text-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-300 mb-1">
                    الاسم الكامل
                  </label>
                  <input
                    type="text"
                    value={editingParticipant.name}
                    onChange={e =>
                      setEditingParticipant({
                        ...editingParticipant,
                        name: e.target.value,
                      })
                    }
                    className="w-full min-h-[44px] border border-slate-300 dark:border-slate-700 p-2.5 rounded-xl bg-white dark:bg-slate-800 font-bold text-sm focus:ring-2 focus:ring-emerald-600"
                    placeholder="أدخل الاسم الكامل..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-300 mb-1">
                    رقم الطلب
                  </label>
                  <input
                    type="text"
                    value={editingParticipant.requestNumber || ''}
                    onChange={e =>
                      setEditingParticipant({
                        ...editingParticipant,
                        requestNumber: e.target.value,
                      })
                    }
                    className="w-full min-h-[42px] border border-slate-300 dark:border-slate-700 p-2.5 rounded-xl bg-white dark:bg-slate-800 font-bold text-xs"
                    placeholder="رقم الطلب..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-300 mb-1">
                    الرقم المدني
                  </label>
                  <input
                    type="text"
                    value={editingParticipant.civilId || ''}
                    onChange={e =>
                      setEditingParticipant({
                        ...editingParticipant,
                        civilId: e.target.value,
                      })
                    }
                    className="w-full min-h-[42px] border border-slate-300 dark:border-slate-700 p-2.5 rounded-xl bg-white dark:bg-slate-800 font-bold text-xs"
                    placeholder="الرقم المدني..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-300 mb-1">
                    رقم الهاتف
                  </label>
                  <input
                    type="text"
                    value={editingParticipant.phone || ''}
                    onChange={e =>
                      setEditingParticipant({
                        ...editingParticipant,
                        phone: e.target.value,
                      })
                    }
                    className="w-full min-h-[42px] border border-slate-300 dark:border-slate-700 p-2.5 rounded-xl bg-white dark:bg-slate-800 font-bold text-xs"
                    placeholder="رقم الهاتف..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-300 mb-1">
                    الجنس
                  </label>
                  <input
                    type="text"
                    value={editingParticipant.gender || ''}
                    onChange={e =>
                      setEditingParticipant({
                        ...editingParticipant,
                        gender: e.target.value,
                      })
                    }
                    className="w-full min-h-[42px] border border-slate-300 dark:border-slate-700 p-2.5 rounded-xl bg-white dark:bg-slate-800 font-bold text-xs"
                    placeholder="ذكر / أنثى..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-300 mb-1">
                    الولاية
                  </label>
                  <input
                    type="text"
                    value={editingParticipant.wilayat || ''}
                    onChange={e =>
                      setEditingParticipant({
                        ...editingParticipant,
                        wilayat: e.target.value,
                      })
                    }
                    className="w-full min-h-[42px] border border-slate-300 dark:border-slate-700 p-2.5 rounded-xl bg-white dark:bg-slate-800 font-bold text-xs"
                    placeholder="الولاية..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-300 mb-1">
                    وقت وتاريخ التسجيل
                  </label>
                  <input
                    type="text"
                    value={editingParticipant.registrationDate || ''}
                    onChange={e =>
                      setEditingParticipant({
                        ...editingParticipant,
                        registrationDate: e.target.value,
                      })
                    }
                    className="w-full min-h-[42px] border border-slate-300 dark:border-slate-700 p-2.5 rounded-xl bg-white dark:bg-slate-800 font-bold text-xs"
                    placeholder="وقت وتاريخ التسجيل..."
                  />
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <label className="block text-xs font-black text-slate-700 dark:text-slate-300">
                  تحديد مستوى المشاركة (من قائمة المستويات المدرجة في المسابقة)
                </label>
                <select
                  value={editingParticipant.levelId}
                  onChange={e => {
                    const nextLevelId = Number(e.target.value);
                    const nextLevel = (comp.levels || []).find(
                      l => Number(l.id) === nextLevelId
                    );
                    setEditingParticipant({
                      ...editingParticipant,
                      levelId: nextLevelId,
                      juzsOrSurahs: nextLevel?.juzsOrSurahs,
                    });
                  }}
                  className="w-full min-h-[46px] border border-slate-300 dark:border-slate-700 p-3 rounded-xl bg-white dark:bg-slate-800 font-bold text-sm"
                >
                  {(comp.levels || []).map(l => (
                    <option key={l.id} value={l.id}>
                      {l.name} — ({formatJuzsOrSurahsDisplay(l.juzsOrSurahs)})
                    </option>
                  ))}
                </select>

                {/* قائمة بطاقات المستويات المدرجة في المسابقة للاختيار السريع والواضح */}
                <div className="space-y-2 max-h-48 overflow-y-auto pt-1">
                  {(comp.levels || []).map(lvl => {
                    const isSelected =
                      Number(editingParticipant.levelId) === Number(lvl.id);
                    return (
                      <button
                        key={lvl.id}
                        type="button"
                        onClick={() =>
                          setEditingParticipant({
                            ...editingParticipant,
                            levelId: lvl.id,
                            juzsOrSurahs: lvl.juzsOrSurahs,
                          })
                        }
                        className={`w-full p-3 rounded-xl border-2 text-right transition flex items-center justify-between gap-2 cursor-pointer ${
                          isSelected
                            ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-950 dark:text-emerald-200 shadow-2xs'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-emerald-300'
                        }`}
                      >
                        <div>
                          <div className="font-black text-xs sm:text-sm">{lvl.name}</div>
                          <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                            {formatJuzsOrSurahsDisplay(lvl.juzsOrSurahs)}
                          </div>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-black shrink-0 ${
                            isSelected
                              ? 'bg-emerald-700 text-white'
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {isSelected ? 'المستوى المحدد ✓' : 'اختيار'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="submit"
                className="min-h-[46px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs sm:text-sm cursor-pointer shadow-xs flex items-center justify-center gap-1.5"
              >
                <Save size={16} />
                <span>حفظ التعديلات</span>
              </button>
              <button
                type="button"
                onClick={() => setEditingParticipant(null)}
                className="min-h-[46px] rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}

      {/* نافذة تأكيد حذف المتسابق الفردي */}
      <ConfirmDeleteModal
        isOpen={!!deleteConfirmParticipant}
        title="تأكيد حذف المتسابق"
        message="هل أنت متأكد من حذف هذا المتسابق من المسابقة؟ سيتم حذف بياناته وأي تقييمات مرصودة له نهائياً."
        itemTitle={deleteConfirmParticipant?.name}
        confirmLabel="نعم، حذف المتسابق"
        cancelLabel="إلغاء"
        isDangerous={true}
        onConfirm={() => {
          if (deleteConfirmParticipant) {
            const pName = deleteConfirmParticipant.name;
            onUpdate({
              ...comp,
              participants: (comp.participants || []).filter(
                x => Number(x.id) !== Number(deleteConfirmParticipant.id)
              ),
              evaluations: (comp.evaluations || []).filter(
                e => Number(e.participantId) !== Number(deleteConfirmParticipant.id)
              ),
            });
            setDeleteConfirmParticipant(null);
            context?.showToast(`تم حذف المتسابق «${pName}» بنجاح`, 'info');
          }
        }}
        onClose={() => setDeleteConfirmParticipant(null)}
      />

      {/* نافذة تأكيد حذف جميع المتسابقين في المسابقة */}
      <ConfirmDeleteModal
        isOpen={showDeleteAllParticipantsModal}
        title="تأكيد حذف جميع المتسابقين في المسابقة"
        message={`تحذير هام: هل أنت متأكد من حذف جميع المتسابقين (${allParticipants.length} متسابق) من مسابقة «${comp.name}»؟ سيتم حذف جميع بياناتهم وسجلات التقييمات الخاصة بهم نهائياً ولا يمكن التراجع عن هذه العملية.`}
        confirmLabel={`نعم، حذف جميع المتسابقين (${allParticipants.length})`}
        cancelLabel="إلغاء"
        isDangerous={true}
        onConfirm={() => {
          const count = allParticipants.length;
          onUpdate({
            ...comp,
            participants: [],
            evaluations: [],
          });
          setShowDeleteAllParticipantsModal(false);
          context?.showToast(`تم حذف جميع المتسابقين (${count} متسابق) من المسابقة بنجاح!`, 'info');
        }}
        onClose={() => setShowDeleteAllParticipantsModal(false)}
      />
    </div>
  );
}

export function OfficialReportHeader({
  seasonText,
  compName,
  reportTitle,
  reportSubtitle,
  metaStats,
  compact = false,
}: {
  seasonText?: string;
  compName?: string;
  reportTitle?: string;
  reportSubtitle?: string;
  metaStats?: { label: string; value: string | number }[];
  compact?: boolean;
}) {
  const issueDateStr = new Date().toLocaleDateString('ar-OM', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  return (
    <div
      dir="rtl"
      style={{
        letterSpacing: '0px',
        wordSpacing: 'normal',
        fontFamily: "'Tajawal', 'Cairo', 'Amiri', sans-serif",
      }}
      className={`w-full bg-white text-slate-900 rounded-3xl overflow-hidden border-2 border-amber-400/90 shadow-lg ${
        compact ? 'mb-4' : 'mb-6'
      } print:shadow-none print:mb-4`}
    >
      {/* الشريط الزخرفي الملكي العلوي */}
      <div
        className={`${
          compact ? 'h-2.5' : 'h-3.5'
        } w-full bg-gradient-to-r from-[#09152C] via-[#D4AF37] to-[#09152C] flex items-center justify-between overflow-hidden px-2`}
      >
        {Array.from({ length: compact ? 20 : 32 }).map((_, i) => (
          <div
            key={i}
            className="w-2 h-2 bg-amber-100/80 rotate-45 shrink-0"
          />
        ))}
      </div>

      {/* الترويسة الرسمية المفصولة: الشعار اليمين أقصى اليمين • شعار واسم المسابقة في الوسط • الشعار اليسار أقصى اليسار */}
      <OfficialBannerCrestsBand
        compact={compact}
        className="border-b-2 border-amber-300/80"
      />

      {/* شريط نص الموسم واسم المسابقة تحت الديباجة مباشرة */}
      <div
        className={`bg-gradient-to-l from-[#09152C] via-[#132A52] to-[#09152C] text-white ${
          compact ? 'py-2 px-3 sm:px-4' : 'py-3 px-4 sm:px-6'
        } border-b border-amber-400/50`}
      >
        <div className="flex flex-col items-center justify-center text-center space-y-1">
          <div
            className={`inline-flex items-center justify-center gap-2 text-amber-300 font-black ${
              compact ? 'text-xs sm:text-sm' : 'text-sm sm:text-base md:text-lg'
            }`}
          >
            <Sparkles size={compact ? 14 : 16} className="text-amber-400 shrink-0" />
            <span>
              {seasonText || 'الموسم الثالث عشر - لعام 1447 هـ / 2026 م'}
            </span>
            <Sparkles size={compact ? 14 : 16} className="text-amber-400 shrink-0" />
          </div>
          {compName && (
            <div
              className={`${
                compact ? 'text-[11px] sm:text-xs' : 'text-xs sm:text-sm'
              } font-extrabold text-amber-100/95`}
            >
              {compName}
            </div>
          )}
        </div>
      </div>

      {/* شريط عنوان التقرير الرسمي والملخص الإحصائي */}
      {(reportTitle || (metaStats && metaStats.length > 0)) && (
        <div
          className={`bg-gradient-to-b from-amber-50/90 to-white ${
            compact
              ? 'px-3 py-2.5 sm:px-4 sm:py-3 flex flex-col items-center justify-between gap-2.5'
              : 'px-4 py-3.5 sm:px-6 sm:py-4 flex flex-col md:flex-row items-center justify-between gap-3'
          } border-t border-amber-200/70`}
        >
          <div className={compact ? 'text-center' : 'text-center md:text-right'}>
            {reportTitle && (
              <h3
                className={`${
                  compact ? 'text-sm sm:text-base justify-center' : 'text-base sm:text-xl justify-center md:justify-start'
                } font-black text-[#09152C] flex items-center gap-2`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
                <span>{reportTitle}</span>
              </h3>
            )}
            {reportSubtitle && (
              <p className="text-[11px] sm:text-xs font-bold text-slate-600 mt-0.5">
                {reportSubtitle}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
            {metaStats &&
              metaStats.map((st, idx) => (
                <div
                  key={idx}
                  className={`${
                    compact ? 'px-2.5 py-1 min-w-[78px]' : 'px-3 py-1.5 min-w-[92px]'
                  } rounded-xl bg-white border border-amber-300/80 shadow-2xs text-center`}
                >
                  <span className="block text-[10px] font-bold text-slate-500">
                    {st.label}
                  </span>
                  <span className="block text-xs sm:text-sm font-black text-[#09152C]">
                    {st.value}
                  </span>
                </div>
              ))}
            <div
              className={`${
                compact ? 'px-2.5 py-1 min-w-[96px]' : 'px-3 py-1.5 min-w-[110px]'
              } rounded-xl bg-[#09152C] text-amber-300 text-center`}
            >
              <span className="block text-[10px] font-bold text-amber-100/80">
                تاريخ التقرير
              </span>
              <span className="block text-xs font-black">{issueDateStr}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * تحديد التقدير اللفظي وألوان الشارات الرسمية بناءً على النسبة المئوية
 */
function getOfficialGradeInfo(
  percentage: number | null,
  isUnmemorized: boolean,
  hasEvaluation: boolean
) {
  if (isUnmemorized) {
    return {
      label: 'غير حافظ',
      badgeClass:
        'bg-red-100 text-red-800 border-red-300 dark:bg-red-950/70 dark:text-red-300 dark:border-red-800',
      barClass: 'bg-red-500',
    };
  }
  if (!hasEvaluation || percentage === null) {
    return {
      label: 'بانتظار التقييم',
      badgeClass:
        'bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
      barClass: 'bg-slate-300',
    };
  }
  if (percentage >= 97) {
    return {
      label: 'ممتاز مع مرتبة الشرف',
      badgeClass:
        'bg-amber-100 text-amber-950 border-amber-400 dark:bg-amber-950/80 dark:text-amber-200 dark:border-amber-700',
      barClass: 'bg-gradient-to-l from-amber-500 to-emerald-700',
    };
  }
  if (percentage >= 90) {
    return {
      label: 'ممتاز',
      badgeClass:
        'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950/80 dark:text-emerald-200 dark:border-emerald-700',
      barClass: 'bg-emerald-700',
    };
  }
  if (percentage >= 80) {
    return {
      label: 'جيد جداً',
      badgeClass:
        'bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-950/80 dark:text-sky-200 dark:border-sky-700',
      barClass: 'bg-sky-600',
    };
  }
  if (percentage >= 70) {
    return {
      label: 'جيد',
      badgeClass:
        'bg-indigo-100 text-indigo-900 border-indigo-300 dark:bg-indigo-950/80 dark:text-indigo-200 dark:border-indigo-700',
      barClass: 'bg-indigo-600',
    };
  }
  return {
    label: 'مقبول',
    badgeClass:
      'bg-orange-100 text-orange-900 border-orange-300 dark:bg-orange-950/80 dark:text-orange-200 dark:border-orange-700',
    barClass: 'bg-orange-500',
  };
}

function CompetitionReports({
  comp,
  onUpdate,
}: {
  comp: Competition;
  onUpdate?: (updated: Competition) => void;
}) {
  const [reportSubTab, setReportSubTab] = useState<
    | 'rankings'
    | 'comprehensive_merged'
    | 'evaluator_averages'
    | 'table'
    | 'analytics'
    | 'certificate'
  >('rankings');
  const [selectedLevelId, setSelectedLevelId] = useState<number | 'all'>('all');
  const [selectedEvaluatorId, setSelectedEvaluatorId] = useState<number | 'all'>(
    'all'
  );
  const [reportRound, setReportRound] = useState<CompetitionRound>(() =>
    getCompetitionActiveRound(comp)
  );
  const round1TotalCount = React.useMemo(() => countEvaluationsForRound(comp, 1), [comp.evaluations]);
  const round2TotalCount = React.useMemo(() => countEvaluationsForRound(comp, 2), [comp.evaluations]);
  useEffect(() => {
    setReportRound(getCompetitionActiveRound(comp));
  }, [comp.id]);

  // فلاتر التصفية متعددة الاختيارات مع البحث وتحديد/إلغاء الكل (إذا لم يتم تحديد شيء يعني الكل)
  const [filterLevels, setFilterLevels] = useState<string[]>([]);
  const [filterWilayats, setFilterWilayats] = useState<string[]>([]);
  const [filterGenders, setFilterGenders] = useState<string[]>([]);
  const [filterNames, setFilterNames] = useState<string[]>([]);
  const [filterRequestNumbers, setFilterRequestNumbers] = useState<string[]>([]);
  const [filterCivilIds, setFilterCivilIds] = useState<string[]>([]);
  const [filterPhones, setFilterPhones] = useState<string[]>([]);
  const [filterRegDates, setFilterRegDates] = useState<string[]>([]);
  const [filterEvalDates, setFilterEvalDates] = useState<string[]>([]);
  const [filterEvaluators, setFilterEvaluators] = useState<string[]>([]);
  const [filterGrades, setFilterGrades] = useState<string[]>([]);
  const [showMobileReportFilters, setShowMobileReportFilters] = useState<boolean>(true);

  // خيار إظهار النتائج المتوفرة فقط أو إظهار جميع المسجلين شاملاً بانتظار التقييم
  const [showOnlyAvailableInRankings, setShowOnlyAvailableInRankings] =
    useState<boolean>(true);
  const [evalAvgFilterMode, setEvalAvgFilterMode] = useState<
    'available' | 'multi_only' | 'all'
  >('available');
  const [evalStatusFilter, setEvalStatusFilter] = useState<
    | 'available'
    | 'all'
    | 'memorized'
    | 'unmemorized'
    | 'not_evaluated'
    | 'multi_evaluated'
  >('available');
  const [sortOrder, setSortOrder] = useState<ReportTableSortOrder>('score_desc');
  const [tableTopNMode, setTableTopNMode] = useState<'all' | 'custom'>('all');
  const [tableTopNNum, setTableTopNNum] = useState<number>(5);
  const [visibleTableColumns, setVisibleTableColumns] = useState<
    ReportTableColumnKey[]
  >(() => [...ALL_REPORT_TABLE_COLUMNS]);
  const [levelPageBreakMode, setLevelPageBreakMode] = useState<
    'separate_per_level' | 'fit_multiple'
  >('separate_per_level');
  const [reportTextAlignMode, setReportTextAlignMode] = useState<ReportTextAlignMode>(
    () => loadSavedReportTextAlignMode()
  );
  const handleReportTextAlignChange = (next: ReportTextAlignMode) => {
    setReportTextAlignMode(next);
    saveReportTextAlignMode(next);
  };
  const textColAlignClass =
    reportTextAlignMode === 'right' ? 'text-right' : 'text-center';
  const [showTopPerformersExportModal, setShowTopPerformersExportModal] =
    useState(false);
  const [topModalPresetSource, setTopModalPresetSource] = useState<
    'default' | 'table'
  >('default');
  const [searchQuery, setSearchQuery] = useState('');
  const [detailParticipantId, setDetailParticipantId] = useState<number | null>(
    null
  );
  const [selectedParticipantForCert, setSelectedParticipantForCert] = useState<
    number | null
  >(null);
  const [deleteConfirmEvalId, setDeleteConfirmEvalId] = useState<string | null>(
    null
  );
  // إدارة وحذف التقييمات (المحددة أو الكل أو الفردية)
  const [selectedEvalIds, setSelectedEvalIds] = useState<Set<string>>(new Set());
  const [showDeleteAllEvalsModal, setShowDeleteAllEvalsModal] = useState(false);
  const [showDeleteSelectedEvalsModal, setShowDeleteSelectedEvalsModal] = useState(false);
  const [showManageEvalsModal, setShowManageEvalsModal] = useState(false);
  const [manageEvalsSearchQuery, setManageEvalsSearchQuery] = useState('');
  const [deleteConfirmParticipantId, setDeleteConfirmParticipantId] = useState<number | null>(null);
  const [isDeletingEvals, setIsDeletingEvals] = useState(false);
  const [excludeParticipantTarget, setExcludeParticipantTarget] = useState<
    CompetitionParticipant | 'all' | null
  >(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfProgressText, setPdfProgressText] = useState('');
  const context = useContext(AppContext);

  // دالة مساعدة للحصول على اسم المقيم
  const getEvaluatorName = (evaluatorId: number, fallbackName?: string) => {
    const found = (comp.evaluators || []).find(
      e => Number(e.id) === Number(evaluatorId)
    );
    return found?.name || fallbackName || `مقيم #${evaluatorId}`;
  };

  // دالة مساعدة لتنسيق تاريخ التقييم بشكل موحد (YYYY-MM-DD)
  const formatEvaluationDateOnly = (ts?: number | string | null): string => {
    if (ts === null || ts === undefined || ts === '') return '-';
    const num = Number(ts);
    const d =
      Number.isFinite(num) && num > 0 ? new Date(num) : new Date(String(ts));
    if (Number.isNaN(d.getTime())) return '-';
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  };

  const formatEvaluationDateTime = (ts?: number | string | null): string => {
    if (ts === null || ts === undefined || ts === '') return '-';
    const num = Number(ts);
    const d =
      Number.isFinite(num) && num > 0 ? new Date(num) : new Date(String(ts));
    if (Number.isNaN(d.getTime())) return '-';
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
  };

  // تطبيع التقييمات وإعادة ربط المعرفات القديمة بالمسجلين مع التصفية حسب الجولة المحددة (التصفية الأولى / التصفية الثانية)
  const reconciledEvaluations = React.useMemo(() => {
    const raw = Array.isArray(comp.evaluations) ? comp.evaluations : [];
    const byPair = new Map<string, (typeof raw)[number]>();
    raw.forEach((ev, idx) => {
      if (getEvalRound(ev) !== reportRound) return;
      const reconciled = reconcileEvaluationForCompetition(comp, ev);
      const evId = Number(reconciled.evaluatorId || 0);
      const pId = Number(reconciled.participantId || 0);
      const key =
        evId > 0 && pId > 0
          ? evalPairTombstoneKey(evId, pId, reconciled.round)
          : String(reconciled.id || `__idx_${idx}`);
      const existing = byPair.get(key);
      if (!existing || Number(reconciled.timestamp || 0) >= Number(existing.timestamp || 0)) {
        byPair.set(key, reconciled);
      }
    });
    return Array.from(byPair.values());
  }, [comp, reportRound]);

  // قائمة المقيمين الشاملة (المسجلين + أي مقيم وردت له تقييمات مرصودة)
  const activeEvaluatorsList = React.useMemo(() => {
    const list: { id: number; name: string }[] = (comp.evaluators || []).map(
      e => ({
        id: Number(e.id),
        name: e.name,
      })
    );
    const seenIds = new Set(list.map(e => Number(e.id)));
    reconciledEvaluations.forEach(ev => {
      const evId = Number(ev.evaluatorId);
      if (evId && !seenIds.has(evId)) {
        seenIds.add(evId);
        list.push({
          id: evId,
          name: ev.evaluatorName || `مقيم #${evId}`,
        });
      }
    });
    return sortByArabicName(list);
  }, [comp.evaluators, reconciledEvaluations]);

  // تجميع كافة المشاركين + ربط التقييمات المطبّعة (في التصفية الثانية: المتأهلون ومن لديهم تقييم بالجولة الثانية)
  const mergedParticipantsList: CompetitionParticipant[] = React.useMemo(() => {
    const baseList =
      reportRound === 2
        ? [...(comp.participants || [])].filter(p =>
            isParticipantQualifiedForRound2(comp, p)
          )
        : [...(comp.participants || [])];
    const existingIds = new Set(baseList.map(p => String(p.id)));
    reconciledEvaluations.forEach((ev, idx) => {
      const pIdStr = String(ev.participantId);
      if (pIdStr && !existingIds.has(pIdStr)) {
        const fromAll = (comp.participants || []).find(
          p => String(p.id) === pIdStr
        );
        existingIds.add(pIdStr);
        if (fromAll) {
          baseList.push(fromAll);
        } else {
          baseList.push({
            id: Number(ev.participantId) || Date.now() + idx,
            name: (ev as any).participantName || `متسابق #${idx + 1}`,
            levelId: Number(ev.levelId) || comp.levels?.[0]?.id || 1,
            isUnmemorized: Boolean(ev.isUnmemorized),
          });
        }
      }
    });
    return sortByArabicName(baseList);
  }, [comp, comp.participants, reconciledEvaluations, comp.levels, reportRound]);

  // حساب نتائج كل طالب (جميع التقييمات المتوفرة من كل مقيم + المتوسط + متوسط كل مقطع + الترتيب على المستوى والترتيب العام)
  const rawResults = React.useMemo(() => {
    return mergedParticipantsList.map(p => {
      const pEvals = reconciledEvaluations.filter(
        ev =>
          Number(ev.participantId) === Number(p.id) ||
          String(ev.participantId) === String(p.id)
      );

      const level =
        (comp.levels || []).find(
          l =>
            Number(l.id) === Number(p.levelId) ||
            String(l.id) === String(p.levelId)
        ) ||
        (pEvals[0]?.levelId
          ? (comp.levels || []).find(
              l => Number(l.id) === Number(pEvals[0].levelId)
            )
          : undefined) ||
        (comp.levels || [])[0];

      const maxScore = level?.maxScore || 100;
      const segmentsCount = Math.max(1, Number(level?.segmentsCount || 5));

      const isUnmemorized =
        pEvals.length > 0 &&
        pEvals.some(
          ev =>
            Boolean(ev.isUnmemorized) ||
            ((ev.segments || []).length > 0 &&
              (ev.segments || []).every((s: any) => Boolean(s.isUnmemorized)))
        );

      const numericScores = pEvals.map(ev =>
        ev.isUnmemorized ? 0 : Number(ev.totalScore || 0)
      );

      const avgScore =
        pEvals.length > 0
          ? numericScores.reduce((sum, val) => sum + val, 0) / pEvals.length
          : null;

      const highestEvalScore =
        numericScores.length > 0 ? Math.max(...numericScores) : null;
      const lowestEvalScore =
        numericScores.length > 0 ? Math.min(...numericScores) : null;
      const evalSpread =
        highestEvalScore !== null &&
        lowestEvalScore !== null &&
        numericScores.length > 1
          ? Number((highestEvalScore - lowestEvalScore).toFixed(2))
          : 0;

      const roundedAvg =
        avgScore !== null ? Number(avgScore.toFixed(2)) : null;
      const percentage =
        roundedAvg !== null && maxScore > 0
          ? Number(((roundedAvg / maxScore) * 100).toFixed(1))
          : null;

      const totalDeductions =
        roundedAvg !== null
          ? Math.max(0, Number((maxScore - roundedAvg).toFixed(2)))
          : null;

      // حساب متوسط كل مقطع (م1..مN) عبر جميع المقيمين الذين رصدوا درجات للمتسابق
      const segmentAverages: (number | null)[] = Array.from(
        { length: segmentsCount },
        (_, segIdx) => {
          const validSegScores: number[] = [];
          pEvals.forEach(ev => {
            if (ev.isUnmemorized) {
              validSegScores.push(0);
              return;
            }
            const foundSeg = (ev.segments || []).find(
              (s, i) => Number(s.segmentNumber || i + 1) === segIdx + 1
            );
            if (foundSeg) {
              validSegScores.push(
                foundSeg.isUnmemorized ? 0 : Number(foundSeg.score || 0)
              );
            }
          });
          if (validSegScores.length === 0) return null;
          const avgSeg =
            validSegScores.reduce((a, b) => a + b, 0) / validSegScores.length;
          return Number(avgSeg.toFixed(1));
        }
      );

      const gradeInfo = getOfficialGradeInfo(
        percentage,
        isUnmemorized,
        pEvals.length > 0
      );

      const validEvalTimestamps = pEvals
        .map(ev => Number(ev.timestamp || 0))
        .filter(ts => Number.isFinite(ts) && ts > 0);
      const latestEvaluationTimestamp =
        validEvalTimestamps.length > 0 ? Math.max(...validEvalTimestamps) : null;
      const evaluationDateDisplay = formatEvaluationDateOnly(
        latestEvaluationTimestamp
      );
      const evaluationDateTimeDisplay = formatEvaluationDateTime(
        latestEvaluationTimestamp
      );

      return {
        participant: p,
        level,
        effectiveLevelId: level?.id ?? p.levelId,
        maxScore,
        segmentsCount,
        segmentAverages,
        evaluationsCount: pEvals.length,
        averageScore: roundedAvg,
        highestEvalScore:
          highestEvalScore !== null ? Number(highestEvalScore.toFixed(2)) : null,
        lowestEvalScore:
          lowestEvalScore !== null ? Number(lowestEvalScore.toFixed(2)) : null,
        evalSpread,
        percentage,
        totalDeductions,
        evaluations: pEvals,
        isUnmemorized,
        gradeInfo,
        latestEvaluationTimestamp,
        evaluationDateDisplay,
        evaluationDateTimeDisplay,
        rankInLevel: null as number | null,
        overallRank: null as number | null,
      };
    });
  }, [mergedParticipantsList, comp.levels, reconciledEvaluations]);

  // حساب الترتيب على مستوى كل فرع والترتيب العام على مستوى المسابقة للنتائج المتوفرة
  const allResults = React.useMemo(() => {
    const cloned = rawResults.map(r => ({ ...r }));

    // الترتيب العام حسب النسبة المئوية ثم الدرجة
    const overallMemorized = cloned
      .filter(
        r =>
          r.evaluationsCount > 0 && r.averageScore !== null && !r.isUnmemorized
      )
      .sort(
        (a, b) =>
          (b.percentage || 0) - (a.percentage || 0) ||
          (b.averageScore || 0) - (a.averageScore || 0)
      );
    overallMemorized.forEach((item, idx) => {
      item.overallRank = idx + 1;
    });

    // الترتيب داخل كل مستوى
    const levelIds = new Set(cloned.map(r => Number(r.effectiveLevelId)));
    levelIds.forEach(lvlId => {
      const lvlMemorized = cloned
        .filter(
          r =>
            Number(r.effectiveLevelId) === Number(lvlId) &&
            r.evaluationsCount > 0 &&
            r.averageScore !== null &&
            !r.isUnmemorized
        )
        .sort((a, b) => (b.averageScore || 0) - (a.averageScore || 0));

      lvlMemorized.forEach((item, idx) => {
        item.rankInLevel = idx + 1;
      });
    });

    return cloned;
  }, [rawResults]);

  // خيارات التصفية متعددة الاختيارات لكافة الحقول (مع عدد المتسابقين في كل خيار)
  const filterOptionsMap = React.useMemo(() => {
    const countMap = (extractor: (r: (typeof allResults)[0]) => string) => {
      const m = new Map<string, number>();
      allResults.forEach(r => {
        const val = extractor(r).trim();
        if (val) m.set(val, (m.get(val) || 0) + 1);
      });
      return Array.from(m.entries()).map(([value, count]) => ({
        value,
        label: value,
        count,
      }));
    };

    const levelOptions = (comp.levels || []).map(lvl => ({
      value: String(lvl.id),
      label: lvl.name,
      count: allResults.filter(
        r => Number(r.effectiveLevelId) === Number(lvl.id)
      ).length,
    }));

    const evaluatorOptions = activeEvaluatorsList.map(ev => ({
      value: String(ev.id),
      label: ev.name,
      count: allResults.filter(r =>
        r.evaluations.some(e => Number(e.evaluatorId) === Number(ev.id))
      ).length,
    }));

    const evalDateCountMap = new Map<string, number>();
    allResults.forEach(r => {
      const datesForParticipant = new Set<string>();
      r.evaluations.forEach(ev => {
        const dStr = formatEvaluationDateOnly(ev.timestamp);
        if (dStr !== '-') datesForParticipant.add(dStr);
      });
      datesForParticipant.forEach(dStr => {
        evalDateCountMap.set(dStr, (evalDateCountMap.get(dStr) || 0) + 1);
      });
    });
    const evalDateOptions = Array.from(evalDateCountMap.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([value, count]) => ({ value, label: value, count }));

    return {
      levels: levelOptions,
      wilayats: countMap(r => r.participant.wilayat || 'غير محدد'),
      genders: countMap(r => r.participant.gender || 'غير محدد'),
      names: countMap(r => r.participant.name || ''),
      requestNumbers: countMap(r => r.participant.requestNumber || ''),
      civilIds: countMap(r => r.participant.civilId || ''),
      phones: countMap(r => r.participant.phone || ''),
      regDates: countMap(r =>
        r.participant.registrationDate
          ? r.participant.registrationDate.split(' ')[0]
          : ''
      ),
      evalDates: evalDateOptions,
      evaluators: evaluatorOptions,
      grades: countMap(r => r.gradeInfo.label),
    };
  }, [allResults, comp.levels, activeEvaluatorsList]);

  const hasActiveMultiFilters =
    filterLevels.length > 0 ||
    filterWilayats.length > 0 ||
    filterGenders.length > 0 ||
    filterNames.length > 0 ||
    filterRequestNumbers.length > 0 ||
    filterCivilIds.length > 0 ||
    filterPhones.length > 0 ||
    filterRegDates.length > 0 ||
    filterEvalDates.length > 0 ||
    filterEvaluators.length > 0 ||
    filterGrades.length > 0 ||
    selectedLevelId !== 'all' ||
    selectedEvaluatorId !== 'all' ||
    searchQuery.trim() !== '';

  const activeMultiFiltersCount = [
    filterLevels,
    filterWilayats,
    filterGenders,
    filterNames,
    filterRequestNumbers,
    filterCivilIds,
    filterPhones,
    filterRegDates,
    filterEvalDates,
    filterEvaluators,
    filterGrades,
  ].filter(arr => arr.length > 0).length;

  const resetAllFilters = () => {
    setFilterLevels([]);
    setFilterWilayats([]);
    setFilterGenders([]);
    setFilterNames([]);
    setFilterRequestNumbers([]);
    setFilterCivilIds([]);
    setFilterPhones([]);
    setFilterRegDates([]);
    setFilterEvalDates([]);
    setFilterEvaluators([]);
    setFilterGrades([]);
    setSelectedLevelId('all');
    setSelectedEvaluatorId('all');
    setSearchQuery('');
  };

  // النتائج المصفاة حسب الفلاتر متعددة الاختيارات (تطبق على جميع التبويبات والرسوم البيانية والتصدير)
  const baseFilteredResults = React.useMemo(() => {
    return allResults.filter(r => {
      if (
        selectedLevelId !== 'all' &&
        Number(r.effectiveLevelId) !== Number(selectedLevelId)
      ) {
        return false;
      }
      if (
        filterLevels.length > 0 &&
        !filterLevels.includes(String(r.effectiveLevelId))
      ) {
        return false;
      }
      if (
        selectedEvaluatorId !== 'all' &&
        !r.evaluations.some(
          ev => Number(ev.evaluatorId) === Number(selectedEvaluatorId)
        )
      ) {
        return false;
      }
      if (
        filterEvaluators.length > 0 &&
        !r.evaluations.some(ev =>
          filterEvaluators.includes(String(ev.evaluatorId))
        )
      ) {
        return false;
      }
      if (filterWilayats.length > 0) {
        const w = (r.participant.wilayat || 'غير محدد').trim();
        if (!filterWilayats.includes(w)) return false;
      }
      if (filterGenders.length > 0) {
        const g = (r.participant.gender || 'غير محدد').trim();
        if (!filterGenders.includes(g)) return false;
      }
      if (filterNames.length > 0 && !filterNames.includes(r.participant.name.trim())) {
        return false;
      }
      if (
        filterRequestNumbers.length > 0 &&
        !filterRequestNumbers.includes((r.participant.requestNumber || '').trim())
      ) {
        return false;
      }
      if (
        filterCivilIds.length > 0 &&
        !filterCivilIds.includes((r.participant.civilId || '').trim())
      ) {
        return false;
      }
      if (
        filterPhones.length > 0 &&
        !filterPhones.includes((r.participant.phone || '').trim())
      ) {
        return false;
      }
      if (filterRegDates.length > 0) {
        const d = r.participant.registrationDate
          ? r.participant.registrationDate.split(' ')[0].trim()
          : '';
        if (!filterRegDates.includes(d)) return false;
      }
      if (filterEvalDates.length > 0) {
        const matchesEvalDate = r.evaluations.some(ev =>
          filterEvalDates.includes(formatEvaluationDateOnly(ev.timestamp))
        );
        if (!matchesEvalDate) return false;
      }
      if (
        filterGrades.length > 0 &&
        !filterGrades.includes(r.gradeInfo.label)
      ) {
        return false;
      }
      if (searchQuery.trim()) {
        const matchesAny = matchesArabicSmartSearchAny(
          [
            r.participant.name,
            r.participant.requestNumber,
            r.participant.civilId,
            r.participant.phone,
            r.participant.wilayat,
            r.participant.gender,
            r.level?.name,
            r.evaluationDateDisplay !== '-' ? r.evaluationDateDisplay : '',
          ],
          searchQuery
        );
        if (!matchesAny) return false;
      }
      return true;
    });
  }, [
    allResults,
    selectedLevelId,
    filterLevels,
    selectedEvaluatorId,
    filterEvaluators,
    filterWilayats,
    filterGenders,
    filterNames,
    filterRequestNumbers,
    filterCivilIds,
    filterPhones,
    filterRegDates,
    filterEvalDates,
    filterGrades,
    searchQuery,
  ]);

  // إحصائيات عامة للنتائج المتوفرة (حسب التصفية النشطة)
  const totalStudentsCount = baseFilteredResults.length;
  const availableResultsList = baseFilteredResults.filter(
    r => r.evaluationsCount > 0
  );
  const evaluatedStudentsCount = availableResultsList.length;
  const totalSubmissionsCount = baseFilteredResults.reduce(
    (sum, r) => sum + r.evaluationsCount,
    0
  );
  const unmemorizedStudentsCount = baseFilteredResults.filter(
    r => r.isUnmemorized
  ).length;
  const memorizedStudentsCount = baseFilteredResults.filter(
    r => r.evaluationsCount > 0 && !r.isUnmemorized
  ).length;
  const multiEvaluatedCount = baseFilteredResults.filter(
    r => r.evaluationsCount > 1
  ).length;

  const overallAverage =
    memorizedStudentsCount > 0
      ? Number(
          (
            baseFilteredResults
              .filter(r => r.averageScore !== null && !r.isUnmemorized)
              .reduce((sum, r) => sum + (r.averageScore || 0), 0) /
            memorizedStudentsCount
          ).toFixed(2)
        )
      : null;

  const topScorerResult = React.useMemo(() => {
    const valid = baseFilteredResults
      .filter(r => r.averageScore !== null && !r.isUnmemorized)
      .sort(
        (a, b) =>
          (b.percentage || 0) - (a.percentage || 0) ||
          (b.averageScore || 0) - (a.averageScore || 0)
      );
    return valid[0] || null;
  }, [baseFilteredResults]);

  // إذا لم يكن هناك أي نتائج مرصودة بعد، نعرض تلقائياً جميع المسجلين حتى لا يظهر الجدول فارغاً
  const effectiveStatusFilter =
    evalStatusFilter === 'available' && evaluatedStudentsCount === 0
      ? 'all'
      : evalStatusFilter;

  const levelOrderIndexMap = React.useMemo(() => {
    const m = new Map<number, number>();
    (comp.levels || []).forEach((lvl, idx) => {
      m.set(Number(lvl.id), idx);
    });
    return m;
  }, [comp.levels]);

  const compareScoreDesc = (
    a: (typeof allResults)[number],
    b: (typeof allResults)[number]
  ) => {
    if (a.evaluationsCount > 0 && b.evaluationsCount === 0) return -1;
    if (a.evaluationsCount === 0 && b.evaluationsCount > 0) return 1;
    if (a.isUnmemorized && !b.isUnmemorized) return 1;
    if (!a.isUnmemorized && b.isUnmemorized) return -1;
    if (a.averageScore === null && b.averageScore === null) {
      return compareArabicNames(a.participant.name, b.participant.name);
    }
    if (a.averageScore === null) return 1;
    if (b.averageScore === null) return -1;
    return (
      (b.averageScore || 0) - (a.averageScore || 0) ||
      compareArabicNames(a.participant.name, b.participant.name)
    );
  };

  const sortReportRowsByOrder = React.useCallback(
    (rows: (typeof allResults), order: ReportTableSortOrder) => {
      return [...rows].sort((a, b) => {
        if (order === 'name') {
          return compareArabicNames(a.participant.name, b.participant.name);
        }
        if (order === 'level') {
          const idxA = levelOrderIndexMap.get(Number(a.effectiveLevelId)) ?? 9999;
          const idxB = levelOrderIndexMap.get(Number(b.effectiveLevelId)) ?? 9999;
          return idxA - idxB || compareScoreDesc(a, b);
        }
        if (order === 'wilayat') {
          return (
            compareArabicNames(
              a.participant.wilayat || '',
              b.participant.wilayat || ''
            ) || compareArabicNames(a.participant.name, b.participant.name)
          );
        }
        if (order === 'request_num') {
          return (
            (a.participant.requestNumber || '').localeCompare(
              b.participant.requestNumber || '',
              'ar',
              { numeric: true }
            ) || compareArabicNames(a.participant.name, b.participant.name)
          );
        }
        if (order === 'score_asc') {
          if (a.evaluationsCount > 0 && b.evaluationsCount === 0) return -1;
          if (a.evaluationsCount === 0 && b.evaluationsCount > 0) return 1;
          if (a.isUnmemorized && !b.isUnmemorized) return -1;
          if (!a.isUnmemorized && b.isUnmemorized) return 1;
          if (a.averageScore === null && b.averageScore === null) {
            return compareArabicNames(a.participant.name, b.participant.name);
          }
          if (a.averageScore === null) return 1;
          if (b.averageScore === null) return -1;
          return (
            (a.averageScore || 0) - (b.averageScore || 0) ||
            compareArabicNames(a.participant.name, b.participant.name)
          );
        }
        return compareScoreDesc(a, b);
      });
    },
    [levelOrderIndexMap]
  );

  // فرز وتصفية النتائج مع دعم تحديد الأوائل (Top-N) داخل كل مستوى والترتيب حسب الخيار المختار
  const statusFilteredResults = React.useMemo(() => {
    return baseFilteredResults.filter(r => {
      if (effectiveStatusFilter === 'available' && r.evaluationsCount === 0) {
        return false;
      }
      if (effectiveStatusFilter === 'not_evaluated' && r.evaluationsCount > 0) {
        return false;
      }
      if (effectiveStatusFilter === 'multi_evaluated' && r.evaluationsCount < 2) {
        return false;
      }
      if (
        effectiveStatusFilter === 'memorized' &&
        (r.isUnmemorized || r.evaluationsCount === 0)
      ) {
        return false;
      }
      if (effectiveStatusFilter === 'unmemorized' && !r.isUnmemorized) {
        return false;
      }
      return true;
    });
  }, [baseFilteredResults, effectiveStatusFilter]);

  const tableLevelSections = React.useMemo(() => {
    if (tableTopNMode !== 'custom') return null;
    const limitN = Math.max(1, Math.floor(Number(tableTopNNum) || 5));
    const orderedLevels = [...(comp.levels || [])];
    const knownLvlIds = new Set(orderedLevels.map(l => Number(l.id)));
    const groupedMap = new Map<number, typeof statusFilteredResults>();

    statusFilteredResults.forEach(r => {
      const lvlId = Number(r.effectiveLevelId);
      const list = groupedMap.get(lvlId) || [];
      list.push(r);
      groupedMap.set(lvlId, list);
    });

    const sections: {
      levelId: number;
      levelName: string;
      maxScore: number;
      totalInLevel: number;
      rows: typeof statusFilteredResults;
    }[] = [];

    orderedLevels.forEach(lvl => {
      const candidates = groupedMap.get(Number(lvl.id)) || [];
      if (candidates.length === 0) return;
      const topPicked = [...candidates].sort(compareScoreDesc).slice(0, limitN);
      sections.push({
        levelId: Number(lvl.id),
        levelName: lvl.name,
        maxScore: lvl.maxScore || 100,
        totalInLevel: candidates.length,
        rows: sortReportRowsByOrder(topPicked, sortOrder),
      });
    });

    groupedMap.forEach((candidates, lvlId) => {
      if (knownLvlIds.has(lvlId) || candidates.length === 0) return;
      const topPicked = [...candidates].sort(compareScoreDesc).slice(0, limitN);
      sections.push({
        levelId: lvlId,
        levelName: candidates[0]?.level?.name || `المستوى #${lvlId}`,
        maxScore: candidates[0]?.maxScore || 100,
        totalInLevel: candidates.length,
        rows: sortReportRowsByOrder(topPicked, sortOrder),
      });
    });

    return sections;
  }, [
    tableTopNMode,
    tableTopNNum,
    comp.levels,
    statusFilteredResults,
    sortOrder,
    sortReportRowsByOrder,
  ]);

  const filteredResults = React.useMemo(() => {
    if (tableTopNMode === 'custom' && tableLevelSections) {
      return tableLevelSections.flatMap(sec => sec.rows);
    }
    return sortReportRowsByOrder(statusFilteredResults, sortOrder);
  }, [tableTopNMode, tableLevelSections, statusFilteredResults, sortOrder, sortReportRowsByOrder]);

  // نتائج تبويب "ملخص متوسطات المقيمين" (تحترم نطاق العرض + عدد الأوائل + خيار الفرز والترتيب)
  const evaluatorAverageRows = React.useMemo(() => {
    const effectiveMode =
      evalAvgFilterMode === 'available' && evaluatedStudentsCount === 0
        ? 'all'
        : evalAvgFilterMode;

    const pool = baseFilteredResults.filter(r => {
      if (effectiveMode === 'available' && r.evaluationsCount === 0) {
        return false;
      }
      if (effectiveMode === 'multi_only' && r.evaluationsCount < 2) {
        return false;
      }
      return true;
    });

    if (tableTopNMode === 'custom') {
      const limitN = Math.max(1, Math.floor(Number(tableTopNNum) || 5));
      const orderedLevels = [...(comp.levels || [])];
      const knownIds = new Set(orderedLevels.map(l => Number(l.id)));
      const grouped = new Map<number, typeof pool>();

      pool.forEach(r => {
        const lid = Number(r.effectiveLevelId);
        const arr = grouped.get(lid) || [];
        arr.push(r);
        grouped.set(lid, arr);
      });

      const out: typeof pool = [];
      orderedLevels.forEach(lvl => {
        const list = grouped.get(Number(lvl.id)) || [];
        if (list.length === 0) return;
        const picked = [...list].sort(compareScoreDesc).slice(0, limitN);
        out.push(...sortReportRowsByOrder(picked, sortOrder));
      });
      grouped.forEach((list, lid) => {
        if (knownIds.has(lid) || list.length === 0) return;
        const picked = [...list].sort(compareScoreDesc).slice(0, limitN);
        out.push(...sortReportRowsByOrder(picked, sortOrder));
      });
      return out;
    }

    return sortReportRowsByOrder(pool, sortOrder);
  }, [
    baseFilteredResults,
    evalAvgFilterMode,
    evaluatedStudentsCount,
    tableTopNMode,
    tableTopNNum,
    comp.levels,
    sortOrder,
    sortReportRowsByOrder,
  ]);

  // نتائج تبويب الرسوم البيانية التحليلية (تحترم أيضاً تحديد عدد الأوائل من كل مستوى عند تفعيله)
  const analyticsResults = React.useMemo(() => {
    if (tableTopNMode !== 'custom') {
      return sortReportRowsByOrder(baseFilteredResults, sortOrder);
    }
    const limitN = Math.max(1, Math.floor(Number(tableTopNNum) || 5));
    const orderedLevels = [...(comp.levels || [])];
    const knownIds = new Set(orderedLevels.map(l => Number(l.id)));
    const grouped = new Map<number, typeof baseFilteredResults>();

    baseFilteredResults.forEach(r => {
      const lid = Number(r.effectiveLevelId);
      const arr = grouped.get(lid) || [];
      arr.push(r);
      grouped.set(lid, arr);
    });

    const out: typeof baseFilteredResults = [];
    orderedLevels.forEach(lvl => {
      const list = grouped.get(Number(lvl.id)) || [];
      if (list.length === 0) return;
      const picked = [...list].sort(compareScoreDesc).slice(0, limitN);
      out.push(...sortReportRowsByOrder(picked, sortOrder));
    });
    grouped.forEach((list, lid) => {
      if (knownIds.has(lid) || list.length === 0) return;
      const picked = [...list].sort(compareScoreDesc).slice(0, limitN);
      out.push(...sortReportRowsByOrder(picked, sortOrder));
    });
    return out;
  }, [
    baseFilteredResults,
    tableTopNMode,
    tableTopNNum,
    comp.levels,
    sortOrder,
    sortReportRowsByOrder,
  ]);

  /**
   * تصدير التقرير الرسمي إلى PDF بسرعة فائقة وجودة عالية جداً وبخط عربي متصل وسليم 100%
   * - على الخادم المحلي/السحابي يستخدم /api/pdf المتجهي
   * - على Netlify والاستضافات الساكنة يتجاوز خطوة الخادم فوراً ويستخدم المحرك السريع المعزول
   */
  const exportToPdf = async (
    elementId: string,
    fileName: string,
    isLandscape = false
  ) => {
    const el = document.getElementById(elementId);
    if (!el || isExportingPdf) return;
    setIsExportingPdf(true);
    setPdfProgressText('');
    context?.showToast(
      'جاري تصدير التقرير الرسمي بملف PDF عالي الدقة...',
      'info'
    );

    try {
      const orientation = isLandscape ? 'landscape' : 'portrait';

      // المحاولة الأولى: التصدير المتجهي السريع عبر خادم الطباعة الرسمي (/api/pdf) فقط إن كان متوفراً
      if (await isServerPdfAvailable()) {
        const clone = el.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('.no-print').forEach(n => n.remove());
        clone.classList.remove('dark:bg-slate-900', 'dark:border-slate-800');
        clone.style.backgroundColor = '#ffffff';
        clone.style.color = '#0f172a';
        clone.style.direction = 'rtl';
        clone.style.letterSpacing = '0px';
        clone.querySelectorAll('.overflow-hidden, .overflow-x-auto').forEach(node => {
          const domEl = node as HTMLElement;
          if (domEl.querySelector('table')) {
            domEl.style.overflow = 'visible';
            domEl.style.overflowX = 'visible';
          }
        });

        await inlineAndDecodeImages(clone);
        const inlineCompiledCss = getCachedCompiledCss();

        const fullHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&family=Amiri:wght@400;700&display=swap" rel="stylesheet">
  ${inlineCompiledCss}
  <style>
    @page {
      size: A4 ${orientation};
      margin: 7mm;
    }
    *, *::before, *::after {
      box-sizing: border-box;
      letter-spacing: 0px !important;
      word-spacing: normal !important;
      font-feature-settings: "kern" 1, "liga" 1, "clig" 1, "calt" 1 !important;
      font-variant-ligatures: common-ligatures contextual !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      color: #0f172a !important;
      font-family: 'Tajawal', 'Cairo', 'Amiri', sans-serif !important;
      direction: rtl !important;
      text-align: right !important;
      width: 100% !important;
      height: auto !important;
      overflow: visible !important;
    }
    #root, body > div {
      display: block !important;
      visibility: visible !important;
      opacity: 1 !important;
      width: 100% !important;
      height: auto !important;
      overflow: visible !important;
    }
    div:has(> table), div:has(> div > table) {
      overflow: visible !important;
    }
    .no-print { display: none !important; }
    table { width: 100% !important; border-collapse: collapse !important; page-break-inside: auto; }
    thead { display: table-header-group !important; }
    tfoot { display: table-footer-group !important; page-break-inside: avoid !important; break-inside: avoid !important; }
    tr, tbody.pdf-avoid-break, .pdf-avoid-break { page-break-inside: avoid !important; break-inside: avoid !important; }
    .pdf-level-break-before { page-break-before: always !important; break-before: page !important; }
    h1, h2, h3, h4, h5 { page-break-after: avoid !important; break-after: avoid !important; }
  </style>
</head>
<body dir="rtl">
  <div id="root" style="width: 100%; padding: 4px; background: #ffffff; direction: rtl;">
    ${clone.outerHTML}
  </div>
</body>
</html>`;

        const downloaded = await tryServerPdfDownload(
          fullHtml,
          orientation,
          fileName
        );
        if (downloaded) {
          context?.showToast(
            'تم تصدير التقرير الرسمي بملف PDF عالي الدقة بنجاح!',
            'success'
          );
          return;
        }
      }

      // المحرك السريع في المتصفح (يعمل بكفاءة وسرعة فائقة على Netlify والعمل دون اتصال)
      await exportDomElementToFastPdf({
        element: el,
        fileName,
        orientation,
        renderWidthPx: isLandscape ? 1440 : 1080,
        marginMm: 6,
        onProgress: (curr, total) => {
          if (total > 1) {
            setPdfProgressText(`(${curr}/${total})`);
          }
        },
      });

      context?.showToast('تم تصدير ملف الـ PDF الرسمي المنسق بنجاح!', 'success');
    } catch (err) {
      console.error('PDF export error:', err);
      context?.showToast('جارِ فتح نافذة الطباعة الرسمية...', 'info');
      window.print();
    } finally {
      setPdfProgressText('');
      setIsExportingPdf(false);
    }
  };

  // بناء أقسام المستويات مع احترام التصفية والفرز وعدد الأوائل المحدد
  const buildComprehensiveLevelSections = React.useCallback(() => {
    const pool =
      tableTopNMode === 'custom' || hasActiveMultiFilters || effectiveStatusFilter !== 'all'
        ? statusFilteredResults
        : allResults;
    const limitN = Math.max(1, Math.floor(Number(tableTopNNum) || 5));

    return (comp.levels || [])
      .map(lvl => {
        const candidates = pool.filter(
          r => Number(r.effectiveLevelId) === Number(lvl.id)
        );
        const picked =
          tableTopNMode === 'custom'
            ? [...candidates].sort(compareScoreDesc).slice(0, limitN)
            : candidates;
        return {
          level: lvl,
          results: sortReportRowsByOrder(picked, sortOrder),
        };
      })
      .filter(sec => tableTopNMode !== 'custom' || sec.results.length > 0);
  }, [
    comp.levels,
    tableTopNMode,
    tableTopNNum,
    hasActiveMultiFilters,
    effectiveStatusFilter,
    statusFilteredResults,
    allResults,
    sortOrder,
    sortReportRowsByOrder,
  ]);

  // تصدير ملف PDF أفقي (Landscape) للجدول الشامل المدمج بنفس ترتيب أوراق الإكسل (كل مستوى/قسم في صفحات خاصة مستقلة)
  const handleExportComprehensivePdf = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    setPdfProgressText('');
    context?.showToast(
      'جاري تجهيز ملف الـ PDF الأفقي الشامل (كل قسم ومستوى في صفحات خاصة بنفس ترتيب الإكسل)...',
      'info'
    );
    try {
      const levelSectionsOverride = buildComprehensiveLevelSections();
      await exportComprehensiveWorkbookStylePdf(
        {
          comp,
          allResults,
          filteredResults,
          baseFilteredResults: analyticsResults,
          levelSectionsOverride,
          visibleColumns: visibleTableColumns,
          pageBreakMode: levelPageBreakMode,
          textAlignMode: reportTextAlignMode,
          wilayatOptions: filterOptionsMap.wilayats,
          genderOptions: filterOptionsMap.genders,
          getEvaluatorName,
          formatJuzsDisplay: formatJuzsOrSurahsDisplay,
          onProgress: msg => setPdfProgressText(msg),
        },
        `الجدول_الشامل_المدمج_${comp.name}`
      );
      context?.showToast(
        'تم تصدير ملف الـ PDF الأفقي الشامل (كل قسم في صفحات خاصة بنفس ترتيب الإكسل) بنجاح!',
        'success'
      );
    } catch (err) {
      console.error('Comprehensive PDF export error:', err);
      context?.showToast('جارِ فتح نافذة الطباعة الرسمية...', 'info');
      window.print();
    } finally {
      setPdfProgressText('');
      setIsExportingPdf(false);
    }
  };

  // تصدير ملف إكسل خاص بالجدول الشامل المدمج (بنفس ترتيب الأقسام: ورقة لكل مستوى ثم الجدول الشامل العام ثم الإحصائيات)
  const exportComprehensiveMergedExcel = () => {
    const wb = createStyledWorkbook();
    let sheetCounter = 1;

    // 1. ورقة مدمجة مستقلة لكل مستوى من مستويات المسابقة (بنفس ترتيب صفحات الـ PDF مع احترام الترتيب والأوائل)
    buildComprehensiveLevelSections().forEach(({ level: lvl, results: levelResults }, lvlIdx) => {
      const wsLvlMerged = createComprehensiveMergedSheet(levelResults, {
        compName: comp.name,
        titleBanner: `${comp.name} — الجدول الشامل المدمج لـ ${lvl.name} (${formatJuzsOrSurahsDisplay(lvl.juzsOrSurahs)})`,
        subtitleBanner: `عدد المتسابقين في المستوى: ${levelResults.length} | عدد المقاطع: ${lvl.segmentsCount} | الدرجة العظمى: ${lvl.maxScore}`,
        maxSegmentsCount: Number(lvl.segmentsCount || 3),
        visibleColumns: visibleTableColumns,
        getEvaluatorName,
        formatJuzsDisplay: formatJuzsOrSurahsDisplay,
      });

      appendStyledSheet(
        wb,
        wsLvlMerged,
        lvl.name || `المستوى ${lvlIdx + 1}`,
        sheetCounter++
      );
    });

    // 2. ورقة الجدول الشامل المدمج العام (جميع المستويات)
    const wsMasterMerged = createComprehensiveMergedSheet(filteredResults, {
      compName: comp.name,
      titleBanner: `${comp.name} — الجدول الشامل المدمج العام لجميع المتسابقين وتفاصيل التقييمات والمتوسطات`,
      subtitleBanner: `إجمالي المتسابقين: ${filteredResults.length} | كل متسابق في سجل موحد (خلايا مدمجة لبيانات المتسابق + صفوف مقسمة لكل مقيم + خلايا مدمجة للمتوسطات والدرجة النهائية)`,
      visibleColumns: visibleTableColumns,
      getEvaluatorName,
      formatJuzsDisplay: formatJuzsOrSurahsDisplay,
    });
    appendStyledSheet(
      wb,
      wsMasterMerged,
      'الجدول الشامل المدمج (الكل)',
      sheetCounter++
    );

    // 3. ورقة الإحصائيات التفصيلية للمستويات والولايات والجنس
    const summaryRows: Record<string, any>[] = [];
    (comp.levels || []).forEach(lvl => {
      const lvlItems = baseFilteredResults.filter(
        r => Number(r.effectiveLevelId) === Number(lvl.id)
      );
      const lvlEval = lvlItems.filter(
        r => r.averageScore !== null && !r.isUnmemorized
      );
      const avg =
        lvlEval.length > 0
          ? Number(
              (
                lvlEval.reduce((s, x) => s + (x.averageScore || 0), 0) /
                lvlEval.length
              ).toFixed(2)
            )
          : '-';
      summaryRows.push({
        'التصنيف الإحصائي': 'حسب مستوى المشاركة',
        الفئة: lvl.name,
        'إجمالي المسجلين': lvlItems.length,
        'تم تقييمهم (حافظون)': lvlEval.length,
        'غير حافظين': lvlItems.filter(x => x.isUnmemorized).length,
        'بانتظار التقييم': lvlItems.filter(x => x.evaluationsCount === 0).length,
        'متوسط الدرجات': avg,
      });
    });

    filterOptionsMap.wilayats.forEach(wOpt => {
      const wItems = baseFilteredResults.filter(
        r => (r.participant.wilayat || 'غير محدد').trim() === wOpt.value
      );
      const wEval = wItems.filter(
        r => r.averageScore !== null && !r.isUnmemorized
      );
      const avg =
        wEval.length > 0
          ? Number(
              (
                wEval.reduce((s, x) => s + (x.averageScore || 0), 0) /
                wEval.length
              ).toFixed(2)
            )
          : '-';
      summaryRows.push({
        'التصنيف الإحصائي': 'حسب الولاية',
        الفئة: wOpt.label,
        'إجمالي المسجلين': wItems.length,
        'تم تقييمهم (حافظون)': wEval.length,
        'غير حافظين': wItems.filter(x => x.isUnmemorized).length,
        'بانتظار التقييم': wItems.filter(x => x.evaluationsCount === 0).length,
        'متوسط الدرجات': avg,
      });
    });

    filterOptionsMap.genders.forEach(gOpt => {
      const gItems = baseFilteredResults.filter(
        r => (r.participant.gender || 'غير محدد').trim() === gOpt.value
      );
      const gEval = gItems.filter(
        r => r.averageScore !== null && !r.isUnmemorized
      );
      const avg =
        gEval.length > 0
          ? Number(
              (
                gEval.reduce((s, x) => s + (x.averageScore || 0), 0) /
                gEval.length
              ).toFixed(2)
            )
          : '-';
      summaryRows.push({
        'التصنيف الإحصائي': 'حسب الجنس',
        الفئة: gOpt.label,
        'إجمالي المسجلين': gItems.length,
        'تم تقييمهم (حافظون)': gEval.length,
        'غير حافظين': gItems.filter(x => x.isUnmemorized).length,
        'بانتظار التقييم': gItems.filter(x => x.evaluationsCount === 0).length,
        'متوسط الدرجات': avg,
      });
    });

    const wsSummary = createStyledSheetFromRows(summaryRows, {
      titleBanner: `${comp.name} — الإحصائيات التفصيلية للمستويات والولايات والجنس`,
      colWidths: [24, 28, 18, 20, 16, 18, 18],
      theme: getLevelSheetTheme(2),
    });
    appendStyledSheet(
      wb,
      wsSummary,
      'إحصائيات المستويات والولايات',
      sheetCounter++
    );

    writeStyledWorkbookFile(wb, `الجدول_الشامل_المدمج_${comp.name}.xlsx`);
    context?.showToast(
      'تم تصدير ملف الإكسل للجدول الشامل المدمج (ورقة لكل مستوى + الشامل العام + الإحصائيات) بنجاح!',
      'success'
    );
  };

  // تصدير النتائج لملف إكسل احترافي ملون ومنسق بالكامل (RTL) مع تخصيص ورقة مستقلة لكل مستوى من مستويات المسابقة
  const exportExcel = () => {
    const evaluatorsList = activeEvaluatorsList;

    const visibleExcelColsSet = new Set<ReportTableColumnKey>(
      visibleTableColumns.length > 0 ? visibleTableColumns : ALL_REPORT_TABLE_COLUMNS
    );
    const isExcelCol = (k: ReportTableColumnKey) => visibleExcelColsSet.has(k);

    const buildParticipantResultRow = (
      r: (typeof filteredResults)[number],
      evalsForColumns: CompetitionEvaluator[]
    ) => {
      const row: Record<string, any> = {};
      if (isExcelCol('rankInLevel')) {
        row['المركز في المستوى'] =
          r.rankInLevel !== null
            ? r.rankInLevel
            : r.isUnmemorized
            ? 'غير حافظ'
            : '-';
      }
      if (isExcelCol('overallRank')) {
        row['الترتيب العام'] =
          r.overallRank !== null
            ? r.overallRank
            : r.isUnmemorized
            ? 'غير حافظ'
            : '-';
      }
      if (isExcelCol('requestNumber')) {
        row['رقم الطلب'] = r.participant.requestNumber || '-';
      }
      if (isExcelCol('name')) {
        row['الاسم الكامل'] = r.participant.name;
      }
      if (isExcelCol('civilId')) {
        row['الرقم المدني'] = r.participant.civilId || '-';
      }
      if (isExcelCol('phone')) {
        row['رقم الهاتف'] = r.participant.phone || '-';
      }
      if (isExcelCol('gender')) {
        row['الجنس'] = r.participant.gender || '-';
      }
      if (isExcelCol('wilayat')) {
        row['الولاية'] = r.participant.wilayat || '-';
      }
      if (isExcelCol('level')) {
        row['مستوى المشاركة'] = r.level?.name || '';
      }
      if (isExcelCol('juzsOrSurahs')) {
        row['المقرر / الأجزاء'] = formatJuzsOrSurahsDisplay(
          r.participant.juzsOrSurahs || r.level?.juzsOrSurahs || ''
        );
      }
      if (isExcelCol('grade')) {
        row['حالة الحفظ'] = r.isUnmemorized
          ? 'غير حافظ'
          : r.evaluationsCount > 0
          ? 'حافظ'
          : 'بانتظار التقييم';
      }
      if (isExcelCol('maxScore')) {
        row['الدرجة العظمى'] = r.maxScore;
      }
      if (isExcelCol('evaluatorsCount')) {
        row['عدد المقيمين'] = r.evaluationsCount;
      }
      if (isExcelCol('evaluatorScores')) {
        evalsForColumns.forEach(evaluatorItem => {
          const evRecord = r.evaluations.find(
            e => Number(e.evaluatorId) === Number(evaluatorItem.id)
          );
          row[`تقييم: ${evaluatorItem.name}`] = evRecord
            ? evRecord.isUnmemorized
              ? 'غير حافظ (0)'
              : evRecord.totalScore
            : '-';
        });
      }
      if (isExcelCol('segmentAverages')) {
        const segCount = Math.max(1, Number(r.segmentsCount || 3));
        for (let i = 0; i < segCount; i++) {
          row[`متوسط م${i + 1}`] = r.isUnmemorized
            ? 0
            : r.segmentAverages?.[i] ?? '-';
        }
      }
      if (isExcelCol('evaluatorsCount') || isExcelCol('evaluatorScores')) {
        row['أعلى تقييم'] = r.highestEvalScore !== null ? r.highestEvalScore : '-';
        row['أدنى تقييم'] = r.lowestEvalScore !== null ? r.lowestEvalScore : '-';
        row['فارق التقييمين'] = r.evaluationsCount > 1 ? r.evalSpread : '-';
      }
      if (isExcelCol('deductions')) {
        row['إجمالي الخصم'] =
          r.totalDeductions !== null && !r.isUnmemorized ? r.totalDeductions : '-';
      }
      if (isExcelCol('averageScore')) {
        row['المتوسط بين المقيمين'] =
          r.averageScore !== null
            ? r.isUnmemorized
              ? 'غير حافظ (0)'
              : r.averageScore
            : 'لم يقيم';
      }
      if (isExcelCol('percentage')) {
        row['النسبة المئوية'] =
          r.percentage !== null && !r.isUnmemorized ? `${r.percentage}%` : '-';
      }
      if (isExcelCol('grade')) {
        row['التقدير العام'] = r.gradeInfo.label;
      }
      if (isExcelCol('evalDate')) {
        row['تاريخ التقييم'] = r.evaluationDateDisplay || '-';
      }
      if (isExcelCol('registrationDate')) {
        row['وقت وتاريخ التسجيل'] = r.participant.registrationDate || '-';
      }
      if (Object.keys(row).length === 0) {
        row['الاسم الكامل'] = r.participant.name;
      }

      return row;
    };

    const wb = createStyledWorkbook();
    let sheetCounter = 1;

    // 0. ورقة الجدول الشامل المدمج (بيانات المتسابق مدمجة + صفوف مقسمة للمقيمين + خلايا مدمجة للمتوسطات والدرجة النهائية)
    const wsComprehensiveMerged = createComprehensiveMergedSheet(filteredResults, {
      compName: comp.name,
      titleBanner: `${comp.name} — الجدول الشامل المدمج لجميع المتسابقين وتفاصيل التقييمات والمتوسطات`,
      subtitleBanner: `إجمالي المتسابقين: ${filteredResults.length} | كل متسابق في سجل موحد (خلايا مدمجة لبيانات المتسابق + صفوف مقسمة لكل مقيم + خلايا مدمجة للمتوسطات والدرجة النهائية)`,
      visibleColumns: visibleTableColumns,
      getEvaluatorName,
      formatJuzsDisplay: formatJuzsOrSurahsDisplay,
    });
    appendStyledSheet(
      wb,
      wsComprehensiveMerged,
      'الجدول الشامل المدمج',
      sheetCounter++
    );

    // 1. إنشاء ورقة مستقلة وملونة لكل مستوى من مستويات المسابقة (بحسب طلب المستخدم: بيانات كل مستوى في ورقة من ورقات أكسل)
    const levelsToExport = comp.levels || [];
    levelsToExport.forEach((lvl, lvlIdx) => {
      // جلب نتائج هذا المستوى مع احترام تحديد عدد الأوائل وطريقة الفرز والترتيب المختارة
      const lvlBase = statusFilteredResults.filter(
        r => Number(r.effectiveLevelId) === Number(lvl.id)
      );
      const lvlSortedByScore = [...lvlBase].sort(compareScoreDesc);
      const lvlPicked =
        tableTopNMode === 'custom'
          ? lvlSortedByScore.slice(
              0,
              Math.max(1, Math.floor(Number(tableTopNNum) || 5))
            )
          : lvlSortedByScore;
      const levelResults = sortReportRowsByOrder(lvlPicked, sortOrder);

      // تحديد المقيمين المسندين لهذا المستوى لعرض أعمدتهم في ورقة المستوى
      const levelEvaluators = (comp.evaluators || []).filter(ev => {
        const assignedIds = Array.isArray(ev.levelIds) ? ev.levelIds.map(Number) : [];
        const hasEvaluatedInLevel = levelResults.some(r =>
          r.evaluations.some(e => Number(e.evaluatorId) === Number(ev.id))
        );
        return (
          assignedIds.length === 0 ||
          assignedIds.includes(Number(lvl.id)) ||
          hasEvaluatedInLevel
        );
      });

      const lvlMemorizedCount = levelResults.filter(
        r => r.averageScore !== null && !r.isUnmemorized
      ).length;
      const lvlUnmemorizedCount = levelResults.filter(r => r.isUnmemorized).length;
      const lvlPendingCount = levelResults.filter(r => r.evaluationsCount === 0).length;

      const levelRows =
        levelResults.length > 0
          ? levelResults.map(r => buildParticipantResultRow(r, levelEvaluators))
          : [
              {
                'المركز في المستوى': '-',
                'الاسم الكامل': 'لا يوجد متسابقون مسجلون في هذا المستوى حالياً',
                'مستوى المشاركة': lvl.name,
                'المقرر / الأجزاء': formatJuzsOrSurahsDisplay(lvl.juzsOrSurahs),
                'حالة الحفظ': '-',
                'المتوسط بين المقيمين': '-',
                'التقدير العام': '-',
              },
            ];

      const wsLevel = createStyledSheetFromRows(levelRows, {
        titleBanner: `${comp.name} — نتائج ${lvl.name} (${formatJuzsOrSurahsDisplay(lvl.juzsOrSurahs)})`,
        subtitleBanner: `إجمالي المسجلين بالمستوى: ${levelResults.length} | الحافظون المقيمون: ${lvlMemorizedCount} | غير حافظين: ${lvlUnmemorizedCount} | بانتظار التقييم: ${lvlPendingCount} | الدرجة العظمى: ${lvl.maxScore}`,
        theme: getLevelSheetTheme(lvlIdx),
      });

      appendStyledSheet(wb, wsLevel, lvl.name || `المستوى ${lvlIdx + 1}`, sheetCounter++);
    });

    // 2. ورقة النتائج التفصيلية الشاملة (جميع المستويات معاً)
    const detailedData = filteredResults.map(r =>
      buildParticipantResultRow(r, evaluatorsList)
    );
    const wsAll = createStyledSheetFromRows(detailedData, {
      titleBanner: `${comp.name} — كشف النتائج التفصيلي الشامل (جميع المستويات)`,
      subtitleBanner: `إجمالي المتسابقين بالكشف: ${filteredResults.length} | تاريخ التصدير: ${new Date().toLocaleDateString('ar-OM')}`,
      theme: {
        bannerBg: '09152C',
        bannerFg: 'FFFFFF',
        headerBg: '065F46',
        headerFg: 'FFFFFF',
      },
    });
    appendStyledSheet(wb, wsAll, 'النتائج الشاملة للمسابقة', sheetCounter++);

    // 3. ورقة الإحصائيات التفصيلية مصنفة حسب المستوى والولاية والجنس
    const summaryRows: Record<string, any>[] = [];

    (comp.levels || []).forEach(lvl => {
      const lvlItems = baseFilteredResults.filter(
        r => Number(r.effectiveLevelId) === Number(lvl.id)
      );
      const lvlEval = lvlItems.filter(
        r => r.averageScore !== null && !r.isUnmemorized
      );
      const avg =
        lvlEval.length > 0
          ? Number(
              (
                lvlEval.reduce((s, x) => s + (x.averageScore || 0), 0) /
                lvlEval.length
              ).toFixed(2)
            )
          : '-';
      summaryRows.push({
        'التصنيف الإحصائي': 'حسب مستوى المشاركة',
        الفئة: lvl.name,
        'إجمالي المسجلين': lvlItems.length,
        'تم تقييمهم (حافظون)': lvlEval.length,
        'غير حافظين': lvlItems.filter(x => x.isUnmemorized).length,
        'بانتظار التقييم': lvlItems.filter(x => x.evaluationsCount === 0).length,
        'متوسط الدرجات': avg,
      });
    });

    filterOptionsMap.wilayats.forEach(wOpt => {
      const wItems = baseFilteredResults.filter(
        r => (r.participant.wilayat || 'غير محدد').trim() === wOpt.value
      );
      const wEval = wItems.filter(
        r => r.averageScore !== null && !r.isUnmemorized
      );
      const avg =
        wEval.length > 0
          ? Number(
              (
                wEval.reduce((s, x) => s + (x.averageScore || 0), 0) /
                wEval.length
              ).toFixed(2)
            )
          : '-';
      summaryRows.push({
        'التصنيف الإحصائي': 'حسب الولاية',
        الفئة: wOpt.label,
        'إجمالي المسجلين': wItems.length,
        'تم تقييمهم (حافظون)': wEval.length,
        'غير حافظين': wItems.filter(x => x.isUnmemorized).length,
        'بانتظار التقييم': wItems.filter(x => x.evaluationsCount === 0).length,
        'متوسط الدرجات': avg,
      });
    });

    filterOptionsMap.genders.forEach(gOpt => {
      const gItems = baseFilteredResults.filter(
        r => (r.participant.gender || 'غير محدد').trim() === gOpt.value
      );
      const gEval = gItems.filter(
        r => r.averageScore !== null && !r.isUnmemorized
      );
      const avg =
        gEval.length > 0
          ? Number(
              (
                gEval.reduce((s, x) => s + (x.averageScore || 0), 0) /
                gEval.length
              ).toFixed(2)
            )
          : '-';
      summaryRows.push({
        'التصنيف الإحصائي': 'حسب الجنس',
        الفئة: gOpt.label,
        'إجمالي المسجلين': gItems.length,
        'تم تقييمهم (حافظون)': gEval.length,
        'غير حافظين': gItems.filter(x => x.isUnmemorized).length,
        'بانتظار التقييم': gItems.filter(x => x.evaluationsCount === 0).length,
        'متوسط الدرجات': avg,
      });
    });

    const wsSummary = createStyledSheetFromRows(summaryRows, {
      titleBanner: `${comp.name} — الإحصائيات التفصيلية للمستويات والولايات والجنس`,
      colWidths: [24, 28, 18, 20, 16, 18, 18],
      theme: getLevelSheetTheme(2),
    });
    appendStyledSheet(wb, wsSummary, 'إحصائيات المستويات والولايات', sheetCounter++);

    // 4. ورقة بيانات المشاركين مطابقة لترتيب القالب الرسمي (8 أعمدة)
    const templateFormatRows = baseFilteredResults.map(r => ({
      'رقم الطلب': r.participant.requestNumber || '',
      'الاسم الكامل': r.participant.name || '',
      'الرقم المدني': r.participant.civilId || '',
      'رقم الهاتف': r.participant.phone || '',
      الجنس: r.participant.gender || '',
      الولاية: r.participant.wilayat || '',
      'مستوى المشاركة': r.level?.name || '',
      'وقت وتاريخ التسجيل': r.participant.registrationDate || '',
    }));

    const wsTemplate = createStyledSheetFromRows(templateFormatRows, {
      titleBanner: `${comp.name} — بيانات المشاركين حسب القالب الرسمي`,
      colWidths: [15, 30, 18, 16, 12, 18, 26, 22],
      theme: getLevelSheetTheme(3),
    });
    appendStyledSheet(wb, wsTemplate, 'بيانات المشاركين حسب القالب', sheetCounter++);

    writeStyledWorkbookFile(wb, `تقرير_نتائج_ومستويات_${comp.name}.xlsx`);
    context?.showToast(
      `تم تصدير ملف الإكسل الملون والمنسق بنجاح (الجدول الشامل المدمج + ورقة خاصة لكل مستوى + الإحصائيات)!`,
      'success'
    );
  };

  // حذف تقييم فردي مع تأكيد فعلي في قاعدة البيانات السحابية ومنع عودته مجدداً
  const handleDeleteEvaluation = async (evaluationId: string) => {
    if (!onUpdate || isDeletingEvals) return;
    const targetEval = (comp.evaluations || []).find(
      ev => String(ev.id) === String(evaluationId)
    );
    setIsDeletingEvals(true);
    setDeleteConfirmEvalId(null);
    try {
      const isCloudFirebaseMode =
        Boolean(context?.firebaseConfig) && !context?.firebaseConfig?.isAutoCloud;

      if (isCloudFirebaseMode) {
        const res = await deleteCompetitionEvaluationsInCloud({
          compId: comp.id,
          mode: 'single',
          evaluationId,
          targetPairs: targetEval
            ? [
                {
                  evaluatorId: Number(targetEval.evaluatorId),
                  participantId: Number(targetEval.participantId),
                  id: targetEval.id,
                  round: getEvalRound(targetEval),
                },
              ]
            : undefined,
        });
        if (!res.ok) {
          context?.showToast(
            res.error || 'تعذر حذف التقييم من قاعدة البيانات السحابية، يرجى المحاولة مرة أخرى.',
            'error'
          );
          return;
        }
        context?.setCompetitionsLocally(res.competitions);
      } else {
        const updatedEvals = (comp.evaluations || []).filter(
          ev => String(ev.id) !== String(evaluationId)
        );
        const targetPId = targetEval?.participantId;
        let updatedParticipants = comp.participants || [];
        if (targetPId) {
          const remainingForPart = updatedEvals.filter(
            e => Number(e.participantId) === Number(targetPId)
          );
          const stillUnmemorized =
            remainingForPart.length > 0 && remainingForPart.every(e => e.isUnmemorized);
          updatedParticipants = updatedParticipants.map(p =>
            Number(p.id) === Number(targetPId)
              ? { ...p, isUnmemorized: stillUnmemorized }
              : p
          );
        }
        onUpdate({
          ...comp,
          evaluations: updatedEvals,
          participants: updatedParticipants,
        });
      }

      setSelectedEvalIds(prev => {
        const copy = new Set(prev);
        copy.delete(String(evaluationId));
        return copy;
      });
      context?.showToast('تم حذف التقييم نهائياً وتأكيد الحفظ في قاعدة البيانات', 'success');
    } finally {
      setIsDeletingEvals(false);
    }
  };

  // حذف جميع التقييمات في المسابقة بالكامل مع تسجيل طابع التصفير لمنع عودتها من أي جهاز آخر
  const handleDeleteAllEvaluations = async () => {
    if (!onUpdate || isDeletingEvals) return;
    const totalCount = (comp.evaluations || []).length;
    setIsDeletingEvals(true);
    setShowDeleteAllEvalsModal(false);
    try {
      const isCloudFirebaseMode =
        Boolean(context?.firebaseConfig) && !context?.firebaseConfig?.isAutoCloud;

      if (isCloudFirebaseMode) {
        const res = await deleteCompetitionEvaluationsInCloud({
          compId: comp.id,
          mode: 'all',
        });
        if (!res.ok) {
          context?.showToast(
            res.error || 'تعذر حذف التقييمات من قاعدة البيانات السحابية، يرجى المحاولة مرة أخرى.',
            'error'
          );
          return;
        }
        context?.setCompetitionsLocally(res.competitions);
      } else {
        const updatedParticipants = (comp.participants || []).map(p => ({
          ...p,
          isUnmemorized: false,
        }));
        onUpdate({
          ...comp,
          evaluations: [],
          participants: updatedParticipants,
          evaluationsResetAt: Date.now(),
          deletedEvalTombstones: {},
        });
      }

      setSelectedEvalIds(new Set());
      setShowManageEvalsModal(false);
      context?.showToast(
        `تم حذف جميع التقييمات (${totalCount} تقييم) نهائياً وتأكيد الحفظ في قاعدة البيانات`,
        'success'
      );
    } finally {
      setIsDeletingEvals(false);
    }
  };

  // حذف التقييمات المحددة فقط مع تأكيد فعلي في قاعدة البيانات
  const handleDeleteSelectedEvaluations = async () => {
    if (!onUpdate || selectedEvalIds.size === 0 || isDeletingEvals) return;
    const idsToDelete: string[] = Array.from(selectedEvalIds).map(id => String(id));
    const countToDelete = idsToDelete.length;
    const targetEvals = (comp.evaluations || []).filter(ev =>
      selectedEvalIds.has(String(ev.id))
    );
    setIsDeletingEvals(true);
    setShowDeleteSelectedEvalsModal(false);
    try {
      const isCloudFirebaseMode =
        Boolean(context?.firebaseConfig) && !context?.firebaseConfig?.isAutoCloud;

      if (isCloudFirebaseMode) {
        const res = await deleteCompetitionEvaluationsInCloud({
          compId: comp.id,
          mode: 'selected',
          evaluationIds: idsToDelete,
          targetPairs: targetEvals.map(ev => ({
            evaluatorId: Number(ev.evaluatorId),
            participantId: Number(ev.participantId),
            id: ev.id,
            round: getEvalRound(ev),
          })),
        });
        if (!res.ok) {
          context?.showToast(
            res.error || 'تعذر حذف التقييمات المحددة من قاعدة البيانات السحابية، يرجى المحاولة مرة أخرى.',
            'error'
          );
          return;
        }
        context?.setCompetitionsLocally(res.competitions);
      } else {
        const updatedEvals = (comp.evaluations || []).filter(
          ev => !selectedEvalIds.has(String(ev.id))
        );
        const affectedParticipantIds = new Set(
          targetEvals.map(ev => Number(ev.participantId))
        );
        const updatedParticipants = (comp.participants || []).map(p => {
          if (affectedParticipantIds.has(Number(p.id))) {
            const remaining = updatedEvals.filter(
              e => Number(e.participantId) === Number(p.id)
            );
            const stillUnmemorized =
              remaining.length > 0 && remaining.every(e => e.isUnmemorized);
            return { ...p, isUnmemorized: stillUnmemorized };
          }
          return p;
        });

        onUpdate({
          ...comp,
          evaluations: updatedEvals,
          participants: updatedParticipants,
        });
      }

      setSelectedEvalIds(new Set());
      context?.showToast(
        `تم حذف التقييمات المحددة (${countToDelete} تقييم) نهائياً وتأكيد الحفظ في قاعدة البيانات`,
        'success'
      );
    } finally {
      setIsDeletingEvals(false);
    }
  };

  // حذف كافة تقييمات متسابق محدد وإعادته لحالة بانتظار التقييم مع تأكيد سحابي
  const handleDeleteParticipantEvaluations = async (pId: number) => {
    if (!onUpdate || isDeletingEvals) return;
    const partEvals = (comp.evaluations || []).filter(
      ev => Number(ev.participantId) === Number(pId)
    );
    setIsDeletingEvals(true);
    setDeleteConfirmParticipantId(null);
    try {
      const isCloudFirebaseMode =
        Boolean(context?.firebaseConfig) && !context?.firebaseConfig?.isAutoCloud;

      if (isCloudFirebaseMode) {
        const res = await deleteCompetitionEvaluationsInCloud({
          compId: comp.id,
          mode: 'participant',
          participantId: Number(pId),
          targetPairs: partEvals.map(ev => ({
            evaluatorId: Number(ev.evaluatorId),
            participantId: Number(ev.participantId),
            id: ev.id,
            round: getEvalRound(ev),
          })),
        });
        if (!res.ok) {
          context?.showToast(
            res.error || 'تعذر حذف تقييمات المتسابق من قاعدة البيانات السحابية، يرجى المحاولة مرة أخرى.',
            'error'
          );
          return;
        }
        context?.setCompetitionsLocally(res.competitions);
      } else {
        const updatedEvals = (comp.evaluations || []).filter(
          ev => Number(ev.participantId) !== Number(pId)
        );
        const updatedParticipants = (comp.participants || []).map(p =>
          Number(p.id) === Number(pId) ? { ...p, isUnmemorized: false } : p
        );
        onUpdate({
          ...comp,
          evaluations: updatedEvals,
          participants: updatedParticipants,
        });
      }

      setSelectedEvalIds(prev => {
        const copy = new Set(prev);
        partEvals.forEach(ev => copy.delete(String(ev.id)));
        return copy;
      });
      context?.showToast(
        'تم حذف تقييمات المتسابق نهائياً وتأكيد الحفظ في قاعدة البيانات وإعادته لحالة «بانتظار التقييم»',
        'success'
      );
    } finally {
      setIsDeletingEvals(false);
    }
  };

  // استبعاد غير الحافظين
  const handleExcludeUnmemorizedConfirm = () => {
    if (!onUpdate || !excludeParticipantTarget) return;

    if (excludeParticipantTarget === 'all') {
      const unmemorizedIds = new Set(
        allResults
          .filter(r => r.isUnmemorized)
          .map(r => Number(r.participant.id))
      );
      onUpdate({
        ...comp,
        participants: (comp.participants || []).filter(
          p => !unmemorizedIds.has(Number(p.id))
        ),
        evaluations: (comp.evaluations || []).filter(
          e => !unmemorizedIds.has(Number(e.participantId))
        ),
      });
      context?.showToast(
        `تم استبعاد جميع المتسابقين غير الحافظين (${unmemorizedIds.size}) بنجاح!`,
        'success'
      );
    } else {
      const pId = Number(excludeParticipantTarget.id);
      onUpdate({
        ...comp,
        participants: (comp.participants || []).filter(
          p => Number(p.id) !== pId
        ),
        evaluations: (comp.evaluations || []).filter(
          e => Number(e.participantId) !== pId
        ),
      });
      context?.showToast(
        `تم استبعاد المتسابق "${excludeParticipantTarget.name}" بنجاح!`,
        'success'
      );
    }
    setExcludeParticipantTarget(null);
  };

  const detailResult =
    detailParticipantId !== null
      ? allResults.find(
          r => Number(r.participant.id) === Number(detailParticipantId)
        )
      : null;

  const certCandidates = React.useMemo(() => {
    const pool =
      availableResultsList.length > 0 ? availableResultsList : baseFilteredResults;
    if (tableTopNMode === 'custom') {
      const limitN = Math.max(1, Math.floor(Number(tableTopNNum) || 5));
      const orderedLevels = [...(comp.levels || [])];
      const knownIds = new Set(orderedLevels.map(l => Number(l.id)));
      const grouped = new Map<number, typeof pool>();

      pool.forEach(r => {
        const lid = Number(r.effectiveLevelId);
        const arr = grouped.get(lid) || [];
        arr.push(r);
        grouped.set(lid, arr);
      });

      const out: typeof pool = [];
      orderedLevels.forEach(lvl => {
        const list = grouped.get(Number(lvl.id)) || [];
        if (list.length === 0) return;
        const picked = [...list].sort(compareScoreDesc).slice(0, limitN);
        out.push(...sortReportRowsByOrder(picked, sortOrder));
      });
      grouped.forEach((list, lid) => {
        if (knownIds.has(lid) || list.length === 0) return;
        const picked = [...list].sort(compareScoreDesc).slice(0, limitN);
        out.push(...sortReportRowsByOrder(picked, sortOrder));
      });
      return out;
    }
    return sortReportRowsByOrder(pool, sortOrder);
  }, [
    availableResultsList,
    baseFilteredResults,
    tableTopNMode,
    tableTopNNum,
    comp.levels,
    sortOrder,
    sortReportRowsByOrder,
  ]);

  const certParticipant =
    selectedParticipantForCert !== null
      ? allResults.find(
          r => Number(r.participant.id) === Number(selectedParticipantForCert)
        ) || certCandidates[0]
      : certCandidates[0];

  const reportHeaderStats = [
    {
      label: 'النتائج المتوفرة',
      value: `${evaluatedStudentsCount} من ${totalStudentsCount}`,
    },
    {
      label: 'الحافظون المتقنون',
      value: memorizedStudentsCount,
    },
    {
      label: 'المتوسط العام',
      value: overallAverage !== null ? `${overallAverage}` : '-',
    },
  ];

  return (
    <div
      className="space-y-5"
      dir="rtl"
      style={{
        letterSpacing: '0px',
        wordSpacing: 'normal',
        fontFamily: "'Tajawal', 'Cairo', 'Amiri', sans-serif",
      }}
    >
      {/* شريط التصفية حسب الجولة (التصفية الأولى / التصفية الثانية) */}
      <div className="p-2.5 sm:p-3 rounded-2xl bg-white dark:bg-slate-900 border-2 border-[#09152C]/15 dark:border-slate-700 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 no-print">
        <div className="flex items-center gap-2">
          <span className="w-8 h-8 rounded-xl bg-[#09152C] text-amber-300 flex items-center justify-center shrink-0">
            <Trophy size={16} />
          </span>
          <div>
            <h4 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white leading-tight">
              عرض تقارير التقييم حسب التصفية
            </h4>
            <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              المعروض حالياً:{' '}
              <strong className="text-emerald-700 dark:text-amber-300">
                {reportRound === 2 ? 'التصفية الثانية (النهائيات)' : 'التصفية الأولى'}
              </strong>
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-1.5 sm:flex sm:items-center">
          <button
            type="button"
            onClick={() => {
              setReportRound(1);
              setSelectedEvalIds(new Set());
            }}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-black border-2 transition cursor-pointer inline-flex items-center justify-center gap-1.5 ${
              reportRound === 1
                ? 'bg-[#09152C] text-amber-300 border-amber-400 shadow-sm'
                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
            }`}
          >
            <span>التصفية الأولى</span>
            <span className="px-1.5 py-0.5 rounded-md bg-white/15 text-[10px] tabular-nums">
              {round1TotalCount}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setReportRound(2);
              setSelectedEvalIds(new Set());
            }}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-black border-2 transition cursor-pointer inline-flex items-center justify-center gap-1.5 ${
              reportRound === 2
                ? 'bg-emerald-700 text-white border-emerald-500 shadow-sm'
                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
            }`}
          >
            <span>التصفية الثانية</span>
            <span className="px-1.5 py-0.5 rounded-md bg-black/10 dark:bg-white/15 text-[10px] tabular-nums">
              {round2TotalCount}
            </span>
          </button>
        </div>
      </div>

      {/* شريط إحصائيات النتائج المتوفرة السريع أعلى صفحة التقارير */}
      <div className="grid grid-cols-1 min-[360px]:grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-3 no-print">
        <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-br from-[#09152C] to-[#163363] text-white border border-amber-400/40 shadow-sm flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-bold text-amber-200 leading-snug">
              المتسابقون المُقيّمون
            </span>
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-amber-400/20 border border-amber-300/30 flex items-center justify-center text-amber-300 shrink-0">
              <FileCheck size={17} />
            </div>
          </div>
          <div className="min-w-0">
            <span className="text-xl sm:text-2xl font-black text-amber-300 block tabular-nums leading-tight">
              {evaluatedStudentsCount}{' '}
              <span className="text-xs font-bold text-blue-100">
                / {totalStudentsCount}
              </span>
            </span>
            <span className="text-[10.5px] sm:text-[11px] font-bold text-blue-100/90 mt-1 block tabular-nums leading-snug">
              {totalSubmissionsCount} استمارة تقييم
              {multiEvaluatedCount > 0
                ? ` (${multiEvaluatedCount} قيّمهم أكثر من مقيّم)`
                : ''}
            </span>
          </div>
        </div>

        <div className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-slate-800 border-2 border-emerald-200 dark:border-slate-700 shadow-2xs flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-bold text-slate-500 dark:text-slate-400 leading-snug">
              الحافظون المتقنون
            </span>
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-emerald-100 dark:bg-slate-700 flex items-center justify-center text-emerald-800 dark:text-amber-300 shrink-0">
              <Trophy size={17} />
            </div>
          </div>
          <div className="min-w-0">
            <span className="text-xl sm:text-2xl font-black text-emerald-900 dark:text-white block tabular-nums leading-tight">
              {memorizedStudentsCount}
            </span>
            <span className="text-[10.5px] font-bold text-slate-400 dark:text-slate-500 mt-1 block leading-snug">
              من إجمالي المتسابقين المُقيّمين
            </span>
          </div>
        </div>

        <div className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-slate-800 border-2 border-amber-200 dark:border-slate-700 shadow-2xs flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-bold text-slate-500 dark:text-slate-400 leading-snug">
              أعلى نتيجة متوفرة
            </span>
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-amber-100 dark:bg-slate-700 flex items-center justify-center text-amber-700 dark:text-amber-300 shrink-0">
              <Medal size={17} />
            </div>
          </div>
          <div className="min-w-0">
            {topScorerResult ? (
              <>
                <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 tabular-nums leading-tight">
                  <span className="text-lg sm:text-xl font-black text-amber-700 dark:text-amber-300">
                    {topScorerResult.percentage}%
                  </span>
                  <span className="text-xs sm:text-sm font-black text-amber-800/80 dark:text-amber-200/90">
                    ({topScorerResult.averageScore})
                  </span>
                </div>
                <span className="text-[11px] sm:text-xs font-extrabold text-slate-700 dark:text-slate-200 mt-1 block leading-snug break-words">
                  {topScorerResult.participant.name}
                </span>
              </>
            ) : (
              <span className="text-base sm:text-lg font-black text-amber-700 dark:text-amber-300 block">
                بانتظار الرصد
              </span>
            )}
          </div>
        </div>

        <div className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-slate-800 border-2 border-sky-200 dark:border-slate-700 shadow-2xs flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] sm:text-xs font-bold text-slate-500 dark:text-slate-400 leading-snug">
              المتوسط العام بين المقيمين
            </span>
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-sky-100 dark:bg-slate-700 flex items-center justify-center text-sky-700 dark:text-sky-300 shrink-0">
              <BarChart3 size={17} />
            </div>
          </div>
          <div className="min-w-0">
            <span className="text-xl sm:text-2xl font-black text-sky-900 dark:text-sky-300 block tabular-nums leading-tight">
              {overallAverage !== null ? overallAverage : '-'}
            </span>
            <span className="text-[10.5px] font-bold text-slate-400 dark:text-slate-500 mt-1 block leading-snug">
              معدل الدرجات المعتمد
            </span>
          </div>
        </div>
      </div>

      {/* شريط اختيار نوع التقرير المطلوب وأزرار التصدير الاحترافية */}
      <div className="space-y-3 bg-slate-100/90 dark:bg-slate-800/90 p-2.5 sm:p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 no-print">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 w-full">
          <button
            type="button"
            onClick={() => setReportSubTab('rankings')}
            className={`min-h-[48px] px-2.5 py-2 rounded-xl font-black text-[11px] sm:text-xs flex items-center justify-center gap-1.5 text-center leading-tight transition cursor-pointer border ${
              reportSubTab === 'rankings'
                ? 'bg-[#09152C] text-amber-300 shadow-md border-amber-400/70'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/70'
            }`}
          >
            <Trophy size={15} className="text-amber-400 shrink-0" />
            <span>تقرير النتائج والأوائل</span>
          </button>

          <button
            type="button"
            onClick={() => setReportSubTab('comprehensive_merged')}
            className={`min-h-[48px] px-2.5 py-2 rounded-xl font-black text-[11px] sm:text-xs flex items-center justify-center gap-1.5 text-center leading-tight transition cursor-pointer border ${
              reportSubTab === 'comprehensive_merged'
                ? 'bg-[#09152C] text-amber-300 shadow-md border-amber-400/70'
                : 'bg-amber-50/90 dark:bg-slate-900 text-[#09152C] dark:text-amber-300 border-amber-300/80 dark:border-amber-500/40 hover:bg-amber-100/80 dark:hover:bg-slate-700/70'
            }`}
          >
            <FileSpreadsheet size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>الجدول الشامل المدمج</span>
          </button>

          <button
            type="button"
            onClick={() => setReportSubTab('evaluator_averages')}
            className={`min-h-[48px] px-2.5 py-2 rounded-xl font-black text-[11px] sm:text-xs flex items-center justify-center gap-1.5 text-center leading-tight transition cursor-pointer border ${
              reportSubTab === 'evaluator_averages'
                ? 'bg-[#09152C] text-amber-300 shadow-md border-amber-400/70'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/70'
            }`}
          >
            <UserCheck size={15} className="text-amber-500 shrink-0" />
            <span>ملخص متوسطات المقيمين</span>
          </button>

          <button
            type="button"
            onClick={() => setReportSubTab('table')}
            className={`min-h-[48px] px-2.5 py-2 rounded-xl font-black text-[11px] sm:text-xs flex items-center justify-center gap-1.5 text-center leading-tight transition cursor-pointer border ${
              reportSubTab === 'table'
                ? 'bg-[#09152C] text-amber-300 shadow-md border-amber-400/70'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/70'
            }`}
          >
            <FileText size={15} className="text-amber-500 shrink-0" />
            <span>كشف الدرجات والفرز</span>
          </button>

          <button
            type="button"
            onClick={() => setReportSubTab('analytics')}
            className={`min-h-[48px] px-2.5 py-2 rounded-xl font-black text-[11px] sm:text-xs flex items-center justify-center gap-1.5 text-center leading-tight transition cursor-pointer border ${
              reportSubTab === 'analytics'
                ? 'bg-[#09152C] text-amber-300 shadow-md border-amber-400/70'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/70'
            }`}
          >
            <BarChart3 size={15} className="text-amber-500 shrink-0" />
            <span>الرسوم البيانية التحليلية</span>
          </button>

          <button
            type="button"
            onClick={() => setReportSubTab('certificate')}
            className={`min-h-[48px] px-2.5 py-2 rounded-xl font-black text-[11px] sm:text-xs flex items-center justify-center gap-1.5 text-center leading-tight transition cursor-pointer border ${
              reportSubTab === 'certificate'
                ? 'bg-[#09152C] text-amber-300 shadow-md border-amber-400/70'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/70'
            }`}
          >
            <Medal size={15} className="text-amber-500 shrink-0" />
            <span>بطاقات التقييم الرسمية</span>
          </button>
        </div>

        {/* فاصل واضح بين التبويبات وأدوات التصدير والمزامنة */}
        <div className="pt-2.5 border-t border-slate-200/90 dark:border-slate-700/90 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
          {/* مجموعة التصدير والطباعة: شبكة متناظرة 2×2 على الهاتف وصف أنيق على الحاسوب */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2 w-full xl:w-auto">
            <button
              type="button"
              onClick={() => {
                setTopModalPresetSource('default');
                setShowTopPerformersExportModal(true);
              }}
              className="min-h-[44px] sm:min-h-[40px] px-3 py-2 rounded-xl bg-gradient-to-l from-[#09152C] to-[#163363] hover:opacity-95 text-amber-300 border border-amber-400/60 font-black text-[11.5px] sm:text-xs flex items-center justify-center gap-1.5 text-center leading-tight transition cursor-pointer shadow-sm"
              title="تحديد عدد الأوائل من كل مستوى، ترتيبهم حسب الدرجة أو أبجدياً، وتحديد الأعمدة للتصدير بـ Excel أو PDF"
            >
              <Crown size={15} className="shrink-0" />
              <span>تصدير الأوائل المخصص</span>
            </button>

            <button
              type="button"
              onClick={
                reportSubTab === 'comprehensive_merged'
                  ? exportComprehensiveMergedExcel
                  : exportExcel
              }
              className="min-h-[44px] sm:min-h-[40px] px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-[11.5px] sm:text-xs flex items-center justify-center gap-1.5 text-center leading-tight transition cursor-pointer shadow-sm"
            >
              <FileSpreadsheet size={15} className="shrink-0" />
              <span>
                {reportSubTab === 'comprehensive_merged'
                  ? 'الجدول المدمج Excel'
                  : 'تصدير Excel الشامل'}
              </span>
            </button>

            <button
              type="button"
              disabled={isExportingPdf}
              onClick={() => {
                const preferLandscapePdf =
                  visibleTableColumns.length > 5 ||
                  visibleTableColumns.includes('segmentAverages') ||
                  visibleTableColumns.includes('evaluatorScores');
                if (reportSubTab === 'rankings') {
                  exportToPdf(
                    'official-report-rankings-container',
                    `تقرير_نتائج_وأوائل_${comp.name}`,
                    preferLandscapePdf
                  );
                } else if (reportSubTab === 'comprehensive_merged') {
                  handleExportComprehensivePdf();
                } else if (reportSubTab === 'evaluator_averages') {
                  exportToPdf(
                    'official-report-evaluator-avg-container',
                    `ملخص_متوسطات_المقيمين_${comp.name}`,
                    preferLandscapePdf
                  );
                } else if (reportSubTab === 'analytics') {
                  exportToPdf(
                    'official-report-analytics-container',
                    `تقرير_تحليلي_${comp.name}`,
                    true
                  );
                } else if (reportSubTab === 'certificate') {
                  exportToPdf(
                    'official-report-cert-container',
                    `بطاقة_نتيجة_${certParticipant?.participant.name || 'المتسابق'}`
                  );
                } else {
                  exportToPdf(
                    'official-report-table-container',
                    `كشف_درجات_${comp.name}`,
                    preferLandscapePdf
                  );
                }
              }}
              className="min-h-[44px] sm:min-h-[40px] px-3 py-2 rounded-xl bg-gradient-to-l from-amber-600 to-amber-500 hover:from-amber-700 hover:to-amber-600 text-white font-black text-[11.5px] sm:text-xs flex items-center justify-center gap-1.5 text-center leading-tight transition cursor-pointer shadow-sm disabled:opacity-60"
            >
              <Download size={15} className="shrink-0" />
              <span>
                {isExportingPdf ? (
                  `جارٍ التجهيز... ${pdfProgressText}`.trim()
                ) : reportSubTab === 'comprehensive_merged' ? (
                  <>
                    <span className="sm:hidden">الجدول الشامل PDF</span>
                    <span className="hidden sm:inline">تصدير الجدول الشامل PDF (أفقي لكل قسم)</span>
                  </>
                ) : (
                  <>
                    <span className="sm:hidden">تصدير التقرير PDF</span>
                    <span className="hidden sm:inline">تصدير التقرير PDF بجودة عالية</span>
                  </>
                )}
              </span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[44px] sm:min-h-[40px] px-3 py-2 rounded-xl bg-white hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-600 font-black text-[11.5px] sm:text-xs flex items-center justify-center gap-1.5 transition cursor-pointer shadow-2xs"
            >
              <Printer size={15} className="shrink-0" />
              <span>طباعة مباشرة</span>
            </button>
          </div>

          {/* مجموعة إدارة التقييمات: أزرار متناظرة العرض على الهاتف والحاسوب */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2 w-full xl:w-auto">
            <button
              type="button"
              onClick={() => setShowManageEvalsModal(true)}
              className={`${
                (comp.evaluations || []).length > 0 ? '' : 'col-span-2 sm:col-span-1'
              } min-h-[44px] sm:min-h-[40px] px-3 py-2 rounded-xl bg-white hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 font-black text-[11.5px] sm:text-xs flex items-center justify-center gap-1.5 transition cursor-pointer shadow-2xs`}
              title="إدارة وحذف التقييمات المسجلة"
            >
              <Sliders size={14} className="shrink-0" />
              <span className="sm:hidden truncate">إدارة التقييمات</span>
              <span className="hidden sm:inline">إدارة وحذف التقييمات</span>
              <span className="px-1.5 py-0.5 rounded-full bg-[#09152C] text-amber-300 text-[10px] font-black tabular-nums shrink-0">
                {(comp.evaluations || []).length}
              </span>
            </button>

            {(comp.evaluations || []).length > 0 && (
              <button
                type="button"
                onClick={() => setShowDeleteAllEvalsModal(true)}
                className="min-h-[44px] sm:min-h-[40px] px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 font-black text-[11.5px] sm:text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                title="حذف جميع تقييمات المسابقة"
              >
                <Trash2 size={14} className="shrink-0" />
                <span>حذف التقييمات كلها</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* شريط الإجراءات السريعة عند تحديد تقييمات معينة */}
      {selectedEvalIds.size > 0 && (
        <div className="sticky top-2 z-30 p-3 sm:p-4 rounded-2xl bg-[#09152C] text-white border-2 border-amber-400 shadow-xl flex flex-wrap items-center justify-between gap-3 animate-in fade-in slide-in-from-top-2 no-print">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-amber-400 text-[#09152C] flex items-center justify-center font-black text-sm shrink-0">
              {selectedEvalIds.size}
            </span>
            <div>
              <span className="font-black text-xs sm:text-sm text-amber-300">
                تم تحديد {selectedEvalIds.size} تقييم
              </span>
              <p className="text-[11px] text-slate-300">
                يمكنك حذف التقييمات المحددة فقط أو إلغاء التحديد
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowDeleteSelectedEvalsModal(true)}
              className="min-h-[38px] px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 active:scale-95 text-white font-black text-xs sm:text-sm flex items-center gap-1.5 shadow-md transition cursor-pointer"
            >
              <Trash2 size={16} />
              <span>حذف التقييمات المحددة فقط ({selectedEvalIds.size})</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedEvalIds(new Set())}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs transition cursor-pointer"
            >
              إلغاء التحديد
            </button>
          </div>
        </div>
      )}

      {/* شريط أدوات التصفية المتقدمة متعددة الاختيارات (حسب حقول ملف الإكسل الـ 8 + المقيم + التقدير) */}
      <div className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#09152C]/15 dark:border-slate-800 shadow-sm space-y-3 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[#09152C] text-amber-300 flex items-center justify-center shrink-0">
              <Filter size={16} />
            </span>
            <div className="min-w-0">
              <h4 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white leading-snug">
                أدوات التصفية الشاملة حسب الحقول
              </h4>
              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 leading-snug">
                اختيار متعدد مع بحث فوري • عدم التحديد يعرض «الكل» تلقائياً وتنعكس التصفية على جميع التقارير
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="min-h-[38px] px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-slate-800 border border-amber-200 dark:border-slate-700 text-xs font-black text-[#09152C] dark:text-amber-300 tabular-nums inline-flex items-center">
              المطابق للتصفية: {baseFilteredResults.length} من {allResults.length}
            </span>

            <button
              type="button"
              onClick={() => setShowMobileReportFilters(prev => !prev)}
              aria-expanded={showMobileReportFilters}
              className="sm:hidden min-h-[42px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer tabular-nums transition"
            >
              <Sliders size={14} />
              <span>
                {showMobileReportFilters
                  ? 'إخفاء أزرار التصفية'
                  : activeMultiFiltersCount > 0
                  ? `عرض الفلاتر (${activeMultiFiltersCount} نشط)`
                  : 'عرض أزرار التصفية'}
              </span>
            </button>

            {hasActiveMultiFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="min-h-[42px] sm:min-h-[38px] px-3.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-950 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70 text-xs font-black inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <X size={14} />
                <span>إعادة تعيين الكل</span>
              </button>
            )}
          </div>
        </div>

        {/* صف القوائم المنسدلة متعددة الاختيارات مع خانة البحث داخل كل زر تصفية */}
        <div
          className={`${
            showMobileReportFilters ? 'grid' : 'hidden sm:grid'
          } grid-cols-1 min-[380px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5`}
        >
          <MultiSelectFilterDropdown
            label="مستوى المشاركة"
            options={filterOptionsMap.levels}
            selectedValues={filterLevels}
            onChange={setFilterLevels}
            placeholder="ابحث عن مستوى..."
          />
          <MultiSelectFilterDropdown
            label="الولاية"
            options={filterOptionsMap.wilayats}
            selectedValues={filterWilayats}
            onChange={setFilterWilayats}
            placeholder="ابحث عن ولاية..."
          />
          <MultiSelectFilterDropdown
            label="الجنس"
            options={filterOptionsMap.genders}
            selectedValues={filterGenders}
            onChange={setFilterGenders}
            placeholder="ابحث عن الجنس..."
          />
          <MultiSelectFilterDropdown
            label="التقدير العام"
            options={filterOptionsMap.grades}
            selectedValues={filterGrades}
            onChange={setFilterGrades}
            placeholder="ابحث عن تقدير..."
          />
          <MultiSelectFilterDropdown
            label="المقيم المعتمد"
            options={filterOptionsMap.evaluators}
            selectedValues={filterEvaluators}
            onChange={setFilterEvaluators}
            placeholder="ابحث باسم المقيم..."
          />
          <MultiSelectFilterDropdown
            label="رقم الطلب"
            options={filterOptionsMap.requestNumbers}
            selectedValues={filterRequestNumbers}
            onChange={setFilterRequestNumbers}
            placeholder="ابحث برقم الطلب..."
          />
          <MultiSelectFilterDropdown
            label="الاسم الكامل"
            options={filterOptionsMap.names}
            selectedValues={filterNames}
            onChange={setFilterNames}
            placeholder="ابحث باسم المتسابق..."
          />
          <MultiSelectFilterDropdown
            label="الرقم المدني"
            options={filterOptionsMap.civilIds}
            selectedValues={filterCivilIds}
            onChange={setFilterCivilIds}
            placeholder="ابحث بالرقم المدني..."
          />
          <MultiSelectFilterDropdown
            label="رقم الهاتف"
            options={filterOptionsMap.phones}
            selectedValues={filterPhones}
            onChange={setFilterPhones}
            placeholder="ابحث برقم الهاتف..."
          />
          <MultiSelectFilterDropdown
            label="تاريخ التسجيل"
            options={filterOptionsMap.regDates}
            selectedValues={filterRegDates}
            onChange={setFilterRegDates}
            placeholder="ابحث بتاريخ التسجيل..."
          />
          <MultiSelectFilterDropdown
            label="تاريخ التقييم"
            options={filterOptionsMap.evalDates}
            selectedValues={filterEvalDates}
            onChange={setFilterEvalDates}
            placeholder="ابحث بتاريخ التقييم..."
          />
        </div>
      </div>

      {/* شريط الفرز والترتيب وتحديد الأعمدة وعدد الأوائل وفصل المستويات والبحث السريع (مشترك ومتاح في جميع أنواع التقارير) */}
      <div className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#09152C]/15 dark:border-slate-800 shadow-sm space-y-3 no-print">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-black text-slate-600 dark:text-slate-300 mb-1.5">
              بحث سريع (بالاسم، الطلب، المدني، الهاتف، الولاية)
            </label>
            <div className="relative">
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="اكتب للبحث السريع..."
                className="w-full min-h-[46px] sm:min-h-[42px] pr-9 pl-3 border-2 border-slate-300 dark:border-slate-600 rounded-xl bg-white dark:bg-slate-900 text-base sm:text-xs font-bold focus:outline-none focus:border-emerald-600"
              />
              <Search
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                size={16}
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-black text-slate-600 dark:text-slate-300 mb-1.5">
              طريقة الفرز والترتيب (يطبق على جميع التقارير)
            </label>
            <TableSortDropdown value={sortOrder} onChange={setSortOrder} />
          </div>

          <div className="md:col-span-2 lg:col-span-1">
            <label className="block text-[11px] font-black text-slate-600 dark:text-slate-300 mb-1.5">
              تحديد الأعمدة الظاهرة (يطبق على جميع التقارير)
            </label>
            <TableColumnSelector
              visibleColumns={visibleTableColumns}
              onChange={setVisibleTableColumns}
              onMinimumWarning={() =>
                context?.showToast(
                  'تم إخفاء جميع الأعمدة — اختر الأعمدة المطلوب عرضها',
                  'info'
                )
              }
            />
          </div>
        </div>

        {/* شريط تحديد عدد الأسماء (الأوائل) الظاهرة في كل مستوى — متوفر لجميع التقارير */}
        <div className="p-3 rounded-2xl bg-amber-50/75 dark:bg-slate-800/70 border border-amber-300/80 dark:border-slate-700 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 text-xs font-black text-[#09152C] dark:text-amber-300">
              <Crown
                size={16}
                className="text-amber-600 dark:text-amber-300 shrink-0"
              />
              <span>عرض عدد الأوائل من كل مستوى:</span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTableTopNMode('all')}
                className={`min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-black border transition cursor-pointer ${
                  tableTopNMode === 'all'
                    ? 'bg-[#09152C] text-amber-300 border-amber-400 shadow-2xs'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-amber-400'
                }`}
              >
                جميع الأسماء
              </button>
              {[3, 5, 10, 15].map(n => {
                const active = tableTopNMode === 'custom' && tableTopNNum === n;
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => {
                      setTableTopNMode('custom');
                      setTableTopNNum(n);
                    }}
                    className={`min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-black border tabular-nums transition cursor-pointer ${
                      active
                        ? 'bg-[#09152C] text-amber-300 border-amber-400 shadow-2xs'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-amber-400'
                    }`}
                  >
                    أول {n}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-black text-slate-600 dark:text-slate-300">
                عدد مخصص:
              </span>
              <button
                type="button"
                aria-label="إنقاص عدد الأوائل"
                onClick={() => {
                  setTableTopNMode('custom');
                  setTableTopNNum(prev => Math.max(1, prev - 1));
                }}
                className="min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
              >
                <Minus size={14} />
              </button>
              <input
                type="number"
                min={1}
                max={500}
                value={tableTopNMode === 'all' ? '' : tableTopNNum}
                placeholder="الكل"
                onChange={e => {
                  const val = parseInt(e.target.value, 10);
                  if (!Number.isNaN(val) && val >= 1) {
                    setTableTopNMode('custom');
                    setTableTopNNum(Math.min(500, val));
                  } else if (e.target.value === '') {
                    setTableTopNMode('all');
                  }
                }}
                className="w-16 min-h-[40px] sm:min-h-[36px] text-center rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-black tabular-nums text-slate-900 dark:text-white"
              />
              <button
                type="button"
                aria-label="زيادة عدد الأوائل"
                onClick={() => {
                  setTableTopNMode('custom');
                  setTableTopNNum(prev => Math.min(500, prev + 1));
                }}
                className="min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
              >
                <Plus size={14} />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setTopModalPresetSource('table');
                setShowTopPerformersExportModal(true);
              }}
              className="min-h-[40px] sm:min-h-[36px] px-3.5 py-1.5 rounded-xl bg-gradient-to-l from-[#09152C] to-[#163363] hover:opacity-95 text-amber-300 border border-amber-400/60 font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
            >
              <Crown size={14} className="shrink-0" />
              <span>تصدير الأوائل (Excel / PDF)</span>
            </button>
          </div>
        </div>

        {/* خيار فصل المستويات في صفحات مستقلة مع الترويسة بداية كل مستوى */}
        <div className="p-3 rounded-2xl bg-slate-50/90 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-xs font-black text-[#09152C] dark:text-amber-300">
            <FileText size={15} className="text-emerald-700 dark:text-amber-300 shrink-0" />
            <span>فصل صفحات المستويات وإظهار الترويسة (PDF والطباعة):</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full lg:w-auto">
            <button
              type="button"
              onClick={() => setLevelPageBreakMode('separate_per_level')}
              className={`min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-black border text-center transition cursor-pointer flex items-center justify-center gap-1.5 ${
                levelPageBreakMode === 'separate_per_level'
                  ? 'bg-[#09152C] text-amber-300 border-amber-400 shadow-2xs'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-amber-400'
              }`}
            >
              <span>كل مستوى في صفحة مستقلة + الترويسة (افتراضي)</span>
            </button>
            <button
              type="button"
              onClick={() => setLevelPageBreakMode('fit_multiple')}
              className={`min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-black border text-center transition cursor-pointer flex items-center justify-center gap-1.5 ${
                levelPageBreakMode === 'fit_multiple'
                  ? 'bg-[#09152C] text-amber-300 border-amber-400 shadow-2xs'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-amber-400'
              }`}
            >
              <span>عرض أكثر من مستوى بالصفحة إذا اتسعت</span>
            </button>
          </div>
        </div>

        {/* خيار محاذاة النصوص والأسماء داخل الأعمدة (يطبق على جميع التقارير) */}
        <ReportTextAlignSelector
          value={reportTextAlignMode}
          onChange={handleReportTextAlignChange}
          label="محاذاة النصوص والأسماء داخل الأعمدة (يطبق على جميع التقارير):"
        />

        {tableTopNMode === 'custom' && (
          <div className="px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] sm:text-xs font-black text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              يُعرض الآن في التقرير المحدد أعلى {tableTopNNum} متسابقين من كل مستوى (مرتبين حسب الخيار المختار).
            </span>
            <button
              type="button"
              onClick={() => setTableTopNMode('all')}
              className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-amber-300 text-[11px] font-black cursor-pointer hover:bg-emerald-100 transition"
            >
              إلغاء تحديد العدد وعرض الكل
            </button>
          </div>
        )}
      </div>

      {/* ================ 1. تبويب تقرير النتائج المتوفرة وترتيب الأوائل ================ */}
      {reportSubTab === 'rankings' && (() => {
        const visSetRank = new Set<ReportTableColumnKey>(visibleTableColumns);
        const hasWideRankCol =
          visSetRank.has('segmentAverages') ||
          visSetRank.has('evaluatorScores') ||
          visSetRank.has('juzsOrSurahs');
        const rankColsActiveCount = (
          [
            'rankInLevel',
            'requestNumber',
            'name',
            'civilId',
            'phone',
            'wilayat',
            'gender',
            'juzsOrSurahs',
            'evalDate',
            'maxScore',
            'deductions',
            'averageScore',
            'percentage',
            'grade',
          ] as ReportTableColumnKey[]
        ).filter(k => visSetRank.has(k)).length;
        const isRankCompact = !hasWideRankCol && rankColsActiveCount <= 4;
        const rankWrapperClass =
          hasWideRankCol || rankColsActiveCount >= 6
            ? 'w-full'
            : rankColsActiveCount <= 2
            ? 'w-full max-w-[600px] mx-auto'
            : rankColsActiveCount <= 4
            ? 'w-full max-w-2xl mx-auto'
            : 'w-full max-w-4xl mx-auto';
        const isNarrowRankPodium = !hasWideRankCol && rankColsActiveCount <= 2;

        return (
        <div
          id="official-report-rankings-container"
          dir="rtl"
          style={{
            letterSpacing: '0px',
            fontFamily: "'Tajawal', 'Cairo', 'Amiri', sans-serif",
          }}
          className="bg-white dark:bg-slate-900 p-4 sm:p-7 rounded-3xl border-2 border-amber-300/80 dark:border-slate-800 shadow-xl space-y-6 print:border-none print:p-0 print:shadow-none"
        >
          {/* الديباجة الرسمية ونص الموسم */}
          <div className={rankWrapperClass}>
            <OfficialReportHeader
              compact={isRankCompact}
              seasonText={comp.seasonText}
              compName={comp.name}
              reportTitle="التقرير الرسمي للنتائج المتوفرة وترتيب الأوائل"
              reportSubtitle="بيان رسمي بنتائج المتسابقين المرصودة وتفصيل درجات المقاطع ومراكز التفوق المعتمدة"
              metaStats={reportHeaderStats}
            />
          </div>

          {/* شريط التحكم في المستوى وإظهار النتائج المتوفرة (لا يظهر في الطباعة) */}
          <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3 bg-slate-50 dark:bg-slate-800/70 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 no-print">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-black text-slate-700 dark:text-slate-200">
                نطاق العرض في التقرير:
              </span>
              <button
                type="button"
                onClick={() => setShowOnlyAvailableInRankings(true)}
                className={`min-h-[44px] sm:min-h-[38px] px-3.5 py-1.5 rounded-xl font-black text-xs tabular-nums transition cursor-pointer flex items-center gap-1.5 ${
                  showOnlyAvailableInRankings
                    ? 'bg-[#09152C] text-amber-300 shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700'
                }`}
              >
                <Check size={14} />
                <span>النتائج المتوفرة المرصودة ({evaluatedStudentsCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setShowOnlyAvailableInRankings(false)}
                className={`min-h-[44px] sm:min-h-[38px] px-3.5 py-1.5 rounded-xl font-black text-xs tabular-nums transition cursor-pointer flex items-center gap-1.5 ${
                  !showOnlyAvailableInRankings
                    ? 'bg-[#09152C] text-amber-300 shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700'
                }`}
              >
                <Users size={14} />
                <span>جميع المسجلين بالمستويات ({totalStudentsCount})</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setTopModalPresetSource('default');
                  setShowTopPerformersExportModal(true);
                }}
                className="min-h-[44px] sm:min-h-[38px] px-3.5 py-1.5 rounded-xl bg-gradient-to-l from-[#09152C] to-[#163363] hover:opacity-95 text-amber-300 border border-amber-400/60 font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
              >
                <Crown size={14} className="shrink-0" />
                <span>تصدير الأوائل المخصص (Excel / PDF)</span>
              </button>
              <button
                type="button"
                onClick={exportExcel}
                className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet size={14} />
                <span>تصدير Excel</span>
              </button>
              <button
                type="button"
                disabled={isExportingPdf}
                onClick={() =>
                  exportToPdf(
                    'official-report-rankings-container',
                    `تقرير_نتائج_وأوائل_${comp.name}`,
                    visibleTableColumns.length > 5 ||
                      visibleTableColumns.includes('segmentAverages') ||
                      visibleTableColumns.includes('evaluatorScores')
                  )
                }
                className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 rounded-xl bg-[#09152C] hover:bg-[#163363] text-amber-300 font-black text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Download size={14} />
                <span>تصدير PDF</span>
              </button>
            </div>
          </div>

          {/* أولاً: ملخص النتائج المتوفرة حسب كل مستوى (منصة التتويج + جدول المستوى ذي الحقول المتعددة) */}
          <div className={`${rankWrapperClass} space-y-7`}>
            {(() => {
              const targetLevels = (comp.levels || []).filter(l => {
                if (
                  selectedLevelId !== 'all' &&
                  Number(l.id) !== Number(selectedLevelId)
                ) {
                  return false;
                }
                if (
                  filterLevels.length > 0 &&
                  !filterLevels.includes(String(l.id))
                ) {
                  return false;
                }
                return true;
              });

              const levelsWithEvaluations = targetLevels.filter(lvl =>
                baseFilteredResults.some(
                  r =>
                    Number(r.effectiveLevelId) === Number(lvl.id) &&
                    r.evaluationsCount > 0
                )
              );

              const levelsToRender =
                showOnlyAvailableInRankings && levelsWithEvaluations.length > 0
                  ? levelsWithEvaluations
                  : targetLevels;

              if (levelsToRender.length === 0) {
                return (
                  <div className="p-8 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-center space-y-2">
                    <p className="text-sm font-black text-slate-700 dark:text-slate-200">
                      لا يوجد متسابقون مطابقون للتصفية الحالية في هذا المستوى
                    </p>
                  </div>
                );
              }

              if (visibleTableColumns.length === 0) {
                return (
                  <div className="p-8 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 text-center space-y-3">
                    <p className="text-sm font-black text-slate-700 dark:text-slate-200">
                      تم إخفاء جميع الأعمدة حالياً — اضغط على «إظهار الكل» أو اختر الأعمدة المطلوبة من زر تحديد الأعمدة أعلاه
                    </p>
                    <button
                      type="button"
                      onClick={() => setVisibleTableColumns([...ALL_REPORT_TABLE_COLUMNS])}
                      className="min-h-[42px] px-5 py-2 rounded-xl bg-[#09152C] text-amber-300 font-black text-xs cursor-pointer shadow-xs"
                    >
                      إظهار كافة الأعمدة ({ALL_REPORT_TABLE_COLUMNS.length})
                    </button>
                  </div>
                );
              }

              const visibleSet = new Set<ReportTableColumnKey>(visibleTableColumns);
              const isCol = (k: ReportTableColumnKey) => visibleSet.has(k);
              const gParticipantCount = (
                [
                  'requestNumber',
                  'name',
                  'civilId',
                  'phone',
                  'wilayat',
                  'gender',
                  'juzsOrSurahs',
                ] as ReportTableColumnKey[]
              ).filter(isCol).length;
              const gSummaryCount = (
                [
                  'maxScore',
                  'deductions',
                  'averageScore',
                  'percentage',
                  'grade',
                ] as ReportTableColumnKey[]
              ).filter(isCol).length;

              return levelsToRender.map((lvl, lvlIdx) => {
                const levelSegmentsCount = Math.max(
                  1,
                  Number(lvl.segmentsCount || 5)
                );
                const levelAllParticipants = baseFilteredResults.filter(
                  r => Number(r.effectiveLevelId) === Number(lvl.id)
                );
                const levelAvailableResults = levelAllParticipants
                  .filter(r => r.evaluationsCount > 0)
                  .sort((a, b) => {
                    if (a.isUnmemorized && !b.isUnmemorized) return 1;
                    if (!a.isUnmemorized && b.isUnmemorized) return -1;
                    return (b.averageScore || 0) - (a.averageScore || 0);
                  });

                const levelWinners = levelAvailableResults.filter(
                  r => r.averageScore !== null && !r.isUnmemorized
                );

                const rowsPool =
                  showOnlyAvailableInRankings && levelAvailableResults.length > 0
                    ? levelAvailableResults
                    : levelAllParticipants;

                const rowsSortedByScore = [...rowsPool].sort(compareScoreDesc);
                const rowsPicked =
                  tableTopNMode === 'custom'
                    ? rowsSortedByScore.slice(
                        0,
                        Math.max(1, Math.floor(Number(tableTopNNum) || 5))
                      )
                    : rowsSortedByScore;
                const rowsToShow = sortReportRowsByOrder(rowsPicked, sortOrder);

                const gEvalCount =
                  (isCol('segmentAverages') ? levelSegmentsCount : 0) +
                  (isCol('evaluatorScores') ? 1 : 0) +
                  (isCol('evalDate') ? 1 : 0);
                const footerPrefixColSpan =
                  (isCol('rankInLevel') ? 1 : 0) + gParticipantCount + gEvalCount;

                const avgLevelScore =
                  levelWinners.length > 0
                    ? Number(
                        (
                          levelWinners.reduce(
                            (sum, r) => sum + (r.averageScore || 0),
                            0
                          ) / levelWinners.length
                        ).toFixed(2)
                      )
                    : null;

                const avgLevelPercent =
                  levelWinners.length > 0
                    ? Number(
                        (
                          levelWinners.reduce(
                            (sum, r) => sum + (r.percentage || 0),
                            0
                          ) / levelWinners.length
                        ).toFixed(1)
                      )
                    : null;

                const shouldStartNewPage =
                  levelPageBreakMode === 'separate_per_level' && lvlIdx > 0;

                return (
                  <div
                    key={lvl.id}
                    data-pdf-page-break={shouldStartNewPage ? 'before' : undefined}
                    className={
                      shouldStartNewPage
                        ? 'pdf-level-break-before space-y-5 pt-2'
                        : 'space-y-5'
                    }
                  >
                    {shouldStartNewPage && (
                      <OfficialReportHeader
                        compact={isRankCompact}
                        seasonText={comp.seasonText}
                        compName={comp.name}
                        reportTitle={`التقرير الرسمي للنتائج وترتيب الأوائل — ${lvl.name}`}
                        reportSubtitle={`بيان رسمي بنتائج المتسابقين المرصودة وتفصيل درجات المقاطع ومراكز التفوق المعتمدة لـ ${lvl.name}`}
                        metaStats={[
                          { label: 'المستوى', value: lvl.name },
                          {
                            label: 'النتائج المتوفرة',
                            value: `${levelAvailableResults.length} من ${levelAllParticipants.length}`,
                          },
                          {
                            label: 'متوسط المستوى',
                            value:
                              avgLevelScore !== null
                                ? `${avgLevelScore} (${avgLevelPercent}%)`
                                : '-',
                          },
                        ]}
                      />
                    )}
                    <div className="rounded-3xl overflow-hidden border-2 border-[#163363]/30 dark:border-slate-700 bg-white dark:bg-slate-800/60 shadow-md">
                      {/* رأس بطاقة المستوى الرسمي */}
                      <div className="bg-gradient-to-l from-[#09152C] via-[#163363] to-[#09152C] text-white px-4 py-3.5 sm:px-6 sm:py-4 flex flex-wrap items-center justify-between gap-3 border-b-2 border-amber-400">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center text-amber-300 shrink-0">
                            <Medal size={20} />
                          </div>
                          <div>
                            <h4 className="font-black text-base sm:text-lg text-amber-300">
                              {lvl.name}
                            </h4>
                            <p className="text-[11px] sm:text-xs font-bold text-blue-100/90">
                              المقرر المعتمد: {lvl.juzsOrSurahs} • عدد المقاطع:{' '}
                              {levelSegmentsCount} • الدرجة العظمى: {lvl.maxScore}{' '}
                              درجة
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-3 py-1 rounded-xl bg-white/10 border border-white/20 text-xs font-black text-amber-200">
                            النتائج المتوفرة: {levelAvailableResults.length} من{' '}
                            {levelAllParticipants.length}
                          </span>
                          {avgLevelScore !== null && (
                            <span className="px-3 py-1 rounded-xl bg-amber-400 text-[#09152C] text-xs font-black">
                              متوسط المستوى: {avgLevelScore} / {lvl.maxScore} (
                              {avgLevelPercent}%)
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="p-4 sm:p-5 space-y-5">
                        {/* منصة تتويج المراكز الثلاثة الأولى في المستوى (إن توفرت نتائج) */}
                        {levelWinners.length > 0 && (
                          <div>
                            <div className="flex items-center gap-2 mb-3">
                              <Trophy size={16} className="text-amber-500" />
                              <h5 className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200">
                                لوحة شرف المراكز الأولى في {lvl.name}
                              </h5>
                            </div>
                            <div
                              className={`grid grid-cols-1 ${
                                isNarrowRankPodium ? '' : 'md:grid-cols-3'
                              } gap-3.5`}
                            >
                              {levelWinners.slice(0, 3).map((w, wIdx) => {
                                const cardStyles =
                                  wIdx === 0
                                    ? 'bg-gradient-to-br from-amber-50 via-amber-100/70 to-amber-50 border-amber-400 text-slate-900 shadow-sm'
                                    : wIdx === 1
                                    ? 'bg-gradient-to-br from-slate-50 via-slate-100 to-white border-slate-300 text-slate-900'
                                    : 'bg-gradient-to-br from-orange-50/70 via-amber-50/50 to-white border-amber-700/40 text-slate-900';

                                const rankBadgeStyles =
                                  wIdx === 0
                                    ? 'bg-[#09152C] text-amber-300 border border-amber-400'
                                    : wIdx === 1
                                    ? 'bg-slate-700 text-white'
                                    : 'bg-amber-800 text-amber-100';

                                const medalTitle =
                                  wIdx === 0
                                    ? 'المركز الأول 🥇'
                                    : wIdx === 1
                                    ? 'المركز الثاني 🥈'
                                    : 'المركز الثالث 🥉';

                                return (
                                  <div
                                    key={w.participant.id}
                                    className={`p-4 rounded-2xl border-2 ${cardStyles} flex flex-col justify-between space-y-3`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span
                                        className={`px-3 py-1 rounded-xl font-black text-xs ${rankBadgeStyles}`}
                                      >
                                        {medalTitle}
                                      </span>
                                      <span
                                        className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-black ${w.gradeInfo.badgeClass}`}
                                      >
                                        {w.gradeInfo.label}
                                      </span>
                                    </div>

                                    <div>
                                      <div className="font-black text-base sm:text-lg text-[#09152C]">
                                        {w.participant.name}
                                      </div>
                                      <div className="flex flex-wrap gap-1.5 mt-1 text-[11px] font-bold text-slate-600">
                                        {w.participant.wilayat && (
                                          <span className="px-2 py-0.5 rounded-md bg-white/80 border border-slate-200">
                                            الولاية: {w.participant.wilayat}
                                          </span>
                                        )}
                                        {w.participant.gender && (
                                          <span className="px-2 py-0.5 rounded-md bg-white/80 border border-slate-200">
                                            {w.participant.gender}
                                          </span>
                                        )}
                                        {w.participant.requestNumber && (
                                          <span className="px-2 py-0.5 rounded-md bg-white/80 border border-slate-200">
                                            طلب #{w.participant.requestNumber}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-xs font-bold text-slate-600 mt-1">
                                        المقرر:{' '}
                                        {w.participant.juzsOrSurahs ||
                                          lvl.juzsOrSurahs}
                                      </div>
                                    </div>

                                    <div className="pt-2.5 border-t border-amber-900/15 flex items-center justify-between">
                                      <div>
                                        <span className="text-[11px] font-bold text-slate-500 block">
                                          المتوسط النهائي
                                        </span>
                                        <span className="text-sm sm:text-base font-black text-[#09152C]">
                                          {w.averageScore} من {w.maxScore}
                                        </span>
                                      </div>
                                      <div className="text-left">
                                        <span className="text-[11px] font-bold text-slate-500 block">
                                          النسبة المئوية
                                        </span>
                                        <span className="text-base sm:text-lg font-black text-amber-700">
                                          {w.percentage}%
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* جدول المستوى الرسمي ذو الحقول والعناوين المتعددة */}
                        {rowsToShow.length > 0 ? (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <h5 className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                                <FileText size={15} className="text-emerald-700" />
                                <span>
                                  جدول النتائج الرسمي التفصيلي - {lvl.name} (
                                  {tableTopNMode === 'custom'
                                    ? `أوائل ${rowsToShow.length} من أصل ${rowsPool.length} متسابق`
                                    : `${rowsToShow.length} متسابق`}
                                  )
                                </span>
                              </h5>
                            </div>

                            {(() => {
                              const rankingsTotalCols =
                                (isCol('rankInLevel') ? 1 : 0) +
                                gParticipantCount +
                                gEvalCount +
                                gSummaryCount;
                              const isCompactRankCols =
                                rankingsTotalCols <= 4 && !hasWideRankCol;
                              const rankBlockWidths =
                                reportTextAlignMode === 'center_right'
                                  ? {
                                      name: measureTextBlockWidthPx(
                                        rowsToShow.map(x => x.participant.name),
                                        { fontSizePx: 14, isBold: true, maxWidthPx: 460 }
                                      ),
                                      juzsOrSurahs: measureTextBlockWidthPx(
                                        rowsToShow.map(
                                          x => x.participant.juzsOrSurahs || lvl.juzsOrSurahs
                                        ),
                                        { fontSizePx: 12, isBold: true, maxWidthPx: 320 }
                                      ),
                                    }
                                  : undefined;

                              const renderRankingsTable = (
                                rowsSlice: typeof rowsToShow,
                                includeFooter = true
                              ) => (
                              <table
                                className={`w-full text-right ${
                                  isCompactRankCols ? 'text-xs sm:text-sm' : 'text-xs'
                                } border-collapse`}
                              >
                                <thead>
                                  {/* الصف الأول من عناوين الحقول المجمعة */}
                                  <tr className="bg-[#09152C] text-amber-300 font-black border-b border-amber-400/50 text-[11px] sm:text-xs">
                                    {isCol('rankInLevel') && (
                                      <th
                                        rowSpan={2}
                                        className="p-2.5 w-16 text-center border-l border-white/15 bg-[#071022]"
                                      >
                                        المركز
                                      </th>
                                    )}
                                    {gParticipantCount > 0 && (
                                      <th
                                        colSpan={gParticipantCount}
                                        className="p-2 text-center border-l border-white/15"
                                      >
                                        بيانات المتسابق والمقرر القرآني
                                      </th>
                                    )}
                                    {gEvalCount > 0 && (
                                      <th
                                        colSpan={gEvalCount}
                                        className="p-2 text-center border-l border-white/15 bg-[#12264A]"
                                      >
                                        تفصيل درجات المقاطع ورصد المقيمين
                                      </th>
                                    )}
                                    {gSummaryCount > 0 && (
                                      <th
                                        colSpan={gSummaryCount}
                                        className="p-2 text-center bg-[#09152C]"
                                      >
                                        خلاصة النتيجة النهائية والتقدير العام
                                      </th>
                                    )}
                                  </tr>
                                  {/* الصف الثاني من عناوين الحقول التفصيلية */}
                                  <tr className="bg-[#163363] text-white font-black border-b-2 border-amber-400 text-[11px]">
                                    {isCol('requestNumber') && (
                                      <th className="p-2 text-center border-l border-white/15 w-20">
                                        رقم الطلب
                                      </th>
                                    )}
                                    {isCol('name') && (
                                      <th
                                        className={`p-2.5 border-l border-white/15 ${
                                          isCompactRankCols ? '' : 'min-w-[145px]'
                                        } ${textColAlignClass}`}
                                      >
                                        الاسم الكامل
                                      </th>
                                    )}
                                    {isCol('civilId') && (
                                      <th className="p-2 text-center border-l border-white/15 w-24 whitespace-nowrap">
                                        الرقم المدني
                                      </th>
                                    )}
                                    {isCol('phone') && (
                                      <th className="p-2 text-center border-l border-white/15 w-24 whitespace-nowrap">
                                        رقم الهاتف
                                      </th>
                                    )}
                                    {isCol('wilayat') && (
                                      <th className="p-2 text-center border-l border-white/15 w-20">
                                        الولاية
                                      </th>
                                    )}
                                    {isCol('gender') && (
                                      <th className="p-2 text-center border-l border-white/15 w-16">
                                        الجنس
                                      </th>
                                    )}
                                    {isCol('juzsOrSurahs') && (
                                      <th className={`p-2.5 border-l border-white/15 min-w-[100px] ${textColAlignClass}`}>
                                        المقرر / الأجزاء
                                      </th>
                                    )}
                                    {isCol('segmentAverages') &&
                                      Array.from(
                                        { length: levelSegmentsCount },
                                        (_, sIdx) => (
                                          <th
                                            key={sIdx}
                                            className="p-2 text-center border-l border-white/15 w-12 bg-[#1D3F7A]"
                                          >
                                            م{sIdx + 1}
                                          </th>
                                        )
                                      )}
                                    {isCol('evaluatorScores') && (
                                      <th className={`p-2.5 border-l border-white/15 min-w-[155px] bg-[#1D3F7A] ${textColAlignClass}`}>
                                        درجات المقيمين
                                      </th>
                                    )}
                                    {isCol('evalDate') && (
                                      <th className="p-2 text-center border-l border-white/15 w-24 bg-[#1D3F7A] whitespace-nowrap">
                                        تاريخ التقييم
                                      </th>
                                    )}
                                    {isCol('maxScore') && (
                                      <th className="p-2 text-center border-l border-white/15 w-16">
                                        العظمى
                                      </th>
                                    )}
                                    {isCol('deductions') && (
                                      <th className="p-2 text-center border-l border-white/15 w-16">
                                        الخصم
                                      </th>
                                    )}
                                    {isCol('averageScore') && (
                                      <th className="p-2.5 text-center border-l border-white/15 w-24 bg-amber-500/20 text-amber-200">
                                        المتوسط النهائي
                                      </th>
                                    )}
                                    {isCol('percentage') && (
                                      <th className="p-2 text-center border-l border-white/15 w-20">
                                        النسبة
                                      </th>
                                    )}
                                    {isCol('grade') && (
                                      <th className="p-2 text-center w-32">
                                        التقدير العام
                                      </th>
                                    )}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-bold">
                                  {rowsSlice.map((w, rIdx) => {
                                    const isTop3 =
                                      w.rankInLevel !== null && w.rankInLevel <= 3;
                                    return (
                                      <tr
                                        key={w.participant.id}
                                        className={
                                          isTop3
                                            ? 'bg-amber-50/45 dark:bg-amber-950/15'
                                            : rIdx % 2 === 1
                                            ? 'bg-slate-50/80 dark:bg-slate-800/30'
                                            : 'bg-white dark:bg-slate-900'
                                        }
                                      >
                                        {isCol('rankInLevel') && (
                                          <td className="p-2.5 text-center font-black border-l border-slate-200 dark:border-slate-800">
                                            {w.isUnmemorized ? (
                                              <span className="px-2 py-0.5 rounded-lg bg-red-100 text-red-700 text-[10px]">
                                                غير حافظ
                                              </span>
                                            ) : w.rankInLevel !== null ? (
                                              <span
                                                className={`inline-flex items-center justify-center min-w-[32px] px-2 py-0.5 rounded-xl text-xs font-black ${
                                                  w.rankInLevel === 1
                                                    ? 'bg-amber-400 text-[#09152C] shadow-2xs'
                                                    : w.rankInLevel === 2
                                                    ? 'bg-slate-300 text-slate-900'
                                                    : w.rankInLevel === 3
                                                    ? 'bg-amber-700 text-white'
                                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200'
                                                }`}
                                              >
                                                {w.rankInLevel === 1
                                                  ? 'الأول 🥇'
                                                  : w.rankInLevel === 2
                                                  ? 'الثاني 🥈'
                                                  : w.rankInLevel === 3
                                                  ? 'الثالث 🥉'
                                                  : w.rankInLevel}
                                              </span>
                                            ) : (
                                              <span className="text-slate-400">-</span>
                                            )}
                                          </td>
                                        )}

                                        {isCol('requestNumber') && (
                                          <td className="p-2 text-center font-mono text-[11px] text-slate-600 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800">
                                            {w.participant.requestNumber || '-'}
                                          </td>
                                        )}

                                        {isCol('name') && (
                                          <td
                                            className={`p-2.5 font-black text-slate-900 dark:text-white text-xs sm:text-sm border-l border-slate-200 dark:border-slate-800 ${textColAlignClass}`}
                                          >
                                            <AlignedTextCell
                                              mode={reportTextAlignMode}
                                              blockWidthPx={rankBlockWidths?.name}
                                            >
                                              {w.participant.name}
                                            </AlignedTextCell>
                                          </td>
                                        )}

                                        {isCol('civilId') && (
                                          <td className="p-2 text-center font-mono text-[11px] text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                                            <span dir="ltr" className="tabular-nums">
                                              {w.participant.civilId || '-'}
                                            </span>
                                          </td>
                                        )}

                                        {isCol('phone') && (
                                          <td className="p-2 text-center font-mono text-[11px] text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                                            <span dir="ltr" className="tabular-nums">
                                              {w.participant.phone || '-'}
                                            </span>
                                          </td>
                                        )}

                                        {isCol('wilayat') && (
                                          <td className="p-2 text-center text-xs text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800">
                                            {w.participant.wilayat || '-'}
                                          </td>
                                        )}

                                        {isCol('gender') && (
                                          <td className="p-2 text-center text-xs text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800">
                                            {w.participant.gender || '-'}
                                          </td>
                                        )}

                                        {isCol('juzsOrSurahs') && (
                                          <td className={`p-2.5 text-xs text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800 ${textColAlignClass}`}>
                                            <AlignedTextCell
                                              mode={reportTextAlignMode}
                                              blockWidthPx={rankBlockWidths?.juzsOrSurahs}
                                            >
                                              {w.participant.juzsOrSurahs ||
                                                lvl.juzsOrSurahs}
                                            </AlignedTextCell>
                                          </td>
                                        )}

                                        {/* أعمدة درجات المقاطع م1 .. مN */}
                                        {isCol('segmentAverages') &&
                                          Array.from(
                                            { length: levelSegmentsCount },
                                            (_, sIdx) => {
                                              const segVal =
                                                w.segmentAverages[sIdx] ?? null;
                                              return (
                                                <td
                                                  key={sIdx}
                                                  className="p-2 text-center border-l border-slate-200 dark:border-slate-800 font-black text-xs text-slate-800 dark:text-slate-200 bg-slate-50/40 dark:bg-slate-800/20"
                                                >
                                                  {w.isUnmemorized ? (
                                                    <span className="text-red-600 text-[10px]">
                                                      0
                                                    </span>
                                                  ) : segVal !== null ? (
                                                    segVal
                                                  ) : (
                                                    <span className="text-slate-300">
                                                      -
                                                    </span>
                                                  )}
                                                </td>
                                              );
                                            }
                                          )}

                                        {/* عمود رصد المقيمين */}
                                        {isCol('evaluatorScores') && (
                                          <td className="p-2 border-l border-slate-200 dark:border-slate-800">
                                            {w.evaluations.length > 0 ? (
                                              <div className="space-y-1">
                                                {w.evaluations.map((ev, evIdx) => (
                                                  <div
                                                    key={ev.id || evIdx}
                                                    className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] flex items-center justify-between gap-1.5"
                                                  >
                                                    <span className="font-bold text-slate-700 dark:text-slate-300 truncate">
                                                      {getEvaluatorName(
                                                        ev.evaluatorId,
                                                        ev.evaluatorName
                                                      )}
                                                    </span>
                                                    <strong className="text-emerald-800 dark:text-amber-300 font-black shrink-0">
                                                      {ev.isUnmemorized
                                                        ? '0 (غير حافظ)'
                                                        : ev.totalScore}
                                                    </strong>
                                                  </div>
                                                ))}
                                              </div>
                                            ) : (
                                              <span className="text-slate-400 text-[11px]">
                                                بانتظار التقييم
                                              </span>
                                            )}
                                          </td>
                                        )}

                                        {isCol('evalDate') && (
                                          <td
                                            className="p-2 text-center border-l border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap"
                                            title={
                                              w.evaluationDateTimeDisplay !== '-'
                                                ? w.evaluationDateTimeDisplay
                                                : undefined
                                            }
                                          >
                                            <span dir="ltr" className="inline-block tabular-nums">
                                              {w.evaluationDateDisplay}
                                            </span>
                                          </td>
                                        )}

                                        {isCol('maxScore') && (
                                          <td className="p-2 text-center border-l border-slate-200 dark:border-slate-800 text-xs font-black text-slate-600 dark:text-slate-400">
                                            {w.maxScore}
                                          </td>
                                        )}

                                        {isCol('deductions') && (
                                          <td className="p-2 text-center border-l border-slate-200 dark:border-slate-800 text-xs font-black text-red-600 dark:text-red-400">
                                            {w.isUnmemorized
                                              ? w.maxScore
                                              : w.totalDeductions !== null
                                              ? w.totalDeductions
                                              : '-'}
                                          </td>
                                        )}

                                        {isCol('averageScore') && (
                                          <td className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800 bg-amber-50/35 dark:bg-amber-950/10">
                                            {w.isUnmemorized ? (
                                              <span className="text-red-600 font-black text-xs">
                                                0
                                              </span>
                                            ) : w.averageScore !== null ? (
                                              <span className="font-black text-sm sm:text-base text-[#09152C] dark:text-amber-300">
                                                {w.averageScore}
                                              </span>
                                            ) : (
                                              <span className="text-slate-400">-</span>
                                            )}
                                          </td>
                                        )}

                                        {isCol('percentage') && (
                                          <td className="p-2 text-center border-l border-slate-200 dark:border-slate-800 font-black text-emerald-800 dark:text-emerald-300">
                                            {w.percentage !== null && !w.isUnmemorized
                                              ? `${w.percentage}%`
                                              : '-'}
                                          </td>
                                        )}

                                        {isCol('grade') && (
                                          <td className="p-2 text-center">
                                            <span
                                              className={`inline-block px-2 py-0.5 rounded-xl border text-[11px] font-black ${w.gradeInfo.badgeClass}`}
                                            >
                                              {w.gradeInfo.label}
                                            </span>
                                          </td>
                                        )}
                                      </tr>
                                    );
                                  })}
                                </tbody>
                                {includeFooter && levelWinners.length > 0 && gSummaryCount > 0 && (
                                  <tfoot>
                                    <tr className="bg-slate-100 dark:bg-slate-800/90 border-t-2 border-[#09152C]/30 font-black text-xs text-slate-900 dark:text-amber-200">
                                      {footerPrefixColSpan > 0 && (
                                        <td
                                          colSpan={footerPrefixColSpan}
                                          className="p-2.5 text-left border-l border-slate-300 dark:border-slate-700"
                                        >
                                          خلاصة متوسط أداء الحافظين في {lvl.name} (
                                          {levelWinners.length} متسابق):
                                        </td>
                                      )}
                                      {isCol('maxScore') && (
                                        <td className="p-2.5 text-center border-l border-slate-300 dark:border-slate-700">
                                          {lvl.maxScore}
                                        </td>
                                      )}
                                      {isCol('deductions') && (
                                        <td className="p-2.5 text-center border-l border-slate-300 dark:border-slate-700 text-red-700 dark:text-red-400">
                                          {avgLevelScore !== null
                                            ? Number(
                                                (lvl.maxScore - avgLevelScore).toFixed(
                                                  2
                                                )
                                              )
                                            : '-'}
                                        </td>
                                      )}
                                      {isCol('averageScore') && (
                                        <td className="p-2.5 text-center border-l border-slate-300 dark:border-slate-700 bg-amber-100/70 dark:bg-amber-950/30 text-[#09152C] dark:text-amber-300 text-sm">
                                          {avgLevelScore}
                                        </td>
                                      )}
                                      {isCol('percentage') && (
                                        <td className="p-2.5 text-center border-l border-slate-300 dark:border-slate-700 text-emerald-800 dark:text-emerald-300">
                                          {avgLevelPercent}%
                                        </td>
                                      )}
                                      {isCol('grade') && (
                                        <td className="p-2.5 text-center">
                                          متوسط المستوى
                                        </td>
                                      )}
                                    </tr>
                                  </tfoot>
                                )}
                              </table>
                              );

                              return (
                                <div className="overflow-x-auto border-2 border-[#09152C]/25 dark:border-slate-700 rounded-2xl bg-white dark:bg-slate-900 shadow-2xs">
                                  {renderRankingsTable(rowsToShow, true)}
                                </div>
                              );
                            })()}
                          </div>
                        ) : (
                          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 text-center text-xs font-bold text-slate-500">
                            لا يوجد متسابقون مقيمون في {lvl.name} حتى الآن.
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              });
            })()}
          </div>

          {/* خانة الاعتماد والتوقيعات الرسمية في أسفل التقرير */}
          <div className={`${rankWrapperClass} pdf-avoid-break pt-8 mt-8 border-t-2 border-amber-400/60 grid grid-cols-3 gap-3 sm:gap-4 text-center text-xs sm:text-sm font-black text-slate-900 dark:text-slate-200`}>
            <div className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
              <p className="text-[#09152C] dark:text-amber-300">
                لجنة التحكيم والتقييم
              </p>
              <p className="mt-8 text-slate-400 font-bold">
                التوقيع: ...................
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
              <p className="text-[#09152C] dark:text-amber-300">
                رئيس لجنة المسابقة
              </p>
              <p className="mt-8 text-slate-400 font-bold">
                التوقيع: ...................
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
              <p className="text-[#09152C] dark:text-amber-300">
                مدير إدارة الأوقاف والشؤون الدينية
              </p>
              <p className="mt-8 text-slate-400 font-bold">
                التوقيع: ...................
              </p>
            </div>
          </div>
        </div>
        );
      })()}

      {/* ================ 1-ب. تبويب الجدول الشامل المدمج (جميع بيانات المتسابق مدمجة + صفوف مقسمة للمقيمين + خلايا مدمجة للمتوسطات والدرجة النهائية) ================ */}
      {reportSubTab === 'comprehensive_merged' && (() => {
        const visSetComp = new Set<ReportTableColumnKey>(visibleTableColumns);
        const hasWideCompCol =
          visSetComp.has('evaluatorScores') ||
          visSetComp.has('segmentAverages') ||
          visSetComp.has('juzsOrSurahs');
        const compColsActiveCount = visibleTableColumns.length;
        const isCompCompact = !hasWideCompCol && compColsActiveCount <= 4;
        const compWrapperClass =
          hasWideCompCol || compColsActiveCount >= 6
            ? 'w-full'
            : compColsActiveCount <= 2
            ? 'w-full max-w-[600px] mx-auto'
            : compColsActiveCount <= 4
            ? 'w-full max-w-2xl mx-auto'
            : 'w-full max-w-4xl mx-auto';

        return (
        <div
          id="official-report-comprehensive-merged-container"
          dir="rtl"
          style={{
            letterSpacing: '0px',
            fontFamily: "'Tajawal', 'Cairo', 'Amiri', sans-serif",
          }}
          className="bg-white dark:bg-slate-900 p-4 sm:p-7 rounded-3xl border-2 border-amber-300/80 dark:border-slate-800 shadow-xl space-y-5 print:border-none print:p-0 print:shadow-none"
        >
          <div className={compWrapperClass}>
            <OfficialReportHeader
              compact={isCompCompact}
              seasonText={comp.seasonText}
              compName={comp.name}
              reportTitle="التقرير الجدولي الشامل المدمج لجميع المتسابقين والتقييمات"
              reportSubtitle="سجل شامل موحد لكل متسابق: بيانات المتسابق (خلايا مدمجة) • تقييمات كل مقيم (خلايا مقسمة: كل مقيم في صف) • المتوسطات والدرجة النهائية المعتمدة (خلايا مدمجة)"
              metaStats={reportHeaderStats}
            />
          </div>

          {/* شريط التحكم والتصدير الخاص بالجدول الشامل المدمج */}
          <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3 bg-slate-50 dark:bg-slate-800/70 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 no-print">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-black text-slate-700 dark:text-slate-200 ml-1">
                نطاق العرض:
              </span>
              {[
                {
                  id: 'available',
                  label: `النتائج المتوفرة المرصودة (${evaluatedStudentsCount})`,
                },
                {
                  id: 'all',
                  label: `جميع المتسابقين (${baseFilteredResults.length})`,
                },
                {
                  id: 'multi_evaluated',
                  label: `تقييم مشترك أكثر من مقيم (${multiEvaluatedCount})`,
                },
                {
                  id: 'memorized',
                  label: `الحافظون المتقنون (${memorizedStudentsCount})`,
                },
              ].map(btn => (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => setEvalStatusFilter(btn.id as any)}
                  className={`min-h-[44px] sm:min-h-[38px] px-3 py-1.5 rounded-xl font-black text-xs tabular-nums transition cursor-pointer ${
                    effectiveStatusFilter === btn.id
                      ? 'bg-[#09152C] text-amber-300 shadow-xs'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700'
                  }`}
                >
                  {btn.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={exportComprehensiveMergedExcel}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <FileSpreadsheet size={15} />
                <span>تصدير الجدول الشامل المدمج (Excel)</span>
              </button>

              <button
                type="button"
                disabled={isExportingPdf}
                onClick={handleExportComprehensivePdf}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#09152C] hover:bg-[#163363] text-amber-300 font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-60"
              >
                <Download size={15} />
                <span>
                  {isExportingPdf
                    ? `جاري تجهيز الـ PDF الأفقي... ${pdfProgressText}`.trim()
                    : 'تصدير الجدول الشامل PDF (أفقي — كل قسم في صفحات خاصة)'}
                </span>
              </button>
            </div>
          </div>

          {/* دليل الألوان وتقسيم الخانات في الجدول المدمج */}
          <div className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs font-bold">
            <span className="font-black text-slate-700 dark:text-slate-200">
              هيكل السجل الواحد لكل متسابق:
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#09152C] text-amber-300 text-[11px] font-black">
              1. بيانات المتسابق الكاملة (خلايا مدمجة عمودياً)
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-100 text-sky-900 border border-sky-300 text-[11px] font-black">
              2. بيانات التقييم لكل مقيم (خلايا مقسمة — كل مقيم في صف مستقل)
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px] font-black">
              3. المتوسطات والدرجة النهائية والتقدير (خلايا مدمجة عمودياً)
            </span>
          </div>

          {/* الجدول الشامل المدمج */}
          {(() => {
            if (visibleTableColumns.length === 0) {
              return (
                <div className="p-8 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 text-center space-y-3">
                  <p className="text-sm font-black text-slate-700 dark:text-slate-200">
                    تم إخفاء جميع الأعمدة حالياً — اضغط على «إظهار الكل» أو اختر الأعمدة المطلوبة من زر تحديد الأعمدة أعلاه
                  </p>
                  <button
                    type="button"
                    onClick={() => setVisibleTableColumns([...ALL_REPORT_TABLE_COLUMNS])}
                    className="min-h-[42px] px-5 py-2 rounded-xl bg-[#09152C] text-amber-300 font-black text-xs cursor-pointer shadow-xs"
                  >
                    إظهار كافة الأعمدة ({ALL_REPORT_TABLE_COLUMNS.length})
                  </button>
                </div>
              );
            }

            const visibleSet = new Set<ReportTableColumnKey>(visibleTableColumns);
            const isCol = (k: ReportTableColumnKey) => visibleSet.has(k);
            const showEvalScoresGroup = isCol('evaluatorScores');
            const showEvalDateCol = isCol('evalDate');
            const hasEvalGroup = showEvalScoresGroup || showEvalDateCol;

            const studentColKeys: ReportTableColumnKey[] = [
              'rankInLevel',
              'overallRank',
              'requestNumber',
              'name',
              'civilId',
              'phone',
              'gender',
              'wilayat',
              'level',
              'juzsOrSurahs',
              'registrationDate',
              'maxScore',
            ];
            const activeStudentCols = studentColKeys.filter(isCol);
            const hasStudentGroup = activeStudentCols.length > 0;
            const g1Count = hasStudentGroup ? 1 + activeStudentCols.length : 0;

            const showSpreadGroup = isCol('evaluatorsCount') || isCol('evaluatorScores');

            const buildSections = () => {
              if (levelPageBreakMode !== 'separate_per_level' || filteredResults.length === 0) {
                return [
                  {
                    levelId: 'all' as string | number,
                    levelName: '',
                    maxScore: Math.max(100, ...(comp.levels || []).map(l => Number(l.maxScore || 100))),
                    rows: filteredResults,
                    isSingleLevel: false,
                  },
                ];
              }
              const orderedLevels = [...(comp.levels || [])];
              const knownIds = new Set(orderedLevels.map(l => Number(l.id)));
              const groupedMap = new Map<number, typeof filteredResults>();
              filteredResults.forEach(r => {
                const lid = Number(r.effectiveLevelId);
                const list = groupedMap.get(lid) || [];
                list.push(r);
                groupedMap.set(lid, list);
              });
              const out: {
                levelId: number;
                levelName: string;
                maxScore: number;
                rows: typeof filteredResults;
                isSingleLevel: boolean;
              }[] = [];
              orderedLevels.forEach(lvl => {
                const rows = groupedMap.get(Number(lvl.id)) || [];
                if (rows.length > 0) {
                  out.push({
                    levelId: Number(lvl.id),
                    levelName: lvl.name,
                    maxScore: lvl.maxScore || 100,
                    rows,
                    isSingleLevel: true,
                  });
                }
              });
              groupedMap.forEach((rows, lid) => {
                if (!knownIds.has(lid) && rows.length > 0) {
                  out.push({
                    levelId: lid,
                    levelName: rows[0]?.level?.name || `المستوى #${lid}`,
                    maxScore: rows[0]?.maxScore || 100,
                    rows,
                    isSingleLevel: true,
                  });
                }
              });
              return out;
            };

            const sections = buildSections();

            return (
              <div className={`${compWrapperClass} space-y-6`}>
                {sections.map((sec, secIdx) => {
                  const maxSegs = Math.max(
                    1,
                    ...(sec.isSingleLevel
                      ? sec.rows.map(r => Number(r.segmentsCount || 3))
                      : [
                          ...(comp.levels || []).map(l => Number(l.segmentsCount || 3)),
                          ...sec.rows.map(r => Number(r.segmentsCount || 3)),
                        ])
                  );
                  const g2Count =
                    (showEvalScoresGroup ? maxSegs + 4 : 0) + (showEvalDateCol ? 1 : 0);
                  const g3Count =
                    (isCol('segmentAverages') ? maxSegs : 0) +
                    (isCol('evaluatorsCount') ? 1 : 0) +
                    (showSpreadGroup ? 2 : 0) +
                    (isCol('deductions') ? 1 : 0) +
                    (isCol('averageScore') ? 1 : 0) +
                    (isCol('percentage') ? 1 : 0) +
                    (isCol('grade') ? 1 : 0);
                  const totalCols = Math.max(1, g1Count + g2Count + g3Count);
                  const shouldStartNewPage =
                    levelPageBreakMode === 'separate_per_level' && secIdx > 0;
                  const compBlockWidths =
                    reportTextAlignMode === 'center_right'
                      ? {
                          name: measureTextBlockWidthPx(
                            sec.rows.map(x => x.participant.name),
                            { fontSizePx: 12, isBold: true, maxWidthPx: 420 }
                          ),
                          level: measureTextBlockWidthPx(
                            sec.rows.map(x => x.level?.name || '-'),
                            { fontSizePx: 11.5, isBold: true, maxWidthPx: 340 }
                          ),
                          juzsOrSurahs: measureTextBlockWidthPx(
                            sec.rows.map(x =>
                              formatJuzsOrSurahsDisplay(
                                x.participant.juzsOrSurahs || x.level?.juzsOrSurahs || ''
                              )
                            ),
                            { fontSizePx: 10, isBold: true, maxWidthPx: 280 }
                          ),
                          evName: measureTextBlockWidthPx(
                            sec.rows.flatMap(x =>
                              x.evaluations.length > 0
                                ? x.evaluations.map(ev =>
                                    getEvaluatorName(ev.evaluatorId, ev.evaluatorName)
                                  )
                                : ['بانتظار التقييم']
                            ),
                            { fontSizePx: 11, isBold: true, maxWidthPx: 260 }
                          ),
                          evNotes: measureTextBlockWidthPx(
                            sec.rows.flatMap(x =>
                              x.evaluations.map(ev => ev?.notes || '-')
                            ),
                            { fontSizePx: 10, isBold: false, maxWidthPx: 240 }
                          ),
                        }
                      : undefined;

                  return (
                    <div
                      key={String(sec.levelId)}
                      data-pdf-page-break={shouldStartNewPage ? 'before' : undefined}
                      className={
                        shouldStartNewPage
                          ? 'pdf-level-break-before space-y-4 pt-2'
                          : 'space-y-3'
                      }
                    >
                      {shouldStartNewPage && sec.isSingleLevel && (
                        <OfficialReportHeader
                          compact={isCompCompact}
                          seasonText={comp.seasonText}
                          compName={comp.name}
                          reportTitle={`التقرير الجدولي الشامل المدمج — ${sec.levelName}`}
                          reportSubtitle={`سجل شامل موحد لمتسابقي ${sec.levelName}: بيانات المتسابق (مدمجة) • تقييمات كل مقيم (مقسمة) • المتوسطات والدرجة النهائية`}
                          metaStats={[
                            { label: 'المستوى', value: sec.levelName },
                            { label: 'عدد المتسابقين', value: sec.rows.length },
                            { label: 'الدرجة العظمى', value: sec.maxScore },
                          ]}
                        />
                      )}

                      {sec.isSingleLevel && (
                        <div className="px-4 py-2.5 rounded-2xl bg-gradient-to-l from-[#09152C] via-[#163363] to-[#09152C] text-white border-b-2 border-amber-400 flex flex-wrap items-center justify-between gap-2 shadow-xs">
                          <span className="font-black text-sm text-amber-300">
                            {sec.levelName}
                          </span>
                          <span className="text-xs font-bold text-blue-100 tabular-nums">
                            {sec.rows.length} متسابق • الدرجة العظمى: {sec.maxScore}
                          </span>
                        </div>
                      )}

                      <div className="border-2 border-[#09152C]/40 dark:border-slate-700 rounded-2xl overflow-hidden bg-white dark:bg-slate-900 shadow-md">
                        <div className="overflow-x-auto">
                          <table
                            className={`w-full text-right ${
                              totalCols <= 4 ? 'text-xs sm:text-[13px]' : 'text-[11px]'
                            } border-collapse`}
                          >
                            <thead>
                              {/* الصف الأول: المجموعات الثلاث */}
                              <tr className="text-white font-black text-xs border-b border-amber-400">
                                {g1Count > 0 && (
                                  <th
                                    colSpan={g1Count}
                                    className="p-2.5 text-center bg-[#09152C] text-amber-300 border-l-2 border-amber-400"
                                  >
                                    أولاً: بيانات المتسابق الأساسية والمقرر القرآني (خلايا مدمجة لكل متسابق)
                                  </th>
                                )}
                                {g2Count > 0 && (
                                  <th
                                    colSpan={g2Count}
                                    className="p-2.5 text-center bg-[#1D4ED8] text-white border-l-2 border-amber-400"
                                  >
                                    ثانياً: بيانات التقييم التفصيلية لكل مقيم (خلايا مقسمة — كل مقيم في صف مستقل)
                                  </th>
                                )}
                                {g3Count > 0 && (
                                  <th
                                    colSpan={g3Count}
                                    className="p-2.5 text-center bg-[#064E3B] text-amber-200"
                                  >
                                    ثالثاً: خلاصة المتوسطات والدرجة النهائية المعتمدة (خلايا مدمجة لكل متسابق)
                                  </th>
                                )}
                              </tr>

                              {/* الصف الثاني: أسماء الأعمدة */}
                              <tr className="font-black text-[10px] sm:text-[11px] text-white border-b-2 border-[#09152C]">
                                {hasStudentGroup && (
                                  <th className="p-2 text-center bg-[#1E293B] border-l border-white/15 w-9">
                                    م
                                  </th>
                                )}
                                {isCol('rankInLevel') && (
                                  <th className="p-2 text-center bg-[#1E293B] border-l border-white/15 w-14">
                                    المركز
                                  </th>
                                )}
                                {isCol('overallRank') && (
                                  <th className="p-2 text-center bg-[#1E293B] border-l border-white/15 w-12">
                                    العام
                                  </th>
                                )}
                                {isCol('requestNumber') && (
                                  <th className="p-2 text-center bg-[#1E293B] border-l border-white/15 w-16">
                                    رقم الطلب
                                  </th>
                                )}
                                {isCol('name') && (
                                  <th className={`p-2 ${textColAlignClass} bg-[#1E293B] border-l border-white/15 min-w-[140px]`}>
                                    الاسم الكامل
                                  </th>
                                )}
                                {isCol('civilId') && (
                                  <th className="p-2 text-center bg-[#1E293B] border-l border-white/15 w-20">
                                    الرقم المدني
                                  </th>
                                )}
                                {isCol('phone') && (
                                  <th className="p-2 text-center bg-[#1E293B] border-l border-white/15 w-20">
                                    رقم الهاتف
                                  </th>
                                )}
                                {isCol('gender') && (
                                  <th className="p-2 text-center bg-[#1E293B] border-l border-white/15 w-12">
                                    الجنس
                                  </th>
                                )}
                                {isCol('wilayat') && (
                                  <th className="p-2 text-center bg-[#1E293B] border-l border-white/15 w-16">
                                    الولاية
                                  </th>
                                )}
                                {isCol('level') && (
                                  <th className={`p-2 ${textColAlignClass} bg-[#1E293B] border-l border-white/15 min-w-[105px]`}>
                                    مستوى المشاركة
                                  </th>
                                )}
                                {isCol('juzsOrSurahs') && (
                                  <th className={`p-2 ${textColAlignClass} bg-[#1E293B] border-l border-white/15 min-w-[110px]`}>
                                    المقرر / الأجزاء
                                  </th>
                                )}
                                {isCol('registrationDate') && (
                                  <th className="p-2 text-center bg-[#1E293B] border-l border-white/15 w-20">
                                    تاريخ التسجيل
                                  </th>
                                )}
                                {isCol('maxScore') && (
                                  <th className="p-2 text-center bg-[#1E293B] border-l-2 border-amber-400 w-12">
                                    العظمى
                                  </th>
                                )}

                                {/* أعمدة تقييمات كل مقيم المقسمة */}
                                {showEvalScoresGroup && (
                                  <th className={`p-2 ${textColAlignClass} bg-[#1E40AF] border-l border-white/15 min-w-[125px] text-amber-200`}>
                                    المقيم المعتمد
                                  </th>
                                )}
                                {showEvalDateCol && (
                                  <th className="p-2 text-center bg-[#1E40AF] border-l border-white/15 w-20 whitespace-nowrap">
                                    تاريخ التقييم
                                  </th>
                                )}
                                {showEvalScoresGroup &&
                                  Array.from({ length: maxSegs }, (_, sIdx) => (
                                    <th
                                      key={`ev-seg-h-${sIdx}`}
                                      className="p-1.5 text-center bg-[#1E40AF] border-l border-white/15 w-11"
                                    >
                                      م{sIdx + 1}
                                    </th>
                                  ))}
                                {showEvalScoresGroup && (
                                  <th className="p-2 text-center bg-[#1E40AF] border-l border-white/15 w-14">
                                    خصم المقيم
                                  </th>
                                )}
                                {showEvalScoresGroup && (
                                  <th className="p-2 text-center bg-[#1E3A8A] border-l border-white/15 w-16 text-amber-200">
                                    درجة المقيم
                                  </th>
                                )}
                                {showEvalScoresGroup && (
                                  <th className={`p-2 ${textColAlignClass} bg-[#1E40AF] border-l-2 border-amber-400 min-w-[110px]`}>
                                    ملاحظات المقيم
                                  </th>
                                )}

                                {/* أعمدة المتوسطات والدرجة النهائية المدمجة */}
                                {isCol('segmentAverages') &&
                                  Array.from({ length: maxSegs }, (_, sIdx) => (
                                    <th
                                      key={`avg-seg-h-${sIdx}`}
                                      className="p-1.5 text-center bg-[#047857] border-l border-white/15 w-12"
                                    >
                                      متوسط م{sIdx + 1}
                                    </th>
                                  ))}
                                {isCol('evaluatorsCount') && (
                                  <th className="p-2 text-center bg-[#047857] border-l border-white/15 w-14">
                                    عدد المقيمين
                                  </th>
                                )}
                                {showSpreadGroup && (
                                  <th className="p-2 text-center bg-[#047857] border-l border-white/15 w-14">
                                    أعلى/أدنى
                                  </th>
                                )}
                                {showSpreadGroup && (
                                  <th className="p-2 text-center bg-[#047857] border-l border-white/15 w-12">
                                    الفارق
                                  </th>
                                )}
                                {isCol('deductions') && (
                                  <th className="p-2 text-center bg-[#047857] border-l border-white/15 w-14">
                                    متوسط الخصم
                                  </th>
                                )}
                                {isCol('averageScore') && (
                                  <th className="p-2 text-center bg-[#065F46] border-l border-white/15 w-20 text-amber-300">
                                    الدرجة النهائية
                                  </th>
                                )}
                                {isCol('percentage') && (
                                  <th className="p-2 text-center bg-[#047857] border-l border-white/15 w-16">
                                    النسبة
                                  </th>
                                )}
                                {isCol('grade') && (
                                  <th className="p-2 text-center bg-[#047857] w-28">
                                    التقدير العام
                                  </th>
                                )}
                              </tr>
                            </thead>

                            {sec.rows.map((r, sIdx) => {
                              const evals =
                                hasEvalGroup && r.evaluations.length > 0
                                  ? r.evaluations
                                  : [null];
                              const spanCount = evals.length;
                              const isTop3 =
                                r.rankInLevel !== null &&
                                r.rankInLevel <= 3 &&
                                !r.isUnmemorized;

                              const studentMergedBg = r.isUnmemorized
                                ? 'bg-rose-50/70 dark:bg-rose-950/20'
                                : isTop3
                                ? 'bg-amber-50/60 dark:bg-amber-950/20'
                                : sIdx % 2 === 0
                                ? 'bg-white dark:bg-slate-900'
                                : 'bg-slate-50/90 dark:bg-slate-800/40';

                              const summaryMergedBg = r.isUnmemorized
                                ? 'bg-rose-50/80 dark:bg-rose-950/30'
                                : sIdx % 2 === 0
                                ? 'bg-emerald-50/60 dark:bg-emerald-950/20'
                                : 'bg-emerald-100/40 dark:bg-emerald-950/30';

                              return (
                                <tbody
                                  key={r.participant.id}
                                  className="pdf-avoid-break border-b-2 border-[#09152C] dark:border-slate-600 font-bold"
                                  style={{
                                    pageBreakInside: 'avoid',
                                    breakInside: 'avoid',
                                  }}
                                >
                                  {evals.map((ev, evIdx) => {
                                    const evRowBg =
                                      evIdx % 2 === 0
                                        ? 'bg-sky-50/80 dark:bg-sky-950/25'
                                        : 'bg-blue-100/60 dark:bg-blue-950/40';

                                    const evScore = ev
                                      ? ev.isUnmemorized
                                        ? 0
                                        : Number(ev.totalScore ?? 0)
                                      : null;
                                    const evDeduction =
                                      ev && evScore !== null
                                        ? ev.isUnmemorized
                                          ? r.maxScore
                                          : Math.max(
                                              0,
                                              Number((r.maxScore - evScore).toFixed(2))
                                            )
                                        : null;

                                    return (
                                      <tr
                                        key={`${r.participant.id}-ev-${evIdx}`}
                                        className="border-b border-sky-200 dark:border-slate-700"
                                      >
                                        {/* 1. خلايا بيانات المتسابق المدمجة */}
                                        {evIdx === 0 && hasStudentGroup && (
                                          <>
                                            <td
                                              rowSpan={spanCount}
                                              className={`p-2 text-center align-middle border-l border-slate-300 dark:border-slate-700 font-black text-slate-500 ${studentMergedBg}`}
                                            >
                                              {sIdx + 1}
                                            </td>
                                            {isCol('rankInLevel') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle border-l border-slate-300 dark:border-slate-700 font-black ${studentMergedBg}`}
                                              >
                                                {r.isUnmemorized ? (
                                                  <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px]">
                                                    غير حافظ
                                                  </span>
                                                ) : r.rankInLevel !== null ? (
                                                  <span
                                                    className={`inline-flex items-center justify-center min-w-[26px] px-1.5 py-0.5 rounded-lg text-[11px] font-black ${
                                                      r.rankInLevel === 1
                                                        ? 'bg-amber-400 text-[#09152C]'
                                                        : r.rankInLevel === 2
                                                        ? 'bg-slate-300 text-slate-900'
                                                        : r.rankInLevel === 3
                                                        ? 'bg-amber-700 text-white'
                                                        : 'bg-slate-200/80 dark:bg-slate-700 text-slate-800 dark:text-slate-200'
                                                    }`}
                                                  >
                                                    {r.rankInLevel === 1
                                                      ? '1 🥇'
                                                      : r.rankInLevel === 2
                                                      ? '2 🥈'
                                                      : r.rankInLevel === 3
                                                      ? '3 🥉'
                                                      : r.rankInLevel}
                                                  </span>
                                                ) : (
                                                  <span className="text-slate-400">-</span>
                                                )}
                                              </td>
                                            )}
                                            {isCol('overallRank') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle border-l border-slate-300 dark:border-slate-700 font-black text-slate-600 dark:text-slate-400 ${studentMergedBg}`}
                                              >
                                                {r.overallRank !== null && !r.isUnmemorized
                                                  ? r.overallRank
                                                  : '-'}
                                              </td>
                                            )}
                                            {isCol('requestNumber') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle border-l border-slate-300 dark:border-slate-700 font-mono text-[10px] text-slate-700 dark:text-slate-300 ${studentMergedBg}`}
                                              >
                                                {r.participant.requestNumber || '-'}
                                              </td>
                                            )}
                                            {isCol('name') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2.5 ${textColAlignClass} align-middle border-l border-slate-300 dark:border-slate-700 font-black text-slate-900 dark:text-white text-xs ${studentMergedBg}`}
                                              >
                                                <AlignedTextCell
                                                  mode={reportTextAlignMode}
                                                  blockWidthPx={compBlockWidths?.name}
                                                >
                                                  {r.participant.name}
                                                </AlignedTextCell>
                                              </td>
                                            )}
                                            {isCol('civilId') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle border-l border-slate-300 dark:border-slate-700 font-mono text-[10px] text-slate-700 dark:text-slate-300 ${studentMergedBg}`}
                                              >
                                                {r.participant.civilId || '-'}
                                              </td>
                                            )}
                                            {isCol('phone') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle border-l border-slate-300 dark:border-slate-700 font-mono text-[10px] text-slate-700 dark:text-slate-300 ${studentMergedBg}`}
                                              >
                                                {r.participant.phone || '-'}
                                              </td>
                                            )}
                                            {isCol('gender') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle border-l border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 ${studentMergedBg}`}
                                              >
                                                {r.participant.gender || '-'}
                                              </td>
                                            )}
                                            {isCol('wilayat') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle border-l border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 ${studentMergedBg}`}
                                              >
                                                {r.participant.wilayat || '-'}
                                              </td>
                                            )}
                                            {isCol('level') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 ${textColAlignClass} align-middle border-l border-slate-300 dark:border-slate-700 font-black text-indigo-950 dark:text-indigo-200 ${studentMergedBg}`}
                                              >
                                                <AlignedTextCell
                                                  mode={reportTextAlignMode}
                                                  blockWidthPx={compBlockWidths?.level}
                                                >
                                                  {r.level?.name || '-'}
                                                </AlignedTextCell>
                                              </td>
                                            )}
                                            {isCol('juzsOrSurahs') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 ${textColAlignClass} align-middle border-l border-slate-300 dark:border-slate-700 font-bold text-emerald-800 dark:text-emerald-300 text-[10px] ${studentMergedBg}`}
                                              >
                                                <AlignedTextCell
                                                  mode={reportTextAlignMode}
                                                  blockWidthPx={compBlockWidths?.juzsOrSurahs}
                                                >
                                                  {formatJuzsOrSurahsDisplay(
                                                    r.participant.juzsOrSurahs ||
                                                      r.level?.juzsOrSurahs ||
                                                      ''
                                                  )}
                                                </AlignedTextCell>
                                              </td>
                                            )}
                                            {isCol('registrationDate') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle border-l border-slate-300 dark:border-slate-700 text-[10px] text-slate-600 dark:text-slate-400 ${studentMergedBg}`}
                                              >
                                                {r.participant.registrationDate
                                                  ? r.participant.registrationDate.split(' ')[0]
                                                  : '-'}
                                              </td>
                                            )}
                                            {isCol('maxScore') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle border-l-2 border-[#09152C] font-black text-slate-700 dark:text-slate-300 ${studentMergedBg}`}
                                              >
                                                {r.maxScore}
                                              </td>
                                            )}
                                          </>
                                        )}

                                        {/* 2. خلايا التقييم المقسمة لكل مقيم */}
                                        {showEvalScoresGroup && (
                                          <td
                                            className={`p-2 ${textColAlignClass} align-middle border-l border-sky-200 dark:border-slate-700 font-black text-blue-950 dark:text-sky-200 ${evRowBg}`}
                                          >
                                            <AlignedTextCell
                                              mode={reportTextAlignMode}
                                              blockWidthPx={compBlockWidths?.evName}
                                            >
                                              {ev ? (
                                                <div className={`flex items-center ${reportTextAlignMode === 'center' ? 'justify-center' : 'justify-between'} gap-1`}>
                                                  <span>
                                                    {getEvaluatorName(
                                                      ev.evaluatorId,
                                                      ev.evaluatorName
                                                    )}
                                                  </span>
                                                  {spanCount > 1 && (
                                                    <span className="px-1.5 py-0.2 rounded bg-blue-900/10 text-[9px] text-blue-900 dark:text-sky-300">
                                                      مقيم {evIdx + 1}
                                                    </span>
                                                  )}
                                                </div>
                                              ) : (
                                                <span className="text-slate-400">
                                                  بانتظار التقييم
                                                </span>
                                              )}
                                            </AlignedTextCell>
                                          </td>
                                        )}

                                        {showEvalDateCol && (
                                          <td
                                            className={`p-2 text-center align-middle border-l border-sky-200 dark:border-slate-700 font-mono text-[10px] text-slate-700 dark:text-slate-300 whitespace-nowrap ${evRowBg}`}
                                            title={
                                              ev?.timestamp
                                                ? formatEvaluationDateTime(ev.timestamp)
                                                : undefined
                                            }
                                          >
                                            <span dir="ltr" className="inline-block tabular-nums">
                                              {ev ? formatEvaluationDateOnly(ev.timestamp) : '-'}
                                            </span>
                                          </td>
                                        )}

                                        {showEvalScoresGroup &&
                                          Array.from({ length: maxSegs }, (_, segIdx) => {
                                            if (segIdx >= (r.segmentsCount || maxSegs)) {
                                              return (
                                                <td
                                                  key={`ev-seg-${segIdx}`}
                                                  className={`p-1.5 text-center align-middle border-l border-sky-200 dark:border-slate-700 text-slate-300 ${evRowBg}`}
                                                >
                                                  —
                                                </td>
                                              );
                                            }
                                            const foundSeg = ev
                                              ? (ev.segments || []).find(
                                                  (s: any, i: number) =>
                                                    Number(s.segmentNumber || i + 1) ===
                                                    segIdx + 1
                                                )
                                              : null;
                                            return (
                                              <td
                                                key={`ev-seg-${segIdx}`}
                                                className={`p-1.5 text-center align-middle border-l border-sky-200 dark:border-slate-700 font-black text-slate-800 dark:text-slate-100 ${evRowBg}`}
                                              >
                                                {ev ? (
                                                  ev.isUnmemorized ||
                                                  foundSeg?.isUnmemorized ? (
                                                    <span className="text-red-600 text-[10px]">
                                                      0
                                                    </span>
                                                  ) : foundSeg ? (
                                                    foundSeg.score
                                                  ) : (
                                                    '-'
                                                  )
                                                ) : (
                                                  '-'
                                                )}
                                              </td>
                                            );
                                          })}

                                        {showEvalScoresGroup && (
                                          <td
                                            className={`p-2 text-center align-middle border-l border-sky-200 dark:border-slate-700 font-black text-rose-700 dark:text-rose-400 ${evRowBg}`}
                                          >
                                            {evDeduction !== null ? evDeduction : '-'}
                                          </td>
                                        )}

                                        {showEvalScoresGroup && (
                                          <td
                                            className={`p-2 text-center align-middle border-l border-sky-200 dark:border-slate-700 font-black text-xs bg-sky-200/50 dark:bg-sky-900/40 text-[#09152C] dark:text-amber-300`}
                                          >
                                            {ev ? (
                                              ev.isUnmemorized ? (
                                                <span className="text-red-600 text-[10px]">
                                                  غير حافظ (0)
                                                </span>
                                              ) : (
                                                ev.totalScore
                                              )
                                            ) : (
                                              <span className="text-slate-400">-</span>
                                            )}
                                          </td>
                                        )}

                                        {showEvalScoresGroup && (
                                          <td
                                            className={`p-2 ${textColAlignClass} align-middle border-l-2 border-[#09152C] text-[10px] text-slate-600 dark:text-slate-300 ${evRowBg}`}
                                          >
                                            <AlignedTextCell
                                              mode={reportTextAlignMode}
                                              blockWidthPx={compBlockWidths?.evNotes}
                                            >
                                              {ev?.notes ? ev.notes : '-'}
                                            </AlignedTextCell>
                                          </td>
                                        )}

                                        {/* 3. خلايا المتوسطات والدرجة النهائية المدمجة */}
                                        {evIdx === 0 && g3Count > 0 && (
                                          <>
                                            {isCol('segmentAverages') &&
                                              Array.from(
                                                { length: maxSegs },
                                                (_, segIdx) => {
                                                  if (
                                                    segIdx >= (r.segmentsCount || maxSegs)
                                                  ) {
                                                    return (
                                                      <td
                                                        key={`avg-seg-${segIdx}`}
                                                        rowSpan={spanCount}
                                                        className={`p-1.5 text-center align-middle border-l border-emerald-200 dark:border-slate-700 text-slate-300 ${summaryMergedBg}`}
                                                      >
                                                        —
                                                      </td>
                                                    );
                                                  }
                                                  const avgVal = r.segmentAverages[segIdx];
                                                  return (
                                                    <td
                                                      key={`avg-seg-${segIdx}`}
                                                      rowSpan={spanCount}
                                                      className={`p-1.5 text-center align-middle border-l border-emerald-200 dark:border-slate-700 font-black text-emerald-950 dark:text-emerald-200 ${summaryMergedBg}`}
                                                    >
                                                      {r.isUnmemorized
                                                        ? 0
                                                        : avgVal !== null &&
                                                          avgVal !== undefined
                                                        ? avgVal
                                                        : '-'}
                                                    </td>
                                                  );
                                                }
                                              )}

                                            {isCol('evaluatorsCount') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle border-l border-emerald-200 dark:border-slate-700 font-black ${summaryMergedBg}`}
                                              >
                                                {r.evaluationsCount}
                                              </td>
                                            )}

                                            {showSpreadGroup && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle border-l border-emerald-200 dark:border-slate-700 text-[10px] font-black ${summaryMergedBg}`}
                                              >
                                                {r.highestEvalScore !== null &&
                                                r.lowestEvalScore !== null ? (
                                                  <div>
                                                    <span className="text-emerald-700 dark:text-emerald-300">
                                                      {r.highestEvalScore}
                                                    </span>
                                                    <span className="text-slate-400 mx-0.5">
                                                      /
                                                    </span>
                                                    <span className="text-amber-700 dark:text-amber-300">
                                                      {r.lowestEvalScore}
                                                    </span>
                                                  </div>
                                                ) : (
                                                  '-'
                                                )}
                                              </td>
                                            )}

                                            {showSpreadGroup && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle border-l border-emerald-200 dark:border-slate-700 font-black ${summaryMergedBg}`}
                                              >
                                                {r.evaluationsCount > 1 ? (
                                                  <span
                                                    className={
                                                      r.evalSpread > 5
                                                        ? 'text-red-600'
                                                        : 'text-slate-700 dark:text-slate-300'
                                                    }
                                                  >
                                                    {r.evalSpread}
                                                  </span>
                                                ) : (
                                                  '-'
                                                )}
                                              </td>
                                            )}

                                            {isCol('deductions') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle border-l border-emerald-200 dark:border-slate-700 font-black text-rose-700 dark:text-rose-400 ${summaryMergedBg}`}
                                              >
                                                {r.isUnmemorized
                                                  ? r.maxScore
                                                  : r.totalDeductions !== null
                                                  ? r.totalDeductions
                                                  : '-'}
                                              </td>
                                            )}

                                            {isCol('averageScore') && (
                                              <td
                                                rowSpan={spanCount}
                                                className="p-2.5 text-center align-middle border-l border-emerald-300 dark:border-slate-700 bg-amber-100/80 dark:bg-amber-950/40 font-black text-sm text-[#09152C] dark:text-amber-300"
                                              >
                                                {r.isUnmemorized ? (
                                                  <span className="text-red-600 text-xs">
                                                    0
                                                  </span>
                                                ) : r.averageScore !== null ? (
                                                  r.averageScore
                                                ) : (
                                                  '-'
                                                )}
                                              </td>
                                            )}

                                            {isCol('percentage') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle border-l border-emerald-200 dark:border-slate-700 font-black text-emerald-900 dark:text-emerald-300 ${summaryMergedBg}`}
                                              >
                                                {r.percentage !== null && !r.isUnmemorized
                                                  ? `${r.percentage}%`
                                                  : '-'}
                                              </td>
                                            )}

                                            {isCol('grade') && (
                                              <td
                                                rowSpan={spanCount}
                                                className={`p-2 text-center align-middle ${summaryMergedBg}`}
                                              >
                                                <span
                                                  className={`inline-block px-2 py-0.5 rounded-xl border text-[10px] font-black ${r.gradeInfo.badgeClass}`}
                                                >
                                                  {r.gradeInfo.label}
                                                </span>
                                              </td>
                                            )}
                                          </>
                                        )}
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              );
                            })}

                            {sec.rows.length === 0 && (
                              <tbody>
                                <tr>
                                  <td
                                    colSpan={totalCols}
                                    className="p-8 text-center text-slate-500 font-black text-sm"
                                  >
                                    لا توجد بيانات مطابقة للبحث أو الفلترة الحالية
                                  </td>
                                </tr>
                              </tbody>
                            )}
                          </table>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}

          {/* التوقيعات الرسمية */}
          <div className={`${compWrapperClass} pdf-avoid-break pt-8 mt-6 border-t-2 border-amber-400/60 grid grid-cols-3 gap-3 sm:gap-4 text-center text-xs sm:text-sm font-black text-slate-900 dark:text-slate-200`}>
            <div className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
              <p>لجنة التقييم والتحكيم</p>
              <p className="mt-7 text-slate-400 font-bold">
                التوقيع: ...................
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
              <p>رئيس لجنة المسابقة</p>
              <p className="mt-7 text-slate-400 font-bold">
                التوقيع: ...................
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
              <p>يعتمد / مدير الإدارة</p>
              <p className="mt-7 text-slate-400 font-bold">
                التوقيع: ...................
              </p>
            </div>
          </div>
        </div>
        );
      })()}

      {/* ================ 2. تبويب ملخص التقارير ومتوسط كل متسابق بين المقيمين ================ */}
      {reportSubTab === 'evaluator_averages' && (() => {
        const visSetEval = new Set<ReportTableColumnKey>(visibleTableColumns);
        const hasWideEvalAvgCol =
          visSetEval.has('evaluatorScores') || visSetEval.has('juzsOrSurahs');
        const evalAvgColsActiveCount = (
          [
            'rankInLevel',
            'overallRank',
            'requestNumber',
            'name',
            'civilId',
            'phone',
            'wilayat',
            'gender',
            'level',
            'juzsOrSurahs',
            'maxScore',
            'evalDate',
            'evaluatorsCount',
            'averageScore',
            'percentage',
            'grade',
          ] as ReportTableColumnKey[]
        ).filter(k => visSetEval.has(k)).length + (visSetEval.has('evaluatorsCount') ? 3 : 0);
        const isEvalAvgCompact = !hasWideEvalAvgCol && evalAvgColsActiveCount <= 4;
        const evalAvgWrapperClass =
          hasWideEvalAvgCol || evalAvgColsActiveCount >= 6
            ? 'w-full'
            : evalAvgColsActiveCount <= 2
            ? 'w-full max-w-[600px] mx-auto'
            : evalAvgColsActiveCount <= 4
            ? 'w-full max-w-2xl mx-auto'
            : 'w-full max-w-4xl mx-auto';

        return (
        <div
          id="official-report-evaluator-avg-container"
          dir="rtl"
          style={{
            letterSpacing: '0px',
            fontFamily: "'Tajawal', 'Cairo', 'Amiri', sans-serif",
          }}
          className="bg-white dark:bg-slate-900 p-4 sm:p-7 rounded-3xl border-2 border-amber-300/80 dark:border-slate-800 shadow-xl space-y-6 print:border-none print:p-0 print:shadow-none"
        >
          {/* الديباجة الرسمية ونص الموسم */}
          <div className={evalAvgWrapperClass}>
            <OfficialReportHeader
              compact={isEvalAvgCompact}
              seasonText={comp.seasonText}
              compName={comp.name}
              reportTitle="ملخص التقارير ومتوسط درجات المتسابقين بين المقيمين"
              reportSubtitle="جدول رسمي مقارن لدرجات كل متسابق لدى جميع المقيمين وحساب المتوسط النهائي المعتمد وفارق التقييم"
              metaStats={reportHeaderStats}
            />
          </div>

          {/* ملخص سريع لمتوسطات المقيمين */}
          <div
            className={`${evalAvgWrapperClass} grid grid-cols-1 min-[360px]:grid-cols-2 ${
              evalAvgColsActiveCount <= 4 && !hasWideEvalAvgCol ? '' : 'md:grid-cols-4'
            } gap-2.5 sm:gap-3`}
          >
            <div className="p-3 sm:p-3.5 rounded-2xl bg-amber-50/80 dark:bg-slate-800 border-2 border-amber-200 dark:border-slate-700 flex flex-col justify-between gap-1">
              <span className="text-[11px] font-bold text-amber-900 dark:text-amber-300 block leading-snug">
                عدد المقيمين في الجدول
              </span>
              <span className="text-lg sm:text-xl font-black text-[#09152C] dark:text-white block tabular-nums">
                {activeEvaluatorsList.length} مقيم
              </span>
            </div>

            <div className="p-3 sm:p-3.5 rounded-2xl bg-emerald-50/80 dark:bg-slate-800 border-2 border-emerald-200 dark:border-slate-700 flex flex-col justify-between gap-1">
              <span className="text-[11px] font-bold text-emerald-900 dark:text-emerald-300 block leading-snug">
                متسابقون تم تقييمهم
              </span>
              <span className="text-lg sm:text-xl font-black text-emerald-950 dark:text-white block tabular-nums">
                {evaluatedStudentsCount} من {totalStudentsCount}
              </span>
            </div>

            <div className="p-3 sm:p-3.5 rounded-2xl bg-sky-50/80 dark:bg-slate-800 border-2 border-sky-200 dark:border-slate-700 flex flex-col justify-between gap-1">
              <span className="text-[11px] font-bold text-sky-900 dark:text-sky-300 block leading-snug">
                تقييم مشترك (أكثر من مقيم)
              </span>
              <span className="text-lg sm:text-xl font-black text-sky-950 dark:text-sky-300 block tabular-nums">
                {multiEvaluatedCount} متسابق
              </span>
            </div>

            <div className="p-3 sm:p-3.5 rounded-2xl bg-indigo-50/80 dark:bg-slate-800 border-2 border-indigo-200 dark:border-slate-700 flex flex-col justify-between gap-1">
              <span className="text-[11px] font-bold text-indigo-900 dark:text-indigo-300 block leading-snug">
                متوسط الدرجات العام بين المقيمين
              </span>
              <span className="text-lg sm:text-xl font-black text-indigo-950 dark:text-indigo-300 block tabular-nums">
                {overallAverage !== null ? overallAverage : '-'}
              </span>
            </div>
          </div>

          {/* شريط الفلترة والبحث الخاص بملخص متوسطات المقيمين */}
          <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3 bg-slate-50 dark:bg-slate-800/70 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 no-print">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-black text-slate-700 dark:text-slate-200 ml-1">
                نطاق العرض:
              </span>
              {[
                {
                  id: 'available',
                  label: `النتائج المتوفرة (${evaluatedStudentsCount})`,
                },
                {
                  id: 'multi_only',
                  label: `المقيمون من أكثر من مقيم (${multiEvaluatedCount})`,
                },
                {
                  id: 'all',
                  label: `جميع المتسابقين (${totalStudentsCount})`,
                },
              ].map(btn => (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => setEvalAvgFilterMode(btn.id as any)}
                  className={`min-h-[44px] sm:min-h-[38px] px-3 py-1.5 rounded-xl font-black text-xs tabular-nums transition cursor-pointer ${
                    evalAvgFilterMode === btn.id
                      ? 'bg-[#09152C] text-amber-300 shadow-xs'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700'
                  }`}
                >
                  {btn.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={exportExcel}
                className="min-h-[44px] sm:min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet size={14} />
                <span>تصدير Excel</span>
              </button>

              <button
                type="button"
                disabled={isExportingPdf}
                onClick={() =>
                  exportToPdf(
                    'official-report-evaluator-avg-container',
                    `ملخص_متوسطات_المقيمين_${comp.name}`,
                    visibleTableColumns.length > 5 ||
                      visibleTableColumns.includes('segmentAverages') ||
                      visibleTableColumns.includes('evaluatorScores')
                  )
                }
                className="min-h-[44px] sm:min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#09152C] hover:bg-[#163363] text-amber-300 font-black text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Download size={14} />
                <span>تصدير PDF</span>
              </button>
            </div>
          </div>

          {/* جدول مصفوفة متوسطات المقيمين ذو العناوين المتعددة */}
          {(() => {
            if (visibleTableColumns.length === 0) {
              return (
                <div className="p-8 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 text-center space-y-3">
                  <p className="text-sm font-black text-slate-700 dark:text-slate-200">
                    تم إخفاء جميع الأعمدة حالياً — اضغط على «إظهار الكل» أو اختر الأعمدة المطلوبة من زر تحديد الأعمدة أعلاه
                  </p>
                  <button
                    type="button"
                    onClick={() => setVisibleTableColumns([...ALL_REPORT_TABLE_COLUMNS])}
                    className="min-h-[42px] px-5 py-2 rounded-xl bg-[#09152C] text-amber-300 font-black text-xs cursor-pointer shadow-xs"
                  >
                    إظهار كافة الأعمدة ({ALL_REPORT_TABLE_COLUMNS.length})
                  </button>
                </div>
              );
            }

            const visibleSet = new Set<ReportTableColumnKey>(visibleTableColumns);
            const isCol = (k: ReportTableColumnKey) => visibleSet.has(k);
            const showEvalMatrix = isCol('evaluatorScores');
            const showSpreadCols = isCol('evaluatorsCount') || isCol('evaluatorScores');
            const g1Count = (['rankInLevel', 'overallRank'] as ReportTableColumnKey[]).filter(isCol).length;
            const g2Count = (
              [
                'requestNumber',
                'name',
                'civilId',
                'phone',
                'wilayat',
                'gender',
                'level',
                'juzsOrSurahs',
                'maxScore',
              ] as ReportTableColumnKey[]
            ).filter(isCol).length;
            const g3Count = showEvalMatrix ? Math.max(1, activeEvaluatorsList.length) : 0;
            const g4SummaryPrefixCount =
              (isCol('evalDate') ? 1 : 0) +
              (isCol('evaluatorsCount') ? 1 : 0) +
              (showSpreadCols ? 3 : 0);
            const g4Count =
              g4SummaryPrefixCount +
              (isCol('averageScore') ? 1 : 0) +
              (isCol('percentage') ? 1 : 0) +
              (isCol('grade') ? 1 : 0);
            const totalCols = Math.max(1, g1Count + g2Count + g3Count + g4Count);
            const prefixFooterSpan = g1Count + g2Count;

            const buildEvalAvgSections = () => {
              if (
                levelPageBreakMode !== 'separate_per_level' ||
                evaluatorAverageRows.length === 0
              ) {
                return [
                  {
                    levelId: 'all' as string | number,
                    levelName: '',
                    maxScore: Math.max(
                      100,
                      ...(comp.levels || []).map(l => Number(l.maxScore || 100))
                    ),
                    rows: evaluatorAverageRows,
                    isSingleLevel: false,
                  },
                ];
              }
              const orderedLevels = [...(comp.levels || [])];
              const knownIds = new Set(orderedLevels.map(l => Number(l.id)));
              const groupedMap = new Map<number, typeof evaluatorAverageRows>();
              evaluatorAverageRows.forEach(r => {
                const lid = Number(r.effectiveLevelId);
                const list = groupedMap.get(lid) || [];
                list.push(r);
                groupedMap.set(lid, list);
              });
              const out: {
                levelId: number;
                levelName: string;
                maxScore: number;
                rows: typeof evaluatorAverageRows;
                isSingleLevel: boolean;
              }[] = [];
              orderedLevels.forEach(lvl => {
                const rows = groupedMap.get(Number(lvl.id)) || [];
                if (rows.length > 0) {
                  out.push({
                    levelId: Number(lvl.id),
                    levelName: lvl.name,
                    maxScore: lvl.maxScore || 100,
                    rows,
                    isSingleLevel: true,
                  });
                }
              });
              groupedMap.forEach((rows, lid) => {
                if (!knownIds.has(lid) && rows.length > 0) {
                  out.push({
                    levelId: lid,
                    levelName: rows[0]?.level?.name || `المستوى #${lid}`,
                    maxScore: rows[0]?.maxScore || 100,
                    rows,
                    isSingleLevel: true,
                  });
                }
              });
              return out;
            };

            const sections = buildEvalAvgSections();

            return (
              <div className={`${evalAvgWrapperClass} space-y-6`}>
                {sections.map((sec, secIdx) => {
                  const shouldStartNewPage =
                    levelPageBreakMode === 'separate_per_level' && secIdx > 0;
                  const sectionValidScores = sec.rows
                    .filter(r => r.averageScore !== null && !r.isUnmemorized)
                    .map(r => Number(r.averageScore));
                  const sectionOverallAvg =
                    sectionValidScores.length > 0
                      ? Number(
                          (
                            sectionValidScores.reduce((a, b) => a + b, 0) /
                            sectionValidScores.length
                          ).toFixed(2)
                        )
                      : null;

                  const evalAvgBlockWidths =
                    reportTextAlignMode === 'center_right'
                      ? {
                          name: measureTextBlockWidthPx(
                            sec.rows.map(x => x.participant.name),
                            { fontSizePx: 14, isBold: true, maxWidthPx: 440 }
                          ),
                          level: measureTextBlockWidthPx(
                            sec.rows.map(x => x.level?.name || '-'),
                            { fontSizePx: 12, isBold: true, maxWidthPx: 340 }
                          ),
                          juzsOrSurahs: measureTextBlockWidthPx(
                            sec.rows.map(
                              x => x.participant.juzsOrSurahs || x.level?.juzsOrSurahs || '-'
                            ),
                            { fontSizePx: 12, isBold: true, maxWidthPx: 320 }
                          ),
                        }
                      : undefined;

                  return (
                    <div
                      key={String(sec.levelId)}
                      data-pdf-page-break={shouldStartNewPage ? 'before' : undefined}
                      className={
                        shouldStartNewPage
                          ? 'pdf-level-break-before space-y-4 pt-2'
                          : 'space-y-3'
                      }
                    >
                      {shouldStartNewPage && sec.isSingleLevel && (
                        <OfficialReportHeader
                          compact={isEvalAvgCompact}
                          seasonText={comp.seasonText}
                          compName={comp.name}
                          reportTitle={`ملخص التقارير ومتوسط درجات المتسابقين بين المقيمين — ${sec.levelName}`}
                          reportSubtitle={`جدول رسمي مقارن لدرجات متسابقي ${sec.levelName} لدى المقيمين وحساب المتوسط النهائي المعتمد`}
                          metaStats={[
                            { label: 'المستوى', value: sec.levelName },
                            { label: 'عدد المتسابقين', value: sec.rows.length },
                            {
                              label: 'متوسط المستوى',
                              value: sectionOverallAvg !== null ? sectionOverallAvg : '-',
                            },
                          ]}
                        />
                      )}

                      {sec.isSingleLevel && (
                        <div className="px-4 py-2.5 rounded-2xl bg-gradient-to-l from-[#09152C] via-[#163363] to-[#09152C] text-white border-b-2 border-amber-400 flex flex-wrap items-center justify-between gap-2 shadow-xs">
                          <span className="font-black text-sm text-amber-300">
                            {sec.levelName}
                          </span>
                          <span className="text-xs font-bold text-blue-100 tabular-nums">
                            {sec.rows.length} متسابق • الدرجة العظمى: {sec.maxScore}
                          </span>
                        </div>
                      )}

                      <div className="border-2 border-[#09152C]/25 dark:border-slate-700 rounded-2xl overflow-hidden bg-white dark:bg-slate-900 shadow-sm">
                        <div className="overflow-x-auto">
                          <table
                            className={`w-full text-right ${
                              totalCols <= 4 ? 'text-xs sm:text-[13px]' : 'text-xs'
                            } border-collapse`}
                          >
                            <thead>
                              {/* الصف الأول: عناوين المجموعات الرئيسية */}
                              <tr className="bg-[#09152C] text-amber-300 font-black border-b border-amber-400/50 text-xs">
                                {g1Count > 0 && (
                                  <th
                                    colSpan={g1Count}
                                    className="p-2.5 text-center border-l border-white/15 bg-[#071022]"
                                  >
                                    المركز والترتيب
                                  </th>
                                )}
                                {g2Count > 0 && (
                                  <th
                                    colSpan={g2Count}
                                    className="p-2.5 text-center border-l border-white/15"
                                  >
                                    البيانات الأساسية للمتسابق والمستوى
                                  </th>
                                )}
                                {g3Count > 0 && (
                                  <th
                                    colSpan={g3Count}
                                    className="p-2.5 text-center border-l border-white/15 bg-[#12264A]"
                                  >
                                    درجات المقيمين المرصودة لكل متسابق (مرتبة حسب كل مقيم)
                                  </th>
                                )}
                                {g4Count > 0 && (
                                  <th
                                    colSpan={g4Count}
                                    className="p-2.5 text-center bg-[#09152C]"
                                  >
                                    حساب المتوسط لكل متسابق بين المقيمين والتقدير النهائي
                                  </th>
                                )}
                              </tr>

                              {/* الصف الثاني: عناوين الحقول الفرعية */}
                              <tr className="bg-[#163363] text-white font-black border-b-2 border-amber-400 text-[11px]">
                                {isCol('rankInLevel') && (
                                  <th className="p-2.5 text-center border-l border-white/15 w-14">
                                    بالمستوى
                                  </th>
                                )}
                                {isCol('overallRank') && (
                                  <th className="p-2.5 text-center border-l border-white/15 w-14">
                                    العام
                                  </th>
                                )}
                                {isCol('requestNumber') && (
                                  <th className="p-2 text-center border-l border-white/15 w-20">
                                    رقم الطلب
                                  </th>
                                )}
                                {isCol('name') && (
                                  <th className={`p-2.5 border-l border-white/15 min-w-[150px] ${textColAlignClass}`}>
                                    الاسم الكامل
                                  </th>
                                )}
                                {isCol('civilId') && (
                                  <th className="p-2 text-center border-l border-white/15 w-24 whitespace-nowrap">
                                    الرقم المدني
                                  </th>
                                )}
                                {isCol('phone') && (
                                  <th className="p-2 text-center border-l border-white/15 w-24 whitespace-nowrap">
                                    رقم الهاتف
                                  </th>
                                )}
                                {isCol('wilayat') && (
                                  <th className="p-2 text-center border-l border-white/15 w-20">
                                    الولاية
                                  </th>
                                )}
                                {isCol('gender') && (
                                  <th className="p-2 text-center border-l border-white/15 w-16">
                                    الجنس
                                  </th>
                                )}
                                {isCol('level') && (
                                  <th className={`p-2.5 border-l border-white/15 min-w-[115px] ${textColAlignClass}`}>
                                    مستوى المشاركة
                                  </th>
                                )}
                                {isCol('juzsOrSurahs') && (
                                  <th className={`p-2.5 border-l border-white/15 min-w-[115px] ${textColAlignClass}`}>
                                    المقرر / الأجزاء
                                  </th>
                                )}
                                {isCol('maxScore') && (
                                  <th className="p-2 text-center border-l border-white/15 w-16">
                                    العظمى
                                  </th>
                                )}

                                {showEvalMatrix &&
                                  (activeEvaluatorsList.length > 0 ? (
                                    activeEvaluatorsList.map(evItem => (
                                      <th
                                        key={evItem.id}
                                        className="p-2.5 text-center border-l border-white/15 min-w-[120px] bg-[#1D3F7A] text-amber-200"
                                      >
                                        <div className="text-[10px] text-blue-200 font-bold">
                                          المقيم المعتمد
                                        </div>
                                        <div className="truncate">{evItem.name}</div>
                                      </th>
                                    ))
                                  ) : (
                                    <th className="p-2.5 text-center border-l border-white/15 min-w-[120px] bg-[#1D3F7A]">
                                      درجات المقيمين
                                    </th>
                                  ))}

                                {isCol('evalDate') && (
                                  <th className="p-2 text-center border-l border-white/15 w-24 whitespace-nowrap">
                                    تاريخ التقييم
                                  </th>
                                )}
                                {isCol('evaluatorsCount') && (
                                  <th className="p-2 text-center border-l border-white/15 w-16">
                                    عدد المقيمين
                                  </th>
                                )}
                                {showSpreadCols && (
                                  <th className="p-2 text-center border-l border-white/15 w-16">
                                    أعلى درجة
                                  </th>
                                )}
                                {showSpreadCols && (
                                  <th className="p-2 text-center border-l border-white/15 w-16">
                                    أدنى درجة
                                  </th>
                                )}
                                {showSpreadCols && (
                                  <th className="p-2 text-center border-l border-white/15 w-16">
                                    الفارق
                                  </th>
                                )}
                                {isCol('averageScore') && (
                                  <th className="p-2.5 text-center border-l border-white/15 w-24 bg-amber-500/25 text-amber-200">
                                    المتوسط بين المقيمين
                                  </th>
                                )}
                                {isCol('percentage') && (
                                  <th className="p-2 text-center border-l border-white/15 w-20">
                                    النسبة المئوية
                                  </th>
                                )}
                                {isCol('grade') && (
                                  <th className="p-2.5 text-center w-28">
                                    التقدير العام
                                  </th>
                                )}
                              </tr>
                            </thead>

                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-bold">
                              {sec.rows.map((r, idx) => {
                                const isTop3 =
                                  r.rankInLevel !== null && r.rankInLevel <= 3;
                                return (
                                  <tr
                                    key={r.participant.id}
                                    className={
                                      isTop3
                                        ? 'bg-amber-50/40 dark:bg-amber-950/15'
                                        : idx % 2 === 1
                                        ? 'bg-slate-50/70 dark:bg-slate-800/30'
                                        : 'bg-white dark:bg-slate-900'
                                    }
                                  >
                                    {isCol('rankInLevel') && (
                                      <td className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800 font-black">
                                        {r.isUnmemorized ? (
                                          <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px]">
                                            غير حافظ
                                          </span>
                                        ) : r.rankInLevel !== null ? (
                                          <span
                                            className={`inline-flex items-center justify-center min-w-[28px] px-2 py-0.5 rounded-lg text-xs font-black ${
                                              r.rankInLevel === 1
                                                ? 'bg-amber-400 text-[#09152C]'
                                                : r.rankInLevel === 2
                                                ? 'bg-slate-300 text-slate-900'
                                                : r.rankInLevel === 3
                                                ? 'bg-amber-700 text-white'
                                                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                                            }`}
                                          >
                                            {r.rankInLevel}
                                          </span>
                                        ) : (
                                          <span className="text-slate-400">-</span>
                                        )}
                                      </td>
                                    )}

                                    {isCol('overallRank') && (
                                      <td className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800 font-black text-slate-600 dark:text-slate-400">
                                        {r.overallRank !== null && !r.isUnmemorized
                                          ? r.overallRank
                                          : '-'}
                                      </td>
                                    )}

                                    {isCol('requestNumber') && (
                                      <td className="p-2 text-center font-mono text-[11px] text-slate-600 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800">
                                        {r.participant.requestNumber || '-'}
                                      </td>
                                    )}

                                    {isCol('name') && (
                                      <td className={`p-2.5 border-l border-slate-200 dark:border-slate-800 font-black text-slate-900 dark:text-white text-xs sm:text-sm ${textColAlignClass}`}>
                                        <AlignedTextCell
                                          mode={reportTextAlignMode}
                                          blockWidthPx={evalAvgBlockWidths?.name}
                                        >
                                          {r.participant.name}
                                        </AlignedTextCell>
                                      </td>
                                    )}

                                    {isCol('civilId') && (
                                      <td className="p-2 text-center font-mono text-[11px] text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                                        <span dir="ltr" className="tabular-nums">
                                          {r.participant.civilId || '-'}
                                        </span>
                                      </td>
                                    )}

                                    {isCol('phone') && (
                                      <td className="p-2 text-center font-mono text-[11px] text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                                        <span dir="ltr" className="tabular-nums">
                                          {r.participant.phone || '-'}
                                        </span>
                                      </td>
                                    )}

                                    {isCol('wilayat') && (
                                      <td className="p-2 text-center text-xs text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800">
                                        {r.participant.wilayat || '-'}
                                      </td>
                                    )}

                                    {isCol('gender') && (
                                      <td className="p-2 text-center text-xs text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800">
                                        {r.participant.gender || '-'}
                                      </td>
                                    )}

                                    {isCol('level') && (
                                      <td className={`p-2.5 border-l border-slate-200 dark:border-slate-800 font-black text-slate-800 dark:text-slate-200 text-xs ${textColAlignClass}`}>
                                        <AlignedTextCell
                                          mode={reportTextAlignMode}
                                          blockWidthPx={evalAvgBlockWidths?.level}
                                        >
                                          {r.level?.name || '-'}
                                        </AlignedTextCell>
                                      </td>
                                    )}

                                    {isCol('juzsOrSurahs') && (
                                      <td className={`p-2.5 border-l border-slate-200 dark:border-slate-800 text-xs font-bold text-emerald-700 dark:text-emerald-400 ${textColAlignClass}`}>
                                        <AlignedTextCell
                                          mode={reportTextAlignMode}
                                          blockWidthPx={evalAvgBlockWidths?.juzsOrSurahs}
                                        >
                                          {r.participant.juzsOrSurahs || r.level?.juzsOrSurahs || '-'}
                                        </AlignedTextCell>
                                      </td>
                                    )}

                                    {isCol('maxScore') && (
                                      <td className="p-2 text-center border-l border-slate-200 dark:border-slate-800 font-black text-slate-600 dark:text-slate-400">
                                        {r.maxScore}
                                      </td>
                                    )}

                                    {/* أعمدة درجات كل مقيم على حدة */}
                                    {showEvalMatrix &&
                                      (activeEvaluatorsList.length > 0 ? (
                                        activeEvaluatorsList.map(evItem => {
                                          const evRecord = r.evaluations.find(
                                            e => Number(e.evaluatorId) === Number(evItem.id)
                                          );
                                          return (
                                            <td
                                              key={evItem.id}
                                              className="p-2 text-center border-l border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/20"
                                            >
                                              {evRecord ? (
                                                evRecord.isUnmemorized ? (
                                                  <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 font-black text-[10px]">
                                                    غير حافظ (0)
                                                  </span>
                                                ) : (
                                                  <div className="space-y-1">
                                                    <div className="font-black text-sm text-[#09152C] dark:text-amber-300">
                                                      {evRecord.totalScore}
                                                      <span className="text-[10px] text-slate-400 font-bold">
                                                        /{r.maxScore}
                                                      </span>
                                                    </div>
                                                    {Array.isArray(evRecord.segments) &&
                                                      evRecord.segments.length > 0 && (
                                                        <div className="flex flex-wrap justify-center gap-0.5">
                                                          {evRecord.segments.map(
                                                            (seg, sIdx) => (
                                                              <span
                                                                key={sIdx}
                                                                className="px-1 py-0.2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[9px] text-slate-600 dark:text-slate-300"
                                                              >
                                                                م
                                                                {seg.segmentNumber ||
                                                                  sIdx + 1}
                                                                :
                                                                {seg.isUnmemorized
                                                                  ? '0'
                                                                  : seg.score}
                                                              </span>
                                                            )
                                                          )}
                                                        </div>
                                                      )}
                                                  </div>
                                                )
                                              ) : (
                                                <span className="text-slate-300 dark:text-slate-600 text-xs">
                                                  —
                                                </span>
                                              )}
                                            </td>
                                          );
                                        })
                                      ) : (
                                        <td className="p-2 text-center border-l border-slate-200 dark:border-slate-800 text-slate-400">
                                          —
                                        </td>
                                      ))}

                                    {isCol('evalDate') && (
                                      <td
                                        className="p-2 text-center border-l border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap"
                                        title={
                                          r.evaluationDateTimeDisplay !== '-'
                                            ? r.evaluationDateTimeDisplay
                                            : undefined
                                        }
                                      >
                                        <span dir="ltr" className="inline-block tabular-nums">
                                          {r.evaluationDateDisplay}
                                        </span>
                                      </td>
                                    )}

                                    {isCol('evaluatorsCount') && (
                                      <td className="p-2 text-center border-l border-slate-200 dark:border-slate-800 font-black">
                                        <span
                                          className={`px-2 py-0.5 rounded-lg text-[11px] ${
                                            r.evaluationsCount > 1
                                              ? 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-300'
                                              : r.evaluationsCount === 1
                                              ? 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200'
                                              : 'text-slate-400'
                                          }`}
                                        >
                                          {r.evaluationsCount}
                                        </span>
                                      </td>
                                    )}

                                    {showSpreadCols && (
                                      <td className="p-2 text-center border-l border-slate-200 dark:border-slate-800 font-black text-emerald-700 dark:text-emerald-400">
                                        {r.highestEvalScore !== null
                                          ? r.highestEvalScore
                                          : '-'}
                                      </td>
                                    )}

                                    {showSpreadCols && (
                                      <td className="p-2 text-center border-l border-slate-200 dark:border-slate-800 font-black text-amber-800 dark:text-amber-400">
                                        {r.lowestEvalScore !== null ? r.lowestEvalScore : '-'}
                                      </td>
                                    )}

                                    {showSpreadCols && (
                                      <td className="p-2 text-center border-l border-slate-200 dark:border-slate-800 font-black text-slate-700 dark:text-slate-300">
                                        {r.evaluationsCount > 1 ? (
                                          <span
                                            className={
                                              r.evalSpread > 5
                                                ? 'text-red-600 font-black'
                                                : 'text-slate-600 dark:text-slate-300'
                                            }
                                          >
                                            {r.evalSpread}
                                          </span>
                                        ) : (
                                          <span className="text-slate-300">-</span>
                                        )}
                                      </td>
                                    )}

                                    {isCol('averageScore') && (
                                      <td className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800 bg-amber-50/60 dark:bg-amber-950/20">
                                        {r.isUnmemorized ? (
                                          <span className="text-red-600 font-black text-xs">
                                            0 (غير حافظ)
                                          </span>
                                        ) : r.averageScore !== null ? (
                                          <div>
                                            <span className="text-base font-black text-[#09152C] dark:text-amber-300">
                                              {r.averageScore}
                                            </span>
                                            <span className="text-[10px] text-slate-500 font-bold block">
                                              من {r.maxScore}
                                            </span>
                                          </div>
                                        ) : (
                                          <span className="text-slate-400">-</span>
                                        )}
                                      </td>
                                    )}

                                    {isCol('percentage') && (
                                      <td className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800 font-black text-emerald-800 dark:text-emerald-300 text-xs">
                                        {r.percentage !== null && !r.isUnmemorized
                                          ? `${r.percentage}%`
                                          : '-'}
                                      </td>
                                    )}

                                    {isCol('grade') && (
                                      <td className="p-2.5 text-center">
                                        <span
                                          className={`inline-block px-2 py-0.5 rounded-lg border text-[10px] font-black ${r.gradeInfo.badgeClass}`}
                                        >
                                          {r.gradeInfo.label}
                                        </span>
                                      </td>
                                    )}
                                  </tr>
                                );
                              })}

                              {sec.rows.length === 0 && (
                                <tr>
                                  <td
                                    colSpan={totalCols}
                                    className="p-8 text-center text-slate-500 font-black text-sm"
                                  >
                                    لا توجد بيانات مطابقة لنطاق الفلترة المختار حالياً
                                  </td>
                                </tr>
                              )}
                            </tbody>

                            {/* صف تذييل الجدول: متوسط درجات كل مقيم على حدة + المتوسط العام */}
                            {sec.rows.length > 0 && (g3Count > 0 || g4Count > 0) && (
                              <tfoot>
                                <tr className="bg-slate-100 dark:bg-slate-800 border-t-2 border-[#09152C]/40 font-black text-xs text-[#09152C] dark:text-amber-200">
                                  {prefixFooterSpan > 0 && (
                                    <td
                                      colSpan={prefixFooterSpan}
                                      className="p-3 text-left border-l border-slate-300 dark:border-slate-700"
                                    >
                                      متوسط الدرجات الممنوحة من كل مقيم{' '}
                                      {sec.isSingleLevel ? `(${sec.levelName})` : '(لجميع المتسابقين)'}:
                                    </td>
                                  )}

                                  {showEvalMatrix &&
                                    (activeEvaluatorsList.length > 0 ? (
                                      activeEvaluatorsList.map(evItem => {
                                        const evScores = sec.rows
                                          .map(r =>
                                            r.evaluations.find(
                                              e =>
                                                Number(e.evaluatorId) === Number(evItem.id) &&
                                                !e.isUnmemorized
                                            )
                                          )
                                          .filter(Boolean)
                                          .map(e => Number(e!.totalScore || 0));

                                        const evAvg =
                                          evScores.length > 0
                                            ? Number(
                                                (
                                                  evScores.reduce((a, b) => a + b, 0) /
                                                  evScores.length
                                                ).toFixed(2)
                                              )
                                            : null;

                                        return (
                                          <td
                                            key={evItem.id}
                                            className="p-2.5 text-center border-l border-slate-300 dark:border-slate-700 bg-slate-200/60 dark:bg-slate-700/50"
                                          >
                                            {evAvg !== null ? (
                                              <div>
                                                <span className="text-sm font-black text-[#09152C] dark:text-amber-300">
                                                  {evAvg}
                                                </span>
                                                <span className="block text-[10px] text-slate-500 dark:text-slate-300">
                                                  ({evScores.length} متسابق)
                                                </span>
                                              </div>
                                            ) : (
                                              <span className="text-slate-400">-</span>
                                            )}
                                          </td>
                                        );
                                      })
                                    ) : (
                                      <td className="p-2.5 text-center border-l border-slate-300 dark:border-slate-700">
                                        -
                                      </td>
                                    ))}

                                  {g4SummaryPrefixCount > 0 && (
                                    <td
                                      colSpan={g4SummaryPrefixCount}
                                      className="p-2.5 text-left border-l border-slate-300 dark:border-slate-700"
                                    >
                                      المتوسط العام المعتمد:
                                    </td>
                                  )}
                                  {isCol('averageScore') && (
                                    <td className="p-2.5 text-center border-l border-slate-300 dark:border-slate-700 bg-amber-200/70 dark:bg-amber-950/40 text-sm sm:text-base font-black text-[#09152C] dark:text-amber-300">
                                      {sectionOverallAvg !== null ? sectionOverallAvg : '-'}
                                    </td>
                                  )}
                                  {isCol('percentage') && (
                                    <td className="p-2.5 text-center border-l border-slate-300 dark:border-slate-700 text-emerald-800 dark:text-emerald-300">
                                      -
                                    </td>
                                  )}
                                  {isCol('grade') && (
                                    <td className="p-2.5 text-center">معتمد</td>
                                  )}
                                </tr>
                              </tfoot>
                            )}
                          </table>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}

          {/* خانة الاعتماد والتوقيعات الرسمية */}
          <div className={`${evalAvgWrapperClass} pt-8 mt-6 border-t-2 border-amber-400/60 grid grid-cols-3 gap-3 sm:gap-4 text-center text-xs sm:text-sm font-black text-slate-900 dark:text-slate-200`}>
            <div className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
              <p>أعضاء لجنة التقييم والتحكيم</p>
              <p className="mt-7 text-slate-400 font-bold">
                التوقيع: ...................
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
              <p>رئيس لجنة المسابقة</p>
              <p className="mt-7 text-slate-400 font-bold">
                التوقيع: ...................
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
              <p>يعتمد / مدير الإدارة</p>
              <p className="mt-7 text-slate-400 font-bold">
                التوقيع: ...................
              </p>
            </div>
          </div>
        </div>
        );
      })()}

      {/* ================ 3. تبويب كشف الدرجات الشامل والفرز المتقدم ================ */}
      {reportSubTab === 'table' && (() => {
        const visSetTbl = new Set<ReportTableColumnKey>(visibleTableColumns);
        const hasWideTableCol =
          visSetTbl.has('segmentAverages') ||
          visSetTbl.has('evaluatorScores') ||
          visSetTbl.has('juzsOrSurahs');
        const tblColsActiveCount = visibleTableColumns.length;
        const isTableCompact = !hasWideTableCol && tblColsActiveCount <= 4;
        const tableWrapperClass =
          hasWideTableCol || tblColsActiveCount >= 6
            ? 'w-full'
            : tblColsActiveCount <= 2
            ? 'w-full max-w-[600px] mx-auto'
            : tblColsActiveCount <= 4
            ? 'w-full max-w-2xl mx-auto'
            : 'w-full max-w-4xl mx-auto';

        return (
        <div
          id="official-report-table-container"
          dir="rtl"
          style={{
            letterSpacing: '0px',
            fontFamily: "'Tajawal', 'Cairo', 'Amiri', sans-serif",
          }}
          className="bg-white dark:bg-slate-900 p-4 sm:p-7 rounded-3xl border-2 border-amber-300/80 dark:border-slate-800 shadow-xl space-y-5 print:border-none print:p-0 print:shadow-none"
        >
          {/* الديباجة الرسمية ونص الموسم */}
          <div className={tableWrapperClass}>
            <OfficialReportHeader
              compact={isTableCompact}
              seasonText={comp.seasonText}
              compName={comp.name}
              reportTitle="كشف الدرجات والنتائج التفصيلي العام"
              reportSubtitle="سجل شامل متعدد الحقول لنتائج المتسابقين ودرجات المقيمين والمقاطع والنسب المئوية"
              metaStats={reportHeaderStats}
            />
          </div>

          {/* تنبيه وعرض إمكانية استبعاد غير الحافظين */}
          {unmemorizedStudentsCount > 0 && (
            <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-300 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 shadow-2xs no-print">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="text-red-600 shrink-0" size={20} />
                <div>
                  <div className="text-xs sm:text-sm font-black text-red-950 dark:text-red-200">
                    يوجد ({unmemorizedStudentsCount}) متسابق مصنف «غير حافظ»
                  </div>
                  <p className="text-[11px] text-red-800 dark:text-red-300 font-bold">
                    يمكنك فرزهم في الكشف أدناه أو إخراجهم واستبعادهم من المسابقة
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setExcludeParticipantTarget('all')}
                className="min-h-[38px] px-3.5 py-1.5 bg-red-600 hover:bg-red-700 text-white font-black text-xs rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Trash2 size={14} />
                <span>
                  استبعاد جميع غير الحافظين ({unmemorizedStudentsCount})
                </span>
              </button>
            </div>
          )}

          {/* أدوات التصدير وحالة النتائج (تحديد الأعمدة موحد في الشريط العلوي لجميع التقارير) */}
          <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3 no-print">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="text-xs font-black text-slate-700 dark:text-slate-200 flex items-center gap-2">
                <FileText size={15} className="text-emerald-700 shrink-0" />
                <span>
                  الأعمدة الظاهرة الآن: {visibleTableColumns.length} من {ALL_REPORT_TABLE_COLUMNS.length}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setTopModalPresetSource('table');
                    setShowTopPerformersExportModal(true);
                  }}
                  className="min-h-[44px] sm:min-h-[40px] px-3.5 py-2 rounded-xl bg-gradient-to-l from-[#09152C] to-[#163363] hover:opacity-95 text-amber-300 border border-amber-400/60 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                >
                  <Crown size={15} className="shrink-0" />
                  <span>تصدير هذا الفرز المخصص (Excel / PDF)</span>
                </button>
                <button
                  type="button"
                  onClick={exportExcel}
                  className="min-h-[44px] sm:min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                >
                  <FileSpreadsheet size={15} />
                  <span>تصدير Excel</span>
                </button>
                <button
                  type="button"
                  disabled={isExportingPdf}
                  onClick={() =>
                    exportToPdf(
                      'official-report-table-container',
                      `كشف_درجات_${comp.name}`,
                      visibleTableColumns.length > 5 ||
                        visibleTableColumns.includes('segmentAverages') ||
                        visibleTableColumns.includes('evaluatorScores')
                    )
                  }
                  className="min-h-[44px] sm:min-h-[40px] px-3.5 py-2 rounded-xl bg-[#09152C] hover:bg-[#163363] text-amber-300 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                >
                  <Download size={15} />
                  <span>تصدير PDF</span>
                </button>
              </div>
            </div>

            {/* أزرار الحالات السريعة مع إبراز خيار النتائج المتوفرة */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {[
                {
                  id: 'available',
                  label: `النتائج المتوفرة المرصودة (${evaluatedStudentsCount})`,
                },
                {
                  id: 'all',
                  label: `جميع المسجلين (${baseFilteredResults.length})`,
                },
                {
                  id: 'memorized',
                  label: `الحافظون المتقنون (${memorizedStudentsCount})`,
                },
                {
                  id: 'multi_evaluated',
                  label: `تقييم مشترك أكثر من مقيم (${multiEvaluatedCount})`,
                },
                {
                  id: 'unmemorized',
                  label: `غير الحافظين (${unmemorizedStudentsCount})`,
                },
                {
                  id: 'not_evaluated',
                  label: `بانتظار التقييم (${totalStudentsCount - evaluatedStudentsCount})`,
                },
              ].map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setEvalStatusFilter(tab.id as any)}
                  className={`min-h-[44px] sm:min-h-[38px] px-3.5 py-1.5 rounded-xl font-black text-xs tabular-nums transition cursor-pointer ${
                    effectiveStatusFilter === tab.id
                      ? 'bg-[#09152C] text-amber-300 shadow-xs border border-amber-400/50'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* الجدول الشامل ذو العناوين المتعددة والتنسيق الرسمي الفاخر */}
          {(() => {
            if (visibleTableColumns.length === 0) {
              return (
                <div className="p-8 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 text-center space-y-3">
                  <p className="text-sm font-black text-slate-700 dark:text-slate-200">
                    تم إخفاء جميع الأعمدة حالياً — اضغط على «إظهار الكل» أو اختر الأعمدة المطلوبة من زر تحديد الأعمدة أعلاه
                  </p>
                  <button
                    type="button"
                    onClick={() => setVisibleTableColumns([...ALL_REPORT_TABLE_COLUMNS])}
                    className="min-h-[42px] px-5 py-2 rounded-xl bg-[#09152C] text-amber-300 font-black text-xs cursor-pointer shadow-xs"
                  >
                    إظهار كافة الأعمدة ({ALL_REPORT_TABLE_COLUMNS.length})
                  </button>
                </div>
              );
            }
            const visibleSet = new Set<ReportTableColumnKey>(visibleTableColumns);
            const isCol = (k: ReportTableColumnKey) => visibleSet.has(k);
            const g1Count = (['rankInLevel', 'overallRank'] as ReportTableColumnKey[]).filter(isCol).length;
            const g2Count = (['requestNumber', 'name', 'civilId', 'phone', 'wilayat', 'gender', 'level', 'juzsOrSurahs', 'registrationDate'] as ReportTableColumnKey[]).filter(isCol).length;
            const g3Count = (['evaluatorsCount', 'evaluatorScores', 'segmentAverages', 'evalDate'] as ReportTableColumnKey[]).filter(isCol).length;
            const g4Count = (['maxScore', 'deductions', 'averageScore', 'percentage', 'grade'] as ReportTableColumnKey[]).filter(isCol).length;
            const totalColSpan = 1 + g1Count + g2Count + g3Count + g4Count + 1;

            const measureTableBlockWidths = (rowsList: (typeof filteredResults)) =>
              reportTextAlignMode === 'center_right'
                ? {
                    name: measureTextBlockWidthPx(
                      rowsList.map(x => x.participant.name),
                      { fontSizePx: 14, isBold: true, maxWidthPx: 460 }
                    ),
                    level: measureTextBlockWidthPx(
                      rowsList.map(x => x.level?.name || '-'),
                      { fontSizePx: 12, isBold: true, maxWidthPx: 340 }
                    ),
                    juzsOrSurahs: measureTextBlockWidthPx(
                      rowsList.map(
                        x => x.participant.juzsOrSurahs || x.level?.juzsOrSurahs || '-'
                      ),
                      { fontSizePx: 12, isBold: true, maxWidthPx: 320 }
                    ),
                  }
                : undefined;

            const renderParticipantRow = (
              r: (typeof filteredResults)[number],
              idx: number,
              tblBlockWidths?: { name: number; level: number; juzsOrSurahs: number }
            ) => {
              const displayRank =
                selectedLevelId !== 'all' || filterLevels.length === 1
                  ? r.rankInLevel
                  : r.overallRank;
              return (
                <tr
                  key={r.participant.id}
                  className={
                    displayRank !== null && displayRank <= 3
                      ? 'bg-amber-50/45 dark:bg-amber-950/15 hover:bg-amber-50/70'
                      : idx % 2 === 1
                      ? 'bg-slate-50/60 dark:bg-slate-800/30 hover:bg-slate-100/70'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }
                >
                  {/* خانة تحديد التقييم للحذف المجمع */}
                  <td className="p-2 text-center border-l border-slate-200 dark:border-slate-800 no-print">
                    {r.evaluations.length > 0 ? (
                      <input
                        type="checkbox"
                        checked={r.evaluations.every(ev =>
                          selectedEvalIds.has(String(ev.id))
                        )}
                        onChange={e => {
                          const checked = e.target.checked;
                          setSelectedEvalIds(prev => {
                            const next = new Set(prev);
                            r.evaluations.forEach(ev => {
                              if (checked) next.add(String(ev.id));
                              else next.delete(String(ev.id));
                            });
                            return next;
                          });
                        }}
                        className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                        title="تحديد تقييمات هذا المتسابق"
                      />
                    ) : (
                      <span className="text-slate-300 dark:text-slate-700 text-xs">-</span>
                    )}
                  </td>

                  {/* المركز في المستوى */}
                  {isCol('rankInLevel') && (
                    <td className="p-2.5 text-center font-black border-l border-slate-200 dark:border-slate-800">
                      {r.isUnmemorized ? (
                        <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 text-[10px]">
                          غير حافظ
                        </span>
                      ) : r.rankInLevel !== null ? (
                        <span
                          className={`inline-flex items-center justify-center min-w-[30px] px-2 py-0.5 rounded-xl text-xs font-black ${
                            r.rankInLevel === 1
                              ? 'bg-amber-400 text-[#09152C] shadow-2xs'
                              : r.rankInLevel === 2
                              ? 'bg-slate-300 text-slate-900'
                              : r.rankInLevel === 3
                              ? 'bg-amber-700 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {r.rankInLevel === 1
                            ? '1 🥇'
                            : r.rankInLevel === 2
                            ? '2 🥈'
                            : r.rankInLevel === 3
                            ? '3 🥉'
                            : r.rankInLevel}
                        </span>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                  )}

                  {/* الترتيب العام */}
                  {isCol('overallRank') && (
                    <td className="p-2.5 text-center font-black text-slate-600 dark:text-slate-400 border-l border-slate-200 dark:border-slate-800">
                      {r.overallRank !== null && !r.isUnmemorized ? r.overallRank : '-'}
                    </td>
                  )}

                  {/* رقم الطلب */}
                  {isCol('requestNumber') && (
                    <td className="p-2 text-center font-mono text-[11px] text-slate-600 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800">
                      {r.participant.requestNumber || '-'}
                    </td>
                  )}

                  {/* الاسم الكامل (عمود مستقل) */}
                  {isCol('name') && (
                    <td className={`p-2.5 font-black text-slate-900 dark:text-white text-xs sm:text-sm border-l border-slate-200 dark:border-slate-800 ${textColAlignClass}`}>
                      <AlignedTextCell
                        mode={reportTextAlignMode}
                        blockWidthPx={tblBlockWidths?.name}
                      >
                        {r.participant.name}
                      </AlignedTextCell>
                    </td>
                  )}

                  {/* الرقم المدني (عمود مستقل) */}
                  {isCol('civilId') && (
                    <td className="p-2 text-center font-mono text-[11px] text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                      <span dir="ltr" className="tabular-nums">
                        {r.participant.civilId || '-'}
                      </span>
                    </td>
                  )}

                  {/* رقم الهاتف (عمود مستقل) */}
                  {isCol('phone') && (
                    <td className="p-2 text-center font-mono text-[11px] text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                      <span dir="ltr" className="tabular-nums">
                        {r.participant.phone || '-'}
                      </span>
                    </td>
                  )}

                  {/* الولاية */}
                  {isCol('wilayat') && (
                    <td className="p-2 text-center text-xs text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800">
                      {r.participant.wilayat || '-'}
                    </td>
                  )}

                  {/* الجنس */}
                  {isCol('gender') && (
                    <td className="p-2 text-center text-xs text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800">
                      {r.participant.gender || '-'}
                    </td>
                  )}

                  {/* المستوى */}
                  {isCol('level') && (
                    <td className={`p-2.5 font-black text-slate-800 dark:text-slate-200 text-xs border-l border-slate-200 dark:border-slate-800 ${textColAlignClass}`}>
                      <AlignedTextCell
                        mode={reportTextAlignMode}
                        blockWidthPx={tblBlockWidths?.level}
                      >
                        {r.level?.name}
                      </AlignedTextCell>
                    </td>
                  )}

                  {/* المقرر والأجزاء */}
                  {isCol('juzsOrSurahs') && (
                    <td className={`p-2.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 border-l border-slate-200 dark:border-slate-800 ${textColAlignClass}`}>
                      <AlignedTextCell
                        mode={reportTextAlignMode}
                        blockWidthPx={tblBlockWidths?.juzsOrSurahs}
                      >
                        {r.participant.juzsOrSurahs || r.level?.juzsOrSurahs}
                      </AlignedTextCell>
                    </td>
                  )}

                  {/* تاريخ التسجيل (عمود مستقل) */}
                  {isCol('registrationDate') && (
                    <td className="p-2 text-center font-mono text-[11px] text-slate-600 dark:text-slate-400 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                      <span dir="ltr" className="tabular-nums">
                        {r.participant.registrationDate
                          ? r.participant.registrationDate.split(' ')[0]
                          : '-'}
                      </span>
                    </td>
                  )}

                  {/* عدد المقيمين */}
                  {isCol('evaluatorsCount') && (
                    <td className="p-2 text-center border-l border-slate-200 dark:border-slate-800 font-black">
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[11px] ${
                          r.evaluationsCount > 1
                            ? 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-300'
                            : r.evaluationsCount === 1
                            ? 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200'
                            : 'text-slate-400'
                        }`}
                      >
                        {r.evaluationsCount}
                      </span>
                    </td>
                  )}

                  {/* درجات المقيمين */}
                  {isCol('evaluatorScores') && (
                    <td className="p-2 border-l border-slate-200 dark:border-slate-800">
                      {r.evaluations.length > 0 ? (
                        <div className="space-y-1">
                          {r.evaluations.map((ev, evIdx) => (
                            <div
                              key={ev.id || evIdx}
                              className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2"
                            >
                              <span className="truncate text-slate-700 dark:text-slate-300">
                                {getEvaluatorName(
                                  ev.evaluatorId,
                                  ev.evaluatorName
                                )}
                              </span>
                              <strong className="text-emerald-800 dark:text-amber-300 font-black shrink-0">
                                {ev.isUnmemorized
                                  ? '0 (غير حافظ)'
                                  : `${ev.totalScore} / ${r.maxScore}`}
                              </strong>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="text-slate-400 font-bold text-xs">
                          بانتظار التقييم
                        </span>
                      )}
                    </td>
                  )}

                  {/* متوسطات المقاطع */}
                  {isCol('segmentAverages') && (
                    <td className="p-2 border-l border-slate-200 dark:border-slate-800">
                      {r.evaluations.length > 0 && !r.isUnmemorized ? (
                        <div className="flex flex-wrap gap-1">
                          {r.segmentAverages.map((segAvg, sIdx) => (
                            <span
                              key={sIdx}
                              className="px-1.5 py-0.5 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-black text-slate-700 dark:text-slate-200"
                            >
                              م{sIdx + 1}: {segAvg !== null ? segAvg : '-'}
                            </span>
                          ))}
                        </div>
                      ) : r.isUnmemorized ? (
                        <span className="text-red-600 text-[11px] font-black">
                          غير حافظ للمقرر
                        </span>
                      ) : (
                        <span className="text-slate-300 text-xs">—</span>
                      )}
                    </td>
                  )}

                  {/* تاريخ التقييم */}
                  {isCol('evalDate') && (
                    <td
                      className="p-2 text-center border-l border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap"
                      title={
                        r.evaluationDateTimeDisplay !== '-'
                          ? r.evaluationDateTimeDisplay
                          : undefined
                      }
                    >
                      <span dir="ltr" className="inline-block tabular-nums">
                        {r.evaluationDateDisplay}
                      </span>
                    </td>
                  )}

                  {/* الدرجة العظمى */}
                  {isCol('maxScore') && (
                    <td className="p-2 text-center border-l border-slate-200 dark:border-slate-800 font-black text-slate-600 dark:text-slate-400">
                      {r.maxScore}
                    </td>
                  )}

                  {/* إجمالي الخصم */}
                  {isCol('deductions') && (
                    <td className="p-2 text-center border-l border-slate-200 dark:border-slate-800 font-black text-red-600 dark:text-red-400">
                      {r.isUnmemorized
                        ? r.maxScore
                        : r.totalDeductions !== null
                        ? r.totalDeductions
                        : '-'}
                    </td>
                  )}

                  {/* المتوسط النهائي */}
                  {isCol('averageScore') && (
                    <td className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800 bg-amber-50/40 dark:bg-amber-950/15">
                      {r.isUnmemorized ? (
                        <span className="text-red-600 font-black text-xs">
                          0
                        </span>
                      ) : r.averageScore !== null ? (
                        <div>
                          <span className="text-[#09152C] dark:text-amber-300 font-black text-sm sm:text-base">
                            {r.averageScore}
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                  )}

                  {/* النسبة المئوية */}
                  {isCol('percentage') && (
                    <td className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800">
                      {r.percentage !== null && !r.isUnmemorized ? (
                        <div className="space-y-1">
                          <span className="font-black text-emerald-800 dark:text-emerald-300 text-xs block">
                            {r.percentage}%
                          </span>
                          <div className="w-14 mx-auto h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                            <div
                              className={`h-full ${r.gradeInfo.barClass}`}
                              style={{
                                width: `${Math.min(100, r.percentage)}%`,
                              }}
                            />
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                  )}

                  {/* التقدير العام */}
                  {isCol('grade') && (
                    <td className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-xl border text-[11px] font-black ${r.gradeInfo.badgeClass}`}
                      >
                        {r.gradeInfo.label}
                      </span>
                    </td>
                  )}

                  {/* إجراءات */}
                  <td className="p-2 text-center no-print">
                    <div className="flex items-center justify-center gap-1">
                      {r.evaluations.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setDetailParticipantId(r.participant.id)
                          }
                          className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 dark:bg-slate-800 text-emerald-800 dark:text-emerald-300 font-black text-[10px] rounded-lg transition cursor-pointer border border-emerald-200 dark:border-slate-700"
                        >
                          التفاصيل
                        </button>
                      )}
                      {r.evaluations.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setDeleteConfirmParticipantId(r.participant.id)
                          }
                          className="px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 font-black text-[10px] rounded-lg transition cursor-pointer border border-rose-200 dark:border-rose-900 flex items-center gap-1"
                          title="حذف تقييمات هذا المتسابق"
                        >
                          <Trash2 size={11} />
                          <span>حذف</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedParticipantForCert(r.participant.id);
                          setReportSubTab('certificate');
                        }}
                        className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 font-black text-[10px] rounded-lg transition cursor-pointer border border-amber-200"
                        title="عرض بطاقة النتيجة الرسمية"
                      >
                        البطاقة
                      </button>
                    </div>
                  </td>
                </tr>
              );
            };

            const renderTableThead = (sectionRows: (typeof filteredResults)[number][]) => (
              <thead>
                {/* الصف الأول: عناوين المجموعات الرئيسية */}
                <tr className="bg-[#09152C] text-amber-300 font-black border-b border-amber-400/50 text-xs">
                  <th
                    rowSpan={2}
                    className="p-2 text-center border-l border-white/15 w-10 bg-[#071022] no-print"
                  >
                    <input
                      type="checkbox"
                      checked={
                        sectionRows.some(r => r.evaluations.length > 0) &&
                        sectionRows
                          .filter(r => r.evaluations.length > 0)
                          .every(r =>
                            r.evaluations.every(ev => selectedEvalIds.has(String(ev.id)))
                          )
                      }
                      onChange={e => {
                        const checked = e.target.checked;
                        setSelectedEvalIds(prev => {
                          const next = new Set(prev);
                          sectionRows.forEach(r => {
                            r.evaluations.forEach(ev => {
                              if (checked) next.add(String(ev.id));
                              else next.delete(String(ev.id));
                            });
                          });
                          return next;
                        });
                      }}
                      className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                      title="تحديد أو إلغاء تحديد كافة التقييمات الظاهرة في هذا القسم"
                    />
                  </th>
                  {g1Count > 0 && (
                    <th
                      colSpan={g1Count}
                      className="p-2.5 text-center border-l border-white/15 bg-[#071022]"
                    >
                      المركز والترتيب
                    </th>
                  )}
                  {g2Count > 0 && (
                    <th
                      colSpan={g2Count}
                      className="p-2.5 text-center border-l border-white/15"
                    >
                      بيانات المتسابق الكاملة والمستوى القرآني
                    </th>
                  )}
                  {g3Count > 0 && (
                    <th
                      colSpan={g3Count}
                      className="p-2.5 text-center border-l border-white/15 bg-[#12264A]"
                    >
                      تفصيل درجات المقيمين ومتوسطات المقاطع
                    </th>
                  )}
                  {g4Count > 0 && (
                    <th
                      colSpan={g4Count}
                      className="p-2.5 text-center border-l border-white/15 bg-[#09152C]"
                    >
                      الدرجة النهائية المعتمدة والتقدير العام
                    </th>
                  )}
                  <th
                    rowSpan={2}
                    className="p-2.5 text-center w-24 no-print bg-[#071022]"
                  >
                    إجراءات
                  </th>
                </tr>

                {/* الصف الثاني: عناوين الحقول الفرعية المتعددة */}
                <tr className="bg-[#163363] text-white font-black border-b-2 border-amber-400 text-[11px]">
                  {isCol('rankInLevel') && (
                    <th className="p-2 text-center border-l border-white/15 w-16">
                      بالمستوى
                    </th>
                  )}
                  {isCol('overallRank') && (
                    <th className="p-2 text-center border-l border-white/15 w-14">
                      العام
                    </th>
                  )}
                  {isCol('requestNumber') && (
                    <th className="p-2 text-center border-l border-white/15 w-20">
                      رقم الطلب
                    </th>
                  )}
                  {isCol('name') && (
                    <th className={`p-2.5 border-l border-white/15 min-w-[145px] ${textColAlignClass}`}>
                      الاسم الكامل
                    </th>
                  )}
                  {isCol('civilId') && (
                    <th className="p-2 text-center border-l border-white/15 w-24 whitespace-nowrap">
                      الرقم المدني
                    </th>
                  )}
                  {isCol('phone') && (
                    <th className="p-2 text-center border-l border-white/15 w-24 whitespace-nowrap">
                      رقم الهاتف
                    </th>
                  )}
                  {isCol('wilayat') && (
                    <th className="p-2 text-center border-l border-white/15 w-20">
                      الولاية
                    </th>
                  )}
                  {isCol('gender') && (
                    <th className="p-2 text-center border-l border-white/15 w-16">
                      الجنس
                    </th>
                  )}
                  {isCol('level') && (
                    <th className={`p-2.5 border-l border-white/15 min-w-[110px] ${textColAlignClass}`}>
                      مستوى المشاركة
                    </th>
                  )}
                  {isCol('juzsOrSurahs') && (
                    <th className={`p-2.5 border-l border-white/15 min-w-[115px] ${textColAlignClass}`}>
                      المقرر / الأجزاء
                    </th>
                  )}
                  {isCol('registrationDate') && (
                    <th className="p-2 text-center border-l border-white/15 w-24 whitespace-nowrap">
                      تاريخ التسجيل
                    </th>
                  )}
                  {isCol('evaluatorsCount') && (
                    <th className="p-2 text-center border-l border-white/15 w-16 bg-[#1D3F7A]">
                      المقيمون
                    </th>
                  )}
                  {isCol('evaluatorScores') && (
                    <th className={`p-2.5 border-l border-white/15 min-w-[165px] bg-[#1D3F7A] ${textColAlignClass}`}>
                      درجات المقيمين
                    </th>
                  )}
                  {isCol('segmentAverages') && (
                    <th className="p-2.5 border-l border-white/15 min-w-[155px] bg-[#1D3F7A]">
                      متوسطات المقاطع
                    </th>
                  )}
                  {isCol('evalDate') && (
                    <th className="p-2 text-center border-l border-white/15 w-24 bg-[#1D3F7A] whitespace-nowrap">
                      تاريخ التقييم
                    </th>
                  )}
                  {isCol('maxScore') && (
                    <th className="p-2 text-center border-l border-white/15 w-16">
                      العظمى
                    </th>
                  )}
                  {isCol('deductions') && (
                    <th className="p-2 text-center border-l border-white/15 w-16">
                      الخصم
                    </th>
                  )}
                  {isCol('averageScore') && (
                    <th className="p-2.5 text-center border-l border-white/15 w-24 bg-amber-500/20 text-amber-200">
                      المتوسط النهائي
                    </th>
                  )}
                  {isCol('percentage') && (
                    <th className="p-2 text-center border-l border-white/15 w-20">
                      النسبة المئوية
                    </th>
                  )}
                  {isCol('grade') && (
                    <th className="p-2.5 text-center border-l border-white/15 w-32">
                      التقدير العام
                    </th>
                  )}
                </tr>
              </thead>
            );

            if (levelPageBreakMode === 'separate_per_level' && filteredResults.length > 0) {
              const sections = (() => {
                if (tableTopNMode === 'custom' && tableLevelSections && tableLevelSections.length > 0) {
                  return tableLevelSections;
                }
                const orderedLevels = [...(comp.levels || [])];
                const knownIds = new Set(orderedLevels.map(l => Number(l.id)));
                const groupedMap = new Map<number, typeof filteredResults>();
                filteredResults.forEach(r => {
                  const lid = Number(r.effectiveLevelId);
                  const list = groupedMap.get(lid) || [];
                  list.push(r);
                  groupedMap.set(lid, list);
                });
                const out: {
                  levelId: number;
                  levelName: string;
                  maxScore: number;
                  totalInLevel: number;
                  rows: typeof filteredResults;
                }[] = [];
                orderedLevels.forEach(lvl => {
                  const rows = groupedMap.get(Number(lvl.id)) || [];
                  if (rows.length > 0) {
                    out.push({
                      levelId: Number(lvl.id),
                      levelName: lvl.name,
                      maxScore: lvl.maxScore || 100,
                      totalInLevel: rows.length,
                      rows,
                    });
                  }
                });
                groupedMap.forEach((rows, lid) => {
                  if (!knownIds.has(lid) && rows.length > 0) {
                    out.push({
                      levelId: lid,
                      levelName: rows[0]?.level?.name || `المستوى #${lid}`,
                      maxScore: rows[0]?.maxScore || 100,
                      totalInLevel: rows.length,
                      rows,
                    });
                  }
                });
                return out;
              })();

              return (
                <div className={`${tableWrapperClass} space-y-6`}>
                  {sections.map((sec, secIdx) => {
                    const shouldStartNewPage = secIdx > 0;
                    const secBlockWidths = measureTableBlockWidths(sec.rows);
                    return (
                      <div
                        key={sec.levelId}
                        data-pdf-page-break={shouldStartNewPage ? 'before' : undefined}
                        className={
                          shouldStartNewPage
                            ? 'pdf-level-break-before space-y-4 pt-2'
                            : 'space-y-3'
                        }
                      >
                        {shouldStartNewPage && (
                          <OfficialReportHeader
                            compact={isTableCompact}
                            seasonText={comp.seasonText}
                            compName={comp.name}
                            reportTitle={`كشف الدرجات والنتائج التفصيلي — ${sec.levelName}`}
                            reportSubtitle={`سجل تفصيلي لنتائج متسابقي ${sec.levelName} ودرجات المقيمين والمقاطع والنسب المئوية`}
                            metaStats={[
                              { label: 'المستوى', value: sec.levelName },
                              { label: 'عدد المتسابقين', value: sec.rows.length },
                              { label: 'الدرجة العظمى', value: sec.maxScore },
                            ]}
                          />
                        )}
                        <div className="px-4 py-2.5 rounded-2xl bg-gradient-to-l from-emerald-950 via-emerald-900 to-[#09152C] text-white border-b-2 border-amber-400/80 flex flex-wrap items-center justify-between gap-2 shadow-xs">
                          <span className="font-black text-sm text-amber-300">
                            {sec.levelName}
                          </span>
                          <span className="text-xs font-bold text-emerald-100 tabular-nums">
                            {tableTopNMode === 'custom'
                              ? `أوائل ${sec.rows.length} من أصل ${sec.totalInLevel} متسابق`
                              : `${sec.rows.length} متسابق`}{' '}
                            • الدرجة العظمى: {sec.maxScore}
                          </span>
                        </div>
                        <div className="border-2 border-[#09152C]/25 dark:border-slate-700 rounded-2xl overflow-hidden bg-white dark:bg-slate-900 shadow-xs">
                          <div className="overflow-x-auto">
                            <table
                              className={`w-full text-right ${
                                g1Count + g2Count + g3Count + g4Count <= 4
                                  ? 'text-xs sm:text-[13px]'
                                  : 'text-xs'
                              } border-collapse`}
                            >
                              {renderTableThead(sec.rows)}
                              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-bold">
                                {sec.rows.map((r, idx) =>
                                  renderParticipantRow(r, idx, secBlockWidths)
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            }

            return (
              <div
                className={`${tableWrapperClass} border-2 border-[#09152C]/25 dark:border-slate-700 rounded-2xl overflow-hidden bg-white dark:bg-slate-900 shadow-xs`}
              >
                <div className="overflow-x-auto">
                  <table
                    className={`w-full text-right ${
                      g1Count + g2Count + g3Count + g4Count <= 4
                        ? 'text-xs sm:text-[13px]'
                        : 'text-xs'
                    } border-collapse`}
                  >
                    {renderTableThead(filteredResults)}
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-bold">
                      {tableTopNMode === 'custom' && tableLevelSections && tableLevelSections.length > 0
                        ? tableLevelSections.map(sec => {
                            const secBlockWidths = measureTableBlockWidths(sec.rows);
                            return (
                              <React.Fragment key={sec.levelId}>
                                <tr className="bg-gradient-to-l from-emerald-950 via-emerald-900 to-[#09152C] text-white">
                                  <td
                                    colSpan={totalColSpan}
                                    className="px-3.5 py-2 font-black text-xs border-y border-amber-400/60"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-amber-300">
                                        {sec.levelName}
                                      </span>
                                      <span className="text-[11px] text-emerald-100 tabular-nums">
                                        أوائل {sec.rows.length} من أصل {sec.totalInLevel} متسابق • الدرجة العظمى: {sec.maxScore}
                                      </span>
                                    </div>
                                  </td>
                                </tr>
                                {sec.rows.map((r, idx) =>
                                  renderParticipantRow(r, idx, secBlockWidths)
                                )}
                              </React.Fragment>
                            );
                          })
                        : (() => {
                            const allBlockWidths = measureTableBlockWidths(filteredResults);
                            return filteredResults.map((r, idx) =>
                              renderParticipantRow(r, idx, allBlockWidths)
                            );
                          })()}
                      {filteredResults.length === 0 && (
                        <tr>
                          <td
                            colSpan={totalColSpan}
                            className="p-8 text-center text-slate-500 font-black text-sm"
                          >
                            لا توجد نتائج مطابقة للبحث أو التصفية الحالية
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {/* التوقيعات الرسمية */}
          <div className={`${tableWrapperClass} pt-8 mt-6 border-t-2 border-amber-400/60 grid grid-cols-3 gap-3 sm:gap-4 text-center text-xs sm:text-sm font-black text-slate-900 dark:text-slate-200`}>
            <div className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
              <p>لجنة التقييم والتحكيم</p>
              <p className="mt-7 text-slate-400 font-bold">
                التوقيع: ...................
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
              <p>مشرف المسابقة</p>
              <p className="mt-7 text-slate-400 font-bold">
                التوقيع: ...................
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
              <p>يعتمد / مدير الإدارة</p>
              <p className="mt-7 text-slate-400 font-bold">
                التوقيع: ...................
              </p>
            </div>
          </div>
        </div>
        );
      })()}

      {/* ================ 4. تبويب الرسوم البيانية التحليلية ================ */}
      {reportSubTab === 'analytics' && (
        <div
          id="official-report-analytics-container"
          dir="rtl"
          style={{
            letterSpacing: '0px',
            fontFamily: "'Tajawal', 'Cairo', 'Amiri', sans-serif",
          }}
          className="bg-white dark:bg-slate-900 p-4 sm:p-7 rounded-3xl border-2 border-amber-300/80 dark:border-slate-800 shadow-xl space-y-6"
        >
          {/* الديباجة الرسمية ونص الموسم */}
          <OfficialReportHeader
            seasonText={comp.seasonText}
            compName={comp.name}
            reportTitle="التقرير الإحصائي الشامل والرسوم البيانية التحليلية"
            reportSubtitle="تحليل فني وإحصائي مفصل حسب المستويات والولايات والجنس والتقديرات وتاريخ التسجيل وإنجاز لجان التحكيم"
            metaStats={reportHeaderStats}
          />

          {/* شريط أزرار التصدير السريع للتقرير التحليلي */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 no-print">
            <span className="text-xs font-black text-slate-700 dark:text-slate-200">
              إحصائيات ورسوم بيانية تفاعلية مصنفة حسب تنوع حقول المتسابقين ({analyticsResults.length} متسابق ضمن نطاق التصفية
              {tableTopNMode === 'custom' ? ` — أوائل ${tableTopNNum} من كل مستوى` : ''})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={exportExcel}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet size={14} />
                <span>تصدير الإحصائيات Excel</span>
              </button>
              <button
                type="button"
                disabled={isExportingPdf}
                onClick={() =>
                  exportToPdf(
                    'official-report-analytics-container',
                    `تقرير_تحليلي_${comp.name}`,
                    true
                  )
                }
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#09152C] hover:bg-[#163363] text-amber-300 font-black text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Download size={14} />
                <span>تصدير التقرير التحليلي PDF</span>
              </button>
            </div>
          </div>

          {/* البطاقات الإحصائية الرئيسية */}
          {(() => {
            const analyticsTotal = analyticsResults.length;
            const analyticsEvaluated = analyticsResults.filter(
              r => r.evaluationsCount > 0
            ).length;
            const analyticsUnmemorized = analyticsResults.filter(
              r => r.isUnmemorized
            ).length;
            const analyticsMemScores = analyticsResults
              .filter(r => r.averageScore !== null && !r.isUnmemorized)
              .map(r => Number(r.averageScore));
            const analyticsAvg =
              analyticsMemScores.length > 0
                ? Number(
                    (
                      analyticsMemScores.reduce((a, b) => a + b, 0) /
                      analyticsMemScores.length
                    ).toFixed(2)
                  )
                : null;
            return (
              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-3">
                <div className="p-3.5 sm:p-4 rounded-2xl bg-emerald-50 dark:bg-slate-800 border-2 border-emerald-200 dark:border-slate-700 flex flex-col justify-between gap-1">
                  <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300 block leading-snug">
                    نسبة إنجاز التقييم
                  </span>
                  <span className="text-xl sm:text-2xl font-black text-emerald-950 dark:text-white block tabular-nums">
                    {analyticsTotal > 0
                      ? `${Math.round((analyticsEvaluated / analyticsTotal) * 100)}%`
                      : '0%'}
                  </span>
                  <span className="text-[11px] font-bold text-slate-500 block leading-snug tabular-nums">
                    ({analyticsEvaluated} من {analyticsTotal} متسابق)
                  </span>
                </div>

                <div className="p-3.5 sm:p-4 rounded-2xl bg-amber-50 dark:bg-slate-800 border-2 border-amber-200 dark:border-slate-700 flex flex-col justify-between gap-1">
                  <span className="text-xs font-bold text-amber-900 dark:text-amber-300 block leading-snug">
                    متوسط درجات الحافظين
                  </span>
                  <span className="text-xl sm:text-2xl font-black text-amber-950 dark:text-amber-200 block tabular-nums">
                    {analyticsAvg !== null ? `${analyticsAvg}` : '-'}
                  </span>
                  <span className="text-[11px] font-bold text-slate-500 block leading-snug">
                    المعدل العام للنطاق المحدد
                  </span>
                </div>

                <div className="p-3.5 sm:p-4 rounded-2xl bg-sky-50 dark:bg-slate-800 border-2 border-sky-200 dark:border-slate-700 flex flex-col justify-between gap-1">
                  <span className="text-xs font-bold text-sky-900 dark:text-sky-300 block leading-snug">
                    عدد الولايات المشاركة
                  </span>
                  <span className="text-xl sm:text-2xl font-black text-sky-950 dark:text-sky-300 block tabular-nums">
                    {
                      new Set(
                        analyticsResults
                          .map(r => (r.participant.wilayat || '').trim())
                          .filter(Boolean)
                      ).size
                    }
                  </span>
                  <span className="text-[11px] font-bold text-slate-500 block leading-snug">
                    ولاية مسجلة في البيانات
                  </span>
                </div>

                <div className="p-3.5 sm:p-4 rounded-2xl bg-red-50 dark:bg-slate-800 border-2 border-red-200 dark:border-slate-700 flex flex-col justify-between gap-1">
                  <span className="text-xs font-bold text-red-800 dark:text-red-300 block leading-snug">
                    غير حافظ للمقرر
                  </span>
                  <span className="text-xl sm:text-2xl font-black text-red-700 dark:text-red-400 block tabular-nums">
                    {analyticsUnmemorized}
                  </span>
                  <span className="text-[11px] font-bold text-slate-500 block leading-snug">
                    متسابق غير متقن للمقرر
                  </span>
                </div>
              </div>
            );
          })()}

          {/* شبكة مزدوجة: 1. التوزيع حسب الجنس + 2. التوزيع حسب التقديرات */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* الرسم البياني: التوزيع والمقارنة حسب الجنس (الذكور والإناث) */}
            <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-4">
              <h4 className="font-black text-base text-slate-900 dark:text-white flex items-center gap-2">
                <Users size={18} className="text-amber-500" />
                <span>التحليل الإحصائي حسب الجنس (الذكور / الإناث)</span>
              </h4>

              {(() => {
                const genderMap = new Map<
                  string,
                  {
                    total: number;
                    evaluated: number;
                    memorized: number;
                    scores: number[];
                  }
                >();
                analyticsResults.forEach(r => {
                  const g = (r.participant.gender || 'غير محدد').trim() || 'غير محدد';
                  const entry = genderMap.get(g) || {
                    total: 0,
                    evaluated: 0,
                    memorized: 0,
                    scores: [],
                  };
                  entry.total += 1;
                  if (r.evaluationsCount > 0) entry.evaluated += 1;
                  if (r.averageScore !== null && !r.isUnmemorized) {
                    entry.memorized += 1;
                    entry.scores.push(r.averageScore);
                  }
                  genderMap.set(g, entry);
                });

                const genderEntries = Array.from(genderMap.entries());
                const totalAll = analyticsResults.length || 1;

                return (
                  <div className="space-y-3.5">
                    {genderEntries.map(([gLabel, stats], idx) => {
                      const pctOfTotal = Math.round(
                        (stats.total / totalAll) * 100
                      );
                      const avgScore =
                        stats.scores.length > 0
                          ? Number(
                              (
                                stats.scores.reduce((a, b) => a + b, 0) /
                                stats.scores.length
                              ).toFixed(2)
                            )
                          : null;
                      const barColors = [
                        'from-[#09152C] to-sky-600',
                        'from-amber-600 to-amber-400',
                        'from-emerald-700 to-emerald-500',
                      ];
                      return (
                        <div
                          key={gLabel}
                          className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-black text-sm text-[#09152C] dark:text-amber-300">
                              {gLabel}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-black">
                              <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
                                العدد: {stats.total} ({pctOfTotal}%)
                              </span>
                              <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
                                الحافظون: {stats.memorized}
                              </span>
                              {avgScore !== null && (
                                <span className="px-2 py-0.5 rounded-lg bg-amber-100 text-amber-900 border border-amber-300">
                                  المتوسط: {avgScore}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="w-full bg-slate-200 dark:bg-slate-700 h-4 rounded-full overflow-hidden">
                            <div
                              className={`h-full bg-gradient-to-l ${
                                barColors[idx % barColors.length]
                              } transition-all duration-500`}
                              style={{ width: `${pctOfTotal}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            {/* الرسم البياني: توزيع التقديرات */}
            <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-4">
              <h4 className="font-black text-base text-slate-900 dark:text-white flex items-center gap-2">
                <Sparkles size={18} className="text-amber-500" />
                <span>توزيع النتائج المتوفرة للمتسابقين الحافظين حسب التقدير</span>
              </h4>

              {(() => {
                const memorizedEvals = analyticsResults.filter(
                  r => r.averageScore !== null && !r.isUnmemorized
                );
                const countHonors = memorizedEvals.filter(
                  r => (r.percentage || 0) >= 97
                ).length;
                const countExcellence = memorizedEvals.filter(
                  r => (r.percentage || 0) >= 90 && (r.percentage || 0) < 97
                ).length;
                const countVeryGood = memorizedEvals.filter(
                  r => (r.percentage || 0) >= 80 && (r.percentage || 0) < 90
                ).length;
                const countGood = memorizedEvals.filter(
                  r => (r.percentage || 0) >= 70 && (r.percentage || 0) < 80
                ).length;
                const countBelow70 = memorizedEvals.filter(
                  r => (r.percentage || 0) < 70
                ).length;

                const totalMem = memorizedEvals.length || 1;

                const brackets = [
                  {
                    label: 'ممتاز مع مرتبة الشرف (97% - 100%)',
                    count: countHonors,
                    color: 'bg-amber-500',
                  },
                  {
                    label: 'ممتاز (90% - 96.9%)',
                    count: countExcellence,
                    color: 'bg-emerald-700',
                  },
                  {
                    label: 'جيد جداً (80% - 89.9%)',
                    count: countVeryGood,
                    color: 'bg-sky-600',
                  },
                  {
                    label: 'جيد (70% - 79.9%)',
                    count: countGood,
                    color: 'bg-indigo-600',
                  },
                  {
                    label: 'مقبول (أقل من 70%)',
                    count: countBelow70,
                    color: 'bg-orange-500',
                  },
                ];

                return (
                  <div className="space-y-3">
                    {brackets.map((b, i) => {
                      const percent =
                        memorizedEvals.length > 0
                          ? Math.round((b.count / totalMem) * 100)
                          : 0;
                      return (
                        <div key={i} className="space-y-1">
                          <div className="flex justify-between text-xs font-black text-slate-700 dark:text-slate-300">
                            <span>{b.label}</span>
                            <span>
                              {b.count} متسابق ({percent}%)
                            </span>
                          </div>
                          <div className="w-full bg-slate-200 dark:bg-slate-700 h-4 rounded-full overflow-hidden">
                            <div
                              className={`h-full ${b.color} transition-all duration-500`}
                              style={{ width: `${percent}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          </div>

          {/* الرسم البياني والجدول التحليلي: التصنيف حسب الولاية */}
          <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-4">
            <h4 className="font-black text-base text-slate-900 dark:text-white flex items-center gap-2">
              <BarChart3 size={18} className="text-amber-500" />
              <span>التوزيع الإحصائي ومتوسط الأداء حسب الولاية</span>
            </h4>

            {(() => {
              const wilayatStats = filterOptionsMap.wilayats.map(wOpt => {
                const items = analyticsResults.filter(
                  r => (r.participant.wilayat || 'غير محدد').trim() === wOpt.value
                );
                const memorized = items.filter(
                  r => r.averageScore !== null && !r.isUnmemorized
                );
                const avg =
                  memorized.length > 0
                    ? Number(
                        (
                          memorized.reduce(
                            (s, x) => s + (x.averageScore || 0),
                            0
                          ) / memorized.length
                        ).toFixed(2)
                      )
                    : null;
                const maleCount = items.filter(x =>
                  (x.participant.gender || '').includes('ذكر')
                ).length;
                const femaleCount = items.filter(x =>
                  (x.participant.gender || '').includes('أنثى')
                ).length;
                return {
                  wilayat: wOpt.label,
                  total: items.length,
                  evaluated: items.filter(x => x.evaluationsCount > 0).length,
                  memorized: memorized.length,
                  unmemorized: items.filter(x => x.isUnmemorized).length,
                  maleCount,
                  femaleCount,
                  avg,
                };
              });

              const maxWilayatTotal = Math.max(
                1,
                ...wilayatStats.map(w => w.total)
              );

              return (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {wilayatStats.map(w => {
                      const pct = Math.round((w.total / maxWilayatTotal) * 100);
                      return (
                        <div
                          key={w.wilayat}
                          className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2"
                        >
                          <div className="flex flex-wrap justify-between items-center gap-2 text-xs font-black">
                            <span className="text-sm text-[#09152C] dark:text-amber-300">
                              ولاية: {w.wilayat}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
                                المسجلون: {w.total}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                تم تقييمهم: {w.evaluated}
                              </span>
                              {w.avg !== null && (
                                <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                                  المتوسط: {w.avg}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="w-full bg-slate-200 dark:bg-slate-700 h-3.5 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-l from-emerald-600 to-[#09152C] rounded-full transition-all duration-500"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="flex flex-wrap gap-3 text-[11px] font-bold text-slate-500">
                            <span>ذكور: {w.maleCount}</span>
                            <span>إناث: {w.femaleCount}</span>
                            <span>حافظون: {w.memorized}</span>
                            {w.unmemorized > 0 && (
                              <span className="text-red-600">
                                غير حافظ: {w.unmemorized}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>

          {/* الرسم البياني: مقارنة متوسطات المستويات وتفصيل الولايات والجنس داخل كل مستوى */}
          <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-4">
            <h4 className="font-black text-base text-slate-900 dark:text-white flex items-center gap-2">
              <Award size={18} className="text-amber-500" />
              <span>مقارنة الأداء التفصيلي ونسب الإنجاز حسب مستوى المشاركة</span>
            </h4>

            <div className="space-y-4">
              {(comp.levels || []).map(lvl => {
                const lvlAll = analyticsResults.filter(
                  r => Number(r.effectiveLevelId) === Number(lvl.id)
                );
                if (lvlAll.length === 0 && filterLevels.length > 0) return null;
                const lvlResults = lvlAll.filter(
                  r => r.averageScore !== null && !r.isUnmemorized
                );
                const avgLvlScore =
                  lvlResults.length > 0
                    ? Number(
                        (
                          lvlResults.reduce(
                            (s, r) => s + (r.averageScore || 0),
                            0
                          ) / lvlResults.length
                        ).toFixed(1)
                      )
                    : 0;
                const percentLvl = Math.round(
                  (avgLvlScore / (lvl.maxScore || 100)) * 100
                );
                const maleInLvl = lvlAll.filter(x =>
                  (x.participant.gender || '').includes('ذكر')
                ).length;
                const femaleInLvl = lvlAll.filter(x =>
                  (x.participant.gender || '').includes('أنثى')
                ).length;

                return (
                  <div
                    key={lvl.id}
                    className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2"
                  >
                    <div className="flex flex-wrap justify-between items-center text-xs font-black text-slate-800 dark:text-slate-200 gap-2">
                      <div>
                        <span className="text-sm text-[#09152C] dark:text-amber-300">
                          {lvl.name}
                        </span>
                        <span className="text-[11px] font-bold text-slate-500 mr-2">
                          (المسجلون: {lvlAll.length} • ذكور: {maleInLvl} • إناث:{' '}
                          {femaleInLvl} • المقيمون: {lvlResults.length})
                        </span>
                      </div>
                      <span className="text-emerald-800 dark:text-amber-300">
                        متوسط المستوى: {avgLvlScore} من {lvl.maxScore} (
                        {percentLvl}%)
                      </span>
                    </div>
                    <div className="w-full bg-slate-200 dark:bg-slate-700 h-4 rounded-xl overflow-hidden p-0.5">
                      <div
                        className="h-full bg-gradient-to-l from-amber-500 to-[#09152C] rounded-lg transition-all duration-500"
                        style={{ width: `${percentLvl}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* شبكة مزدوجة: إحصائيات التسجيل حسب التاريخ + نشاط المقيمين */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* توزيع التسجيلات حسب التاريخ */}
            <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-4">
              <h4 className="font-black text-base text-slate-900 dark:text-white flex items-center gap-2">
                <FileText size={18} className="text-amber-500" />
                <span>توزيع المشاركين حسب تاريخ التسجيل</span>
              </h4>
              {filterOptionsMap.regDates.length > 0 ? (
                <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                  {filterOptionsMap.regDates.map(dOpt => {
                    const countInFiltered = analyticsResults.filter(r =>
                      (r.participant.registrationDate || '').startsWith(
                        dOpt.value
                      )
                    ).length;
                    if (countInFiltered === 0) return null;
                    const pct = Math.round(
                      (countInFiltered / (analyticsResults.length || 1)) *
                        100
                    );
                    return (
                      <div
                        key={dOpt.value}
                        className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3 text-xs font-black"
                      >
                        <span className="font-mono text-slate-800 dark:text-slate-200">
                          📅 {dOpt.label}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="px-2.5 py-0.5 rounded-lg bg-amber-100 text-amber-900">
                            {countInFiltered} مشارك ({pct}%)
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs font-bold text-slate-500">
                  لا توجد تواريخ تسجيل محددة في بيانات المشاركين الحالية.
                </p>
              )}
            </div>

            {/* نشاط وإنجاز المقيمين */}
            <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-4">
              <h4 className="font-black text-base text-slate-900 dark:text-white flex items-center gap-2">
                <UserCheck size={18} className="text-amber-500" />
                <span>إحصائية رصد وإنجاز المقيمين المعتمدين</span>
              </h4>

              <div className="grid grid-cols-1 gap-2.5">
                {activeEvaluatorsList.map(ev => {
                  const evEvals = analyticsResults.flatMap(r =>
                    r.evaluations.filter(
                      e => Number(e.evaluatorId) === Number(ev.id)
                    )
                  );
                  const evAvg =
                    evEvals.length > 0
                      ? Number(
                          (
                            evEvals.reduce(
                              (s, e) =>
                                s + (e.isUnmemorized ? 0 : Number(e.totalScore || 0)),
                              0
                            ) / evEvals.length
                          ).toFixed(2)
                        )
                      : null;

                  return (
                    <div
                      key={ev.id}
                      className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-between"
                    >
                      <div>
                        <span className="font-black text-sm text-slate-900 dark:text-white block">
                          {ev.name}
                        </span>
                        <span className="text-[11px] text-slate-500 font-bold">
                          {evAvg !== null
                            ? `متوسط الدرجات الممنوحة: ${evAvg}`
                            : 'مقيم معتمد بالمسابقة'}
                        </span>
                      </div>
                      <span className="px-3 py-1 bg-[#09152C] text-amber-300 font-black text-xs rounded-xl">
                        {evEvals.length} تقييم مرصود
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================ 5. تبويب بطاقات وشهادات التقييم الرسمية ================ */}
      {reportSubTab === 'certificate' && (
        <div className="space-y-6">
          {/* اختيار المتسابق no-print */}
          <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 no-print">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <label className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200">
                اختر المتسابق لعرض بطاقة النتيجة الرسمية ({certCandidates.length} متسابق):
              </label>
              <select
                value={
                  selectedParticipantForCert || certParticipant?.participant.id
                }
                onChange={e =>
                  setSelectedParticipantForCert(Number(e.target.value))
                }
                className="min-h-[42px] px-3 border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-800 font-black text-xs sm:text-sm flex-1 max-w-md"
              >
                {certCandidates.map(r => (
                  <option key={r.participant.id} value={r.participant.id}>
                    {r.participant.name}{' '}
                    {r.participant.wilayat ? `(${r.participant.wilayat})` : ''} —{' '}
                    {r.level?.name}{' '}
                    {r.averageScore !== null
                      ? `(${r.averageScore} / ${r.maxScore})`
                      : '(بانتظار التقييم)'}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={isExportingPdf}
              onClick={() =>
                exportToPdf(
                  'official-report-cert-container',
                  `بطاقة_نتيجة_${certParticipant?.participant.name || 'المتسابق'}`
                )
              }
              className="min-h-[42px] px-5 py-2 bg-[#09152C] hover:bg-[#163363] text-amber-300 border border-amber-400/50 font-black text-xs sm:text-sm rounded-xl transition flex items-center justify-center gap-2 cursor-pointer shadow-sm"
            >
              <Download size={16} />
              <span>تحميل البطاقة الرسمية PDF</span>
            </button>
          </div>

          {/* حاوية بطاقة الشهادة الرسمية */}
          {certParticipant ? (
            <div
              id="official-report-cert-container"
              dir="rtl"
              style={{
                letterSpacing: '0px',
                fontFamily: "'Tajawal', 'Cairo', 'Amiri', sans-serif",
              }}
              className="bg-white text-slate-900 p-6 sm:p-10 rounded-3xl border-4 border-amber-400 shadow-2xl max-w-4xl mx-auto space-y-6"
            >
              <OfficialReportHeader
                seasonText={comp.seasonText}
                compName={comp.name}
                reportTitle="بطاقة نتيجة متسابق رسمية معتمدة"
                reportSubtitle="وثيقة رسمية صادرة عن لجنة التحكيم والتقييم بالمسابقة"
              />

              {/* بيانات المتسابق الأساسية الشاملة (جميع حقول القالب) */}
              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 sm:p-4 rounded-2xl bg-amber-50/60 border-2 border-amber-200 text-xs font-bold">
                <div className="min-[360px]:col-span-2">
                  <span className="text-slate-500 block">الاسم الكامل للمتسابق:</span>
                  <span className="text-base sm:text-lg font-black text-[#09152C] mt-0.5 block leading-snug break-words">
                    {certParticipant.participant.name}
                  </span>
                </div>

                <div>
                  <span className="text-slate-500 block">رقم الطلب:</span>
                  <span className="text-sm font-black font-mono text-slate-900 mt-0.5 block">
                    {certParticipant.participant.requestNumber || '-'}
                  </span>
                </div>

                <div>
                  <span className="text-slate-500 block">الولاية / الجنس:</span>
                  <span className="text-sm font-black text-slate-900 mt-0.5 block">
                    {[
                      certParticipant.participant.wilayat,
                      certParticipant.participant.gender,
                    ]
                      .filter(Boolean)
                      .join(' • ') || '-'}
                  </span>
                </div>

                <div>
                  <span className="text-slate-500 block">الرقم المدني:</span>
                  <span className="text-xs font-black font-mono text-slate-800 mt-0.5 block">
                    {certParticipant.participant.civilId || '-'}
                  </span>
                </div>

                <div>
                  <span className="text-slate-500 block">رقم الهاتف:</span>
                  <span className="text-xs font-black font-mono text-slate-800 mt-0.5 block">
                    {certParticipant.participant.phone || '-'}
                  </span>
                </div>

                <div>
                  <span className="text-slate-500 block">مستوى المشاركة:</span>
                  <span className="text-sm font-black text-emerald-900 mt-0.5 block leading-snug break-words">
                    {certParticipant.level?.name}
                  </span>
                </div>

                <div>
                  <span className="text-slate-500 block">المركز والتقدير:</span>
                  <span className="text-sm font-black text-amber-800 mt-0.5 block leading-snug">
                    {certParticipant.rankInLevel !== null
                      ? `المركز (${certParticipant.rankInLevel}) — ${certParticipant.gradeInfo.label}`
                      : certParticipant.gradeInfo.label}
                  </span>
                </div>

                <div className="min-[360px]:col-span-2 sm:col-span-4 pt-2 border-t border-amber-200/70 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-slate-500">المقرر والأجزاء المختارة: </span>
                    <span className="font-black text-slate-900">
                      {certParticipant.participant.juzsOrSurahs ||
                        certParticipant.level?.juzsOrSurahs}
                    </span>
                  </div>
                  {certParticipant.participant.registrationDate && (
                    <div>
                      <span className="text-slate-500">وقت وتاريخ التسجيل: </span>
                      <span className="font-black font-mono text-slate-800">
                        {certParticipant.participant.registrationDate}
                      </span>
                    </div>
                  )}
                  {certParticipant.evaluationDateDisplay !== '-' && (
                    <div>
                      <span className="text-slate-500">تاريخ التقييم: </span>
                      <span
                        dir="ltr"
                        className="inline-block font-black font-mono tabular-nums text-emerald-800"
                      >
                        {certParticipant.evaluationDateDisplay}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* ملخص النتيجة النهائية */}
              <div className="p-5 rounded-2xl bg-gradient-to-l from-[#09152C] via-[#163363] to-[#09152C] text-white flex flex-wrap items-center justify-between gap-4 shadow-md border-2 border-amber-400">
                <div>
                  <span className="text-xs font-bold text-amber-200 block">
                    المعدل والنتيجة النهائية المعتمدة:
                  </span>
                  <div className="text-2xl sm:text-3xl font-black text-amber-300 mt-1">
                    {certParticipant.isUnmemorized ? (
                      <span className="text-red-400 text-xl">
                        غير حافظ للمقرر
                      </span>
                    ) : certParticipant.averageScore !== null ? (
                      <>
                        {certParticipant.averageScore} من{' '}
                        {certParticipant.maxScore}
                        <span className="text-sm text-amber-100 font-bold mr-3">
                          (النسبة المئوية: {certParticipant.percentage}%)
                        </span>
                      </>
                    ) : (
                      'بانتظار رصد التقييم'
                    )}
                  </div>
                </div>

                <div className="text-left bg-white/10 px-4 py-2.5 rounded-xl border border-amber-300/40">
                  <span className="text-[11px] text-amber-100 block">
                    التقدير العام المعتمد:
                  </span>
                  <span className="text-base sm:text-lg font-black text-amber-300">
                    {certParticipant.gradeInfo.label}
                  </span>
                </div>
              </div>

              {/* تفاصيل تقييم كل مقيم ودرجات المقاطع */}
              <div className="space-y-3">
                <h4 className="font-black text-sm text-[#09152C] border-b-2 border-amber-200 pb-1.5">
                  تفصيل الدرجات المرصودة من لجنة التقييم:
                </h4>

                {certParticipant.evaluations.length > 0 ? (
                  <div className="space-y-2.5">
                    {certParticipant.evaluations.map((ev, evIdx) => (
                      <div
                        key={ev.id || evIdx}
                        className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-bold space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-black text-sm text-[#09152C]">
                            المقيم:{' '}
                            {getEvaluatorName(ev.evaluatorId, ev.evaluatorName)}
                          </span>
                          <span className="px-3 py-1 bg-[#09152C] text-amber-300 font-black text-xs rounded-xl">
                            الدرجة الكلية:{' '}
                            {ev.isUnmemorized
                              ? '0 (غير حافظ)'
                              : `${ev.totalScore} / ${certParticipant.maxScore}`}
                          </span>
                        </div>

                        {Array.isArray(ev.segments) &&
                          ev.segments.length > 0 &&
                          !ev.isUnmemorized && (
                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
                              {ev.segments.map((seg, sIdx) => (
                                <div
                                  key={sIdx}
                                  className="p-2 rounded-xl bg-white border border-slate-200 text-center"
                                >
                                  <span className="block text-[10px] text-slate-500">
                                    المقطع {seg.segmentNumber || sIdx + 1}
                                  </span>
                                  <span className="block text-xs font-black text-emerald-900 mt-0.5">
                                    {seg.isUnmemorized
                                      ? 'غير حافظ (0)'
                                      : seg.score}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}

                        {ev.notes && (
                          <div className="text-[11px] text-amber-900 bg-amber-50 p-2 rounded-xl border border-amber-200">
                            ملاحظة المقيم: {ev.notes}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 font-bold">
                    لم يتم رصد تقييمات لهذا المتسابق بعد.
                  </p>
                )}
              </div>

              {/* التوقيعات الرسمية */}
              <div className="pt-8 border-t-2 border-amber-400/60 grid grid-cols-2 gap-6 text-center text-xs sm:text-sm font-black text-slate-900">
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <p className="text-[#09152C]">لجنة التقييم والتحكيم</p>
                  <p className="mt-8 text-slate-400 font-bold">
                    التوقيع: ..........................
                  </p>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <p className="text-[#09152C]">
                    اعتماد إدارة الأوقاف والشؤون الدينية بمحافظة الظاهرة
                  </p>
                  <p className="mt-8 text-slate-400 font-bold">
                    التوقيع والختم الرسمي: ..........................
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-8 text-center text-slate-400 font-bold bg-white dark:bg-slate-900 rounded-2xl border">
              يرجى اختيار متسابق لاستعراض بطاقة نتيجته الرسمية
            </div>
          )}
        </div>
      )}

      {/* نافذة تفاصيل التقييم للمتسابق */}
      {detailResult && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 no-print"
          onClick={() => setDetailParticipantId(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-3xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 p-4 bg-[#09152C] text-white">
              <div>
                <h4 className="font-black text-base text-amber-300">
                  تفاصيل تقييم المتسابق: {detailResult.participant.name}
                </h4>
                <p className="text-[11px] font-bold text-blue-100 mt-0.5">
                  {detailResult.level?.name} • المعدل:{' '}
                  {detailResult.averageScore} من {detailResult.maxScore} (
                  {detailResult.percentage}%)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailParticipantId(null)}
                className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-black cursor-pointer"
              >
                إغلاق ✕
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3 font-bold text-xs">
              {detailResult.evaluations.map((ev, idx) => (
                <div
                  key={ev.id || idx}
                  className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-2.5"
                >
                  <div className="flex justify-between items-center border-b border-slate-200 dark:border-slate-700 pb-2">
                    <span className="font-black text-sm text-slate-900 dark:text-white">
                      المقيم: {getEvaluatorName(ev.evaluatorId, ev.evaluatorName)}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-1 bg-[#09152C] text-amber-300 rounded-lg font-black">
                        الدرجة:{' '}
                        {ev.isUnmemorized
                          ? '0 (غير حافظ)'
                          : `${ev.totalScore} / ${detailResult.maxScore}`}
                      </span>
                      {onUpdate && (
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmEvalId(String(ev.id))}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                          title="حذف هذا التقييم"
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </div>

                  {Array.isArray(ev.segments) && ev.segments.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      {ev.segments.map((seg, sIdx) => (
                        <div
                          key={sIdx}
                          className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-center"
                        >
                          <span className="block text-[10px] text-slate-500">
                            المقطع {seg.segmentNumber || sIdx + 1}
                          </span>
                          <span className="block text-xs font-black text-emerald-800 dark:text-amber-300 mt-0.5">
                            {seg.isUnmemorized ? 'غير حافظ (0)' : seg.score}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {ev.notes && (
                    <p className="text-amber-900 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 p-2.5 rounded-xl border border-amber-200 dark:border-amber-800/50">
                      ملاحظات المقيم: {ev.notes}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* نافذة تأكيد حذف تقييم فردي */}
      <ConfirmDeleteModal
        isOpen={!!deleteConfirmEvalId}
        title="تأكيد حذف التقييم"
        message="هل أنت متأكد من حذف رصد تقييم هذا المقيم؟"
        confirmLabel="نعم، حذف التقييم"
        onConfirm={() => {
          if (deleteConfirmEvalId) handleDeleteEvaluation(deleteConfirmEvalId);
        }}
        onClose={() => setDeleteConfirmEvalId(null)}
      />

      {/* نافذة تأكيد حذف تقييمات متسابق محدد */}
      <ConfirmDeleteModal
        isOpen={!!deleteConfirmParticipantId}
        title="تأكيد حذف تقييمات المتسابق"
        message={`هل أنت متأكد من حذف تقييمات المتسابق "${
          (comp.participants || []).find(
            p => Number(p.id) === Number(deleteConfirmParticipantId)
          )?.name || ''
        }"؟ ستتم إعادة حالة المتسابق إلى «بانتظار التقييم» وتصفير درجاته.`}
        confirmLabel="نعم، حذف تقييمات المتسابق"
        onConfirm={() => {
          if (deleteConfirmParticipantId)
            handleDeleteParticipantEvaluations(deleteConfirmParticipantId);
        }}
        onClose={() => setDeleteConfirmParticipantId(null)}
      />

      {/* نافذة تأكيد حذف التقييمات المحددة فقط */}
      <ConfirmDeleteModal
        isOpen={showDeleteSelectedEvalsModal}
        title="تأكيد حذف التقييمات المحددة"
        message={`هل أنت متأكد من حذف التقييمات المحددة (عددها: ${selectedEvalIds.size} تقييم)؟ ستتم إعادة المتسابقين المتأثرين إلى حالة «بانتظار التقييم» وتصفير درجاتهم.`}
        confirmLabel={`نعم، حذف (${selectedEvalIds.size}) تقييم`}
        onConfirm={handleDeleteSelectedEvaluations}
        onClose={() => setShowDeleteSelectedEvalsModal(false)}
      />

      {/* نافذة تأكيد حذف جميع التقييمات بالكامل */}
      <ConfirmDeleteModal
        isOpen={showDeleteAllEvalsModal}
        title="تأكيد حذف جميع تقييمات المسابقة"
        message={`⚠️ تحذير شديد الأهمية: هل أنت متأكد تماماً من حذف جميع التقييمات المسجلة في المسابقة بالكامل (إجمالي التقييمات: ${
          (comp.evaluations || []).length
        })؟ سيتم تصفير نتائج كافة المتسابقين وإعادتهم جميعاً إلى حالة «بانتظار التقييم».`}
        confirmLabel="نعم، تأكيد حذف جميع التقييمات"
        onConfirm={handleDeleteAllEvaluations}
        onClose={() => setShowDeleteAllEvalsModal(false)}
      />

      {/* نافذة تأكيد استبعاد متسابق */}
      <ConfirmDeleteModal
        isOpen={!!excludeParticipantTarget}
        title="تأكيد استبعاد المتسابق"
        message="هل أنت متأكد من إخراج واستبعاد المتسابق من المسابقة؟"
        confirmLabel="نعم، تأكيد الاستبعاد"
        onConfirm={handleExcludeUnmemorizedConfirm}
        onClose={() => setExcludeParticipantTarget(null)}
      />

      {/* نافذة إدارة وحذف التقييمات الشاملة */}
      {showManageEvalsModal && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 no-print animate-in fade-in duration-150"
          onClick={() => setShowManageEvalsModal(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            {/* رأس النافذة */}
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 p-4 bg-[#09152C] text-white">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center text-amber-300 shrink-0">
                  <Sliders size={20} />
                </div>
                <div>
                  <h4 className="font-black text-base text-amber-300">
                    إدارة وحذف التقييمات المسجلة
                  </h4>
                  <p className="text-[11px] font-bold text-slate-300 mt-0.5">
                    إجمالي التقييمات: {(comp.evaluations || []).length} • يمكنك تحديد تقييمات معينة لحذفها أو حذف كافة التقييمات
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowManageEvalsModal(false)}
                className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-black cursor-pointer"
              >
                إغلاق ✕
              </button>
            </div>

            {/* شريط الإجراءات والبحث السريع داخل النافذة */}
            <div className="p-3 sm:p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute right-3 top-2.5 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  value={manageEvalsSearchQuery}
                  onChange={e => setManageEvalsSearchQuery(e.target.value)}
                  placeholder="ابحث باسم المتسابق أو المقيم أو المستوى..."
                  className="w-full pr-9 pl-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={selectedEvalIds.size === 0}
                  onClick={() => setShowDeleteSelectedEvalsModal(true)}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-black transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Trash2 size={15} />
                  <span>حذف التقييمات المحددة ({selectedEvalIds.size})</span>
                </button>

                {(comp.evaluations || []).length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowDeleteAllEvalsModal(true)}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 text-xs font-black transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 size={15} />
                    <span>حذف التقييمات كلها</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const allIds = (comp.evaluations || []).map(e => String(e.id));
                    if (selectedEvalIds.size === allIds.length && allIds.length > 0) {
                      setSelectedEvalIds(new Set());
                    } else {
                      setSelectedEvalIds(new Set(allIds));
                    }
                  }}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition cursor-pointer"
                >
                  {selectedEvalIds.size === (comp.evaluations || []).length && (comp.evaluations || []).length > 0
                    ? 'إلغاء تحديد الكل'
                    : 'تحديد الكل'}
                </button>
              </div>
            </div>

            {/* قائمة التقييمات */}
            <div className="p-3 sm:p-4 overflow-y-auto max-h-[60vh] space-y-2.5">
              {(() => {
                const searchClean = manageEvalsSearchQuery.trim();
                const filteredEvals = (comp.evaluations || []).filter(ev => {
                  if (!searchClean) return true;
                  const part = (comp.participants || []).find(p => Number(p.id) === Number(ev.participantId));
                  const lvl = (comp.levels || []).find(l => Number(l.id) === Number(ev.levelId || part?.levelId));
                  const evName = getEvaluatorName(ev.evaluatorId, ev.evaluatorName);
                  return matchesArabicSmartSearchAny(
                    [part?.name, evName, lvl?.name],
                    searchClean
                  );
                });

                if (filteredEvals.length === 0) {
                  return (
                    <div className="p-8 text-center text-slate-400 font-bold bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700">
                      {manageEvalsSearchQuery ? 'لا توجد تقييمات مطابقة لبحثك' : 'لا توجد أي تقييمات مسجلة في هذه المسابقة حتى الآن.'}
                    </div>
                  );
                }

                return filteredEvals.map((ev, idx) => {
                  const part = (comp.participants || []).find(p => Number(p.id) === Number(ev.participantId));
                  const lvl = (comp.levels || []).find(l => Number(l.id) === Number(ev.levelId || part?.levelId));
                  const maxScore = lvl?.maxScore || 100;
                  const isChecked = selectedEvalIds.has(String(ev.id));

                  return (
                    <div
                      key={ev.id || idx}
                      className={`p-3 rounded-2xl border transition-all flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 ${
                        isChecked
                          ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-400 shadow-2xs'
                          : 'bg-white dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={e => {
                            const checked = e.target.checked;
                            setSelectedEvalIds(prev => {
                              const next = new Set(prev);
                              if (checked) next.add(String(ev.id));
                              else next.delete(String(ev.id));
                              return next;
                            });
                          }}
                          className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-black text-xs sm:text-sm text-slate-900 dark:text-white truncate">
                              {part?.name || `متسابق #${ev.participantId}`}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-[10px] font-bold">
                              {lvl?.name || 'مستوى المسابقة'}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                                getEvalRound(ev) === 2
                                  ? 'bg-[#09152C] text-amber-300'
                                  : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              {getEvalRound(ev) === 2 ? 'التصفية الثانية' : 'التصفية الأولى'}
                            </span>
                            {part?.wilayat && (
                              <span className="text-[10px] text-slate-500 font-bold">
                                • {part.wilayat}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-bold mt-0.5 flex-wrap">
                            <span>المقيم: <strong className="text-slate-700 dark:text-slate-200">{getEvaluatorName(ev.evaluatorId, ev.evaluatorName)}</strong></span>
                            {ev.timestamp && (
                              <span>• {new Date(ev.timestamp).toLocaleDateString('ar-OM', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-700">
                        <div className="text-right sm:text-left">
                          <span className="px-2.5 py-1 rounded-xl bg-[#09152C] text-amber-300 font-black text-xs">
                            {ev.isUnmemorized ? '0 (غير حافظ)' : `${ev.totalScore} / ${maxScore}`}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmEvalId(String(ev.id))}
                          className="min-h-[32px] px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 rounded-xl border border-rose-200 dark:border-rose-900 font-black text-xs transition active:scale-95 flex items-center gap-1 cursor-pointer"
                          title="حذف هذا التقييم"
                        >
                          <Trash2 size={14} />
                          <span>حذف</span>
                        </button>
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}

      {showTopPerformersExportModal && (
        <TopPerformersExportModal
          isOpen={showTopPerformersExportModal}
          onClose={() => setShowTopPerformersExportModal(false)}
          comp={comp}
          resultsPool={baseFilteredResults}
          getEvaluatorName={getEvaluatorName}
          onToast={context?.showToast}
          initialTopCount={
            tableTopNMode === 'custom'
              ? tableTopNNum
              : topModalPresetSource === 'table'
              ? 'all'
              : 5
          }
          initialSortMode={
            sortOrder === 'name'
              ? 'name_asc'
              : sortOrder === 'score_asc'
              ? 'score_asc'
              : sortOrder === 'wilayat'
              ? 'wilayat'
              : sortOrder === 'request_num'
              ? 'request_num'
              : 'score_desc'
          }
          initialColumns={
            visibleTableColumns.length < ALL_REPORT_TABLE_COLUMNS.length
              ? mapTableColsToTopReportCols(visibleTableColumns)
              : undefined
          }
          initialPageBreakMode={levelPageBreakMode}
          initialTextAlignMode={reportTextAlignMode}
          onTextAlignModeChange={handleReportTextAlignChange}
        />
      )}
    </div>
  );
}


