import { getAppBaseUrl, getConfigValue } from '../config.ts';
import { getSetting, setEventGoogleId, setSetting } from '../db.ts';
import { CATEGORY_META, type FinanceEvent } from '../../shared/types.ts';

interface GoogleTokens {
  access_token: string;
  refresh_token?: string;
  expiry_date: number;
}

async function getRedirectUri(): Promise<string> {
  return `${await getAppBaseUrl()}/api/google/callback`;
}

export async function getGoogleAuthUrl(): Promise<string> {
  const clientId = await getConfigValue('GOOGLE_CLIENT_ID');
  if (!clientId) {
    throw new Error('GOOGLE_CLIENT_ID가 설정되지 않았습니다. [설정]에서 먼저 입력해 주세요.');
  }
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: await getRedirectUri(),
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/calendar.events',
    access_type: 'offline',
    prompt: 'consent',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleCode(code: string): Promise<void> {
  const clientId = await getConfigValue('GOOGLE_CLIENT_ID');
  const clientSecret = await getConfigValue('GOOGLE_CLIENT_SECRET');
  if (!clientId || !clientSecret) {
    throw new Error('Google OAuth Client ID/Secret이 누락되었습니다.');
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: await getRedirectUri(),
      grant_type: 'authorization_code',
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google 토큰 교환 실패: ${errText}`);
  }

  const data = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  };
  const existing = await getStoredTokens();
  const tokens: GoogleTokens = {
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? existing?.refresh_token,
    expiry_date: Date.now() + (data.expires_in - 60) * 1000,
  };
  await setSetting('GOOGLE_OAUTH_TOKENS', JSON.stringify(tokens));
}

export async function disconnectGoogleCalendar(): Promise<void> {
  await setSetting('GOOGLE_OAUTH_TOKENS', '');
}

async function getStoredTokens(): Promise<GoogleTokens | null> {
  const raw = await getSetting('GOOGLE_OAUTH_TOKENS');
  if (!raw) return null;
  try {
    return JSON.parse(raw) as GoogleTokens;
  } catch {
    return null;
  }
}

async function getValidAccessToken(): Promise<string> {
  const tokens = await getStoredTokens();
  if (!tokens) {
    throw new Error('Google Calendar가 아직 연결되지 않았습니다. [설정 > Google 연동]을 먼저 진행해 주세요.');
  }
  if (Date.now() < tokens.expiry_date) {
    return tokens.access_token;
  }
  if (!tokens.refresh_token) {
    throw new Error('Google 인증이 만료되었습니다. [설정]에서 다시 연결해 주세요.');
  }

  const clientId = await getConfigValue('GOOGLE_CLIENT_ID');
  const clientSecret = await getConfigValue('GOOGLE_CLIENT_SECRET');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: tokens.refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  if (!res.ok) {
    throw new Error(`Google 토큰 갱신 실패: HTTP ${res.status}`);
  }
  const refreshed = (await res.json()) as { access_token: string; expires_in: number };
  const next: GoogleTokens = {
    access_token: refreshed.access_token,
    refresh_token: tokens.refresh_token,
    expiry_date: Date.now() + (refreshed.expires_in - 60) * 1000,
  };
  await setSetting('GOOGLE_OAUTH_TOKENS', JSON.stringify(next));
  return next.access_token;
}

function nextDateYmd(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function addOneHour(timeHm: string): string {
  const [h, m] = timeHm.split(':').map(Number);
  const nextH = (h + 1) % 24;
  return `${String(nextH).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function toGoogleEventBody(ev: FinanceEvent) {
  const catLabel = CATEGORY_META[ev.category]?.shortLabel ?? ev.category;
  const lines = [
    `카테고리: ${catLabel} (${ev.country})`,
    ev.companyName ? `기관/종목: ${ev.companyName}${ev.ticker ? ` (${ev.ticker})` : ''}` : null,
    ev.previousValue ? `이전치: ${ev.previousValue}` : null,
    ev.forecastValue ? `예상치: ${ev.forecastValue}` : null,
    ev.actualValue ? `실제치: ${ev.actualValue}` : null,
    ev.description ? `\n${ev.description}` : null,
    `\n출처: ${ev.source} | TellMeFinanceInfomation`,
  ].filter(Boolean);

  const date = ev.eventDate!;
  let start: Record<string, string>;
  let end: Record<string, string>;

  if (ev.isAllDay || !ev.eventTime) {
    start = { date };
    end = { date: nextDateYmd(ev.endDate ?? date) };
  } else {
    const startIso = `${date}T${ev.eventTime}:00+09:00`;
    const endHour = addOneHour(ev.eventTime);
    const endDate = endHour < ev.eventTime ? nextDateYmd(date) : date;
    const endIso = `${endDate}T${endHour}:00+09:00`;
    start = { dateTime: startIso, timeZone: 'Asia/Seoul' };
    end = { dateTime: endIso, timeZone: 'Asia/Seoul' };
  }

  return {
    summary: ev.title,
    description: lines.join('\n'),
    start,
    end,
    extendedProperties: {
      private: {
        tellMeFinanceId: ev.id,
      },
    },
  };
}

export async function syncEventsToGoogleCalendar(
  events: FinanceEvent[]
): Promise<{ synced: number; failed: number; errors: string[] }> {
  const token = await getValidAccessToken();
  const calendarId = encodeURIComponent(await getConfigValue('GOOGLE_CALENDAR_ID', 'primary'));
  const schedulable = events.filter((e) => Boolean(e.eventDate));

  let synced = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const ev of schedulable) {
    try {
      const body = toGoogleEventBody(ev);
      const isUpdate = Boolean(ev.googleEventId);
      const url = isUpdate
        ? `https://www.googleapis.com/calendar/v3/calendars/${calendarId}/events/${encodeURIComponent(ev.googleEventId!)}`
        : `https://www.googleapis.com/calendar/v3/calendars/${calendarId}/events`;

      const res = await fetch(url, {
        method: isUpdate ? 'PATCH' : 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const msg = await res.text();
        failed++;
        errors.push(`${ev.title}: HTTP ${res.status} ${msg.slice(0, 120)}`);
        continue;
      }

      const saved = (await res.json()) as { id?: string };
      if (saved.id) {
        await setEventGoogleId(ev.id, saved.id);
      }
      synced++;
    } catch (err) {
      failed++;
      errors.push(`${ev.title}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { synced, failed, errors };
}

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

/**
 * RFC 5545 .ics 캘린더 파일 생성 (Google Calendar / Apple Calendar / Outlook 즉시 가져오기 & 구독 지원)
 */
export function buildIcsFeed(events: FinanceEvent[]): string {
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TellMeFinanceInfomation//KR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:TellMeFinanceInfomation 금융·증권 달력',
    'X-WR-TIMEZONE:Asia/Seoul',
  ];

  for (const ev of events) {
    if (!ev.eventDate) continue;
    const compactDate = ev.eventDate.replace(/-/g, '');
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${ev.id}@tellmefinance.local`);
    lines.push(`DTSTAMP:${nowStamp}`);

    if (ev.isAllDay || !ev.eventTime) {
      const endCompact = nextDateYmd(ev.endDate ?? ev.eventDate).replace(/-/g, '');
      lines.push(`DTSTART;VALUE=DATE:${compactDate}`);
      lines.push(`DTEND;VALUE=DATE:${endCompact}`);
    } else {
      const startKst = new Date(`${ev.eventDate}T${ev.eventTime}:00+09:00`);
      const endKst = new Date(startKst.getTime() + 60 * 60 * 1000);
      const fmtUtc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
      lines.push(`DTSTART:${fmtUtc(startKst)}`);
      lines.push(`DTEND:${fmtUtc(endKst)}`);
    }

    lines.push(`SUMMARY:${escapeIcsText(ev.title)}`);
    const descParts = [
      `[${CATEGORY_META[ev.category]?.label ?? ev.category}] (${ev.country})`,
      ev.previousValue ? `이전치: ${ev.previousValue}` : '',
      ev.forecastValue ? `예상치: ${ev.forecastValue}` : '',
      ev.actualValue ? `실제치: ${ev.actualValue}` : '',
      ev.description ?? '',
    ].filter(Boolean);
    lines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
