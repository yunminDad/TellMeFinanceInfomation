import nodemailer from 'nodemailer';
import { getConfigValue } from '../config.ts';
import { getLatestMarketSnapshots, insertEmailLog, queryEvents } from '../db.ts';
import { CATEGORY_META, COUNTRY_META, type FinanceEvent, type MarketMetricSnapshot } from '../../shared/types.ts';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function buildFinanceReport(params: {
  startDate: string;
  endDate: string;
  rangeLabel: string;
}): Promise<{
  subject: string;
  html: string;
  eventCount: number;
  unscheduledCount: number;
}> {
  const [scheduled, unscheduled, snapshots] = await Promise.all([
    queryEvents({
      startDate: params.startDate,
      endDate: params.endDate,
      includeUnscheduled: false,
    }),
    queryEvents({ onlyUnscheduled: true }),
    getLatestMarketSnapshots(),
  ]);

  const rates = snapshots.filter((s) => s.metricType === 'interest_rate');
  const fxRates = snapshots.filter((s) => s.metricType === 'fx_rate');
  const macros = snapshots.filter((s) => s.metricType === 'macro_latest');

  const subject = `[TellMeFinanceInfomation] 금융·증권 캘린더 브리핑 (${params.rangeLabel})`;

  const renderMetricRows = (items: MarketMetricSnapshot[]) =>
    items
      .map((m) => {
        const flag = COUNTRY_META[m.country]?.flag ?? '';
        const chgText =
          m.changeValue !== null
            ? `${m.changeValue > 0 ? '+' : ''}${m.changeValue} (${m.changePercent !== null ? `${m.changePercent > 0 ? '+' : ''}${m.changePercent}%` : '-'})`
            : '-';
        const chgColor =
          m.changeValue === null || m.changeValue === 0
            ? '#64748b'
            : m.changeValue > 0
              ? '#dc2626'
              : '#2563eb';
        return `
          <tr>
            <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:13px;">${flag} ${escapeHtml(m.label)}${m.isSample ? ' <span style="color:#94a3b8;font-size:11px;">(샘플)</span>' : ''}</td>
            <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:13px;font-weight:700;text-align:right;">${m.value.toLocaleString()} ${escapeHtml(m.unit)}</td>
            <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;text-align:right;color:${chgColor};">${escapeHtml(chgText)}</td>
            <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;text-align:right;color:#64748b;">${escapeHtml(m.asOfDate)}</td>
          </tr>`;
      })
      .join('');

  const renderEventRows = (items: FinanceEvent[]) => {
    if (items.length === 0) {
      return `<tr><td colspan="5" style="padding:14px;text-align:center;color:#64748b;font-size:13px;">해당 기간에 등록된 일정이 없습니다.</td></tr>`;
    }
    return items
      .map((ev) => {
        const meta = CATEGORY_META[ev.category];
        const flag = COUNTRY_META[ev.country]?.flag ?? '';
        const dtLabel = ev.eventDate
          ? `${ev.eventDate}${ev.eventTime ? ` ${ev.eventTime}` : ' (종일)'}`
          : '일자 미확정';
        const values = [
          ev.previousValue ? `이전 ${ev.previousValue}` : null,
          ev.forecastValue ? `예상 ${ev.forecastValue}` : null,
          ev.actualValue ? `실제 ${ev.actualValue}` : null,
        ]
          .filter(Boolean)
          .join(' / ');
        return `
          <tr>
            <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;white-space:nowrap;color:#334155;">${escapeHtml(dtLabel)}</td>
            <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;white-space:nowrap;">
              <span style="display:inline-block;padding:2px 7px;border-radius:10px;background:${meta.bg};color:${meta.color};border:1px solid ${meta.border};font-weight:600;">${escapeHtml(meta.shortLabel)}</span>
            </td>
            <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:13px;font-weight:600;color:#0f172a;">${flag} ${escapeHtml(ev.title)}${ev.isSample ? ' <span style="color:#94a3b8;font-size:11px;font-weight:400;">[샘플]</span>' : ''}</td>
            <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">${escapeHtml(values || '-')}</td>
          </tr>`;
      })
      .join('');
  };

  const html = `
  <!doctype html>
  <html lang="ko">
  <body style="margin:0;padding:20px;background:#f8fafc;font-family:'Malgun Gothic','Apple SD Gothic Neo',Arial,sans-serif;color:#0f172a;">
    <div style="max-width:760px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#0f172a;color:#ffffff;padding:20px 24px;">
        <div style="font-size:12px;letter-spacing:0.08em;color:#93c5fd;text-transform:uppercase;font-weight:700;">TellMeFinanceInfomation</div>
        <h1 style="margin:6px 0 4px;font-size:20px;">금융·증권 캘린더 & 핵심 지표 브리핑</h1>
        <div style="font-size:13px;color:#cbd5e1;">대상 기간: ${escapeHtml(params.rangeLabel)} (${escapeHtml(params.startDate)} ~ ${escapeHtml(params.endDate)}) · 총 ${scheduled.length}건 일정</div>
      </div>

      <div style="padding:20px 24px;">
        <h2 style="margin:0 0 10px;font-size:15px;color:#0f172a;border-left:4px solid #2563eb;padding-left:8px;">1. 기준금리 · 주요 환율 · 거시지표 현황</h2>
        <table style="width:100%;border-collapse:collapse;margin-bottom:22px;">
          <thead>
            <tr style="background:#f1f5f9;text-align:left;">
              <th style="padding:8px 10px;font-size:12px;color:#475569;">지표명</th>
              <th style="padding:8px 10px;font-size:12px;color:#475569;text-align:right;">현재값</th>
              <th style="padding:8px 10px;font-size:12px;color:#475569;text-align:right;">전일/전기 대비</th>
              <th style="padding:8px 10px;font-size:12px;color:#475569;text-align:right;">기준일</th>
            </tr>
          </thead>
          <tbody>
            ${renderMetricRows([...rates, ...fxRates, ...macros])}
          </tbody>
        </table>

        <h2 style="margin:0 0 10px;font-size:15px;color:#0f172a;border-left:4px solid #dc2626;padding-left:8px;">2. 주요 금융·증권 캘린더 일정 (${scheduled.length}건)</h2>
        <table style="width:100%;border-collapse:collapse;margin-bottom:22px;">
          <thead>
            <tr style="background:#f1f5f9;text-align:left;">
              <th style="padding:8px 10px;font-size:12px;color:#475569;">일시 (KST)</th>
              <th style="padding:8px 10px;font-size:12px;color:#475569;">분류</th>
              <th style="padding:8px 10px;font-size:12px;color:#475569;">일정</th>
              <th style="padding:8px 10px;font-size:12px;color:#475569;">이전/예상/실제</th>
            </tr>
          </thead>
          <tbody>
            ${renderEventRows(scheduled)}
          </tbody>
        </table>

        ${
          unscheduled.length > 0
            ? `
          <h2 style="margin:0 0 10px;font-size:15px;color:#0f172a;border-left:4px solid #7c3aed;padding-left:8px;">3. 일자 미확정 / 참고 일정 (${unscheduled.length}건)</h2>
          <table style="width:100%;border-collapse:collapse;margin-bottom:14px;">
            <tbody>${renderEventRows(unscheduled)}</tbody>
          </table>`
            : ''
        }

        <div style="margin-top:20px;padding-top:14px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
          생성 시각: ${new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} (KST) · TellMeFinanceInfomation 자동 브리핑
        </div>
      </div>
    </div>
  </body>
  </html>`;

  return {
    subject,
    html,
    eventCount: scheduled.length,
    unscheduledCount: unscheduled.length,
  };
}

export async function sendFinanceReportEmail(params: {
  recipient?: string;
  startDate: string;
  endDate: string;
  rangeLabel: string;
}): Promise<{ ok: boolean; recipient: string; subject: string; error?: string }> {
  const recipient = (params.recipient || (await getConfigValue('MAIL_TO', 'thkim73@gmail.com'))).trim();
  const report = await buildFinanceReport(params);

  const host = await getConfigValue('SMTP_HOST', 'smtp.gmail.com');
  const port = Number(await getConfigValue('SMTP_PORT', '587'));
  const secure = (await getConfigValue('SMTP_SECURE', 'false')) === 'true';
  const user = await getConfigValue('SMTP_USER');
  const pass = await getConfigValue('SMTP_PASS');
  const fromName = await getConfigValue('MAIL_FROM_NAME', 'TellMeFinanceInfomation');

  if (!host || !user || !pass) {
    const errMsg =
      'SMTP 설정(SMTP_USER, SMTP_PASS)이 완료되지 않았습니다. [설정 > 이메일 발송]에서 Gmail 앱 비밀번호를 입력해 주세요.';
    await insertEmailLog({
      sentAt: new Date().toISOString(),
      recipient,
      subject: report.subject,
      rangeLabel: params.rangeLabel,
      eventCount: report.eventCount,
      status: 'failed',
      errorMessage: errMsg,
    });
    return { ok: false, recipient, subject: report.subject, error: errMsg };
  }

  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
    });

    await transporter.sendMail({
      from: `"${fromName}" <${user}>`,
      to: recipient,
      subject: report.subject,
      html: report.html,
    });

    await insertEmailLog({
      sentAt: new Date().toISOString(),
      recipient,
      subject: report.subject,
      rangeLabel: params.rangeLabel,
      eventCount: report.eventCount,
      status: 'sent',
    });
    return { ok: true, recipient, subject: report.subject };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await insertEmailLog({
      sentAt: new Date().toISOString(),
      recipient,
      subject: report.subject,
      rangeLabel: params.rangeLabel,
      eventCount: report.eventCount,
      status: 'failed',
      errorMessage: errMsg,
    });
    return { ok: false, recipient, subject: report.subject, error: errMsg };
  }
}
