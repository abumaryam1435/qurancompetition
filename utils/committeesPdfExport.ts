import { jsPDF } from 'jspdf';
import {
  Competition,
  CompetitionCommittee,
  CompetitionEvaluator,
  CompetitionLevel,
} from '../types';
import {
  formatJuzsOrSurahsDisplay,
  resolveLevelCommittees,
  resolveParticipantCommitteeId,
  sortByArabicName,
} from './juzUtils';
import {
  appendDomElementToJsPdf,
  buildOfficialCrestsBannerHtml,
  getOfficialCrestDataUrls,
  isServerPdfAvailable,
  tryServerPdfDownload,
} from './fastPdfExport';

let isExportingCommitteesPdf = false;

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeCommitteeNameKey(name: string): string {
  return String(name || '')
    .trim()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ');
}

const GENERIC_COMMITTEE_NAMES = new Set([
  'اللجنه الاولي',
  'اللجنه الأولى',
  'اللجنه الثانيه',
  'اللجنه الثالثه',
  'اللجنه الرابعه',
  'اللجنه الخامسه',
  'لجنه 1',
  'لجنه 2',
  'لجنه 3',
]);

export interface CommitteeLevelAssignment {
  levelId: number;
  levelName: string;
  levelIndex: number;
  juzsOrSurahs: string;
  participantsCount: number;
  headEvaluatorName: string | null;
}

export interface GroupedCommitteeSummary {
  key: string;
  name: string;
  evaluators: CompetitionEvaluator[];
  evaluatorIds: number[];
  levels: CommitteeLevelAssignment[];
  totalParticipants: number;
}

export interface LevelCommitteeDetail {
  committeeId: number;
  committeeName: string;
  evaluators: CompetitionEvaluator[];
  participantsCount: number;
}

export interface LevelDistributionSummary {
  level: CompetitionLevel;
  levelIndex: number;
  headEvaluator: CompetitionEvaluator | null;
  totalParticipants: number;
  committees: LevelCommitteeDetail[];
}

export interface EvaluatorDistributionSummary {
  evaluator: CompetitionEvaluator;
  headedLevelNames: string[];
  committeeNames: string[];
  levelNames: string[];
  participantsCount: number;
}

export interface CompetitionCommitteesReportData {
  groupedCommittees: GroupedCommitteeSummary[];
  levelsSummary: LevelDistributionSummary[];
  evaluatorsSummary: EvaluatorDistributionSummary[];
  totalLevels: number;
  totalCommitteesInstances: number;
  totalUniqueCommittees: number;
  totalEvaluators: number;
  totalParticipants: number;
  assignedHeadsCount: number;
}

function getEffectiveEvaluatorsForCommittee(
  level: CompetitionLevel,
  committee: CompetitionCommittee,
  allLevelCommittees: CompetitionCommittee[],
  allEvaluators: CompetitionEvaluator[]
): CompetitionEvaluator[] {
  const explicitIds = new Set((committee.evaluatorIds || []).map(Number));
  const explicitMatches = allEvaluators.filter(ev => explicitIds.has(Number(ev.id)));
  if (explicitMatches.length > 0) {
    return sortByArabicName(explicitMatches);
  }
  if (allLevelCommittees.length === 1) {
    const levelAssigned = allEvaluators.filter(ev => {
      const ids = Array.isArray(ev.levelIds) ? ev.levelIds.map(Number) : [];
      return ids.length === 0 || ids.includes(Number(level.id));
    });
    return sortByArabicName(levelAssigned);
  }
  return [];
}

/**
 * تجميع بيانات توزيع اللجان والمستويات ورؤساء المستويات بشكل مترابط ودقيق
 */
export function buildCompetitionCommitteesReportData(
  comp: Competition
): CompetitionCommitteesReportData {
  const levels = comp.levels || [];
  const evaluators = sortByArabicName(comp.evaluators || []);
  const participants = comp.participants || [];
  const evaluatorById = new Map<number, CompetitionEvaluator>();
  evaluators.forEach(ev => evaluatorById.set(Number(ev.id), ev));

  const levelsSummary: LevelDistributionSummary[] = [];
  const groupedMap = new Map<string, GroupedCommitteeSummary>();
  let totalCommitteesInstances = 0;

  levels.forEach((level, lvlIdx) => {
    const lvlCommittees = resolveLevelCommittees(level, evaluators);
    const levelParticipants = participants.filter(
      p => Number(p.levelId) === Number(level.id)
    );
    const headEvaluator =
      level.headEvaluatorId && evaluatorById.has(Number(level.headEvaluatorId))
        ? evaluatorById.get(Number(level.headEvaluatorId)) || null
        : null;

    const committeeDetails: LevelCommitteeDetail[] = lvlCommittees.map(comm => {
      totalCommitteesInstances++;
      const commEvaluators = getEffectiveEvaluatorsForCommittee(
        level,
        comm,
        lvlCommittees,
        evaluators
      );
      const commParticipantsCount = levelParticipants.filter(
        p => Number(resolveParticipantCommitteeId(p, lvlCommittees)) === Number(comm.id)
      ).length;

      // تحديد مفتاح تجميع اللجنة عبر المستويات:
      // إذا كان اسم اللجنة محدداً (مثل: اللجنة الأولى (لجنة 1)) أو تشترك نفس مجموعة المقيمين في أكثر من مستوى نجمعها في لجنة واحدة
      const normName = normalizeCommitteeNameKey(comm.name);
      const sortedEvalIds = commEvaluators
        .map(e => Number(e.id))
        .sort((a, b) => a - b);
      const evalSig = sortedEvalIds.join(',');
      const isGenericName = GENERIC_COMMITTEE_NAMES.has(normName);

      let groupKey: string;
      if (!isGenericName && normName) {
        groupKey = `named::${normName}`;
      } else if (evalSig) {
        groupKey = `evals::${normName}::${evalSig}`;
      } else {
        groupKey = `lvl::${level.id}::${comm.id}`;
      }

      const displayName =
        isGenericName && !evalSig
          ? `${comm.name} (${level.name})`
          : comm.name;

      let group = groupedMap.get(groupKey);
      if (!group) {
        group = {
          key: groupKey,
          name: displayName,
          evaluators: [...commEvaluators],
          evaluatorIds: [...sortedEvalIds],
          levels: [],
          totalParticipants: 0,
        };
        groupedMap.set(groupKey, group);
      } else {
        // دمج أي مقيم إضافي ينتمي لنفس اللجنة عبر المستويات
        const existingIds = new Set(group.evaluatorIds);
        commEvaluators.forEach(ev => {
          if (!existingIds.has(Number(ev.id))) {
            existingIds.add(Number(ev.id));
            group!.evaluatorIds.push(Number(ev.id));
            group!.evaluators.push(ev);
          }
        });
        group.evaluators = sortByArabicName(group.evaluators);
        group.evaluatorIds.sort((a, b) => a - b);
      }

      group.levels.push({
        levelId: Number(level.id),
        levelName: level.name,
        levelIndex: lvlIdx + 1,
        juzsOrSurahs: formatJuzsOrSurahsDisplay(level.juzsOrSurahs),
        participantsCount: commParticipantsCount,
        headEvaluatorName: headEvaluator ? headEvaluator.name : null,
      });
      group.totalParticipants += commParticipantsCount;

      return {
        committeeId: Number(comm.id),
        committeeName: comm.name,
        evaluators: commEvaluators,
        participantsCount: commParticipantsCount,
      };
    });

    levelsSummary.push({
      level,
      levelIndex: lvlIdx + 1,
      headEvaluator,
      totalParticipants: levelParticipants.length,
      committees: committeeDetails,
    });
  });

  // إذا تكرر نفس الاسم العام (مثل «اللجنة الأولى») للجان مختلفة الأعضاء، نميّز اسمها بذكر المستوى
  const nameCount = new Map<string, number>();
  groupedMap.forEach(g => {
    nameCount.set(g.name, (nameCount.get(g.name) || 0) + 1);
  });
  const groupedCommittees: GroupedCommitteeSummary[] = Array.from(groupedMap.values()).map(g => {
    if ((nameCount.get(g.name) || 0) > 1 && g.levels.length === 1) {
      return {
        ...g,
        name: `${g.name} — ${g.levels[0].levelName}`,
      };
    }
    return g;
  });

  // فهرس المقيمين: اللجان والمستويات ورئاسة المستويات
  const evaluatorsSummary: EvaluatorDistributionSummary[] = evaluators.map(ev => {
    const headedLevelNames = levelsSummary
      .filter(ls => ls.headEvaluator && Number(ls.headEvaluator.id) === Number(ev.id))
      .map(ls => ls.level.name);

    const committeeNameSet = new Set<string>();
    const levelNameSet = new Set<string>();
    let participantsCount = 0;

    levelsSummary.forEach(ls => {
      ls.committees.forEach(comm => {
        if (comm.evaluators.some(ce => Number(ce.id) === Number(ev.id))) {
          committeeNameSet.add(
            ls.committees.length > 1
              ? `${comm.committeeName} (${ls.level.name})`
              : comm.committeeName
          );
          levelNameSet.add(ls.level.name);
          participantsCount += comm.participantsCount;
        }
      });
    });

    return {
      evaluator: ev,
      headedLevelNames,
      committeeNames: Array.from(committeeNameSet),
      levelNames: Array.from(levelNameSet),
      participantsCount,
    };
  });

  return {
    groupedCommittees,
    levelsSummary,
    evaluatorsSummary,
    totalLevels: levels.length,
    totalCommitteesInstances,
    totalUniqueCommittees: groupedCommittees.length,
    totalEvaluators: evaluators.length,
    totalParticipants: participants.length,
    assignedHeadsCount: levelsSummary.filter(l => Boolean(l.headEvaluator)).length,
  };
}

/**
 * تصدير وثيقة توزيع اللجان والمستويات ورؤساء المستويات بصيغة PDF رسمية منسقة
 */
export async function exportCommitteesDistributionPDF(
  comp: Competition,
  showToast?: (msg: string, type?: 'success' | 'error' | 'info') => void
) {
  if (isExportingCommitteesPdf) {
    showToast?.('جاري تجهيز ملف توزيع اللجان، يرجى الانتظار قليلاً...', 'info');
    return;
  }
  isExportingCommitteesPdf = true;

  try {
    showToast?.('جارِ تجهيز وثيقة توزيع اللجان والمستويات بصيغة PDF...', 'info');

    const report = buildCompetitionCommitteesReportData(comp);
    const crestDataUrls = await getOfficialCrestDataUrls();
    const portraitCrestsBanner = buildOfficialCrestsBannerHtml({
      variant: 'portrait',
      crestDataUrls,
    });

    const dateStr = new Date().toLocaleDateString('ar-OM', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });

    const sectionTitleStyle =
      'background:#064e3b;color:#ffffff;padding:8px 14px;border-radius:8px;font-size:13.5px;font-weight:900;margin:16px 0 8px 0;display:flex;align-items:center;justify-content:space-between;';
    const tableStyle =
      'width:100%;border-collapse:collapse;font-size:11.5px;page-break-inside:auto;background:#ffffff;';

    // خريطة رؤساء المستويات لتمييز الرئيس داخل بطاقة كل لجنة
    const headedLevelsByEvalId = new Map<number, string[]>();
    report.levelsSummary.forEach(ls => {
      if (ls.headEvaluator) {
        const id = Number(ls.headEvaluator.id);
        if (!headedLevelsByEvalId.has(id)) headedLevelsByEvalId.set(id, []);
        headedLevelsByEvalId.get(id)!.push(ls.level.name);
      }
    });

    // القسم الأول: جدول كل لجنة (من فيها من المقيمين + المستويات التي ستقيمها)
    const committeesRowsHtml =
      report.groupedCommittees.length > 0
        ? report.groupedCommittees
            .map((comm, idx) => {
              const commLevelNames = new Set(comm.levels.map(l => l.levelName));
              const evaluatorsHtml =
                comm.evaluators.length > 0
                  ? comm.evaluators
                      .map(ev => {
                        const headedInThisComm = (
                          headedLevelsByEvalId.get(Number(ev.id)) || []
                        ).filter(ln => commLevelNames.has(ln));
                        const isHead = headedInThisComm.length > 0;
                        return `<span style="display:inline-block;background:${
                          isHead ? '#fef3c7' : '#eff6ff'
                        };color:${
                          isHead ? '#92400e' : '#1e3a8a'
                        };border:1px solid ${
                          isHead ? '#f59e0b' : '#bfdbfe'
                        };border-radius:6px;padding:3px 8px;margin:2px;font-size:11px;font-weight:800;">${
                          isHead ? '★ ' : ''
                        }${escapeHtml(ev.name)}${
                          isHead
                            ? ` <span style="font-size:9.5px;color:#b45309;">(رئيس ${escapeHtml(
                                headedInThisComm.join('، ')
                              )})</span>`
                            : ''
                        }</span>`;
                      })
                      .join(' ')
                  : `<span style="color:#dc2626;font-weight:700;font-size:11px;">لم يُسند مقيمون لهذه اللجنة بعد</span>`;

              const levelsHtml = comm.levels
                .map(
                  lv => `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:6px;padding:4px 8px;margin-bottom:4px;">
                    <div>
                      <span style="font-weight:900;color:#065f46;font-size:11px;">${escapeHtml(lv.levelName)}</span>
                      ${
                        lv.headEvaluatorName
                          ? `<div style="font-size:9.5px;color:#b45309;font-weight:800;">★ رئيس المستوى: ${escapeHtml(lv.headEvaluatorName)}</div>`
                          : ''
                      }
                    </div>
                    <span style="background:#ffffff;color:#047857;border:1px solid #a7f3d0;border-radius:5px;padding:1px 6px;font-size:10px;font-weight:800;white-space:nowrap;">${lv.participantsCount} متسابق</span>
                  </div>`
                )
                .join('');

              return `
                <tr style="background:${idx % 2 === 0 ? '#ffffff' : '#f8fafc'};">
                  <td style="padding:8px;border:1px solid #cbd5e1;text-align:center;font-weight:900;width:36px;">${idx + 1}</td>
                  <td style="padding:8px 10px;border:1px solid #cbd5e1;font-weight:900;color:#1e1b4b;width:155px;background:#eef2ff;">
                    <div>${escapeHtml(comm.name)}</div>
                    <div style="font-size:10px;color:#4338ca;font-weight:700;margin-top:2px;">${comm.evaluators.length} مقيم • ${comm.levels.length} ${comm.levels.length === 1 ? 'مستوى' : comm.levels.length === 2 ? 'مستويان' : 'مستويات'}</div>
                  </td>
                  <td style="padding:8px 10px;border:1px solid #cbd5e1;vertical-align:top;">${evaluatorsHtml}</td>
                  <td style="padding:8px 10px;border:1px solid #cbd5e1;vertical-align:top;width:255px;">${levelsHtml}</td>
                  <td style="padding:8px;border:1px solid #cbd5e1;text-align:center;font-weight:900;color:#047857;width:72px;">${comm.totalParticipants}</td>
                </tr>
              `;
            })
            .join('')
        : `<tr><td colspan="5" style="padding:14px;border:1px solid #cbd5e1;text-align:center;color:#64748b;font-weight:700;">لا توجد لجان مسجلة حالياً</td></tr>`;

    // القسم الثاني: جدول كل مستوى (رئيس المستوى + اللجان التي ستقيمه وأعضاء كل لجنة)
    const levelsRowsHtml =
      report.levelsSummary.length > 0
        ? report.levelsSummary
            .map((ls, idx) => {
              const headHtml = ls.headEvaluator
                ? `<span style="display:inline-block;background:#fef3c7;color:#92400e;border:1px solid #f59e0b;border-radius:7px;padding:3px 9px;font-size:11px;font-weight:900;">★ ${escapeHtml(ls.headEvaluator.name)}</span>`
                : `<span style="color:#94a3b8;font-size:10.5px;font-weight:700;">لم يُحدد بعد</span>`;

              const committeesHtml = ls.committees
                .map(comm => {
                  const membersHtml =
                    comm.evaluators.length > 0
                      ? comm.evaluators
                          .map(ev => {
                            const isLevelHead =
                              ls.headEvaluator &&
                              Number(ls.headEvaluator.id) === Number(ev.id);
                            return `<span style="display:inline-block;background:${
                              isLevelHead ? '#fef3c7' : '#ffffff'
                            };color:${
                              isLevelHead ? '#92400e' : '#0f172a'
                            };border:1px solid ${
                              isLevelHead ? '#f59e0b' : '#cbd5e1'
                            };border-radius:5px;padding:2px 7px;margin:2px;font-size:10.5px;font-weight:800;">${
                              isLevelHead ? '★ ' : ''
                            }${escapeHtml(ev.name)}</span>`;
                          })
                          .join(' ')
                      : `<span style="color:#dc2626;font-size:10px;font-weight:700;">لم يُسند مقيم</span>`;

                  return `<div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:7px;padding:6px 8px;margin-bottom:5px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;border-bottom:1px dashed #e2e8f0;padding-bottom:3px;">
                      <span style="font-weight:900;color:#312e81;font-size:11px;">${escapeHtml(comm.committeeName)}</span>
                      <span style="font-size:10px;font-weight:800;color:#047857;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:5px;padding:1px 6px;">${comm.evaluators.length} مقيم • ${comm.participantsCount} متسابق</span>
                    </div>
                    <div>${membersHtml}</div>
                  </div>`;
                })
                .join('');

              return `
                <tr style="background:${idx % 2 === 0 ? '#ffffff' : '#f8fafc'};">
                  <td style="padding:8px;border:1px solid #cbd5e1;text-align:center;font-weight:900;width:36px;">${ls.levelIndex}</td>
                  <td style="padding:8px 10px;border:1px solid #cbd5e1;vertical-align:top;width:165px;">
                    <div style="font-weight:900;color:#064e3b;font-size:12px;">${escapeHtml(ls.level.name)}</div>
                    <div style="font-size:10px;color:#475569;font-weight:700;margin-top:3px;">المقرر: ${escapeHtml(formatJuzsOrSurahsDisplay(ls.level.juzsOrSurahs) || '-')}</div>
                    <div style="font-size:10px;color:#047857;font-weight:800;margin-top:3px;">عدد اللجان: ${ls.committees.length} • المتسابقون: ${ls.totalParticipants}</div>
                  </td>
                  <td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:center;vertical-align:middle;width:155px;background:#fffbeb;">${headHtml}</td>
                  <td style="padding:8px 10px;border:1px solid #cbd5e1;vertical-align:top;">${committeesHtml}</td>
                </tr>
              `;
            })
            .join('')
        : `<tr><td colspan="4" style="padding:14px;border:1px solid #cbd5e1;text-align:center;color:#64748b;font-weight:700;">لا توجد مستويات مسجلة حالياً</td></tr>`;

    // القسم الثالث: فهرس المقيمين السريع
    const evaluatorsIndexRowsHtml =
      report.evaluatorsSummary.length > 0
        ? report.evaluatorsSummary
            .map((item, idx) => {
              const roleBadge =
                item.headedLevelNames.length > 0
                  ? `<span style="display:inline-block;background:#fef3c7;color:#92400e;border:1px solid #f59e0b;border-radius:5px;padding:2px 7px;font-size:10px;font-weight:900;">★ رئيس: ${escapeHtml(item.headedLevelNames.join(' ، '))}</span>`
                  : `<span style="color:#475569;font-size:10.5px;font-weight:700;">عضو لجنة</span>`;

              return `
                <tr style="background:${idx % 2 === 0 ? '#ffffff' : '#f8fafc'};">
                  <td style="padding:6px 8px;border:1px solid #cbd5e1;text-align:center;font-weight:800;width:36px;">${idx + 1}</td>
                  <td style="padding:6px 10px;border:1px solid #cbd5e1;font-weight:900;color:#0f172a;">${escapeHtml(item.evaluator.name)}</td>
                  <td style="padding:6px 10px;border:1px solid #cbd5e1;text-align:center;">${roleBadge}</td>
                  <td style="padding:6px 10px;border:1px solid #cbd5e1;font-weight:700;color:#312e81;">${escapeHtml(item.committeeNames.join(' ، ') || 'غير مسند')}</td>
                  <td style="padding:6px 10px;border:1px solid #cbd5e1;font-weight:700;color:#065f46;">${escapeHtml(item.levelNames.join(' ، ') || 'غير مسند')}</td>
                </tr>
              `;
            })
            .join('')
        : `<tr><td colspan="5" style="padding:12px;border:1px solid #cbd5e1;text-align:center;color:#64748b;">لا يوجد مقيمون مضافون حالياً</td></tr>`;

    const documentMarkup = `
      <div style="border: 2px solid #065f46; border-radius: 14px; padding: 14px; background: #ffffff; color: #0f172a; font-family: 'Tajawal', 'Cairo', sans-serif; direction: rtl; text-align: right; box-sizing: border-box;">
        ${portraitCrestsBanner}
        <div style="background: linear-gradient(135deg, #064e3b, #0f2347); color: #ffffff; padding: 13px 18px; border-radius: 0 0 12px 12px; border: 1px solid rgba(212,175,55,0.6); border-top: none; border-bottom: 4px solid #d4af37; display: flex; justify-content: space-between; align-items: center; gap: 16px;">
          <div>
            <div style="font-size: 11px; color: #fcd34d; font-weight: 800;">سلطنة عُمان • وزارة الأوقاف والشؤون الدينية</div>
            <div style="font-size: 11px; color: #e2e8f0; font-weight: 700; margin-bottom: 4px;">إدارة الأوقاف والشؤون الدينية بمحافظة الظاهرة</div>
            <div style="font-size: 18px; font-weight: 900; color: #ffffff;">كشف وتوزيع لجان التحكيم ورؤساء المستويات</div>
            <div style="font-size: 13px; font-weight: 800; color: #fde68a; margin-top: 2px;">${escapeHtml(comp.name)}${comp.seasonText ? ` — ${escapeHtml(comp.seasonText)}` : ''}</div>
          </div>
          <div style="text-align: left; font-size: 11px; color: #e2e8f0; line-height: 1.7; flex-shrink: 0;">
            <div><strong>تاريخ الإصدار:</strong> ${escapeHtml(dateStr)}</div>
            <div><strong>عدد اللجان:</strong> ${report.totalUniqueCommittees} لجان</div>
            <div><strong>رؤساء المستويات:</strong> ${report.assignedHeadsCount} من ${report.totalLevels}</div>
          </div>
        </div>

        <!-- بطاقات الإحصائيات -->
        <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 12px;">
          <div style="background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 10px; padding: 9px; text-align: center;">
            <div style="font-size: 10.5px; color: #3730a3; font-weight: 800;">عدد اللجان</div>
            <div style="font-size: 19px; color: #312e81; font-weight: 900;">${report.totalUniqueCommittees}</div>
          </div>
          <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 10px; padding: 9px; text-align: center;">
            <div style="font-size: 10.5px; color: #166534; font-weight: 800;">إجمالي المستويات</div>
            <div style="font-size: 19px; color: #14532d; font-weight: 900;">${report.totalLevels}</div>
          </div>
          <div style="background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 10px; padding: 9px; text-align: center;">
            <div style="font-size: 10.5px; color: #1e40af; font-weight: 800;">إجمالي المقيمين</div>
            <div style="font-size: 19px; color: #1e3a8a; font-weight: 900;">${report.totalEvaluators}</div>
          </div>
          <div style="background: #fffbeb; border: 1px solid #fde68a; border-radius: 10px; padding: 9px; text-align: center;">
            <div style="font-size: 10.5px; color: #92400e; font-weight: 800;">إجمالي المتسابقين</div>
            <div style="font-size: 19px; color: #78350f; font-weight: 900;">${report.totalParticipants}</div>
          </div>
        </div>

        <!-- أولاً: توزيع اللجان (كل لجنة ومن فيها وما هي المستويات التي ستقيمها) -->
        <div class="section-title pdf-avoid-break" style="${sectionTitleStyle}">
          <span>أولاً: توزيع لجان التحكيم (أعضاء كل لجنة والمستويات التي ستقيمها)</span>
          <span style="font-size: 11px; color: #fde68a;">إجمالي اللجان: ${report.totalUniqueCommittees}</span>
        </div>
        <table style="${tableStyle}">
          <thead>
            <tr style="background: #ecfdf5; color: #064e3b;">
              <th style="padding: 8px; border: 1px solid #cbd5e1; width: 36px; text-align: center;">م</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; width: 155px;">اسم اللجنة</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1;">أعضاء اللجنة (المقيمون فيها)</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; width: 255px;">المستويات التي ستقيمها اللجنة</th>
              <th style="padding: 8px; border: 1px solid #cbd5e1; width: 72px; text-align: center;">المتسابقون</th>
            </tr>
          </thead>
          <tbody>
            ${committeesRowsHtml}
          </tbody>
        </table>

        <!-- ثانياً: توزيع المستويات (كل مستوى ورئيسه واللجان التي ستقيمه) -->
        <div class="section-title pdf-avoid-break" style="${sectionTitleStyle}">
          <span>ثانياً: توزيع المستويات (رئيس كل مستوى واللجان المكلّفة بتقييمه)</span>
          <span style="font-size: 11px; color: #fde68a;">إجمالي المستويات: ${report.totalLevels}</span>
        </div>
        <table style="${tableStyle}">
          <thead>
            <tr style="background: #ecfdf5; color: #064e3b;">
              <th style="padding: 8px; border: 1px solid #cbd5e1; width: 36px; text-align: center;">م</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; width: 165px;">المستوى والمقرر</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; width: 155px; text-align: center;">رئيس المستوى</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1;">اللجان المكلّفة بتقييم هذا المستوى وأعضاؤها</th>
            </tr>
          </thead>
          <tbody>
            ${levelsRowsHtml}
          </tbody>
        </table>

        <!-- ثالثاً: فهرس المقيمين واللجان -->
        <div class="section-title pdf-avoid-break" style="${sectionTitleStyle}">
          <span>ثالثاً: فهرس المقيمين وصفاتهم ولجانهم والمستويات المسندة إليهم</span>
          <span style="font-size: 11px; color: #fde68a;">إجمالي المقيمين: ${report.totalEvaluators}</span>
        </div>
        <table style="${tableStyle}">
          <thead>
            <tr style="background: #ecfdf5; color: #064e3b;">
              <th style="padding: 7px 8px; border: 1px solid #cbd5e1; width: 36px; text-align: center;">م</th>
              <th style="padding: 7px 10px; border: 1px solid #cbd5e1;">اسم المقيم</th>
              <th style="padding: 7px 10px; border: 1px solid #cbd5e1; text-align: center; width: 155px;">الصفة / رئاسة المستوى</th>
              <th style="padding: 7px 10px; border: 1px solid #cbd5e1;">اللجان المشارك فيها</th>
              <th style="padding: 7px 10px; border: 1px solid #cbd5e1;">المستويات المسندة</th>
            </tr>
          </thead>
          <tbody>
            ${evaluatorsIndexRowsHtml}
          </tbody>
        </table>
      </div>
    `;

    const safeName = (comp.name || 'المسابقة').replace(/[\\/:*?"<>|]/g, '_');
    const fileName = `توزيع_اللجان_والمستويات_${safeName}`;

    if (await isServerPdfAvailable()) {
      const fullServerHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <base href="${window.location.origin}/" />
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap" rel="stylesheet">
  <style>
    @page { size: A4 portrait; margin: 8mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { margin: 0; padding: 0; font-family: 'Tajawal', 'Cairo', sans-serif; direction: rtl; text-align: right; color: #0f172a; background: #ffffff; }
    tr { page-break-inside: avoid; break-inside: avoid; }
    thead { display: table-header-group; }
  </style>
</head>
<body dir="rtl">
  <div id="root">${documentMarkup}</div>
</body>
</html>`;

      const downloaded = await tryServerPdfDownload(fullServerHtml, 'portrait', fileName);
      if (downloaded) {
        showToast?.('تم تصدير وثيقة توزيع اللجان والمستويات بصيغة PDF بنجاح!', 'success');
        return;
      }
    }

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const container = document.createElement('div');
    container.style.width = '990px';
    container.style.background = '#ffffff';
    container.setAttribute('dir', 'rtl');
    container.innerHTML = documentMarkup;

    await appendDomElementToJsPdf({
      pdf,
      element: container,
      orientation: 'portrait',
      renderWidthPx: 990,
      marginMm: 6,
      atomicSelector: 'tr, .section-title, .pdf-avoid-break',
      startOnNewPage: false,
      inlineStyledOnly: true,
    });

    pdf.save(`${fileName}.pdf`);
    showToast?.('تم تصدير وثيقة توزيع اللجان والمستويات بصيغة PDF بنجاح!', 'success');
  } catch (err) {
    console.error('Committees PDF export failed:', err);
    showToast?.('تعذر تصدير ملف توزيع اللجان PDF، يرجى المحاولة مرة أخرى.', 'error');
  } finally {
    isExportingCommitteesPdf = false;
  }
}
