import React from 'react';
import { LogOut, Moon, Sun, WifiOff, Award, Users } from 'lucide-react';
import { Logo } from '../Logo';

const RIGHT_GOVERNORATE_LOGO_URL = '/dhahirah_gov_logo.png';
const CENTER_COMPETITION_LOGO_URL = '/dhahirah_comp_center.png';
const LEFT_AWQAF_LOGO_URL = '/awqaf_dark_transparent.png';
const LEFT_AWQAF_GOLD_LOGO_URL = '/awqaf_gold_transparent.png';

interface OfficialBannerCrestsBandProps {
  compactMobile?: boolean;
  compact?: boolean;
  variant?: 'default' | 'supervisor' | 'login';
  className?: string;
}

/**
 * شريط الترويسة الثلاثي الرسمي:
 * - أقصى اليمين: شعار محافظة الظاهرة
 * - الوسط: شعار واسم مسابقة محافظة الظاهرة للقرآن الكريم
 * - أقصى اليسار: شعار وزارة الأوقاف والشؤون الدينية - إدارة الأوقاف بمحافظة الظاهرة
 * - في الواجهة (login): خلفية شفافة بالكامل تندمج مع خلفية الواجهة الملكية الكحلية
 * - في صفحات المشرف والمقيم: تنسيق متوازن ومتجاوب لجميع الشاشات والوضعين النهاري والليلي
 */
export const OfficialBannerCrestsBand: React.FC<OfficialBannerCrestsBandProps> = ({
  compactMobile = false,
  compact = false,
  variant = 'default',
  className = '',
}) => {
  const isLogin = variant === 'login';
  const isSupervisor = variant === 'supervisor';

  if (isLogin) {
    return (
      <div
        dir="rtl"
        className={`relative w-full overflow-hidden bg-transparent ${className}`.trim()}
      >
        {/* توهج ذهبي ناعم وشفاف جداً يندمج مع خلفية الواجهة الكحلية بدون أي صندوق أبيض */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(243,215,125,0.14)_0%,rgba(255,255,255,0.03)_45%,transparent_80%)]"
        />

        <div className="relative z-10 w-full grid grid-cols-[minmax(0,1fr)_minmax(0,2.1fr)_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_minmax(0,1.85fr)_minmax(0,1fr)] items-center gap-2 sm:gap-3 px-3 sm:px-6 pt-3 pb-2.5 sm:pt-4 sm:pb-3">
          {/* أقصى اليمين: شعار محافظة الظاهرة */}
          <div className="flex items-center justify-start min-w-0">
            <img
              src={RIGHT_GOVERNORATE_LOGO_URL}
              alt="محافظة الظاهرة"
              referrerPolicy="no-referrer"
              crossOrigin="anonymous"
              className="max-h-[40px] sm:max-h-[54px] max-w-full w-auto h-auto object-contain select-none block [filter:brightness(1.28)_contrast(1.1)_drop-shadow(0_0_2.5px_rgba(255,255,255,0.92))_drop-shadow(0_0_8px_rgba(243,215,125,0.38))]"
            />
          </div>

          {/* الوسط: شعار واسم مسابقة محافظة الظاهرة للقرآن الكريم */}
          <div className="flex items-center justify-center min-w-0">
            <img
              src={CENTER_COMPETITION_LOGO_URL}
              alt="مسابقة محافظة الظاهرة للقرآن الكريم"
              referrerPolicy="no-referrer"
              crossOrigin="anonymous"
              className="max-h-[46px] sm:max-h-[62px] max-w-full w-auto h-auto object-contain select-none block mx-auto [filter:brightness(1.3)_contrast(1.08)_drop-shadow(0_0_2.5px_rgba(255,255,255,0.92))_drop-shadow(0_0_10px_rgba(243,215,125,0.42))]"
            />
          </div>

          {/* أقصى اليسار: شعار وزارة الأوقاف الذهبي الشفاف المتناسق مع الخلفية الكحلية */}
          <div className="flex items-center justify-end min-w-0">
            <img
              src={LEFT_AWQAF_GOLD_LOGO_URL}
              alt="وزارة الأوقاف والشؤون الدينية — إدارة الأوقاف والشؤون الدينية بمحافظة الظاهرة"
              referrerPolicy="no-referrer"
              crossOrigin="anonymous"
              className="max-h-[40px] sm:max-h-[54px] max-w-full w-auto h-auto object-contain select-none block drop-shadow-[0_1px_6px_rgba(0,0,0,0.5)]"
            />
          </div>
        </div>

        {/* فاصل ذهبي رفيع ومتدرج يفصل الترويسة بنعومة عن شعار التطبيق */}
        <div
          aria-hidden="true"
          className="h-px w-[88%] mx-auto bg-gradient-to-r from-transparent via-[#D4AF37]/55 to-transparent"
        />
      </div>
    );
  }

  const surfaceClasses = isSupervisor
    ? 'bg-gradient-to-b from-[#FAFDF9]/90 via-[#F4F8F4]/85 to-[#ECF3EE]/90 dark:from-[#0B172E]/95 dark:via-[#112346]/90 dark:to-[#0B172E]/95 backdrop-blur-md border-b border-[#D4AF37]/60'
    : 'bg-gradient-to-b from-[#FAFDF9]/95 via-[#F3F8F3]/90 to-[#EAF3EC]/95 dark:from-[#0B172E]/95 dark:via-[#112346]/90 dark:to-[#0B172E]/95 backdrop-blur-md border-b border-[#D4AF37]/60';

  const innerPaddingClasses = compact
    ? 'mx-auto px-2.5 sm:px-4 py-2 sm:py-2.5'
    : isSupervisor
    ? 'max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2 sm:py-3'
    : compactMobile
    ? 'max-w-7xl mx-auto px-2.5 sm:px-6 md:px-10 py-2 sm:py-3.5 md:py-4'
    : 'max-w-7xl mx-auto px-2.5 sm:px-6 md:px-10 py-2.5 sm:py-4 md:py-5';

  const gridClasses = compact
    ? 'grid-cols-[minmax(0,0.9fr)_minmax(0,1.75fr)_minmax(0,0.9fr)] gap-1.5 sm:gap-2.5'
    : 'grid-cols-[minmax(0,1fr)_minmax(0,2.05fr)_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)_minmax(0,1fr)] gap-2 sm:gap-4';

  const sideLogoSizeClasses = compact
    ? 'max-h-[40px] sm:max-h-[50px] max-w-full sm:max-w-[125px]'
    : isSupervisor
    ? 'max-h-[42px] sm:max-h-[60px] md:max-h-[70px] max-w-full sm:max-w-[165px]'
    : compactMobile
    ? 'max-h-[48px] sm:max-h-[76px] md:max-h-[88px] max-w-full sm:max-w-[180px]'
    : 'max-h-[54px] sm:max-h-[84px] md:max-h-[96px] max-w-full sm:max-w-[185px]';

  const leftAwqafSizeClasses = compact
    ? 'max-h-[40px] sm:max-h-[50px] max-w-full sm:max-w-[135px]'
    : isSupervisor
    ? 'max-h-[42px] sm:max-h-[60px] md:max-h-[70px] max-w-full sm:max-w-[190px]'
    : compactMobile
    ? 'max-h-[48px] sm:max-h-[76px] md:max-h-[88px] max-w-full sm:max-w-[205px]'
    : 'max-h-[54px] sm:max-h-[84px] md:max-h-[96px] max-w-full sm:max-w-[210px]';

  const centerLogoSizeClasses = compact
    ? 'max-h-[46px] sm:max-h-[58px] max-w-full sm:max-w-[270px]'
    : isSupervisor
    ? 'max-h-[48px] sm:max-h-[68px] md:max-h-[78px] max-w-full sm:max-w-[380px] md:max-w-[440px]'
    : compactMobile
    ? 'max-h-[54px] sm:max-h-[84px] md:max-h-[96px] max-w-full sm:max-w-[440px] md:max-w-[500px]'
    : 'max-h-[60px] sm:max-h-[92px] md:max-h-[104px] max-w-full sm:max-w-[460px] md:max-w-[520px]';

  return (
    <div
      dir="rtl"
      className={`relative w-full overflow-hidden ${surfaceClasses} ${className}`.trim()}
    >
      {/* خلفية هندسية إسلامية خفيفة متناسقة مع هوية التطبيق */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(45deg,rgba(15,35,71,0.035)_0px,rgba(15,35,71,0.035)_1px,transparent_1px,transparent_22px),repeating-linear-gradient(-45deg,rgba(15,35,71,0.035)_0px,rgba(15,35,71,0.035)_1px,transparent_1px,transparent_22px)] dark:bg-[radial-gradient(ellipse_at_center,rgba(243,215,125,0.1)_0%,transparent_72%)]"
      />

      {/* زخارف الزوايا الذهبية الرقيقة */}
      <svg
        aria-hidden="true"
        viewBox="0 0 36 36"
        className="pointer-events-none absolute top-1.5 right-1.5 sm:top-2 sm:right-3 w-4 h-4 sm:w-5 sm:h-5 text-[#B8860B]/40 dark:text-[#D4AF37]/45"
        fill="none"
      >
        <path
          d="M34 2H12C6.477 2 2 6.477 2 12v22"
          stroke="currentColor"
          strokeWidth="1.75"
        />
      </svg>
      <svg
        aria-hidden="true"
        viewBox="0 0 36 36"
        className="pointer-events-none absolute top-1.5 left-1.5 sm:top-2 sm:left-3 w-4 h-4 sm:w-5 sm:h-5 text-[#B8860B]/40 dark:text-[#D4AF37]/45 -scale-x-100"
        fill="none"
      >
        <path
          d="M34 2H12C6.477 2 2 6.477 2 12v22"
          stroke="currentColor"
          strokeWidth="1.75"
        />
      </svg>

      {/* توزيع الشعارات الثلاثة على صف واحد متوازن: يمين • وسط • يسار */}
      <div
        className={`relative z-10 w-full grid items-center ${innerPaddingClasses} ${gridClasses}`}
      >
        {/* أقصى اليمين: شعار محافظة الظاهرة */}
        <div className="flex items-center justify-start min-w-0">
          <img
            src={RIGHT_GOVERNORATE_LOGO_URL}
            alt="محافظة الظاهرة"
            referrerPolicy="no-referrer"
            crossOrigin="anonymous"
            className={`${sideLogoSizeClasses} w-auto h-auto object-contain select-none block dark:[filter:brightness(1.28)_contrast(1.1)_drop-shadow(0_0_2.5px_rgba(255,255,255,0.9))_drop-shadow(0_0_8px_rgba(243,215,125,0.35))]`}
          />
        </div>

        {/* الوسط: شعار واسم مسابقة محافظة الظاهرة للقرآن الكريم */}
        <div className="flex items-center justify-center min-w-0">
          <img
            src={CENTER_COMPETITION_LOGO_URL}
            alt="مسابقة محافظة الظاهرة للقرآن الكريم"
            referrerPolicy="no-referrer"
            crossOrigin="anonymous"
            className={`${centerLogoSizeClasses} w-auto h-auto object-contain select-none block mx-auto dark:[filter:brightness(1.28)_contrast(1.08)_drop-shadow(0_0_2.5px_rgba(255,255,255,0.9))_drop-shadow(0_0_10px_rgba(243,215,125,0.38))]`}
          />
        </div>

        {/* أقصى اليسار: شعار وزارة الأوقاف (داكن بالوضع النهاري، ذهبي بالوضع الليلي) */}
        <div className="flex items-center justify-end min-w-0">
          <img
            src={LEFT_AWQAF_LOGO_URL}
            alt="وزارة الأوقاف والشؤون الدينية — إدارة الأوقاف والشؤون الدينية بمحافظة الظاهرة"
            referrerPolicy="no-referrer"
            crossOrigin="anonymous"
            className={`${leftAwqafSizeClasses} w-auto h-auto object-contain select-none block dark:hidden`}
          />
          <img
            src={LEFT_AWQAF_GOLD_LOGO_URL}
            alt="وزارة الأوقاف والشؤون الدينية — إدارة الأوقاف والشؤون الدينية بمحافظة الظاهرة"
            referrerPolicy="no-referrer"
            crossOrigin="anonymous"
            className={`${leftAwqafSizeClasses} w-auto h-auto object-contain select-none hidden dark:block`}
          />
        </div>
      </div>
    </div>
  );
};

interface OfficialReportMastheadProps {
  compName: string;
  seasonText?: string;
  maxWidthClass?: string;
  footerSlot?: React.ReactNode;
}

/**
 * ترويسة رأس الصفحة الرسمية الكاملة (تغطي عرض رأس الصفحة بالكامل مع خلفية الترويسة وشعاراتها المفصولة)
 * مستخدمة في صفحة المقيم وصفحة بدء تقييم المتسابق
 */
export const OfficialReportMasthead: React.FC<OfficialReportMastheadProps> = ({
  compName,
  seasonText,
  maxWidthClass = 'max-w-5xl',
  footerSlot,
}) => {
  const resolvedSeason =
    seasonText?.trim() || 'الموسم الثالث عشر - لعام 1447 هـ / 2026 م';

  return (
    <div
      dir="rtl"
      className="w-full bg-white dark:bg-slate-900 border-b-2 border-[#D4AF37]/80 shadow-[0_8px_28px_-10px_rgba(9,21,44,0.22)] dark:shadow-[0_12px_34px_-10px_rgba(0,0,0,0.65)] transition-colors duration-300"
    >
      {/* الشريط الزخرفي الملكي العلوي بكامل عرض الصفحة */}
      <div
        aria-hidden="true"
        className="h-2.5 sm:h-3.5 w-full bg-gradient-to-r from-[#09152C] via-[#1C3B70] to-[#09152C] border-b border-[#D4AF37]/75 flex items-center justify-between overflow-hidden px-2 sm:px-6"
      >
        {Array.from({ length: 34 }).map((_, i) => (
          <span
            key={i}
            className="w-1.5 h-1.5 sm:w-2 sm:h-2 bg-[#F3E5AB]/85 rotate-45 shrink-0"
          />
        ))}
      </div>

      {/* خلفية رأس الصفحة وشعاراتها الثلاثة المفصولة (يمين / وسط / يسار) */}
      <OfficialBannerCrestsBand compactMobile={true} />

      {/* شريط الموسم واسم المسابقة بتصميم كحلي وذهبي متمركز */}
      <div
        className={`relative w-full bg-gradient-to-l from-[#09152C] via-[#132A52] to-[#09152C] text-white px-3 py-2 sm:px-6 sm:py-2.5 ${
          footerSlot ? 'border-b border-[#D4AF37]/50' : ''
        } overflow-hidden`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(212,175,55,0.18),transparent_68%)]"
        />
        <div
          className={`relative ${maxWidthClass} mx-auto flex flex-col items-center justify-center text-center gap-0.5`}
        >
          <div className="flex items-center justify-center gap-2 sm:gap-3 w-full">
            <span
              aria-hidden="true"
              className="hidden sm:block h-px w-12 md:w-24 bg-gradient-to-l from-[#D4AF37]/80 to-transparent"
            />
            <span className="inline-flex items-center justify-center gap-1.5 text-[#F3E5AB] font-black text-xs sm:text-base md:text-lg leading-snug text-balance">
              <Award
                size={15}
                className="text-[#D4AF37] shrink-0 hidden sm:inline"
              />
              <span>{resolvedSeason}</span>
            </span>
            <span
              aria-hidden="true"
              className="hidden sm:block h-px w-12 md:w-24 bg-gradient-to-r from-[#D4AF37]/80 to-transparent"
            />
          </div>

          <div className="text-[11px] sm:text-sm font-extrabold text-white/95 leading-snug break-words text-balance">
            {compName}
          </div>
        </div>
      </div>

      {footerSlot && (
        <div className="w-full bg-gradient-to-b from-amber-50/85 to-white dark:from-slate-900 dark:to-slate-950">
          <div className={`${maxWidthClass} mx-auto`}>{footerSlot}</div>
        </div>
      )}
    </div>
  );
};

interface EvaluatorReportHeaderProps {
  compName: string;
  seasonText?: string;
  evaluatorName: string;
  assignedScopeLabel?: string;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  isOnline?: boolean;
  onLogout: () => void;
}

export const EvaluatorReportHeader: React.FC<EvaluatorReportHeaderProps> = ({
  compName,
  seasonText,
  evaluatorName,
  assignedScopeLabel,
  theme = 'light',
  onToggleTheme,
  isOnline = true,
  onLogout,
}) => {
  const issueDateStr = new Date().toLocaleDateString('ar-OM', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  return (
    <header>
      <OfficialReportMasthead
        compName={compName}
        seasonText={seasonText}
        maxWidthClass="max-w-5xl"
        footerSlot={
          <div className="px-3 py-2.5 sm:px-6 sm:py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 text-right">
              <Logo size="sm" className="shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="text-sm sm:text-base font-black text-slate-900 dark:text-white leading-snug break-words">
                    المقيم: {evaluatorName}
                  </span>
                  {!isOnline && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-black text-amber-700 dark:text-amber-300">
                      <WifiOff size={13} className="shrink-0" />
                      <span>بدون اتصال بالشبكة</span>
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
                  {assignedScopeLabel && (
                    <span className="inline-flex items-center gap-1 text-[#1D427B] dark:text-[#9ABBE4] font-extrabold break-words">
                      <Users size={12} className="shrink-0" />
                      <span>{assignedScopeLabel}</span>
                    </span>
                  )}
                  {assignedScopeLabel && (
                    <span
                      aria-hidden="true"
                      className="text-slate-300 dark:text-slate-600"
                    >
                      •
                    </span>
                  )}
                  <span className="text-slate-500 dark:text-slate-400">
                    {issueDateStr}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 shrink-0 pt-1 sm:pt-0 border-t sm:border-t-0 border-amber-200/70 dark:border-slate-800">
              {onToggleTheme && (
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="min-h-[44px] min-w-[44px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-amber-300 transition active:scale-95 flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer shadow-sm"
                  title={
                    theme === 'light'
                      ? 'التبديل إلى الوضع الليلي'
                      : 'التبديل إلى الوضع النهاري'
                  }
                  aria-label={
                    theme === 'light'
                      ? 'التبديل إلى الوضع الليلي'
                      : 'التبديل إلى الوضع النهاري'
                  }
                >
                  {theme === 'light' ? (
                    <Moon size={17} className="shrink-0" />
                  ) : (
                    <Sun size={17} className="shrink-0" />
                  )}
                  <span className="hidden md:inline">
                    {theme === 'light' ? 'الوضع الليلي' : 'الوضع النهاري'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={onLogout}
                className="min-h-[44px] flex-1 sm:flex-initial px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl transition active:scale-95 flex items-center justify-center gap-1.5 text-xs sm:text-sm font-black shrink-0 shadow-sm cursor-pointer"
                title="تسجيل الخروج"
              >
                <LogOut size={16} className="shrink-0" />
                <span>تسجيل الخروج</span>
              </button>
            </div>
          </div>
        }
      />
    </header>
  );
};

export default EvaluatorReportHeader;
