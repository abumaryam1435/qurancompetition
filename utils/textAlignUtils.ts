export type ReportTextAlignMode = 'center_right' | 'center' | 'right';

export const DEFAULT_REPORT_TEXT_ALIGN: ReportTextAlignMode = 'center_right';

export interface ReportTextAlignOption {
  value: ReportTextAlignMode;
  label: string;
  shortLabel: string;
  description: string;
}

export const REPORT_TEXT_ALIGN_OPTIONS: ReportTextAlignOption[] = [
  {
    value: 'center_right',
    label: 'توسيط الكتلة + محاذاة يمين',
    shortLabel: 'وسط (يمين متوازي)',
    description: 'تتوسط النصوص العمود مع توحيد بداية كل اسم يميناً بخط متوازٍ',
  },
  {
    value: 'center',
    label: 'توسيط كل نص',
    shortLabel: 'توسيط كامل',
    description: 'كل اسم أو نص يتوسط العمود بشكل مستقل',
  },
  {
    value: 'right',
    label: 'بداية الخلية (يمين)',
    shortLabel: 'بداية الخلية',
    description: 'جميع النصوص والأسماء تبدأ من أول الخلية يميناً',
  },
];

let cachedMeasureCanvas: HTMLCanvasElement | null = null;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  try {
    if (!cachedMeasureCanvas) {
      cachedMeasureCanvas = document.createElement('canvas');
    }
    return cachedMeasureCanvas.getContext('2d');
  } catch {
    return null;
  }
}

export function measureTextBlockWidthPx(
  values: Array<string | number | null | undefined>,
  options?: {
    fontSizePx?: number;
    isBold?: boolean;
    maxWidthPx?: number;
    minWidthPx?: number;
    paddingPx?: number;
  }
): number {
  const {
    fontSizePx = 13,
    isBold = true,
    maxWidthPx = 560,
    minWidthPx = 0,
    paddingPx = 6,
  } = options || {};

  const ctx = getMeasureContext();
  if (ctx) {
    const weight = isBold ? '900' : '700';
    ctx.font = `${weight} ${fontSizePx}px 'Tajawal', 'Cairo', system-ui, sans-serif`;
  }

  let maxMeasured = 0;
  for (const raw of values) {
    if (raw === null || raw === undefined) continue;
    const text = String(raw).trim();
    if (!text || text === '-') continue;

    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      const trimmedLine = line.trim();
      if (!trimmedLine) continue;

      let w: number;
      if (ctx) {
        w = ctx.measureText(trimmedLine).width;
      } else {
        w = trimmedLine.length * fontSizePx * (isBold ? 0.58 : 0.54);
      }

      if (w > maxMeasured) {
        maxMeasured = w;
      }
    }
  }

  if (maxMeasured <= 0) return minWidthPx;
  const buffered = Math.ceil(maxMeasured * 1.04) + paddingPx;
  return Math.max(minWidthPx, Math.min(maxWidthPx, buffered));
}

export function getAlignedTextAlignCss(mode: ReportTextAlignMode): 'center' | 'right' {
  return mode === 'right' ? 'right' : 'center';
}

export function getExcelHorizontalAlign(mode: ReportTextAlignMode): 'center' | 'right' {
  return mode === 'center' ? 'center' : 'right';
}

export function renderAlignedTextHtml(
  innerHtml: string,
  mode: ReportTextAlignMode,
  blockWidthPx?: number
): string {
  if (mode === 'center_right' && blockWidthPx && blockWidthPx > 0) {
    return `<div dir="rtl" style="display:block;width:${Math.round(blockWidthPx)}px;max-width:100%;margin:0 auto;text-align:right;direction:rtl;">${innerHtml}</div>`;
  }
  return innerHtml;
}

const STORAGE_KEY = 'dhahirah_report_text_align_mode';

export function loadSavedReportTextAlignMode(): ReportTextAlignMode {
  if (typeof window === 'undefined') return DEFAULT_REPORT_TEXT_ALIGN;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'center_right' || raw === 'center' || raw === 'right') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_REPORT_TEXT_ALIGN;
}

export function saveReportTextAlignMode(mode: ReportTextAlignMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}
