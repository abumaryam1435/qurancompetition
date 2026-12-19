import * as XLSX from 'xlsx';
import {
  Competition,
  CompetitionCommittee,
  CompetitionLevel,
  CompetitionParticipant,
} from '../types';
import officialRosterRaw from './dhahirahOfficialRoster.json';
import {
  DEFAULT_ERROR_CATEGORIES,
  DEFAULT_COMPETITION_ERRORS,
} from './juzUtils';

export interface OfficialRosterEntry {
  name: string;
  civilId: string;
  phone: string;
  gender: string;
  wilayat: string;
  levelNumber: number;
  levelName: string;
  committeeId: number;
  committeeLabel: string;
}

export const OFFICIAL_DHAHIRAH_ROSTER: OfficialRosterEntry[] =
  officialRosterRaw as OfficialRosterEntry[];

/**
 * تطبيع الرقم المدني (تحويل الأرقام العربية/الفارسية وإزالة المسافات والكسور العشرية)
 */
export function normalizeDhahirahCivilId(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let str = String(raw).trim();
  if (!str) return '';
  str = str
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/\.0+$/, '')
    .replace(/[^\d]/g, '');
  return str;
}

/**
 * تطبيع الاسم العربي للمطابقة الدقيقة حتى عند اختلاف الهمزات أو التاء المربوطة أو التشكيل
 */
export function normalizeDhahirahArabicName(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .trim()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');
}

const stripLeadingZeros = (s: string) => s.replace(/^0+/, '');

// بناء فهارس سريعة مباشرة من ملف «الكشف حسب اللجان.xlsx» المعتمد (526 متسابقاً)
export const LEVEL_5_COMMITTEE_1_CIVIL_IDS = new Set<string>(
  OFFICIAL_DHAHIRAH_ROSTER.filter(r => r.levelNumber === 5 && r.committeeId === 1)
    .map(r => normalizeDhahirahCivilId(r.civilId))
    .filter(Boolean)
);
export const LEVEL_5_COMMITTEE_2_CIVIL_IDS = new Set<string>(
  OFFICIAL_DHAHIRAH_ROSTER.filter(r => r.levelNumber === 5 && r.committeeId === 2)
    .map(r => normalizeDhahirahCivilId(r.civilId))
    .filter(Boolean)
);
export const LEVEL_5_COMMITTEE_3_CIVIL_IDS = new Set<string>(
  OFFICIAL_DHAHIRAH_ROSTER.filter(r => r.levelNumber === 5 && r.committeeId === 3)
    .map(r => normalizeDhahirahCivilId(r.civilId))
    .filter(Boolean)
);
export const LEVEL_6_COMMITTEE_1_CIVIL_IDS = new Set<string>(
  OFFICIAL_DHAHIRAH_ROSTER.filter(r => r.levelNumber === 6 && r.committeeId === 1)
    .map(r => normalizeDhahirahCivilId(r.civilId))
    .filter(Boolean)
);
export const LEVEL_6_COMMITTEE_2_CIVIL_IDS = new Set<string>(
  OFFICIAL_DHAHIRAH_ROSTER.filter(r => r.levelNumber === 6 && r.committeeId === 2)
    .map(r => normalizeDhahirahCivilId(r.civilId))
    .filter(Boolean)
);

const ROSTER_BY_CIVIL_ID = new Map<string, OfficialRosterEntry>();
const ROSTER_BY_NORM_NAME = new Map<string, OfficialRosterEntry>();

for (const entry of OFFICIAL_DHAHIRAH_ROSTER) {
  const normCivil = normalizeDhahirahCivilId(entry.civilId);
  if (normCivil) {
    ROSTER_BY_CIVIL_ID.set(normCivil, entry);
    const trimmed = stripLeadingZeros(normCivil);
    if (trimmed) ROSTER_BY_CIVIL_ID.set(trimmed, entry);
  }
  const normName = normalizeDhahirahArabicName(entry.name);
  if (normName && !ROSTER_BY_NORM_NAME.has(normName)) {
    ROSTER_BY_NORM_NAME.set(normName, entry);
  }
}

export function findOfficialRosterEntry(
  participant: Partial<CompetitionParticipant> | undefined,
  customRosterByCivil?: Map<string, OfficialRosterEntry>,
  customRosterByName?: Map<string, OfficialRosterEntry>
): OfficialRosterEntry | null {
  if (!participant) return null;
  const civilMap = customRosterByCivil || ROSTER_BY_CIVIL_ID;
  const nameMap = customRosterByName || ROSTER_BY_NORM_NAME;

  const normCivil = normalizeDhahirahCivilId(participant.civilId);
  if (normCivil) {
    const byCivil = civilMap.get(normCivil) || civilMap.get(stripLeadingZeros(normCivil));
    if (byCivil) return byCivil;
  }

  const normName = normalizeDhahirahArabicName(participant.name);
  if (normName) {
    const byName = nameMap.get(normName);
    if (byName) return byName;
  }

  return null;
}

export interface OfficialDhahirahMatchInfo {
  canApply: boolean;
  matchedCount: number;
  level5Matched: number;
  level6Matched: number;
  level5Id: number | null;
  level6Id: number | null;
  missingFromRosterCount: number;
  isAlreadyApplied: boolean;
  needsEvaluatorDistribution: boolean;
}

function resolveDhahirahLevelMap(
  comp: Partial<Competition> | undefined,
  customRosterByCivil?: Map<string, OfficialRosterEntry>,
  customRosterByName?: Map<string, OfficialRosterEntry>
): {
  levelIdByNumber: Map<number, number>;
  level5Id: number | null;
  level6Id: number | null;
  level5Matched: number;
  level6Matched: number;
  matchedCount: number;
} {
  const levels = comp?.levels || [];
  const participants = comp?.participants || [];

  const hitsByLevelNumber = new Map<number, Map<number, number>>();
  let level5Matched = 0;
  let level6Matched = 0;
  let matchedCount = 0;

  for (const p of participants) {
    const entry = findOfficialRosterEntry(p, customRosterByCivil, customRosterByName);
    if (!entry) continue;
    matchedCount++;
    if (entry.levelNumber === 5) level5Matched++;
    if (entry.levelNumber === 6) level6Matched++;

    const lvlId = Number(p?.levelId);
    if (!Number.isNaN(lvlId) && entry.levelNumber >= 1 && entry.levelNumber <= 7) {
      if (!hitsByLevelNumber.has(entry.levelNumber)) {
        hitsByLevelNumber.set(entry.levelNumber, new Map<number, number>());
      }
      const m = hitsByLevelNumber.get(entry.levelNumber)!;
      m.set(lvlId, (m.get(lvlId) || 0) + 1);
    }
  }

  const nameRegexByNum: Record<number, RegExp> = {
    1: /الأول|الاول|مستوى\s*1\b|المستوى\s*1\b/,
    2: /الثاني|مستوى\s*2\b|المستوى\s*2\b/,
    3: /الثالث|مستوى\s*3\b|المستوى\s*3\b/,
    4: /الرابع|مستوى\s*4\b|المستوى\s*4\b/,
    5: /الخامس|مستوى\s*5\b|المستوى\s*5\b/,
    6: /السادس|مستوى\s*6\b|المستوى\s*6\b/,
    7: /السابع|مستوى\s*7\b|المستوى\s*7\b/,
  };

  const levelIdByNumber = new Map<number, number>();
  const usedLevelIds = new Set<number>();

  for (let num = 1; num <= 7; num++) {
    const hitsMap = hitsByLevelNumber.get(num);
    let pickedId: number | null = null;

    if (hitsMap) {
      let bestHits = 0;
      hitsMap.forEach((hits, id) => {
        if (hits > bestHits && !usedLevelIds.has(id)) {
          bestHits = hits;
          pickedId = id;
        }
      });
      if (bestHits < 2) pickedId = null;
    }

    if (pickedId === null) {
      const byName = levels.find(
        l => !usedLevelIds.has(Number(l.id)) && nameRegexByNum[num].test(String(l?.name || ''))
      );
      if (byName) pickedId = Number(byName.id);
    }

    if (pickedId === null) {
      const byId = levels.find(l => !usedLevelIds.has(Number(l.id)) && Number(l?.id) === num);
      if (byId) pickedId = Number(byId.id);
    }

    if (pickedId === null && levels[num - 1] && !usedLevelIds.has(Number(levels[num - 1].id))) {
      pickedId = Number(levels[num - 1].id);
    }

    if (pickedId !== null) {
      levelIdByNumber.set(num, pickedId);
      usedLevelIds.add(pickedId);
    }
  }

  return {
    levelIdByNumber,
    level5Id: levelIdByNumber.get(5) ?? null,
    level6Id: levelIdByNumber.get(6) ?? null,
    level5Matched,
    level6Matched,
    matchedCount,
  };
}

/**
 * فحص تفصيلي لمدى تطابق المسابقة مع ملف «الكشف حسب اللجان.xlsx» المعتمد (526 متسابقاً)
 */
export function getOfficialDhahirahMatchInfo(
  comp: Partial<Competition> | undefined
): OfficialDhahirahMatchInfo {
  if (!comp) {
    return {
      canApply: false,
      matchedCount: 0,
      level5Matched: 0,
      level6Matched: 0,
      level5Id: null,
      level6Id: null,
      missingFromRosterCount: 0,
      isAlreadyApplied: false,
      needsEvaluatorDistribution: false,
    };
  }

  const roles = resolveDhahirahLevelMap(comp);
  const name = String(comp.name || '');

  const isExactId = String(comp.id) === '1794213672451';
  const isNameDhahirahOrOfficial = name.includes('الظاهرة') || name.includes('الرسمية');
  const isMatchedByRoster = roles.matchedCount >= 3;
  const canApply = isExactId || isMatchedByRoster || isNameDhahirahOrOfficial;

  const levels = comp.levels || [];
  const participants = comp.participants || [];
  const level5 = roles.level5Id !== null ? levels.find(l => Number(l.id) === roles.level5Id) : undefined;
  const level6 = roles.level6Id !== null ? levels.find(l => Number(l.id) === roles.level6Id) : undefined;

  const l5CommCount = Array.isArray(level5?.committees) ? level5!.committees!.length : 0;
  const l6CommCount = Array.isArray(level6?.committees) ? level6!.committees!.length : 0;

  const l5Participants =
    roles.level5Id !== null ? participants.filter(p => Number(p.levelId) === roles.level5Id) : [];
  const l6Participants =
    roles.level6Id !== null ? participants.filter(p => Number(p.levelId) === roles.level6Id) : [];

  const l5NeedsRosterFix = l5Participants.some(p => {
    const entry = findOfficialRosterEntry(p);
    if (!entry || entry.levelNumber !== 5) return false;
    return Number(p.committeeId || 1) !== entry.committeeId;
  });

  const l6NeedsRosterFix = l6Participants.some(p => {
    const entry = findOfficialRosterEntry(p);
    if (!entry || entry.levelNumber !== 6) return false;
    return Number(p.committeeId || 1) !== entry.committeeId;
  });

  const hasL5Distributed = roles.level5Id === null || (l5CommCount >= 3 && !l5NeedsRosterFix);
  const hasL6Distributed = roles.level6Id === null || (l6CommCount >= 2 && !l6NeedsRosterFix);

  // فحص هل توجد لجان متعددة فارغة من المقيمين رغم وجود مقيمين مسندين للمستوى
  const checkMultiLevelNeedsEvals = (lvl: CompetitionLevel | undefined, expectedMinComms: number) => {
    if (!lvl) return false;
    const comms = lvl.committees || [];
    if (comms.length < expectedMinComms) return true;
    const levelEvalsCount = (comp.evaluators || []).filter(ev => {
      const assigned = ev.levelIds || [];
      return assigned.length === 0 || assigned.map(Number).includes(Number(lvl.id));
    }).length;
    if (levelEvalsCount < 2) return false;
    return comms.slice(1).every(c => (c.evaluatorIds || []).length === 0);
  };

  const needsEvaluatorDistribution =
    checkMultiLevelNeedsEvals(level5, 3) || checkMultiLevelNeedsEvals(level6, 2);

  // حساب عدد المتسابقين الناقصين من كشف الـ 526 الرسمي
  const existingCivils = new Set<string>();
  const existingNames = new Set<string>();
  for (const p of participants) {
    const nc = normalizeDhahirahCivilId(p.civilId);
    if (nc) {
      existingCivils.add(nc);
      existingCivils.add(stripLeadingZeros(nc));
    }
    const nn = normalizeDhahirahArabicName(p.name);
    if (nn) existingNames.add(nn);
  }

  let missingFromRosterCount = 0;
  for (const entry of OFFICIAL_DHAHIRAH_ROSTER) {
    const nc = normalizeDhahirahCivilId(entry.civilId);
    const nn = normalizeDhahirahArabicName(entry.name);
    const exists =
      (nc && (existingCivils.has(nc) || existingCivils.has(stripLeadingZeros(nc)))) ||
      (nn && existingNames.has(nn));
    if (!exists) missingFromRosterCount++;
  }

  return {
    canApply,
    matchedCount: roles.matchedCount,
    level5Matched: roles.level5Matched,
    level6Matched: roles.level6Matched,
    level5Id: roles.level5Id,
    level6Id: roles.level6Id,
    missingFromRosterCount,
    isAlreadyApplied: canApply && hasL5Distributed && hasL6Distributed && !needsEvaluatorDistribution,
    needsEvaluatorDistribution,
  };
}

/**
 * فحص هل المسابقة هي مسابقة محافظة الظاهرة الرسمية (أو نسخة احتياطية منها)
 */
export function isOfficialDhahirahCompetition(comp: Partial<Competition> | undefined): boolean {
  return getOfficialDhahirahMatchInfo(comp).canApply;
}

/**
 * فحص هل تحتاج المسابقة إلى إصلاح وحفظ تلقائي فوري في السحابة بناءً على «الكشف حسب اللجان»
 */
export function needsOfficialDhahirahCloudRepair(comp: Partial<Competition> | undefined): boolean {
  if (!comp) return false;
  if ((comp as any)._isIncompleteStub || (comp as any)._storedInSeparateDoc) return false;
  const pLen = (comp.participants || []).length;
  if (pLen < 50) return false;

  const info = getOfficialDhahirahMatchInfo(comp);
  const name = String(comp.name || '');
  const isStrongAutoMatch =
    String(comp.id) === '1794213672451' ||
    info.matchedCount >= 15 ||
    (name.includes('الظاهرة') && name.includes('الرسمية') && pLen >= 50);

  return isStrongAutoMatch && !info.isAlreadyApplied;
}

/**
 * تطبيق اللجان وتوزيع المتسابقين تلقائياً عند التحميل للمسابقة الرسمية
 */
export function ensureOfficialDhahirahCommitteesApplied(comp: Competition): Competition {
  if (!needsOfficialDhahirahCloudRepair(comp)) {
    return comp;
  }
  return applyOfficialDhahirahCommittees(comp);
}

export interface OfficialDhahirahApplyReport {
  updatedComp: Competition;
  level5Counts: [number, number, number];
  level6Counts: [number, number];
  matchedCount: number;
  addedParticipantsCount: number;
  evaluatorsAssignedCount: number;
}

/**
 * قراءة وتحليل ملف إكسل «الكشف حسب اللجان.xlsx» مباشرة من المتصفح
 */
export function parseCommitteeExcelBuffer(data: ArrayBuffer | Uint8Array): OfficialRosterEntry[] {
  const wb = XLSX.read(data, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return [];
  const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
  const merges = ws['!merges'] || [];

  const getCol8ForRow = (rIdx: number): string => {
    const direct = String(rows[rIdx]?.[8] || '').trim();
    if (direct) return direct;
    for (const m of merges) {
      if (m.s.c === 8 && m.e.c === 8 && rIdx >= m.s.r && rIdx <= m.e.r) {
        return String(rows[m.s.r]?.[8] || '').trim();
      }
    }
    return '';
  };

  const detectLevelNumber = (levelName: string): number => {
    if (/الأول|الاول/.test(levelName)) return 1;
    if (/الثاني/.test(levelName)) return 2;
    if (/الثالث/.test(levelName)) return 3;
    if (/الرابع/.test(levelName)) return 4;
    if (/الخامس/.test(levelName)) return 5;
    if (/السادس/.test(levelName)) return 6;
    if (/السابع/.test(levelName)) return 7;
    return 0;
  };

  const detectCommitteeId = (levelNumber: number, commLabel: string): number => {
    if (levelNumber === 5) {
      if (commLabel.includes('3')) return 1;
      if (commLabel.includes('4')) return 2;
      if (commLabel.includes('5')) return 3;
      return 1;
    }
    if (levelNumber === 6) {
      if (commLabel.includes('6')) return 1;
      if (commLabel.includes('7')) return 2;
      return 1;
    }
    return 1;
  };

  const entries: OfficialRosterEntry[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const name = String(r[0] || '').trim();
    const civilId = normalizeDhahirahCivilId(r[1]);
    const phone = String(r[2] || '').trim();
    const gender = String(r[3] || '').trim();
    const wilayat = String(r[4] || '').trim();
    const levelName = String(r[5] || '').trim();
    if (!name || !levelName) continue;
    const levelNumber = detectLevelNumber(levelName);
    const commLabel = getCol8ForRow(i);
    entries.push({
      name,
      civilId,
      phone,
      gender,
      wilayat,
      levelNumber,
      levelName,
      committeeId: detectCommitteeId(levelNumber, commLabel),
      committeeLabel: commLabel || 'اللجنة الأولى',
    });
  }
  return entries;
}

/**
 * تطبيق التوزيع الرسمي للجان والمتسابقين والمقيمين حسب «الكشف حسب اللجان.xlsx»
 * مع الحفاظ التام على جميع التقييمات القائمة ومعرّفات المتسابقين.
 */
export function applyOfficialDhahirahCommitteesWithReport(
  comp: Competition,
  options?: {
    includeMissingRosterParticipants?: boolean;
    customRoster?: OfficialRosterEntry[];
  }
): OfficialDhahirahApplyReport {
  const activeRoster =
    options?.customRoster && options.customRoster.length > 0
      ? options.customRoster
      : OFFICIAL_DHAHIRAH_ROSTER;

  const customByCivil = options?.customRoster ? new Map<string, OfficialRosterEntry>() : undefined;
  const customByName = options?.customRoster ? new Map<string, OfficialRosterEntry>() : undefined;
  if (customByCivil && customByName) {
    for (const entry of activeRoster) {
      const nc = normalizeDhahirahCivilId(entry.civilId);
      if (nc) {
        customByCivil.set(nc, entry);
        const trimmed = stripLeadingZeros(nc);
        if (trimmed) customByCivil.set(trimmed, entry);
      }
      const nn = normalizeDhahirahArabicName(entry.name);
      if (nn && !customByName.has(nn)) customByName.set(nn, entry);
    }
  }

  const roles = resolveDhahirahLevelMap(comp, customByCivil, customByName);
  const resolvedLevel5Id = roles.level5Id;
  const resolvedLevel6Id = roles.level6Id;

  const isLevel1To3 = (level: CompetitionLevel, idx: number): boolean => {
    const id = Number(level.id);
    if (id === resolvedLevel5Id || id === resolvedLevel6Id) return false;
    const n = String(level.name || '');
    return (
      id === roles.levelIdByNumber.get(1) ||
      id === roles.levelIdByNumber.get(2) ||
      id === roles.levelIdByNumber.get(3) ||
      id === 1 ||
      id === 2 ||
      id === 3 ||
      /الأول|الاول|الثاني|الثالث|مستوى\s*[123]\b/.test(n) ||
      (idx >= 0 && idx <= 2)
    );
  };

  const isLevel4 = (level: CompetitionLevel, idx: number): boolean => {
    const id = Number(level.id);
    if (id === resolvedLevel5Id || id === resolvedLevel6Id) return false;
    const n = String(level.name || '');
    return (
      id === roles.levelIdByNumber.get(4) ||
      id === 4 ||
      /الرابع|مستوى\s*4\b/.test(n) ||
      idx === 3
    );
  };

  // 1. توزيع المتسابقين الحاليين بدقة عبر الرقم المدني أو الاسم العربي المطبّع + استكمال بياناتهم الناقصة
  let l5Index = 0;
  let l6Index = 0;
  const level5Counts: [number, number, number] = [0, 0, 0];
  const level6Counts: [number, number] = [0, 0];
  let matchedCount = 0;

  const participantCommitteeById = new Map<number, { levelId: number; committeeId: number }>();
  const seenCivils = new Set<string>();
  const seenNames = new Set<string>();

  const updatedParticipants: CompetitionParticipant[] = (comp.participants || []).map(p => {
    const entry = findOfficialRosterEntry(p, customByCivil, customByName);
    const lvlId = Number(p.levelId);

    const enriched: CompetitionParticipant = {
      ...p,
      civilId: p.civilId && String(p.civilId).trim() ? p.civilId : entry?.civilId || p.civilId,
      phone: p.phone && String(p.phone).trim() ? p.phone : entry?.phone || p.phone,
      gender: p.gender && String(p.gender).trim() ? p.gender : entry?.gender || p.gender,
      wilayat: p.wilayat && String(p.wilayat).trim() ? p.wilayat : entry?.wilayat || p.wilayat,
    };

    const normCivil = normalizeDhahirahCivilId(enriched.civilId);
    if (normCivil) {
      seenCivils.add(normCivil);
      seenCivils.add(stripLeadingZeros(normCivil));
    }
    const normName = normalizeDhahirahArabicName(enriched.name);
    if (normName) seenNames.add(normName);

    if (resolvedLevel5Id !== null && lvlId === resolvedLevel5Id) {
      const currentIdx = l5Index++;
      let committeeId = 1;
      if (entry && entry.levelNumber === 5) {
        committeeId = entry.committeeId;
        matchedCount++;
      } else if (currentIdx < 65) {
        committeeId = 1;
      } else if (currentIdx < 131) {
        committeeId = 2;
      } else {
        committeeId = 3;
      }
      level5Counts[committeeId - 1]++;
      participantCommitteeById.set(Number(enriched.id), { levelId: lvlId, committeeId });
      return { ...enriched, committeeId };
    }

    if (resolvedLevel6Id !== null && lvlId === resolvedLevel6Id) {
      const currentIdx = l6Index++;
      let committeeId = 1;
      if (entry && entry.levelNumber === 6) {
        committeeId = entry.committeeId;
        matchedCount++;
      } else if (currentIdx < 67) {
        committeeId = 1;
      } else {
        committeeId = 2;
      }
      level6Counts[committeeId - 1]++;
      participantCommitteeById.set(Number(enriched.id), { levelId: lvlId, committeeId });
      return { ...enriched, committeeId };
    }

    if (entry) matchedCount++;
    const commId = entry ? entry.committeeId : Number(enriched.committeeId || 1);
    participantCommitteeById.set(Number(enriched.id), { levelId: lvlId, committeeId: commId });
    return {
      ...enriched,
      committeeId: commId,
    };
  });

  // إضافة المتسابقين الناقصين من كشف اللجان (526) عند الطلب فقط
  let addedParticipantsCount = 0;
  if (options?.includeMissingRosterParticipants) {
    let nextId =
      updatedParticipants.reduce((max, p) => Math.max(max, Number(p.id) || 0), 0) + 1;
    if (nextId < 1000) nextId = Date.now();

    for (const entry of activeRoster) {
      const nc = normalizeDhahirahCivilId(entry.civilId);
      const nn = normalizeDhahirahArabicName(entry.name);
      const exists =
        (nc && (seenCivils.has(nc) || seenCivils.has(stripLeadingZeros(nc)))) ||
        (nn && seenNames.has(nn));
      if (exists) continue;

      const targetLevelId = roles.levelIdByNumber.get(entry.levelNumber);
      if (targetLevelId === undefined) continue;

      const targetLevel = (comp.levels || []).find(l => Number(l.id) === targetLevelId);
      const newP: CompetitionParticipant = {
        id: nextId++,
        name: entry.name,
        levelId: targetLevelId,
        committeeId: entry.committeeId,
        juzsOrSurahs: targetLevel?.juzsOrSurahs || '',
        civilId: entry.civilId,
        phone: entry.phone,
        gender: entry.gender,
        wilayat: entry.wilayat,
      };
      updatedParticipants.push(newP);
      addedParticipantsCount++;
      matchedCount++;
      if (entry.levelNumber === 5) level5Counts[entry.committeeId - 1]++;
      if (entry.levelNumber === 6) level6Counts[entry.committeeId - 1]++;
      participantCommitteeById.set(Number(newP.id), {
        levelId: targetLevelId,
        committeeId: entry.committeeId,
      });
    }
  }

  // 2. استنتاج المقيمين الذين قيّموا متسابقين فعلياً داخل كل (مستوى + لجنة)
  const validEvaluatorIds = new Set<number>((comp.evaluators || []).map(ev => Number(ev.id)));
  const inferredEvalIdsByLevelComm = new Map<string, Set<number>>();
  for (const evRec of comp.evaluations || []) {
    const evalId = Number(evRec?.evaluatorId);
    const partId = Number(evRec?.participantId);
    if (!validEvaluatorIds.has(evalId)) continue;
    const pInfo = participantCommitteeById.get(partId);
    if (!pInfo) continue;
    const key = `${pInfo.levelId}_${pInfo.committeeId}`;
    if (!inferredEvalIdsByLevelComm.has(key)) {
      inferredEvalIdsByLevelComm.set(key, new Set<number>());
    }
    inferredEvalIdsByLevelComm.get(key)!.add(evalId);
  }

  // 3. بناء اللجان الـ 7 وتوزيع المقيمين عليها بشكل متوازن وصحيح
  const buildCommitteesForLevel = (
    level: CompetitionLevel,
    specs: Array<{ id: number; name: string }>
  ): CompetitionCommittee[] => {
    const lvlId = Number(level.id);
    const levelEvaluators = (comp.evaluators || [])
      .filter(ev => {
        const assigned = ev.levelIds || [];
        return assigned.length === 0 || assigned.map(Number).includes(lvlId);
      })
      .map(ev => Number(ev.id));

    const perCommSets = specs.map(spec => {
      const set = new Set<number>();
      const existingComm = (level.committees || []).find(c => Number(c.id) === spec.id);
      if (existingComm && Array.isArray(existingComm.evaluatorIds)) {
        existingComm.evaluatorIds.forEach(id => {
          const numId = Number(id);
          if (validEvaluatorIds.has(numId)) set.add(numId);
        });
      }
      const inferred = inferredEvalIdsByLevelComm.get(`${lvlId}_${spec.id}`);
      if (inferred) {
        inferred.forEach(id => set.add(id));
      }
      return set;
    });

    if (specs.length === 1) {
      if (perCommSets[0].size === 0) {
        levelEvaluators.forEach(id => perCommSets[0].add(id));
      }
    } else {
      const nonFirstHaveEvaluators = perCommSets.slice(1).some(s => s.size > 0);
      if (!nonFirstHaveEvaluators && levelEvaluators.length > 0) {
        const pool =
          perCommSets[0].size > 0
            ? Array.from(new Set([...Array.from(perCommSets[0]), ...levelEvaluators]))
            : [...levelEvaluators];

        perCommSets.forEach(s => s.clear());
        if (pool.length >= specs.length) {
          pool.forEach((evId, idx) => {
            const targetCommIdx = Math.min(
              specs.length - 1,
              Math.floor((idx * specs.length) / pool.length)
            );
            perCommSets[targetCommIdx].add(evId);
          });
        } else {
          pool.forEach((evId, idx) => {
            perCommSets[idx % specs.length].add(evId);
          });
        }
      }
    }

    return specs.map((spec, idx) => {
      const existingComm = (level.committees || []).find(c => Number(c.id) === spec.id);
      const validHead =
        existingComm?.headEvaluatorId !== undefined &&
        validEvaluatorIds.has(Number(existingComm.headEvaluatorId))
          ? Number(existingComm.headEvaluatorId)
          : undefined;
      return {
        id: spec.id,
        name: spec.name,
        evaluatorIds: Array.from(perCommSets[idx]),
        ...(validHead !== undefined ? { headEvaluatorId: validHead } : {}),
      };
    });
  };

  const assignedEvalIdsGlobal = new Set<number>();
  const levelIdsByEvaluator = new Map<number, Set<number>>();

  const updatedLevels: CompetitionLevel[] = (comp.levels || []).map((level, idx) => {
    const lvlId = Number(level.id);
    let committees: CompetitionCommittee[];

    if (resolvedLevel5Id !== null && lvlId === resolvedLevel5Id) {
      committees = buildCommitteesForLevel(level, [
        { id: 1, name: 'اللجنة الأولى (لجنة 3)' },
        { id: 2, name: 'اللجنة الثانية (لجنة 4)' },
        { id: 3, name: 'اللجنة الثالثة (لجنة 5)' },
      ]);
    } else if (resolvedLevel6Id !== null && lvlId === resolvedLevel6Id) {
      committees = buildCommitteesForLevel(level, [
        { id: 1, name: 'اللجنة الأولى (لجنة 6)' },
        { id: 2, name: 'اللجنة الثانية (لجنة 7)' },
      ]);
    } else if (isLevel1To3(level, idx)) {
      committees = buildCommitteesForLevel(level, [
        { id: 1, name: 'اللجنة الأولى (لجنة 1)' },
      ]);
    } else if (isLevel4(level, idx)) {
      committees = buildCommitteesForLevel(level, [
        { id: 1, name: 'اللجنة الأولى (لجنة 2)' },
      ]);
    } else {
      const existingFirstName = level.committees?.[0]?.name || 'اللجنة الأولى';
      committees = buildCommitteesForLevel(level, [
        { id: 1, name: existingFirstName },
      ]);
    }

    committees.forEach(c => {
      c.evaluatorIds.forEach(evId => {
        assignedEvalIdsGlobal.add(evId);
        if (!levelIdsByEvaluator.has(evId)) {
          levelIdsByEvaluator.set(evId, new Set<number>());
        }
        levelIdsByEvaluator.get(evId)!.add(lvlId);
      });
    });

    return { ...level, committees };
  });

  const updatedEvaluators = (comp.evaluators || []).map(ev => {
    const inferredLvls = levelIdsByEvaluator.get(Number(ev.id));
    if (!inferredLvls || inferredLvls.size === 0) return ev;
    const merged = new Set<number>([...(ev.levelIds || []).map(Number), ...Array.from(inferredLvls)]);
    return {
      ...ev,
      levelIds: Array.from(merged),
    };
  });

  return {
    updatedComp: {
      ...comp,
      levels: updatedLevels,
      evaluators: updatedEvaluators,
      participants: updatedParticipants,
    },
    level5Counts,
    level6Counts,
    matchedCount,
    addedParticipantsCount,
    evaluatorsAssignedCount: assignedEvalIdsGlobal.size,
  };
}

/**
 * تطبيق التوزيع الرسمي للجان والمتسابقين بدقة تامة
 */
export function applyOfficialDhahirahCommittees(comp: Competition): Competition {
  return applyOfficialDhahirahCommitteesWithReport(comp).updatedComp;
}

/**
 * إنشاء المسابقة الرسمية الكاملة لمحافظة الظاهرة بجميع المستويات الـ 7 واللجان الـ 7 وكافة المتسابقين الـ 526
 * تُستخدم تلقائياً عند تهيئة قاعدة بيانات Firebase جديدة فارغة دون فقدان أي متسابق.
 */
export function buildOfficialDhahirahCompetitionSeed(): Competition {
  const defaultCategories = DEFAULT_ERROR_CATEGORIES.map(c => ({ ...c }));
  const defaultErrors = DEFAULT_COMPETITION_ERRORS.map(e => ({ ...e }));

  const levelSpecs: Array<{
    id: number;
    name: string;
    juzsOrSurahs: string;
    segmentsCount: number;
    linesPerSegment: number;
    committees: CompetitionCommittee[];
  }> = [
    {
      id: 1,
      name: 'المستوى الأول: حفظ القرآن الكريم كاملاً بإتقان مع التجويد',
      juzsOrSurahs: 'القرآن الكريم كاملاً (30 جزءاً)',
      segmentsCount: 5,
      linesPerSegment: 7,
      committees: [{ id: 1, name: 'اللجنة الأولى (لجنة 1)', evaluatorIds: [] }],
    },
    {
      id: 2,
      name: 'المستوى الثاني: حفظ خمسة وعشرين جزءاً متتالية بإتقان مع التجويد',
      juzsOrSurahs: '25 جزءاً متتالية',
      segmentsCount: 5,
      linesPerSegment: 7,
      committees: [{ id: 1, name: 'اللجنة الأولى (لجنة 1)', evaluatorIds: [] }],
    },
    {
      id: 3,
      name: 'المستوى الثالث: حفظ عشرين جزءاً متتالية بإتقان مع التجويد',
      juzsOrSurahs: '20 جزءاً متتالية',
      segmentsCount: 5,
      linesPerSegment: 7,
      committees: [{ id: 1, name: 'اللجنة الأولى (لجنة 1)', evaluatorIds: [] }],
    },
    {
      id: 4,
      name: 'المستوى الرابع: حفظ خمسة عشر جزءاً متتالية بإتقان مع التجويد',
      juzsOrSurahs: '15 جزءاً متتالية',
      segmentsCount: 5,
      linesPerSegment: 7,
      committees: [{ id: 1, name: 'اللجنة الأولى (لجنة 2)', evaluatorIds: [] }],
    },
    {
      id: 5,
      name: 'المستوى الخامس: حفظ عشرة أجزاء متتالية بإتقان مع التجويد',
      juzsOrSurahs: '10 أجزاء متتالية',
      segmentsCount: 5,
      linesPerSegment: 7,
      committees: [
        { id: 1, name: 'اللجنة الأولى (لجنة 3)', evaluatorIds: [] },
        { id: 2, name: 'اللجنة الثانية (لجنة 4)', evaluatorIds: [] },
        { id: 3, name: 'اللجنة الثالثة (لجنة 5)', evaluatorIds: [] },
      ],
    },
    {
      id: 6,
      name: 'المستوى السادس: حفظ خمسة أجزاء متتالية مع التجويد (مواليد 2011 وما بعدهم)',
      juzsOrSurahs: '5 أجزاء متتالية',
      segmentsCount: 5,
      linesPerSegment: 7,
      committees: [
        { id: 1, name: 'اللجنة الأولى (لجنة 6)', evaluatorIds: [] },
        { id: 2, name: 'اللجنة الثانية (لجنة 7)', evaluatorIds: [] },
      ],
    },
    {
      id: 7,
      name: 'المستوى السابع: حفظ ثلاثة أجزاء متتالية مع التجويد (مواليد 2016 وما بعدهم)',
      juzsOrSurahs: '3 أجزاء متتالية',
      segmentsCount: 5,
      linesPerSegment: 7,
      committees: [{ id: 1, name: 'اللجنة الأولى', evaluatorIds: [] }],
    },
  ];

  const levels: CompetitionLevel[] = levelSpecs.map(spec => ({
    id: spec.id,
    name: spec.name,
    juzsOrSurahs: spec.juzsOrSurahs,
    segmentsCount: spec.segmentsCount,
    linesPerSegment: spec.linesPerSegment,
    maxScore: 100,
    committees: spec.committees,
    errorCategories: defaultCategories.map(c => ({ ...c })),
    errors: defaultErrors.map(e => ({ ...e })),
  }));

  const juzByLevelId = new Map<number, string>(levels.map(l => [l.id, l.juzsOrSurahs]));

  const participants: CompetitionParticipant[] = OFFICIAL_DHAHIRAH_ROSTER.map((entry, idx) => ({
    id: 100001 + idx,
    name: entry.name,
    levelId: entry.levelNumber,
    committeeId: entry.committeeId || 1,
    juzsOrSurahs: juzByLevelId.get(entry.levelNumber) || '',
    civilId: entry.civilId,
    phone: entry.phone,
    gender: entry.gender,
    wilayat: entry.wilayat,
  }));

  return {
    id: '1794213672451',
    name: 'مسابقة محافظة الظاهرة للقرآن الكريم (الرسمية)',
    seasonText: 'الموسم الثالث عشر - لعام 1447 هـ / 2026 م',
    isActive: true,
    evaluatorPasswordMode: 'shared',
    sharedEvaluatorPassword: '1234',
    passageMode: 'random',
    errorCategories: defaultCategories,
    errors: defaultErrors,
    levels,
    evaluators: [],
    participants,
    evaluations: [],
  };
}
