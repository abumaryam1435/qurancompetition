import { jsPDF } from 'jspdf';
import {
  Competition,
  CompetitionCommittee,
  CompetitionEvaluator,
  CompetitionLevel,
  CompetitionParticipant,
} from '../types';
import {
  formatJuzsOrSurahsDisplay,
  resolveLevelCommittees,
  resolveParticipantCommitteeId,
  sortByArabicName,
} from './juzUtils';
import {
  buildOfficialCrestsBannerHtml,
  getOfficialCrestDataUrls,
  getOfficialCrestImages,
  isServerPdfAvailable,
  OfficialCrestImages,
  sanitizePdfFileName,
  tryServerPdfDownload,
  waitFontsBriefly,
  yieldToMainThread,
} from './fastPdfExport';

let isExportingGradingSheetsPdf = false;

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface CommitteeSheetEvaluatorColumn {
  id: number | null;
  name: string;
  isCommitteeHead: boolean;
  isLevelHead: boolean;
}

export interface CommitteeGradingSheetData {
  levelId: number;
  levelIndex: number;
  levelName: string;
  juzsOrSurahs: string;
  levelHeadName: string | null;
  committeeId: number;
  committeeName: string;
  committeeHeadName: string | null;
  evaluators: CommitteeSheetEvaluatorColumn[];
  participants: CompetitionParticipant[];
}

function resolveCommitteeEvaluators(
  level: CompetitionLevel,
  committee: CompetitionCommittee,
  allLevelCommittees: CompetitionCommittee[],
  allEvaluators: CompetitionEvaluator[],
  levelHeadId: number | null
): CommitteeSheetEvaluatorColumn[] {
  const evaluatorById = new Map<number, CompetitionEvaluator>();
  allEvaluators.forEach(ev => evaluatorById.set(Number(ev.id), ev));

  const explicitIds = new Set((committee.evaluatorIds || []).map(Number));
  let matched = allEvaluators.filter(ev => explicitIds.has(Number(ev.id)));

  if (matched.length === 0 && allLevelCommittees.length === 1) {
    matched = allEvaluators.filter(ev => {
      const ids = Array.isArray(ev.levelIds) ? ev.levelIds.map(Number) : [];
      return ids.length === 0 || ids.includes(Number(level.id));
    });
  }

  const commHeadId =
    committee.headEvaluatorId && evaluatorById.has(Number(committee.headEvaluatorId))
      ? Number(committee.headEvaluatorId)
      : null;

  if (commHeadId && !matched.some(ev => Number(ev.id) === commHeadId)) {
    const headEv = evaluatorById.get(commHeadId);
    if (headEv) matched = [headEv, ...matched];
  }

  if (matched.length === 0) {
    return [
      { id: null, name: 'المقيم الأول', isCommitteeHead: false, isLevelHead: false },
      { id: null, name: 'المقيم الثاني', isCommitteeHead: false, isLevelHead: false },
    ];
  }

  const sorted = sortByArabicName(matched);
  // وضع رئيس اللجنة أولاً لسهولة المراجعة والترتيب الرسمي في الكشف الورقي
  if (commHeadId) {
    const headIdx = sorted.findIndex(ev => Number(ev.id) === commHeadId);
    if (headIdx > 0) {
      const [headItem] = sorted.splice(headIdx, 1);
      sorted.unshift(headItem);
    }
  }

  return sorted.map(ev => ({
    id: Number(ev.id),
    name: ev.name,
    isCommitteeHead: commHeadId !== null && Number(ev.id) === commHeadId,
    isLevelHead: levelHeadId !== null && Number(ev.id) === levelHeadId,
  }));
}

/**
 * تجميع كشوفات رصد الدرجات الفارغة لكل لجنة ضمن كل مستوى بالترتيب الهجائي للمتسابقين
 */
export function buildCommitteeGradingSheetsData(
  comp: Competition
): CommitteeGradingSheetData[] {
  const levels = comp.levels || [];
  const allEvaluators = sortByArabicName(comp.evaluators || []);
  const allParticipants = comp.participants || [];
  const evaluatorById = new Map<number, CompetitionEvaluator>();
  allEvaluators.forEach(ev => evaluatorById.set(Number(ev.id), ev));

  const sheets: CommitteeGradingSheetData[] = [];

  levels.forEach((level, lvlIdx) => {
    const lvlCommittees = resolveLevelCommittees(level, allEvaluators);
    const levelParticipants = allParticipants.filter(
      p => Number(p.levelId) === Number(level.id)
    );
    const levelHeadEval =
      level.headEvaluatorId && evaluatorById.has(Number(level.headEvaluatorId))
        ? evaluatorById.get(Number(level.headEvaluatorId)) || null
        : null;
    const levelHeadId = levelHeadEval ? Number(levelHeadEval.id) : null;

    lvlCommittees.forEach(comm => {
      const commParticipants = sortByArabicName(
        levelParticipants.filter(
          p => Number(resolveParticipantCommitteeId(p, lvlCommittees)) === Number(comm.id)
        )
      );

      if (commParticipants.length === 0) return;

      const commHeadEval =
        comm.headEvaluatorId && evaluatorById.has(Number(comm.headEvaluatorId))
          ? evaluatorById.get(Number(comm.headEvaluatorId)) || null
          : null;

      const evaluators = resolveCommitteeEvaluators(
        level,
        comm,
        lvlCommittees,
        allEvaluators,
        levelHeadId
      );

      sheets.push({
        levelId: Number(level.id),
        levelIndex: lvlIdx + 1,
        levelName: level.name,
        juzsOrSurahs: formatJuzsOrSurahsDisplay(level.juzsOrSurahs),
        levelHeadName: levelHeadEval ? levelHeadEval.name : null,
        committeeId: Number(comm.id),
        committeeName: comm.name,
        committeeHeadName: commHeadEval ? commHeadEval.name : null,
        evaluators,
        participants: commParticipants,
      });
    });
  });

  return sheets;
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  rawText: string,
  maxWidth: number
): string[] {
  const clean = (rawText ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (ctx.measureText(clean).width <= maxWidth) return [clean];

  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = '';
      }
      if (ctx.measureText(word).width <= maxWidth) {
        current = word;
      } else {
        let slice = '';
        for (const ch of word) {
          if (ctx.measureText(slice + ch).width > maxWidth && slice) {
            lines.push(slice);
            slice = ch;
          } else {
            slice += ch;
          }
        }
        current = slice;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawFittedLogo(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  align: 'right' | 'center' | 'left'
) {
  if (!img || !img.naturalWidth || !img.naturalHeight) return;
  const ratio = Math.min(boxW / img.naturalWidth, boxH / img.naturalHeight);
  const drawW = img.naturalWidth * ratio;
  const drawH = img.naturalHeight * ratio;
  const drawY = boxY + (boxH - drawH) / 2;
  let drawX = boxX + (boxW - drawW) / 2;
  if (align === 'right') {
    drawX = boxX + boxW - drawW;
  } else if (align === 'left') {
    drawX = boxX;
  }
  ctx.drawImage(img, drawX, drawY, drawW, drawH);
}

/**
 * بناء HTML للطباعة عبر الخادم (Puppeteer) — كل لجنة في مستوى تبدأ بصفحة جديدة وتتكرر الترويسة والشعارات في كل صفحة
 */
function buildServerGradingSheetsHtml(
  comp: Competition,
  sheets: CommitteeGradingSheetData[],
  orientation: 'portrait' | 'landscape',
  crestsBannerHtml: string
): string {
  const sectionsHtml = sheets
    .map((sheet, sheetIdx) => {
      const totalCols = 2 + sheet.evaluators.length + 1;
      const evalCount = sheet.evaluators.length;
      const nameColWidth =
        orientation === 'landscape'
          ? evalCount >= 6
            ? '26%'
            : '30%'
          : evalCount <= 2
          ? '40%'
          : evalCount === 3
          ? '34%'
          : '29%';
      const avgColWidth = orientation === 'landscape' ? '10%' : '12%';

      const evalHeadersHtml = sheet.evaluators
        .map(ev => {
          const roleTag = ev.isCommitteeHead
            ? `<div style="font-size:8.5px;color:#b45309;font-weight:900;margin-top:2px;">★ رئيس اللجنة</div>`
            : `<div style="font-size:8.5px;color:#047857;font-weight:700;margin-top:2px;">درجة التقييم</div>`;
          return `<th style="padding:6px 5px;border-top:1.2px solid #94a3b8;border-bottom:1.5px solid #64748b;border-left:1px solid #94a3b8;text-align:center;vertical-align:middle;background:#ecfdf5;color:#064e3b;line-height:1.3;">
            <div style="font-size:10.5px;font-weight:900;color:#064e3b;">${escapeHtml(ev.name)}</div>
            ${roleTag}
          </th>`;
        })
        .join('');

      const rowsHtml = sheet.participants
        .map((p, pIdx) => {
          const rowBg = pIdx % 2 === 0 ? '#ffffff' : '#f8fafc';
          const blankEvalCells = sheet.evaluators
            .map(
              () =>
                `<td style="padding:0;border-bottom:1px solid #94a3b8;border-left:1px solid #94a3b8;height:31px;background:${rowBg};"></td>`
            )
            .join('');
          return `
            <tr style="background:${rowBg};">
              <td style="padding:5px 4px;border-right:1.2px solid #94a3b8;border-bottom:1px solid #94a3b8;border-left:1px solid #94a3b8;text-align:center;font-weight:800;font-size:11px;color:#334155;height:31px;background:#f8fafc;">${pIdx + 1}</td>
              <td style="padding:5px 9px;border-bottom:1px solid #94a3b8;border-left:1px solid #94a3b8;font-weight:800;font-size:11.8px;color:#0f172a;height:31px;line-height:1.35;">${escapeHtml(p.name)}</td>
              ${blankEvalCells}
              <td style="padding:0;border-bottom:1px solid #94a3b8;border-left:1.2px solid #94a3b8;border-right:2px solid #065f46;height:31px;background:${pIdx % 2 === 0 ? '#fffdf5' : '#fefce8'};"></td>
            </tr>
          `;
        })
        .join('');

      const signatureBoxesHtml = sheet.evaluators
        .map(
          ev => `
          <div style="flex:1;min-width:120px;border:1px dashed #94a3b8;border-radius:8px;padding:7px 8px;background:#ffffff;text-align:center;">
            <div style="font-size:10px;font-weight:900;color:#0f172a;">${escapeHtml(ev.name)}</div>
            ${
              ev.isCommitteeHead
                ? `<div style="font-size:8.5px;font-weight:800;color:#b45309;margin-top:1px;">★ رئيس اللجنة</div>`
                : `<div style="font-size:8.5px;font-weight:700;color:#64748b;margin-top:1px;">عضو لجنة التحكيم</div>`
            }
            <div style="margin-top:18px;border-top:1px dotted #64748b;padding-top:3px;font-size:9px;color:#64748b;font-weight:700;">التوقيع</div>
          </div>
        `
        )
        .join('');

      const metaBadges: string[] = [];
      if (sheet.juzsOrSurahs) {
        metaBadges.push(`<span><strong>المقرر:</strong> ${escapeHtml(sheet.juzsOrSurahs)}</span>`);
      }
      if (sheet.committeeHeadName) {
        metaBadges.push(`<span><strong>رئيس اللجنة:</strong> ${escapeHtml(sheet.committeeHeadName)}</span>`);
      }
      if (sheet.levelHeadName) {
        metaBadges.push(`<span><strong>رئيس المستوى:</strong> ${escapeHtml(sheet.levelHeadName)}</span>`);
      }
      metaBadges.push(`<span><strong>تاريخ التقييم:</strong> ...... / ...... / 144... هـ</span>`);

      return `
        <section class="committee-sheet" style="${sheetIdx > 0 ? 'page-break-before: always; break-before: page;' : ''}">
          <div class="sheet-top-banner" style="margin-bottom:7px;">
            ${crestsBannerHtml}
            <div style="background:linear-gradient(135deg,#064e3b,#0f2347);color:#ffffff;padding:10px 14px;border-radius:0 0 10px 10px;border:1px solid rgba(212,175,55,0.6);border-top:none;border-bottom:3.5px solid #d4af37;display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div>
                <div style="font-size:14.5px;font-weight:900;color:#ffffff;">كشف رصد درجات المتسابقين (نسخة ورقية احتياطية)</div>
                <div style="font-size:11px;font-weight:800;color:#fde68a;margin-top:2px;">${escapeHtml(comp.name)}${comp.seasonText ? ` — ${escapeHtml(comp.seasonText)}` : ''}</div>
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
                <div style="background:rgba(255,255,255,0.14);border:1px solid rgba(253,230,138,0.6);border-radius:7px;padding:3px 9px;text-align:center;">
                  <div style="font-size:8.5px;color:#fde68a;font-weight:700;">المستوى</div>
                  <div style="font-size:11.5px;color:#ffffff;font-weight:900;">${escapeHtml(sheet.levelName)}</div>
                </div>
                <div style="background:rgba(212,175,55,0.22);border:1px solid #fcd34d;border-radius:7px;padding:3px 9px;text-align:center;">
                  <div style="font-size:8.5px;color:#fef3c7;font-weight:700;">اللجنة</div>
                  <div style="font-size:11.5px;color:#ffffff;font-weight:900;">${escapeHtml(sheet.committeeName)}</div>
                </div>
                <div style="background:rgba(255,255,255,0.12);border:1px solid rgba(255,255,255,0.3);border-radius:7px;padding:3px 8px;text-align:center;">
                  <div style="font-size:8.5px;color:#e2e8f0;font-weight:700;">المتسابقون</div>
                  <div style="font-size:11.5px;color:#ffffff;font-weight:900;">${sheet.participants.length}</div>
                </div>
              </div>
            </div>
            <div style="margin-top:5px;padding:4px 10px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:7px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;font-size:10px;color:#334155;">
              ${metaBadges.join('<span style="color:#cbd5e1;">|</span>')}
            </div>
          </div>

          <table class="grading-table" style="width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;background:#ffffff;">
            <thead>
              <tr class="repeat-context-row">
                <th colspan="${totalCols}" style="padding:4px 10px;border:1.2px solid #065f46;border-bottom:none;background:#064e3b;color:#ffffff;font-size:10px;font-weight:800;text-align:right;border-radius:6px 6px 0 0;">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                    <span>${escapeHtml(sheet.levelName)} — ${escapeHtml(sheet.committeeName)}</span>
                    <span style="color:#fde68a;font-size:9.5px;">كشف رصد الدرجات الاحتياطي (${sheet.participants.length} متسابق)</span>
                  </div>
                </th>
              </tr>
              <tr class="repeat-columns-row">
                <th style="padding:6px 4px;border-top:1.2px solid #94a3b8;border-right:1.2px solid #94a3b8;border-bottom:1.5px solid #64748b;border-left:1px solid #94a3b8;width:36px;text-align:center;background:#ecfdf5;color:#064e3b;font-size:11px;font-weight:900;">م</th>
                <th style="padding:6px 9px;border-top:1.2px solid #94a3b8;border-bottom:1.5px solid #64748b;border-left:1px solid #94a3b8;width:${nameColWidth};text-align:right;background:#ecfdf5;color:#064e3b;font-size:11.5px;font-weight:900;">اسم المتسابق</th>
                ${evalHeadersHtml}
                <th style="padding:6px 5px;border-top:1.2px solid #94a3b8;border-bottom:1.5px solid #64748b;border-left:1.2px solid #94a3b8;border-right:2px solid #065f46;width:${avgColWidth};text-align:center;background:#fef3c7;color:#78350f;line-height:1.3;">
                  <div style="font-size:11.5px;font-weight:900;">المتوسط</div>
                  <div style="font-size:8.5px;font-weight:800;color:#92400e;">النهائي</div>
                </th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>

          <div class="signature-block" style="margin-top:10px;padding:9px 12px;background:#f8fafc;border:1.2px solid #cbd5e1;border-radius:9px;page-break-inside:avoid;break-inside:avoid;">
            <div style="font-size:10.5px;font-weight:900;color:#064e3b;margin-bottom:7px;display:flex;justify-content:space-between;align-items:center;">
              <span>اعتماد وتوقيع أعضاء اللجنة بعد إتمام رصد الدرجات والمراجعة:</span>
              <span style="font-size:9.5px;color:#64748b;font-weight:700;">${escapeHtml(sheet.levelName)} — ${escapeHtml(sheet.committeeName)} (${sheet.participants.length} متسابق)</span>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:stretch;">
              ${signatureBoxesHtml}
            </div>
          </div>
        </section>
      `;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <base href="${window.location.origin}/" />
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap" rel="stylesheet">
  <style>
    @page { size: A4 ${orientation}; margin: 7mm 7mm 9mm 7mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { margin: 0; padding: 0; font-family: 'Tajawal', 'Cairo', sans-serif; direction: rtl; text-align: right; color: #0f172a; background: #ffffff; }
    table.grading-table { width: 100%; border-collapse: separate; border-spacing: 0; }
    table.grading-table thead { display: table-header-group !important; break-inside: avoid; page-break-inside: avoid; }
    table.grading-table tbody { display: table-row-group; }
    table.grading-table tr { page-break-inside: avoid; break-inside: avoid; }
    .sheet-top-banner { page-break-inside: avoid; break-inside: avoid; }
    .signature-block { page-break-inside: avoid; break-inside: avoid; }
  </style>
</head>
<body dir="rtl">
  <div id="root">${sectionsHtml}</div>
</body>
</html>`;
}

/**
 * تصيير كشف لجنة واحدة مباشرة على Canvas بدقة 2x فائقة الوضوح وإضافته إلى jsPDF
 * (سريع جداً ومضمون 100% على Netlify والمتصفحات والهواتف مع تكرار ترويسة الشعارات والأعمدة في كل صفحة)
 */
async function appendCommitteeGradingSheetCanvasToPdf(params: {
  pdf: jsPDF;
  comp: Competition;
  sheet: CommitteeGradingSheetData;
  sheetIndex: number;
  totalSheets: number;
  orientation: 'portrait' | 'landscape';
  crestImages: OfficialCrestImages;
  startOnNewPage: boolean;
}): Promise<number> {
  const {
    pdf,
    comp,
    sheet,
    sheetIndex,
    totalSheets,
    orientation,
    crestImages,
    startOnNewPage,
  } = params;

  const marginMm = 6;
  const usableWidthMm = pdf.internal.pageSize.getWidth() - marginMm * 2;
  const usableHeightMm = pdf.internal.pageSize.getHeight() - marginMm * 2;

  const logicalWidth = orientation === 'landscape' ? 1420 : 1040;
  const logicalHeight = Math.floor(logicalWidth * (usableHeightMm / usableWidthMm));
  const scale = 2;

  const canvas = document.createElement('canvas');
  canvas.width = logicalWidth * scale;
  canvas.height = logicalHeight * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return 0;

  const fontFamily = "'Tajawal', 'Cairo', 'Amiri', system-ui, sans-serif";
  const outerPadX = 14;
  const outerPadY = 12;
  const tableWidth = logicalWidth - outerPadX * 2;

  // توزيع عرض الأعمدة بوضوح وتناسق ممتاز للكتابة اليدوية
  const evalCount = sheet.evaluators.length;
  const serialW = 42;
  const avgW = orientation === 'landscape' ? 128 : 114;
  const nameRatio =
    orientation === 'landscape'
      ? evalCount >= 6
        ? 0.25
        : 0.29
      : evalCount <= 2
      ? 0.40
      : evalCount === 3
      ? 0.34
      : 0.29;
  const nameW = Math.floor(tableWidth * nameRatio);
  const remainingForEvals = Math.max(160, tableWidth - serialW - nameW - avgW);
  const singleEvalW = remainingForEvals / Math.max(1, evalCount);

  interface ColLayout {
    kind: 'serial' | 'name' | 'evaluator' | 'average';
    rightX: number;
    leftX: number;
    w: number;
    title: string;
    subtitle?: string;
    isCommitteeHead?: boolean;
  }

  const cols: ColLayout[] = [];
  let cx = logicalWidth - outerPadX;

  cols.push({
    kind: 'serial',
    rightX: cx,
    leftX: cx - serialW,
    w: serialW,
    title: 'م',
  });
  cx -= serialW;

  cols.push({
    kind: 'name',
    rightX: cx,
    leftX: cx - nameW,
    w: nameW,
    title: 'اسم المتسابق',
  });
  cx -= nameW;

  sheet.evaluators.forEach(ev => {
    cols.push({
      kind: 'evaluator',
      rightX: cx,
      leftX: cx - singleEvalW,
      w: singleEvalW,
      title: ev.name,
      subtitle: ev.isCommitteeHead ? '★ رئيس اللجنة' : 'درجة التقييم',
      isCommitteeHead: ev.isCommitteeHead,
    });
    cx -= singleEvalW;
  });

  const actualAvgW = Math.max(70, cx - outerPadX);
  cols.push({
    kind: 'average',
    rightX: cx,
    leftX: outerPadX,
    w: actualAvgW,
    title: 'المتوسط',
    subtitle: 'النهائي',
  });

  // حساب ارتفاع ترويسة الأعمدة تلقائياً ليناسب أسماء المقيمين الطويلة بدون أي قص
  const evalHeaderFontSize = evalCount >= 5 ? 10.5 : 11.5;
  const headerLineH = 14.5;
  let maxHeaderLines = 1;
  const wrappedHeaders = cols.map(col => {
    if (col.kind === 'evaluator') {
      ctx.font = `900 ${evalHeaderFontSize}px ${fontFamily}`;
      const lines = wrapTextLines(ctx, col.title, Math.max(24, col.w - 10));
      if (lines.length > maxHeaderLines) maxHeaderLines = lines.length;
      return lines;
    }
    return [col.title];
  });
  const headerRowHeight = Math.max(44, maxHeaderLines * headerLineH + 24);

  // تجهيز صفوف المتسابقين بارتفاع مريح للكتابة اليدوية
  const nameCol = cols[1];
  const rowLineH = 16;
  const minRowHeight = 32;
  const preparedRows = sheet.participants.map((p, idx) => {
    ctx.font = `800 12.5px ${fontFamily}`;
    const nameLines = wrapTextLines(ctx, p.name || '', Math.max(60, nameCol.w - 16));
    const height = Math.max(minRowHeight, nameLines.length * rowLineH + 14);
    return {
      serial: String(idx + 1),
      nameLines,
      height,
    };
  });

  const crestBandH = orientation === 'landscape' ? 54 : 62;
  const titleBannerH = 54;
  const metaBarH = 26;
  const footerHeight = 22;
  const signatureBlockH = 82;

  const tableStartY =
    outerPadY + crestBandH + titleBannerH + 6 + metaBarH + 7 + headerRowHeight;
  const maxBodyY = logicalHeight - outerPadY - footerHeight;

  // تقسيم الصفوف إلى صفحات مع مراعاة مساحة صندوق التوقيعات في الصفحة الأخيرة
  const pageSlices: { startIdx: number; endIdx: number }[] = [];
  let cursor = 0;
  while (cursor < preparedRows.length) {
    let y = tableStartY;
    const startIdx = cursor;
    while (cursor < preparedRows.length) {
      const rh = preparedRows[cursor].height;
      if (y + rh > maxBodyY && cursor > startIdx) break;
      y += rh;
      cursor++;
    }
    pageSlices.push({ startIdx, endIdx: cursor });
  }

  // التحقق من توفر مساحة لصندوق التوقيعات في آخر صفحة؛ وإن لم تكفِ ننقل آخر صفين مع صندوق التوقيعات لصفحة تالية متناسقة
  if (pageSlices.length > 0) {
    const lastSlice = pageSlices[pageSlices.length - 1];
    let lastPageRowsH = 0;
    for (let i = lastSlice.startIdx; i < lastSlice.endIdx; i++) {
      lastPageRowsH += preparedRows[i].height;
    }
    if (tableStartY + lastPageRowsH + 10 + signatureBlockH > maxBodyY) {
      const countInLast = lastSlice.endIdx - lastSlice.startIdx;
      if (countInLast > 3) {
        const splitAt = lastSlice.endIdx - 2;
        const origEnd = lastSlice.endIdx;
        lastSlice.endIdx = splitAt;
        pageSlices.push({ startIdx: splitAt, endIdx: origEnd });
      } else {
        pageSlices.push({ startIdx: lastSlice.endIdx, endIdx: lastSlice.endIdx });
      }
    }
  }

  const totalPagesForSheet = pageSlices.length;

  for (let pIdx = 0; pIdx < totalPagesForSheet; pIdx++) {
    const slice = pageSlices[pIdx];
    const isLastPageOfSheet = pIdx === totalPagesForSheet - 1;

    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);

    // خلفية الصفحة والإطار الخارجي
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, logicalWidth, logicalHeight);

    drawRoundedRect(ctx, 4, 4, logicalWidth - 8, logicalHeight - 8, 12);
    ctx.strokeStyle = '#065f46';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    let yCursor = outerPadY;

    // 1. ترويسة الشعارات الثلاثة الرسمية أعلى كل صفحة
    drawRoundedRect(ctx, outerPadX, yCursor, tableWidth, crestBandH, 9);
    const crestBg = ctx.createLinearGradient(0, yCursor, 0, yCursor + crestBandH);
    crestBg.addColorStop(0, '#f8fcf8');
    crestBg.addColorStop(0.5, '#f2f8f2');
    crestBg.addColorStop(1, '#eaf3ea');
    ctx.fillStyle = crestBg;
    ctx.fill();
    ctx.strokeStyle = 'rgba(212, 175, 55, 0.8)';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    const stripGrad = ctx.createLinearGradient(outerPadX, 0, outerPadX + tableWidth, 0);
    stripGrad.addColorStop(0, '#09152C');
    stripGrad.addColorStop(0.28, '#1C3B70');
    stripGrad.addColorStop(0.5, '#D4AF37');
    stripGrad.addColorStop(0.72, '#1C3B70');
    stripGrad.addColorStop(1, '#09152C');
    ctx.fillStyle = stripGrad;
    ctx.fillRect(outerPadX + 4, yCursor + 1, tableWidth - 8, 4);

    const innerPadX = 16;
    const logoPadTop = 8;
    const logoH = crestBandH - 13;
    const sideW = Math.floor(tableWidth * 0.24);
    const centerW = Math.floor(tableWidth * 0.44);

    drawFittedLogo(
      ctx,
      crestImages.rightGov,
      outerPadX + tableWidth - innerPadX - sideW,
      yCursor + logoPadTop,
      sideW,
      logoH,
      'right'
    );
    drawFittedLogo(
      ctx,
      crestImages.centerComp,
      outerPadX + Math.floor((tableWidth - centerW) / 2),
      yCursor + logoPadTop - 1,
      centerW,
      logoH + 2,
      'center'
    );
    drawFittedLogo(
      ctx,
      crestImages.leftAwqaf,
      outerPadX + innerPadX,
      yCursor + logoPadTop,
      sideW,
      logoH,
      'left'
    );

    yCursor += crestBandH;

    // 2. شريط العنوان الرسمي للمستوى واللجنة
    const bannerGrad = ctx.createLinearGradient(outerPadX, yCursor, outerPadX + tableWidth, yCursor + titleBannerH);
    bannerGrad.addColorStop(0, '#0f2347');
    bannerGrad.addColorStop(1, '#064e3b');
    ctx.fillStyle = bannerGrad;
    ctx.fillRect(outerPadX, yCursor, tableWidth, titleBannerH);
    // خط ذهبي سفلي
    ctx.fillStyle = '#d4af37';
    ctx.fillRect(outerPadX, yCursor + titleBannerH - 3.5, tableWidth, 3.5);

    // بطاقات المستوى واللجنة وعدد المتسابقين يسار الشريط
    const badgeH = 38;
    const badgeY = yCursor + 7;
    const badges = [
      { label: 'المتسابقون', value: String(sheet.participants.length), minW: 72, maxW: 96, gold: false },
      { label: 'اللجنة', value: sheet.committeeName, minW: 112, maxW: 205, gold: true },
      { label: 'المستوى', value: sheet.levelName, minW: 116, maxW: 215, gold: false },
    ];

    let bx = outerPadX + 12;
    for (const b of badges) {
      ctx.font = `900 12px ${fontFamily}`;
      const valW = ctx.measureText(b.value).width;
      const bw = Math.min(b.maxW, Math.max(b.minW, Math.ceil(valW + 22)));
      drawRoundedRect(ctx, bx, badgeY, bw, badgeH, 7);
      ctx.fillStyle = b.gold ? 'rgba(212, 175, 55, 0.24)' : 'rgba(255, 255, 255, 0.14)';
      ctx.fill();
      ctx.strokeStyle = b.gold ? '#fcd34d' : 'rgba(253, 230, 138, 0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = '#fde68a';
      ctx.font = `700 9px ${fontFamily}`;
      ctx.fillText(b.label, bx + bw / 2, badgeY + 11, bw - 10);

      ctx.fillStyle = '#ffffff';
      ctx.font = `900 12px ${fontFamily}`;
      ctx.fillText(b.value, bx + bw / 2, badgeY + 26.5, bw - 12);

      bx += bw + 7;
    }

    const titleMaxW = Math.max(220, logicalWidth - outerPadX - 14 - bx - 10);
    ctx.textBaseline = 'middle';
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 15.5px ${fontFamily}`;
    ctx.fillText(
      'كشف رصد درجات المتسابقين (نسخة ورقية احتياطية)',
      logicalWidth - outerPadX - 14,
      yCursor + 19,
      titleMaxW
    );

    ctx.fillStyle = '#fde68a';
    ctx.font = `800 11.5px ${fontFamily}`;
    const compSubtitle = `${comp.name || ''}${comp.seasonText ? ` — ${comp.seasonText}` : ''}`;
    ctx.fillText(compSubtitle, logicalWidth - outerPadX - 14, yCursor + 38, titleMaxW);

    yCursor += titleBannerH + 6;

    // 3. شريط البيانات التوضيحية (المقرر + رئيس اللجنة + رئيس المستوى + خانة التاريخ)
    drawRoundedRect(ctx, outerPadX, yCursor, tableWidth, metaBarH, 6);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();

    const metaParts: string[] = [];
    if (sheet.juzsOrSurahs) metaParts.push(`المقرر: ${sheet.juzsOrSurahs}`);
    if (sheet.committeeHeadName) metaParts.push(`رئيس اللجنة: ${sheet.committeeHeadName}`);
    if (sheet.levelHeadName) metaParts.push(`رئيس المستوى: ${sheet.levelHeadName}`);
    metaParts.push(`عدد المقيمين: ${sheet.evaluators.length}`);

    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#1e293b';
    ctx.font = `700 10.5px ${fontFamily}`;
    ctx.fillText(metaParts.join('   •   '), logicalWidth - outerPadX - 10, yCursor + metaBarH / 2);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#334155';
    ctx.font = `700 10.5px ${fontFamily}`;
    ctx.fillText('تاريخ التقييم: ...... / ...... / 144... هـ', outerPadX + 10, yCursor + metaBarH / 2);

    yCursor += metaBarH + 7;

    // 4. صف عناوين الجدول (أسماء المقيمين الفعلية + المتوسط)
    for (let cIdx = 0; cIdx < cols.length; cIdx++) {
      const col = cols[cIdx];
      ctx.fillStyle = col.kind === 'average' ? '#fef3c7' : '#ecfdf5';
      ctx.fillRect(col.leftX, yCursor, col.w, headerRowHeight);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.1;
      ctx.strokeRect(col.leftX, yCursor, col.w, headerRowHeight);

      if (col.kind === 'average') {
        ctx.beginPath();
        ctx.strokeStyle = '#065f46';
        ctx.lineWidth = 2;
        ctx.moveTo(col.rightX, yCursor);
        ctx.lineTo(col.rightX, yCursor + headerRowHeight);
        ctx.stroke();
      }

      const centerX = (col.leftX + col.rightX) / 2;
      ctx.direction = 'rtl';

      if (col.kind === 'serial') {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#064e3b';
        ctx.font = `900 12px ${fontFamily}`;
        ctx.fillText(col.title, centerX, yCursor + headerRowHeight / 2);
      } else if (col.kind === 'name') {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#064e3b';
        ctx.font = `900 12.5px ${fontFamily}`;
        ctx.fillText(col.title, col.rightX - 10, yCursor + headerRowHeight / 2);
      } else if (col.kind === 'average') {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#78350f';
        ctx.font = `900 12.5px ${fontFamily}`;
        ctx.fillText(col.title, centerX, yCursor + headerRowHeight / 2 - 7);
        ctx.fillStyle = '#92400e';
        ctx.font = `800 9px ${fontFamily}`;
        ctx.fillText(col.subtitle || '', centerX, yCursor + headerRowHeight / 2 + 10);
      } else {
        // عمود المقيم: اسمه الكامل مع سطر وصفي صغير تحته
        const lines = wrappedHeaders[cIdx];
        const totalBlockH = lines.length * headerLineH + 13;
        let lineY = yCursor + (headerRowHeight - totalBlockH) / 2 + headerLineH / 2;

        ctx.textAlign = 'center';
        ctx.fillStyle = '#064e3b';
        ctx.font = `900 ${evalHeaderFontSize}px ${fontFamily}`;
        for (const ln of lines) {
          ctx.fillText(ln, centerX, lineY);
          lineY += headerLineH;
        }
        ctx.fillStyle = col.isCommitteeHead ? '#b45309' : '#047857';
        ctx.font = `${col.isCommitteeHead ? '900' : '700'} 8.8px ${fontFamily}`;
        ctx.fillText(col.subtitle || 'درجة التقييم', centerX, lineY + 1);
      }
    }

    yCursor += headerRowHeight;

    // 5. صفوف المتسابقين (خانات الدرجات والمتوسط فارغة تماماً للكتابة اليدوية)
    for (let rIdx = slice.startIdx; rIdx < slice.endIdx; rIdx++) {
      const row = preparedRows[rIdx];
      const rh = row.height;
      const isEven = rIdx % 2 === 0;

      for (let cIdx = 0; cIdx < cols.length; cIdx++) {
        const col = cols[cIdx];
        if (col.kind === 'serial') {
          ctx.fillStyle = '#f8fafc';
        } else if (col.kind === 'average') {
          ctx.fillStyle = isEven ? '#fffdf5' : '#fefce8';
        } else {
          ctx.fillStyle = isEven ? '#ffffff' : '#f8fafc';
        }
        ctx.fillRect(col.leftX, yCursor, col.w, rh);

        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 0.95;
        ctx.strokeRect(col.leftX, yCursor, col.w, rh);

        if (col.kind === 'average') {
          ctx.beginPath();
          ctx.strokeStyle = '#065f46';
          ctx.lineWidth = 1.9;
          ctx.moveTo(col.rightX, yCursor);
          ctx.lineTo(col.rightX, yCursor + rh);
          ctx.stroke();
        }
      }

      // رقم التسلسل
      ctx.direction = 'rtl';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#334155';
      ctx.font = `800 11.5px ${fontFamily}`;
      ctx.fillText(
        row.serial,
        (cols[0].leftX + cols[0].rightX) / 2,
        yCursor + rh / 2
      );

      // اسم المتسابق
      ctx.textAlign = 'right';
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 12.5px ${fontFamily}`;
      const blockH = row.nameLines.length * rowLineH;
      const firstY = yCursor + (rh - blockH) / 2 + rowLineH / 2;
      for (let li = 0; li < row.nameLines.length; li++) {
        ctx.fillText(row.nameLines[li], nameCol.rightX - 10, firstY + li * rowLineH);
      }

      // أعمدة درجات المقيمين وعمود المتوسط تُترك فارغة تماماً للتوثيق اليدوي
      yCursor += rh;
    }

    // 6. صندوق توقيعات أعضاء اللجنة في آخر صفحة من صفحات اللجنة
    if (isLastPageOfSheet) {
      const sigY = yCursor + 10;
      drawRoundedRect(ctx, outerPadX, sigY, tableWidth, signatureBlockH, 8);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.1;
      ctx.stroke();

      ctx.direction = 'rtl';
      ctx.textAlign = 'right';
      ctx.fillStyle = '#064e3b';
      ctx.font = `900 10.8px ${fontFamily}`;
      ctx.fillText(
        'اعتماد وتوقيع أعضاء اللجنة بعد إتمام رصد الدرجات والمراجعة:',
        logicalWidth - outerPadX - 10,
        sigY + 15
      );

      const sigPadX = 10;
      const sigGap = 8;
      const boxCount = sheet.evaluators.length;
      const availSigW = tableWidth - sigPadX * 2 - sigGap * Math.max(0, boxCount - 1);
      const boxW = availSigW / Math.max(1, boxCount);
      const boxY = sigY + 26;
      const boxH = signatureBlockH - 33;

      let sx = logicalWidth - outerPadX - sigPadX;
      for (const ev of sheet.evaluators) {
        const bxLeft = sx - boxW;
        drawRoundedRect(ctx, bxLeft, boxY, boxW, boxH, 6);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 0.9;
        ctx.stroke();

        const boxCenterX = bxLeft + boxW / 2;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#0f172a';
        ctx.font = `900 ${boxCount >= 5 ? 9.5 : 10.5}px ${fontFamily}`;
        const shortNameLines = wrapTextLines(ctx, ev.name, Math.max(30, boxW - 10));
        ctx.fillText(shortNameLines[0] || ev.name, boxCenterX, boxY + 12);

        ctx.fillStyle = ev.isCommitteeHead ? '#b45309' : '#64748b';
        ctx.font = `700 8.5px ${fontFamily}`;
        ctx.fillText(
          ev.isCommitteeHead ? '★ رئيس اللجنة' : 'عضو اللجنة',
          boxCenterX,
          boxY + 24
        );

        ctx.beginPath();
        ctx.setLineDash([2, 2]);
        ctx.strokeStyle = '#94a3b8';
        ctx.moveTo(bxLeft + 12, boxY + boxH - 12);
        ctx.lineTo(bxLeft + boxW - 12, boxY + boxH - 12);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#64748b';
        ctx.font = `700 8.2px ${fontFamily}`;
        ctx.fillText('التوقيع', boxCenterX, boxY + boxH - 5);

        sx = bxLeft - sigGap;
      }
    }

    // 7. تذييل الصفحة
    const footerY = logicalHeight - outerPadY - 6;
    ctx.direction = 'rtl';
    ctx.fillStyle = '#475569';
    ctx.font = `700 10px ${fontFamily}`;
    ctx.textAlign = 'right';
    ctx.fillText(
      `${sheet.levelName} — ${sheet.committeeName}`,
      logicalWidth - outerPadX - 4,
      footerY
    );

    ctx.textAlign = 'center';
    ctx.fillStyle = '#64748b';
    ctx.fillText(
      'كشف رصد احتياطي فارغ — يُحفظ بعد التقييم لدى اللجنة المنظمة',
      logicalWidth / 2,
      footerY
    );

    ctx.textAlign = 'left';
    ctx.fillStyle = '#334155';
    ctx.fillText(
      `صفحة ${pIdx + 1} من ${totalPagesForSheet}  |  كشف ${sheetIndex + 1} من ${totalSheets}`,
      outerPadX + 4,
      footerY
    );

    ctx.restore();

    if (pIdx > 0 || startOnNewPage) {
      pdf.addPage('a4', orientation);
    }

    const imgData = canvas.toDataURL('image/jpeg', 0.9);
    pdf.addImage(
      imgData,
      'JPEG',
      marginMm,
      marginMm,
      usableWidthMm,
      usableHeightMm,
      undefined,
      'FAST'
    );

    if ((pIdx + 1) % 3 === 0) {
      await yieldToMainThread();
    }
  }

  canvas.width = 0;
  canvas.height = 0;
  return totalPagesForSheet;
}

/**
 * تصدير كشوفات رصد الدرجات الورقية الاحتياطية (فارغة بدون درجات) لكل لجنة في كل مستوى بصيغة PDF
 * كل لجنة في مستوى تبدأ بصفحة مستقلة، أعلى الجدول ترويسة الشعارات الرسمية، والأعمدة بأسماء المقيمين الفعليين + المتوسط
 */
export async function exportCommitteeBlankGradingSheetsPDF(
  comp: Competition,
  showToast?: (msg: string, type?: 'success' | 'error' | 'info') => void
) {
  if (isExportingGradingSheetsPdf) {
    showToast?.('جاري تجهيز كشوفات رصد الدرجات، يرجى الانتظار قليلاً...', 'info');
    return;
  }
  isExportingGradingSheetsPdf = true;

  try {
    const sheets = buildCommitteeGradingSheetsData(comp);
    if (sheets.length === 0) {
      showToast?.(
        'لا يوجد متسابقون مسجلون في اللجان حالياً لتصدير كشوفات رصد الدرجات.',
        'error'
      );
      return;
    }

    const totalParticipants = sheets.reduce((sum, s) => sum + s.participants.length, 0);
    showToast?.(
      `جارِ تجهيز كشوفات رصد الدرجات الاحتياطية (${sheets.length} لجنة • ${totalParticipants} متسابق)...`,
      'info'
    );

    const maxEvaluators = Math.max(...sheets.map(s => s.evaluators.length), 2);
    const orientation: 'portrait' | 'landscape' = maxEvaluators >= 5 ? 'landscape' : 'portrait';

    const safeName = sanitizePdfFileName(comp.name || 'المسابقة');
    const fileName = `كشوفات_رصد_الدرجات_الاحتياطية_${safeName}`;

    // المسار الأول: تصدير عبر الخادم (Puppeteer) إن كان متوفراً
    if (await isServerPdfAvailable()) {
      const crestDataUrls = await getOfficialCrestDataUrls();
      const crestsBannerHtml = buildOfficialCrestsBannerHtml({
        variant: orientation,
        crestDataUrls,
      });
      const fullHtml = buildServerGradingSheetsHtml(
        comp,
        sheets,
        orientation,
        crestsBannerHtml
      );
      const downloaded = await tryServerPdfDownload(fullHtml, orientation, fileName);
      if (downloaded) {
        showToast?.(
          `تم تصدير كشوفات رصد الدرجات الاحتياطية بنجاح (${sheets.length} لجنة)!`,
          'success'
        );
        return;
      }
    }

    // المسار الثاني: التصدير الفوري المباشر عبر Canvas عالي الدقة (يعمل بسرعة فائقة على Netlify والهواتف)
    await waitFontsBriefly(450);
    const crestImages = await getOfficialCrestImages();

    const pdf = new jsPDF({
      orientation,
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    let totalRenderedPages = 0;
    for (let i = 0; i < sheets.length; i++) {
      const pagesAdded = await appendCommitteeGradingSheetCanvasToPdf({
        pdf,
        comp,
        sheet: sheets[i],
        sheetIndex: i,
        totalSheets: sheets.length,
        orientation,
        crestImages,
        startOnNewPage: i > 0,
      });
      totalRenderedPages += pagesAdded;
      await yieldToMainThread();
    }

    pdf.save(`${fileName}.pdf`);
    showToast?.(
      `تم تصدير كشوفات رصد الدرجات الاحتياطية بنجاح (${sheets.length} لجنة • ${totalRenderedPages} صفحة)!`,
      'success'
    );
  } catch (err) {
    console.error('Committee blank grading sheets PDF export failed:', err);
    showToast?.(
      'تعذر تصدير ملف كشوفات رصد الدرجات PDF، يرجى المحاولة مرة أخرى.',
      'error'
    );
  } finally {
    isExportingGradingSheetsPdf = false;
  }
}
