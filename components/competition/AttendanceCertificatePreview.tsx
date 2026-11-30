import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Competition,
  CompetitionAttendanceCertificateConfig,
} from '../../types';
import {
  DEFAULT_ATTENDANCE_BODY_TEXT,
  DEFAULT_ATTENDANCE_TITLE,
  EvaluatedParticipantEntry,
  formatCertificateDates,
  resolveAttendanceTextForParticipant,
} from '../../utils/attendanceCertificate';
import { OFFICIAL_CREST_PATHS } from '../../utils/fastPdfExport';

interface AttendanceCertificatePreviewProps {
  comp: Competition;
  config: CompetitionAttendanceCertificateConfig;
  entry: EvaluatedParticipantEntry | null;
  customAddresseeOverride?: string;
}

const A4_WIDTH_PX = 794;
const A4_HEIGHT_PX = 1123;

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * معاينة حية مطابقة تماماً لورقة A4 العمودية (210×297 مم) تتكيف تلقائياً مع عرض الهاتف والحاسوب
 */
export const AttendanceCertificatePreview: React.FC<
  AttendanceCertificatePreviewProps
> = ({ comp, config, entry, customAddresseeOverride }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState<number>(0.38);

  useIsomorphicLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateScale = () => {
      const rectWidth = el.getBoundingClientRect().width;
      const availableW = Math.floor(rectWidth || el.clientWidth);
      if (availableW > 0) {
        const nextScale = Math.min(1, Math.max(0.24, (availableW - 2) / A4_WIDTH_PX));
        setScale(nextScale);
      }
    };

    updateScale();
    const rafId = window.requestAnimationFrame(updateScale);
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateScale);
      observer.observe(el);
      return () => {
        window.cancelAnimationFrame(rafId);
        observer.disconnect();
      };
    }
    window.addEventListener('resize', updateScale);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updateScale);
    };
  }, []);

  const effectiveEntry: EvaluatedParticipantEntry = useMemo(() => {
    if (entry) return entry;
    const firstLevel = (comp.levels || [])[0] || null;
    return {
      participant: {
        id: 0,
        name: 'اسم المتسابق التجريبي (نموذج معاينة)',
        levelId: firstLevel?.id || 0,
        wilayat: 'عبري',
        gender: 'ذكر',
      },
      level: firstLevel,
      levelName: firstLevel?.name || 'المستوى الأول',
      committeeName: 'اللجنة الأولى',
      evaluations: [],
      evaluationsCount: 1,
      latestEvaluationTimestamp: Date.now(),
      evaluationDateKey: new Date().toISOString().slice(0, 10),
      wilayat: 'عبري',
      gender: 'ذكر',
      civilId: '12345678',
      requestNumber: '101',
      serialNumber: 1,
    };
  }, [entry, comp.levels]);

  const isRoyal = config.borderStyle !== 'classic_bw';
  const dates = useMemo(
    () => formatCertificateDates(config, effectiveEntry.latestEvaluationTimestamp),
    [config, effectiveEntry.latestEvaluationTimestamp]
  );

  const addresseeRaw =
    customAddresseeOverride !== undefined
      ? customAddresseeOverride
      : config.addresseeLine || '';

  const addresseeResolved = useMemo(
    () =>
      resolveAttendanceTextForParticipant({
        rawText: addresseeRaw,
        comp,
        entry: effectiveEntry,
        config,
        dates,
        customAddresseeOverride,
      }).trim(),
    [addresseeRaw, comp, effectiveEntry, config, dates, customAddresseeOverride]
  );

  const resolvedTitle = useMemo(
    () =>
      resolveAttendanceTextForParticipant({
        rawText: config.title || DEFAULT_ATTENDANCE_TITLE,
        comp,
        entry: effectiveEntry,
        config,
        dates,
        customAddresseeOverride,
      }).trim(),
    [config, comp, effectiveEntry, dates, customAddresseeOverride]
  );

  const resolvedBody = useMemo(
    () =>
      resolveAttendanceTextForParticipant({
        rawText: config.bodyText || DEFAULT_ATTENDANCE_BODY_TEXT,
        comp,
        entry: effectiveEntry,
        config,
        dates,
        customAddresseeOverride,
      }),
    [config, comp, effectiveEntry, dates, customAddresseeOverride]
  );

  const bodyLines = resolvedBody.split(/\r?\n/);
  const participantNameClean = (effectiveEntry.participant.name || '').trim();
  const signatoryLines = (config.signatoryText || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  const refNumberText = config.showReferenceNumber
    ? `${(config.referencePrefix || '').trim()}${String(
        effectiveEntry.requestNumber || effectiveEntry.serialNumber
      ).padStart(3, '0')}`
    : '';

  const infoItems: { label: string; value: string }[] = [
    { label: 'المستوى', value: effectiveEntry.levelName },
  ];
  if (effectiveEntry.committeeName) {
    infoItems.push({ label: 'اللجنة', value: effectiveEntry.committeeName });
  }
  if (effectiveEntry.wilayat) {
    infoItems.push({ label: 'الولاية', value: effectiveEntry.wilayat });
  }
  if (effectiveEntry.civilId) {
    infoItems.push({ label: 'الرقم المدني', value: effectiveEntry.civilId });
  }

  const stampMaxClass =
    config.stampSize === 'sm'
      ? 'max-w-[100px] max-h-[100px]'
      : config.stampSize === 'lg'
      ? 'max-w-[158px] max-h-[158px]'
      : 'max-w-[128px] max-h-[128px]';

  const sigMaxClass =
    config.signatureSize === 'sm'
      ? 'max-w-[130px] max-h-[52px]'
      : config.signatureSize === 'lg'
      ? 'max-w-[215px] max-h-[88px]'
      : 'max-w-[170px] max-h-[68px]';

  const bodySizeClass =
    config.bodyFontSize === 'sm'
      ? 'text-[15px]'
      : config.bodyFontSize === 'lg'
      ? 'text-[20px]'
      : 'text-[17.5px]';

  const bodyAlignClass =
    config.bodyTextAlign === 'right' ? 'text-right' : 'text-center';

  const scaledHeight = Math.round(A4_HEIGHT_PX * scale);

  return (
    <div ref={containerRef} className="w-full max-w-full overflow-hidden flex justify-center">
      <div
        className="relative overflow-hidden rounded-xl shadow-lg border border-slate-300 dark:border-slate-700 bg-white max-w-full"
        style={{
          width: `${Math.floor(A4_WIDTH_PX * scale)}px`,
          height: `${scaledHeight}px`,
        }}
      >
        <div
          dir="rtl"
          className="origin-top-right bg-white text-slate-900 select-none flex flex-col box-border"
          style={{
            width: `${A4_WIDTH_PX}px`,
            height: `${A4_HEIGHT_PX}px`,
            padding: '24px',
            transform: `scale(${scale})`,
            transformOrigin: 'top right',
            position: 'absolute',
            top: 0,
            right: 0,
            fontFamily: "'Tajawal', 'Cairo', sans-serif",
          }}
        >
          {/* الإطار الرسمي المزدوج */}
          <div
            className={`flex-1 flex flex-col rounded-[12px] p-[5px] bg-white box-border ${
              isRoyal
                ? 'border-[2.5px] border-[#09152C]'
                : 'border-2 border-slate-800'
            }`}
          >
            <div
              className={`flex-1 flex flex-col rounded-[8px] px-[22px] pt-[16px] pb-[14px] relative bg-white box-border ${
                isRoyal
                  ? 'border-[1.5px] border-[#D4AF37]'
                  : 'border-[1.5px] border-slate-400'
              }`}
            >
              {/* ترويسة الشعارات الرسمية الثلاثة */}
              <div className="-mx-[22px] -mt-[16px] mb-[14px] overflow-hidden rounded-t-[7px] border-b-[2.5px] border-[#D4AF37] bg-white">
                <div
                  className="h-[9px] w-full"
                  style={{
                    background:
                      'linear-gradient(90deg,#09152C 0%,#1C3B70 28%,#D4AF37 50%,#1C3B70 72%,#09152C 100%)',
                  }}
                />
                <div
                  className="relative w-full py-[11px] px-[22px]"
                  style={{
                    backgroundColor: '#f4f9f4',
                    backgroundImage:
                      'repeating-linear-gradient(45deg,rgba(15,35,71,0.045) 0px,rgba(15,35,71,0.045) 1px,transparent 1px,transparent 22px),repeating-linear-gradient(-45deg,rgba(15,35,71,0.045) 0px,rgba(15,35,71,0.045) 1px,transparent 1px,transparent 22px),linear-gradient(to bottom,#f8fcf8,#f2f8f2,#eaf3ea)',
                  }}
                >
                  <div className="flex flex-row items-center justify-between gap-[14px] w-full">
                    <div className="flex-1 flex items-center justify-start min-w-0">
                      <img
                        src={OFFICIAL_CREST_PATHS.rightGov}
                        alt="محافظة الظاهرة"
                        referrerPolicy="no-referrer"
                        className="max-h-[68px] max-w-[170px] w-auto h-auto object-contain block"
                      />
                    </div>
                    <div className="flex-[1.75] flex items-center justify-center min-w-0">
                      <img
                        src={OFFICIAL_CREST_PATHS.centerComp}
                        alt="مسابقة محافظة الظاهرة للقرآن الكريم"
                        referrerPolicy="no-referrer"
                        className="max-h-[76px] max-w-[370px] w-auto h-auto object-contain block mx-auto"
                      />
                    </div>
                    <div className="flex-1 flex items-center justify-end min-w-0">
                      <img
                        src={OFFICIAL_CREST_PATHS.leftAwqaf}
                        alt="وزارة الأوقاف والشؤون الدينية"
                        referrerPolicy="no-referrer"
                        className="max-h-[68px] max-w-[170px] w-auto h-auto object-contain block"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* صف الجهة والتاريخ التلقائي (الهجري وأسفل منه الميلادي) */}
              <div
                className={`flex items-start justify-between gap-4 pb-3 border-b ${
                  isRoyal ? 'border-[#D4AF37]/40' : 'border-slate-200'
                }`}
              >
                <div className="flex-1 min-w-0 pt-1">
                  {addresseeResolved ? (
                    <div
                      className={`text-[15.5px] font-black leading-relaxed ${
                        isRoyal ? 'text-[#09152C]' : 'text-slate-900'
                      }`}
                    >
                      {addresseeResolved}
                    </div>
                  ) : null}
                </div>

                <div
                  className={`shrink-0 rounded-[8px] px-[14px] py-[8px] min-w-[210px] border box-border ${
                    isRoyal
                      ? 'bg-[#faf8f2] border-[#D4AF37]/65'
                      : 'bg-slate-50 border-slate-300'
                  }`}
                >
                  <div
                    className={`text-[12.5px] font-black leading-[1.5] flex items-center justify-between gap-2.5 py-[1px] ${
                      isRoyal ? 'text-[#09152C]' : 'text-slate-900'
                    }`}
                  >
                    <span
                      className={
                        isRoyal
                          ? 'text-[#B8860B] font-extrabold'
                          : 'text-slate-600 font-extrabold'
                      }
                    >
                      التاريخ:
                    </span>
                    <span className="tabular-nums">{dates.hijri}</span>
                  </div>
                  <div
                    className={`text-[12px] font-extrabold text-slate-700 leading-[1.5] flex items-center justify-between gap-2.5 border-t border-dashed mt-[4px] pt-[4px] ${
                      isRoyal ? 'border-[#D4AF37]/50' : 'border-slate-300'
                    }`}
                  >
                    <span className="text-slate-500 font-bold">الموافق:</span>
                    <span className="tabular-nums">{dates.gregorian}</span>
                  </div>
                  {refNumberText && (
                    <div
                      className={`text-[11.5px] font-extrabold text-slate-600 leading-[1.5] flex items-center justify-between gap-2.5 border-t border-dashed mt-[4px] pt-[4px] ${
                        isRoyal ? 'border-[#D4AF37]/50' : 'border-slate-300'
                      }`}
                    >
                      <span className="text-slate-500 font-bold">الرقم:</span>
                      <span className="font-mono font-black tabular-nums">
                        {refNumberText}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* عنوان الوثيقة الوسطي */}
              <div className="my-[20px] mb-[14px] flex flex-col items-center justify-center text-center">
                <div
                  className={`inline-flex items-center justify-center min-h-[48px] px-[36px] py-[10px] rounded-[10px] text-[21px] leading-[1.3] font-black border-[1.5px] box-border ${
                    isRoyal
                      ? 'text-[#F8E6A0] border-[#D4AF37]'
                      : 'bg-slate-800 text-white border-slate-900'
                  }`}
                  style={
                    isRoyal
                      ? {
                          background:
                            'linear-gradient(135deg,#09152C,#162F5B)',
                        }
                      : undefined
                  }
                >
                  <span className="block leading-[1.3] text-center">
                    {resolvedTitle}
                  </span>
                </div>
                <div
                  className="w-[140px] h-[2.5px] mx-auto mt-[10px]"
                  style={{
                    background: isRoyal
                      ? 'linear-gradient(90deg,transparent,#D4AF37,transparent)'
                      : '#9ca3af',
                  }}
                />
              </div>

              {/* نص الشهادة في وسط الصفحة */}
              <div
                className={`flex-1 flex flex-col justify-center px-[18px] py-[8px] ${bodyAlignClass}`}
              >
                <div>
                  {bodyLines.map((rawLine, idx) => {
                    const trimmed = rawLine.trim();
                    if (!trimmed) {
                      return <div key={idx} className="h-[10px]" />;
                    }
                    if (
                      participantNameClean &&
                      (trimmed === participantNameClean ||
                        trimmed === `«${participantNameClean}»` ||
                        trimmed === `"${participantNameClean}"`)
                    ) {
                      return (
                        <div
                          key={idx}
                          className="my-[16px] w-full flex items-center justify-center"
                        >
                          <div
                            className={`inline-flex items-center justify-center min-w-[60%] max-w-[92%] min-h-[54px] px-[30px] py-[10px] text-center text-[22px] leading-[1.35] font-black rounded-[10px] border-t-2 border-b-2 border-r border-l box-border ${
                              isRoyal
                                ? 'text-[#09152C] bg-[#faf8f2] border-t-[#B8860B] border-b-[#B8860B] border-x-[#D4AF37]/50'
                                : 'text-slate-900 bg-slate-50 border-t-slate-700 border-b-slate-700 border-x-slate-300'
                            }`}
                          >
                            <span className="block leading-[1.35] text-center">
                              {trimmed}
                            </span>
                          </div>
                        </div>
                      );
                    }

                    if (
                      participantNameClean &&
                      trimmed.includes(participantNameClean)
                    ) {
                      const parts = trimmed.split(participantNameClean);
                      return (
                        <p
                          key={idx}
                          className={`m-0 mb-[11px] ${bodySizeClass} leading-[2.05] font-semibold text-slate-800 ${bodyAlignClass}`}
                        >
                          {parts.map((part, pIdx) => (
                            <React.Fragment key={pIdx}>
                              {part}
                              {pIdx < parts.length - 1 && (
                                <strong
                                  className={`font-black px-[3px] border-b-[1.5px] ${
                                    isRoyal
                                      ? 'text-[#09152C] border-[#D4AF37]/70'
                                      : 'text-slate-900 border-slate-400'
                                  }`}
                                >
                                  {participantNameClean}
                                </strong>
                              )}
                            </React.Fragment>
                          ))}
                        </p>
                      );
                    }

                    return (
                      <p
                        key={idx}
                        className={`m-0 mb-[11px] ${bodySizeClass} leading-[2.05] font-semibold text-slate-800 ${bodyAlignClass}`}
                      >
                        {trimmed}
                      </p>
                    );
                  })}
                </div>

                {config.showParticipantInfoBar && infoItems.length > 0 && (
                  <div
                    className={`mt-[20px] mb-[6px] px-[18px] py-[10px] min-h-[44px] rounded-[10px] border flex flex-wrap items-center justify-center gap-x-[16px] gap-y-[6px] leading-[1.4] box-border ${
                      isRoyal
                        ? 'bg-[#faf8f2] border-[#D4AF37]/60'
                        : 'bg-slate-50 border-slate-300'
                    }`}
                  >
                    {infoItems.map((item, idx) => (
                      <React.Fragment key={item.label}>
                        {idx > 0 && (
                          <span
                            className={`inline-flex items-center leading-none ${
                              isRoyal
                                ? 'text-[#D4AF37] font-black'
                                : 'text-slate-400 font-black'
                            }`}
                          >
                            |
                          </span>
                        )}
                        <div className="inline-flex items-center justify-center gap-[5px] text-[13px] leading-[1.4] font-bold text-slate-700">
                          <span
                            className={
                              isRoyal
                                ? 'text-[#B8860B] font-black leading-[1.4]'
                                : 'text-slate-600 font-black leading-[1.4]'
                            }
                          >
                            {item.label}:
                          </span>
                          <span
                            className={
                              isRoyal
                                ? 'text-[#09152C] font-extrabold leading-[1.4]'
                                : 'text-slate-900 font-extrabold leading-[1.4]'
                            }
                          >
                            {item.value}
                          </span>
                        </div>
                      </React.Fragment>
                    ))}
                  </div>
                )}
              </div>

              {/* الختم + التوقيع + اسم ووظيفة الموقّع */}
              <div
                className={`mt-[14px] pt-[16px] border-t border-dashed flex items-end justify-between gap-[24px] min-h-[165px] ${
                  isRoyal ? 'border-[#D4AF37]/50' : 'border-slate-300'
                }`}
              >
                <div className="flex-1 flex items-center justify-center min-h-[135px]">
                  {config.stampImage && (
                    <img
                      src={config.stampImage}
                      alt="الختم الرسمي"
                      referrerPolicy="no-referrer"
                      className={`${stampMaxClass} w-auto h-auto object-contain block ${
                        config.transparentBlend !== false
                          ? 'mix-blend-multiply'
                          : ''
                      }`}
                    />
                  )}
                </div>

                <div className="min-w-[270px] max-w-[360px] text-center flex flex-col items-center justify-end px-[10px]">
                  {config.signatureImage ? (
                    <div className="mb-[6px] flex items-center justify-center min-h-[56px]">
                      <img
                        src={config.signatureImage}
                        alt="التوقيع"
                        referrerPolicy="no-referrer"
                        className={`${sigMaxClass} w-auto h-auto object-contain block ${
                          config.transparentBlend !== false
                            ? 'mix-blend-multiply'
                            : ''
                        }`}
                      />
                    </div>
                  ) : (
                    <div className="h-[46px]" />
                  )}
                  <div
                    className={`w-[180px] h-[1px] mb-[8px] ${
                      isRoyal ? 'bg-[#D4AF37]/70' : 'bg-slate-400'
                    }`}
                  />
                  <div className="text-center">
                    {signatoryLines.map((line, i) => (
                      <div
                        key={i}
                        className={
                          i === 0
                            ? `text-[15.5px] font-black leading-[1.55] ${
                                isRoyal ? 'text-[#09152C]' : 'text-slate-900'
                              }`
                            : 'text-[13.5px] font-bold text-slate-700 leading-[1.55]'
                        }
                      >
                        {line}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* تذييل الصفحة الرسمي */}
              <div
                className={`mt-[14px] pt-[8px] border-t flex items-center justify-between gap-3 text-[10.5px] text-slate-500 font-bold ${
                  isRoyal ? 'border-[#09152C]/15' : 'border-slate-200'
                }`}
              >
                <span>
                  {comp.name}
                  {comp.seasonText ? ` — ${comp.seasonText}` : ''}
                </span>
                <span>
                  {(config.footerNote || '').trim() ||
                    'إدارة الأوقاف والشؤون الدينية بمحافظة الظاهرة'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AttendanceCertificatePreview;
