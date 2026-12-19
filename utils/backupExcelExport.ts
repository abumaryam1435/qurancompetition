import type { Competition, GlobalEvaluator, User } from '../types';
import XLSXStyle from 'xlsx-js-style';
import {
  appendStyledSheet,
  createStyledSheetFromRows,
  createStyledWorkbook,
  writeStyledWorkbookFile,
} from './excelStyledExport';
import { importFullBackupFromExcel } from './backupExcelImport';

export { importFullBackupFromExcel };

export interface StyledBackupExcelOptions {
  appName: string;
  activeCompetitionId: string | null;
  competitions: Competition[];
  globalEvaluators: GlobalEvaluator[];
  users: User[];
  customLogo?: string | null;
  supervisorPassword?: string;
  setupPdfColumns?: Record<string, any>;
  darkMode?: boolean;
}

function formatDateTimeAr(ts?: number | string): string {
  if (!ts) return '-';
  const d = typeof ts === 'number' ? new Date(ts) : new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleString('ar-OM', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getGradeLabel(pct: number, isUnmemorized?: boolean): string {
  if (isUnmemorized) return 'غير حافظ';
  if (pct >= 90) return 'ممتاز';
  if (pct >= 80) return 'جيد جداً';
  if (pct >= 70) return 'جيد';
  if (pct >= 60) return 'مقبول';
  return 'ضعيف';
}

export function exportFullBackupToStyledExcel(options: StyledBackupExcelOptions): {
  fileName: string;
  competitionsCount: number;
  levelsCount: number;
  committeesCount: number;
  participantsCount: number;
  evaluationsCount: number;
} {
  const { appName, activeCompetitionId, competitions, globalEvaluators, users } = options;
  const safeComps = Array.isArray(competitions) ? competitions : [];
  const safeGlobalEvals = Array.isArray(globalEvaluators) ? globalEvaluators : [];
  const safeUsers = Array.isArray(users) ? users : [];

  const wb = createStyledWorkbook();
  const exportTimeStr = formatDateTimeAr(Date.now());
  const dateStr = new Date().toISOString().slice(0, 10);

  let totalLevels = 0;
  let totalCommittees = 0;
  let totalParticipants = 0;
  let totalEvaluations = 0;

  // 1. ورقة ملخص المسابقات والإعدادات
  const summaryRows: Record<string, any>[] = safeComps.map((comp, idx) => {
    const lvls = comp.levels || [];
    const committeesCount = lvls.reduce(
      (sum, l) => sum + (Array.isArray(l.committees) ? l.committees.length : 0),
      0
    );
    const partsCount = (comp.participants || []).length;
    const evalsCount = (comp.evaluations || []).length;
    totalLevels += lvls.length;
    totalCommittees += committeesCount;
    totalParticipants += partsCount;
    totalEvaluations += evalsCount;

    const isActive =
      String(comp.id) === String(activeCompetitionId) || Boolean(comp.isActive);

    return {
      م: idx + 1,
      'اسم المسابقة': comp.name || '-',
      'الموسم / العام': comp.seasonText || '-',
      'الحالة': isActive ? 'المسابقة النشطة' : 'غير نشطة',
      'عدد المستويات': lvls.length,
      'عدد اللجان': committeesCount,
      'عدد المقيمين': (comp.evaluators || []).length,
      'عدد المتسابقين': partsCount,
      'عدد التقييمات': evalsCount,
      'نظام كلمة المرور':
        comp.evaluatorPasswordMode === 'individual'
          ? 'فردية لكل مقيم'
          : `موحدة (${comp.sharedEvaluatorPassword || '1234'})`,
      'نمط اختيار المقاطع':
        comp.passageMode === 'manual'
          ? 'مقاطع يدوية محددة'
          : comp.passageMode === 'international'
          ? 'نظام قرعة دولية'
          : 'عشوائي متوازن',
    };
  });

  const summarySheet = createStyledSheetFromRows(
    summaryRows.length > 0
      ? summaryRows
      : [{ الملاحظة: 'لا توجد مسابقات مسجلة حالياً في التطبيق' }],
    {
      titleBanner: `${appName || 'تقييم المسابقات القرآنية'} — النسخة الاحتياطية الشاملة المنسقة`,
      subtitleBanner: `تاريخ التصدير: ${exportTimeStr} | المسابقات: ${safeComps.length} | المستويات: ${totalLevels} | اللجان: ${totalCommittees} | المتسابقون: ${totalParticipants} | التقييمات: ${totalEvaluations} | المقيمون بالدليل العام: ${safeGlobalEvals.length}`,
      theme: {
        bannerBg: '09152C',
        bannerFg: 'FDE68A',
        headerBg: '064E3B',
        headerFg: 'FFFFFF',
      },
    }
  );
  appendStyledSheet(wb, summarySheet, 'ملخص المسابقات', 1);

  // 2. ورقة المستويات واللجان
  const levelRows: Record<string, any>[] = [];
  safeComps.forEach(comp => {
    const evalMap = new Map<number, string>();
    (comp.evaluators || []).forEach(ev => evalMap.set(Number(ev.id), ev.name));

    (comp.levels || []).forEach((lvl, lIdx) => {
      const headName = lvl.headEvaluatorId
        ? evalMap.get(Number(lvl.headEvaluatorId)) || `#${lvl.headEvaluatorId}`
        : '-';
      const committees = Array.isArray(lvl.committees) ? lvl.committees : [];

      if (committees.length === 0) {
        levelRows.push({
          م: levelRows.length + 1,
          المسابقة: comp.name,
          'اسم المستوى': lvl.name || `المستوى ${lIdx + 1}`,
          'المقرر / الأجزاء': lvl.juzsOrSurahs || '-',
          'الدرجة العظمى': lvl.maxScore ?? 100,
          'عدد المقاطع': lvl.segmentsCount ?? 3,
          'أسطر المقطع': lvl.linesPerSegment ?? '-',
          'رئيس المستوى': headName,
          'اسم اللجنة': 'لجنة عامة (بدون تقسيم)',
          'رئيس اللجنة': '-',
          'مقيمو اللجنة': '-',
        });
      } else {
        committees.forEach(cm => {
          const cmHead = cm.headEvaluatorId
            ? evalMap.get(Number(cm.headEvaluatorId)) || `#${cm.headEvaluatorId}`
            : '-';
          const cmMembers = (cm.evaluatorIds || [])
            .map(id => evalMap.get(Number(id)) || `#${id}`)
            .join('، ');
          levelRows.push({
            م: levelRows.length + 1,
            المسابقة: comp.name,
            'اسم المستوى': lvl.name || `المستوى ${lIdx + 1}`,
            'المقرر / الأجزاء': lvl.juzsOrSurahs || '-',
            'الدرجة العظمى': lvl.maxScore ?? 100,
            'عدد المقاطع': lvl.segmentsCount ?? 3,
            'أسطر المقطع': lvl.linesPerSegment ?? '-',
            'رئيس المستوى': headName,
            'اسم اللجنة': cm.name || `لجنة ${cm.id}`,
            'رئيس اللجنة': cmHead,
            'مقيمو اللجنة': cmMembers || '-',
          });
        });
      }
    });
  });

  const levelsSheet = createStyledSheetFromRows(levelRows, {
    titleBanner: 'تفاصيل المستويات وتوزيع اللجان ورؤساء المستويات',
    subtitleBanner: `إجمالي السجلات: ${levelRows.length}`,
    theme: {
      bannerBg: '1E3A8A',
      bannerFg: 'FDE68A',
      headerBg: '1D4ED8',
      headerFg: 'FFFFFF',
    },
  });
  appendStyledSheet(wb, levelsSheet, 'المستويات واللجان', 2);

  // 3. ورقة المقيمين والدليل العام والمستخدمين
  const evaluatorRows: Record<string, any>[] = [];
  safeComps.forEach(comp => {
    const levelMap = new Map<number, string>();
    (comp.levels || []).forEach(l => levelMap.set(Number(l.id), l.name));

    const headLevelIds = new Map<number, string[]>();
    (comp.levels || []).forEach(l => {
      if (l.headEvaluatorId) {
        const arr = headLevelIds.get(Number(l.headEvaluatorId)) || [];
        arr.push(l.name);
        headLevelIds.set(Number(l.headEvaluatorId), arr);
      }
    });

    (comp.evaluators || []).forEach(ev => {
      const assignedLevels = (ev.levelIds || [])
        .map(id => levelMap.get(Number(id)) || `#${id}`)
        .join('، ');
      const editLevels = (ev.allowedEditLevelIds || [])
        .map(id => levelMap.get(Number(id)) || `#${id}`)
        .join('، ');
      const headOf = headLevelIds.get(Number(ev.id)) || [];

      evaluatorRows.push({
        م: evaluatorRows.length + 1,
        المصدر: comp.name,
        'اسم المقيم': ev.name,
        الصفة: headOf.length > 0 ? `رئيس مستوى (${headOf.join('، ')})` : 'مقيم معتمد',
        'المستويات المخصصة': assignedLevels || 'الكل / غير محدد',
        'صلاحية تعديل النتائج': editLevels || 'لا يوجد',
        'رمز الدخول (PIN)':
          comp.evaluatorPasswordMode === 'individual'
            ? ev.pin || '-'
            : comp.sharedEvaluatorPassword || '1234',
        ملاحظات: '-',
      });
    });
  });

  safeGlobalEvals.forEach(ge => {
    evaluatorRows.push({
      م: evaluatorRows.length + 1,
      المصدر: 'الدليل العام للمقيمين',
      'اسم المقيم': ge.name,
      الصفة: 'مقيم في الدليل العام',
      'المستويات المخصصة': '-',
      'صلاحية تعديل النتائج': '-',
      'رمز الدخول (PIN)': ge.pin || '-',
      ملاحظات: ge.notes || '-',
    });
  });

  safeUsers.forEach(u => {
    evaluatorRows.push({
      م: evaluatorRows.length + 1,
      المصدر: 'حسابات النظام',
      'اسم المقيم': u.name,
      الصفة: u.role === 'supervisor' ? 'مشرف عام' : 'حساب مقيم مسابقة',
      'المستويات المخصصة': u.competitionId ? `مسابقة #${u.competitionId}` : '-',
      'صلاحية تعديل النتائج': u.role === 'supervisor' ? 'صلاحية كاملة' : '-',
      'رمز الدخول (PIN)': '-',
      ملاحظات: '-',
    });
  });

  const evaluatorsSheet = createStyledSheetFromRows(evaluatorRows, {
    titleBanner: 'سجل المقيمين والصلاحيات والدليل العام وحسابات النظام',
    subtitleBanner: `إجمالي السجلات: ${evaluatorRows.length}`,
    theme: {
      bannerBg: '4C1D95',
      bannerFg: 'FDE68A',
      headerBg: '6D28D9',
      headerFg: 'FFFFFF',
    },
  });
  appendStyledSheet(wb, evaluatorsSheet, 'المقيمون والصلاحيات', 3);

  // 4. ورقة المتسابقين
  const participantRows: Record<string, any>[] = [];
  safeComps.forEach(comp => {
    const levelMap = new Map<number, string>();
    const committeeMap = new Map<number, string>();
    (comp.levels || []).forEach(l => {
      levelMap.set(Number(l.id), l.name);
      (l.committees || []).forEach(c => committeeMap.set(Number(c.id), c.name));
    });

    (comp.participants || []).forEach((p, idx) => {
      const levelName = levelMap.get(Number(p.levelId)) || `مستوى #${p.levelId}`;
      const committeeName = p.committeeId
        ? committeeMap.get(Number(p.committeeId)) || `لجنة #${p.committeeId}`
        : '-';
      const pEvals = (comp.evaluations || []).filter(
        e => Number(e.participantId) === Number(p.id)
      );
      const pEvalsCount = pEvals.length;
      const pIsUnmemorized =
        pEvalsCount > 0 &&
        pEvals.some(
          e =>
            Boolean(e.isUnmemorized) ||
            ((e.segments || []).length > 0 &&
              (e.segments || []).every(s => Boolean(s.isUnmemorized)))
        );

      participantRows.push({
        م: idx + 1,
        المسابقة: comp.name,
        'رقم الطلب': p.requestNumber || '-',
        'الاسم الكامل': p.name || '-',
        'الرقم المدني': p.civilId || '-',
        'رقم الهاتف': p.phone || '-',
        الجنس: p.gender || '-',
        الولاية: p.wilayat || '-',
        'مستوى المشاركة': levelName,
        اللجنة: committeeName,
        'المقرر / الأجزاء': p.juzsOrSurahs || '-',
        'تاريخ التسجيل': p.registrationDate || '-',
        'عدد التقييمات': pEvalsCount,
        'حالة الحفظ': pIsUnmemorized
          ? 'غير حافظ'
          : pEvalsCount > 0
          ? 'تم التقييم'
          : 'بانتظار التقييم',
      });
    });
  });

  const participantsSheet = createStyledSheetFromRows(participantRows, {
    titleBanner: 'بيانات المتسابقين الكاملة في جميع المسابقات',
    subtitleBanner: `إجمالي المتسابقين: ${participantRows.length}`,
    theme: {
      bannerBg: '064E3B',
      bannerFg: 'FDE68A',
      headerBg: '047857',
      headerFg: 'FFFFFF',
    },
  });
  appendStyledSheet(wb, participantsSheet, 'المتسابقون', 4);

  // 5. ورقة التقييمات والنتائج التفصيلية
  const maxSegments = Math.max(
    1,
    ...safeComps.flatMap(c => (c.levels || []).map(l => Number(l.segmentsCount || 3))),
    ...safeComps.flatMap(c =>
      (c.evaluations || []).map(e => (Array.isArray(e.segments) ? e.segments.length : 1))
    )
  );

  const evaluationRows: Record<string, any>[] = [];
  safeComps.forEach(comp => {
    const partMap = new Map<number, (typeof comp.participants)[number]>();
    (comp.participants || []).forEach(p => partMap.set(Number(p.id), p));

    const levelMap = new Map<number, (typeof comp.levels)[number]>();
    (comp.levels || []).forEach(l => levelMap.set(Number(l.id), l));

    const evalMap = new Map<number, string>();
    (comp.evaluators || []).forEach(ev => evalMap.set(Number(ev.id), ev.name));

    (comp.evaluations || []).forEach(ev => {
      const part = partMap.get(Number(ev.participantId));
      const lvl = levelMap.get(Number(ev.levelId));
      const maxScore = Number(lvl?.maxScore || 100);
      const totalScore = ev.isUnmemorized ? 0 : Number(ev.totalScore ?? 0);
      const pct = maxScore > 0 ? Number(((totalScore / maxScore) * 100).toFixed(2)) : 0;

      const rowObj: Record<string, any> = {
        م: evaluationRows.length + 1,
        المسابقة: comp.name,
        'رقم الطلب': part?.requestNumber || '-',
        'اسم المتسابق': part?.name || `متسابق #${ev.participantId}`,
        'الرقم المدني': part?.civilId || '-',
        الولاية: part?.wilayat || '-',
        'مستوى المشاركة': lvl?.name || `مستوى #${ev.levelId}`,
        'المقيم المعتمد':
          ev.evaluatorName || evalMap.get(Number(ev.evaluatorId)) || `مقيم #${ev.evaluatorId}`,
      };

      for (let sIdx = 0; sIdx < maxSegments; sIdx++) {
        const seg = (ev.segments || []).find(
          (s, i) => Number(s.segmentNumber || i + 1) === sIdx + 1
        );
        rowObj[`تقييم: م${sIdx + 1}`] = ev.isUnmemorized
          ? 0
          : seg
          ? seg.isUnmemorized
            ? 0
            : seg.score ?? '-'
          : '-';
      }

      rowObj['الدرجة العظمى'] = maxScore;
      rowObj['المتوسط / درجة التقييم'] = ev.isUnmemorized ? 'غير حافظ (0)' : totalScore;
      rowObj['النسبة المئوية'] = ev.isUnmemorized ? '0%' : `${pct}%`;
      rowObj['حالة الحفظ'] = ev.isUnmemorized ? 'غير حافظ' : 'حافظ';
      rowObj['التقدير العام'] = getGradeLabel(pct, ev.isUnmemorized);
      rowObj['الملاحظات'] = ev.notes ? String(ev.notes).trim() : '-';
      rowObj['تاريخ التقييم'] = formatDateTimeAr(ev.timestamp);

      evaluationRows.push(rowObj);
    });
  });

  const evaluationsSheet = createStyledSheetFromRows(evaluationRows, {
    titleBanner: 'سجل التقييمات والنتائج التفصيلية لجميع المتسابقين',
    subtitleBanner: `إجمالي التقييمات المسجلة: ${evaluationRows.length}`,
    theme: {
      bannerBg: '78350F',
      bannerFg: 'FEF3C7',
      headerBg: 'B45309',
      headerFg: 'FFFFFF',
    },
  });
  appendStyledSheet(wb, evaluationsSheet, 'التقييمات والنتائج', 5);

  // 6. ورقة بنود الخصم والمقاطع اليدوية (إن وجدت)
  const configRows: Record<string, any>[] = [];
  safeComps.forEach(comp => {
    (comp.errors || []).forEach(err => {
      configRows.push({
        م: configRows.length + 1,
        المسابقة: comp.name,
        النطاق: 'المسابقة (عام)',
        النوع: 'بند خصم',
        'البند / الوصف': err.name,
        'القيمة / التفاصيل': err.deduction,
        التصنيف: err.category || '-',
      });
    });
    (comp.levels || []).forEach(lvl => {
      (lvl.errors || []).forEach(err => {
        configRows.push({
          م: configRows.length + 1,
          المسابقة: comp.name,
          النطاق: lvl.name,
          النوع: 'بند خصم بالمستوى',
          'البند / الوصف': err.name,
          'القيمة / التفاصيل': err.deduction,
          التصنيف: err.category || '-',
        });
      });
    });
    (comp.manualPassages || []).forEach(mp => {
      configRows.push({
        م: configRows.length + 1,
        المسابقة: comp.name,
        النطاق: `الجزء ${mp.juzNumber}`,
        النوع: 'مقطع يدوي',
        'البند / الوصف': `سورة ${mp.startSurahId} آية ${mp.startAyah} ← سورة ${mp.endSurahId} آية ${mp.endAyah}`,
        'القيمة / التفاصيل': mp.notes || '-',
        التصنيف: 'مقاطع محددة',
      });
    });
  });

  if (configRows.length > 0) {
    const configSheet = createStyledSheetFromRows(configRows, {
      titleBanner: 'بنود الخصم والمقاطع اليدوية المحددة',
      subtitleBanner: `إجمالي البنود: ${configRows.length}`,
      theme: {
        bannerBg: '134E4A',
        bannerFg: 'FDE68A',
        headerBg: '0F766E',
        headerFg: 'FFFFFF',
      },
    });
    appendStyledSheet(wb, configSheet, 'الخصومات والمقاطع', 6);
  }

  // 7. ورقة تقنية مدمجة لحفظ البيانات الخام لضمان استعادة فورية دقيقة 100%
  try {
    const rawBackupPayload = {
      version: '3.0-competitions-complete',
      exportedAt: new Date().toISOString(),
      appName,
      customLogo: options.customLogo ?? null,
      supervisorPassword: options.supervisorPassword,
      activeCompetitionId,
      darkMode: options.darkMode,
      setupPdfColumns: options.setupPdfColumns,
      competitions: safeComps,
      globalEvaluators: safeGlobalEvals,
      users: safeUsers,
    };
    const rawStr = JSON.stringify(rawBackupPayload);
    const CHUNK_SIZE = 25000;
    const chunkRows: any[][] = [['_SYS_BACKUP_CHUNK_']];
    for (let i = 0; i < rawStr.length; i += CHUNK_SIZE) {
      chunkRows.push([rawStr.slice(i, i + CHUNK_SIZE)]);
    }
    const rawSheet = XLSXStyle.utils.aoa_to_sheet(chunkRows);
    appendStyledSheet(wb, rawSheet, '_SYSTEM_BACKUP_RAW_', 7);
  } catch (err) {
    console.warn('Could not append raw backup sheet:', err);
  }

  const fileName = `نسخة_احتياطية_شاملة_المسابقات_واللجان_${dateStr}.xlsx`;
  writeStyledWorkbookFile(wb, fileName);

  return {
    fileName,
    competitionsCount: safeComps.length,
    levelsCount: totalLevels,
    committeesCount: totalCommittees,
    participantsCount: totalParticipants,
    evaluationsCount: totalEvaluations,
  };
}
