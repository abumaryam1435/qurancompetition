import React from 'react';
import {
  Award,
  BookOpen,
  Check,
  CheckSquare,
  Copy,
  KeyRound,
  Layers,
  Scale,
  Sliders,
  Square,
  Tag,
  Users,
} from 'lucide-react';
import {
  Competition,
  CompetitionCommittee,
  CompetitionErrorCategory,
  CompetitionErrorType,
  CompetitionEvaluator,
  CompetitionLevel,
  CompetitionParticipant,
} from '../../types';
import {
  DEFAULT_COMPETITION_ERRORS,
  DEFAULT_ERROR_CATEGORIES,
  resolveCompetitionErrorCategories,
  resolveCompetitionErrors,
  resolveErrorCategoryName,
} from '../../utils/juzUtils';
import { generateLiveShareToken } from '../../utils/liveShareUrl';

export interface CopyCompetitionSettingsOptions {
  copyName?: boolean;
  copySeasonText?: boolean;
  copyLevels?: boolean;
  copyEvaluators?: boolean;
  copyCommittees?: boolean;
  copyErrors?: boolean;
  copyPassageAndOtherSettings?: boolean;
  copyParticipants?: boolean;
}

export const DEFAULT_COPY_SETTINGS_OPTIONS: Required<CopyCompetitionSettingsOptions> = {
  copyName: false,
  copySeasonText: true,
  copyLevels: true,
  copyEvaluators: true,
  copyCommittees: true,
  copyErrors: true,
  copyPassageAndOtherSettings: true,
  copyParticipants: false,
};

export const FULL_COPY_SETTINGS_OPTIONS: Required<CopyCompetitionSettingsOptions> = {
  copyName: true,
  copySeasonText: true,
  copyLevels: true,
  copyEvaluators: true,
  copyCommittees: true,
  copyErrors: true,
  copyPassageAndOtherSettings: true,
  copyParticipants: true,
};

export const normalizeCopySettingsOptions = (
  opts?: CopyCompetitionSettingsOptions
): Required<CopyCompetitionSettingsOptions> => ({
  copyName: opts?.copyName ?? false,
  copySeasonText: opts?.copySeasonText ?? true,
  copyLevels: opts?.copyLevels ?? true,
  copyEvaluators: opts?.copyEvaluators ?? true,
  copyCommittees: opts?.copyCommittees ?? true,
  copyErrors: opts?.copyErrors ?? true,
  copyPassageAndOtherSettings: opts?.copyPassageAndOtherSettings ?? true,
  copyParticipants: opts?.copyParticipants ?? false,
});

const cloneLevelsDeep = (sourceLevels: CompetitionLevel[]): CompetitionLevel[] =>
  (sourceLevels || []).map((lvl, idx) => ({
    ...lvl,
    id: lvl.id || idx + 1,
    committees: lvl.committees
      ? lvl.committees.map(c => ({
          ...c,
          evaluatorIds: [...(c.evaluatorIds || [])],
        }))
      : undefined,
    errorCategories: lvl.errorCategories
      ? lvl.errorCategories.map(cat => ({ ...cat }))
      : DEFAULT_ERROR_CATEGORIES.map(cat => ({ ...cat })),
    errors: (lvl.errors || []).map((err, eIdx) => ({
      ...err,
      id: err.id || eIdx + 1,
      category: resolveErrorCategoryName(err),
    })),
  }));

/**
 * تطبيق الإعدادات المنسوخة من مسابقة مصدر إلى مسابقة هدف قائمة (أو بناء بيانات مسابقة جديدة)
 * مع إعادة ربط معرفات المقيمين باللجان ورؤساء المستويات بدقة تامة دون فقدان التقييمات الحالية.
 */
export const applyCompetitionSettingsCopy = ({
  sourceComp,
  targetComp,
  options,
  overrideName,
}: {
  sourceComp: Competition;
  targetComp?: Competition;
  options?: CopyCompetitionSettingsOptions;
  overrideName?: string;
}): Competition => {
  const cfg = normalizeCopySettingsOptions(options);
  const baseTime = Date.now();

  // 1. أزرار الأخطاء والتصنيفات
  const nextErrorCategories: CompetitionErrorCategory[] = cfg.copyErrors
    ? resolveCompetitionErrorCategories(sourceComp).map(c => ({ ...c }))
    : targetComp
    ? resolveCompetitionErrorCategories(targetComp).map(c => ({ ...c }))
    : DEFAULT_ERROR_CATEGORIES.map(c => ({ ...c }));

  const nextErrors: CompetitionErrorType[] = cfg.copyErrors
    ? resolveCompetitionErrors(sourceComp).map(e => ({ ...e }))
    : targetComp
    ? resolveCompetitionErrors(targetComp).map(e => ({ ...e }))
    : DEFAULT_COMPETITION_ERRORS.map(e => ({ ...e }));

  // 2. المقيمون وأرقامهم السرية ونظام كلمات المرور
  const evalIdMap = new Map<number, number>();
  let nextEvaluators: CompetitionEvaluator[] = targetComp
    ? (targetComp.evaluators || []).map(ev => ({
        ...ev,
        levelIds: [...(ev.levelIds || [])],
        allowedEditLevelIds: ev.allowedEditLevelIds ? [...ev.allowedEditLevelIds] : undefined,
      }))
    : [];

  if (cfg.copyEvaluators) {
    nextEvaluators = (sourceComp.evaluators || []).map((ev, idx) => {
      const newEvalId = baseTime + idx + 1;
      evalIdMap.set(Number(ev.id), newEvalId);
      return {
        ...ev,
        id: newEvalId,
        levelIds: [...(ev.levelIds || [])],
        allowedEditLevelIds: ev.allowedEditLevelIds ? [...ev.allowedEditLevelIds] : undefined,
      };
    });
  } else if (targetComp) {
    // محاولة ربط معرفات المقيمين بالاسم أو الرقم السري عند نسخ اللجان بدون نسخ قائمة المقيمين
    const targetByName = new Map<string, number>();
    nextEvaluators.forEach(ev => {
      const k = String(ev.name || '').trim();
      if (k) targetByName.set(k, Number(ev.id));
    });
    (sourceComp.evaluators || []).forEach(srcEv => {
      const matchedId = targetByName.get(String(srcEv.name || '').trim());
      if (matchedId) {
        evalIdMap.set(Number(srcEv.id), matchedId);
      }
    });
  }

  const mapEvalId = (oldId?: number): number | undefined => {
    if (!oldId) return undefined;
    const mapped = evalIdMap.get(Number(oldId));
    if (mapped !== undefined) return mapped;
    if (!cfg.copyEvaluators && targetComp) {
      const stillExists = nextEvaluators.some(e => Number(e.id) === Number(oldId));
      return stillExists ? Number(oldId) : undefined;
    }
    return undefined;
  };

  const mapCommitteesList = (committees?: CompetitionCommittee[]): CompetitionCommittee[] | undefined => {
    if (!committees) return undefined;
    return committees.map(c => ({
      ...c,
      headEvaluatorId: mapEvalId(c.headEvaluatorId),
      evaluatorIds: (c.evaluatorIds || [])
        .map(oldId => mapEvalId(oldId))
        .filter((v): v is number => v !== undefined),
    }));
  };

  // 3. المستويات وتوزيع اللجان وربط أزرار الأخطاء
  const defaultSingleLevel: CompetitionLevel[] = [
    {
      id: 1,
      name: 'المستوى الأول (خمسة أجزاء)',
      juzsOrSurahs: 'الأجزاء: من 1 إلى 5',
      segmentsCount: 5,
      linesPerSegment: 7,
      maxScore: 100,
      errorCategories: nextErrorCategories.map(c => ({ ...c })),
      errors: nextErrors.map(e => ({ ...e })),
    },
  ];

  let nextLevels: CompetitionLevel[] = [];
  if (cfg.copyLevels && (sourceComp.levels || []).length > 0) {
    nextLevels = cloneLevelsDeep(sourceComp.levels).map(lvl => {
      const sourceCommittees = cfg.copyCommittees
        ? mapCommitteesList(lvl.committees)
        : targetComp?.levels?.find(tl => Number(tl.id) === Number(lvl.id))?.committees;

      const targetMatch = targetComp?.levels?.find(tl => Number(tl.id) === Number(lvl.id));

      return {
        ...lvl,
        headEvaluatorId: cfg.copyCommittees
          ? mapEvalId(lvl.headEvaluatorId)
          : targetMatch?.headEvaluatorId,
        committees: sourceCommittees,
        errorCategories: cfg.copyErrors
          ? (lvl.errorCategories?.length
              ? lvl.errorCategories.map(c => ({ ...c }))
              : nextErrorCategories.map(c => ({ ...c })))
          : targetMatch?.errorCategories
          ? targetMatch.errorCategories.map(c => ({ ...c }))
          : nextErrorCategories.map(c => ({ ...c })),
        errors: cfg.copyErrors
          ? (lvl.errors?.length
              ? lvl.errors.map(e => ({ ...e }))
              : nextErrors.map(e => ({ ...e })))
          : targetMatch?.errors
          ? targetMatch.errors.map(e => ({ ...e }))
          : nextErrors.map(e => ({ ...e })),
      };
    });
  } else if (targetComp && (targetComp.levels || []).length > 0) {
    nextLevels = cloneLevelsDeep(targetComp.levels).map((lvl, idx) => {
      const srcLvl =
        (sourceComp.levels || []).find(sl => Number(sl.id) === Number(lvl.id)) ||
        (sourceComp.levels || [])[idx];

      return {
        ...lvl,
        ...(cfg.copyCommittees && srcLvl
          ? {
              headEvaluatorId: mapEvalId(srcLvl.headEvaluatorId),
              committees: mapCommitteesList(srcLvl.committees),
            }
          : {}),
        errorCategories: cfg.copyErrors
          ? srcLvl?.errorCategories?.length
            ? srcLvl.errorCategories.map(c => ({ ...c }))
            : nextErrorCategories.map(c => ({ ...c }))
          : lvl.errorCategories,
        errors: cfg.copyErrors
          ? srcLvl?.errors?.length
            ? srcLvl.errors.map(e => ({ ...e }))
            : nextErrors.map(e => ({ ...e }))
          : lvl.errors,
      };
    });
  } else {
    nextLevels = defaultSingleLevel;
  }

  // 4. المتسابقون
  const nextParticipants: CompetitionParticipant[] = cfg.copyParticipants
    ? (sourceComp.participants || []).map((p, idx) => ({
        ...p,
        id: baseTime + 1000 + idx,
      }))
    : targetComp
    ? [...(targetComp.participants || [])]
    : [];

  // 5. اسم المسابقة ونص الموسم وإعدادات الدخول والمقاطع والشهادات
  const resolvedName =
    overrideName && overrideName.trim()
      ? overrideName.trim()
      : cfg.copyName
      ? sourceComp.name
      : targetComp?.name || `${sourceComp.name} (نسخة)`;

  const resolvedSeasonText = cfg.copySeasonText
    ? sourceComp.seasonText || 'الموسم الثالث عشر - لعام 1447 هـ / 2026 م'
    : targetComp?.seasonText || 'الموسم الثالث عشر - لعام 1447 هـ / 2026 م';

  const resolvedPasswordMode = cfg.copyEvaluators
    ? sourceComp.evaluatorPasswordMode === 'individual'
      ? 'individual'
      : 'shared'
    : targetComp?.evaluatorPasswordMode === 'individual'
    ? 'individual'
    : 'shared';

  const resolvedSharedPassword = cfg.copyEvaluators
    ? sourceComp.sharedEvaluatorPassword?.trim() || '1234'
    : targetComp?.sharedEvaluatorPassword?.trim() || '1234';

  const resolvedPassageMode = cfg.copyPassageAndOtherSettings
    ? sourceComp.passageMode || 'random'
    : targetComp?.passageMode || 'random';

  const resolvedPreviewLines = cfg.copyPassageAndOtherSettings
    ? sourceComp.previewLinesPerSegment
    : targetComp?.previewLinesPerSegment;

  const resolvedManualPassages = cfg.copyPassageAndOtherSettings
    ? sourceComp.manualPassages
      ? sourceComp.manualPassages.map((mp, idx) => ({
          ...mp,
          id: `mp-${mp.juzNumber}-${idx}-${baseTime}`,
        }))
      : []
    : targetComp?.manualPassages || [];

  const resolvedAttendanceCert = cfg.copyPassageAndOtherSettings
    ? sourceComp.attendanceCertificate
      ? {
          ...sourceComp.attendanceCertificate,
          shareEnabled: targetComp?.attendanceCertificate?.shareEnabled ?? false,
          shareToken:
            targetComp?.attendanceCertificate?.shareToken || generateLiveShareToken(12),
          updatedAt: baseTime,
        }
      : targetComp?.attendanceCertificate
    : targetComp?.attendanceCertificate;

  if (targetComp) {
    return {
      ...targetComp,
      name: resolvedName,
      seasonText: resolvedSeasonText,
      evaluatorPasswordMode: resolvedPasswordMode,
      sharedEvaluatorPassword: resolvedSharedPassword,
      passageMode: resolvedPassageMode,
      previewLinesPerSegment: resolvedPreviewLines,
      manualPassages: resolvedManualPassages,
      errors: nextErrors,
      errorCategories: nextErrorCategories,
      levels: nextLevels,
      evaluators: nextEvaluators,
      participants: nextParticipants,
      attendanceCertificate: resolvedAttendanceCert,
    };
  }

  return {
    id: baseTime.toString(),
    name: resolvedName,
    seasonText: resolvedSeasonText,
    isActive: false,
    evaluatorPasswordMode: resolvedPasswordMode,
    sharedEvaluatorPassword: resolvedSharedPassword,
    passageMode: resolvedPassageMode,
    previewLinesPerSegment: resolvedPreviewLines,
    manualPassages: resolvedManualPassages,
    errors: nextErrors,
    errorCategories: nextErrorCategories,
    levels: nextLevels,
    evaluators: nextEvaluators,
    participants: nextParticipants,
    evaluations: [],
    attendanceCertificate: resolvedAttendanceCert,
  };
};

interface CopyCompetitionSettingsPanelProps {
  sourceComp: Competition;
  options: Required<CopyCompetitionSettingsOptions>;
  onChange: (next: Required<CopyCompetitionSettingsOptions>) => void;
  showCopyNameOption?: boolean;
  onApplyCopiedName?: (copiedName: string) => void;
  compact?: boolean;
}

export const CopyCompetitionSettingsPanel: React.FC<CopyCompetitionSettingsPanelProps> = ({
  sourceComp,
  options,
  onChange,
  showCopyNameOption = true,
  onApplyCopiedName,
  compact = false,
}) => {
  const levelsCount = (sourceComp.levels || []).length;
  const evaluatorsCount = (sourceComp.evaluators || []).length;
  const committeesCount = (sourceComp.levels || []).reduce(
    (sum, lvl) => sum + ((lvl.committees || []).length > 0 ? lvl.committees!.length : 0),
    0
  );
  const errorsCount = resolveCompetitionErrors(sourceComp).length;
  const participantsCount = (sourceComp.participants || []).length;
  const manualPassagesCount = (sourceComp.manualPassages || []).length;

  const isAllSettingsSelected =
    (!showCopyNameOption || options.copyName) &&
    options.copySeasonText &&
    options.copyLevels &&
    options.copyEvaluators &&
    options.copyCommittees &&
    options.copyErrors &&
    options.copyPassageAndOtherSettings;

  const handleToggleAllSettings = () => {
    const nextState = !isAllSettingsSelected;
    onChange({
      ...options,
      copyName: showCopyNameOption ? nextState : options.copyName,
      copySeasonText: nextState,
      copyLevels: nextState,
      copyEvaluators: nextState,
      copyCommittees: nextState,
      copyErrors: nextState,
      copyPassageAndOtherSettings: nextState,
    });
    if (nextState && onApplyCopiedName) {
      onApplyCopiedName(sourceComp.name);
    }
  };

  const handleCopyEverythingIncludingParticipants = () => {
    onChange({ ...FULL_COPY_SETTINGS_OPTIONS });
    if (onApplyCopiedName) {
      onApplyCopiedName(sourceComp.name);
    }
  };

  const items: Array<{
    key: keyof CopyCompetitionSettingsOptions;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    onExtraToggle?: (checked: boolean) => void;
  }> = [
    ...(showCopyNameOption
      ? [
          {
            key: 'copyName' as const,
            title: 'اسم المسابقة',
            subtitle: sourceComp.name,
            icon: <Tag size={15} className="text-amber-600 dark:text-amber-400 shrink-0" />,
            onExtraToggle: (checked: boolean) => {
              if (checked && onApplyCopiedName) {
                onApplyCopiedName(sourceComp.name);
              }
            },
          },
        ]
      : []),
    {
      key: 'copySeasonText',
      title: 'نص الموسم الرسمي',
      subtitle: sourceComp.seasonText || 'النص الظاهر أعلى التقارير',
      icon: <Award size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />,
    },
    {
      key: 'copyEvaluators',
      title: `أسماء المقيمين وأرقامهم السرية (${evaluatorsCount})`,
      subtitle:
        sourceComp.evaluatorPasswordMode === 'individual'
          ? 'مع الأرقام السرية الخاصة لكل مقيم'
          : `مع كلمة المرور الموحدة (${sourceComp.sharedEvaluatorPassword || '1234'})`,
      icon: <KeyRound size={15} className="text-indigo-600 dark:text-indigo-400 shrink-0" />,
    },
    {
      key: 'copyCommittees',
      title: `توزيع المقيمين في اللجان (${committeesCount} لجنة)`,
      subtitle: 'اللجان وتوزيع المقيمين ورؤساء المستويات واللجان',
      icon: <Users size={15} className="text-sky-600 dark:text-sky-400 shrink-0" />,
    },
    {
      key: 'copyLevels',
      title: `المستويات والمقررات (${levelsCount} مستوى)`,
      subtitle: 'أسماء المستويات والأجزاء وعدد المقاطع والأسطر والدرجة العظمى',
      icon: <Layers size={15} className="text-emerald-700 dark:text-emerald-300 shrink-0" />,
    },
    {
      key: 'copyErrors',
      title: `أزرار الأخطاء ودرجات الخصم (${errorsCount} بند)`,
      subtitle: 'أزرار الأخطاء وتصنيفاتها اللونية وقيم الخصم لكل مستوى',
      icon: <Scale size={15} className="text-rose-600 dark:text-rose-400 shrink-0" />,
    },
    {
      key: 'copyPassageAndOtherSettings',
      title: 'إعدادات المقاطع والشهادة وغيرها',
      subtitle: `نظام المقاطع (${sourceComp.passageMode === 'international' ? 'العالمي' : sourceComp.passageMode === 'manual' ? 'اليدوي' : 'العشوائي'})${manualPassagesCount > 0 ? ` • ${manualPassagesCount} نطاق` : ''} + قالب شهادة الحضور`,
      icon: <BookOpen size={15} className="text-teal-600 dark:text-teal-400 shrink-0" />,
    },
    {
      key: 'copyParticipants',
      title: `كشف المتسابقين (${participantsCount} متسابق)`,
      subtitle: 'نسخ بيانات وأسماء المتسابقين وتوزيعهم دون التقييمات',
      icon: <Sliders size={15} className="text-amber-700 dark:text-amber-300 shrink-0" />,
    },
  ];

  return (
    <div
      className={`rounded-2xl border border-emerald-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 ${
        compact ? 'p-3 space-y-2.5' : 'p-3.5 sm:p-4 space-y-3'
      }`}
    >
      {/* شريط الاختيار الشامل السريع */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
        <div className="min-w-0">
          <div className="text-xs sm:text-sm font-black text-emerald-950 dark:text-emerald-300 flex items-center gap-1.5">
            <Copy size={15} className="shrink-0" />
            <span>تحديد الإعدادات المطلوب نسخها من المسابقة:</span>
          </div>
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mt-0.5">
            يمكنك تحديد عناصر محددة أو اختيار نسخ جميع الإعدادات دفعة واحدة
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleAllSettings}
            className={`min-h-[42px] px-3 py-1.5 rounded-xl font-black text-xs flex items-center gap-1.5 transition cursor-pointer border ${
              isAllSettingsSelected
                ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800'
            }`}
          >
            {isAllSettingsSelected ? <CheckSquare size={15} /> : <Square size={15} />}
            <span>نسخ جميع الإعدادات</span>
          </button>

          {participantsCount > 0 && (
            <button
              type="button"
              onClick={handleCopyEverythingIncludingParticipants}
              className="min-h-[42px] px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:hover:bg-amber-900/50 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800 font-black text-xs flex items-center gap-1.5 transition cursor-pointer"
              title="نسخ جميع الإعدادات مع كشف المتسابقين بالكامل"
            >
              <Check size={14} />
              <span>نسخ الكل + المتسابقين</span>
            </button>
          )}
        </div>
      </div>

      {/* شبكة الخيارات الفردية المتجاوبة للهاتف والحاسوب */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {items.map(item => {
          const checked = Boolean(options[item.key]);
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                const nextVal = !checked;
                onChange({ ...options, [item.key]: nextVal });
                item.onExtraToggle?.(nextVal);
              }}
              className={`min-h-[48px] w-full text-right p-2.5 sm:p-3 rounded-xl border transition flex items-start gap-2.5 cursor-pointer ${
                checked
                  ? 'bg-emerald-50/75 dark:bg-emerald-950/35 border-emerald-400 dark:border-emerald-700 shadow-2xs'
                  : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 hover:border-slate-300'
              }`}
            >
              <span
                className={`mt-0.5 w-5 h-5 rounded-md flex items-center justify-center shrink-0 border transition ${
                  checked
                    ? 'bg-emerald-700 border-emerald-700 text-white'
                    : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 text-transparent'
                }`}
              >
                <Check size={13} strokeWidth={3} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  {item.icon}
                  <span className="text-xs font-black text-slate-900 dark:text-white leading-snug">
                    {item.title}
                  </span>
                </div>
                <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2 leading-snug">
                  {item.subtitle}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
