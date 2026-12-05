import { Competition, CompetitionLiveShareConfig } from '../types';

const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

export const DEFAULT_DASHBOARD_MAX_VIEWERS = 5;

export function normalizeDashboardMaxViewers(raw?: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_DASHBOARD_MAX_VIEWERS;
  return Math.max(1, Math.min(20, Math.round(num)));
}

/**
 * توليد رمز سري عشوائي آمن وقصير ومناسب للروابط
 */
export function generateLiveShareToken(length: number = 12): string {
  const chars: string[] = [];
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    const bytes = new Uint8Array(length);
    window.crypto.getRandomValues(bytes);
    for (let i = 0; i < length; i++) {
      chars.push(TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length]);
    }
  } else {
    for (let i = 0; i < length; i++) {
      chars.push(TOKEN_ALPHABET[Math.floor(Math.random() * TOKEN_ALPHABET.length)]);
    }
  }
  return chars.join('');
}

function getBaseAppUrl(): string {
  if (typeof window === 'undefined') return '';
  const basePath =
    window.location.pathname && window.location.pathname !== '/index.html'
      ? window.location.pathname
      : '/';
  return `${window.location.origin}${basePath}`;
}

/**
 * إنشاء رابط لوحة المتابعة المباشرة (الداشبورد) لمدير الأوقاف وشاشات العرض
 * يعمل على جميع منصات الاستضافة الثابتة (Netlify / Vercel / GitHub Pages / غيرها).
 */
export function buildCompetitionLiveUrl(compId: string, token: string): string {
  const query = `?liveView=${encodeURIComponent(compId)}&token=${encodeURIComponent(token)}`;
  const base = getBaseAppUrl();
  return base ? `${base}${query}` : query;
}

export interface LiveViewUrlParams {
  competitionId: string;
  token: string;
}

function extractParamsFromLocation(): URLSearchParams[] {
  if (typeof window === 'undefined') return [];
  const results: URLSearchParams[] = [];
  try {
    results.push(new URLSearchParams(window.location.search));
    if (window.location.hash) {
      const hashBody = window.location.hash.replace(/^#\/?/, '');
      const hashQueryIdx = hashBody.indexOf('?');
      results.push(
        new URLSearchParams(hashQueryIdx >= 0 ? hashBody.slice(hashQueryIdx + 1) : hashBody)
      );
    }
  } catch {}
  return results;
}

/**
 * قراءة معاملات شاشة المتابعة المباشرة (الداشبورد) من عنوان URL
 */
export function parseLiveViewParamsFromLocation(): LiveViewUrlParams | null {
  for (const params of extractParamsFromLocation()) {
    const liveView = params.get('liveView')?.trim();
    const token = params.get('token')?.trim();
    if (liveView && token) {
      return { competitionId: liveView, token };
    }
  }
  return null;
}

/**
 * بناء رسالة واتساب رسمية جاهزة لإرسال رابط الداشبورد إلى مدير الأوقاف أو المسؤول الإداري
 */
export function buildWhatsAppShareUrl(
  compName: string,
  seasonText: string | undefined,
  liveUrl: string
): string {
  const lines = [
    'السلام عليكم ورحمة الله وبركاته،',
    `يسرّنا مشاركتكم رابط لوحة المتابعة المباشرة لسير لجان التحكيم والتقييم في:`,
    `*${compName}*`,
    ...(seasonText?.trim() ? [seasonText.trim()] : []),
    '',
    'يمكن فتح الرابط عبر الهاتف أو الحاسوب أو شاشة العرض الكبيرة للاطلاع المباشر على الإحصائيات والرسوم البيانية أولاً بأول:',
    liveUrl,
  ];
  return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
}

/**
 * ضمان وجود إعدادات رابط المتابعة المباشرة (الداشبورد) بشكل متكامل للمسابقة
 */
export function ensureLiveShareConfig(comp: Competition): CompetitionLiveShareConfig {
  const existing = comp.liveShare;
  const viewerToken =
    existing?.token && existing.token.trim().length >= 6
      ? existing.token.trim()
      : generateLiveShareToken(12);

  return {
    enabled: Boolean(existing?.enabled),
    token: viewerToken,
    showTopPerformers: Boolean(existing?.showTopPerformers),
    topPerformersCount:
      Number(existing?.topPerformersCount) > 0
        ? Number(existing?.topPerformersCount)
        : 3,
    maxViewers: normalizeDashboardMaxViewers(existing?.maxViewers),
    customSubtitle: existing?.customSubtitle || '',
    updatedAt: existing?.updatedAt || Date.now(),
  };
}

export interface AttendanceCertUrlParams {
  competitionId: string;
  certToken: string;
}

/**
 * إنشاء رابط عام قابل للمشاركة لتبويب طباعة شهادات الحضور للمتسابقين الذين تم تقييمهم
 */
export function buildCompetitionAttendanceCertUrl(
  compId: string,
  certToken: string
): string {
  const query = `?attendanceCert=${encodeURIComponent(compId)}&certToken=${encodeURIComponent(certToken)}`;
  const base = getBaseAppUrl();
  return base ? `${base}${query}` : query;
}

/**
 * قراءة معاملات رابط شهادات الحضور من عنوان URL
 */
export function parseAttendanceCertParamsFromLocation(): AttendanceCertUrlParams | null {
  for (const params of extractParamsFromLocation()) {
    const compId = params.get('attendanceCert')?.trim();
    const certToken = params.get('certToken')?.trim();
    if (compId && certToken) {
      return { competitionId: compId, certToken };
    }
  }
  return null;
}

/**
 * بناء رسالة واتساب جاهزة لإرسال رابط طباعة شهادات الحضور لأي شخص مخوّل
 */
export function buildAttendanceCertWhatsAppShareUrl(
  compName: string,
  seasonText: string | undefined,
  certUrl: string
): string {
  const lines = [
    'السلام عليكم ورحمة الله وبركاته،',
    'هذا رابط استخراج وطباعة شهادات حضور المتسابقين (لتقديمها لجهة العمل أو المدرسة) لمسابقة:',
    `*${compName}*`,
    ...(seasonText?.trim() ? [seasonText.trim()] : []),
    '',
    'يمكنكم عبر الرابط اختيار اسم المتسابق (ممن تم تقييمهم) وطباعة شهادة الحضور أو تحميلها بصيغة PDF مباشرة:',
    certUrl,
  ];
  return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
}
