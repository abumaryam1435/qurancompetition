import XLSXStyle from 'xlsx-js-style';

export interface StyledSheetTheme {
  bannerBg?: string;
  bannerFg?: string;
  headerBg?: string;
  headerFg?: string;
}

const LEVEL_THEMES: StyledSheetTheme[] = [
  { bannerBg: '064E3B', bannerFg: 'FFFFFF', headerBg: '047857', headerFg: 'FFFFFF' }, // Emerald
  { bannerBg: '1E3A8A', bannerFg: 'FFFFFF', headerBg: '1D4ED8', headerFg: 'FFFFFF' }, // Royal Blue
  { bannerBg: '4C1D95', bannerFg: 'FFFFFF', headerBg: '6D28D9', headerFg: 'FFFFFF' }, // Purple
  { bannerBg: '78350F', bannerFg: 'FFFFFF', headerBg: 'B45309', headerFg: 'FFFFFF' }, // Amber/Gold
  { bannerBg: '134E4A', bannerFg: 'FFFFFF', headerBg: '0F766E', headerFg: 'FFFFFF' }, // Teal
  { bannerBg: '831843', bannerFg: 'FFFFFF', headerBg: 'BE185D', headerFg: 'FFFFFF' }, // Rose/Burgundy
];

export function getLevelSheetTheme(index: number): StyledSheetTheme {
  return LEVEL_THEMES[index % LEVEL_THEMES.length];
}

export function sanitizeExcelSheetName(rawName: string, fallbackIndex: number): string {
  const cleaned = (rawName || `المستوى ${fallbackIndex}`)
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return `المستوى ${fallbackIndex}`;
  return cleaned.length > 31 ? cleaned.slice(0, 31).trim() : cleaned;
}

export function ensureUniqueSheetName(wb: any, desiredName: string, index: number): string {
  const base = sanitizeExcelSheetName(desiredName, index);
  const existing = new Set<string>(wb.SheetNames || []);
  if (!existing.has(base)) return base;

  for (let i = 2; i <= 99; i++) {
    const suffix = ` (${i})`;
    const candidate = base.slice(0, Math.max(1, 31 - suffix.length)).trim() + suffix;
    if (!existing.has(candidate)) return candidate;
  }
  return `ورقة_${index}_${Date.now().toString().slice(-4)}`.slice(0, 31);
}

const THIN_BORDER = {
  top: { style: 'thin', color: { rgb: 'CBD5E1' } },
  bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
  left: { style: 'thin', color: { rgb: 'CBD5E1' } },
  right: { style: 'thin', color: { rgb: 'CBD5E1' } },
};

const HEADER_BORDER = {
  top: { style: 'medium', color: { rgb: '0F172A' } },
  bottom: { style: 'medium', color: { rgb: '0F172A' } },
  left: { style: 'thin', color: { rgb: 'E2E8F0' } },
  right: { style: 'thin', color: { rgb: 'E2E8F0' } },
};

/**
 * إنشاء ورقة عمل إكسل منسقة بالكامل مع خلايا ملونة وحدود واضحة واتجاه RTL وعنوان علوي اختياري
 */
export function createStyledSheetFromRows(
  rows: Record<string, any>[],
  options: {
    titleBanner?: string;
    subtitleBanner?: string;
    colWidths?: number[];
    theme?: StyledSheetTheme;
  } = {}
) {
  const theme: Required<StyledSheetTheme> = {
    bannerBg: options.theme?.bannerBg || '064E3B',
    bannerFg: options.theme?.bannerFg || 'FFFFFF',
    headerBg: options.theme?.headerBg || '047857',
    headerFg: options.theme?.headerFg || 'FFFFFF',
  };

  const safeRows =
    rows.length > 0
      ? rows
      : [{ الملاحظة: 'لا توجد بيانات مسجلة في هذا القسم حالياً' }];

  const headers = Object.keys(safeRows[0]);
  const colCount = Math.max(1, headers.length);

  const aoa: any[][] = [];
  let headerRowIdx = 0;

  if (options.titleBanner) {
    const bannerRow = new Array(colCount).fill('');
    bannerRow[0] = options.titleBanner;
    aoa.push(bannerRow);
    headerRowIdx++;
  }

  if (options.subtitleBanner) {
    const subRow = new Array(colCount).fill('');
    subRow[0] = options.subtitleBanner;
    aoa.push(subRow);
    headerRowIdx++;
  }

  // صف العناوين
  aoa.push(headers);

  // صفوف البيانات
  for (const rowObj of safeRows) {
    aoa.push(headers.map(h => (rowObj[h] !== undefined && rowObj[h] !== null ? rowObj[h] : '')));
  }

  const ws = XLSXStyle.utils.aoa_to_sheet(aoa);
  (ws as any)['!views'] = [{ rightToLeft: true }];

  // دمج خلايا العنوان العلوي والفرعي
  const merges: any[] = [];
  let currentBannerRow = 0;
  if (options.titleBanner) {
    merges.push({
      s: { r: currentBannerRow, c: 0 },
      e: { r: currentBannerRow, c: colCount - 1 },
    });
    currentBannerRow++;
  }
  if (options.subtitleBanner) {
    merges.push({
      s: { r: currentBannerRow, c: 0 },
      e: { r: currentBannerRow, c: colCount - 1 },
    });
    currentBannerRow++;
  }
  if (merges.length > 0) {
    ws['!merges'] = merges;
  }

  // ضبط ارتفاع الصفوف
  const rowHeights: { hpt: number }[] = [];
  for (let r = 0; r < aoa.length; r++) {
    if (options.titleBanner && r === 0) {
      rowHeights.push({ hpt: 32 });
    } else if (options.subtitleBanner && r === (options.titleBanner ? 1 : 0)) {
      rowHeights.push({ hpt: 24 });
    } else if (r === headerRowIdx) {
      rowHeights.push({ hpt: 28 });
    } else {
      rowHeights.push({ hpt: 22 });
    }
  }
  ws['!rows'] = rowHeights;

  // ضبط عرض الأعمدة تلقائياً أو حسب المحدد
  ws['!cols'] = headers.map((h, cIdx) => {
    if (options.colWidths && options.colWidths[cIdx]) {
      return { wch: options.colWidths[cIdx] };
    }
    let maxLen = h.length + 5;
    for (let r = headerRowIdx + 1; r < aoa.length; r++) {
      const valStr = String(aoa[r][cIdx] ?? '');
      if (valStr.length + 4 > maxLen) {
        maxLen = Math.min(48, valStr.length + 4);
      }
    }
    return { wch: Math.max(12, maxLen) };
  });

  // تنسيق وتلوين الخلايا
  for (let r = 0; r < aoa.length; r++) {
    for (let c = 0; c < colCount; c++) {
      const cellRef = XLSXStyle.utils.encode_cell({ r, c });
      if (!ws[cellRef]) {
        ws[cellRef] = { t: 's', v: '' };
      }
      const cell = ws[cellRef];

      // 1. صف العنوان الرئيسي
      if (options.titleBanner && r === 0) {
        cell.s = {
          fill: { fgColor: { rgb: theme.bannerBg } },
          font: {
            name: 'Arial',
            sz: 13,
            bold: true,
            color: { rgb: theme.bannerFg },
          },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
          border: HEADER_BORDER,
        };
        continue;
      }

      // 2. صف العنوان الفرعي (الإحصائي)
      if (options.subtitleBanner && r === (options.titleBanner ? 1 : 0)) {
        cell.s = {
          fill: { fgColor: { rgb: 'FEF3C7' } },
          font: {
            name: 'Arial',
            sz: 10,
            bold: true,
            color: { rgb: '78350F' },
          },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
          border: THIN_BORDER,
        };
        continue;
      }

      // 3. صف رؤوس الأعمدة
      if (r === headerRowIdx) {
        cell.s = {
          fill: { fgColor: { rgb: theme.headerBg } },
          font: {
            name: 'Arial',
            sz: 11,
            bold: true,
            color: { rgb: theme.headerFg },
          },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
          border: HEADER_BORDER,
        };
        continue;
      }

      // 4. صفوف البيانات
      const dataRowIndex = r - (headerRowIdx + 1);
      const isEven = dataRowIndex % 2 === 0;
      const colName = headers[c] || '';
      const rawVal = cell.v;
      const strVal = String(rawVal ?? '').trim();

      let bgRgb = isEven ? 'FFFFFF' : 'F8FAFC';
      let fgRgb = '0F172A';
      let isBold = false;
      let hAlign: 'center' | 'right' | 'left' = 'center';

      // محاذاة يمين للنصوص الطويلة كالأسماء والمستويات والمقررات
      if (
        colName.includes('الاسم') ||
        colName.includes('المستوى') ||
        colName.includes('المقرر') ||
        colName.includes('الفئة') ||
        colName.includes('المقيمون') ||
        colName.includes('البند')
      ) {
        hAlign = 'right';
      }

      if (colName.includes('الاسم')) {
        isBold = true;
        fgRgb = '0F172A';
      }

      // تلوين عمود المركز والترتيب
      if (colName.includes('المركز') || colName.includes('الترتيب')) {
        isBold = true;
        if (rawVal === 1 || strVal === '1') {
          bgRgb = 'FEF08A'; // ذهبي للمركز الأول
          fgRgb = '713F12';
        } else if (rawVal === 2 || strVal === '2') {
          bgRgb = 'E2E8F0'; // فضي للمركز الثاني
          fgRgb = '1E293B';
        } else if (rawVal === 3 || strVal === '3') {
          bgRgb = 'FED7AA'; // برونزي للمركز الثالث
          fgRgb = '7C2D12';
        } else if (strVal.includes('غير حافظ')) {
          bgRgb = 'FFE4E6';
          fgRgb = '9F1239';
        }
      }

      // تلوين عمود المستوى أو التصنيف
      if (colName === 'مستوى المشاركة' || colName === 'اسم المستوى' || colName === 'التصنيف الإحصائي') {
        bgRgb = isEven ? 'EEF2FF' : 'E0E7FF';
        fgRgb = '312E81';
        isBold = true;
      }

      // تلوين عمود المقرر / الأجزاء
      if (colName.includes('المقرر')) {
        bgRgb = isEven ? 'F0FDF4' : 'DCFCE7';
        fgRgb = '065F46';
        isBold = true;
      }

      // تلوين حالة الحفظ
      if (colName === 'حالة الحفظ') {
        isBold = true;
        if (strVal === 'حافظ') {
          bgRgb = 'D1FAE5';
          fgRgb = '065F46';
        } else if (strVal.includes('غير حافظ')) {
          bgRgb = 'FFE4E6';
          fgRgb = '9F1239';
        } else {
          bgRgb = 'FEF3C7';
          fgRgb = '92400E';
        }
      }

      // تلوين أعمدة تقييمات المقيمين
      if (colName.startsWith('تقييم:')) {
        isBold = true;
        if (strVal.includes('غير حافظ')) {
          bgRgb = 'FFE4E6';
          fgRgb = '9F1239';
        } else if (strVal !== '-' && strVal !== '') {
          bgRgb = 'E0F2FE';
          fgRgb = '075985';
        } else {
          fgRgb = '94A3B8';
        }
      }

      // تلوين المتوسط والدرجة النهائية
      if (
        colName.includes('المتوسط') ||
        colName === 'متوسط الدرجات' ||
        colName === 'النسبة المئوية'
      ) {
        isBold = true;
        if (strVal.includes('غير حافظ')) {
          bgRgb = 'FFE4E6';
          fgRgb = '9F1239';
        } else if (strVal === 'لم يقيم' || strVal === '-') {
          bgRgb = 'FEF3C7';
          fgRgb = '92400E';
        } else {
          bgRgb = 'D1FAE5';
          fgRgb = '065F46';
        }
      }

      // تلوين إجمالي الخصم
      if (colName === 'إجمالي الخصم' && strVal !== '-' && Number(rawVal) > 0) {
        bgRgb = 'FFF1F2';
        fgRgb = 'BE123C';
        isBold = true;
      }

      // تلوين التقدير العام
      if (colName === 'التقدير العام') {
        isBold = true;
        if (strVal.includes('ممتاز')) {
          bgRgb = 'A7F3D0';
          fgRgb = '064E3B';
        } else if (strVal.includes('جيد جداً') || strVal.includes('جيد جدا')) {
          bgRgb = 'BFDBFE';
          fgRgb = '1E3A8A';
        } else if (strVal.includes('جيد')) {
          bgRgb = 'FDE68A';
          fgRgb = '78350F';
        } else if (strVal.includes('مقبول')) {
          bgRgb = 'FED7AA';
          fgRgb = '7C2D12';
        } else if (strVal.includes('غير حافظ') || strVal.includes('ضعيف') || strVal.includes('راسب')) {
          bgRgb = 'FECDD3';
          fgRgb = '881337';
        } else {
          bgRgb = 'F1F5F9';
          fgRgb = '475569';
        }
      }

      cell.s = {
        fill: { fgColor: { rgb: bgRgb } },
        font: {
          name: 'Arial',
          sz: 10,
          bold: isBold,
          color: { rgb: fgRgb },
        },
        alignment: { horizontal: hAlign, vertical: 'center', wrapText: true },
        border: THIN_BORDER,
      };
    }
  }

  return ws;
}

export function createStyledWorkbook() {
  const wb = XLSXStyle.utils.book_new();
  (wb as any).Workbook = { Views: [{ RTL: true }] };
  return wb;
}

export function appendStyledSheet(wb: any, ws: any, sheetName: string, index = 1) {
  const uniqueName = ensureUniqueSheetName(wb, sheetName, index);
  XLSXStyle.utils.book_append_sheet(wb, ws, uniqueName);
}

export function writeStyledWorkbookFile(wb: any, fileName: string) {
  XLSXStyle.writeFile(wb, fileName);
}

/**
 * إنشاء ورقة عمل إكسل للجدول الشامل المدمج:
 * - كل متسابق يمثل سجلاً واحداً:
 *   1. خلايا بيانات المتسابق الأساسية مدمجة عمودياً (rowSpan) بعدد المقيمين الذين قيموه.
 *   2. خلايا التقييم مقسمة أفقياً وعمودياً بحيث يكون كل مقيم في صف مستقل أمام نفس المتسابق (اسم المقيم، درجات المقاطع م1..مN، خصم المقيم، درجة المقيم، ملاحظاته).
 *   3. خلايا المتوسطات (متوسط كل مقطع، أعلى/أدنى تقييم، الفارق، متوسط الخصم، الدرجة النهائية المعتمدة، النسبة، التقدير) مدمجة عمودياً (rowSpan) لكل متسابق.
 */
export function createComprehensiveMergedSheet(
  results: any[],
  options: {
    compName: string;
    titleBanner?: string;
    subtitleBanner?: string;
    maxSegmentsCount?: number;
    visibleColumns?: string[];
    getEvaluatorName: (evaluatorId: number, fallbackName?: string) => string;
    formatJuzsDisplay: (raw?: string) => string;
  }
) {
  const maxSegments = Math.max(
    1,
    options.maxSegmentsCount || 3,
    ...results.map(r => Number(r.segmentsCount || 3))
  );

  const hasFilter = Array.isArray(options.visibleColumns);
  const visibleSet = new Set(
    hasFilter && options.visibleColumns!.length > 0
      ? options.visibleColumns!
      : [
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
        ]
  );
  const isCol = (k: string) => visibleSet.has(k);

  const formatEvalDateForExcel = (ts?: number | string | null): string => {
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

  interface MergedColSpec {
    group: 'student' | 'eval' | 'summary';
    header: string;
    width: number;
    colKey: string;
    segIdx?: number;
  }

  const colSpecs: MergedColSpec[] = [];

  // المجموعة 1: بيانات المتسابق (مدمجة عمودياً لكل متسابق)
  const g1Defs: { key: string; header: string; width: number }[] = [
    { key: 'rankInLevel', header: 'المركز بالمستوى', width: 13 },
    { key: 'overallRank', header: 'الترتيب العام', width: 13 },
    { key: 'requestNumber', header: 'رقم الطلب', width: 14 },
    { key: 'name', header: 'الاسم الكامل', width: 30 },
    { key: 'civilId', header: 'الرقم المدني', width: 15 },
    { key: 'phone', header: 'رقم الهاتف', width: 15 },
    { key: 'gender', header: 'الجنس', width: 10 },
    { key: 'wilayat', header: 'الولاية', width: 16 },
    { key: 'level', header: 'مستوى المشاركة', width: 24 },
    { key: 'juzsOrSurahs', header: 'المقرر / الأجزاء', width: 26 },
    { key: 'registrationDate', header: 'تاريخ التسجيل', width: 18 },
    { key: 'maxScore', header: 'الدرجة العظمى', width: 12 },
  ];
  const activeG1 = g1Defs.filter(d => isCol(d.key));
  if (activeG1.length > 0) {
    colSpecs.push({ group: 'student', header: 'م', width: 6, colKey: 'serial' });
    activeG1.forEach(d => {
      colSpecs.push({ group: 'student', header: d.header, width: d.width, colKey: d.key });
    });
  }

  // المجموعة 2: بيانات التقييم التفصيلية لكل مقيم (خلايا مقسمة - كل مقيم في صف)
  const showEvalScoresGroup = isCol('evaluatorScores');
  const showEvalDateCol = isCol('evalDate');
  if (showEvalScoresGroup) {
    colSpecs.push({ group: 'eval', header: 'المقيم المعتمد', width: 24, colKey: 'evName' });
  }
  if (showEvalDateCol) {
    colSpecs.push({ group: 'eval', header: 'تاريخ التقييم', width: 15, colKey: 'evDate' });
  }
  if (showEvalScoresGroup) {
    for (let idx = 0; idx < maxSegments; idx++) {
      colSpecs.push({
        group: 'eval',
        header: `م${idx + 1} (المقيم)`,
        width: 12,
        colKey: 'evSeg',
        segIdx: idx,
      });
    }
    colSpecs.push({ group: 'eval', header: 'خصم المقيم', width: 13, colKey: 'evDeduction' });
    colSpecs.push({ group: 'eval', header: 'درجة المقيم', width: 14, colKey: 'evScore' });
    colSpecs.push({ group: 'eval', header: 'ملاحظات المقيم', width: 26, colKey: 'evNotes' });
  }

  // المجموعة 3: خلاصة المتوسطات والدرجة النهائية المعتمدة (مدمجة عمودياً لكل متسابق)
  if (isCol('segmentAverages')) {
    for (let idx = 0; idx < maxSegments; idx++) {
      colSpecs.push({
        group: 'summary',
        header: `متوسط م${idx + 1}`,
        width: 12,
        colKey: 'avgSeg',
        segIdx: idx,
      });
    }
  }
  if (isCol('evaluatorsCount')) {
    colSpecs.push({ group: 'summary', header: 'عدد المقيمين', width: 12, colKey: 'evaluatorsCount' });
  }
  if (isCol('evaluatorsCount') || isCol('evaluatorScores')) {
    colSpecs.push({ group: 'summary', header: 'أعلى تقييم', width: 12, colKey: 'highestEvalScore' });
    colSpecs.push({ group: 'summary', header: 'أدنى تقييم', width: 12, colKey: 'lowestEvalScore' });
    colSpecs.push({ group: 'summary', header: 'فارق التقييمين', width: 12, colKey: 'evalSpread' });
  }
  if (isCol('deductions')) {
    colSpecs.push({ group: 'summary', header: 'متوسط الخصم', width: 14, colKey: 'totalDeductions' });
  }
  if (isCol('averageScore')) {
    colSpecs.push({
      group: 'summary',
      header: 'الدرجة النهائية المعتمدة',
      width: 20,
      colKey: 'averageScore',
    });
  }
  if (isCol('percentage')) {
    colSpecs.push({ group: 'summary', header: 'النسبة المئوية', width: 14, colKey: 'percentage' });
  }
  if (isCol('grade')) {
    colSpecs.push({ group: 'summary', header: 'التقدير العام', width: 22, colKey: 'grade' });
  }

  if (colSpecs.length === 0) {
    colSpecs.push({ group: 'student', header: 'الاسم الكامل', width: 30, colKey: 'name' });
  }

  const allHeaders = colSpecs.map(c => c.header);
  const colCount = colSpecs.length;

  const studentIndices = colSpecs
    .map((c, i) => (c.group === 'student' ? i : -1))
    .filter(i => i >= 0);
  const evalIndices = colSpecs
    .map((c, i) => (c.group === 'eval' ? i : -1))
    .filter(i => i >= 0);
  const summaryIndices = colSpecs
    .map((c, i) => (c.group === 'summary' ? i : -1))
    .filter(i => i >= 0);

  const studentColStart = studentIndices.length > 0 ? studentIndices[0] : -1;
  const studentColEnd = studentIndices.length > 0 ? studentIndices[studentIndices.length - 1] : -1;
  const evalColStart = evalIndices.length > 0 ? evalIndices[0] : -1;
  const evalColEnd = evalIndices.length > 0 ? evalIndices[evalIndices.length - 1] : -1;
  const summaryColStart = summaryIndices.length > 0 ? summaryIndices[0] : -1;
  const summaryColEnd = summaryIndices.length > 0 ? summaryIndices[summaryIndices.length - 1] : -1;

  const hasEvalGroup = evalIndices.length > 0;

  const aoa: any[][] = [];
  const merges: any[] = [];
  const rowHeights: { hpt: number }[] = [];

  // 1. صف العنوان الرئيسي
  const titleText =
    options.titleBanner ||
    `${options.compName} — الجدول الشامل المدمج لبيانات المتسابقين وتفاصيل تقييمات المقيمين والمتوسطات`;
  const titleRow = new Array(colCount).fill('');
  titleRow[0] = titleText;
  aoa.push(titleRow);
  merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: colCount - 1 } });
  rowHeights.push({ hpt: 34 });

  // 2. صف العنوان الفرعي
  const subText =
    options.subtitleBanner ||
    `إجمالي المتسابقين: ${results.length} | كل متسابق في سجل موحد (بيانات المتسابق مدمجة + تقييم كل مقيم في صف مستقل + المتوسطات والدرجة النهائية مدمجة)`;
  const subRow = new Array(colCount).fill('');
  subRow[0] = subText;
  aoa.push(subRow);
  merges.push({ s: { r: 1, c: 0 }, e: { r: 1, c: colCount - 1 } });
  rowHeights.push({ hpt: 24 });

  // 3. صف عناوين المجموعات الرئيسية
  const groupHeaderRowIdx = 2;
  const groupRow = new Array(colCount).fill('');
  if (studentColStart >= 0) {
    groupRow[studentColStart] = 'أولاً: بيانات المتسابق الأساسية والمستوى (خلايا مدمجة لكل متسابق)';
    if (studentColEnd > studentColStart) {
      merges.push({ s: { r: groupHeaderRowIdx, c: studentColStart }, e: { r: groupHeaderRowIdx, c: studentColEnd } });
    }
  }
  if (evalColStart >= 0) {
    groupRow[evalColStart] = 'ثانياً: بيانات التقييم التفصيلية لكل مقيم (خلايا مقسمة — كل مقيم في صف مستقل)';
    if (evalColEnd > evalColStart) {
      merges.push({ s: { r: groupHeaderRowIdx, c: evalColStart }, e: { r: groupHeaderRowIdx, c: evalColEnd } });
    }
  }
  if (summaryColStart >= 0) {
    groupRow[summaryColStart] = 'ثالثاً: خلاصة المتوسطات والدرجة النهائية المعتمدة (خلايا مدمجة لكل متسابق)';
    if (summaryColEnd > summaryColStart) {
      merges.push({ s: { r: groupHeaderRowIdx, c: summaryColStart }, e: { r: groupHeaderRowIdx, c: summaryColEnd } });
    }
  }
  aoa.push(groupRow);
  rowHeights.push({ hpt: 26 });

  // 4. صف عناوين الأعمدة الفرعية
  const subHeaderRowIdx = 3;
  aoa.push(allHeaders);
  rowHeights.push({ hpt: 28 });

  interface StudentRowBlockMeta {
    startRow: number;
    endRow: number;
    studentIndex: number;
    isTop3: boolean;
    isUnmemorized: boolean;
    hasEvaluations: boolean;
  }
  const studentBlocks: StudentRowBlockMeta[] = [];

  if (results.length === 0) {
    const emptyRow = new Array(colCount).fill('-');
    emptyRow[0] = 'لا يوجد متسابقون مطابقون للتصفية الحالية';
    if (colCount > 1) {
      merges.push({ s: { r: aoa.length, c: 0 }, e: { r: aoa.length, c: colCount - 1 } });
    }
    aoa.push(emptyRow);
    rowHeights.push({ hpt: 26 });
  } else {
    results.forEach((r, sIdx) => {
      const evals = hasEvalGroup && Array.isArray(r.evaluations) ? r.evaluations : [];
      const spanCount = hasEvalGroup ? Math.max(1, evals.length) : 1;
      const startRow = aoa.length;
      const endRow = startRow + spanCount - 1;

      const getStudentOrSummaryVal = (spec: MergedColSpec): any => {
        switch (spec.colKey) {
          case 'serial':
            return sIdx + 1;
          case 'rankInLevel':
            return r.isUnmemorized
              ? 'غير حافظ'
              : r.rankInLevel !== null
              ? r.rankInLevel
              : '-';
          case 'overallRank':
            return r.isUnmemorized
              ? 'غير حافظ'
              : r.overallRank !== null
              ? r.overallRank
              : '-';
          case 'requestNumber':
            return r.participant?.requestNumber || '-';
          case 'name':
            return r.participant?.name || '-';
          case 'civilId':
            return r.participant?.civilId || '-';
          case 'phone':
            return r.participant?.phone || '-';
          case 'gender':
            return r.participant?.gender || '-';
          case 'wilayat':
            return r.participant?.wilayat || '-';
          case 'level':
            return r.level?.name || '-';
          case 'juzsOrSurahs':
            return options.formatJuzsDisplay(
              r.participant?.juzsOrSurahs || r.level?.juzsOrSurahs || ''
            );
          case 'registrationDate':
            return r.participant?.registrationDate || '-';
          case 'maxScore':
            return r.maxScore ?? 100;
          case 'avgSeg': {
            const segIdx = spec.segIdx ?? 0;
            if (segIdx >= (r.segmentsCount || maxSegments)) return '—';
            if (r.isUnmemorized) return 0;
            const val = r.segmentAverages?.[segIdx];
            return val !== null && val !== undefined ? val : '-';
          }
          case 'evaluatorsCount':
            return r.evaluationsCount ?? 0;
          case 'highestEvalScore':
            return r.highestEvalScore !== null && r.highestEvalScore !== undefined
              ? r.highestEvalScore
              : '-';
          case 'lowestEvalScore':
            return r.lowestEvalScore !== null && r.lowestEvalScore !== undefined
              ? r.lowestEvalScore
              : '-';
          case 'evalSpread':
            return r.evaluationsCount > 1 ? r.evalSpread : '-';
          case 'totalDeductions':
            return r.isUnmemorized
              ? r.maxScore
              : r.totalDeductions !== null && r.totalDeductions !== undefined
              ? r.totalDeductions
              : '-';
          case 'averageScore':
            return r.isUnmemorized
              ? 'غير حافظ (0)'
              : r.averageScore !== null && r.averageScore !== undefined
              ? r.averageScore
              : 'لم يقيم';
          case 'percentage':
            return r.percentage !== null && r.percentage !== undefined && !r.isUnmemorized
              ? `${r.percentage}%`
              : '-';
          case 'grade':
            return r.gradeInfo?.label || '-';
          default:
            return '-';
        }
      };

      const getEvalCellVal = (spec: MergedColSpec, ev: any): any => {
        if (!ev) {
          if (spec.colKey === 'evName') return 'بانتظار التقييم';
          if (spec.colKey === 'evScore') return 'لم يقيم';
          return '-';
        }
        const evScore = ev.isUnmemorized ? 0 : Number(ev.totalScore ?? 0);
        const evDeduction = ev.isUnmemorized
          ? r.maxScore
          : Math.max(0, Number(((r.maxScore || 100) - evScore).toFixed(2)));
        switch (spec.colKey) {
          case 'evName':
            return options.getEvaluatorName(ev.evaluatorId, ev.evaluatorName);
          case 'evDate':
            return formatEvalDateForExcel(ev.timestamp);
          case 'evSeg': {
            const segIdx = spec.segIdx ?? 0;
            if (segIdx >= (r.segmentsCount || maxSegments)) return '—';
            if (ev.isUnmemorized) return '0 (غير حافظ)';
            const foundSeg = (ev.segments || []).find(
              (s: any, i: number) => Number(s.segmentNumber || i + 1) === segIdx + 1
            );
            if (!foundSeg) return '-';
            return foundSeg.isUnmemorized ? 0 : Number(foundSeg.score ?? 0);
          }
          case 'evDeduction':
            return evDeduction;
          case 'evScore':
            return ev.isUnmemorized ? 'غير حافظ (0)' : evScore;
          case 'evNotes':
            return ev.notes ? String(ev.notes).trim() : '-';
          default:
            return '-';
        }
      };

      for (let k = 0; k < spanCount; k++) {
        const ev = evals[k];
        const rowCells = colSpecs.map(spec => {
          if (spec.group === 'eval') {
            return getEvalCellVal(spec, ev);
          }
          return k === 0 ? getStudentOrSummaryVal(spec) : '';
        });
        aoa.push(rowCells);
        rowHeights.push({ hpt: 24 });
      }

      if (spanCount > 1) {
        studentIndices.forEach(c => {
          merges.push({ s: { r: startRow, c }, e: { r: endRow, c } });
        });
        summaryIndices.forEach(c => {
          merges.push({ s: { r: startRow, c }, e: { r: endRow, c } });
        });
      }

      studentBlocks.push({
        startRow,
        endRow,
        studentIndex: sIdx,
        isTop3: r.rankInLevel !== null && r.rankInLevel <= 3 && !r.isUnmemorized,
        isUnmemorized: Boolean(r.isUnmemorized),
        hasEvaluations: evals.length > 0,
      });
    });
  }

  const ws = XLSXStyle.utils.aoa_to_sheet(aoa);
  (ws as any)['!views'] = [{ rightToLeft: true }];
  ws['!merges'] = merges;
  ws['!rows'] = rowHeights;

  ws['!cols'] = colSpecs.map(spec => ({ wch: spec.width }));

  const rowToBlockMap = new Map<number, StudentRowBlockMeta>();
  studentBlocks.forEach(b => {
    for (let r = b.startRow; r <= b.endRow; r++) {
      rowToBlockMap.set(r, b);
    }
  });

  for (let r = 0; r < aoa.length; r++) {
    for (let c = 0; c < colCount; c++) {
      const cellRef = XLSXStyle.utils.encode_cell({ r, c });
      if (!ws[cellRef]) {
        ws[cellRef] = { t: 's', v: '' };
      }
      const cell = ws[cellRef];
      const spec = colSpecs[c];

      if (r === 0) {
        cell.s = {
          fill: { fgColor: { rgb: '09152C' } },
          font: { name: 'Arial', sz: 13, bold: true, color: { rgb: 'FDE68A' } },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
          border: HEADER_BORDER,
        };
        continue;
      }

      if (r === 1) {
        cell.s = {
          fill: { fgColor: { rgb: 'FEF3C7' } },
          font: { name: 'Arial', sz: 10, bold: true, color: { rgb: '78350F' } },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
          border: THIN_BORDER,
        };
        continue;
      }

      if (r === groupHeaderRowIdx) {
        const groupBg =
          spec.group === 'student'
            ? '0F172A'
            : spec.group === 'eval'
            ? '1E3A8A'
            : '064E3B';
        cell.s = {
          fill: { fgColor: { rgb: groupBg } },
          font: { name: 'Arial', sz: 11, bold: true, color: { rgb: 'FFFFFF' } },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
          border: HEADER_BORDER,
        };
        continue;
      }

      if (r === subHeaderRowIdx) {
        const subHeaderBg =
          spec.group === 'student'
            ? '1E293B'
            : spec.group === 'eval'
            ? '1D4ED8'
            : '047857';
        cell.s = {
          fill: { fgColor: { rgb: subHeaderBg } },
          font: { name: 'Arial', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
          border: HEADER_BORDER,
        };
        continue;
      }

      const block = rowToBlockMap.get(r);
      const isStudentEven = block ? block.studentIndex % 2 === 0 : r % 2 === 0;
      const evalSubRowIdx = block ? r - block.startRow : 0;
      const isBlockTop = block ? r === block.startRow : true;
      const isBlockBottom = block ? r === block.endRow : true;

      const colName = spec.header;
      const masterRow = block ? block.startRow : r;
      const effectiveVal =
        spec.group !== 'eval' ? aoa[masterRow]?.[c] : cell.v;
      const strVal = String(effectiveVal ?? '').trim();

      let bgRgb = isStudentEven ? 'FFFFFF' : 'F8FAFC';
      let fgRgb = '0F172A';
      let isBold = false;
      let hAlign: 'center' | 'right' | 'left' = 'center';

      if (spec.group === 'student') {
        if (block?.isUnmemorized) {
          bgRgb = 'FFF1F2';
        } else if (block?.isTop3) {
          bgRgb = 'FFFBEB';
        }
        if (
          spec.colKey === 'name' ||
          spec.colKey === 'level' ||
          spec.colKey === 'juzsOrSurahs'
        ) {
          hAlign = 'right';
          isBold = true;
        }
        if (spec.colKey === 'rankInLevel' || spec.colKey === 'overallRank') {
          isBold = true;
          if (effectiveVal === 1 || strVal === '1') {
            bgRgb = 'FEF08A';
            fgRgb = '713F12';
          } else if (effectiveVal === 2 || strVal === '2') {
            bgRgb = 'E2E8F0';
            fgRgb = '1E293B';
          } else if (effectiveVal === 3 || strVal === '3') {
            bgRgb = 'FED7AA';
            fgRgb = '7C2D12';
          }
        }
      } else if (spec.group === 'eval') {
        bgRgb = evalSubRowIdx % 2 === 0 ? 'EFF6FF' : 'DBEAFE';
        fgRgb = '1E3A8A';
        if (spec.colKey === 'evName' || spec.colKey === 'evNotes') {
          hAlign = 'right';
          isBold = spec.colKey === 'evName';
        }
        if (spec.colKey === 'evScore') {
          isBold = true;
          bgRgb = evalSubRowIdx % 2 === 0 ? 'E0F2FE' : 'BAE6FD';
          fgRgb = '0C4A6E';
        }
        if (spec.colKey === 'evDeduction' && strVal !== '-' && Number(effectiveVal) > 0) {
          fgRgb = 'BE123C';
          isBold = true;
        }
      } else {
        bgRgb = isStudentEven ? 'F0FDF4' : 'DCFCE7';
        fgRgb = '065F46';
        isBold = true;
        if (spec.colKey === 'averageScore') {
          bgRgb = block?.isUnmemorized ? 'FFE4E6' : 'FEF3C7';
          fgRgb = block?.isUnmemorized ? '9F1239' : '78350F';
        } else if (spec.colKey === 'totalDeductions' && strVal !== '-' && Number(effectiveVal) > 0) {
          bgRgb = 'FFF1F2';
          fgRgb = 'BE123C';
        } else if (spec.colKey === 'grade') {
          if (strVal.includes('ممتاز')) {
            bgRgb = 'A7F3D0';
            fgRgb = '064E3B';
          } else if (strVal.includes('جيد جداً') || strVal.includes('جيد جدا')) {
            bgRgb = 'BFDBFE';
            fgRgb = '1E3A8A';
          } else if (strVal.includes('جيد')) {
            bgRgb = 'FDE68A';
            fgRgb = '78350F';
          } else if (strVal.includes('غير حافظ')) {
            bgRgb = 'FECDD3';
            fgRgb = '881337';
          }
        }
      }

      const cellBorder = {
        top: isBlockTop
          ? { style: 'medium', color: { rgb: '334155' } }
          : { style: 'thin', color: { rgb: '93C5FD' } },
        bottom: isBlockBottom
          ? { style: 'medium', color: { rgb: '0F172A' } }
          : { style: 'thin', color: { rgb: '93C5FD' } },
        left:
          c === studentColStart || c === evalColStart || c === summaryColStart
            ? { style: 'medium', color: { rgb: '334155' } }
            : { style: 'thin', color: { rgb: 'CBD5E1' } },
        right:
          c === studentColEnd || c === evalColEnd || c === summaryColEnd
            ? { style: 'medium', color: { rgb: '334155' } }
            : { style: 'thin', color: { rgb: 'CBD5E1' } },
      };

      cell.s = {
        fill: { fgColor: { rgb: bgRgb } },
        font: {
          name: 'Arial',
          sz: colName === 'الدرجة النهائية المعتمدة' ? 11 : 10,
          bold: isBold,
          color: { rgb: fgRgb },
        },
        alignment: { horizontal: hAlign, vertical: 'center', wrapText: true },
        border: cellBorder,
      };
    }
  }

  return ws;
}

