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

export interface ComprehensivePdfOptions {
  comp: Competition;
  allResults: any[];
  filteredResults: any[];
  baseFilteredResults: any[];
  levelSectionsOverride?: { level: CompetitionLevel; results: any[] }[];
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
function chunkResultsBySubRows(results: any[], maxSubRowsPerPage = 18): any[][] {
  if (!results || results.length === 0) return [[]];
  const pages: any[][] = [];
  let currentPage: any[] = [];
  let currentSubRowCount = 0;

  for (const r of results) {
    const spanCount = Math.max(1, Array.isArray(r.evaluations) ? r.evaluations.length : 1);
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

function computeMergedColumnWidths(maxSegments: number): number[] {
  const TARGET_INNER_WIDTH = 1632; // 1680px sheet - 44px horizontal padding - 4px table outer borders
  const evSegW = maxSegments <= 5 ? 27 : 24;
  const avgSegW = maxSegments <= 5 ? 34 : 29;

  // أعمدة بيانات المتسابق (13): م، المركز، الترتيب العام، رقم الطلب، الاسم(مرن)، المدني، الهاتف، الجنس، الولاية، المستوى(مرن)، المقرر(مرن)، تاريخ التسجيل، العظمى
  const fixedG1 = [24, 46, 38, 78, 0, 54, 54, 28, 42, 0, 0, 60, 42];
  // أعمدة التقييم التفصيلية (5 + maxSegments): المقيم(مرن)، تاريخ التقييم، م1..مN، خصم، درجة، ملاحظات(مرن)
  const fixedG2 = [0, 60, ...Array(maxSegments).fill(evSegW), 38, 44, 0];
  // أعمدة الخلاصة (8 + maxSegments): متوسط م1..مN، عدد، أعلى، أدنى، الفارق، متوسط الخصم، النهائية، النسبة، التقدير
  const fixedG3 = [...Array(maxSegments).fill(avgSegW), 36, 36, 36, 32, 38, 52, 42, 58];

  const fixedSum = [...fixedG1, ...fixedG2, ...fixedG3].reduce((a, b) => a + b, 0);
  const flexRemaining = Math.max(200, TARGET_INNER_WIDTH - fixedSum);
  const flexWeights = [132, 92, 82, 90, 76]; // الاسم الكامل، مستوى المشاركة، المقرر/الأجزاء، المقيم المعتمد، ملاحظات المقيم
  const weightSum = flexWeights.reduce((a, b) => a + b, 0);
  const flexWidths = flexWeights.map(w => Math.floor((flexRemaining * w) / weightSum));
  let diff = flexRemaining - flexWidths.reduce((a, b) => a + b, 0);
  for (let i = 0; diff > 0; i = (i + 1) % flexWidths.length) {
    flexWidths[i]++;
    diff--;
  }

  fixedG1[4] = flexWidths[0];
  fixedG1[9] = flexWidths[1];
  fixedG1[10] = flexWidths[2];
  fixedG2[0] = flexWidths[3];
  fixedG2[fixedG2.length - 1] = flexWidths[4];

  return [...fixedG1, ...fixedG2, ...fixedG3];
}

/**
 * بناء HTML لصفحة واحدة أفقية (Landscape) من الجدول الشامل المدمج المطابق لتنسيق الإكسل
 */
function buildMergedTablePageHtml(params: {
  compName: string;
  seasonText?: string;
  sectionTitle: string;
  sectionSubtitle: string;
  pageResults: any[];
  startIndex: number;
  maxSegments: number;
  palette: LevelPalette;
  pageNumberInSection: number;
  totalPagesInSection: number;
  globalPageNumber: number;
  isLastPageOfSection: boolean;
  crestBannerHtml: string;
  getEvaluatorName: (evaluatorId: number, fallbackName?: string) => string;
  formatJuzsDisplay: (raw?: string) => string;
}): string {
  const {
    compName,
    seasonText,
    sectionTitle,
    sectionSubtitle,
    pageResults,
    startIndex,
    maxSegments,
    palette,
    pageNumberInSection,
    totalPagesInSection,
    globalPageNumber,
    isLastPageOfSection,
    crestBannerHtml,
    getEvaluatorName,
    formatJuzsDisplay,
  } = params;

  const colWidths = computeMergedColumnWidths(maxSegments);
  const colgroupHtml = `<colgroup>${colWidths
    .map(w => `<col style="width:${w}px;" />`)
    .join('')}</colgroup>`;

  const evalSegHeadersHtml = Array.from(
    { length: maxSegments },
    (_, i) =>
      `<th style="padding:5px 2px;text-align:center;background:#1E40AF;color:#FFFFFF;border-left:1px solid #93C5FD;border-bottom:2px solid #0F172A;font-size:9.5px;box-sizing:border-box;">م${i + 1}</th>`
  ).join('');

  const avgSegHeadersHtml = Array.from(
    { length: maxSegments },
    (_, i) =>
      `<th style="padding:4px 1px;text-align:center;background:#047857;color:#FFFFFF;border-left:1px solid #6EE7B7;border-bottom:2px solid #0F172A;font-size:8.5px;line-height:1.15;box-sizing:border-box;">متوسط<br/>م${i + 1}</th>`
  ).join('');

  let rowsHtml = '';

  if (pageResults.length === 0) {
    const totalCols = 13 + (5 + maxSegments) + (8 + maxSegments);
    rowsHtml = `
      <tr>
        <td colspan="${totalCols}" style="padding:24px;text-align:center;font-weight:800;font-size:13px;color:#64748B;background:#F8FAFC;border:1px solid #CBD5E1;">
          لا يوجد متسابقون مسجلون في هذا القسم حالياً
        </td>
      </tr>
    `;
  } else {
    pageResults.forEach((r, idxOnPage) => {
      const sIdx = startIndex + idxOnPage;
      const evals =
        Array.isArray(r.evaluations) && r.evaluations.length > 0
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

      evals.forEach((ev: any, evIdx: number) => {
        const isFirstSubRow = evIdx === 0;
        const isLastSubRow = evIdx === spanCount - 1;
        const bottomBorder = isLastSubRow
          ? '2px solid #0F172A'
          : '1px solid #93C5FD';
        const mergedCellStyle = `border-left:1px solid #CBD5E1;border-bottom:2px solid #0F172A;box-sizing:border-box;overflow:hidden;word-wrap:break-word;`;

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

        const evSegCellsHtml = Array.from({ length: maxSegments }, (_, segIdx) => {
          if (segIdx >= (r.segmentsCount || maxSegments)) {
            return `<td style="padding:4px 2px;text-align:center;vertical-align:middle;background:${evRowBg};color:#94A3B8;border-left:1px solid #93C5FD;border-bottom:${bottomBorder};box-sizing:border-box;font-size:10px;">—</td>`;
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
          return `<td style="padding:4px 2px;text-align:center;vertical-align:middle;background:${evRowBg};color:#1E3A8A;font-weight:800;border-left:1px solid #93C5FD;border-bottom:${bottomBorder};box-sizing:border-box;font-size:10px;">${escapeHtml(valStr)}</td>`;
        }).join('');

        const avgSegCellsHtml = isFirstSubRow
          ? Array.from({ length: maxSegments }, (_, segIdx) => {
              if (segIdx >= (r.segmentsCount || maxSegments)) {
                return `<td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${summaryBg};color:#94A3B8;${mergedCellStyle}font-size:10px;">—</td>`;
              }
              const avgVal = r.isUnmemorized
                ? 0
                : r.segmentAverages?.[segIdx] ?? '-';
              return `<td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${summaryBg};color:#065F46;font-weight:800;${mergedCellStyle}font-size:10px;">${escapeHtml(avgVal)}</td>`;
            }).join('')
          : '';

        const regDateShort = r.participant?.registrationDate
          ? String(r.participant.registrationDate).split(' ')[0]
          : '-';
        const evEvalDateShort = ev ? formatEvalDateShort(ev.timestamp) : '-';

        rowsHtml += `
          <tr>
            ${
              isFirstSubRow
                ? `
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${studentBg};color:#475569;font-weight:800;${mergedCellStyle}font-size:10px;">${sIdx + 1}</td>
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${rankBg};color:${rankColor};font-weight:900;${mergedCellStyle}font-size:10px;">${escapeHtml(rankText)}</td>
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${studentBg};color:#334155;font-weight:800;${mergedCellStyle}font-size:10px;">${escapeHtml(overallRankText)}</td>
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${studentBg};color:#334155;font-weight:700;${mergedCellStyle}font-size:9px;white-space:nowrap;"><span dir="ltr" style="display:inline-block;unicode-bidi:isolate;white-space:nowrap;">${escapeHtml(r.participant?.requestNumber || '-')}</span></td>
              <td rowspan="${spanCount}" style="padding:4px 5px;text-align:right;vertical-align:middle;background:${studentBg};color:#0F172A;font-weight:900;${mergedCellStyle}font-size:10.5px;">${escapeHtml(r.participant?.name || '-')}</td>
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${studentBg};color:#334155;font-weight:700;${mergedCellStyle}font-size:9.5px;white-space:nowrap;"><span dir="ltr" style="display:inline-block;unicode-bidi:isolate;">${escapeHtml(r.participant?.civilId || '-')}</span></td>
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${studentBg};color:#334155;font-weight:700;${mergedCellStyle}font-size:9.5px;white-space:nowrap;"><span dir="ltr" style="display:inline-block;unicode-bidi:isolate;">${escapeHtml(r.participant?.phone || '-')}</span></td>
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${studentBg};color:#334155;font-weight:700;${mergedCellStyle}font-size:10px;">${escapeHtml(r.participant?.gender || '-')}</td>
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${studentBg};color:#0F172A;font-weight:800;${mergedCellStyle}font-size:10px;">${escapeHtml(r.participant?.wilayat || '-')}</td>
              <td rowspan="${spanCount}" style="padding:4px 4px;text-align:right;vertical-align:middle;background:#EEF2FF;color:#312E81;font-weight:800;${mergedCellStyle}font-size:9.5px;">${escapeHtml(r.level?.name || '-')}</td>
              <td rowspan="${spanCount}" style="padding:4px 4px;text-align:right;vertical-align:middle;background:#F0FDF4;color:#065F46;font-weight:800;${mergedCellStyle}font-size:9.5px;">${escapeHtml(
                    formatJuzsDisplay(
                      r.participant?.juzsOrSurahs || r.level?.juzsOrSurahs || ''
                    )
                  )}</td>
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${studentBg};color:#475569;font-weight:700;${mergedCellStyle}font-size:9px;white-space:nowrap;"><span dir="ltr" style="display:inline-block;unicode-bidi:isolate;white-space:nowrap;">${escapeHtml(regDateShort)}</span></td>
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${studentBg};color:#0F172A;font-weight:900;border-left:2px solid #0F172A;border-bottom:2px solid #0F172A;box-sizing:border-box;overflow:hidden;font-size:10px;">${escapeHtml(r.maxScore ?? 100)}</td>
            `
                : ''
            }

            <td style="padding:4px 4px;text-align:right;vertical-align:middle;background:${evRowBg};color:#1E3A8A;font-weight:800;border-left:1px solid #93C5FD;border-bottom:${bottomBorder};box-sizing:border-box;overflow:hidden;word-wrap:break-word;font-size:10px;">${escapeHtml(evName)}</td>
            <td style="padding:4px 2px;text-align:center;vertical-align:middle;background:${evRowBg};color:#1E3A8A;font-weight:700;border-left:1px solid #93C5FD;border-bottom:${bottomBorder};box-sizing:border-box;font-size:9px;white-space:nowrap;"><span dir="ltr" style="display:inline-block;unicode-bidi:isolate;white-space:nowrap;">${escapeHtml(evEvalDateShort)}</span></td>
            ${evSegCellsHtml}
            <td style="padding:4px 2px;text-align:center;vertical-align:middle;background:${evRowBg};color:#BE123C;font-weight:800;border-left:1px solid #93C5FD;border-bottom:${bottomBorder};box-sizing:border-box;font-size:10px;">${escapeHtml(evDeduction)}</td>
            <td style="padding:4px 2px;text-align:center;vertical-align:middle;background:${evScoreBg};color:#0C4A6E;font-weight:900;border-left:1px solid #93C5FD;border-bottom:${bottomBorder};box-sizing:border-box;font-size:10px;">${
          ev
            ? ev.isUnmemorized
              ? 'غير حافظ (0)'
              : escapeHtml(ev.totalScore)
            : 'لم يقيم'
        }</td>
            <td style="padding:4px 4px;text-align:right;vertical-align:middle;background:${evRowBg};color:#334155;font-weight:700;border-left:2px solid #0F172A;border-bottom:${bottomBorder};box-sizing:border-box;overflow:hidden;word-wrap:break-word;font-size:9.5px;">${escapeHtml(
          ev?.notes ? String(ev.notes).trim() : '-'
        )}</td>

            ${
              isFirstSubRow
                ? `
              ${avgSegCellsHtml}
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${summaryBg};color:#065F46;font-weight:800;${mergedCellStyle}font-size:10px;">${escapeHtml(r.evaluationsCount ?? 0)}</td>
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${summaryBg};color:#065F46;font-weight:800;${mergedCellStyle}font-size:10px;">${escapeHtml(
                    r.highestEvalScore !== null && r.highestEvalScore !== undefined
                      ? r.highestEvalScore
                      : '-'
                  )}</td>
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${summaryBg};color:#78350F;font-weight:800;${mergedCellStyle}font-size:10px;">${escapeHtml(
                    r.lowestEvalScore !== null && r.lowestEvalScore !== undefined
                      ? r.lowestEvalScore
                      : '-'
                  )}</td>
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${summaryBg};color:${
                    r.evalSpread > 5 ? '#BE123C' : '#065F46'
                  };font-weight:800;${mergedCellStyle}font-size:10px;">${escapeHtml(
                    r.evaluationsCount > 1 ? r.evalSpread : '-'
                  )}</td>
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${
                    r.totalDeductions > 0 ? '#FFF1F2' : summaryBg
                  };color:#BE123C;font-weight:800;${mergedCellStyle}font-size:10px;">${escapeHtml(
                    r.isUnmemorized
                      ? r.maxScore
                      : r.totalDeductions !== null && r.totalDeductions !== undefined
                      ? r.totalDeductions
                      : '-'
                  )}</td>
              <td rowspan="${spanCount}" style="padding:4px 3px;text-align:center;vertical-align:middle;background:${
                    r.isUnmemorized ? '#FFE4E6' : '#FEF3C7'
                  };color:${
                    r.isUnmemorized ? '#9F1239' : '#78350F'
                  };font-weight:900;${mergedCellStyle}font-size:10.5px;">${escapeHtml(
                    r.isUnmemorized
                      ? 'غير حافظ (0)'
                      : r.averageScore !== null && r.averageScore !== undefined
                      ? r.averageScore
                      : 'لم يقيم'
                  )}</td>
              <td rowspan="${spanCount}" style="padding:4px 2px;text-align:center;vertical-align:middle;background:${summaryBg};color:#065F46;font-weight:900;${mergedCellStyle}font-size:10px;"><span dir="ltr" style="display:inline-block;unicode-bidi:isolate;">${escapeHtml(
                    r.percentage !== null &&
                      r.percentage !== undefined &&
                      !r.isUnmemorized
                      ? `${r.percentage}%`
                      : '-'
                  )}</span></td>
              <td rowspan="${spanCount}" style="padding:4px 3px;text-align:center;vertical-align:middle;background:${gradeBg};color:${gradeFg};font-weight:900;border-left:none;border-bottom:2px solid #0F172A;box-sizing:border-box;overflow:hidden;word-wrap:break-word;font-size:9.5px;">${escapeHtml(
                    gradeLabel
                  )}</td>
            `
                : ''
            }
          </tr>
        `;
      });
    });
  }

  return `
    <div class="pdf-landscape-sheet" style="width:1680px;min-height:1140px;background:#FFFFFF;padding:14px 22px;box-sizing:border-box;direction:rtl;font-family:'Tajawal','Cairo',sans-serif;display:flex;flex-direction:column;justify-content:space-between;page-break-after:always;break-after:page;">
      <div>
        <!-- الترويسة الرسمية بالشعارات الثلاثة (محافظة الظاهرة • المسابقة • وزارة الأوقاف) -->
        ${crestBannerHtml}

        <!-- شريط معلومات المسابقة والموسم ورقم الصفحة -->
        <div style="display:flex;align-items:center;justify-content:space-between;background:#09152C;color:#FFFFFF;padding:5px 14px;margin-bottom:6px;border-bottom:2px solid #D97706;">
          <div style="display:flex;align-items:center;gap:10px;">
            <span style="font-size:12.5px;font-weight:900;color:#FDE68A;">${escapeHtml(compName)}</span>
            ${
              seasonText
                ? `<span style="font-size:10.5px;font-weight:800;color:#FEF3C7;background:rgba(212,175,55,0.18);padding:2px 10px;border-radius:6px;border:1px solid rgba(212,175,55,0.55);">${escapeHtml(seasonText)}</span>`
                : ''
            }
          </div>
          <div style="font-size:11px;font-weight:800;color:#E2E8F0;">
            قسم: ${escapeHtml(sectionTitle)} — (صفحة ${pageNumberInSection} من ${totalPagesInSection})
          </div>
        </div>

        <!-- الشريط العلوي المطابق لورقة الإكسل (Title Banner + Subtitle Banner) -->
        <div style="background:${palette.bannerBg};color:${palette.bannerText};padding:9px 14px;text-align:center;font-size:15px;font-weight:900;border:2px solid #0F172A;border-bottom:none;border-radius:10px 10px 0 0;">
          ${escapeHtml(sectionTitle)}
        </div>
        <div style="background:${palette.subBannerBg};color:${palette.subBannerText};padding:6px 14px;text-align:center;font-size:11.5px;font-weight:800;border:2px solid #0F172A;border-bottom:none;">
          ${escapeHtml(sectionSubtitle)}
        </div>

        <!-- الجدول الشامل المدمج المطابق للإكسل -->
        <table style="width:1636px;border-collapse:separate;border-spacing:0;table-layout:fixed;direction:rtl;border:2px solid #0F172A;box-sizing:border-box;">
          ${colgroupHtml}
          <thead>
            <tr>
              <th colspan="13" style="padding:6px 8px;text-align:center;background:${palette.studentHeaderBg};color:#FDE68A;font-size:11px;font-weight:900;border-left:2px solid #F59E0B;border-bottom:1px solid #334155;box-sizing:border-box;">
                أولاً: بيانات المتسابق الأساسية والمستوى (خلايا مدمجة لكل متسابق)
              </th>
              <th colspan="${5 + maxSegments}" style="padding:6px 8px;text-align:center;background:${palette.evalHeaderBg};color:#FFFFFF;font-size:11px;font-weight:900;border-left:2px solid #F59E0B;border-bottom:1px solid #334155;box-sizing:border-box;">
                ثانياً: بيانات التقييم التفصيلية لكل مقيم (خلايا مقسمة — كل مقيم في صف مستقل)
              </th>
              <th colspan="${8 + maxSegments}" style="padding:6px 8px;text-align:center;background:${palette.summaryHeaderBg};color:#FEF3C7;font-size:11px;font-weight:900;border-left:none;border-bottom:1px solid #334155;box-sizing:border-box;">
                ثالثاً: خلاصة المتوسطات والدرجة النهائية المعتمدة (خلايا مدمجة لكل متسابق)
              </th>
            </tr>
            <tr style="background:#1E293B;color:#FFFFFF;font-weight:900;font-size:9.5px;line-height:1.25;">
              <th style="padding:5px 2px;text-align:center;background:#1E293B;border-left:1px solid #475569;border-bottom:2px solid #0F172A;box-sizing:border-box;">م</th>
              <th style="padding:5px 2px;text-align:center;background:#1E293B;border-left:1px solid #475569;border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:9px;">المركز بالمستوى</th>
              <th style="padding:5px 2px;text-align:center;background:#1E293B;border-left:1px solid #475569;border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:9px;">الترتيب العام</th>
              <th style="padding:5px 2px;text-align:center;background:#1E293B;border-left:1px solid #475569;border-bottom:2px solid #0F172A;box-sizing:border-box;">رقم الطلب</th>
              <th style="padding:5px 5px;text-align:right;background:#1E293B;border-left:1px solid #475569;border-bottom:2px solid #0F172A;box-sizing:border-box;">الاسم الكامل</th>
              <th style="padding:5px 2px;text-align:center;background:#1E293B;border-left:1px solid #475569;border-bottom:2px solid #0F172A;box-sizing:border-box;">الرقم المدني</th>
              <th style="padding:5px 2px;text-align:center;background:#1E293B;border-left:1px solid #475569;border-bottom:2px solid #0F172A;box-sizing:border-box;">رقم الهاتف</th>
              <th style="padding:5px 2px;text-align:center;background:#1E293B;border-left:1px solid #475569;border-bottom:2px solid #0F172A;box-sizing:border-box;">الجنس</th>
              <th style="padding:5px 2px;text-align:center;background:#1E293B;border-left:1px solid #475569;border-bottom:2px solid #0F172A;box-sizing:border-box;">الولاية</th>
              <th style="padding:5px 4px;text-align:right;background:#1E293B;border-left:1px solid #475569;border-bottom:2px solid #0F172A;box-sizing:border-box;">مستوى المشاركة</th>
              <th style="padding:5px 4px;text-align:right;background:#1E293B;border-left:1px solid #475569;border-bottom:2px solid #0F172A;box-sizing:border-box;">المقرر / الأجزاء</th>
              <th style="padding:5px 2px;text-align:center;background:#1E293B;border-left:1px solid #475569;border-bottom:2px solid #0F172A;box-sizing:border-box;">تاريخ التسجيل</th>
              <th style="padding:5px 2px;text-align:center;background:#1E293B;border-left:2px solid #F59E0B;border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:9px;">الدرجة العظمى</th>

              <th style="padding:5px 4px;text-align:right;background:#1D4ED8;color:#FEF08A;border-left:1px solid #93C5FD;border-bottom:2px solid #0F172A;box-sizing:border-box;">المقيم المعتمد</th>
              <th style="padding:5px 2px;text-align:center;background:#1D4ED8;border-left:1px solid #93C5FD;border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:9px;">تاريخ التقييم</th>
              ${evalSegHeadersHtml}
              <th style="padding:5px 2px;text-align:center;background:#1D4ED8;border-left:1px solid #93C5FD;border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:9px;">خصم المقيم</th>
              <th style="padding:5px 2px;text-align:center;background:#1E3A8A;color:#FEF08A;border-left:1px solid #93C5FD;border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:9px;">درجة المقيم</th>
              <th style="padding:5px 4px;text-align:right;background:#1D4ED8;border-left:2px solid #F59E0B;border-bottom:2px solid #0F172A;box-sizing:border-box;">ملاحظات المقيم</th>

              ${avgSegHeadersHtml}
              <th style="padding:5px 2px;text-align:center;background:#047857;border-left:1px solid #6EE7B7;border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:9px;">عدد المقيمين</th>
              <th style="padding:5px 2px;text-align:center;background:#047857;border-left:1px solid #6EE7B7;border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:9px;">أعلى تقييم</th>
              <th style="padding:5px 2px;text-align:center;background:#047857;border-left:1px solid #6EE7B7;border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:9px;">أدنى تقييم</th>
              <th style="padding:5px 2px;text-align:center;background:#047857;border-left:1px solid #6EE7B7;border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:9px;">الفارق</th>
              <th style="padding:5px 2px;text-align:center;background:#047857;border-left:1px solid #6EE7B7;border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:9px;">متوسط الخصم</th>
              <th style="padding:5px 2px;text-align:center;background:#065F46;color:#FDE68A;border-left:1px solid #6EE7B7;border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:9px;">الدرجة النهائية المعتمدة</th>
              <th style="padding:5px 2px;text-align:center;background:#047857;border-left:1px solid #6EE7B7;border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:9px;">النسبة المئوية</th>
              <th style="padding:5px 2px;text-align:center;background:#047857;border-left:none;border-bottom:2px solid #0F172A;box-sizing:border-box;font-size:9.5px;">التقدير العام</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>

      <!-- تذييل الصفحة والتوقيعات الرسمية في نهاية القسم -->
      <div style="margin-top:10px;">
        ${
          isLastPageOfSection
            ? `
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
        `
            : ''
        }
        <div style="display:flex;align-items:center;justify-content:space-between;font-size:10px;font-weight:800;color:#64748B;padding-top:4px;border-top:1px solid #E2E8F0;">
          <span>${escapeHtml(compName)} — ${escapeHtml(sectionTitle)}</span>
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
  crestBannerHtml: string;
}): string {
  const { comp, summaryRows, globalPageNumber, crestBannerHtml } = params;

  const rowsHtml = summaryRows
    .map((row, idx) => {
      const isEven = idx % 2 === 0;
      const bg = isEven ? '#FFFFFF' : '#F8FAFC';
      return `
        <tr>
          <td style="padding:7px 10px;text-align:right;background:#EEF2FF;color:#312E81;font-weight:900;border-left:1px solid #CBD5E1;border-bottom:1px solid #CBD5E1;box-sizing:border-box;font-size:11.5px;">${escapeHtml(row['التصنيف الإحصائي'])}</td>
          <td style="padding:7px 10px;text-align:right;background:${bg};color:#0F172A;font-weight:900;border-left:1px solid #CBD5E1;border-bottom:1px solid #CBD5E1;box-sizing:border-box;font-size:11.5px;">${escapeHtml(row['الفئة'])}</td>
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
    <div class="pdf-landscape-sheet" style="width:1680px;min-height:1140px;background:#FFFFFF;padding:14px 22px;box-sizing:border-box;direction:rtl;font-family:'Tajawal','Cairo',sans-serif;display:flex;flex-direction:column;justify-content:space-between;page-break-after:always;break-after:page;">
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

        <table style="width:1636px;border-collapse:separate;border-spacing:0;table-layout:fixed;direction:rtl;border:2px solid #0F172A;box-sizing:border-box;">
          <colgroup>
            <col style="width:280px;" />
            <col style="width:392px;" />
            <col style="width:192px;" />
            <col style="width:210px;" />
            <col style="width:176px;" />
            <col style="width:192px;" />
            <col style="width:190px;" />
          </colgroup>
          <thead>
            <tr style="background:#6D28D9;color:#FFFFFF;font-weight:900;font-size:12px;">
              <th style="padding:8px 10px;text-align:right;border-left:1px solid #CBD5E1;border-bottom:2px solid #0F172A;box-sizing:border-box;">التصنيف الإحصائي</th>
              <th style="padding:8px 10px;text-align:right;border-left:1px solid #CBD5E1;border-bottom:2px solid #0F172A;box-sizing:border-box;">الفئة</th>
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
 * - كل مستوى من مستويات المسابقة في صفحات أفقية خاصة به (مع ترويسة الجدول في كل صفحة وعدم انقطاع أي متسابق).
 * - يليه قسم الجدول الشامل المدمج العام (جميع المستويات) في صفحات أفقية خاصة به.
 * - يليه قسم الإحصائيات التفصيلية للمستويات والولايات والجنس في صفحة أفقية خاصة به.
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
    wilayatOptions,
    genderOptions,
    getEvaluatorName,
    formatJuzsDisplay,
  } = options;

  const crestDataUrls: OfficialCrestDataUrls = await getOfficialCrestDataUrls();
  const landscapeCrestBannerHtml = buildOfficialCrestsBannerHtml({
    variant: 'landscape',
    crestDataUrls,
  });

  const pageHtmlList: string[] = [];
  let globalPageNumber = 1;

  // 1. أقسام المستويات (كل مستوى في صفحات أفقية خاصة به، بنفس ترتيب ورقات الإكسل مع احترام الترتيب وعدد الأوائل)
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

  sectionsToRender.forEach(({ level: lvl, lvlIdx, levelResults }) => {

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

    const chunks = chunkResultsBySubRows(levelResults, 14);
    const maxSegsForLevel = Math.max(1, Number(lvl.segmentsCount || 3));
    const palette = LEVEL_PALETTES[lvlIdx % LEVEL_PALETTES.length];

    let runningIdx = 0;
    chunks.forEach((chunk, chunkIdx) => {
      pageHtmlList.push(
        buildMergedTablePageHtml({
          compName: comp.name,
          seasonText: comp.seasonText,
          sectionTitle,
          sectionSubtitle,
          pageResults: chunk,
          startIndex: runningIdx,
          maxSegments: maxSegsForLevel,
          palette,
          pageNumberInSection: chunkIdx + 1,
          totalPagesInSection: chunks.length,
          globalPageNumber: globalPageNumber++,
          isLastPageOfSection: chunkIdx === chunks.length - 1,
          crestBannerHtml: landscapeCrestBannerHtml,
          getEvaluatorName,
          formatJuzsDisplay,
        })
      );
      runningIdx += chunk.length;
    });
  });

  // 2. قسم الجدول الشامل المدمج العام (جميع المستويات معاً) في صفحات أفقية خاصة به
  const maxSegsOverall = Math.max(
    1,
    ...(comp.levels || []).map(l => Number(l.segmentsCount || 3)),
    ...filteredResults.map((r: any) => Number(r.segmentsCount || 3))
  );
  const allChunks = chunkResultsBySubRows(filteredResults, 14);
  const overallTitle = `${comp.name} — الكشف الشامل المدمج العام (جميع المستويات)`;
  const overallSubtitle = `إجمالي المتسابقين بالكشف الشامل: ${filteredResults.length} | كل متسابق في سجل موحد (بيانات المتسابق مدمجة + تقييم كل مقيم في صف مستقل + المتوسطات والدرجة النهائية مدمجة)`;

  let overallRunningIdx = 0;
  allChunks.forEach((chunk, chunkIdx) => {
    pageHtmlList.push(
      buildMergedTablePageHtml({
        compName: comp.name,
        seasonText: comp.seasonText,
        sectionTitle: overallTitle,
        sectionSubtitle: overallSubtitle,
        pageResults: chunk,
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
        globalPageNumber: globalPageNumber++,
        isLastPageOfSection: chunkIdx === allChunks.length - 1,
        crestBannerHtml: landscapeCrestBannerHtml,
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
      crestBannerHtml: landscapeCrestBannerHtml,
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
      size: A4 landscape;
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
      width: 1680px !important;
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
      'landscape',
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
  host.style.width = '1680px';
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
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const pdfPageWidth = pdf.internal.pageSize.getWidth(); // 297mm
    const pdfPageHeight = pdf.internal.pageSize.getHeight(); // 210mm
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
          windowWidth: 1680,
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
              clonedHost.style.setProperty('width', '1680px', 'important');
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
          pdf.addPage('a4', 'landscape');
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
