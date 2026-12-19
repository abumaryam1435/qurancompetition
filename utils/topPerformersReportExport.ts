import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import XLSXStyle from 'xlsx-js-style';
import { Competition, CompetitionLevel } from '../types';
import { compareArabicNames, formatJuzsOrSurahsDisplay } from './juzUtils';
import {
  createStyledWorkbook,
  createStyledSheetFromRows,
  appendStyledSheet,
  writeStyledWorkbookFile,
  getLevelSheetTheme,
} from './excelStyledExport';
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
} from './fastPdfExport';
import {
  DEFAULT_REPORT_TEXT_ALIGN,
  ReportTextAlignMode,
  getAlignedTextAlignCss,
  getExcelHorizontalAlign,
  measureTextBlockWidthPx,
  renderAlignedTextHtml,
} from './textAlignUtils';

export type TopReportColumnKey =
  | 'serial'
  | 'rankInLevel'
  | 'overallRank'
  | 'requestNumber'
  | 'name'
  | 'level'
  | 'score'
  | 'percentage'
  | 'grade'
  | 'wilayat'
  | 'gender'
  | 'juzsOrSurahs'
  | 'civilId'
  | 'phone'
  | 'registrationDate'
  | 'evaluatorsCount'
  | 'evaluatorScores'
  | 'maxScore'
  | 'deductions'
  | 'evalDate';

export type TopReportSortMode =
  | 'score_desc'
  | 'name_asc'
  | 'score_asc'
  | 'wilayat'
  | 'request_num';

export type TopReportPageBreakMode = 'separate_per_level' | 'fit_multiple';

export interface TopReportColumnDef {
  key: TopReportColumnKey;
  label: string;
  shortLabel: string;
  excelWidth: number;
  pdfAlign: 'right' | 'center';
}

export const TOP_REPORT_COLUMN_DEFS: TopReportColumnDef[] = [
  { key: 'serial', label: 'التسلسل (م)', shortLabel: 'م', excelWidth: 7, pdfAlign: 'center' },
  { key: 'rankInLevel', label: 'المركز بالمستوى', shortLabel: 'المركز', excelWidth: 15, pdfAlign: 'center' },
  { key: 'overallRank', label: 'الترتيب العام', shortLabel: 'الترتيب العام', excelWidth: 14, pdfAlign: 'center' },
  { key: 'requestNumber', label: 'رقم الطلب', shortLabel: 'رقم الطلب', excelWidth: 15, pdfAlign: 'center' },
  { key: 'name', label: 'الاسم الكامل', shortLabel: 'الاسم الكامل', excelWidth: 32, pdfAlign: 'right' },
  { key: 'level', label: 'المستوى', shortLabel: 'المستوى', excelWidth: 28, pdfAlign: 'right' },
  { key: 'score', label: 'النتيجة (الدرجة)', shortLabel: 'النتيجة', excelWidth: 15, pdfAlign: 'center' },
  { key: 'percentage', label: 'النسبة المئوية', shortLabel: 'النسبة %', excelWidth: 14, pdfAlign: 'center' },
  { key: 'grade', label: 'التقدير العام', shortLabel: 'التقدير العام', excelWidth: 22, pdfAlign: 'center' },
  { key: 'wilayat', label: 'الولاية', shortLabel: 'الولاية', excelWidth: 16, pdfAlign: 'center' },
  { key: 'gender', label: 'الجنس', shortLabel: 'الجنس', excelWidth: 11, pdfAlign: 'center' },
  { key: 'juzsOrSurahs', label: 'المقرر / الأجزاء', shortLabel: 'المقرر / الأجزاء', excelWidth: 26, pdfAlign: 'right' },
  { key: 'civilId', label: 'الرقم المدني', shortLabel: 'الرقم المدني', excelWidth: 16, pdfAlign: 'center' },
  { key: 'phone', label: 'رقم الهاتف', shortLabel: 'رقم الهاتف', excelWidth: 16, pdfAlign: 'center' },
  { key: 'registrationDate', label: 'تاريخ التسجيل', shortLabel: 'تاريخ التسجيل', excelWidth: 18, pdfAlign: 'center' },
  { key: 'evaluatorsCount', label: 'عدد المقيمين', shortLabel: 'المقيمون', excelWidth: 13, pdfAlign: 'center' },
  { key: 'evaluatorScores', label: 'درجات المقيمين', shortLabel: 'درجات المقيمين', excelWidth: 28, pdfAlign: 'right' },
  { key: 'maxScore', label: 'الدرجة العظمى', shortLabel: 'العظمى', excelWidth: 13, pdfAlign: 'center' },
  { key: 'deductions', label: 'الخصم', shortLabel: 'الخصم', excelWidth: 12, pdfAlign: 'center' },
  { key: 'evalDate', label: 'تاريخ التقييم', shortLabel: 'تاريخ التقييم', excelWidth: 15, pdfAlign: 'center' },
];

export const DEFAULT_TOP_REPORT_COLUMNS: TopReportColumnKey[] = [
  'name',
  'level',
  'score',
];

export const TOP_REPORT_SORT_OPTIONS: {
  value: TopReportSortMode;
  label: string;
  description: string;
}[] = [
  {
    value: 'score_desc',
    label: 'تنازلياً حسب الدرجة',
    description: 'الأعلى درجة أولاً داخل كل مستوى',
  },
  {
    value: 'name_asc',
    label: 'هجائياً حسب الاسم (أ - ي)',
    description: 'ترتيب الأسماء أبجدياً داخل كل مستوى',
  },
  {
    value: 'score_asc',
    label: 'تصاعدياً حسب الدرجة',
    description: 'من الأقل للأعلى درجة داخل كل مستوى',
  },
  {
    value: 'wilayat',
    label: 'حسب الولاية',
    description: 'ترتيب حسب الولاية ثم الاسم',
  },
  {
    value: 'request_num',
    label: 'حسب رقم الطلب',
    description: 'ترتيب رقمي حسب رقم الطلب',
  },
];

export interface TopLevelSection {
  level: CompetitionLevel;
  levelIndex: number;
  rows: any[];
  totalEvaluatedInLevel: number;
}

export function sortResultItemsWithinLevel(
  items: any[],
  sortMode: TopReportSortMode
): any[] {
  const list = [...items];
  list.sort((a, b) => {
    if (sortMode === 'name_asc') {
      return compareArabicNames(a?.participant?.name, b?.participant?.name);
    }
    if (sortMode === 'score_asc') {
      return (
        (Number(a?.averageScore ?? 0) - Number(b?.averageScore ?? 0)) ||
        compareArabicNames(a?.participant?.name, b?.participant?.name)
      );
    }
    if (sortMode === 'wilayat') {
      return (
        compareArabicNames(a?.participant?.wilayat || '', b?.participant?.wilayat || '') ||
        compareArabicNames(a?.participant?.name, b?.participant?.name)
      );
    }
    if (sortMode === 'request_num') {
      return (
        String(a?.participant?.requestNumber || '').localeCompare(
          String(b?.participant?.requestNumber || ''),
          'ar',
          { numeric: true }
        ) || compareArabicNames(a?.participant?.name, b?.participant?.name)
      );
    }
    // الافتراضي: score_desc
    return (
      (Number(b?.averageScore ?? 0) - Number(a?.averageScore ?? 0)) ||
      compareArabicNames(a?.participant?.name, b?.participant?.name)
    );
  });
  return list;
}

/**
 * استخراج الأوائل من كل مستوى بالترتيب (المستوى الأول ثم الثاني ثم الثالث...)
 * مع ترتيب الأسماء داخل كل مستوى حسب الخيار المحدد (تنازلي بالدرجة أو هجائي أو غيره)
 */
export function buildTopPerformersByLevel(params: {
  levels: CompetitionLevel[];
  results: any[];
  topCount: number | 'all';
  sortMode: TopReportSortMode;
  includeUnmemorized?: boolean;
}): TopLevelSection[] {
  const { levels, results, topCount, sortMode, includeUnmemorized = false } = params;
  const sections: TopLevelSection[] = [];

  (levels || []).forEach((lvl, lvlIdx) => {
    const levelCandidates = (results || []).filter(r => {
      if (Number(r?.effectiveLevelId) !== Number(lvl.id)) return false;
      if (Number(r?.evaluationsCount || 0) <= 0) return false;
      if (!includeUnmemorized && (r?.isUnmemorized || r?.averageScore === null)) {
        return false;
      }
      return true;
    });

    if (levelCandidates.length === 0) return;

    // أولاً نختار الأوائل بناءً على أعلى الدرجات في المستوى (حافظين أولاً ثم الدرجة تنازلياً)
    const rankedByScore = [...levelCandidates].sort((a, b) => {
      if (a.isUnmemorized && !b.isUnmemorized) return 1;
      if (!a.isUnmemorized && b.isUnmemorized) return -1;
      return (
        (Number(b?.averageScore ?? 0) - Number(a?.averageScore ?? 0)) ||
        compareArabicNames(a?.participant?.name, b?.participant?.name)
      );
    });

    const limitNum =
      topCount === 'all' ? rankedByScore.length : Math.max(1, Math.floor(Number(topCount) || 5));
    const pickedTop = rankedByScore.slice(0, limitNum);

    // ثانياً نرتب الأسماء المختارة داخل هذا المستوى حسب الخيار الذي حدده المشرف
    const orderedRows = sortResultItemsWithinLevel(pickedTop, sortMode);

    sections.push({
      level: lvl,
      levelIndex: lvlIdx,
      rows: orderedRows,
      totalEvaluatedInLevel: levelCandidates.length,
    });
  });

  return sections;
}

export function getTopReportCellValue(
  r: any,
  colKey: TopReportColumnKey,
  rowSerialIndex: number,
  getEvaluatorName?: (evaluatorId: number, fallbackName?: string) => string
): string | number {
  switch (colKey) {
    case 'serial':
      return rowSerialIndex + 1;
    case 'rankInLevel':
      return r?.isUnmemorized
        ? 'غير حافظ'
        : r?.rankInLevel !== null && r?.rankInLevel !== undefined
        ? r.rankInLevel
        : '-';
    case 'overallRank':
      return r?.isUnmemorized
        ? 'غير حافظ'
        : r?.overallRank !== null && r?.overallRank !== undefined
        ? r.overallRank
        : '-';
    case 'requestNumber':
      return r?.participant?.requestNumber || '-';
    case 'name':
      return r?.participant?.name || '-';
    case 'level':
      return r?.level?.name || '-';
    case 'score':
      if (r?.isUnmemorized) return 'غير حافظ (0)';
      return r?.averageScore !== null && r?.averageScore !== undefined
        ? Number(r.averageScore)
        : '-';
    case 'percentage':
      return r?.percentage !== null && r?.percentage !== undefined && !r?.isUnmemorized
        ? `${r.percentage}%`
        : '-';
    case 'grade':
      return r?.gradeInfo?.label || '-';
    case 'wilayat':
      return r?.participant?.wilayat || '-';
    case 'gender':
      return r?.participant?.gender || '-';
    case 'juzsOrSurahs':
      return formatJuzsOrSurahsDisplay(
        r?.participant?.juzsOrSurahs || r?.level?.juzsOrSurahs || ''
      );
    case 'civilId':
      return r?.participant?.civilId || '-';
    case 'phone':
      return r?.participant?.phone || '-';
    case 'registrationDate':
      return r?.participant?.registrationDate
        ? String(r.participant.registrationDate).split(' ')[0]
        : '-';
    case 'evaluatorsCount':
      return r?.evaluationsCount ?? 0;
    case 'evaluatorScores': {
      const evals = Array.isArray(r?.evaluations) ? r.evaluations : [];
      if (evals.length === 0) return '-';
      return evals
        .map((ev: any) => {
          const evName = getEvaluatorName
            ? getEvaluatorName(ev.evaluatorId, ev.evaluatorName)
            : ev.evaluatorName || `مقيم #${ev.evaluatorId}`;
          const sc = ev.isUnmemorized ? 'غير حافظ' : ev.totalScore;
          return `${evName}: ${sc}`;
        })
        .join(' | ');
    }
    case 'maxScore':
      return r?.maxScore ?? 100;
    case 'deductions':
      return r?.totalDeductions !== null && r?.totalDeductions !== undefined && !r?.isUnmemorized
        ? Number(r.totalDeductions)
        : '-';
    case 'evalDate':
      return r?.evaluationDateDisplay || '-';
    default:
      return '-';
  }
}

function getOrderedColumnDefs(selectedColumns: TopReportColumnKey[]): TopReportColumnDef[] {
  const activeSet = new Set(selectedColumns.length > 0 ? selectedColumns : DEFAULT_TOP_REPORT_COLUMNS);
  const defs = TOP_REPORT_COLUMN_DEFS.filter(d => activeSet.has(d.key));
  return defs.length > 0
    ? defs
    : TOP_REPORT_COLUMN_DEFS.filter(d => DEFAULT_TOP_REPORT_COLUMNS.includes(d.key));
}

function getSortModeTitle(sortMode: TopReportSortMode): string {
  return TOP_REPORT_SORT_OPTIONS.find(o => o.value === sortMode)?.label || 'تنازلياً حسب الدرجة';
}

const EXCEL_THIN_BORDER = {
  top: { style: 'thin', color: { rgb: 'CBD5E1' } },
  bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
  left: { style: 'thin', color: { rgb: 'CBD5E1' } },
  right: { style: 'thin', color: { rgb: 'CBD5E1' } },
};

const EXCEL_HEADER_BORDER = {
  top: { style: 'medium', color: { rgb: '0F172A' } },
  bottom: { style: 'medium', color: { rgb: '0F172A' } },
  left: { style: 'thin', color: { rgb: 'E2E8F0' } },
  right: { style: 'thin', color: { rgb: 'E2E8F0' } },
};

/**
 * تصدير تقرير الأوائل المخصص لكل مستوى بملف إكسل منسق وملون (RTL)
 * - ورقة رئيسية موحدة تضم أوائل كل مستوى بالترتيب (المستوى الأول ثم الثاني...) مع عنوان فاصل لكل مستوى
 * - ورقة مستقلة لكل مستوى تحتوي على الأوائل المحددين فقط بالأعمدة المختارة
 */
export function exportTopPerformersExcel(params: {
  comp: Competition;
  sections: TopLevelSection[];
  selectedColumns: TopReportColumnKey[];
  topCount: number | 'all';
  sortMode: TopReportSortMode;
  textAlignMode?: ReportTextAlignMode;
  getEvaluatorName?: (evaluatorId: number, fallbackName?: string) => string;
}) {
  const {
    comp,
    sections,
    selectedColumns,
    topCount,
    sortMode,
    textAlignMode = DEFAULT_REPORT_TEXT_ALIGN,
    getEvaluatorName,
  } = params;
  const colDefs = getOrderedColumnDefs(selectedColumns);
  const colCount = Math.max(1, colDefs.length);
  const topLabel = topCount === 'all' ? 'جميع المتسابقين المُقيّمين' : `الأوائل (${topCount}) من كل مستوى`;
  const sortLabel = getSortModeTitle(sortMode);
  const totalShown = sections.reduce((sum, s) => sum + s.rows.length, 0);

  const wb = createStyledWorkbook();
  let sheetCounter = 1;

  // 1. بناء الورقة الموحدة المرتبة من المستوى الأول فالأعلى مع فواصل واضحة لكل مستوى
  const aoa: any[][] = [];
  const merges: any[] = [];
  const rowHeights: { hpt: number }[] = [];
  const rowMeta = new Map<
    number,
    | { kind: 'banner' }
    | { kind: 'subbanner' }
    | { kind: 'level_header'; themeIdx: number }
    | { kind: 'col_header'; themeIdx: number }
    | { kind: 'data'; rankInLevel: number | null; rowIdxInLevel: number }
    | { kind: 'spacer' }
  >();

  const titleRow = new Array(colCount).fill('');
  titleRow[0] = `${comp.name} — تقرير ${topLabel}`;
  aoa.push(titleRow);
  merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: colCount - 1 } });
  rowHeights.push({ hpt: 34 });
  rowMeta.set(0, { kind: 'banner' });

  const subRow = new Array(colCount).fill('');
  subRow[0] = `الترتيب داخل كل مستوى: ${sortLabel} | إجمالي الأسماء بالتقرير: ${totalShown} | تاريخ التصدير: ${new Date().toLocaleDateString('ar-OM')}`;
  aoa.push(subRow);
  merges.push({ s: { r: 1, c: 0 }, e: { r: 1, c: colCount - 1 } });
  rowHeights.push({ hpt: 24 });
  rowMeta.set(1, { kind: 'subbanner' });

  if (sections.length === 0) {
    const emptyRow = new Array(colCount).fill('');
    emptyRow[0] = 'لا توجد نتائج مُقيّمة مطابقة للتصفية الحالية';
    aoa.push(emptyRow);
    merges.push({ s: { r: 2, c: 0 }, e: { r: 2, c: colCount - 1 } });
    rowHeights.push({ hpt: 28 });
    rowMeta.set(2, { kind: 'subbanner' });
  } else {
    let globalSerial = 0;
    sections.forEach((sec, secIdx) => {
      if (secIdx > 0) {
        const spIdx = aoa.length;
        aoa.push(new Array(colCount).fill(''));
        rowHeights.push({ hpt: 12 });
        rowMeta.set(spIdx, { kind: 'spacer' });
      }

      const lvlRowIdx = aoa.length;
      const lvlRow = new Array(colCount).fill('');
      lvlRow[0] = `${sec.level.name} — (${sec.rows.length} من أصل ${sec.totalEvaluatedInLevel} متسابق مُقيّم | الدرجة العظمى: ${sec.level.maxScore})`;
      aoa.push(lvlRow);
      merges.push({ s: { r: lvlRowIdx, c: 0 }, e: { r: lvlRowIdx, c: colCount - 1 } });
      rowHeights.push({ hpt: 28 });
      rowMeta.set(lvlRowIdx, { kind: 'level_header', themeIdx: sec.levelIndex });

      const hdrRowIdx = aoa.length;
      aoa.push(colDefs.map(d => d.shortLabel));
      rowHeights.push({ hpt: 25 });
      rowMeta.set(hdrRowIdx, { kind: 'col_header', themeIdx: sec.levelIndex });

      sec.rows.forEach((r, idxInLvl) => {
        const dRowIdx = aoa.length;
        const serialNum = globalSerial++;
        aoa.push(
          colDefs.map(d =>
            getTopReportCellValue(r, d.key, serialNum, getEvaluatorName)
          )
        );
        rowHeights.push({ hpt: 22 });
        rowMeta.set(dRowIdx, {
          kind: 'data',
          rankInLevel: r?.rankInLevel ?? null,
          rowIdxInLevel: idxInLvl,
        });
      });
    });
  }

  const wsMaster = XLSXStyle.utils.aoa_to_sheet(aoa);
  (wsMaster as any)['!views'] = [{ rightToLeft: true }];
  wsMaster['!merges'] = merges;
  wsMaster['!rows'] = rowHeights;

  wsMaster['!cols'] = colDefs.map((d, cIdx) => {
    let maxLen = d.excelWidth;
    for (let r = 2; r < aoa.length; r++) {
      const meta = rowMeta.get(r);
      if (meta?.kind !== 'data') continue;
      const valStr = String(aoa[r][cIdx] ?? '');
      if (valStr.length + 4 > maxLen) {
        maxLen = Math.min(48, valStr.length + 4);
      }
    }
    return { wch: Math.max(8, maxLen) };
  });

  for (let r = 0; r < aoa.length; r++) {
    const meta = rowMeta.get(r);
    for (let c = 0; c < colCount; c++) {
      const cellRef = XLSXStyle.utils.encode_cell({ r, c });
      if (!wsMaster[cellRef]) {
        wsMaster[cellRef] = { t: 's', v: '' };
      }
      const cell = wsMaster[cellRef];

      if (!meta || meta.kind === 'spacer') {
        cell.s = { fill: { fgColor: { rgb: 'FFFFFF' } } };
        continue;
      }

      if (meta.kind === 'banner') {
        cell.s = {
          fill: { fgColor: { rgb: '09152C' } },
          font: { name: 'Arial', sz: 13, bold: true, color: { rgb: 'FDE68A' } },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
          border: EXCEL_HEADER_BORDER,
        };
        continue;
      }

      if (meta.kind === 'subbanner') {
        cell.s = {
          fill: { fgColor: { rgb: 'FEF3C7' } },
          font: { name: 'Arial', sz: 10, bold: true, color: { rgb: '78350F' } },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
          border: EXCEL_THIN_BORDER,
        };
        continue;
      }

      if (meta.kind === 'level_header') {
        const theme = getLevelSheetTheme(meta.themeIdx);
        cell.s = {
          fill: { fgColor: { rgb: theme.bannerBg || '064E3B' } },
          font: { name: 'Arial', sz: 11, bold: true, color: { rgb: 'FDE68A' } },
          alignment: { horizontal: 'right', vertical: 'center', wrapText: true },
          border: EXCEL_HEADER_BORDER,
        };
        continue;
      }

      if (meta.kind === 'col_header') {
        const theme = getLevelSheetTheme(meta.themeIdx);
        cell.s = {
          fill: { fgColor: { rgb: theme.headerBg || '047857' } },
          font: { name: 'Arial', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
          border: EXCEL_HEADER_BORDER,
        };
        continue;
      }

      // Data row
      const colDef = colDefs[c];
      const isEven = meta.rowIdxInLevel % 2 === 0;
      const rank = meta.rankInLevel;
      let bgRgb = isEven ? 'FFFFFF' : 'F8FAFC';
      let fgRgb = '0F172A';
      let isBold = colDef.key === 'name' || colDef.key === 'score' || colDef.key === 'rankInLevel';

      if (rank === 1) {
        bgRgb = 'FFFBEB';
      }

      if (colDef.key === 'rankInLevel' || colDef.key === 'overallRank') {
        if (rank === 1) {
          bgRgb = 'FEF08A';
          fgRgb = '713F12';
        } else if (rank === 2) {
          bgRgb = 'E2E8F0';
          fgRgb = '1E293B';
        } else if (rank === 3) {
          bgRgb = 'FED7AA';
          fgRgb = '7C2D12';
        }
      } else if (colDef.key === 'level') {
        bgRgb = isEven ? 'EEF2FF' : 'E0E7FF';
        fgRgb = '312E81';
        isBold = true;
      } else if (colDef.key === 'score' || colDef.key === 'percentage') {
        bgRgb = 'D1FAE5';
        fgRgb = '065F46';
        isBold = true;
      }

      cell.s = {
        fill: { fgColor: { rgb: bgRgb } },
        font: { name: 'Arial', sz: 10, bold: isBold, color: { rgb: fgRgb } },
        alignment: {
          horizontal:
            colDef.pdfAlign === 'right'
              ? getExcelHorizontalAlign(textAlignMode)
              : 'center',
          vertical: 'center',
          wrapText: true,
        },
        border: EXCEL_THIN_BORDER,
      };
    }
  }

  appendStyledSheet(wb, wsMaster, 'تقرير الأوائل الموحد', sheetCounter++);

  // 2. إضافة ورقة مستقلة لكل مستوى تحتوي على الأوائل المحددين بالأعمدة المختارة
  sections.forEach(sec => {
    const levelRows = sec.rows.map((r, idx) => {
      const obj: Record<string, any> = {};
      colDefs.forEach(d => {
        obj[d.shortLabel] = getTopReportCellValue(r, d.key, idx, getEvaluatorName);
      });
      return obj;
    });

    const wsLevel = createStyledSheetFromRows(levelRows, {
      titleBanner: `${comp.name} — ${sec.level.name} (${topLabel})`,
      subtitleBanner: `الترتيب: ${sortLabel} | المعروض: ${sec.rows.length} من أصل ${sec.totalEvaluatedInLevel} متسابق مُقيّم | الدرجة العظمى: ${sec.level.maxScore}`,
      colWidths: colDefs.map(d => d.excelWidth),
      theme: getLevelSheetTheme(sec.levelIndex),
    });

    appendStyledSheet(
      wb,
      wsLevel,
      sec.level.name || `المستوى ${sec.levelIndex + 1}`,
      sheetCounter++
    );
  });

  const safeTopSuffix = topCount === 'all' ? 'الكل' : `أوائل_${topCount}`;
  writeStyledWorkbookFile(wb, `تقرير_${safeTopSuffix}_${comp.name}.xlsx`);
}

const PDF_LEVEL_PALETTES = [
  { bannerBg: '#064E3B', headerBg: '#047857', accentBg: '#ECFDF5', textColor: '#064E3B' },
  { bannerBg: '#1E3A8A', headerBg: '#1D4ED8', accentBg: '#EFF6FF', textColor: '#1E3A8A' },
  { bannerBg: '#4C1D95', headerBg: '#6D28D9', accentBg: '#F5F3FF', textColor: '#4C1D95' },
  { bannerBg: '#78350F', headerBg: '#B45309', accentBg: '#FFFBEB', textColor: '#78350F' },
  { bannerBg: '#134E4A', headerBg: '#0F766E', accentBg: '#F0FDFA', textColor: '#134E4A' },
  { bannerBg: '#831843', headerBg: '#BE185D', accentBg: '#FFF1F2', textColor: '#831843' },
];

function escapeHtml(val: any): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function computeTopReportUnifiedLayout(params: {
  colDefs: TopReportColumnDef[];
  sections: TopLevelSection[];
  maxContentWidthPx: number;
  getEvaluatorName?: (evaluatorId: number, fallbackName?: string) => string;
}): { colWeightsPct: number[]; unifiedWidthPx: number; estimatedRawWidthPx: number } {
  const { colDefs, sections, maxContentWidthPx, getEvaluatorName } = params;

  const isLtrShortKey = (k: TopReportColumnKey) =>
    k === 'civilId' ||
    k === 'phone' ||
    k === 'requestNumber' ||
    k === 'registrationDate' ||
    k === 'evalDate';

  const isCompactBadgeKey = (k: TopReportColumnKey) =>
    k === 'serial' ||
    k === 'rankInLevel' ||
    k === 'overallRank' ||
    k === 'score' ||
    k === 'percentage' ||
    k === 'maxScore' ||
    k === 'deductions' ||
    k === 'evaluatorsCount' ||
    k === 'gender';

  const rawColWidths = colDefs.map(d => {
    const headerNeed = d.shortLabel.length * 10 + 28;
    let maxValLen = d.shortLabel.length;

    sections.forEach(sec => {
      sec.rows.forEach((r, idx) => {
        const valStr = String(getTopReportCellValue(r, d.key, idx, getEvaluatorName) ?? '');
        if (valStr.length > maxValLen) {
          maxValLen = valStr.length;
        }
      });
    });

    const cappedLen =
      d.key === 'evaluatorScores' || d.key === 'juzsOrSurahs'
        ? Math.min(maxValLen, 42)
        : Math.min(maxValLen, 48);

    const charPx = isLtrShortKey(d.key) ? 8.2 : isCompactBadgeKey(d.key) ? 9.0 : 8.6;
    const cellPadExtra = isCompactBadgeKey(d.key) ? 28 : 36;
    const contentNeed = cappedLen * charPx + cellPadExtra;

    return Math.max(headerNeed, contentNeed, d.key === 'serial' ? 46 : 68);
  });

  const estimatedRawWidthPx = Math.round(rawColWidths.reduce((a, b) => a + b, 0));
  const targetIdeal = Math.round(estimatedRawWidthPx * 1.14) + 22;
  const clamped = Math.max(500, Math.min(maxContentWidthPx, targetIdeal));
  const unifiedWidthPx = clamped >= maxContentWidthPx - 65 ? maxContentWidthPx : clamped;

  const weightSum = Math.max(1, rawColWidths.reduce((a, b) => a + b, 0));
  const colWeightsPct = rawColWidths.map(w =>
    Number(((w / weightSum) * 100).toFixed(2))
  );

  return { colWeightsPct, unifiedWidthPx, estimatedRawWidthPx };
}

function renderTopLevelTableHtml(params: {
  colDefs: TopReportColumnDef[];
  colWeightsPct?: number[];
  rows: any[];
  startRowIndex: number;
  palette: (typeof PDF_LEVEL_PALETTES)[number];
  boostTypography: boolean;
  textAlignMode: ReportTextAlignMode;
  colBlockWidths?: Partial<Record<TopReportColumnKey, number>>;
  getEvaluatorName?: (evaluatorId: number, fallbackName?: string) => string;
}): string {
  const {
    colDefs,
    colWeightsPct,
    rows,
    startRowIndex,
    palette,
    boostTypography,
    textAlignMode,
    colBlockWidths,
    getEvaluatorName,
  } = params;

  const thFont = boostTypography ? '12.5px' : '11px';
  const thPad = boostTypography ? '8.5px 12px' : '7px 8px';
  const tdFont = boostTypography ? '12.5px' : '11px';
  const tdPad = boostTypography ? '8px 12px' : '6px 8px';
  const textColCssAlign = getAlignedTextAlignCss(textAlignMode);

  const colgroupHtml =
    colWeightsPct && colWeightsPct.length === colDefs.length && colDefs.length > 1
      ? `<colgroup>${colWeightsPct
          .map(pct => `<col style="width:${pct}%;" />`)
          .join('')}</colgroup>`
      : '';

  const thHtml = colDefs
    .map(d => {
      const isTextCol = d.pdfAlign === 'right';
      const align = isTextCol ? textColCssAlign : 'center';
      return `<th style="padding:${thPad};background:${palette.headerBg};color:#FFFFFF;font-weight:900;font-size:${thFont};text-align:${align};border:1px solid rgba(255,255,255,0.22);white-space:nowrap;">${escapeHtml(d.shortLabel)}</th>`;
    })
    .join('');

  const tbodyRows = rows
    .map((r, i) => {
      const idxInLevel = startRowIndex + i;
      const rank = r?.rankInLevel;
      const rowBg =
        rank === 1
          ? '#FFFBEB'
          : idxInLevel % 2 === 0
          ? '#FFFFFF'
          : '#F8FAFC';

      const cellsHtml = colDefs
        .map(d => {
          const val = getTopReportCellValue(r, d.key, idxInLevel, getEvaluatorName);
          const isTextCol = d.pdfAlign === 'right';
          const align = isTextCol ? textColCssAlign : 'center';
          let extraStyle = '';
          let displayHtml = escapeHtml(val);

          if (d.key === 'name') {
            extraStyle = `font-weight:900;color:#0F172A;font-size:${boostTypography ? '13px' : '11.5px'};`;
          } else if (d.key === 'level') {
            extraStyle = 'font-weight:800;color:#312E81;background:#EEF2FF;font-size:11px;';
          } else if (d.key === 'score') {
            extraStyle = `font-weight:900;color:#065F46;background:#ECFDF5;font-size:${boostTypography ? '12.5px' : '12px'};white-space:nowrap;`;
          } else if (d.key === 'percentage') {
            extraStyle = 'font-weight:900;color:#0F766E;white-space:nowrap;';
          } else if (d.key === 'rankInLevel') {
            const medalBg =
              val === 1
                ? '#FEF08A'
                : val === 2
                ? '#E2E8F0'
                : val === 3
                ? '#FED7AA'
                : '#F1F5F9';
            const medalColor =
              val === 1
                ? '#713F12'
                : val === 2
                ? '#1E293B'
                : val === 3
                ? '#7C2D12'
                : '#334155';
            displayHtml = `<span style="display:inline-block;min-width:26px;padding:2px 8px;border-radius:999px;background:${medalBg};color:${medalColor};font-weight:900;">${escapeHtml(val)}</span>`;
            extraStyle = 'font-weight:900;';
          }

          if (isTextCol) {
            displayHtml = renderAlignedTextHtml(
              displayHtml,
              textAlignMode,
              colBlockWidths?.[d.key]
            );
          }

          return `<td style="padding:${tdPad};text-align:${align};border:1px solid #CBD5E1;color:#1E293B;font-weight:700;font-size:${tdFont};line-height:1.45;${extraStyle}">${displayHtml}</td>`;
        })
        .join('');

      return `<tr style="background:${rowBg};page-break-inside:avoid;break-inside:avoid;">${cellsHtml}</tr>`;
    })
    .join('');

  return `
    <table style="width:100%;border-collapse:collapse;direction:rtl;">
      ${colgroupHtml}
      <thead>
        <tr>${thHtml}</tr>
      </thead>
      <tbody>
        ${tbodyRows}
      </tbody>
    </table>
  `;
}

function buildTopLevelSectionHtml(params: {
  section: TopLevelSection;
  colDefs: TopReportColumnDef[];
  colWeightsPct?: number[];
  rowsSlice: any[];
  startRowIndex: number;
  unifiedWidthPx: number;
  textAlignMode: ReportTextAlignMode;
  colBlockWidths?: Partial<Record<TopReportColumnKey, number>>;
  compName?: string;
  seasonText?: string;
  showCompactOfficialBar?: boolean;
  getEvaluatorName?: (evaluatorId: number, fallbackName?: string) => string;
}): string {
  const {
    section,
    colDefs,
    colWeightsPct,
    rowsSlice,
    startRowIndex,
    unifiedWidthPx,
    textAlignMode,
    colBlockWidths,
    compName,
    seasonText,
    showCompactOfficialBar = false,
    getEvaluatorName,
  } = params;
  const palette = PDF_LEVEL_PALETTES[section.levelIndex % PDF_LEVEL_PALETTES.length];
  const isPartOfMultiPage = startRowIndex > 0;
  const isTightWidth = unifiedWidthPx <= 640;

  const hasUltraWideCol = colDefs.some(
    d => d.key === 'evaluatorScores' || d.key === 'juzsOrSurahs'
  );
  const boostTypography = colDefs.length <= 5 && !hasUltraWideCol;

  const bodyHtml = renderTopLevelTableHtml({
    colDefs,
    colWeightsPct,
    rows: rowsSlice,
    startRowIndex,
    palette,
    boostTypography,
    textAlignMode,
    colBlockWidths,
    getEvaluatorName,
  });

  const compactHeaderStrip =
    showCompactOfficialBar && !isPartOfMultiPage && compName
      ? `
        <div style="background:#09152C;color:#FDE68A;padding:5px 12px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;font-size:10px;font-weight:800;border-bottom:1px solid rgba(212,175,55,0.45);">
          <span>${escapeHtml(seasonText || 'الموسم الثالث عشر - لعام 1447 هـ / 2026 م')}</span>
          <span style="color:#E2E8F0;">${escapeHtml(compName)}</span>
        </div>
      `
      : '';

  return `
    <div style="margin-bottom:14px;border:1.5px solid #CBD5E1;border-radius:10px;overflow:hidden;background:#FFFFFF;page-break-inside:avoid;break-inside:avoid;">
      ${compactHeaderStrip}
      <div style="background:${palette.bannerBg};color:#FFFFFF;padding:${isTightWidth ? '7px 10px' : '8px 12px'};display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 10px;border-bottom:2px solid #D4AF37;">
        <div style="font-weight:900;font-size:${isTightWidth ? '11.5px' : '12.5px'};color:#FDE68A;line-height:1.35;">
          ${escapeHtml(section.level.name)}${isPartOfMultiPage ? ' (تابع)' : ''}
        </div>
        <div style="font-size:${isTightWidth ? '10px' : '10.5px'};font-weight:800;color:#E2E8F0;white-space:nowrap;">
          ${section.rows.length} من ${section.totalEvaluatedInLevel} متسابق | الدرجة العظمى: ${escapeHtml(section.level.maxScore)}
        </div>
      </div>
      ${bodyHtml}
    </div>
  `;
}

/**
 * تصدير تقرير الأوائل المخصص لكل مستوى بملف PDF رسمي عالي الدقة
 * - كل مستوى مستقل دائماً في جدول موحد متناسق (بدون تقسيم لعمودين)
 * - يتم حساب العرض المتناسب تلقائياً بناءً على الأعمدة المختارة وأطول النصوص بداخلها، وتنضغط الترويسة لتتطابق مع العرض الموحد من أعلى الصفحة إلى أسفلها
 * - يدعم خيار فصل كل مستوى في صفحة مستقلة (افتراضي) مع إظهار الترويسة بداية كل مستوى، أو دمج أكثر من مستوى في الصفحة عند اتساعها
 */
export async function exportTopPerformersPdf(params: {
  comp: Competition;
  sections: TopLevelSection[];
  selectedColumns: TopReportColumnKey[];
  topCount: number | 'all';
  sortMode: TopReportSortMode;
  pageBreakMode?: TopReportPageBreakMode;
  textAlignMode?: ReportTextAlignMode;
  getEvaluatorName?: (evaluatorId: number, fallbackName?: string) => string;
  onProgress?: (msg: string) => void;
}) {
  const {
    comp,
    sections,
    selectedColumns,
    topCount,
    sortMode,
    pageBreakMode = 'separate_per_level',
    textAlignMode = DEFAULT_REPORT_TEXT_ALIGN,
    getEvaluatorName,
    onProgress,
  } = params;

  const colDefs = getOrderedColumnDefs(selectedColumns);
  const preMeasure = computeTopReportUnifiedLayout({
    colDefs,
    sections,
    maxContentWidthPx: 1384,
    getEvaluatorName,
  });

  const isLandscape =
    colDefs.length > 6 || (colDefs.length >= 5 && preMeasure.estimatedRawWidthPx > 960);
  const orientation = isLandscape ? 'landscape' : 'portrait';
  const sheetWidthPx = isLandscape ? 1420 : 1040;
  const maxContentWidthPx = sheetWidthPx - 36;
  const { colWeightsPct, unifiedWidthPx } = computeTopReportUnifiedLayout({
    colDefs,
    sections,
    maxContentWidthPx,
    getEvaluatorName,
  });
  const isTightHeader = unifiedWidthPx <= 640;

  const maxRowsFirstOfficialPage = isLandscape ? 16 : 19;
  const maxRowsRegularPage = isLandscape ? 20 : 24;

  const topLabel =
    topCount === 'all'
      ? 'جميع المتسابقين المُقيّمين'
      : `الأوائل (${topCount}) من كل مستوى`;
  const sortLabel = getSortModeTitle(sortMode);
  const totalShown = sections.reduce((sum, s) => sum + s.rows.length, 0);
  const issueDateStr = new Date().toLocaleDateString('ar-OM', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const crestDataUrls = await getOfficialCrestDataUrls();
  const crestBannerHtml = buildOfficialCrestsBannerHtml({
    variant: isLandscape ? 'landscape' : 'portrait',
    crestDataUrls,
    containerWidthPx: unifiedWidthPx,
  });

  const hasUltraWidePdfCol = colDefs.some(
    d => d.key === 'evaluatorScores' || d.key === 'juzsOrSurahs'
  );
  const boostTypographyGlobal = colDefs.length <= 5 && !hasUltraWidePdfCol;
  const sectionBlockWidthsMap = new Map<
    number,
    Partial<Record<TopReportColumnKey, number>>
  >();
  if (textAlignMode === 'center_right') {
    sections.forEach(sec => {
      const widthsForSec: Partial<Record<TopReportColumnKey, number>> = {};
      colDefs.forEach((d, cIdx) => {
        if (d.pdfAlign !== 'right') return;
        const pct =
          colDefs.length === 1 ? 100 : colWeightsPct[cIdx] ?? 100 / Math.max(1, colDefs.length);
        const colAvailablePx = Math.max(80, Math.round((unifiedWidthPx * pct) / 100) - 24);
        const fontPx =
          d.key === 'name'
            ? boostTypographyGlobal
              ? 13
              : 11.5
            : d.key === 'level'
            ? 11
            : boostTypographyGlobal
            ? 12.5
            : 11;
        const vals = sec.rows.map((r, rIdx) =>
          getTopReportCellValue(r, d.key, rIdx, getEvaluatorName)
        );
        widthsForSec[d.key] = measureTextBlockWidthPx(vals, {
          fontSizePx: fontPx,
          isBold: true,
          maxWidthPx: colAvailablePx,
          paddingPx: 6,
        });
      });
      sectionBlockWidthsMap.set(Number(sec.level.id), widthsForSec);
    });
  }

  type PageBlock = {
    section: TopLevelSection;
    rowsSlice: any[];
    startRowIndex: number;
  };
  type PreparedPdfPage = {
    blocks: PageBlock[];
    showFullOfficialHeader: boolean;
    levelHeadingForBanner?: string;
  };

  const pages: PreparedPdfPage[] = [];

  if (sections.length === 0) {
    pages.push({ blocks: [], showFullOfficialHeader: true });
  } else if (pageBreakMode === 'separate_per_level') {
    // الخيار الافتراضي: كل مستوى يبدأ من أول صفحة مستقلة مع إظهار الترويسة الرسمية كاملة في بداية كل مستوى
    for (const sec of sections) {
      let offset = 0;
      let isLevelFirstPage = true;
      while (offset < sec.rows.length) {
        const capacity = isLevelFirstPage ? maxRowsFirstOfficialPage : maxRowsRegularPage;
        const headerWeight = 2;
        const visualSlots = Math.max(1, capacity - headerWeight);
        const takeCount = Math.max(1, Math.min(sec.rows.length - offset, visualSlots));

        pages.push({
          blocks: [
            {
              section: sec,
              rowsSlice: sec.rows.slice(offset, offset + takeCount),
              startRowIndex: offset,
            },
          ],
          showFullOfficialHeader: isLevelFirstPage,
          levelHeadingForBanner: sec.level.name,
        });

        offset += takeCount;
        isLevelFirstPage = false;
      }
    }
  } else {
    // الخيار الثاني: عرض أكثر من مستوى في الصفحة الواحدة إذا اتسعت مع ترويسة كاملة بالبداية وشريط ترويسة بداية كل مستوى
    let currentBlocks: PageBlock[] = [];
    let currentWeight = 0;

    const flushCurrentPage = () => {
      if (currentBlocks.length === 0) return;
      pages.push({
        blocks: currentBlocks,
        showFullOfficialHeader: pages.length === 0,
      });
      currentBlocks = [];
      currentWeight = 0;
    };

    for (const sec of sections) {
      let offset = 0;
      while (offset < sec.rows.length) {
        const isFirstPageOverall = pages.length === 0;
        const pageCapacity = isFirstPageOverall ? maxRowsFirstOfficialPage : maxRowsRegularPage;
        const headerWeight = offset === 0 ? 3 : 2;
        const availableVisualRows = pageCapacity - currentWeight - headerWeight;

        if (currentBlocks.length > 0 && availableVisualRows < 2) {
          flushCurrentPage();
          continue;
        }

        const safeVisualSlots = Math.max(1, availableVisualRows);
        const takeCount = Math.max(
          1,
          Math.min(sec.rows.length - offset, safeVisualSlots)
        );

        currentBlocks.push({
          section: sec,
          rowsSlice: sec.rows.slice(offset, offset + takeCount),
          startRowIndex: offset,
        });
        currentWeight += headerWeight + takeCount;
        offset += takeCount;

        if (
          currentWeight >= pageCapacity - 1 &&
          (offset < sec.rows.length || sec !== sections[sections.length - 1])
        ) {
          flushCurrentPage();
        }
      }
    }
    flushCurrentPage();
  }

  const totalPages = Math.max(1, pages.length);

  const pageHtmlList = pages.map((page, pageIdx) => {
    const { blocks, showFullOfficialHeader, levelHeadingForBanner } = page;
    const sectionsHtml =
      blocks.length === 0
        ? `<div style="padding:36px;text-align:center;font-weight:800;font-size:14px;color:#64748B;background:#F8FAFC;border:1.5px dashed #CBD5E1;border-radius:12px;">لا توجد نتائج مُقيّمة مطابقة للتصفية الحالية</div>`
        : blocks
            .map(b =>
              buildTopLevelSectionHtml({
                section: b.section,
                colDefs,
                colWeightsPct,
                rowsSlice: b.rowsSlice,
                startRowIndex: b.startRowIndex,
                unifiedWidthPx,
                textAlignMode,
                colBlockWidths: sectionBlockWidthsMap.get(Number(b.section.level.id)),
                compName: comp.name,
                seasonText: comp.seasonText,
                showCompactOfficialBar: !showFullOfficialHeader || blocks.length > 1,
                getEvaluatorName,
              })
            )
            .join('');

    const titleBannerHtml = showFullOfficialHeader
      ? `
        <div style="background:linear-gradient(270deg,#09152C,#132A52,#09152C);color:#FFFFFF;padding:${isTightHeader ? '8px 12px' : '10px 18px'};border-bottom:2px solid #D4AF37;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;">
          <div style="min-width:0;">
            <div style="font-weight:900;font-size:${isTightHeader ? '12px' : '14px'};color:#FDE68A;">${escapeHtml(comp.seasonText || 'الموسم الثالث عشر - لعام 1447 هـ / 2026 م')}</div>
            <div style="font-weight:800;font-size:${isTightHeader ? '10.5px' : '12px'};color:#E2E8F0;margin-top:2px;line-height:1.35;">${escapeHtml(comp.name)}${levelHeadingForBanner ? ` — ${escapeHtml(levelHeadingForBanner)}` : ''}</div>
          </div>
          <div style="text-align:${isTightHeader ? 'right' : 'left'};">
            <div style="font-weight:900;font-size:${isTightHeader ? '12px' : '14px'};color:#FFFFFF;">تقرير ${escapeHtml(topLabel)}</div>
            <div style="font-size:${isTightHeader ? '9.5px' : '10.5px'};font-weight:700;color:#FDE68A;margin-top:2px;">الترتيب: ${escapeHtml(sortLabel)} • الإجمالي: ${totalShown}</div>
          </div>
        </div>
      `
      : `
        <div style="background:#09152C;color:#FDE68A;padding:${isTightHeader ? '6px 12px' : '7px 16px'};border-bottom:2px solid #D4AF37;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;font-size:${isTightHeader ? '10.5px' : '11.5px'};font-weight:900;">
          <span>${escapeHtml(comp.name)}${levelHeadingForBanner ? ` — ${escapeHtml(levelHeadingForBanner)} (تابع)` : ` — تقرير ${escapeHtml(topLabel)}`}</span>
          <span style="color:#E2E8F0;">${escapeHtml(sortLabel)}</span>
        </div>
      `;

    return `
      <div class="pdf-top-sheet" dir="rtl" style="width:${sheetWidthPx}px;background:#FFFFFF;padding:14px 18px;box-sizing:border-box;font-family:'Tajawal','Cairo',sans-serif;direction:rtl;">
        <div style="width:${unifiedWidthPx}px;max-width:100%;margin:0 auto;">
          <div style="border-radius:10px;overflow:hidden;border:1.5px solid #D4AF37;margin-bottom:12px;">
            ${showFullOfficialHeader ? crestBannerHtml : ''}
            ${titleBannerHtml}
          </div>
          ${sectionsHtml}
          <div style="margin-top:8px;padding-top:6px;border-top:1px solid #CBD5E1;display:flex;align-items:center;justify-content:space-between;font-size:10px;font-weight:800;color:#475569;">
            <span>تاريخ الإصدار: ${escapeHtml(issueDateStr)}</span>
            <span>صفحة ${pageIdx + 1} من ${totalPages}</span>
          </div>
        </div>
      </div>
    `;
  });

  const safeTopSuffix = topCount === 'all' ? 'الكل' : `أوائل_${topCount}`;
  const fileName = `تقرير_${safeTopSuffix}_${comp.name}`;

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
    @page { size: A4 ${orientation}; margin: 6mm; }
    *, *::before, *::after {
      box-sizing: border-box;
      letter-spacing: 0px !important;
      word-spacing: normal !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body { margin: 0; padding: 0; background: #FFFFFF; font-family: 'Tajawal', 'Cairo', sans-serif; direction: rtl; }
    .pdf-top-sheet { width: 100% !important; page-break-after: always !important; break-after: page !important; }
    .pdf-top-sheet:last-child { page-break-after: auto !important; break-after: auto !important; }
    tr { page-break-inside: avoid !important; break-inside: avoid !important; }
  </style>
</head>
<body dir="rtl">
  ${pageHtmlList.join('\n')}
</body>
</html>`;

    const downloaded = await tryServerPdfDownload(fullVectorHtml, orientation, fileName);
    if (downloaded) return;
  }

  await waitFontsBriefly(1200);

  const host = document.createElement('div');
  host.id = 'top-performers-pdf-host';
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
  const renderScale = totalPages <= 10 ? 1.85 : totalPages <= 25 ? 1.55 : 1.3;

  try {
    const pdf = new jsPDF({
      orientation,
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const pdfPageWidth = pdf.internal.pageSize.getWidth();
    const pdfPageHeight = pdf.internal.pageSize.getHeight();
    const marginMm = 5;
    const maxWidthMm = pdfPageWidth - marginMm * 2;
    const maxHeightMm = pdfPageHeight - marginMm * 2;

    await withRtlCanvasText(async () => {
      for (let i = 0; i < totalPages; i++) {
        host.innerHTML = pageHtmlList[i];
        const sheetEl = host.firstElementChild as HTMLElement;
        if (!sheetEl) continue;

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
            clonedDoc.querySelectorAll('style').forEach(s => {
              const txt = s.textContent || '';
              if (txt.includes('--tw-') || txt.includes(':not(#root)') || txt.includes('netlify')) {
                s.remove();
              }
            });
            const clonedHost = clonedDoc.getElementById('top-performers-pdf-host');
            if (clonedHost) {
              clonedHost.style.setProperty('display', 'block', 'important');
              clonedHost.style.setProperty('visibility', 'visible', 'important');
              clonedHost.style.setProperty('opacity', '1', 'important');
              clonedHost.style.setProperty('width', `${sheetWidthPx}px`, 'important');
            }
            const fixStyle = clonedDoc.createElement('style');
            fixStyle.textContent = `
              *, *::before, *::after { box-sizing: border-box !important; }
              #top-performers-pdf-host, #top-performers-pdf-host * {
                letter-spacing: 0px !important;
                word-spacing: normal !important;
                font-feature-settings: "kern" 1, "liga" 1, "clig" 1, "calt" 1 !important;
                font-variant-ligatures: common-ligatures contextual !important;
                font-family: 'Tajawal', 'Cairo', system-ui, sans-serif !important;
              }
            `;
            clonedDoc.head.appendChild(fixStyle);
          },
        });

        const imgData = canvas.toDataURL('image/jpeg', 0.92);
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
        onProgress?.(`(${i + 1}/${totalPages})`);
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
