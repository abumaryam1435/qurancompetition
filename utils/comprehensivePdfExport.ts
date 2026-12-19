import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { Competition, CompetitionLevel } from '../types';
import {
  isServerPdfAvailable,
  sanitizePdfFileName,
  tryServerPdfDownload,
  waitFontsBriefly,
  createIsolatedIgnoreFilter,
  withRtlCanvasText,
  yieldToMainThread,
  getOfficialCrestDataUrls,
  buildOfficialCrestsBannerHtml,
  inlineAndDecodeImages,
  OfficialCrestDataUrls,
} from './fastPdfExport';
import {
  DEFAULT_REPORT_TEXT_ALIGN,
  ReportTextAlignMode,
  getAlignedTextAlignCss,
  measureTextBlockWidthPx,
  renderAlignedTextHtml,
} from './textAlignUtils';

export type ComprehensivePdfPageBreakMode = 'separate_per_level' | 'fit_multiple';

export interface ComprehensivePdfOptions {
  comp: Competition;
  allResults: any[];
  filteredResults: any[];
  baseFilteredResults: any[];
  levelSectionsOverride?: { level: CompetitionLevel; results: any[] }[];
  visibleColumns?: string[];
  pageBreakMode?: ComprehensivePdfPageBreakMode;
  textAlignMode?: ReportTextAlignMode;
  wilayatOptions: { value: string; label: string; count: number }[];
  genderOptions: { value: string; label: string; count: number }[];
  getEvaluatorName: (evaluatorId: number, fallbackName?: string) => string;
  formatJuzsDisplay: (raw?: string) => string;
  onProgress?: (msg: string) => void;
}

interface LevelPalette {
  bannerBg: string;
  bannerText: string;
  subBannerBg: string;
  subBannerText: string;
  studentHeaderBg: string;
  evalHeaderBg: string;
  summaryHeaderBg: string;
}

const LEVEL_PALETTES: LevelPalette[] = [
  {
    bannerBg: '#064E3B',
    bannerText: '#FDE68A',
    subBannerBg: '#FEF3C7',
    subBannerText: '#78350F',
    studentHeaderBg: '#0F172A',
    evalHeaderBg: '#1E3A8A',
    summaryHeaderBg: '#047857',
  },
  {
    bannerBg: '#1E3A8A',
    bannerText: '#FDE68A',
    subBannerBg: '#EFF6FF',
    subBannerText: '#1E3A8A',
    studentHeaderBg: '#0F172A',
    evalHeaderBg: '#1D4ED8',
    summaryHeaderBg: '#065F46',
  },
  {
    bannerBg: '#4C1D95',
    bannerText: '#FDE68A',
    subBannerBg: '#F5F3FF',
    subBannerText: '#4C1D95',
    studentHeaderBg: '#1E1B4B',
    evalHeaderBg: '#4338CA',
    summaryHeaderBg: '#065F46',
  },
  {
    bannerBg: '#78350F',
    bannerText: '#FEF3C7',
    subBannerBg: '#FFFBEB',
    subBannerText: '#78350F',
    studentHeaderBg: '#1C1917',
    evalHeaderBg: '#1E3A8A',
    summaryHeaderBg: '#065F46',
  },
  {
    bannerBg: '#134E4A',
    bannerText: '#FDE68A',
    subBannerBg: '#F0FDFA',
    subBannerText: '#134E4A',
    studentHeaderBg: '#0F172A',
    evalHeaderBg: '#0F766E',
    summaryHeaderBg: '#065F46',
  },
  {
    bannerBg: '#831843',
    bannerText: '#FDE68A',
    subBannerBg: '#FFF1F2',
    subBannerText: '#831843',
    studentHeaderBg: '#0F172A',
    evalHeaderBg: '#1E3A8A',
    summaryHeaderBg: '#065F46',
  },
];

function escapeHtml(val: any): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatEvalDateShort(ts?: number | string | null): string {
  if (ts === null || ts === undefined || ts === '') return '-';
  const num = Number(ts);
  const d =
    Number.isFinite(num) && num > 0 ? new Date(num) : new Date(String(ts));
  if (Number.isNaN(d.getTime())) return '-';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * تقسيم المتسابقين إلى دفعات صفحات بحيث لا ينقسم سجل أي متسابق (مهما كان عدد مقيميه) بين صفحتين أبداً
 */
function chunkResultsBySubRows(
  results: any[],
  maxSubRowsPerPage = 18,
  expandEvaluations = true
): any[][] {
  if (!results || results.length === 0) return [[]];
  const pages: any[][] = [];
  let currentPage: any[] = [];
  let currentSubRowCount = 0;

  for (const r of results) {
    const spanCount = expandEvaluations
      ? Math.max(1, Array.isArray(r.evaluations) ? r.evaluations.length : 1)
      : 1;
    if (
      currentPage.length > 0 &&
      currentSubRowCount + spanCount > maxSubRowsPerPage
    ) {
      pages.push(currentPage);
      currentPage = [];
      currentSubRowCount = 0;
    }
    currentPage.push(r);
    currentSubRowCount += spanCount;
  }

  if (currentPage.length > 0) {
    pages.push(currentPage);
  }
  return pages;
}

interface PdfColSpec {
  group: 'student' | 'eval' | 'summary';
  colKey: string;
  labelHtml: string;
  baseWeight: number;
  isFlex?: boolean;
  align?: 'center' | 'right';
  fontSize?: string;
  segIdx?: number;
}

const DEFAULT_ALL_VISIBLE_COLUMNS = [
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
  'registrationDate',
  'evaluatorsCount',
  'evaluatorScores',
  'segmentAverages',
  'evalDate',
  'maxScore',
  'deductions',
  'averageScore',
  'percentage',
  'grade',
];

function buildMergedColSpecs(
  maxSegments: number,
  visibleColumns?: string[],
  targetWidthPx = 1632
): {
  specs: PdfColSpec[];
  widths: number[];
  hasEvalGroup: boolean;
} {
  const TARGET_INNER_WIDTH = targetWidthPx; // Default: 1680px sheet - 44px horizontal padding - 4px borders
  const hasFilter = Array.isArray(visibleColumns);
  const visibleSet = new Set(
    hasFilter && visibleColumns!.length > 0
      ? visibleColumns!
      : DEFAULT_ALL_VISIBLE_COLUMNS
  );
  const isCol = (k: string) => visibleSet.has(k);

  const evSegW = maxSegments <= 5 ? 27 : 24;
  const avgSegW = maxSegments <= 5 ? 34 : 29;

  const specs: PdfColSpec[] = [];

  // المجموعة 1: بيانات المتسابق الأساسية
  const g1Defs: PdfColSpec[] = [
    { group: 'student', colKey: 'rankInLevel', labelHtml: 'المركز بالمستوى', baseWeight: 46, align: 'center', fontSize: '9px' },
    { group: 'student', colKey: 'overallRank', labelHtml: 'الترتيب العام', baseWeight: 38, align: 'center', fontSize: '9px' },
    { group: 'student', colKey: 'requestNumber', labelHtml: 'رقم الطلب', baseWeight: 78, align: 'center' },
    { group: 'student', colKey: 'name', labelHtml: 'الاسم الكامل', baseWeight: 132, isFlex: true, align: 'right' },
    { group: 'student', colKey: 'civilId', labelHtml: 'الرقم المدني', baseWeight: 54, align: 'center' },
    { group: 'student', colKey: 'phone', labelHtml: 'رقم الهاتف', baseWeight: 54, align: 'center' },
    { group: 'student', colKey: 'gender', labelHtml: 'الجنس', baseWeight: 28, align: 'center' },
    { group: 'student', colKey: 'wilayat', labelHtml: 'الولاية', baseWeight: 42, align: 'center' },
    { group: 'student', colKey: 'level', labelHtml: 'مستوى المشاركة', baseWeight: 92, isFlex: true, align: 'right' },
    { group: 'student', colKey: 'juzsOrSurahs', labelHtml: 'المقرر / الأجزاء', baseWeight: 82, isFlex: true, align: 'right' },
    { group: 'student', colKey: 'registrationDate', labelHtml: 'تاريخ التسجيل', baseWeight: 60, align: 'center' },
    { group: 'student', colKey: 'maxScore', labelHtml: 'الدرجة العظمى', baseWeight: 42, align: 'center', fontSize: '9px' },
  ];

  const activeG1 = g1Defs.filter(d => isCol(d.colKey));
  if (activeG1.length > 0) {
    specs.push({ group: 'student', colKey: 'serial', labelHtml: 'م', baseWeight: 24, align: 'center' });
    specs.push(...activeG1);
  }

  // المجموعة 2: بيانات التقييم التفصيلية لكل مقيم
  const showEvalScores = isCol('evaluatorScores');
  const showEvalDate = isCol('evalDate');
  if (showEvalScores) {
    specs.push({ group: 'eval', colKey: 'evName', labelHtml: 'المقيم المعتمد', baseWeight: 90, isFlex: true, align: 'right' });
  }
  if (showEvalDate) {
    specs.push({ group: 'eval', colKey: 'evDate', labelHtml: 'تاريخ التقييم', baseWeight: 60, align: 'center', fontSize: '9px' });
  }
  if (showEvalScores) {
    for (let i = 0; i < maxSegments; i++) {
      specs.push({
        group: 'eval',
        colKey: 'evSeg',
        labelHtml: `م${i + 1}`,
        baseWeight: evSegW,
        align: 'center',
        fontSize: '9.5px',
        segIdx: i,
      });
    }
    specs.push({ group: 'eval', colKey: 'evDeduction', labelHtml: 'خصم المقيم', baseWeight: 38, align: 'center', fontSize: '9px' });
    specs.push({ group: 'eval', colKey: 'evScore', labelHtml: 'درجة المقيم', baseWeight: 44, align: 'center', fontSize: '9px' });
    specs.push({ group: 'eval', colKey: 'evNotes', labelHtml: 'ملاحظات المقيم', baseWeight: 76, isFlex: true, align: 'right' });
  }

  // المجموعة 3: خلاصة المتوسطات والدرجة النهائية
  if (isCol('segmentAverages')) {
    for (let i = 0; i < maxSegments; i++) {
      specs.push({
        group: 'summary',
        colKey: 'avgSeg',
        labelHtml: `متوسط<br/>م${i + 1}`,
        baseWeight: avgSegW,
        align: 'center',
        fontSize: '8.5px',
        segIdx: i,
      });
    }
  }
  if (isCol('evaluatorsCount')) {
    specs.push({ group: 'summary', colKey: 'evaluatorsCount', labelHtml: 'عدد المقيمين', baseWeight: 36, align: 'center', fontSize: '9px' });
  }
  if (isCol('evaluatorsCount') || showEvalScores) {
    specs.push({ group: 'summary', colKey: 'highestEvalScore', labelHtml: 'أعلى تقييم', baseWeight: 36, align: 'center', fontSize: '9px' });
    specs.push({ group: 'summary', colKey: 'lowestEvalScore', labelHtml: 'أدنى تقييم', baseWeight: 36, align: 'center', fontSize: '9px' });
    specs.push({ group: 'summary', colKey: 'evalSpread', labelHtml: 'الفارق', baseWeight: 32, align: 'center', fontSize: '9px' });
  }
  if (isCol('deductions')) {
    specs.push({ group: 'summary', colKey: 'totalDeductions', labelHtml: 'متوسط الخصم', baseWeight: 38, align: 'center', fontSize: '9px' });
  }
  if (isCol('averageScore')) {
    specs.push({ group: 'summary', colKey: 'averageScore', labelHtml: 'الدرجة النهائية المعتمدة', baseWeight: 52, isFlex: true, align: 'center', fontSize: '9px' });
  }
  if (isCol('percentage')) {
    specs.push({ group: 'summary', colKey: 'percentage', labelHtml: 'النسبة المئوية', baseWeight: 42, align: 'center', fontSize: '9px' });
  }
  if (isCol('grade')) {
    specs.push({ group: 'summary', colKey: 'grade', labelHtml: 'التقدير العام', baseWeight: 58, isFlex: true, align: 'center', fontSize: '9.5px' });
  }

  if (specs.length === 0) {
    specs.push({ group: 'student', colKey: 'name', labelHtml: 'الاسم الكامل', baseWeight: 160, isFlex: true, align: 'right' });
  }

  const fixedSpecs = specs.filter(s => !s.isFlex);
  const flexSpecs = specs.filter(s => s.isFlex);
  const fixedSum = fixedSpecs.reduce((a, s) => a + s.baseWeight, 0);

  const widths = new Array<number>(specs.length).fill(0);

  if (flexSpecs.length > 0 && fixedSum < TARGET_INNER_WIDTH - 120) {
    const flexRemaining = TARGET_INNER_WIDTH - fixedSum;
    const flexWeightSum = flexSpecs.reduce((a, s) => a + s.baseWeight, 0);
    specs.forEach((s, idx) => {
      widths[idx] = s.isFlex
        ? Math.max(54, Math.floor((flexRemaining * s.baseWeight) / Math.max(1, flexWeightSum)))
        : s.baseWeight;
    });
  } else {
    const totalWeight = specs.reduce((a, s) => a + s.baseWeight, 0);
    specs.forEach((s, idx) => {
      widths[idx] = Math.max(26, Math.floor((TARGET_INNER_WIDTH * s.baseWeight) / Math.max(1, totalWeight)));
    });
  }

  // ضبط أي فرق بمقدار 1px ليطابق إجمالي العرض 1632px بدقة
  let diff = TARGET_INNER_WIDTH - widths.reduce((a, b) => a + b, 0);
  const adjustIndices = flexSpecs.length > 0
    ? specs.map((s, i) => (s.isFlex ? i : -1)).filter(i => i >= 0)
    : specs.map((_, i) => i);
  let cursor = 0;
  while (diff !== 0 && adjustIndices.length > 0) {
    const targetIdx = adjustIndices[cursor % adjustIndices.length];
    if (diff > 0) {
      widths[targetIdx]++;
      diff--;
    } else if (widths[targetIdx] > 26) {
      widths[targetIdx]--;
      diff++;
    } else {
      break;
    }
    cursor++;
  }

  const hasEvalGroup = specs.some(s => s.group === 'eval');
  return { specs, widths, hasEvalGroup };
}

function computeComprehensiveUnifiedLayout(params: {
  specs: PdfColSpec[];
  results: any[];
  maxContentWidthPx: number;
  getEvaluatorName: (evaluatorId: number, fallbackName?: string) => string;
  formatJuzsDisplay: (raw?: string) => string;
}): { unifiedWidthPx: number; estimatedRawWidthPx: number } {
  const { specs, results, maxContentWidthPx, getEvaluatorName, formatJuzsDisplay } = params;

  const colNeeds = specs.map(spec => {
    const cleanHeader = spec.labelHtml.replace(/<[^>]+>/g, ' ').trim();
    const headerNeed = cleanHeader.length * 9.2 + 22;
    let maxValLen = cleanHeader.length;

    (results || []).forEach(r => {
      let sample = '';
      switch (spec.colKey) {
        case 'serial':
          sample = '999';
          break;
        case 'rankInLevel':
          sample = r?.isUnmemorized ? 'غير حافظ' : String(r?.rankInLevel ?? '-');
          break;
        case 'overallRank':
          sample = r?.isUnmemorized ? 'غير حافظ' : String(r?.overallRank ?? '-');
          break;
        case 'requestNumber':
          sample = String(r?.participant?.requestNumber || '-');
          break;
        case 'name':
          sample = String(r?.participant?.name || '-');
          break;
        case 'civilId':
          sample = String(r?.participant?.civilId || '-');
          break;
        case 'phone':
          sample = String(r?.participant?.phone || '-');
          break;
        case 'gender':
          sample = String(r?.participant?.gender || '-');
          break;
        case 'wilayat':
          sample = String(r?.participant?.wilayat || '-');
          break;
        case 'level':
          sample = String(r?.level?.name || '-');
          break;
        case 'juzsOrSurahs':
          sample = formatJuzsDisplay(r?.participant?.juzsOrSurahs || r?.level?.juzsOrSurahs || '');
          break;
        case 'registrationDate':
          sample = r?.participant?.registrationDate ? String(r.participant.registrationDate).split(' ')[0] : '-';
          break;
        case 'evName':
          (r?.evaluations || []).forEach((ev: any) => {
            const n = getEvaluatorName(ev.evaluatorId, ev.evaluatorName);
            if (n.length > maxValLen) maxValLen = n.length;
          });
          sample = '';
          break;
        case 'evDate':
          sample = '2026-12-18';
          break;
        case 'evNotes':
          (r?.evaluations || []).forEach((ev: any) => {
            const nt = String(ev?.notes || '').trim();
            if (nt.length > maxValLen) maxValLen = nt.length;
          });
          sample = '';
          break;
        case 'grade':
          sample = String(r?.gradeInfo?.label || '-');
          break;
        case 'averageScore':
          sample = r?.isUnmemorized ? 'غير حافظ (0)' : String(r?.averageScore ?? '100');
          break;
        case 'percentage':
          sample = '100%';
          break;
        default:
          sample = cleanHeader;
      }
      if (sample.length > maxValLen) {
        maxValLen = sample.length;
      }
    });

    const isWide = spec.colKey === 'juzsOrSurahs' || spec.colKey === 'evNotes';
    const isShortNumeric =
      spec.colKey === 'civilId' ||
      spec.colKey === 'phone' ||
      spec.colKey === 'requestNumber' ||
      spec.colKey === 'registrationDate' ||
      spec.colKey === 'evDate';

    if (spec.colKey === 'serial') return 42;
    if (spec.colKey === 'evSeg' || spec.colKey === 'avgSeg') {
      return Math.max(headerNeed, spec.baseWeight + 8);
    }
    const cappedLen = isWide ? Math.min(maxValLen, 36) : Math.min(maxValLen, 48);
    const charPx = isShortNumeric ? 8.2 : 8.6;
    return Math.max(headerNeed, cappedLen * charPx + 30, spec.baseWeight);
  });

  const estimatedRawWidthPx = Math.round(colNeeds.reduce((a, b) => a + b, 0));
  const targetIdeal = Math.round(estimatedRawWidthPx * 1.12) + 20;
  const clamped = Math.max(500, Math.min(maxContentWidthPx, targetIdeal));
  const unifiedWidthPx = clamped >= maxContentWidthPx - 65 ? maxContentWidthPx : clamped;

  return { unifiedWidthPx, estimatedRawWidthPx };
}

interface MergedTableBlock {
  sectionTitle: string;
  sectionSubtitle: string;
  pageResults: any[];
  allSectionResults?: any[];
  startIndex: number;
  maxSegments: number;
  palette: LevelPalette;
  pageNumberInSection: number;
  totalPagesInSection: number;
  isLastPageOfSection: boolean;
}

function renderSingleMergedTableHtml(params: {
  specs: PdfColSpec[];
  widths: number[];
  hasEvalGroup: boolean;
  tableWidthPx: number;
  withOuterBorder: boolean;
  pageResults: any[];
  allSectionResults?: any[];
  startIndex: number;
  maxSegments: number;
  palette: LevelPalette;
  boostTypography: boolean;
  textAlignMode: ReportTextAlignMode;
  fillerRowsCount?: number;
  getEvaluatorName: (evaluatorId: number, fallbackName?: string) => string;
  formatJuzsDisplay: (raw?: string) => string;
}): string {
  const {
    specs,
    widths,
    hasEvalGroup,
    tableWidthPx,
    withOuterBorder,
    pageResults,
    allSectionResults,
    startIndex,
    maxSegments,
    palette,
    boostTypography,
    textAlignMode,
    fillerRowsCount = 0,
    getEvaluatorName,
    formatJuzsDisplay,
  } = params;

  const colgroupHtml = `<colgroup>${widths
    .map(w => `<col style="width:${w}px;" />`)
    .join('')}</colgroup>`;

  const studentSpecs = specs.filter(s => s.group === 'student');
  const evalSpecs = specs.filter(s => s.group === 'eval');
  const summarySpecs = specs.filter(s => s.group === 'summary');
  const textColCssAlign = getAlignedTextAlignCss(textAlignMode);

  const groupFont = boostTypography ? '12px' : '11px';
  const subHdrFontDefault = boostTypography ? '11.5px' : '9.5px';
  const cellFont = boostTypography ? '12px' : '10px';
  const nameFont = boostTypography ? '12.5px' : '10.5px';
  const cellPad = boostTypography ? '6px 8px' : '4px 3px';

  // حساب عرض موحد لكل عمود نصي داخل هذا القسم ليبقى بداية كل اسم/سطر متوازية في وضع التوسيط مع محاذاة يمين
  const colBlockWidths: Record<string, number> = {};
  if (textAlignMode === 'center_right') {
    const measureSource =
      allSectionResults && allSectionResults.length > 0
        ? allSectionResults
        : pageResults;
    specs.forEach((spec, idx) => {
      if (spec.align !== 'right') return;
      const colMaxW = Math.max(40, (widths[idx] || 120) - 16);
      const vals: string[] = [];
      let fSize = boostTypography ? 12 : 10;
      if (spec.colKey === 'name') {
        fSize = boostTypography ? 12.5 : 10.5;
        measureSource.forEach(r => vals.push(String(r?.participant?.name || '-')));
      } else if (spec.colKey === 'level') {
        fSize = boostTypography ? 11.5 : 9.5;
        measureSource.forEach(r => vals.push(String(r?.level?.name || '-')));
      } else if (spec.colKey === 'juzsOrSurahs') {
        fSize = 9.5;
        measureSource.forEach(r =>
          vals.push(
            formatJuzsDisplay(
              r?.participant?.juzsOrSurahs || r?.level?.juzsOrSurahs || ''
            )
          )
        );
      } else if (spec.colKey === 'evName') {
        fSize = boostTypography ? 12 : 10;
        measureSource.forEach(r => {
          const evList =
            Array.isArray(r?.evaluations) && r.evaluations.length > 0
              ? r.evaluations
              : [null];
          evList.forEach((ev: any) =>
            vals.push(
              ev ? getEvaluatorName(ev.evaluatorId, ev.evaluatorName) : 'بانتظار التقييم'
            )
          );
        });
      } else if (spec.colKey === 'evNotes') {
        fSize = 9.5;
        measureSource.forEach(r => {
          (r?.evaluations || []).forEach((ev: any) =>
            vals.push(ev?.notes ? String(ev.notes).trim() : '-')
          );
        });
      }
      if (vals.length > 0) {
        colBlockWidths[spec.colKey] = measureTextBlockWidthPx(vals, {
          fontSizePx: fSize,
          isBold: spec.colKey !== 'evNotes',
          maxWidthPx: colMaxW,
          paddingPx: 6,
        });
      }
    });
  }

  const groupRowHtml = `
    <tr>
      ${
        studentSpecs.length > 0
          ? `<th colspan="${studentSpecs.length}" style="padding:6px 8px;text-align:center;background:${palette.studentHeaderBg};color:#FDE68A;font-size:${groupFont};font-weight:900;border-left:${
              evalSpecs.length > 0 || summarySpecs.length > 0
                ? '2px solid #F59E0B'
                : 'none'
            };border-bottom:1px solid #334155;box-sizing:border-box;">
              أولاً: بيانات المتسابق الأساسية والمستوى (خلايا مدمجة لكل متسابق)
            </th>`
          : ''
      }
      ${
        evalSpecs.length > 0
          ? `<th colspan="${evalSpecs.length}" style="padding:6px 8px;text-align:center;background:${palette.evalHeaderBg};color:#FFFFFF;font-size:${groupFont};font-weight:900;border-left:${
              summarySpecs.length > 0 ? '2px solid #F59E0B' : 'none'
            };border-bottom:1px solid #334155;box-sizing:border-box;">
              ثانياً: بيانات التقييم التفصيلية لكل مقيم (خلايا مقسمة — كل مقيم في صف مستقل)
            </th>`
          : ''
      }
      ${
        summarySpecs.length > 0
          ? `<th colspan="${summarySpecs.length}" style="padding:6px 8px;text-align:center;background:${palette.summaryHeaderBg};color:#FEF3C7;font-size:${groupFont};font-weight:900;border-left:none;border-bottom:1px solid #334155;box-sizing:border-box;">
              ثالثاً: خلاصة المتوسطات والدرجة النهائية المعتمدة (خلايا مدمجة لكل متسابق)
            </th>`
          : ''
      }
    </tr>
  `;

  const subHeadersHtml = specs
    .map((spec, idx) => {
      const isLastCol = idx === specs.length - 1;
      const nextGroup = !isLastCol ? specs[idx + 1].group : null;
      const isGroupBoundary = !isLastCol && nextGroup !== spec.group;
      const leftBorder = isLastCol
        ? 'none'
        : isGroupBoundary
        ? '2px solid #F59E0B'
        : spec.group === 'eval'
        ? '1px solid #93C5FD'
        : spec.group === 'summary'
        ? '1px solid #6EE7B7'
        : '1px solid #475569';

      let bg = '#1E293B';
      let color = '#FFFFFF';
      if (spec.group === 'eval') {
        bg = spec.colKey === 'evScore' ? '#1E3A8A' : spec.colKey === 'evSeg' ? '#1E40AF' : '#1D4ED8';
        if (spec.colKey === 'evName' || spec.colKey === 'evScore') color = '#FEF08A';
      } else if (spec.group === 'summary') {
        bg = spec.colKey === 'averageScore' ? '#065F46' : '#047857';
        if (spec.colKey === 'averageScore') color = '#FDE68A';
      }

      const align = spec.align === 'right' ? textColCssAlign : 'center';
      const pad = boostTypography ? '7px 8px' : align === 'right' ? '5px 4px' : '5px 2px';
      const fs = boostTypography ? subHdrFontDefault : spec.fontSize || '9.5px';
      return `<th style="padding:${pad};text-align:${align};background:${bg};color:${color};border-left:${leftBorder};border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:${fs};line-height:1.25;">${spec.labelHtml}</th>`;
    })
    .join('');

  let rowsHtml = '';

  if (pageResults.length === 0) {
    rowsHtml = `
      <tr>
        <td colspan="${specs.length}" style="padding:22px;text-align:center;font-weight:800;font-size:13px;color:#64748B;background:#F8FAFC;border:1px solid #CBD5E1;">
          لا يوجد متسابقون مسجلون في هذا القسم حالياً
        </td>
      </tr>
    `;
  } else {
    pageResults.forEach((r, idxOnPage) => {
      const sIdx = startIndex + idxOnPage;
      const evals =
        hasEvalGroup && Array.isArray(r.evaluations) && r.evaluations.length > 0
          ? r.evaluations
          : [null];
      const spanCount = evals.length;
      const isTop3 =
        r.rankInLevel !== null && r.rankInLevel <= 3 && !r.isUnmemorized;

      const studentBg = r.isUnmemorized
        ? '#FFF1F2'
        : isTop3
        ? '#FFFBEB'
        : sIdx % 2 === 0
        ? '#FFFFFF'
        : '#F8FAFC';

      const summaryBg = r.isUnmemorized
        ? '#FFF1F2'
        : sIdx % 2 === 0
        ? '#F0FDF4'
        : '#DCFCE7';

      const rankBg =
        r.rankInLevel === 1
          ? '#FEF08A'
          : r.rankInLevel === 2
          ? '#E2E8F0'
          : r.rankInLevel === 3
          ? '#FED7AA'
          : r.isUnmemorized
          ? '#FFE4E6'
          : studentBg;

      const rankColor =
        r.rankInLevel === 1
          ? '#713F12'
          : r.rankInLevel === 2
          ? '#1E293B'
          : r.rankInLevel === 3
          ? '#7C2D12'
          : r.isUnmemorized
          ? '#9F1239'
          : '#0F172A';

      const rankText = r.isUnmemorized
        ? 'غير حافظ'
        : r.rankInLevel !== null
        ? String(r.rankInLevel)
        : '-';

      const overallRankText = r.isUnmemorized
        ? 'غير حافظ'
        : r.overallRank !== null
        ? String(r.overallRank)
        : '-';

      const gradeLabel = String(r.gradeInfo?.label || '-');
      let gradeBg = '#F1F5F9';
      let gradeFg = '#334155';
      if (gradeLabel.includes('ممتاز')) {
        gradeBg = '#A7F3D0';
        gradeFg = '#064E3B';
      } else if (gradeLabel.includes('جيد جداً') || gradeLabel.includes('جيد جدا')) {
        gradeBg = '#BFDBFE';
        gradeFg = '#1E3A8A';
      } else if (gradeLabel.includes('جيد')) {
        gradeBg = '#FDE68A';
        gradeFg = '#78350F';
      } else if (gradeLabel.includes('مقبول')) {
        gradeBg = '#FED7AA';
        gradeFg = '#7C2D12';
      } else if (gradeLabel.includes('غير حافظ')) {
        gradeBg = '#FECDD3';
        gradeFg = '#881337';
      }

      const regDateShort = r.participant?.registrationDate
        ? String(r.participant.registrationDate).split(' ')[0]
        : '-';

      evals.forEach((ev: any, evIdx: number) => {
        const isFirstSubRow = evIdx === 0;
        const isLastSubRow = evIdx === spanCount - 1;
        const bottomBorder = isLastSubRow
          ? '2px solid #0F172A'
          : '1px solid #93C5FD';
        const mergedCellStyle = `border-bottom:2px solid #0F172A;box-sizing:border-box;overflow:hidden;word-wrap:break-word;`;

        const evRowBg = evIdx % 2 === 0 ? '#EFF6FF' : '#DBEAFE';
        const evScoreBg = evIdx % 2 === 0 ? '#E0F2FE' : '#BAE6FD';

        const evName = ev
          ? getEvaluatorName(ev.evaluatorId, ev.evaluatorName)
          : 'بانتظار التقييم';
        const evScore = ev
          ? ev.isUnmemorized
            ? 0
            : Number(ev.totalScore ?? 0)
          : null;
        const evDeduction =
          ev && evScore !== null
            ? ev.isUnmemorized
              ? r.maxScore
              : Math.max(0, Number(((r.maxScore || 100) - evScore).toFixed(2)))
            : '-';
        const evEvalDateShort = ev ? formatEvalDateShort(ev.timestamp) : '-';

        const cellsHtml = specs
          .map((spec, colIdx) => {
            const isLastCol = colIdx === specs.length - 1;
            const nextGroup = !isLastCol ? specs[colIdx + 1].group : null;
            const isGroupBoundary = !isLastCol && nextGroup !== spec.group;

            if (spec.group === 'eval') {
              const leftBorder = isLastCol
                ? 'none'
                : isGroupBoundary
                ? '2px solid #0F172A'
                : '1px solid #93C5FD';

              if (spec.colKey === 'evName') {
                return `<td style="padding:${cellPad};text-align:${textColCssAlign};vertical-align:middle;background:${evRowBg};color:#1E3A8A;font-weight:800;border-left:${leftBorder};border-bottom:${bottomBorder};box-sizing:border-box;overflow:hidden;word-wrap:break-word;font-size:${cellFont};">${renderAlignedTextHtml(escapeHtml(evName), textAlignMode, colBlockWidths.evName)}</td>`;
              }
              if (spec.colKey === 'evDate') {
                return `<td style="padding:${cellPad};text-align:center;vertical-align:middle;background:${evRowBg};color:#1E3A8A;font-weight:700;border-left:${leftBorder};border-bottom:${bottomBorder};box-sizing:border-box;font-size:${boostTypography ? '11px' : '9px'};white-space:nowrap;"><span dir="ltr" style="display:inline-block;unicode-bidi:isolate;white-space:nowrap;">${escapeHtml(evEvalDateShort)}</span></td>`;
              }
              if (spec.colKey === 'evSeg') {
                const segIdx = spec.segIdx ?? 0;
                if (segIdx >= (r.segmentsCount || maxSegments)) {
                  return `<td style="padding:4px 2px;text-align:center;vertical-align:middle;background:${evRowBg};color:#94A3B8;border-left:${leftBorder};border-bottom:${bottomBorder};box-sizing:border-box;font-size:${cellFont};">—</td>`;
                }
                const foundSeg = ev
                  ? (ev.segments || []).find(
                      (s: any, i: number) =>
                        Number(s.segmentNumber || i + 1) === segIdx + 1
                    )
                  : null;
                const valStr = ev
                  ? ev.isUnmemorized || foundSeg?.isUnmemorized
                    ? '0'
                    : foundSeg
                    ? String(foundSeg.score ?? 0)
                    : '-'
                  : '-';
                return `<td style="padding:4px 2px;text-align:center;vertical-align:middle;background:${evRowBg};color:#1E3A8A;font-weight:800;border-left:${leftBorder};border-bottom:${bottomBorder};box-sizing:border-box;font-size:${cellFont};">${escapeHtml(valStr)}</td>`;
              }
              if (spec.colKey === 'evDeduction') {
                return `<td style="padding:${cellPad};text-align:center;vertical-align:middle;background:${evRowBg};color:#BE123C;font-weight:800;border-left:${leftBorder};border-bottom:${bottomBorder};box-sizing:border-box;font-size:${cellFont};">${escapeHtml(evDeduction)}</td>`;
              }
              if (spec.colKey === 'evScore') {
                const scStr = ev
                  ? ev.isUnmemorized
                    ? 'غير حافظ (0)'
                    : escapeHtml(ev.totalScore)
                  : 'لم يقيم';
                return `<td style="padding:${cellPad};text-align:center;vertical-align:middle;background:${evScoreBg};color:#0C4A6E;font-weight:900;border-left:${leftBorder};border-bottom:${bottomBorder};box-sizing:border-box;font-size:${cellFont};">${scStr}</td>`;
              }
              return `<td style="padding:4px 4px;text-align:${textColCssAlign};vertical-align:middle;background:${evRowBg};color:#334155;font-weight:700;border-left:${leftBorder};border-bottom:${bottomBorder};box-sizing:border-box;overflow:hidden;word-wrap:break-word;font-size:9.5px;">${renderAlignedTextHtml(escapeHtml(ev?.notes ? String(ev.notes).trim() : '-'), textAlignMode, colBlockWidths.evNotes)}</td>`;
            }

            if (!isFirstSubRow) return '';

            const leftBorder = isLastCol
              ? 'none'
              : isGroupBoundary
              ? '2px solid #0F172A'
              : '1px solid #CBD5E1';

            switch (spec.colKey) {
              case 'serial':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${studentBg};color:#475569;font-weight:800;border-left:${leftBorder};${mergedCellStyle}font-size:${cellFont};">${sIdx + 1}</td>`;
              case 'rankInLevel':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${rankBg};color:${rankColor};font-weight:900;border-left:${leftBorder};${mergedCellStyle}font-size:${cellFont};">${escapeHtml(rankText)}</td>`;
              case 'overallRank':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${studentBg};color:#334155;font-weight:800;border-left:${leftBorder};${mergedCellStyle}font-size:${cellFont};">${escapeHtml(overallRankText)}</td>`;
              case 'requestNumber':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${studentBg};color:#334155;font-weight:700;border-left:${leftBorder};${mergedCellStyle}font-size:${boostTypography ? '11px' : '9px'};white-space:nowrap;"><span dir="ltr" style="display:inline-block;unicode-bidi:isolate;white-space:nowrap;">${escapeHtml(r.participant?.requestNumber || '-')}</span></td>`;
              case 'name':
                return `<td rowspan="${spanCount}" style="padding:${boostTypography ? '6px 10px' : '4px 5px'};text-align:${textColCssAlign};vertical-align:middle;background:${studentBg};color:#0F172A;font-weight:900;border-left:${leftBorder};${mergedCellStyle}font-size:${nameFont};">${renderAlignedTextHtml(escapeHtml(r.participant?.name || '-'), textAlignMode, colBlockWidths.name)}</td>`;
              case 'civilId':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${studentBg};color:#334155;font-weight:700;border-left:${leftBorder};${mergedCellStyle}font-size:${boostTypography ? '11px' : '9.5px'};white-space:nowrap;"><span dir="ltr" style="display:inline-block;unicode-bidi:isolate;">${escapeHtml(r.participant?.civilId || '-')}</span></td>`;
              case 'phone':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${studentBg};color:#334155;font-weight:700;border-left:${leftBorder};${mergedCellStyle}font-size:${boostTypography ? '11px' : '9.5px'};white-space:nowrap;"><span dir="ltr" style="display:inline-block;unicode-bidi:isolate;">${escapeHtml(r.participant?.phone || '-')}</span></td>`;
              case 'gender':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${studentBg};color:#334155;font-weight:700;border-left:${leftBorder};${mergedCellStyle}font-size:${cellFont};">${escapeHtml(r.participant?.gender || '-')}</td>`;
              case 'wilayat':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${studentBg};color:#0F172A;font-weight:800;border-left:${leftBorder};${mergedCellStyle}font-size:${cellFont};">${escapeHtml(r.participant?.wilayat || '-')}</td>`;
              case 'level':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:${textColCssAlign};vertical-align:middle;background:#EEF2FF;color:#312E81;font-weight:800;border-left:${leftBorder};${mergedCellStyle}font-size:${boostTypography ? '11.5px' : '9.5px'};">${renderAlignedTextHtml(escapeHtml(r.level?.name || '-'), textAlignMode, colBlockWidths.level)}</td>`;
              case 'juzsOrSurahs':
                return `<td rowspan="${spanCount}" style="padding:4px 4px;text-align:${textColCssAlign};vertical-align:middle;background:#F0FDF4;color:#065F46;font-weight:800;border-left:${leftBorder};${mergedCellStyle}font-size:9.5px;">${renderAlignedTextHtml(escapeHtml(formatJuzsDisplay(r.participant?.juzsOrSurahs || r.level?.juzsOrSurahs || '')), textAlignMode, colBlockWidths.juzsOrSurahs)}</td>`;
              case 'registrationDate':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${studentBg};color:#475569;font-weight:700;border-left:${leftBorder};${mergedCellStyle}font-size:${boostTypography ? '11px' : '9px'};white-space:nowrap;"><span dir="ltr" style="display:inline-block;unicode-bidi:isolate;white-space:nowrap;">${escapeHtml(regDateShort)}</span></td>`;
              case 'maxScore':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${studentBg};color:#0F172A;font-weight:900;border-left:${leftBorder};${mergedCellStyle}font-size:${cellFont};">${escapeHtml(r.maxScore ?? 100)}</td>`;
              case 'avgSeg': {
                const segIdx = spec.segIdx ?? 0;
                if (segIdx >= (r.segmentsCount || maxSegments)) {
                  return `<td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${summaryBg};color:#94A3B8;border-left:${leftBorder};${mergedCellStyle}font-size:${cellFont};">—</td>`;
                }
                const avgVal = r.isUnmemorized ? 0 : r.segmentAverages?.[segIdx] ?? '-';
                return `<td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${summaryBg};color:#065F46;font-weight:800;border-left:${leftBorder};${mergedCellStyle}font-size:${cellFont};">${escapeHtml(avgVal)}</td>`;
              }
              case 'evaluatorsCount':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${summaryBg};color:#065F46;font-weight:800;border-left:${leftBorder};${mergedCellStyle}font-size:${cellFont};">${escapeHtml(r.evaluationsCount ?? 0)}</td>`;
              case 'highestEvalScore':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${summaryBg};color:#065F46;font-weight:800;border-left:${leftBorder};${mergedCellStyle}font-size:${cellFont};">${escapeHtml(r.highestEvalScore !== null && r.highestEvalScore !== undefined ? r.highestEvalScore : '-')}</td>`;
              case 'lowestEvalScore':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${summaryBg};color:#78350F;font-weight:800;border-left:${leftBorder};${mergedCellStyle}font-size:${cellFont};">${escapeHtml(r.lowestEvalScore !== null && r.lowestEvalScore !== undefined ? r.lowestEvalScore : '-')}</td>`;
              case 'evalSpread':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${summaryBg};color:${r.evalSpread > 5 ? '#BE123C' : '#065F46'};font-weight:800;border-left:${leftBorder};${mergedCellStyle}font-size:${cellFont};">${escapeHtml(r.evaluationsCount > 1 ? r.evalSpread : '-')}</td>`;
              case 'totalDeductions':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${r.totalDeductions > 0 ? '#FFF1F2' : summaryBg};color:#BE123C;font-weight:800;border-left:${leftBorder};${mergedCellStyle}font-size:${cellFont};">${escapeHtml(r.isUnmemorized ? r.maxScore : r.totalDeductions !== null && r.totalDeductions !== undefined ? r.totalDeductions : '-')}</td>`;
              case 'averageScore':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${r.isUnmemorized ? '#FFE4E6' : '#FEF3C7'};color:${r.isUnmemorized ? '#9F1239' : '#78350F'};font-weight:900;border-left:${leftBorder};${mergedCellStyle}font-size:${boostTypography ? '12.5px' : '10.5px'};">${escapeHtml(r.isUnmemorized ? 'غير حافظ (0)' : r.averageScore !== null && r.averageScore !== undefined ? r.averageScore : 'لم يقيم')}</td>`;
              case 'percentage':
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${summaryBg};color:#065F46;font-weight:900;border-left:${leftBorder};${mergedCellStyle}font-size:${cellFont};"><span dir="ltr" style="display:inline-block;unicode-bidi:isolate;">${escapeHtml(r.percentage !== null && r.percentage !== undefined && !r.isUnmemorized ? `${r.percentage}%` : '-')}</span></td>`;
              case 'grade':
              default:
                return `<td rowspan="${spanCount}" style="padding:${cellPad};text-align:center;vertical-align:middle;background:${gradeBg};color:${gradeFg};font-weight:900;border-left:${leftBorder};${mergedCellStyle}font-size:${boostTypography ? '11.5px' : '9.5px'};">${escapeHtml(gradeLabel)}</td>`;
            }
          })
          .join('');

        rowsHtml += `<tr>${cellsHtml}</tr>`;
      });
    });

    if (fillerRowsCount > 0) {
      for (let f = 0; f < fillerRowsCount; f++) {
        const fillerCells = specs
          .map((_, colIdx) => {
            const isLastCol = colIdx === specs.length - 1;
            const leftBorder = isLastCol ? 'none' : '1px solid #E2E8F0';
            return `<td style="padding:${cellPad};text-align:center;vertical-align:middle;background:#F8FAFC;color:transparent;border-left:${leftBorder};border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:${nameFont};user-select:none;">—</td>`;
          })
          .join('');
        rowsHtml += `<tr>${fillerCells}</tr>`;
      }
    }
  }

  return `
    <table style="width:${tableWidthPx}px;border-collapse:separate;border-spacing:0;table-layout:fixed;direction:rtl;${
    withOuterBorder ? 'border:2px solid #0F172A;' : 'border:none;'
  }box-sizing:border-box;">
      ${colgroupHtml}
      <thead>
        ${groupRowHtml}
        <tr style="background:#1E293B;color:#FFFFFF;font-weight:900;font-size:${subHdrFontDefault};line-height:1.25;">
          ${subHeadersHtml}
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>
  `;
}

function buildMergedTableBlockHtml(params: {
  block: MergedTableBlock;
  visibleColumns?: string[];
  unifiedWidthPx: number;
  textAlignMode: ReportTextAlignMode;
  getEvaluatorName: (evaluatorId: number, fallbackName?: string) => string;
  formatJuzsDisplay: (raw?: string) => string;
}): string {
  const { block, visibleColumns, unifiedWidthPx, textAlignMode, getEvaluatorName, formatJuzsDisplay } = params;
  const {
    sectionTitle,
    sectionSubtitle,
    pageResults,
    allSectionResults,
    startIndex,
    maxSegments,
    palette,
  } = block;

  const { specs, widths, hasEvalGroup } = buildMergedColSpecs(
    maxSegments,
    visibleColumns,
    unifiedWidthPx - 4
  );
  const hasWideCol = specs.some(
    s => s.colKey === 'juzsOrSurahs' || s.colKey === 'evNotes'
  );
  const boostTypography = specs.length <= 5 && !hasWideCol;
  const isTightWidth = unifiedWidthPx <= 640;

  const bodyHtml = renderSingleMergedTableHtml({
    specs,
    widths,
    hasEvalGroup,
    tableWidthPx: unifiedWidthPx,
    withOuterBorder: true,
    pageResults,
    allSectionResults,
    startIndex,
    maxSegments,
    palette,
    boostTypography,
    textAlignMode,
    getEvaluatorName,
    formatJuzsDisplay,
  });

  return `
    <div style="width:${unifiedWidthPx}px;max-width:100%;margin-bottom:10px;box-sizing:border-box;">
      <div style="background:${palette.bannerBg};color:${palette.bannerText};padding:${isTightWidth ? '7px 10px' : '8px 14px'};text-align:center;font-size:${isTightWidth ? '12.5px' : '14.5px'};font-weight:900;border:2px solid #0F172A;border-bottom:none;border-radius:10px 10px 0 0;box-sizing:border-box;line-height:1.35;">
        ${escapeHtml(sectionTitle)}
      </div>
      <div style="background:${palette.subBannerBg};color:${palette.subBannerText};padding:${isTightWidth ? '4px 10px' : '5px 14px'};text-align:center;font-size:${isTightWidth ? '10px' : '11px'};font-weight:800;border:2px solid #0F172A;border-bottom:none;box-sizing:border-box;line-height:1.35;">
        ${escapeHtml(sectionSubtitle)}
      </div>
      ${bodyHtml}
    </div>
  `;
}

/**
 * بناء HTML لصفحة واحدة من الجدول الشامل المدمج — متناسقة العرض من الترويسة إلى التذييل
 */
function buildMergedTableSheetHtml(params: {
  compName: string;
  seasonText?: string;
  headerRightLabel: string;
  blocks: MergedTableBlock[];
  visibleColumns?: string[];
  sheetWidthPx: number;
  minSheetHeightPx: number;
  unifiedWidthPx: number;
  textAlignMode: ReportTextAlignMode;
  globalPageNumber: number;
  showSignatures: boolean;
  crestBannerHtml: string;
  getEvaluatorName: (evaluatorId: number, fallbackName?: string) => string;
  formatJuzsDisplay: (raw?: string) => string;
}): string {
  const {
    compName,
    seasonText,
    headerRightLabel,
    blocks,
    visibleColumns,
    sheetWidthPx,
    minSheetHeightPx,
    unifiedWidthPx,
    textAlignMode,
    globalPageNumber,
    showSignatures,
    crestBannerHtml,
    getEvaluatorName,
    formatJuzsDisplay,
  } = params;

  const isTightWidth = unifiedWidthPx <= 640;
  const sigDots = isTightWidth ? '..............' : '............................';

  const blocksHtml = blocks
    .map(block =>
      buildMergedTableBlockHtml({
        block,
        visibleColumns,
        unifiedWidthPx,
        textAlignMode,
        getEvaluatorName,
        formatJuzsDisplay,
      })
    )
    .join('');

  return `
    <div class="pdf-landscape-sheet" style="width:${sheetWidthPx}px;min-height:${minSheetHeightPx}px;background:#FFFFFF;padding:14px 22px;box-sizing:border-box;direction:rtl;font-family:'Tajawal','Cairo',sans-serif;display:flex;flex-direction:column;justify-content:space-between;page-break-after:always;break-after:page;">
      <div style="width:${unifiedWidthPx}px;max-width:100%;margin:0 auto;">
        <!-- الترويسة الرسمية بالشعارات الثلاثة -->
        ${crestBannerHtml}

        <!-- شريط معلومات المسابقة والموسم -->
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;background:#09152C;color:#FFFFFF;padding:${isTightWidth ? '5px 10px' : '5px 14px'};margin-bottom:6px;border-bottom:2px solid #D97706;">
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
            <span style="font-size:${isTightWidth ? '11px' : '12.5px'};font-weight:900;color:#FDE68A;">${escapeHtml(compName)}</span>
            ${
              seasonText
                ? `<span style="font-size:${isTightWidth ? '9.5px' : '10.5px'};font-weight:800;color:#FEF3C7;background:rgba(212,175,55,0.18);padding:2px 8px;border-radius:6px;border:1px solid rgba(212,175,55,0.55);">${escapeHtml(seasonText)}</span>`
                : ''
            }
          </div>
          <div style="font-size:${isTightWidth ? '9.5px' : '11px'};font-weight:800;color:#E2E8F0;">
            ${escapeHtml(headerRightLabel)}
          </div>
        </div>

        ${blocksHtml}
      </div>

      <!-- تذييل الصفحة والتوقيعات الرسمية -->
      <div style="width:${unifiedWidthPx}px;max-width:100%;margin:8px auto 0 auto;">
        ${
          showSignatures
            ? `
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:${isTightWidth ? '8px' : '14px'};margin-bottom:8px;padding-top:8px;border-top:2px solid #F59E0B;text-align:center;font-size:${isTightWidth ? '9.5px' : '11px'};font-weight:900;color:#0F172A;">
            <div style="padding:6px;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:8px;">
              <div>لجنة التقييم والتحكيم</div>
              <div style="margin-top:14px;color:#64748B;font-weight:700;">التوقيع: ${sigDots}</div>
            </div>
            <div style="padding:6px;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:8px;">
              <div>رئيس لجنة المسابقة</div>
              <div style="margin-top:14px;color:#64748B;font-weight:700;">التوقيع: ${sigDots}</div>
            </div>
            <div style="padding:6px;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:8px;">
              <div>يعتمد / مدير الإدارة</div>
              <div style="margin-top:14px;color:#64748B;font-weight:700;">التوقيع: ${sigDots}</div>
            </div>
          </div>
        `
            : ''
        }
        <div style="display:flex;align-items:center;justify-content:space-between;font-size:10px;font-weight:800;color:#64748B;padding-top:4px;border-top:1px solid #E2E8F0;">
          <span>${escapeHtml(compName)} — ${escapeHtml(headerRightLabel)}</span>
          <span>تاريخ الإصدار: ${new Date().toLocaleDateString('ar-OM')}</span>
          <span>صفحة (${globalPageNumber})</span>
        </div>
      </div>
    </div>
  `;
}

/**
 * بناء صفحة خاصة لقسم الإحصائيات التفصيلية للمستويات والولايات والجنس (مطابق لورقة الإحصائيات في الإكسل)
 */
function buildSummarySheetPageHtml(params: {
  comp: Competition;
  summaryRows: Record<string, any>[];
  globalPageNumber: number;
  sheetWidthPx: number;
  minSheetHeightPx: number;
  textAlignMode: ReportTextAlignMode;
  crestBannerHtml: string;
}): string {
  const {
    comp,
    summaryRows,
    globalPageNumber,
    sheetWidthPx,
    minSheetHeightPx,
    textAlignMode,
    crestBannerHtml,
  } = params;
  const innerWidthPx = sheetWidthPx - 44;
  const textColCssAlign = getAlignedTextAlignCss(textAlignMode);
  const catBlockWidth =
    textAlignMode === 'center_right'
      ? measureTextBlockWidthPx(
          summaryRows.map(r => r['التصنيف الإحصائي']),
          { fontSizePx: 11.5, isBold: true, maxWidthPx: Math.round(innerWidthPx * 0.17) - 18 }
        )
      : 0;
  const labelBlockWidth =
    textAlignMode === 'center_right'
      ? measureTextBlockWidthPx(
          summaryRows.map(r => r['الفئة']),
          { fontSizePx: 11.5, isBold: true, maxWidthPx: Math.round(innerWidthPx * 0.24) - 18 }
        )
      : 0;

  const rowsHtml = summaryRows
    .map((row, idx) => {
      const isEven = idx % 2 === 0;
      const bg = isEven ? '#FFFFFF' : '#F8FAFC';
      return `
        <tr>
          <td style="padding:7px 10px;text-align:${textColCssAlign};background:#EEF2FF;color:#312E81;font-weight:900;border-left:1px solid #CBD5E1;border-bottom:1px solid #CBD5E1;box-sizing:border-box;font-size:11.5px;">${renderAlignedTextHtml(escapeHtml(row['التصنيف الإحصائي']), textAlignMode, catBlockWidth)}</td>
          <td style="padding:7px 10px;text-align:${textColCssAlign};background:${bg};color:#0F172A;font-weight:900;border-left:1px solid #CBD5E1;border-bottom:1px solid #CBD5E1;box-sizing:border-box;font-size:11.5px;">${renderAlignedTextHtml(escapeHtml(row['الفئة']), textAlignMode, labelBlockWidth)}</td>
          <td style="padding:7px 10px;text-align:center;background:${bg};color:#0F172A;font-weight:800;border-left:1px solid #CBD5E1;border-bottom:1px solid #CBD5E1;box-sizing:border-box;font-size:11.5px;">${escapeHtml(row['إجمالي المسجلين'])}</td>
          <td style="padding:7px 10px;text-align:center;background:#F0FDF4;color:#065F46;font-weight:900;border-left:1px solid #CBD5E1;border-bottom:1px solid #CBD5E1;box-sizing:border-box;font-size:11.5px;">${escapeHtml(row['تم تقييمهم (حافظون)'])}</td>
          <td style="padding:7px 10px;text-align:center;background:#FFF1F2;color:#9F1239;font-weight:800;border-left:1px solid #CBD5E1;border-bottom:1px solid #CBD5E1;box-sizing:border-box;font-size:11.5px;">${escapeHtml(row['غير حافظين'])}</td>
          <td style="padding:7px 10px;text-align:center;background:#FFFBEB;color:#92400E;font-weight:800;border-left:1px solid #CBD5E1;border-bottom:1px solid #CBD5E1;box-sizing:border-box;font-size:11.5px;">${escapeHtml(row['بانتظار التقييم'])}</td>
          <td style="padding:7px 10px;text-align:center;background:#D1FAE5;color:#065F46;font-weight:900;border-left:none;border-bottom:1px solid #CBD5E1;box-sizing:border-box;font-size:12px;">${escapeHtml(row['متوسط الدرجات'])}</td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="pdf-landscape-sheet" style="width:${sheetWidthPx}px;min-height:${minSheetHeightPx}px;background:#FFFFFF;padding:14px 22px;box-sizing:border-box;direction:rtl;font-family:'Tajawal','Cairo',sans-serif;display:flex;flex-direction:column;justify-content:space-between;page-break-after:always;break-after:page;">
      <div>
        ${crestBannerHtml}

        <div style="display:flex;align-items:center;justify-content:space-between;background:#09152C;color:#FFFFFF;padding:5px 14px;margin-bottom:6px;border-bottom:2px solid #D97706;">
          <span style="font-size:12.5px;font-weight:900;color:#FDE68A;">${escapeHtml(comp.name)}${comp.seasonText ? ` — ${escapeHtml(comp.seasonText)}` : ''}</span>
          <span style="font-size:11px;font-weight:800;color:#E2E8F0;">قسم: الإحصائيات التفصيلية للمستويات والولايات والجنس</span>
        </div>

        <div style="background:#4C1D95;color:#FDE68A;padding:10px 14px;text-align:center;font-size:15px;font-weight:900;border:2px solid #0F172A;border-bottom:none;border-radius:10px 10px 0 0;box-sizing:border-box;">
          ${escapeHtml(comp.name)} — الإحصائيات التفصيلية للمستويات والولايات والجنس
        </div>
        <div style="background:#FEF3C7;color:#78350F;padding:6px 14px;text-align:center;font-size:11.5px;font-weight:800;border:2px solid #0F172A;border-bottom:none;box-sizing:border-box;">
          ملخص إحصائي شامل مصنف حسب مستوى المشاركة والولاية والجنس ومتوسط الأداء العام
        </div>

        <table style="width:${innerWidthPx}px;border-collapse:separate;border-spacing:0;table-layout:fixed;direction:rtl;border:2px solid #0F172A;box-sizing:border-box;">
          <colgroup>
            <col style="width:17%;" />
            <col style="width:24%;" />
            <col style="width:12%;" />
            <col style="width:13%;" />
            <col style="width:11%;" />
            <col style="width:12%;" />
            <col style="width:11%;" />
          </colgroup>
          <thead>
            <tr style="background:#6D28D9;color:#FFFFFF;font-weight:900;font-size:11.5px;">
              <th style="padding:8px 10px;text-align:${textColCssAlign};border-left:1px solid #CBD5E1;border-bottom:2px solid #0F172A;box-sizing:border-box;">التصنيف الإحصائي</th>
              <th style="padding:8px 10px;text-align:${textColCssAlign};border-left:1px solid #CBD5E1;border-bottom:2px solid #0F172A;box-sizing:border-box;">الفئة</th>
              <th style="padding:8px 10px;text-align:center;border-left:1px solid #CBD5E1;border-bottom:2px solid #0F172A;box-sizing:border-box;">إجمالي المسجلين</th>
              <th style="padding:8px 10px;text-align:center;border-left:1px solid #CBD5E1;border-bottom:2px solid #0F172A;box-sizing:border-box;">تم تقييمهم (حافظون)</th>
              <th style="padding:8px 10px;text-align:center;border-left:1px solid #CBD5E1;border-bottom:2px solid #0F172A;box-sizing:border-box;">غير حافظين</th>
              <th style="padding:8px 10px;text-align:center;border-left:1px solid #CBD5E1;border-bottom:2px solid #0F172A;box-sizing:border-box;">بانتظار التقييم</th>
              <th style="padding:8px 10px;text-align:center;border-left:none;border-bottom:2px solid #0F172A;box-sizing:border-box;">متوسط الدرجات</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>

      <div style="margin-top:12px;">
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-bottom:8px;padding-top:8px;border-top:2px solid #F59E0B;text-align:center;font-size:11px;font-weight:900;color:#0F172A;">
          <div style="padding:6px;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:8px;">
            <div>لجنة التقييم والتحكيم</div>
            <div style="margin-top:14px;color:#64748B;font-weight:700;">التوقيع: ............................</div>
          </div>
          <div style="padding:6px;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:8px;">
            <div>رئيس لجنة المسابقة</div>
            <div style="margin-top:14px;color:#64748B;font-weight:700;">التوقيع: ............................</div>
          </div>
          <div style="padding:6px;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:8px;">
            <div>يعتمد / مدير الإدارة</div>
            <div style="margin-top:14px;color:#64748B;font-weight:700;">التوقيع والختم: ............................</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;font-size:10px;font-weight:800;color:#64748B;padding-top:4px;border-top:1px solid #E2E8F0;">
          <span>${escapeHtml(comp.name)} — الإحصائيات التفصيلية</span>
          <span>تاريخ الإصدار: ${new Date().toLocaleDateString('ar-OM')}</span>
          <span>صفحة (${globalPageNumber})</span>
        </div>
      </div>
    </div>
  `;
}

/**
 * تصدير ملف PDF واحد شامل بصفحات أفقية (Landscape) مرتب تماماً بنفس ترتيب ورقات ملف الإكسل:
 * - كل مستوى في صفحات مستقلة افتراضياً (أو مدمجة إذا اتسعت الصفحة عند تفعيل الخيار الثاني).
 * - يدعم إظهار/إخفاء الأعمدة المحددة من شريط تحديد الأعمدة.
 */
export async function exportComprehensiveWorkbookStylePdf(
  options: ComprehensivePdfOptions,
  fileName: string
): Promise<void> {
  const {
    comp,
    allResults,
    filteredResults,
    baseFilteredResults,
    levelSectionsOverride,
    visibleColumns,
    pageBreakMode = 'separate_per_level',
    textAlignMode = DEFAULT_REPORT_TEXT_ALIGN,
    wilayatOptions,
    genderOptions,
    getEvaluatorName,
    formatJuzsDisplay,
  } = options;

  const { specs: initialSpecs, hasEvalGroup } = buildMergedColSpecs(3, visibleColumns);
  const preMeasure = computeComprehensiveUnifiedLayout({
    specs: initialSpecs,
    results: filteredResults,
    maxContentWidthPx: 1636,
    getEvaluatorName,
    formatJuzsDisplay,
  });
  const usePortrait =
    initialSpecs.length <= 5 && preMeasure.estimatedRawWidthPx <= 940;
  const orientation: 'portrait' | 'landscape' = usePortrait ? 'portrait' : 'landscape';
  const sheetWidthPx = usePortrait ? 1040 : 1680;
  const minSheetHeightPx = usePortrait ? 1340 : 1140;
  const maxInnerWidthPx = sheetWidthPx - 44;

  const { unifiedWidthPx } = computeComprehensiveUnifiedLayout({
    specs: initialSpecs,
    results: filteredResults,
    maxContentWidthPx: maxInnerWidthPx,
    getEvaluatorName,
    formatJuzsDisplay,
  });

  const crestDataUrls: OfficialCrestDataUrls = await getOfficialCrestDataUrls();
  const unifiedCrestBannerHtml = buildOfficialCrestsBannerHtml({
    variant: orientation,
    crestDataUrls,
    containerWidthPx: unifiedWidthPx,
  });
  const summaryCrestBannerHtml = buildOfficialCrestsBannerHtml({
    variant: orientation,
    crestDataUrls,
    containerWidthPx: maxInnerWidthPx,
  });

  const pageHtmlList: string[] = [];
  let globalPageNumber = 1;

  const maxRowsPerChunk = usePortrait ? 17 : 14;
  const maxSinglePackRows = usePortrait ? 15 : 13;

  // 1. أقسام المستويات (مع احترام الترتيب وعدد الأوائل)
  const levels: CompetitionLevel[] = comp.levels || [];
  const sectionsToRender: { level: CompetitionLevel; lvlIdx: number; levelResults: any[] }[] =
    levelSectionsOverride && levelSectionsOverride.length > 0
      ? levelSectionsOverride.map((sec, idx) => ({
          level: sec.level,
          lvlIdx: idx,
          levelResults: sec.results,
        }))
      : levels.map((lvl, lvlIdx) => ({
          level: lvl,
          lvlIdx,
          levelResults: allResults
            .filter((r: any) => Number(r.effectiveLevelId) === Number(lvl.id))
            .sort((a: any, b: any) => {
              if (a.rankInLevel !== null && b.rankInLevel !== null) {
                return a.rankInLevel - b.rankInLevel;
              }
              if (a.rankInLevel !== null) return -1;
              if (b.rankInLevel !== null) return 1;
              if (a.isUnmemorized && !b.isUnmemorized) return 1;
              if (!a.isUnmemorized && b.isUnmemorized) return -1;
              return (a.participant?.name || '').localeCompare(
                b.participant?.name || '',
                'ar'
              );
            }),
        }));

  const preparedSections = sectionsToRender.map(({ level: lvl, lvlIdx, levelResults }) => {
    const lvlMemorizedCount = levelResults.filter(
      (r: any) => r.averageScore !== null && !r.isUnmemorized
    ).length;
    const lvlUnmemorizedCount = levelResults.filter(
      (r: any) => r.isUnmemorized
    ).length;
    const lvlPendingCount = levelResults.filter(
      (r: any) => r.evaluationsCount === 0
    ).length;

    const sectionTitle = `${comp.name} — نتائج ${lvl.name} (${formatJuzsDisplay(lvl.juzsOrSurahs)})`;
    const sectionSubtitle = `إجمالي المسجلين بالمستوى: ${levelResults.length} | الحافظون المقيمون: ${lvlMemorizedCount} | غير حافظين: ${lvlUnmemorizedCount} | بانتظار التقييم: ${lvlPendingCount} | الدرجة العظمى: ${lvl.maxScore}`;
    const totalSubRows = levelResults.reduce(
      (sum: number, r: any) =>
        sum + (hasEvalGroup ? Math.max(1, Array.isArray(r.evaluations) ? r.evaluations.length : 1) : 1),
      0
    );
    const maxSegsForLevel = Math.max(1, Number(lvl.segmentsCount || 3));
    const palette = LEVEL_PALETTES[lvlIdx % LEVEL_PALETTES.length];
    return {
      level: lvl,
      levelResults,
      sectionTitle,
      sectionSubtitle,
      totalSubRows: Math.max(1, totalSubRows),
      maxSegsForLevel,
      palette,
    };
  });

  if (pageBreakMode === 'fit_multiple') {
    let packedBlocks: MergedTableBlock[] = [];
    let packedNames: string[] = [];
    let packedWeight = 0;

    const flushPackedSheet = () => {
      if (packedBlocks.length === 0) return;
      pageHtmlList.push(
        buildMergedTableSheetHtml({
          compName: comp.name,
          seasonText: comp.seasonText,
          headerRightLabel: packedNames.join(' • '),
          blocks: packedBlocks,
          visibleColumns,
          sheetWidthPx,
          minSheetHeightPx,
          unifiedWidthPx,
          textAlignMode,
          globalPageNumber: globalPageNumber++,
          showSignatures: true,
          crestBannerHtml: unifiedCrestBannerHtml,
          getEvaluatorName,
          formatJuzsDisplay,
        })
      );
      packedBlocks = [];
      packedNames = [];
      packedWeight = 0;
    };

    preparedSections.forEach(sec => {
      const weightCost = 4 + sec.totalSubRows;
      if (sec.totalSubRows <= maxSinglePackRows && packedWeight + weightCost <= (usePortrait ? 20 : 17)) {
        packedBlocks.push({
          sectionTitle: sec.sectionTitle,
          sectionSubtitle: sec.sectionSubtitle,
          pageResults: sec.levelResults,
          allSectionResults: sec.levelResults,
          startIndex: 0,
          maxSegments: sec.maxSegsForLevel,
          palette: sec.palette,
          pageNumberInSection: 1,
          totalPagesInSection: 1,
          isLastPageOfSection: true,
        });
        packedNames.push(sec.level.name);
        packedWeight += weightCost;
      } else if (sec.totalSubRows <= maxSinglePackRows) {
        flushPackedSheet();
        packedBlocks.push({
          sectionTitle: sec.sectionTitle,
          sectionSubtitle: sec.sectionSubtitle,
          pageResults: sec.levelResults,
          allSectionResults: sec.levelResults,
          startIndex: 0,
          maxSegments: sec.maxSegsForLevel,
          palette: sec.palette,
          pageNumberInSection: 1,
          totalPagesInSection: 1,
          isLastPageOfSection: true,
        });
        packedNames.push(sec.level.name);
        packedWeight = weightCost;
      } else {
        flushPackedSheet();
        const chunks = chunkResultsBySubRows(sec.levelResults, maxRowsPerChunk, hasEvalGroup);
        let runningIdx = 0;
        chunks.forEach((chunk, chunkIdx) => {
          pageHtmlList.push(
            buildMergedTableSheetHtml({
              compName: comp.name,
              seasonText: comp.seasonText,
              headerRightLabel: `قسم: ${sec.level.name} — (صفحة ${chunkIdx + 1} من ${chunks.length})`,
              blocks: [
                {
                  sectionTitle: sec.sectionTitle,
                  sectionSubtitle: sec.sectionSubtitle,
                  pageResults: chunk,
                  allSectionResults: sec.levelResults,
                  startIndex: runningIdx,
                  maxSegments: sec.maxSegsForLevel,
                  palette: sec.palette,
                  pageNumberInSection: chunkIdx + 1,
                  totalPagesInSection: chunks.length,
                  isLastPageOfSection: chunkIdx === chunks.length - 1,
                },
              ],
              visibleColumns,
              sheetWidthPx,
              minSheetHeightPx,
              unifiedWidthPx,
              textAlignMode,
              globalPageNumber: globalPageNumber++,
              showSignatures: chunkIdx === chunks.length - 1,
              crestBannerHtml: unifiedCrestBannerHtml,
              getEvaluatorName,
              formatJuzsDisplay,
            })
          );
          runningIdx += chunk.length;
        });
      }
    });

    flushPackedSheet();
  } else {
    // الافتراضي: كل مستوى يبدأ في صفحة مستقلة (أو أكثر إذا تعددت أسماؤه) مع الترويسة الرسمية
    preparedSections.forEach(sec => {
      const chunks = chunkResultsBySubRows(sec.levelResults, maxRowsPerChunk, hasEvalGroup);
      let runningIdx = 0;
      chunks.forEach((chunk, chunkIdx) => {
        pageHtmlList.push(
          buildMergedTableSheetHtml({
            compName: comp.name,
            seasonText: comp.seasonText,
            headerRightLabel: `قسم: ${sec.level.name} — (صفحة ${chunkIdx + 1} من ${chunks.length})`,
            blocks: [
              {
                sectionTitle: sec.sectionTitle,
                sectionSubtitle: sec.sectionSubtitle,
                pageResults: chunk,
                allSectionResults: sec.levelResults,
                startIndex: runningIdx,
                maxSegments: sec.maxSegsForLevel,
                palette: sec.palette,
                pageNumberInSection: chunkIdx + 1,
                totalPagesInSection: chunks.length,
                isLastPageOfSection: chunkIdx === chunks.length - 1,
              },
            ],
            visibleColumns,
            sheetWidthPx,
            minSheetHeightPx,
            unifiedWidthPx,
            textAlignMode,
            globalPageNumber: globalPageNumber++,
            showSignatures: chunkIdx === chunks.length - 1,
            crestBannerHtml: unifiedCrestBannerHtml,
            getEvaluatorName,
            formatJuzsDisplay,
          })
        );
        runningIdx += chunk.length;
      });
    });
  }

  // 2. قسم الجدول الشامل المدمج العام (جميع المستويات معاً) في صفحات خاصة به
  const maxSegsOverall = Math.max(
    1,
    ...(comp.levels || []).map(l => Number(l.segmentsCount || 3)),
    ...filteredResults.map((r: any) => Number(r.segmentsCount || 3))
  );
  const allChunks = chunkResultsBySubRows(filteredResults, maxRowsPerChunk, hasEvalGroup);
  const overallTitle = `${comp.name} — الكشف الشامل المدمج العام (جميع المستويات)`;
  const overallSubtitle = `إجمالي المتسابقين بالكشف الشامل: ${filteredResults.length} | كل متسابق في سجل موحد متناسق العرض`;

  let overallRunningIdx = 0;
  allChunks.forEach((chunk, chunkIdx) => {
    pageHtmlList.push(
      buildMergedTableSheetHtml({
        compName: comp.name,
        seasonText: comp.seasonText,
        headerRightLabel: `قسم: الكشف الشامل المدمج العام — (صفحة ${chunkIdx + 1} من ${allChunks.length})`,
        blocks: [
          {
            sectionTitle: overallTitle,
            sectionSubtitle: overallSubtitle,
            pageResults: chunk,
            allSectionResults: filteredResults,
            startIndex: overallRunningIdx,
            maxSegments: maxSegsOverall,
            palette: {
              bannerBg: '#09152C',
              bannerText: '#FDE68A',
              subBannerBg: '#FEF3C7',
              subBannerText: '#78350F',
              studentHeaderBg: '#0F172A',
              evalHeaderBg: '#1E3A8A',
              summaryHeaderBg: '#065F46',
            },
            pageNumberInSection: chunkIdx + 1,
            totalPagesInSection: allChunks.length,
            isLastPageOfSection: chunkIdx === allChunks.length - 1,
          },
        ],
        visibleColumns,
        sheetWidthPx,
        minSheetHeightPx,
        unifiedWidthPx,
        textAlignMode,
        globalPageNumber: globalPageNumber++,
        showSignatures: chunkIdx === allChunks.length - 1,
        crestBannerHtml: unifiedCrestBannerHtml,
        getEvaluatorName,
        formatJuzsDisplay,
      })
    );
    overallRunningIdx += chunk.length;
  });

  // 3. قسم الإحصائيات التفصيلية للمستويات والولايات والجنس في صفحة أفقية خاصة به
  const summaryRows: Record<string, any>[] = [];
  (comp.levels || []).forEach(lvl => {
    const lvlItems = baseFilteredResults.filter(
      (r: any) => Number(r.effectiveLevelId) === Number(lvl.id)
    );
    const lvlEval = lvlItems.filter(
      (r: any) => r.averageScore !== null && !r.isUnmemorized
    );
    const avg =
      lvlEval.length > 0
        ? Number(
            (
              lvlEval.reduce((s: number, x: any) => s + (x.averageScore || 0), 0) /
              lvlEval.length
            ).toFixed(2)
          )
        : '-';
    summaryRows.push({
      'التصنيف الإحصائي': 'حسب مستوى المشاركة',
      الفئة: lvl.name,
      'إجمالي المسجلين': lvlItems.length,
      'تم تقييمهم (حافظون)': lvlEval.length,
      'غير حافظين': lvlItems.filter((x: any) => x.isUnmemorized).length,
      'بانتظار التقييم': lvlItems.filter((x: any) => x.evaluationsCount === 0).length,
      'متوسط الدرجات': avg,
    });
  });

  wilayatOptions.forEach(wOpt => {
    const wItems = baseFilteredResults.filter(
      (r: any) => (r.participant?.wilayat || 'غير محدد').trim() === wOpt.value
    );
    const wEval = wItems.filter(
      (r: any) => r.averageScore !== null && !r.isUnmemorized
    );
    const avg =
      wEval.length > 0
        ? Number(
            (
              wEval.reduce((s: number, x: any) => s + (x.averageScore || 0), 0) /
              wEval.length
            ).toFixed(2)
          )
        : '-';
    summaryRows.push({
      'التصنيف الإحصائي': 'حسب الولاية',
      الفئة: wOpt.label,
      'إجمالي المسجلين': wItems.length,
      'تم تقييمهم (حافظون)': wEval.length,
      'غير حافظين': wItems.filter((x: any) => x.isUnmemorized).length,
      'بانتظار التقييم': wItems.filter((x: any) => x.evaluationsCount === 0).length,
      'متوسط الدرجات': avg,
    });
  });

  genderOptions.forEach(gOpt => {
    const gItems = baseFilteredResults.filter(
      (r: any) => (r.participant?.gender || 'غير محدد').trim() === gOpt.value
    );
    const gEval = gItems.filter(
      (r: any) => r.averageScore !== null && !r.isUnmemorized
    );
    const avg =
      gEval.length > 0
        ? Number(
            (
              gEval.reduce((s: number, x: any) => s + (x.averageScore || 0), 0) /
              gEval.length
            ).toFixed(2)
          )
        : '-';
    summaryRows.push({
      'التصنيف الإحصائي': 'حسب الجنس',
      الفئة: gOpt.label,
      'إجمالي المسجلين': gItems.length,
      'تم تقييمهم (حافظون)': gEval.length,
      'غير حافظين': gItems.filter((x: any) => x.isUnmemorized).length,
      'بانتظار التقييم': gItems.filter((x: any) => x.evaluationsCount === 0).length,
      'متوسط الدرجات': avg,
    });
  });

  pageHtmlList.push(
    buildSummarySheetPageHtml({
      comp,
      summaryRows,
      globalPageNumber: globalPageNumber++,
      sheetWidthPx,
      minSheetHeightPx,
      textAlignMode,
      crestBannerHtml: summaryCrestBannerHtml,
    })
  );

  // التحقق السريع المخزن مؤقتاً: في Netlify/الاستضافات الساكنة نتجنب بناء وإرسال HTML للخادم فوراً
  const hasServerPdf = await isServerPdfAvailable();
  if (hasServerPdf) {
    const fullVectorHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap" rel="stylesheet">
  <style>
    @page {
      size: A4 ${orientation};
      margin: 5mm;
    }
    *, *::before, *::after {
      box-sizing: border-box;
      letter-spacing: 0px !important;
      word-spacing: normal !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #FFFFFF;
      font-family: 'Tajawal', 'Cairo', sans-serif;
      direction: rtl;
    }
    .pdf-landscape-sheet {
      width: ${sheetWidthPx}px !important;
      min-height: auto !important;
      page-break-after: always !important;
      break-after: page !important;
    }
    .pdf-landscape-sheet:last-child {
      page-break-after: auto !important;
      break-after: auto !important;
    }
    tr {
      page-break-inside: avoid !important;
      break-inside: avoid !important;
    }
  </style>
</head>
<body dir="rtl">
  ${pageHtmlList.join('\n')}
</body>
</html>`;

    const downloaded = await tryServerPdfDownload(
      fullVectorHtml,
      orientation,
      fileName
    );
    if (downloaded) return;
  }

  await waitFontsBriefly(1200);

  const host = document.createElement('div');
  host.id = 'fast-pdf-render-host';
  host.setAttribute('data-pdf-export-host', 'true');
  host.style.position = 'fixed';
  host.style.top = '0';
  host.style.left = '-20000px';
  host.style.width = `${sheetWidthPx}px`;
  host.style.background = '#FFFFFF';
  host.style.zIndex = '-9999';
  host.style.visibility = 'visible';
  host.style.opacity = '1';
  host.style.display = 'block';
  host.setAttribute('dir', 'rtl');
  document.body.appendChild(host);

  const ignoreFilter = createIsolatedIgnoreFilter(host);
  const totalSheets = pageHtmlList.length;
  // دقة متوازنة تضمن سرعة فائقة على Netlify مع وضوح عالٍ لجميع الأرقام والنصوص العربية
  const renderScale =
    totalSheets <= 12
      ? 1.75
      : totalSheets <= 30
      ? 1.5
      : totalSheets <= 60
      ? 1.3
      : 1.15;
  const jpegQuality = totalSheets > 40 ? 0.86 : 0.92;

  try {
    const pdf = new jsPDF({
      orientation,
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const pdfPageWidth = pdf.internal.pageSize.getWidth();
    const pdfPageHeight = pdf.internal.pageSize.getHeight();
    const marginMm = 4;
    const maxWidthMm = pdfPageWidth - marginMm * 2;
    const maxHeightMm = pdfPageHeight - marginMm * 2;

    await withRtlCanvasText(async () => {
      for (let i = 0; i < totalSheets; i++) {
        host.innerHTML = pageHtmlList[i];
        const sheetEl = host.firstElementChild as HTMLElement;
        if (!sheetEl) continue;
        if (i === 0) {
          await inlineAndDecodeImages(sheetEl);
        }

        const canvas = await html2canvas(sheetEl, {
          scale: renderScale,
          useCORS: true,
          logging: false,
          backgroundColor: '#FFFFFF',
          windowWidth: sheetWidthPx,
          scrollX: 0,
          scrollY: 0,
          ignoreElements: ignoreFilter,
          onclone: clonedDoc => {
            clonedDoc.documentElement.setAttribute('dir', 'rtl');
            clonedDoc.documentElement.setAttribute('lang', 'ar');
            clonedDoc.documentElement.classList.remove('dark');
            // نحافظ على روابط خطوط Google Fonts لتجنب تلاصق المسافات بين الكلمات العربية، ونزيل فقط أنماط Tailwind الضخمة
            clonedDoc.querySelectorAll('style').forEach(s => {
              const txt = s.textContent || '';
              if (
                txt.includes('--tw-') ||
                txt.includes(':not(#root)') ||
                txt.includes('netlify')
              ) {
                s.remove();
              }
            });
            const clonedHost = clonedDoc.getElementById('fast-pdf-render-host');
            if (clonedHost) {
              clonedHost.style.setProperty('display', 'block', 'important');
              clonedHost.style.setProperty('visibility', 'visible', 'important');
              clonedHost.style.setProperty('opacity', '1', 'important');
              clonedHost.style.setProperty('width', `${sheetWidthPx}px`, 'important');
              clonedHost.style.setProperty('height', 'auto', 'important');
            }
            const fixStyle = clonedDoc.createElement('style');
            fixStyle.textContent = `
              *, *::before, *::after {
                box-sizing: border-box !important;
              }
              #fast-pdf-render-host, #fast-pdf-render-host * {
                letter-spacing: 0px !important;
                word-spacing: normal !important;
                font-feature-settings: "kern" 1, "liga" 1, "clig" 1, "calt" 1 !important;
                font-variant-ligatures: common-ligatures contextual !important;
                font-family: 'Tajawal', 'Cairo', system-ui, sans-serif !important;
                transition: none !important;
                animation: none !important;
              }
            `;
            clonedDoc.head.appendChild(fixStyle);
          },
        });

        const imgData = canvas.toDataURL('image/jpeg', jpegQuality);
        if (i > 0) {
          pdf.addPage('a4', orientation);
        }

        const ratio = canvas.width / Math.max(1, canvas.height);
        let renderWidthMm = maxWidthMm;
        let renderHeightMm = renderWidthMm / ratio;

        if (renderHeightMm > maxHeightMm) {
          renderHeightMm = maxHeightMm;
          renderWidthMm = renderHeightMm * ratio;
        }

        const offsetX = marginMm + (maxWidthMm - renderWidthMm) / 2;
        const offsetY = marginMm;

        pdf.addImage(
          imgData,
          'JPEG',
          offsetX,
          offsetY,
          renderWidthMm,
          renderHeightMm,
          undefined,
          'FAST'
        );

        canvas.width = 0;
        canvas.height = 0;
        options.onProgress?.(`(${i + 1}/${totalSheets})`);
        await yieldToMainThread();
      }
    });

    pdf.save(`${sanitizePdfFileName(fileName)}.pdf`);
  } finally {
    if (host.parentNode) {
      host.parentNode.removeChild(host);
    }
  }
}
