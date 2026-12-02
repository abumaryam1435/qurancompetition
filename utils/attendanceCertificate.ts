import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import {
  AttendanceBorderStyle,
  AttendanceDateSource,
  AttendanceFontSize,
  AttendanceStampSize,
  AttendanceTextAlign,
  Competition,
  CompetitionAttendanceCertificateConfig,
  CompetitionEvaluation,
  CompetitionLevel,
  CompetitionParticipant,
} from '../types';
import {
  buildOfficialCrestsBannerHtml,
  createIsolatedIgnoreFilter,
  getOfficialCrestDataUrls,
  inlineAndDecodeImages,
  isServerPdfAvailable,
  OfficialCrestDataUrls,
  sanitizePdfFileName,
  tryServerPdfDownload,
  waitFontsBriefly,
  withRtlCanvasText,
  yieldToMainThread,
} from './fastPdfExport';
import {
  resolveLevelCommittees,
  resolveParticipantCommitteeId,
  sortByArabicName,
} from './juzUtils';
import { generateLiveShareToken } from './liveShareUrl';

export const DEFAULT_ATTENDANCE_TITLE = 'إفادة حضور ومشاركة';

export const DEFAULT_ATTENDANCE_ADDRESSEE = '';

const LEGACY_DEFAULT_CLOSING_LINE =
  'وقد أُعطيت له/لها هذه الإفادة بناءً على طلبه/طلبها لتقديمها إلى جهة عمله/عملها أو مدرسته/مدرستها، دون أدنى مسؤولية على الإدارة تجاه الغير.';

const PREVIOUS_MASCULINE_CLOSING_LINE =
  'وقد أعطيت له بناء على طلبه دون تحمل اللجنة المنظمة أدنى مسؤولية';

export const DEFAULT_ATTENDANCE_CLOSING_LINE =
  'وقد أعطيت له/لها بناء على طلبه/طلبها دون تحمل اللجنة المنظمة أدنى مسؤولية';

export const DEFAULT_ATTENDANCE_BODY_TEXT = [
  'السلام عليكم ورحمة الله وبركاته،، وبعد:',
  'تشهد اللجنة المنظمة لمسابقة {المسابقة} ({الموسم}) بأن الفاضل/الفاضلة:',
  '{اسم_المتسابق}',
  'قد حضر/ت وشارك/ت في تصفيات المسابقة ضمن {المستوى}، وذلك يوم {تاريخ_التقييم}.',
  DEFAULT_ATTENDANCE_CLOSING_LINE,
  'وتفضلوا بقبول فائق الاحترام والتقدير،،،',
].join('\n');

export const DEFAULT_ATTENDANCE_SIGNATORY = [
  'رئيس اللجنة المنظمة للمسابقة',
  'إدارة الأوقاف والشؤون الدينية بمحافظة الظاهرة',
].join('\n');

export interface AttendanceTextTemplate {
  id: string;
  label: string;
  description: string;
  title: string;
  addresseeLine: string;
  bodyText: string;
}

export const ATTENDANCE_TEXT_TEMPLATES: AttendanceTextTemplate[] = [
  {
    id: 'general',
    label: 'نموذج عام (عمل / مدرسة)',
    description: 'مناسب لجميع المتسابقين (موظفين وطلبة)',
    title: 'إفادة حضور ومشاركة',
    addresseeLine: DEFAULT_ATTENDANCE_ADDRESSEE,
    bodyText: DEFAULT_ATTENDANCE_BODY_TEXT,
  },
  {
    id: 'school',
    label: 'نموذج موجّه للمدارس (للطلبة)',
    description: 'صياغة رسمية مخصصة لإدارات المدارس عن حضور الطالب/الطالبة',
    title: 'إفادة حضور طالب في مسابقة القرآن الكريم',
    addresseeLine: 'الفاضل/الفاضلة مدير المدرسة المحترم/ـة،،،',
    bodyText: [
      'السلام عليكم ورحمة الله وبركاته،، وبعد:',
      'تهديكم اللجنة المنظمة لمسابقة {المسابقة} ({الموسم}) أطيب التحيات، وتفيدكم بأن الطالب/الطالبة:',
      '{اسم_المتسابق}',
      'قد حضر/ت وشارك/ت في التقييم الرسمي للمسابقة ضمن {المستوى} يوم {تاريخ_التقييم}.',
      'نأمل منكم التكرم باعتماد هذه الإفادة كعذر رسمي لحضوره/حضورها، شاكرين لكم حسن تعاونكم ودعمكم المستمر لكتاب الله تعالى.',
      'وتفضلوا بقبول فائق الاحترام والتقدير،،،',
    ].join('\n'),
  },
  {
    id: 'workplace',
    label: 'نموذج موجّه لجهة العمل (للموظفين)',
    description: 'صياغة رسمية لجهات العمل الحكومية والخاصة',
    title: 'إفادة حضور ومشاركة رسمية',
    addresseeLine: 'الفاضل / مدير جهة العمل المحترم،،،',
    bodyText: [
      'السلام عليكم ورحمة الله وبركاته،، وبعد:',
      'تفيدكم إدارة الأوقاف والشؤون الدينية بمحافظة الظاهرة بأن الفاضل/الفاضلة:',
      '{اسم_المتسابق}',
      'قد حضر/ت وشارك/ت في تصفيات {المسابقة} ({الموسم}) ضمن {المستوى}، وذلك يوم {تاريخ_التقييم}.',
      'وقد حُرّرت له/لها هذه الإفادة بناءً على طلبه/طلبها لتقديمها إلى جهة عمله/عملها للاعتماد.',
      'شاكرين ومقدرين تعاونكم الدائم،،،',
    ].join('\n'),
  },
];

export interface AttendancePlaceholderDef {
  token: string;
  label: string;
  example: string;
}

export const ATTENDANCE_PLACEHOLDERS: AttendancePlaceholderDef[] = [
  { token: '{اسم_المتسابق}', label: 'اسم المتسابق', example: 'أحمد بن سعيد اليعقوبي' },
  { token: '{المستوى}', label: 'المستوى', example: 'المستوى الأول' },
  { token: '{المسابقة}', label: 'اسم المسابقة', example: 'مسابقة الظاهرة للقرآن الكريم' },
  { token: '{الموسم}', label: 'الموسم / العام', example: 'الموسم الثالث عشر' },
  { token: '{تاريخ_التقييم}', label: 'تاريخ التقييم', example: 'الاثنين ١٤ رمضان ١٤٤٧ هـ' },
  { token: '{الولاية}', label: 'الولاية', example: 'عبري' },
  { token: '{اللجنة}', label: 'اسم اللجنة', example: 'اللجنة الأولى' },
  { token: '{الرقم_المدني}', label: 'الرقم المدني', example: '12345678' },
  { token: '{رقم_الطلب}', label: 'رقم الطلب', example: '1042' },
  { token: '{التاريخ_الهجري}', label: 'التاريخ الهجري', example: '١٤ رمضان ١٤٤٧ هـ' },
  { token: '{التاريخ_الميلادي}', label: 'التاريخ الميلادي', example: '٤ مارس ٢٠٢٦ م' },
];

export interface EvaluatedParticipantEntry {
  participant: CompetitionParticipant;
  level: CompetitionLevel | null;
  levelName: string;
  committeeId?: number;
  committeeName: string;
  evaluations: CompetitionEvaluation[];
  evaluationsCount: number;
  latestEvaluationTimestamp: number;
  evaluationDateKey: string; // YYYY-MM-DD local
  wilayat: string;
  gender: string;
  civilId: string;
  requestNumber: string;
  serialNumber: number;
}

export interface FormattedCertificateDates {
  hijri: string;
  gregorian: string;
  weekday: string;
  evaluationHijri: string;
  evaluationGregorian: string;
  evaluationCombined: string;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toLocalDateKey(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatLocalDateKeyArabic(dateKey: string): string {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12, 0, 0);
  try {
    return new Intl.DateTimeFormat('ar-OM', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(dt);
  } catch {
    return dateKey;
  }
}

export function normalizeAttendanceCertificateConfig(
  raw: any
): CompetitionAttendanceCertificateConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;

  const validDateSource: AttendanceDateSource =
    raw.dateSource === 'evaluation' || raw.dateSource === 'custom'
      ? raw.dateSource
      : 'today';

  const validStampSize: AttendanceStampSize =
    raw.stampSize === 'sm' || raw.stampSize === 'lg' ? raw.stampSize : 'md';
  const validSigSize: AttendanceStampSize =
    raw.signatureSize === 'sm' || raw.signatureSize === 'lg'
      ? raw.signatureSize
      : 'md';
  const validFontSize: AttendanceFontSize =
    raw.bodyFontSize === 'sm' || raw.bodyFontSize === 'lg'
      ? raw.bodyFontSize
      : 'md';
  const validAlign: AttendanceTextAlign =
    raw.bodyTextAlign === 'right' ? 'right' : 'center';
  const validBorder: AttendanceBorderStyle =
    raw.borderStyle === 'classic_bw' ? 'classic_bw' : 'royal';

  const rawOffset = Number(raw.hijriOffsetDays);
  const hijriOffsetDays = Number.isFinite(rawOffset)
    ? Math.max(-2, Math.min(2, Math.round(rawOffset)))
    : 0;

  return {
    title:
      typeof raw.title === 'string' && raw.title.trim()
        ? raw.title
        : DEFAULT_ATTENDANCE_TITLE,
    addresseeLine:
      typeof raw.addresseeLine === 'string'
        ? raw.addresseeLine
        : DEFAULT_ATTENDANCE_ADDRESSEE,
    bodyText:
      typeof raw.bodyText === 'string' && raw.bodyText.trim()
        ? raw.bodyText
            .replace(
              LEGACY_DEFAULT_CLOSING_LINE,
              DEFAULT_ATTENDANCE_CLOSING_LINE
            )
            .replace(
              PREVIOUS_MASCULINE_CLOSING_LINE,
              DEFAULT_ATTENDANCE_CLOSING_LINE
            )
        : DEFAULT_ATTENDANCE_BODY_TEXT,
    signatoryText:
      typeof raw.signatoryText === 'string'
        ? raw.signatoryText
        : DEFAULT_ATTENDANCE_SIGNATORY,
    stampImage:
      typeof raw.stampImage === 'string' && raw.stampImage.startsWith('data:')
        ? raw.stampImage
        : null,
    signatureImage:
      typeof raw.signatureImage === 'string' && raw.signatureImage.startsWith('data:')
        ? raw.signatureImage
        : null,
    transparentBlend:
      raw.transparentBlend !== undefined ? Boolean(raw.transparentBlend) : true,
    stampSize: validStampSize,
    signatureSize: validSigSize,
    dateSource: validDateSource,
    customDateIso:
      typeof raw.customDateIso === 'string' ? raw.customDateIso : '',
    hijriOffsetDays,
    referencePrefix:
      typeof raw.referencePrefix === 'string' ? raw.referencePrefix : '',
    showReferenceNumber: Boolean(raw.showReferenceNumber),
    showParticipantInfoBar:
      raw.showParticipantInfoBar !== undefined
        ? Boolean(raw.showParticipantInfoBar)
        : true,
    autoGenderWording:
      raw.autoGenderWording !== undefined ? Boolean(raw.autoGenderWording) : true,
    bodyFontSize: validFontSize,
    bodyTextAlign: validAlign,
    borderStyle: validBorder,
    footerNote: typeof raw.footerNote === 'string' ? raw.footerNote : '',
    shareEnabled: Boolean(raw.shareEnabled),
    shareToken:
      typeof raw.shareToken === 'string' && raw.shareToken.trim().length >= 6
        ? raw.shareToken.trim()
        : '',
    allowPublicCustomAddressee:
      raw.allowPublicCustomAddressee !== undefined
        ? Boolean(raw.allowPublicCustomAddressee)
        : true,
    allowPublicMultiPrint:
      raw.allowPublicMultiPrint !== undefined
        ? Boolean(raw.allowPublicMultiPrint)
        : true,
    updatedAt: Number(raw.updatedAt || Date.now()),
  };
}

export function ensureAttendanceCertificateConfig(
  comp: Competition
): CompetitionAttendanceCertificateConfig {
  const existing = normalizeAttendanceCertificateConfig(comp.attendanceCertificate);
  const token =
    existing?.shareToken && existing.shareToken.length >= 6
      ? existing.shareToken
      : generateLiveShareToken(12);

  return {
    title: existing?.title || DEFAULT_ATTENDANCE_TITLE,
    addresseeLine:
      existing?.addresseeLine !== undefined
        ? existing.addresseeLine
        : DEFAULT_ATTENDANCE_ADDRESSEE,
    bodyText: existing?.bodyText || DEFAULT_ATTENDANCE_BODY_TEXT,
    signatoryText:
      existing?.signatoryText !== undefined
        ? existing.signatoryText
        : DEFAULT_ATTENDANCE_SIGNATORY,
    stampImage: existing?.stampImage || null,
    signatureImage: existing?.signatureImage || null,
    transparentBlend: existing?.transparentBlend ?? true,
    stampSize: existing?.stampSize || 'md',
    signatureSize: existing?.signatureSize || 'md',
    dateSource: existing?.dateSource || 'today',
    customDateIso: existing?.customDateIso || toLocalDateKey(Date.now()),
    hijriOffsetDays: existing?.hijriOffsetDays ?? 0,
    referencePrefix: existing?.referencePrefix || 'أ/ظ/',
    showReferenceNumber: existing?.showReferenceNumber ?? false,
    showParticipantInfoBar: existing?.showParticipantInfoBar ?? true,
    autoGenderWording: existing?.autoGenderWording ?? true,
    bodyFontSize: existing?.bodyFontSize || 'md',
    bodyTextAlign: existing?.bodyTextAlign || 'center',
    borderStyle: existing?.borderStyle || 'royal',
    footerNote: existing?.footerNote || '',
    shareEnabled: existing?.shareEnabled ?? false,
    shareToken: token,
    allowPublicCustomAddressee: existing?.allowPublicCustomAddressee ?? true,
    allowPublicMultiPrint: existing?.allowPublicMultiPrint ?? true,
    updatedAt: existing?.updatedAt || Date.now(),
  };
}

/**
 * استخراج قائمة المتسابقين الذين تم تقييمهم فقط (مرتبة أبجدياً مع بيانات المستوى واللجنة وتاريخ التقييم)
 */
export function getEvaluatedParticipantsEntries(
  comp: Competition
): EvaluatedParticipantEntry[] {
  const evaluations = comp.evaluations || [];
  const levels = comp.levels || [];
  const evaluators = comp.evaluators || [];

  const evalsByParticipant = new Map<number, CompetitionEvaluation[]>();
  evaluations.forEach(ev => {
    const pid = Number(ev.participantId);
    if (!pid) return;
    if (!evalsByParticipant.has(pid)) evalsByParticipant.set(pid, []);
    evalsByParticipant.get(pid)!.push(ev);
  });

  const levelById = new Map<number, CompetitionLevel>();
  const committeesByLevelId = new Map<number, ReturnType<typeof resolveLevelCommittees>>();
  levels.forEach(lvl => {
    levelById.set(Number(lvl.id), lvl);
    committeesByLevelId.set(Number(lvl.id), resolveLevelCommittees(lvl, evaluators));
  });

  const evaluatedParticipants = sortByArabicName(
    (comp.participants || []).filter(p => evalsByParticipant.has(Number(p.id)))
  );

  return evaluatedParticipants.map((p, index) => {
    const pEvals = evalsByParticipant.get(Number(p.id)) || [];
    const latestTs = pEvals.reduce(
      (max, ev) => Math.max(max, Number(ev.timestamp || 0)),
      0
    );
    const level = levelById.get(Number(p.levelId)) || null;
    const lvlCommittees = committeesByLevelId.get(Number(p.levelId)) || [];
    const resolvedCommId = resolveParticipantCommitteeId(p, lvlCommittees);
    const matchedComm = lvlCommittees.find(
      c => Number(c.id) === Number(resolvedCommId)
    );

    return {
      participant: p,
      level,
      levelName: level?.name || 'غير محدد',
      committeeId: matchedComm ? Number(matchedComm.id) : p.committeeId,
      committeeName: matchedComm?.name || '',
      evaluations: pEvals,
      evaluationsCount: pEvals.length,
      latestEvaluationTimestamp: latestTs || Date.now(),
      evaluationDateKey: toLocalDateKey(latestTs || Date.now()),
      wilayat: (p.wilayat || '').trim(),
      gender: (p.gender || '').trim(),
      civilId: (p.civilId || '').trim(),
      requestNumber: (p.requestNumber || '').trim(),
      serialNumber: index + 1,
    };
  });
}

function formatHijriDateSingle(date: Date, offsetDays: number): string {
  const shifted = new Date(date.getTime() + offsetDays * 24 * 60 * 60 * 1000);
  const locales = [
    'ar-SA-u-ca-islamic-umalqura',
    'ar-OM-u-ca-islamic-umalqura',
    'ar-SA-u-ca-islamic',
    'ar-EG-u-ca-islamic',
  ];

  for (const loc of locales) {
    try {
      const formatted = new Intl.DateTimeFormat(loc, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(shifted);
      if (formatted && !/Invalid/i.test(formatted)) {
        const cleaned = formatted.replace(/\s*(هـ|AH)\s*$/i, '').trim();
        return `${cleaned} هـ`;
      }
    } catch {
      // try next locale
    }
  }
  return '';
}

function formatGregorianDateSingle(date: Date): string {
  try {
    const formatted = new Intl.DateTimeFormat('ar-OM', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(date);
    const cleaned = formatted.replace(/\s*(م|AD)\s*$/i, '').trim();
    return `${cleaned} م`;
  } catch {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${d} / ${m} / ${y} م`;
  }
}

function formatArabicWeekday(date: Date): string {
  try {
    return new Intl.DateTimeFormat('ar-OM', { weekday: 'long' }).format(date);
  } catch {
    return '';
  }
}

/**
 * توليد التاريخ الهجري وأسفل منه التاريخ الميلادي تلقائياً بناءً على إعدادات الشهادة وتاريخ التقييم
 */
export function formatCertificateDates(
  config: CompetitionAttendanceCertificateConfig,
  evaluationTimestamp?: number
): FormattedCertificateDates {
  const offsetDays = Number(config.hijriOffsetDays || 0);
  let targetDate = new Date();

  if (config.dateSource === 'evaluation' && evaluationTimestamp && evaluationTimestamp > 0) {
    targetDate = new Date(evaluationTimestamp);
  } else if (
    config.dateSource === 'custom' &&
    config.customDateIso &&
    /^\d{4}-\d{2}-\d{2}$/.test(config.customDateIso)
  ) {
    const [y, m, d] = config.customDateIso.split('-').map(Number);
    targetDate = new Date(y, m - 1, d, 12, 0, 0);
  }

  const evalDate =
    evaluationTimestamp && evaluationTimestamp > 0
      ? new Date(evaluationTimestamp)
      : targetDate;

  const hijri = formatHijriDateSingle(targetDate, offsetDays);
  const gregorian = formatGregorianDateSingle(targetDate);
  const weekday = formatArabicWeekday(targetDate);

  const evalWeekday = formatArabicWeekday(evalDate);
  const evaluationHijri = formatHijriDateSingle(evalDate, offsetDays);
  const evaluationGregorian = formatGregorianDateSingle(evalDate);
  const evaluationCombined = `${evalWeekday ? `${evalWeekday} ` : ''}${evaluationHijri} الموافق ${evaluationGregorian}`;

  return {
    hijri,
    gregorian,
    weekday,
    evaluationHijri,
    evaluationGregorian,
    evaluationCombined,
  };
}

function detectParticipantGender(
  gender?: string,
  participantName?: string
): 'male' | 'female' | 'unknown' {
  const norm = String(gender || '')
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه');
  if (norm) {
    if (
      norm.includes('انث') ||
      norm.includes('اناث') ||
      norm.includes('طالبه') ||
      norm.includes('بنات') ||
      norm === 'ف' ||
      norm.toLowerCase() === 'female'
    ) {
      return 'female';
    }
    if (
      norm.includes('ذكر') ||
      norm.includes('ذكور') ||
      norm.includes('طالب') ||
      norm.includes('بنين') ||
      norm === 'ذ' ||
      norm.toLowerCase() === 'male'
    ) {
      return 'male';
    }
  }
  const cleanName = String(participantName || '').trim();
  if (cleanName) {
    if (/(?:^|\s)بنت(?:\s|$)/.test(cleanName)) return 'female';
    if (/(?:^|\s)بن(?:\s|$)/.test(cleanName)) return 'male';
  }
  return 'unknown';
}

function applyGenderWording(text: string, gender: 'male' | 'female' | 'unknown'): string {
  if (gender === 'unknown') return text;
  const isFemale = gender === 'female';
  const replacements: [RegExp, string, string][] = [
    [/الفاضل\s*\/\s*الفاضلة/g, 'الفاضل', 'الفاضلة'],
    [/الطالب\s*\/\s*الطالبة/g, 'الطالب', 'الطالبة'],
    [/المتسابق\s*\/\s*المتسابقة/g, 'المتسابق', 'المتسابقة'],
    [/المشارك\s*\/\s*المشاركة/g, 'المشارك', 'المشاركة'],
    [/المشارك\s*\/\s*ـ?ة/g, 'المشارك', 'المشاركة'],
    [/المحترم\s*\/\s*ـ?ة/g, 'المحترم', 'المحترمة'],
    [/حضر\s*\/\s*ت/g, 'حضر', 'حضرت'],
    [/وشارك\s*\/\s*ت/g, 'وشارك', 'وشاركت'],
    [/شارك\s*\/\s*ت/g, 'شارك', 'شاركت'],
    [/له\s*\/\s*لها/g, 'له', 'لها'],
    [/طلبه\s*\/\s*طلبها/g, 'طلبه', 'طلبها'],
    [/عمله\s*\/\s*عملها/g, 'عمله', 'عملها'],
    [/مدرسته\s*\/\s*مدرستها/g, 'مدرسته', 'مدرستها'],
    [/حضوره\s*\/\s*حضورها/g, 'حضوره', 'حضورها'],
  ];

  let result = text;
  for (const [pattern, maleForm, femaleForm] of replacements) {
    result = result.replace(pattern, isFemale ? femaleForm : maleForm);
  }
  return result;
}

/**
 * استبدال المتغيرات التلقائية داخل النص وتجهيز فقرات العرض
 */
export function resolveAttendanceTextForParticipant(params: {
  rawText: string;
  comp: Competition;
  entry: EvaluatedParticipantEntry;
  config: CompetitionAttendanceCertificateConfig;
  dates: FormattedCertificateDates;
  customAddresseeOverride?: string;
}): string {
  const { rawText, comp, entry, config, dates, customAddresseeOverride } = params;
  const gender = config.autoGenderWording
    ? detectParticipantGender(entry.gender, entry.participant?.name)
    : 'unknown';

  let text = applyGenderWording(rawText || '', gender);
  const addresseeVal = (
    customAddresseeOverride !== undefined
      ? customAddresseeOverride
      : config.addresseeLine || ''
  ).trim();

  const map: Record<string, string> = {
    '{اسم_المتسابق}': entry.participant.name || '',
    '{المستوى}': entry.levelName || '',
    '{المسابقة}': comp.name || '',
    '{الموسم}': comp.seasonText || '',
    '{تاريخ_التقييم}': dates.evaluationCombined,
    '{التاريخ_الهجري}': dates.hijri,
    '{التاريخ_الميلادي}': dates.gregorian,
    '{الولاية}': entry.wilayat || 'محافظة الظاهرة',
    '{اللجنة}': entry.committeeName || 'لجنة التحكيم',
    '{الرقم_المدني}': entry.civilId || '-',
    '{رقم_الطلب}': entry.requestNumber || String(entry.serialNumber),
    '{جهة_الخطاب}': addresseeVal,
  };

  for (const [token, replacement] of Object.entries(map)) {
    text = text.split(token).join(replacement);
  }
  // منع تكرار كلمة «مسابقة» تلقائياً إذا كان اسم المسابقة يبدأ بها مسبقاً
  text = text.replace(/لمسابقة\s+مسابقة\s+/g, 'لمسابقة ');
  return text;
}

/**
 * معالجة وضغط صورة الختم أو التوقيع عند الرفع مع إزالة اختيارية للخلفية البيضاء
 * لضمان وضوح عالٍ عند الطباعة وحجم خفيف جداً يتوافق مع Firebase Firestore
 */
export async function processOfficialImageUpload(
  file: File,
  kind: 'stamp' | 'signature',
  removeWhiteBackground: boolean = true
): Promise<string> {
  const maxWidth = kind === 'stamp' ? 340 : 420;
  const maxHeight = kind === 'stamp' ? 340 : 185;

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('الملف المختار ليس صورة صالحة'));
    image.src = dataUrl;
  });

  const ratio = Math.min(1, maxWidth / img.width, maxHeight / img.height);
  const targetW = Math.max(1, Math.round(img.width * ratio));
  const targetH = Math.max(1, Math.round(img.height * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;

  ctx.clearRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, targetW, targetH);

  if (removeWhiteBackground) {
    try {
      const imageData = ctx.getImageData(0, 0, targetW, targetH);
      const d = imageData.data;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i];
        const g = d[i + 1];
        const b = d[i + 2];
        const a = d[i + 3];
        if (a === 0) continue;
        // استثناء الألوان البيضاء القريبة جداً من الخلفية الورقية مع تدرج ناعم للحواف
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        const saturation = maxC - minC;
        const luminance = 0.299 * r + 0.587 * g + 0.114 * b;

        if (luminance >= 242 && saturation <= 22) {
          d[i + 3] = 0;
        } else if (luminance >= 218 && saturation <= 28) {
          const factor = (242 - luminance) / (242 - 218);
          d[i + 3] = Math.round(a * Math.max(0, Math.min(1, factor)));
        }
      }
      ctx.putImageData(imageData, 0, 0);
    } catch {
      // ignore canvas security errors if any
    }
  }

  // تجربة WebP بشفافية (أخف بـ 60-75% من PNG) ثم PNG كبديل
  let output = canvas.toDataURL('image/webp', 0.86);
  if (!output.startsWith('data:image/webp')) {
    output = canvas.toDataURL('image/png');
  }
  // إذا كان حجم الناتج ما يزال كبيراً (> 65KB)، نعيد تصغيره قليلاً لضمان خفة Firestore
  if (output.length > 85000) {
    const smallerCanvas = document.createElement('canvas');
    smallerCanvas.width = Math.max(1, Math.round(targetW * 0.72));
    smallerCanvas.height = Math.max(1, Math.round(targetH * 0.72));
    const sCtx = smallerCanvas.getContext('2d');
    if (sCtx) {
      sCtx.drawImage(canvas, 0, 0, smallerCanvas.width, smallerCanvas.height);
      const compactWebp = smallerCanvas.toDataURL('image/webp', 0.78);
      output = compactWebp.startsWith('data:image/webp')
        ? compactWebp
        : smallerCanvas.toDataURL('image/png');
    }
  }

  return output;
}

function getStampPixelDims(size: AttendanceStampSize = 'md'): {
  maxW: number;
  maxH: number;
} {
  if (size === 'sm') return { maxW: 100, maxH: 100 };
  if (size === 'lg') return { maxW: 158, maxH: 158 };
  return { maxW: 128, maxH: 128 };
}

function getSignaturePixelDims(size: AttendanceStampSize = 'md'): {
  maxW: number;
  maxH: number;
} {
  if (size === 'sm') return { maxW: 130, maxH: 52 };
  if (size === 'lg') return { maxW: 215, maxH: 88 };
  return { maxW: 170, maxH: 68 };
}

function getBodyFontSizePx(size: AttendanceFontSize = 'md'): string {
  if (size === 'sm') return '15px';
  if (size === 'lg') return '20px';
  return '17.5px';
}

/**
 * بناء صفحة شهادة حضور رسمية بمقاس A4 عمودي كامل (794px × 1123px / 210mm × 297mm)
 * بتصميم ذاتي التنسيق بالكامل (Inline CSS) متطابق بين المعاينة والطباعة وتصدير PDF
 */
export function buildAttendanceCertificatePageHtml(params: {
  comp: Competition;
  config: CompetitionAttendanceCertificateConfig;
  entry: EvaluatedParticipantEntry;
  crestDataUrls: OfficialCrestDataUrls;
  customAddresseeOverride?: string;
  forPrintOrPdf?: boolean;
}): string {
  const {
    comp,
    config,
    entry,
    crestDataUrls,
    customAddresseeOverride,
    forPrintOrPdf = true,
  } = params;

  const isRoyal = config.borderStyle !== 'classic_bw';
  const dates = formatCertificateDates(config, entry.latestEvaluationTimestamp);

  const addresseeRaw =
    customAddresseeOverride !== undefined
      ? customAddresseeOverride
      : config.addresseeLine || '';
  const addresseeResolved = resolveAttendanceTextForParticipant({
    rawText: addresseeRaw,
    comp,
    entry,
    config,
    dates,
    customAddresseeOverride,
  }).trim();

  const resolvedTitle = resolveAttendanceTextForParticipant({
    rawText: config.title || DEFAULT_ATTENDANCE_TITLE,
    comp,
    entry,
    config,
    dates,
    customAddresseeOverride,
  }).trim();

  const resolvedBody = resolveAttendanceTextForParticipant({
    rawText: config.bodyText || DEFAULT_ATTENDANCE_BODY_TEXT,
    comp,
    entry,
    config,
    dates,
    customAddresseeOverride,
  });

  const participantNameClean = (entry.participant.name || '').trim();
  const bodyLines = resolvedBody.split(/\r?\n/);

  const primaryColor = isRoyal ? '#09152C' : '#111827';
  const accentGold = isRoyal ? '#B8860B' : '#374151';
  const softGoldBorder = isRoyal ? 'rgba(212,175,55,0.65)' : '#9ca3af';
  const subtleBg = isRoyal ? '#faf8f2' : '#f9fafb';
  const fontSizePx = getBodyFontSizePx(config.bodyFontSize);
  const bodyAlign = config.bodyTextAlign === 'right' ? 'right' : 'center';

  const bodyHtml = bodyLines
    .map(rawLine => {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        return `<div style="height:10px;"></div>`;
      }
      // تمييز السطر الذي يحتوي على اسم المتسابق فقط بشكل مهيب ومتوسط أفقياً وعمودياً داخل خانته
      if (
        participantNameClean &&
        (trimmed === participantNameClean ||
          trimmed === `«${participantNameClean}»` ||
          trimmed === `"${participantNameClean}"`)
      ) {
        return `<div style="margin:16px 0;width:100%;display:flex;justify-content:center;align-items:center;">
          <div style="display:inline-flex;align-items:center;justify-content:center;min-width:60%;max-width:92%;min-height:54px;padding:10px 30px;text-align:center;font-size:22px;line-height:1.35;font-weight:900;color:${primaryColor};background:${subtleBg};border-top:2px solid ${accentGold};border-bottom:2px solid ${accentGold};border-right:1px solid ${softGoldBorder};border-left:1px solid ${softGoldBorder};border-radius:10px;box-sizing:border-box;">
            <span style="display:block;line-height:1.35;text-align:center;">${escapeHtml(
              trimmed
            )}</span>
          </div>
        </div>`;
      }
      // تمييز اسم المتسابق داخل السطر بخط عريض كحلي
      let safeLineHtml = escapeHtml(trimmed);
      if (participantNameClean) {
        const escapedName = escapeHtml(participantNameClean);
        safeLineHtml = safeLineHtml
          .split(escapedName)
          .join(
            `<strong style="color:${primaryColor};font-weight:900;border-bottom:1.5px solid ${softGoldBorder};padding:0 3px;">${escapedName}</strong>`
          );
      }
      return `<p style="margin:0 0 11px 0;font-size:${fontSizePx};line-height:2.05;font-weight:600;color:#1e293b;text-align:${bodyAlign};">${safeLineHtml}</p>`;
    })
    .join('');

  const signatoryLines = (config.signatoryText || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  const signatoryHtml = signatoryLines
    .map((line, i) =>
      i === 0
        ? `<div style="font-size:15.5px;font-weight:900;color:${primaryColor};line-height:1.55;">${escapeHtml(
            line
          )}</div>`
        : `<div style="font-size:13.5px;font-weight:700;color:#334155;line-height:1.55;">${escapeHtml(
            line
          )}</div>`
    )
    .join('');

  const stampDims = getStampPixelDims(config.stampSize);
  const sigDims = getSignaturePixelDims(config.signatureSize);
  const blendCss =
    config.transparentBlend !== false ? 'mix-blend-mode:multiply;' : '';

  const refNumberText = config.showReferenceNumber
    ? `${(config.referencePrefix || '').trim()}${String(
        entry.requestNumber || entry.serialNumber
      ).padStart(3, '0')}`
    : '';

  const infoItems: { label: string; value: string }[] = [
    { label: 'المستوى', value: entry.levelName },
  ];
  if (entry.committeeName) {
    infoItems.push({ label: 'اللجنة', value: entry.committeeName });
  }
  if (entry.wilayat) {
    infoItems.push({ label: 'الولاية', value: entry.wilayat });
  }
  if (entry.civilId) {
    infoItems.push({ label: 'الرقم المدني', value: entry.civilId });
  }

  const participantInfoBarHtml =
    config.showParticipantInfoBar && infoItems.length > 0
      ? `<div style="margin:20px 0 6px 0;padding:10px 18px;min-height:44px;border-radius:10px;background:${subtleBg};border:1px solid ${softGoldBorder};display:flex;flex-wrap:wrap;align-items:center;justify-content:center;column-gap:16px;row-gap:6px;line-height:1.4;box-sizing:border-box;">
          ${infoItems
            .map(
              item => `<div style="display:inline-flex;align-items:center;justify-content:center;gap:5px;font-size:13px;line-height:1.4;color:#334155;font-weight:700;">
                <span style="color:${accentGold};font-weight:900;line-height:1.4;">${escapeHtml(
                item.label
              )}:</span>
                <span style="color:${primaryColor};font-weight:800;line-height:1.4;">${escapeHtml(
                item.value
              )}</span>
              </div>`
            )
            .join(
              `<span style="display:inline-flex;align-items:center;color:${softGoldBorder};font-weight:900;line-height:1;">|</span>`
            )}
        </div>`
      : '';

  const crestsBanner = buildOfficialCrestsBannerHtml({
    variant: 'portrait',
    crestDataUrls,
  });

  const outerSizeStyle = forPrintOrPdf
    ? 'width:794px;height:1123px;padding:24px;'
    : 'width:794px;height:1123px;padding:24px;';

  return `
    <div class="attendance-cert-page" dir="rtl" style="${outerSizeStyle}box-sizing:border-box;background:#ffffff;color:#0f172a;font-family:'Tajawal','Cairo',sans-serif;direction:rtl;text-align:right;position:relative;overflow:hidden;display:flex;flex-direction:column;">
      <!-- الإطار الرسمي المزدوج -->
      <div style="flex:1;display:flex;flex-direction:column;border:${
        isRoyal ? '2.5px solid #09152C' : '2px solid #1f2937'
      };border-radius:12px;padding:5px;box-sizing:border-box;background:#ffffff;">
        <div style="flex:1;display:flex;flex-direction:column;border:1.5px solid ${
          isRoyal ? '#D4AF37' : '#9ca3af'
        };border-radius:8px;padding:16px 22px 14px 22px;box-sizing:border-box;position:relative;background:#ffffff;">

          <!-- ترويسة الشعارات الرسمية الثلاثة -->
          <div style="margin:-16px -22px 14px -22px;">
            ${crestsBanner}
          </div>

          <!-- صف التاريخ التلقائي (الهجري وأسفل منه الميلادي) + الجهة الموجه إليها -->
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding-bottom:12px;border-bottom:1px solid ${
            isRoyal ? 'rgba(212,175,55,0.4)' : '#e5e7eb'
          };">
            <div style="flex:1;min-width:0;padding-top:4px;">
              ${
                addresseeResolved
                  ? `<div style="font-size:15.5px;font-weight:900;color:${primaryColor};line-height:1.65;">${escapeHtml(
                      addresseeResolved
                    )}</div>`
                  : ''
              }
            </div>
            <div style="flex-shrink:0;text-align:left;direction:rtl;background:${subtleBg};border:1px solid ${softGoldBorder};border-radius:8px;padding:8px 14px;min-width:210px;box-sizing:border-box;">
              <div style="font-size:12.5px;font-weight:900;color:${primaryColor};line-height:1.5;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:1px 0;">
                <span style="color:${accentGold};font-weight:800;">التاريخ:</span>
                <span>${escapeHtml(dates.hijri)}</span>
              </div>
              <div style="font-size:12px;font-weight:800;color:#334155;line-height:1.5;display:flex;align-items:center;justify-content:space-between;gap:10px;border-top:1px dashed ${softGoldBorder};margin-top:4px;padding-top:4px;">
                <span style="color:#64748b;font-weight:700;">الموافق:</span>
                <span>${escapeHtml(dates.gregorian)}</span>
              </div>
              ${
                refNumberText
                  ? `<div style="font-size:11.5px;font-weight:800;color:#475569;line-height:1.5;display:flex;align-items:center;justify-content:space-between;gap:10px;border-top:1px dashed ${softGoldBorder};margin-top:4px;padding-top:4px;">
                      <span style="color:#64748b;font-weight:700;">الرقم:</span>
                      <span style="font-family:monospace;font-weight:900;">${escapeHtml(
                        refNumberText
                      )}</span>
                    </div>`
                  : ''
              }
            </div>
          </div>

          <!-- عنوان الوثيقة الوسطي -->
          <div style="margin:20px 0 14px 0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;">
            <div style="display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:10px 36px;border-radius:10px;background:${
              isRoyal
                ? 'linear-gradient(135deg,#09152C,#162F5B)'
                : '#1f2937'
            };color:${
    isRoyal ? '#F8E6A0' : '#ffffff'
  };font-size:21px;line-height:1.3;font-weight:900;border:1.5px solid ${
    isRoyal ? '#D4AF37' : '#111827'
  };box-sizing:border-box;">
              <span style="display:block;line-height:1.3;text-align:center;">${escapeHtml(
                resolvedTitle
              )}</span>
            </div>
            <div style="width:140px;height:2.5px;margin:10px auto 0 auto;background:${
              isRoyal
                ? 'linear-gradient(90deg,transparent,#D4AF37,transparent)'
                : '#9ca3af'
            };"></div>
          </div>

          <!-- نص الشهادة في منتصف الصفحة -->
          <div style="flex:1;display:flex;flex-direction:column;justify-content:center;padding:8px 18px;text-align:${bodyAlign};">
            <div>
              ${bodyHtml}
            </div>
            ${participantInfoBarHtml}
          </div>

          <!-- قسم الختم والتوقيع واسم ووظيفة الموقّع أسفل الصفحة -->
          <div style="margin-top:14px;padding-top:16px;border-top:1px dashed ${
            isRoyal ? 'rgba(212,175,55,0.45)' : '#d1d5db'
          };display:flex;align-items:flex-end;justify-content:space-between;gap:24px;min-height:165px;">

            <!-- المساحة اليمنى: الختم الرسمي (اختياري) أو مساحة متوازنة -->
            <div style="flex:1;display:flex;align-items:center;justify-content:center;min-height:135px;">
              ${
                config.stampImage
                  ? `<img src="${config.stampImage}" alt="الختم الرسمي" style="max-width:${stampDims.maxW}px;max-height:${stampDims.maxH}px;width:auto;height:auto;object-fit:contain;display:block;${blendCss}" />`
                  : ''
              }
            </div>

            <!-- المساحة اليسرى (موضع الاعتماد الرسمي): التوقيع + اسم ووظيفة الموقّع -->
            <div style="min-width:270px;max-width:360px;text-align:center;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;padding:0 10px;">
              ${
                config.signatureImage
                  ? `<div style="margin-bottom:6px;display:flex;align-items:center;justify-content:center;min-height:56px;">
                      <img src="${config.signatureImage}" alt="التوقيع" style="max-width:${sigDims.maxW}px;max-height:${sigDims.maxH}px;width:auto;height:auto;object-fit:contain;display:block;${blendCss}" />
                    </div>`
                  : `<div style="height:46px;"></div>`
              }
              <div style="width:180px;height:1px;background:${softGoldBorder};margin-bottom:8px;"></div>
              <div style="text-align:center;">
                ${signatoryHtml}
              </div>
            </div>
          </div>

          <!-- تذييل الصفحة الرسمي -->
          <div style="margin-top:14px;padding-top:8px;border-top:1px solid ${
            isRoyal ? 'rgba(15,35,71,0.12)' : '#e5e7eb'
          };display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:10.5px;color:#64748b;font-weight:700;">
            <span>${escapeHtml(comp.name)}${
    comp.seasonText ? ` — ${escapeHtml(comp.seasonText)}` : ''
  }</span>
            <span>${escapeHtml(
              (config.footerNote || '').trim() ||
                'إدارة الأوقاف والشؤون الدينية بمحافظة الظاهرة'
            )}</span>
          </div>
        </div>
      </div>
    </div>
  `;
}

/**
 * تجميع مستند HTML كامل (صفحة A4 لكل متسابق) للطباعة أو التحويل عبر خادم PDF
 */
export function buildAttendanceCertificatesDocumentHtml(params: {
  comp: Competition;
  config: CompetitionAttendanceCertificateConfig;
  entries: EvaluatedParticipantEntry[];
  crestDataUrls: OfficialCrestDataUrls;
  customAddresseeOverride?: string;
}): string {
  const { comp, config, entries, crestDataUrls, customAddresseeOverride } = params;

  const pagesHtml = entries
    .map((entry, idx) => {
      const pageBreakStyle =
        idx < entries.length - 1
          ? 'page-break-after:always;break-after:page;'
          : '';
      return `<div class="cert-sheet-wrap" style="width:210mm;height:297mm;margin:0 auto;overflow:hidden;${pageBreakStyle}display:flex;align-items:center;justify-content:center;background:#ffffff;">
        ${buildAttendanceCertificatePageHtml({
          comp,
          config,
          entry,
          crestDataUrls,
          customAddresseeOverride,
          forPrintOrPdf: true,
        })}
      </div>`;
    })
    .join('\n');

  const originBase =
    typeof window !== 'undefined' ? `${window.location.origin}/` : '/';

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <base href="${originBase}" />
  <title>شهادات الحضور — ${escapeHtml(comp.name)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap" rel="stylesheet">
  <style>
    @page {
      size: A4 portrait;
      margin: 0;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      font-family: 'Tajawal', 'Cairo', sans-serif;
      direction: rtl;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .cert-sheet-wrap {
      width: 210mm !important;
      height: 297mm !important;
      overflow: hidden;
    }
    .attendance-cert-page {
      width: 210mm !important;
      height: 297mm !important;
      padding: 6.5mm !important;
    }
  </style>
</head>
<body dir="rtl">
  ${pagesHtml}
</body>
</html>`;
}

/**
 * طباعة مباشرة لشهادة واحدة أو عدة شهادات بمقاس A4 عبر إطار طباعة مخفي آمن
 * (يعمل بسلاسة داخل جميع المتصفحات والإطارات المضمنة بدون نوافذ منبثقة محظورة)
 */
export async function printAttendanceCertificatesA4(params: {
  comp: Competition;
  config: CompetitionAttendanceCertificateConfig;
  entries: EvaluatedParticipantEntry[];
  customAddresseeOverride?: string;
  showToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}): Promise<boolean> {
  const { comp, config, entries, customAddresseeOverride, showToast } = params;
  if (!entries.length) {
    showToast?.('يرجى تحديد متسابق واحد على الأقل للطباعة.', 'error');
    return false;
  }

  try {
    showToast?.(
      entries.length === 1
        ? `جارِ تجهيز شهادة حضور «${entries[0].participant.name}» للطباعة...`
        : `جارِ تجهيز (${entries.length}) شهادة حضور للطباعة بمقاس A4...`,
      'info'
    );

    const crestDataUrls = await getOfficialCrestDataUrls();
    const docHtml = buildAttendanceCertificatesDocumentHtml({
      comp,
      config,
      entries,
      crestDataUrls,
      customAddresseeOverride,
    });

    // إزالة أي إطار طباعة قديم
    const existingFrame = document.getElementById('attendance-cert-print-frame');
    if (existingFrame && existingFrame.parentNode) {
      existingFrame.parentNode.removeChild(existingFrame);
    }

    const iframe = document.createElement('iframe');
    iframe.id = 'attendance-cert-print-frame';
    iframe.setAttribute('data-pdf-export-host', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '210mm';
    iframe.style.height = '297mm';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.style.zIndex = '-1';
    document.body.appendChild(iframe);

    await new Promise<void>(resolve => {
      iframe.onload = () => resolve();
      iframe.srcdoc = docHtml;
      setTimeout(resolve, 900);
    });

    try {
      const iframeDoc = iframe.contentDocument;
      if (iframeDoc?.fonts?.ready) {
        await Promise.race([
          iframeDoc.fonts.ready,
          new Promise(r => setTimeout(r, 800)),
        ]);
      }
      const imgs = Array.from(iframeDoc?.querySelectorAll('img') || []);
      await Promise.all(
        imgs.map(img =>
          typeof img.decode === 'function'
            ? img.decode().catch(() => undefined)
            : Promise.resolve()
        )
      );
    } catch {
      // ignore iframe font/image decode warnings
    }

    await new Promise(r => setTimeout(r, 150));

    if (iframe.contentWindow) {
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
    }

    setTimeout(() => {
      try {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      } catch {
        // ignore cleanup error
      }
    }, 60000);

    return true;
  } catch (err) {
    console.error('Attendance print failed:', err);
    showToast?.('تعذر فتح نافذة الطباعة، يمكنك استخدام زر تصدير PDF بدلاً منها.', 'error');
    return false;
  }
}

let isExportingAttendancePdf = false;

/**
 * تصدير شهادة حضور واحدة أو ملف PDF مجمع لجميع المحددين (صفحة A4 مستقلة لكل متسابق)
 */
export async function exportAttendanceCertificatesPDF(params: {
  comp: Competition;
  config: CompetitionAttendanceCertificateConfig;
  entries: EvaluatedParticipantEntry[];
  customAddresseeOverride?: string;
  onProgress?: (current: number, total: number) => void;
  showToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}): Promise<boolean> {
  const {
    comp,
    config,
    entries,
    customAddresseeOverride,
    onProgress,
    showToast,
  } = params;

  if (entries.length === 0) {
    showToast?.('يرجى تحديد متسابق واحد على الأقل لتصدير PDF.', 'error');
    return false;
  }

  if (isExportingAttendancePdf) {
    showToast?.('جاري تصدير ملف شهادات الحضور حالياً، يرجى الانتظار...', 'info');
    return false;
  }

  isExportingAttendancePdf = true;

  try {
    showToast?.(
      entries.length === 1
        ? `جارِ تجهيز شهادة «${entries[0].participant.name}» بصيغة PDF...`
        : `جارِ تجهيز ملف PDF يضم (${entries.length}) شهادة حضور (A4)...`,
      'info'
    );

    const crestDataUrls = await getOfficialCrestDataUrls();
    const safeCompName = sanitizePdfFileName(comp.name || 'المسابقة');
    const fileName =
      entries.length === 1
        ? `شهادة_حضور_${sanitizePdfFileName(entries[0].participant.name)}`
        : `شهادات_حضور_${safeCompName}_${entries.length}_متسابق`;

    // المحاولة الأولى: خادم PDF عالي الدقة إن توفر (سريع ونصي متجهي)
    if (await isServerPdfAvailable()) {
      onProgress?.(1, entries.length);
      const serverHtml = buildAttendanceCertificatesDocumentHtml({
        comp,
        config,
        entries,
        crestDataUrls,
        customAddresseeOverride,
      });
      const downloaded = await tryServerPdfDownload(serverHtml, 'portrait', fileName);
      if (downloaded) {
        onProgress?.(entries.length, entries.length);
        showToast?.(
          entries.length === 1
            ? 'تم تصدير شهادة الحضور بصيغة PDF بنجاح!'
            : `تم تصدير (${entries.length}) شهادة حضور في ملف PDF واحد بنجاح!`,
          'success'
        );
        return true;
      }
    }

    // المحاولة الثانية (متصفح العميل — يعمل على Netlify وجميع الأجهزة بدون خادم)
    await waitFontsBriefly(500);
    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const host = document.createElement('div');
    host.setAttribute('data-pdf-export-host', 'true');
    host.style.position = 'fixed';
    host.style.left = '-12000px';
    host.style.top = '0';
    host.style.width = '794px';
    host.style.background = '#ffffff';
    host.style.zIndex = '-1';
    host.setAttribute('dir', 'rtl');
    document.body.appendChild(host);

    const ignoreFilter = createIsolatedIgnoreFilter(host);

    try {
      await withRtlCanvasText(async () => {
        for (let i = 0; i < entries.length; i++) {
          onProgress?.(i + 1, entries.length);
          const entry = entries[i];

          host.innerHTML = buildAttendanceCertificatePageHtml({
            comp,
            config,
            entry,
            crestDataUrls,
            customAddresseeOverride,
            forPrintOrPdf: true,
          });

          const pageEl = host.firstElementChild as HTMLElement | null;
          if (!pageEl) continue;

          await inlineAndDecodeImages(pageEl);
          await yieldToMainThread();

          const canvas = await html2canvas(pageEl, {
            scale: entries.length > 25 ? 1.65 : 2,
            useCORS: true,
            allowTaint: true,
            backgroundColor: '#ffffff',
            width: 794,
            height: 1123,
            windowWidth: 794,
            windowHeight: 1123,
            logging: false,
            ignoreElements: ignoreFilter,
          });

          const imgData = canvas.toDataURL('image/jpeg', 0.92);
          if (i > 0) pdf.addPage('a4', 'portrait');
          pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
          canvas.width = 0;
          canvas.height = 0;
        }
      });
    } finally {
      if (host.parentNode) host.parentNode.removeChild(host);
    }

    pdf.save(`${fileName}.pdf`);
    showToast?.(
      entries.length === 1
        ? 'تم تصدير شهادة الحضور بصيغة PDF بنجاح!'
        : `تم تصدير (${entries.length}) شهادة حضور في ملف PDF واحد بنجاح!`,
      'success'
    );
    return true;
  } catch (err) {
    console.error('Attendance PDF export failed:', err);
    showToast?.('تعذر تصدير ملف PDF لشهادات الحضور، يرجى المحاولة مرة أخرى.', 'error');
    return false;
  } finally {
    isExportingAttendancePdf = false;
  }
}

/**
 * تصدير إعدادات الشهادة فقط كملف JSON صغير لاستيرادها في أي مسابقة أو جهاز آخر
 */
export function downloadAttendanceConfigJson(
  compName: string,
  config: CompetitionAttendanceCertificateConfig
): void {
  const payload = {
    type: 'quran_competition_attendance_certificate_config',
    version: '1.0',
    exportedAt: new Date().toISOString(),
    sourceCompetitionName: compName,
    config: {
      ...config,
      // عدم تصدير رمز المشاركة لتوليد رمز جديد للمسابقة المستوردة
      shareToken: undefined,
      shareEnabled: false,
    },
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `إعدادات_شهادة_الحضور_${sanitizePdfFileName(compName)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
