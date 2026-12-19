import * as XLSX from 'xlsx';
import type {
  Competition,
  CompetitionCommittee,
  CompetitionEvaluation,
  CompetitionEvaluator,
  CompetitionLevel,
  CompetitionParticipant,
  FullBackupData,
  GlobalEvaluator,
  User,
} from '../types';
import { UserRole } from '../types';

/**
 * تحليل واستخراج صفوف جدول البيانات من ورقة عمل إكسل منسقة
 * حيث يتجاوز صفوف الديباجة والعنوان العلوي ويبدأ من الصف الذي يحتوي على أسماء الأعمدة الفعلية
 */
function extractTableRows(ws: XLSX.WorkSheet): Record<string, any>[] {
  const rawRows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1 });
  if (!Array.isArray(rawRows) || rawRows.length === 0) return [];

  // البحث عن صف الرؤوس (Headers)
  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(rawRows.length, 10); i++) {
    const row = rawRows[i];
    if (Array.isArray(row) && row.length > 0) {
      const matchCount = row.filter(
        c =>
          typeof c === 'string' &&
          (c.trim() === 'م' ||
            c.trim() === 'م.' ||
            c.includes('المسابقة') ||
            c.includes('اسم') ||
            c.includes('الاسم') ||
            c.includes('المستوى') ||
            c.includes('المقيم') ||
            c.includes('المتسابق') ||
            c.includes('الطلب') ||
            c.includes('المدني') ||
            c.includes('المصدر') ||
            c.includes('البند'))
      ).length;

      if (matchCount >= 2 || (row.length >= 2 && String(row[0] || '').trim() === 'م')) {
        headerRowIdx = i;
        break;
      }
    }
  }

  if (headerRowIdx === -1) {
    // لم يتم العثور على رأس تقليدي، نستخدم أول صف يحتوي على نص
    headerRowIdx = rawRows.findIndex(r => Array.isArray(r) && r.some(c => typeof c === 'string' && c.trim().length > 0));
    if (headerRowIdx === -1) return [];
  }

  const headerRow = rawRows[headerRowIdx] || [];
  const headers = headerRow.map(h => (h !== undefined && h !== null ? String(h).trim() : ''));

  const resultRows: Record<string, any>[] = [];
  for (let i = headerRowIdx + 1; i < rawRows.length; i++) {
    const dataRow = rawRows[i];
    if (!Array.isArray(dataRow) || dataRow.length === 0) continue;

    // تخطي الصفوف الفارغة بالكامل
    const hasData = dataRow.some(val => val !== undefined && val !== null && String(val).trim().length > 0);
    if (!hasData) continue;

    const rowObj: Record<string, any> = {};
    headers.forEach((h, colIdx) => {
      if (h) {
        rowObj[h] = dataRow[colIdx];
      }
    });

    // تخطي صفوف الملاحظات التوضيحية
    const firstVal = String(Object.values(rowObj)[0] || '');
    if (firstVal.includes('لا توجد') && firstVal.includes('مسجلة')) {
      continue;
    }

    resultRows.push(rowObj);
  }

  return resultRows;
}

/**
 * البحث عن ورقة عمل مطابقة لاسم معين أو نمط منتظم
 */
function findSheet(wb: XLSX.WorkBook, patterns: (string | RegExp)[]): XLSX.WorkSheet | null {
  for (const sheetName of wb.SheetNames) {
    for (const p of patterns) {
      if (typeof p === 'string') {
        if (sheetName.toLowerCase().includes(p.toLowerCase())) {
          return wb.Sheets[sheetName];
        }
      } else if (p.test(sheetName)) {
        return wb.Sheets[sheetName];
      }
    }
  }
  return null;
}

/**
 * استيراد واستعادة النسخة الاحتياطية الكاملة من ملف إكسل (.xlsx / .xls)
 * يدعم كلاً من:
 * 1. استعادة فورية دقيقة 100% عبر الورقة التقنية المدمجة (_SYSTEM_BACKUP_RAW_)
 * 2. تحليل أوراق العمل المنسقة (ملخص المسابقات، المستويات، المقيمين، المتسابقين، التقييمات) واستخراج البيانات بالكامل
 */
export async function importFullBackupFromExcel(
  input: File | ArrayBuffer
): Promise<FullBackupData> {
  const buffer = input instanceof File ? await input.arrayBuffer() : input;
  const wb = XLSX.read(buffer, { type: 'array' });

  if (!wb.SheetNames || wb.SheetNames.length === 0) {
    throw new Error('ملف الإكسل فارغ ولا يحتوي على أي أوراق عمل.');
  }

  // 1. فحص وجود الورقة التقنية المدمجة للنسخة الخام
  const rawSheet = wb.Sheets['_SYSTEM_BACKUP_RAW_'] || wb.Sheets['_BACKUP_RAW_DATA_'];
  if (rawSheet) {
    try {
      const rawAoa = XLSX.utils.sheet_to_json<any[]>(rawSheet, { header: 1 });
      let assembled = '';
      for (const row of rawAoa) {
        if (Array.isArray(row) && row[0] && typeof row[0] === 'string' && !row[0].startsWith('_SYS_')) {
          assembled += row[0];
        }
      }
      if (assembled.trim().startsWith('{')) {
        const parsed = JSON.parse(assembled);
        if (Array.isArray(parsed.competitions) && parsed.competitions.length > 0) {
          return parsed as FullBackupData;
        }
      }
    } catch (err) {
      console.warn('تعذر قراءة الورقة التقنية، سيتم الانتقال للتحليل الذكي لأوراق العمل:', err);
    }
  }

  // 2. التحليل الذكي من أوراق العمل المقروءة بشرياً
  const compsMap = new Map<string, Competition>();
  const globalEvaluators: GlobalEvaluator[] = [];
  const users: User[] = [];

  const getOrCreateComp = (nameRaw?: any): Competition => {
    const name = String(nameRaw || 'المسابقة العامة').trim() || 'المسابقة العامة';
    let comp = compsMap.get(name);
    if (!comp) {
      const cId = `comp_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
      comp = {
        id: cId,
        name,
        seasonText: '',
        isActive: true,
        evaluatorPasswordMode: 'shared',
        sharedEvaluatorPassword: '1234',
        passageMode: 'random',
        levels: [],
        evaluators: [],
        participants: [],
        evaluations: [],
        errors: [],
        manualPassages: [],
      };
      compsMap.set(name, comp);
    }
    return comp;
  };

  // أ. قراءة ورقة "ملخص المسابقات"
  const summaryWs = findSheet(wb, ['ملخص المسابقات', 'ملخص', 'المسابقات']);
  if (summaryWs) {
    const summaryRows = extractTableRows(summaryWs);
    summaryRows.forEach(row => {
      const compName = String(row['اسم المسابقة'] || '').trim();
      if (!compName || compName === '-' || compName.includes('لا توجد مسابقات')) return;

      const comp = getOrCreateComp(compName);
      if (row['الموسم / العام'] && row['الموسم / العام'] !== '-') {
        comp.seasonText = String(row['الموسم / العام']).trim();
      }
      const statusText = String(row['الحالة'] || '');
      comp.isActive = statusText.includes('النشطة') || !statusText.includes('غير نشطة');

      const pwdModeText = String(row['نظام كلمة المرور'] || '');
      if (pwdModeText.includes('فردية')) {
        comp.evaluatorPasswordMode = 'individual';
      } else {
        comp.evaluatorPasswordMode = 'shared';
        const match = pwdModeText.match(/\(([^)]+)\)/);
        if (match && match[1]) {
          comp.sharedEvaluatorPassword = match[1].trim();
        }
      }

      const passModeText = String(row['نمط اختيار المقاطع'] || '');
      if (passModeText.includes('يدوية')) {
        comp.passageMode = 'manual';
      } else if (passModeText.includes('دولية')) {
        comp.passageMode = 'international';
      } else {
        comp.passageMode = 'random';
      }
    });
  }

  // ب. قراءة ورقة "المستويات واللجان"
  const levelsWs = findSheet(wb, ['المستويات واللجان', 'المستويات', 'اللجان']);
  if (levelsWs) {
    const levelRows = extractTableRows(levelsWs);
    levelRows.forEach(row => {
      const compName = row['المسابقة'] || row['اسم المسابقة'];
      const comp = getOrCreateComp(compName);

      const lvlName = String(row['اسم المستوى'] || '').trim();
      if (!lvlName || lvlName === '-') return;

      let lvl = comp.levels.find(l => l.name === lvlName);
      if (!lvl) {
        lvl = {
          id: comp.levels.length + 1,
          name: lvlName,
          juzsOrSurahs: String(row['المقرر / الأجزاء'] || ''),
          maxScore: Number(row['الدرجة العظمى']) || 100,
          segmentsCount: Number(row['عدد المقاطع']) || 3,
          linesPerSegment: Number(row['أسطر المقطع']) || 7,
          committees: [],
          errors: [],
        };
        comp.levels.push(lvl);
      }

      const commName = String(row['اسم اللجنة'] || '').trim();
      if (commName && commName !== '-' && !commName.includes('بدون تقسيم')) {
        lvl.committees = lvl.committees || [];
        let cm = lvl.committees.find(c => c.name === commName);
        if (!cm) {
          cm = {
            id: lvl.committees.length + 1,
            name: commName,
            evaluatorIds: [],
          };
          lvl.committees.push(cm);
        }
      }
    });
  }

  // ج. قراءة ورقة "المقيمون والصلاحيات"
  const evalWs = findSheet(wb, ['المقيمون والصلاحيات', 'المقيمون', 'المقيمين', 'الصلاحيات']);
  if (evalWs) {
    const evalRows = extractTableRows(evalWs);
    evalRows.forEach(row => {
      const evName = String(row['اسم المقيم'] || '').trim();
      if (!evName || evName === '-') return;

      const source = String(row['المصدر'] || '').trim();
      const pin = String(row['رمز الدخول (PIN)'] || '').trim();
      const notes = row['ملاحظات'] && row['ملاحظات'] !== '-' ? String(row['ملاحظات']).trim() : undefined;

      if (source === 'الدليل العام للمقيمين') {
        if (!globalEvaluators.some(g => g.name === evName)) {
          globalEvaluators.push({
            id: globalEvaluators.length + 1,
            name: evName,
            pin: pin && pin !== '-' ? pin : '1234',
            notes,
            createdAt: Date.now(),
          });
        }
      } else if (source === 'حسابات النظام') {
        const role = String(row['الصفة'] || '').includes('مشرف') ? UserRole.SUPERVISOR : UserRole.COMPETITION_EVALUATOR;
        if (!users.some(u => u.name === evName)) {
          users.push({
            id: users.length + 1,
            name: evName,
            role,
          });
        }
      } else {
        const comp = getOrCreateComp(source);
        let ev = comp.evaluators.find(e => e.name === evName);
        if (!ev) {
          ev = {
            id: comp.evaluators.length + 1,
            name: evName,
            pin: pin && pin !== '-' ? pin : '1234',
            levelIds: [],
            allowedEditLevelIds: [],
          };
          comp.evaluators.push(ev);
        }

        // مطابقة المستويات المخصصة
        const assignedLevelsStr = String(row['المستويات المخصصة'] || '');
        if (assignedLevelsStr && assignedLevelsStr !== 'الكل / غير محدد' && assignedLevelsStr !== '-') {
          const names = assignedLevelsStr.split('،').map(s => s.trim());
          names.forEach(n => {
            const matchedLvl = comp.levels.find(l => l.name === n);
            if (matchedLvl && !ev!.levelIds.includes(matchedLvl.id)) {
              ev!.levelIds.push(matchedLvl.id);
            }
          });
        }

        // مطابقة صلاحية تعديل النتائج
        const editLevelsStr = String(row['صلاحية تعديل النتائج'] || '');
        if (editLevelsStr && editLevelsStr !== 'لا يوجد' && editLevelsStr !== '-') {
          const names = editLevelsStr.split('،').map(s => s.trim());
          names.forEach(n => {
            const matchedLvl = comp.levels.find(l => l.name === n);
            if (matchedLvl && !ev!.allowedEditLevelIds!.includes(matchedLvl.id)) {
              ev!.allowedEditLevelIds!.push(matchedLvl.id);
            }
          });
        }
      }
    });
  }

  // د. قراءة ورقة "المتسابقون"
  const partWs = findSheet(wb, ['المتسابقون', 'المتسابقين', 'المشاركون', 'المشاركين']);
  if (partWs) {
    const partRows = extractTableRows(partWs);
    partRows.forEach(row => {
      const pName = String(row['الاسم الكامل'] || row['اسم المتسابق'] || '').trim();
      if (!pName || pName === '-') return;

      const compName = row['المسابقة'] || row['اسم المسابقة'];
      const comp = getOrCreateComp(compName);

      const lvlName = String(row['مستوى المشاركة'] || row['المستوى'] || '').trim();
      let matchedLevel = comp.levels.find(l => l.name === lvlName);
      if (!matchedLevel && lvlName) {
        matchedLevel = {
          id: comp.levels.length + 1,
          name: lvlName,
          juzsOrSurahs: String(row['المقرر / الأجزاء'] || ''),
          maxScore: 100,
          segmentsCount: 3,
          linesPerSegment: 7,
          committees: [],
          errors: [],
        };
        comp.levels.push(matchedLevel);
      }

      const commName = String(row['اللجنة'] || '').trim();
      let matchedCommittee: CompetitionCommittee | undefined;
      if (matchedLevel && commName && commName !== '-') {
        matchedLevel.committees = matchedLevel.committees || [];
        matchedCommittee = matchedLevel.committees.find(c => c.name === commName);
        if (!matchedCommittee) {
          matchedCommittee = {
            id: matchedLevel.committees.length + 1,
            name: commName,
            evaluatorIds: [],
          };
          matchedLevel.committees.push(matchedCommittee);
        }
      }

      const partObj: CompetitionParticipant = {
        id: comp.participants.length + 1,
        name: pName,
        levelId: matchedLevel?.id || 1,
        committeeId: matchedCommittee?.id,
        requestNumber: row['رقم الطلب'] && row['رقم الطلب'] !== '-' ? String(row['رقم الطلب']).trim() : undefined,
        civilId: row['الرقم المدني'] && row['الرقم المدني'] !== '-' ? String(row['الرقم المدني']).trim() : undefined,
        phone: row['رقم الهاتف'] && row['رقم الهاتف'] !== '-' ? String(row['رقم الهاتف']).trim() : undefined,
        gender: row['الجنس'] && row['الجنس'] !== '-' ? String(row['الجنس']).trim() : undefined,
        wilayat: row['الولاية'] && row['الولاية'] !== '-' ? String(row['الولاية']).trim() : undefined,
        juzsOrSurahs: row['المقرر / الأجزاء'] && row['المقرر / الأجزاء'] !== '-' ? String(row['المقرر / الأجزاء']).trim() : undefined,
        registrationDate: row['تاريخ التسجيل'] && row['تاريخ التسجيل'] !== '-' ? String(row['تاريخ التسجيل']).trim() : undefined,
        isUnmemorized: String(row['حالة الحفظ'] || '').includes('غير حافظ'),
      };

      comp.participants.push(partObj);
    });
  }

  // هـ. قراءة ورقة "التقييمات والنتائج"
  const evalResWs = findSheet(wb, ['التقييمات والنتائج', 'التقييمات', 'النتائج']);
  if (evalResWs) {
    const evalResultRows = extractTableRows(evalResWs);
    evalResultRows.forEach(row => {
      const compName = row['المسابقة'] || row['اسم المسابقة'];
      const comp = getOrCreateComp(compName);

      const pName = String(row['اسم المتسابق'] || '').trim();
      const civilId = String(row['الرقم المدني'] || '').trim();
      const reqNum = String(row['رقم الطلب'] || '').trim();

      // البحث عن المتسابق
      let matchedPart = comp.participants.find(
        p =>
          (civilId && civilId !== '-' && p.civilId === civilId) ||
          (reqNum && reqNum !== '-' && p.requestNumber === reqNum) ||
          (pName && p.name === pName)
      );

      if (!matchedPart && pName) {
        matchedPart = {
          id: comp.participants.length + 1,
          name: pName,
          civilId: civilId && civilId !== '-' ? civilId : undefined,
          requestNumber: reqNum && reqNum !== '-' ? reqNum : undefined,
          levelId: 1,
        };
        comp.participants.push(matchedPart);
      }
      if (!matchedPart) return;

      const lvlName = String(row['مستوى المشاركة'] || '').trim();
      const matchedLvl = comp.levels.find(l => l.name === lvlName) || comp.levels[0];

      const evName = String(row['المقيم المعتمد'] || row['المقيم'] || '').trim();
      let matchedEv = comp.evaluators.find(e => e.name === evName);
      if (!matchedEv && evName) {
        matchedEv = {
          id: comp.evaluators.length + 1,
          name: evName,
          levelIds: matchedLvl ? [matchedLvl.id] : [],
        };
        comp.evaluators.push(matchedEv);
      }

      // استخراج درجات المقاطع
      const segments: any[] = [];
      Object.keys(row).forEach(k => {
        const segMatch = k.match(/تقييم:\s*م(\d+)/i) || k.match(/^م(\d+)$/i);
        if (segMatch && segMatch[1]) {
          const segNum = Number(segMatch[1]);
          const rawScore = row[k];
          const scoreNum = Number(rawScore);
          const isSegUnmemorized = String(rawScore).includes('غير حافظ') || rawScore === '0' || rawScore === 0;
          segments.push({
            segmentNumber: segNum,
            score: Number.isFinite(scoreNum) ? scoreNum : 0,
            errorsCount: {},
            isUnmemorized: isSegUnmemorized && String(row['حالة الحفظ'] || '').includes('غير حافظ'),
          });
        }
      });
      segments.sort((a, b) => a.segmentNumber - b.segmentNumber);

      const totalScoreRaw = row['المتوسط / درجة التقييم'] ?? row['الدرجة'] ?? row['الدرجة النهائية'];
      const isUnmemorized =
        String(row['حالة الحفظ'] || '').includes('غير حافظ') ||
        String(totalScoreRaw).includes('غير حافظ');
      const totalScoreNum = Number(totalScoreRaw);

      const evalObj: CompetitionEvaluation = {
        id: comp.evaluations.length + 1,
        participantId: matchedPart.id,
        evaluatorId: matchedEv?.id || 1,
        evaluatorName: matchedEv?.name || evName || 'مقيم معتمد',
        levelId: matchedLvl ? matchedLvl.id : matchedPart.levelId,
        segments: segments.length > 0 ? segments : [{ segmentNumber: 1, score: totalScoreNum || 0, errorsCount: {} }],
        totalScore: isUnmemorized ? 0 : Number.isFinite(totalScoreNum) ? totalScoreNum : 0,
        timestamp: Date.now(),
        notes: row['الملاحظات'] && row['الملاحظات'] !== '-' ? String(row['الملاحظات']).trim() : undefined,
        isUnmemorized,
      };

      comp.evaluations.push(evalObj);
    });
  }

  // و. قراءة ورقة "الخصومات والمقاطع"
  const configWs = findSheet(wb, ['الخصومات والمقاطع', 'الخصومات', 'المقاطع', 'بنود الخصم']);
  if (configWs) {
    const configRows = extractTableRows(configWs);
    configRows.forEach(row => {
      const compName = row['المسابقة'] || row['اسم المسابقة'];
      const comp = getOrCreateComp(compName);

      const type = String(row['النوع'] || '').trim();
      const scope = String(row['النطاق'] || '').trim();
      const itemName = String(row['البند / الوصف'] || '').trim();
      const itemVal = Number(row['القيمة / التفاصيل']) || 0;
      const category = row['التصنيف'] && row['التصنيف'] !== '-' ? String(row['التصنيف']).trim() : undefined;

      if (type.includes('خصم')) {
        const errorItem = {
          id: (comp.errors?.length || 0) + 1,
          name: itemName,
          deduction: itemVal,
          category,
        };
        if (scope.includes('عام') || !scope) {
          comp.errors = comp.errors || [];
          comp.errors.push(errorItem);
        } else {
          const matchedLvl = comp.levels.find(l => l.name === scope);
          if (matchedLvl) {
            matchedLvl.errors = matchedLvl.errors || [];
            matchedLvl.errors.push(errorItem);
          } else {
            comp.errors = comp.errors || [];
            comp.errors.push(errorItem);
          }
        }
      }
    });
  }

  const parsedComps = Array.from(compsMap.values());
  if (parsedComps.length === 0) {
    throw new Error(
      'لم يتم العثور على أوراق عمل أو بيانات مسابقات متوافقة داخل ملف الإكسل. يرجى التأكد من اختيار ملف النسخة الاحتياطية الصحيح.'
    );
  }

  // تحديد المسابقة النشطة تلقائياً
  const activeComp = parsedComps.find(c => c.isActive) || parsedComps[0];

  return {
    version: '3.0-excel-restored',
    exportedAt: new Date().toISOString(),
    competitions: parsedComps,
    globalEvaluators,
    users,
    customLogo: null,
    activeCompetitionId: activeComp ? activeComp.id : null,
  };
}
