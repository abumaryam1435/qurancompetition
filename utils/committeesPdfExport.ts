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
  committeeHeadEvaluatorId: number | null;
  committeeHeadEvaluatorName: string | null;
}

export interface GroupedCommitteeSummary {
  key: string;
  name: string;
  evaluators: CompetitionEvaluator[];
  evaluatorIds: number[];
  headEvaluators: CompetitionEvaluator[];
  headEvaluatorIds: number[];
  levels: CommitteeLevelAssignment[];
  totalParticipants: number;
}

export interface LevelCommitteeDetail {
  committeeId: number;
  committeeName: string;
  headEvaluator: CompetitionEvaluator | null;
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
  headedCommitteeNames: string[];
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
  assignedCommitteeHeadsCount: number;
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
 * بطاقة مقيم مرتبة تظهر اسمه بالأعلى ومعلومات رئاسته (رئيس اللجنة / رئيس المستوى) تحته بخط صغير
 */
function renderEvaluatorChipWithRolesHtml(
  name: string,
  roles: string[],
  variant: 'committee' | 'level' = 'committee'
): string {
  const hasRoles = roles.length > 0;
  const bg = hasRoles
    ? '#fef3c7'
    : variant === 'committee'
    ? '#eff6ff'
    : '#ffffff';
  const color = hasRoles
    ? '#92400e'
    : variant === 'committee'
    ? '#1e3a8a'
    : '#0f172a';
  const border = hasRoles
    ? '#f59e0b'
    : variant === 'committee'
    ? '#bfdbfe'
    : '#cbd5e1';

  const subtitleHtml = hasRoles
    ? `<div style="display:block;font-size:8.5px;line-height:1.35;color:#b45309;font-weight:800;margin-top:2px;border-top:1px dashed rgba(217,119,6,0.35);padding-top:1.5px;text-align:right;">${roles
        .map(r => escapeHtml(r))
        .join(' • ')}</div>`
    : '';

  return `<div style="display:block;background:${bg};color:${color};border:1px solid ${border};border-radius:6px;padding:4px 8px;margin:2px;text-align:right;box-sizing:border-box;max-width:100%;">
    <div style="display:block;font-size:${variant === 'committee' ? '11px' : '10.5px'};font-weight:900;line-height:1.35;color:${color};text-align:right;">${
      hasRoles ? '★ ' : ''
    }${escapeHtml(name)}</div>
    ${subtitleHtml}
  </div>`;
}

/**
 * تجميع بيانات توزيع اللجان والمستويات ورؤساء اللجان ورؤساء المستويات بشكل مترابط ودقيق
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
      const commHeadEvaluator =
        comm.headEvaluatorId && evaluatorById.has(Number(comm.headEvaluatorId))
          ? evaluatorById.get(Number(comm.headEvaluatorId)) || null
          : null;
      const commParticipantsCount = levelParticipants.filter(
        p => Number(resolveParticipantCommitteeId(p, lvlCommittees)) === Number(comm.id)
      ).length;

      // تحديد مفتاح تجميع اللجنة عبر المستويات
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
          headEvaluators: commHeadEvaluator ? [commHeadEvaluator] : [],
          headEvaluatorIds: commHeadEvaluator ? [Number(commHeadEvaluator.id)] : [],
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

        if (
          commHeadEvaluator &&
          !group.headEvaluatorIds.includes(Number(commHeadEvaluator.id))
        ) {
          group.headEvaluatorIds.push(Number(commHeadEvaluator.id));
          group.headEvaluators.push(commHeadEvaluator);
          group.headEvaluators = sortByArabicName(group.headEvaluators);
        }
      }

      group.levels.push({
        levelId: Number(level.id),
        levelName: level.name,
        levelIndex: lvlIdx + 1,
        juzsOrSurahs: formatJuzsOrSurahsDisplay(level.juzsOrSurahs),
        participantsCount: commParticipantsCount,
        headEvaluatorName: headEvaluator ? headEvaluator.name : null,
        committeeHeadEvaluatorId: commHeadEvaluator ? Number(commHeadEvaluator.id) : null,
        committeeHeadEvaluatorName: commHeadEvaluator ? commHeadEvaluator.name : null,
      });
      group.totalParticipants += commParticipantsCount;

      return {
        committeeId: Number(comm.id),
        committeeName: comm.name,
        headEvaluator: commHeadEvaluator,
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

  // فهرس المقيمين: اللجان والمستويات ورئاسة اللجان ورئاسة المستويات
  const evaluatorsSummary: EvaluatorDistributionSummary[] = evaluators.map(ev => {
    const headedLevelNames = levelsSummary
      .filter(ls => ls.headEvaluator && Number(ls.headEvaluator.id) === Number(ev.id))
      .map(ls => ls.level.name);

    const headedCommitteeNameSet = new Set<string>();
    const committeeNameSet = new Set<string>();
    const levelNameSet = new Set<string>();
    let participantsCount = 0;

    levelsSummary.forEach(ls => {
      ls.committees.forEach(comm => {
        const commDisplayLabel =
          ls.committees.length > 1
            ? `${comm.committeeName} (${ls.level.name})`
            : comm.committeeName;

        if (comm.headEvaluator && Number(comm.headEvaluator.id) === Number(ev.id)) {
          headedCommitteeNameSet.add(commDisplayLabel);
        }
        if (comm.evaluators.some(ce => Number(ce.id) === Number(ev.id))) {
          committeeNameSet.add(commDisplayLabel);
          levelNameSet.add(ls.level.name);
          participantsCount += comm.participantsCount;
        }
      });
    });

    return {
      evaluator: ev,
      headedLevelNames,
      headedCommitteeNames: Array.from(headedCommitteeNameSet),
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
    assignedCommitteeHeadsCount: groupedCommittees.filter(
      g => g.headEvaluators.length > 0
    ).length,
  };
}

/**
 * تصدير وثيقة توزيع اللجان والمستويات ورؤساء اللجان والمستويات بصيغة PDF رسمية منسقة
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

    // خريطة رؤساء المستويات لتمييز الرئيس تحت اسم المقيم
    const headedLevelsByEvalId = new Map<number, string[]>();
    report.levelsSummary.forEach(ls => {
      if (ls.headEvaluator) {
        const id = Number(ls.headEvaluator.id);
        if (!headedLevelsByEvalId.has(id)) headedLevelsByEvalId.set(id, []);
        headedLevelsByEvalId.get(id)!.push(ls.level.name);
      }
    });

    // القسم الأول: جدول كل لجنة (من فيها من المقيمين مع صفة الرئاسة تحت اسم المقيم بخط صغير + المستويات التي ستقيمها)
    const committeesRowsHtml =
      report.groupedCommittees.length > 0
        ? report.groupedCommittees
            .map((comm, idx) => {
              const commLevelNames = new Set(comm.levels.map(l => l.levelName));
              // التأكد من ظهور رئيس اللجنة أيضاً إذا اختير من خارج قائمة أعضاء اللجنة المباشرين
              const displayedEvaluators: CompetitionEvaluator[] = [...comm.evaluators];
              const displayedIds = new Set(displayedEvaluators.map(e => Number(e.id)));
              comm.headEvaluators.forEach(hEv => {
                if (!displayedIds.has(Number(hEv.id))) {
                  displayedIds.add(Number(hEv.id));
                  displayedEvaluators.push(hEv);
                }
              });

              const evaluatorsHtml =
                displayedEvaluators.length > 0
                  ? displayedEvaluators
                      .map(ev => {
                        const rolesUnderName: string[] = [];
                        const isCommHead = comm.headEvaluatorIds.includes(Number(ev.id));
                        if (isCommHead) {
                          const headedSpecificLevels = comm.levels
                            .filter(lv => Number(lv.committeeHeadEvaluatorId) === Number(ev.id))
                            .map(lv => lv.levelName);
                          if (
                            comm.levels.length > 1 &&
                            headedSpecificLevels.length > 0 &&
                            headedSpecificLevels.length < comm.levels.length
                          ) {
                            rolesUnderName.push(
                              `رئيس اللجنة (${headedSpecificLevels.join('، ')})`
                            );
                          } else {
                            rolesUnderName.push('رئيس اللجنة');
                          }
                        }

                        const allHeadedLevels = headedLevelsByEvalId.get(Number(ev.id)) || [];
                        const headedInThisComm = allHeadedLevels.filter(ln =>
                          commLevelNames.has(ln)
                        );
                        const levelsToDisplay =
                          headedInThisComm.length > 0 ? headedInThisComm : allHeadedLevels;
                        if (levelsToDisplay.length > 0) {
                          rolesUnderName.push(`رئيس ${levelsToDisplay.join('، ')}`);
                        }

                        return renderEvaluatorChipWithRolesHtml(
                          ev.name,
                          rolesUnderName,
                          'committee'
                        );
                      })
                      .join('')
                  : `<div style="color:#dc2626;font-weight:700;font-size:11px;">لم يُسند مقيمون لهذه اللجنة بعد</div>`;

              const commHeadBadgeHtml =
                comm.headEvaluators.length > 0
                  ? `<div style="font-size:9.5px;color:#b45309;font-weight:900;margin-top:4px;background:#fef3c7;border:1px solid #f59e0b;border-radius:5px;padding:2px 6px;display:inline-block;">★ رئيس اللجنة: ${escapeHtml(
                      comm.headEvaluators.map(h => h.name).join('، ')
                    )}</div>`
                  : '';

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
                  <td style="padding:8px 10px;border:1px solid #cbd5e1;font-weight:900;color:#1e1b4b;width:165px;background:#eef2ff;vertical-align:top;">
                    <div>${escapeHtml(comm.name)}</div>
                    <div style="font-size:10px;color:#4338ca;font-weight:700;margin-top:2px;">${comm.evaluators.length} مقيم • ${comm.levels.length} ${comm.levels.length === 1 ? 'مستوى' : comm.levels.length === 2 ? 'مستويان' : 'مستويات'}</div>
                    ${commHeadBadgeHtml}
                  </td>
                  <td style="padding:8px 10px;border:1px solid #cbd5e1;vertical-align:top;">
                    <div style="display:flex;flex-wrap:wrap;align-items:flex-start;direction:rtl;">${evaluatorsHtml}</div>
                  </td>
                  <td style="padding:8px 10px;border:1px solid #cbd5e1;vertical-align:top;width:245px;">${levelsHtml}</td>
                  <td style="padding:8px;border:1px solid #cbd5e1;text-align:center;font-weight:900;color:#047857;width:70px;">${comm.totalParticipants}</td>
                </tr>
              `;
            })
            .join('')
        : `<tr><td colspan="5" style="padding:14px;border:1px solid #cbd5e1;text-align:center;color:#64748b;font-weight:700;">لا توجد لجان مسجلة حالياً</td></tr>`;

    // القسم الثاني: جدول كل مستوى (رئيس المستوى + اللجان التي ستقيمه وأعضاء كل لجنة مع الصفة تحت اسم كل مقيم)
    const levelsRowsHtml =
      report.levelsSummary.length > 0
        ? report.levelsSummary
            .map((ls, idx) => {
              const headHtml = ls.headEvaluator
                ? `<div style="display:inline-block;background:#fef3c7;color:#92400e;border:1px solid #f59e0b;border-radius:7px;padding:3px 9px;font-size:11px;font-weight:900;">★ ${escapeHtml(ls.headEvaluator.name)}</div>`
                : `<div style="color:#94a3b8;font-size:10.5px;font-weight:700;">لم يُحدد بعد</div>`;

              const committeesHtml = ls.committees
                .map(comm => {
                  const commDisplayEvaluators = [...comm.evaluators];
                  if (
                    comm.headEvaluator &&
                    !commDisplayEvaluators.some(
                      e => Number(e.id) === Number(comm.headEvaluator!.id)
                    )
                  ) {
                    commDisplayEvaluators.unshift(comm.headEvaluator);
                  }

                  const membersHtml =
                    commDisplayEvaluators.length > 0
                      ? commDisplayEvaluators
                          .map(ev => {
                            const rolesUnderName: string[] = [];
                            const isCommHead =
                              comm.headEvaluator &&
                              Number(comm.headEvaluator.id) === Number(ev.id);
                            const isLevelHead =
                              ls.headEvaluator &&
                              Number(ls.headEvaluator.id) === Number(ev.id);

                            if (isCommHead) rolesUnderName.push('رئيس اللجنة');
                            if (isLevelHead) rolesUnderName.push('رئيس المستوى');

                            return renderEvaluatorChipWithRolesHtml(
                              ev.name,
                              rolesUnderName,
                              'level'
                            );
                          })
                          .join('')
                      : `<div style="color:#dc2626;font-size:10px;font-weight:700;">لم يُسند مقيم</div>`;

                  return `<div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:7px;padding:6px 8px;margin-bottom:5px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-bottom:4px;border-bottom:1px dashed #e2e8f0;padding-bottom:3px;">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <span style="font-weight:900;color:#312e81;font-size:11px;">${escapeHtml(comm.committeeName)}</span>
                        ${
                          comm.headEvaluator
                            ? `<span style="font-size:9.5px;font-weight:900;color:#92400e;background:#fef3c7;border:1px solid #f59e0b;border-radius:5px;padding:1px 6px;">★ رئيس اللجنة: ${escapeHtml(comm.headEvaluator.name)}</span>`
                            : ''
                        }
                      </div>
                      <span style="font-size:10px;font-weight:800;color:#047857;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:5px;padding:1px 6px;">${comm.evaluators.length} مقيم • ${comm.participantsCount} متسابق</span>
                    </div>
                    <div style="display:flex;flex-wrap:wrap;align-items:flex-start;direction:rtl;">${membersHtml}</div>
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
                  <td style="padding:8px 10px;border:1px solid #cbd5e1;text-align:center;vertical-align:middle;width:150px;background:#fffbeb;">${headHtml}</td>
                  <td style="padding:8px 10px;border:1px solid #cbd5e1;vertical-align:top;">${committeesHtml}</td>
                </tr>
              `;
            })
            .join('')
        : `<tr><td colspan="4" style="padding:14px;border:1px solid #cbd5e1;text-align:center;color:#64748b;font-weight:700;">لا توجد مستويات مسجلة حالياً</td></tr>`;

    // القسم الثالث: فهرس المقيمين السريع (مع إظهار صفة الرئاسة تحت اسم المقيم بخط صغير أيضاً)
    const evaluatorsIndexRowsHtml =
      report.evaluatorsSummary.length > 0
        ? report.evaluatorsSummary
            .map((item, idx) => {
              const roleLines: string[] = [];
              if (item.headedCommitteeNames.length > 0) {
                roleLines.push(`رئيس لجنة: ${item.headedCommitteeNames.join('، ')}`);
              }
              if (item.headedLevelNames.length > 0) {
                roleLines.push(`رئيس مستوى: ${item.headedLevelNames.join('، ')}`);
              }

              const roleBadgesHtml =
                roleLines.length > 0
                  ? roleLines
                      .map(
                        line =>
                          `<div style="display:inline-block;background:#fef3c7;color:#92400e;border:1px solid #f59e0b;border-radius:5px;padding:2px 6px;margin:1.5px;font-size:9.5px;font-weight:900;">★ ${escapeHtml(line)}</div>`
                      )
                      .join('')
                  : `<span style="color:#475569;font-size:10.5px;font-weight:700;">عضو لجنة</span>`;

              const smallSubUnderName =
                roleLines.length > 0
                  ? `<div style="font-size:8.5px;color:#b45309;font-weight:800;margin-top:2px;line-height:1.35;">★ ${roleLines
                      .map(escapeHtml)
                      .join(' • ')}</div>`
                  : '';

              return `
                <tr style="background:${idx % 2 === 0 ? '#ffffff' : '#f8fafc'};">
                  <td style="padding:6px 8px;border:1px solid #cbd5e1;text-align:center;font-weight:800;width:36px;">${idx + 1}</td>
                  <td style="padding:6px 10px;border:1px solid #cbd5e1;font-weight:900;color:#0f172a;">
                    <div>${escapeHtml(item.evaluator.name)}</div>
                    ${smallSubUnderName}
                  </td>
                  <td style="padding:6px 10px;border:1px solid #cbd5e1;text-align:center;">${roleBadgesHtml}</td>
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
            <div style="font-size: 18px; font-weight: 900; color: #ffffff;">كشف وتوزيع لجان التحكيم ورؤساء اللجان والمستويات</div>
            <div style="font-size: 13px; font-weight: 800; color: #fde68a; margin-top: 2px;">${escapeHtml(comp.name)}${comp.seasonText ? ` — ${escapeHtml(comp.seasonText)}` : ''}</div>
          </div>
          <div style="text-align: left; font-size: 11px; color: #e2e8f0; line-height: 1.7; flex-shrink: 0;">
            <div><strong>تاريخ الإصدار:</strong> ${escapeHtml(dateStr)}</div>
            <div><strong>رؤساء اللجان:</strong> ${report.assignedCommitteeHeadsCount} من ${report.totalUniqueCommittees}</div>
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
          <span>أولاً: توزيع لجان التحكيم (أعضاء كل لجنة ورؤساؤها والمستويات التي ستقيمها)</span>
          <span style="font-size: 11px; color: #fde68a;">إجمالي اللجان: ${report.totalUniqueCommittees}</span>
        </div>
        <table style="${tableStyle}">
          <thead>
            <tr style="background: #ecfdf5; color: #064e3b;">
              <th style="padding: 8px; border: 1px solid #cbd5e1; width: 36px; text-align: center;">م</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; width: 165px;">اسم اللجنة ورئيسها</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1;">أعضاء اللجنة (المقيمون وصفات الرئاسة)</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; width: 245px;">المستويات التي ستقيمها اللجنة</th>
              <th style="padding: 8px; border: 1px solid #cbd5e1; width: 70px; text-align: center;">المتسابقون</th>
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
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; width: 150px; text-align: center;">رئيس المستوى</th>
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
              <th style="padding: 7px 10px; border: 1px solid #cbd5e1; text-align: center; width: 175px;">الصفة / رئاسة اللجنة والمستوى</th>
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
