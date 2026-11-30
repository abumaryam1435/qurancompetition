import React, { useContext, useState } from 'react';
import { AppContext } from '../App';
import { DEFAULT_APP_NAME } from '../constants';
import Logo from './Logo';
import { OfficialBannerCrestsBand } from './competition/EvaluatorReportHeader';
import MobileInstallModal from './MobileInstallModal';
import ChangePasswordModal from './ChangePasswordModal';
import { usePWAInstall } from '../utils/usePWAInstall';
import { Download, Smartphone, Sun, Moon, LogOut, RefreshCw, KeyRound } from 'lucide-react';

const Header: React.FC = () => {
  const context = useContext(AppContext);
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);

  if (!context) return null;
  const {
    currentUser,
    logout,
    theme,
    toggleTheme,
    appName,
    isSyncing,
    supervisorPassword,
    setSupervisorPassword,
  } = context;

  const handleInstallClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowInstallModal(true);
    }
  };

  return (
    <>
      {/* ترويسة الشعارات الثلاثية الرسمية في أعلى جميع صفحات المشرف */}
      <div className="w-full no-print bg-white dark:bg-[#0B172E]">
        <div
          aria-hidden="true"
          className="h-2 sm:h-2.5 w-full bg-gradient-to-r from-[#09152C] via-[#1C3B70] to-[#09152C] border-b border-[#D4AF37]/70 flex items-center justify-between overflow-hidden px-3 sm:px-6"
        >
          {Array.from({ length: 34 }).map((_, i) => (
            <span
              key={i}
              className="w-1 h-1 sm:w-1.5 sm:h-1.5 bg-[#F3E5AB]/85 rotate-45 shrink-0"
            />
          ))}
        </div>
        <OfficialBannerCrestsBand variant="supervisor" compactMobile={true} />
      </div>

      {/* شريط المشرف المثبت بأعلى الشاشة — متناسق العرض والألوان مع الترويسة */}
      <header className="w-full bg-gradient-to-l from-[#09152C] via-[#10254B] to-[#09152C] dark:from-[#070E1C] dark:via-[#0D1C38] dark:to-[#070E1C] text-white shadow-md no-print border-b-2 border-[#D4AF37]/60 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2 sm:py-2.5 flex items-center justify-between gap-2 sm:gap-4">
          {/* هوية التطبيق ودور المشرف */}
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <Logo size="sm" className="shrink-0" />
            <div className="min-w-0 flex-1">
              <h1 className="text-xs sm:text-base md:text-lg font-black tracking-tight text-[#F5D77F] leading-snug truncate">
                {appName || DEFAULT_APP_NAME}
              </h1>
              <div className="flex items-center gap-2 text-[10px] sm:text-xs text-blue-100/85 dark:text-slate-300 leading-tight mt-0.5">
                <span className="truncate font-medium">
                  {currentUser?.role === 'supervisor'
                    ? 'لوحة تحكم المشرف العام'
                    : `المقيم: ${currentUser?.name || ''}`}
                </span>
                {isSyncing && (
                  <span className="inline-flex items-center gap-1 text-amber-300 font-bold shrink-0">
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    <span className="hidden sm:inline">مزامنة...</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* أزرار إجراءات المشرف المتناسقة */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {!isInstalled && (
              <button
                type="button"
                onClick={handleInstallClick}
                className="min-h-[38px] min-w-[38px] sm:min-h-[40px] px-2.5 sm:px-3.5 py-1.5 rounded-xl bg-[#D4AF37]/15 hover:bg-[#D4AF37]/25 text-[#F5E7B2] border border-[#D4AF37]/40 transition-all active:scale-95 flex items-center justify-center gap-1.5 text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap"
                title="تثبيت تطبيق المسابقات القرآنية على الهاتف"
              >
                {isInstallable ? (
                  <Download className="h-4 w-4 shrink-0" />
                ) : (
                  <Smartphone className="h-4 w-4 shrink-0" />
                )}
                <span className="hidden md:inline">تثبيت التطبيق</span>
              </button>
            )}

            {currentUser?.role === 'supervisor' && (
              <button
                type="button"
                onClick={() => setShowChangePasswordModal(true)}
                className="min-h-[38px] sm:min-h-[40px] px-2.5 sm:px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-[#F5E7B2] border border-[#D4AF37]/35 transition-all active:scale-95 flex items-center justify-center gap-1.5 text-[11px] sm:text-sm font-bold cursor-pointer whitespace-nowrap"
                title="تغيير كلمة المرور للمشرف"
                aria-label="تغيير كلمة المرور للمشرف"
              >
                <KeyRound className="h-4 w-4 shrink-0 text-[#D4AF37]" />
                <span className="hidden sm:inline">تغيير كلمة المرور</span>
                <span className="inline sm:hidden">المرور</span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              className="min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[40px] p-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 transition-all active:scale-95 flex items-center justify-center cursor-pointer shrink-0"
              aria-label="تغيير المظهر"
              title={theme === 'light' ? 'الوضع الليلي' : 'الوضع النهاري'}
            >
              {theme === 'light' ? (
                <Moon className="h-4 w-4 sm:h-5 sm:w-5 text-[#F5E7B2]" />
              ) : (
                <Sun className="h-4 w-4 sm:h-5 sm:w-5 text-[#D4AF37]" />
              )}
            </button>

            <button
              type="button"
              onClick={logout}
              className="min-h-[38px] sm:min-h-[40px] px-2.5 sm:px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white transition-all active:scale-95 flex items-center justify-center gap-1.5 text-xs sm:text-sm font-bold shadow-sm cursor-pointer whitespace-nowrap shrink-0"
              title="تسجيل الخروج"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">خروج</span>
            </button>
          </div>
        </div>
      </header>

      {showInstallModal && (
        <MobileInstallModal onClose={() => setShowInstallModal(false)} />
      )}

      {showChangePasswordModal && currentUser?.role === 'supervisor' && (
        <ChangePasswordModal
          onClose={() => setShowChangePasswordModal(false)}
          supervisorPassword={supervisorPassword}
          setSupervisorPassword={setSupervisorPassword}
        />
      )}
    </>
  );
};

export default Header;
