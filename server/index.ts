import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import cron from 'node-cron';
import {
  clearSessionCookie,
  createSessionToken,
  isAuthEnabled,
  isRequestAuthenticated,
  requireAuthMiddleware,
  setSessionCookie,
  verifyPassword,
} from './auth.ts';
import {
  getConfigValue,
  getIntegrationStatus,
  getSanitizedSettings,
  saveSettings,
} from './config.ts';
import {
  deleteAllSampleData,
  deleteEventById,
  getDbMode,
  getDistinctSnapshotDates,
  getEmailLogs,
  getFetchLogs,
  getLatestMarketSnapshots,
  getMarketSnapshotHistory,
  getSnapshotsByDate,
  initDb,
  queryEvents,
  upsertEvents,
} from './db.ts';
import { syncAllFinancialData } from './services/connectors.ts';
import {
  buildIcsFeed,
  disconnectGoogleCalendar,
  exchangeGoogleCode,
  getGoogleAuthUrl,
  syncEventsToGoogleCalendar,
} from './services/googleCalendar.ts';
import { buildFinanceReport, sendFinanceReportEmail } from './services/emailService.ts';
import { formatDate } from './services/derivatives.ts';
import type { CountryCode, EventCategory, ImportanceLevel, SettingsPayload } from '../shared/types.ts';

const app = express();
app.set('trust proxy', 1);

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '2mb' }));

// API 인증 보호 미들웨어 (APP_PASSWORD 환경변수 설정 시 활성화)
app.use('/api', requireAuthMiddleware);

// Health (Render 헬스체크용)
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    app: 'TellMeFinanceInfomation',
    dbMode: getDbMode(),
    authEnabled: isAuthEnabled(),
    timestamp: new Date().toISOString(),
  });
});

// 인증 상태 / 로그인 / 로그아웃
app.get('/api/auth/status', (req, res) => {
  res.json({
    enabled: isAuthEnabled(),
    authenticated: isRequestAuthenticated(req),
  });
});

app.post('/api/auth/login', (req, res) => {
  const { password } = req.body as { password?: string };
  if (!isAuthEnabled()) {
    res.json({ ok: true, enabled: false });
    return;
  }
  if (!password || !verifyPassword(password)) {
    res.status(401).json({ error: '비밀번호가 올바르지 않습니다.' });
    return;
  }
  const token = createSessionToken();
  setSessionCookie(req, res, token);
  res.json({ ok: true, enabled: true });
});

app.post('/api/auth/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

// Events 조회
app.get('/api/events', async (req, res) => {
  try {
    const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
    const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : undefined;
    const categories =
      typeof req.query.categories === 'string' && req.query.categories
        ? req.query.categories.split(',').filter(Boolean)
        : undefined;
    const countries =
      typeof req.query.countries === 'string' && req.query.countries
        ? req.query.countries.split(',').filter(Boolean)
        : undefined;
    const includeUnscheduled = req.query.includeUnscheduled === 'true';
    const onlyUnscheduled = req.query.onlyUnscheduled === 'true';
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;

    const events = await queryEvents({
      startDate,
      endDate,
      categories,
      countries,
      includeUnscheduled,
      onlyUnscheduled,
      search,
    });
    res.json({ events });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 수동 일정 추가
app.post('/api/events', async (req, res) => {
  try {
    const body = req.body as Partial<{
      title: string;
      category: EventCategory;
      subCategory: string;
      country: CountryCode;
      eventDate: string | null;
      eventTime: string | null;
      endDate: string | null;
      isAllDay: boolean;
      importance: ImportanceLevel;
      ticker: string | null;
      companyName: string | null;
      previousValue: string | null;
      forecastValue: string | null;
      actualValue: string | null;
      description: string | null;
    }>;

    if (!body.title?.trim() || !body.category) {
      res.status(400).json({ error: '일정 제목(title)과 카테고리(category)는 필수입니다.' });
      return;
    }

    const id = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    await upsertEvents([
      {
        id,
        category: body.category,
        subCategory: body.subCategory || 'manual',
        country: body.country || 'KR',
        title: body.title.trim(),
        eventDate: body.eventDate || null,
        eventTime: body.eventTime || null,
        endDate: body.endDate || null,
        isAllDay: body.isAllDay ?? !body.eventTime,
        importance: body.importance || 'medium',
        ticker: body.ticker || null,
        companyName: body.companyName || null,
        previousValue: body.previousValue || null,
        forecastValue: body.forecastValue || null,
        actualValue: body.actualValue || null,
        unit: null,
        description: body.description || null,
        source: 'manual',
        isSample: false,
      },
    ]);

    res.status(201).json({ ok: true, id });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.delete('/api/events/:id', async (req, res) => {
  try {
    const deleted = await deleteEventById(req.params.id);
    res.json({ ok: deleted });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 지표 최신 스냅샷 (달력 하단 표시용)
app.get('/api/metrics/latest', async (_req, res) => {
  try {
    const snapshots = await getLatestMarketSnapshots();
    res.json({ snapshots });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 지표 히스토리 (과거 데이터 조회용)
app.get('/api/metrics/history', async (req, res) => {
  try {
    const metricKey = typeof req.query.metricKey === 'string' ? req.query.metricKey : undefined;
    const asOfDate = typeof req.query.asOfDate === 'string' ? req.query.asOfDate : undefined;
    const dates = await getDistinctSnapshotDates();

    if (asOfDate) {
      const snapshots = await getSnapshotsByDate(asOfDate);
      res.json({ dates, asOfDate, snapshots });
      return;
    }
    const history = await getMarketSnapshotHistory(metricKey, 240);
    res.json({ dates, history });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 데이터 전체 동기화 실행
app.post('/api/sync', async (_req, res) => {
  try {
    const result = await syncAllFinancialData({ allowSampleSeed: false });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 샘플 데이터 일괄 삭제
app.post('/api/sample/clear', async (_req, res) => {
  try {
    const result = await deleteAllSampleData();
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 수집 / 메일 이력
app.get('/api/logs/fetch', async (_req, res) => {
  try {
    res.json({ logs: await getFetchLogs(40) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/logs/email', async (_req, res) => {
  try {
    res.json({ logs: await getEmailLogs(40) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 설정 & 연동 상태
app.get('/api/settings', async (_req, res) => {
  try {
    res.json({
      settings: await getSanitizedSettings(),
      status: await getIntegrationStatus(),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.put('/api/settings', async (req, res) => {
  try {
    await saveSettings(req.body as SettingsPayload);
    await refreshCronJobs();
    res.json({
      ok: true,
      settings: await getSanitizedSettings(),
      status: await getIntegrationStatus(),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Google Calendar OAuth & Sync & ICS Feed
app.get('/api/google/auth-url', async (_req, res) => {
  try {
    res.json({ url: await getGoogleAuthUrl() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/google/callback', async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  if (!code) {
    res.status(400).send('Google OAuth 인증 코드가 없습니다.');
    return;
  }
  try {
    await exchangeGoogleCode(code);
    res.send(`
      <!doctype html><html lang="ko"><body style="font-family:sans-serif;padding:40px;text-align:center;">
        <h2>✅ Google Calendar 연결 완료!</h2>
        <p>이제 TellMeFinanceInfomation 앱으로 돌아가 일정을 Google Calendar에 동기화할 수 있습니다.</p>
        <script>setTimeout(() => { window.close(); }, 1800);</script>
      </body></html>
    `);
  } catch (err) {
    res.status(500).send(`Google 연동 실패: ${err instanceof Error ? err.message : String(err)}`);
  }
});

app.post('/api/google/disconnect', async (_req, res) => {
  try {
    await disconnectGoogleCalendar();
    res.json({ ok: true, status: await getIntegrationStatus() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/google/sync', async (req, res) => {
  try {
    const { startDate, endDate, categories } = req.body as {
      startDate?: string;
      endDate?: string;
      categories?: string[];
    };
    const events = await queryEvents({
      startDate,
      endDate,
      categories,
      includeUnscheduled: false,
    });
    const result = await syncEventsToGoogleCalendar(events);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/calendar.ics', async (req, res) => {
  try {
    const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
    const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : undefined;
    const categories =
      typeof req.query.categories === 'string' && req.query.categories
        ? req.query.categories.split(',').filter(Boolean)
        : undefined;
    const events = await queryEvents({ startDate, endDate, categories, includeUnscheduled: false });
    const ics = buildIcsFeed(events);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="TellMeFinanceInfomation.ics"');
    res.send(ics);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 이메일 리포트 미리보기 & 발송
app.post('/api/email/preview', async (req, res) => {
  try {
    const { startDate, endDate, rangeLabel } = req.body as {
      startDate?: string;
      endDate?: string;
      rangeLabel?: string;
    };
    const today = new Date();
    const s = startDate || formatDate(today);
    const e =
      endDate ||
      formatDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 14));
    const report = await buildFinanceReport({
      startDate: s,
      endDate: e,
      rangeLabel: rangeLabel || '브리핑',
    });
    res.json(report);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/email/send', async (req, res) => {
  try {
    const { recipient, startDate, endDate, rangeLabel } = req.body as {
      recipient?: string;
      startDate?: string;
      endDate?: string;
      rangeLabel?: string;
    };
    const today = new Date();
    const s = startDate || formatDate(today);
    const e =
      endDate ||
      formatDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 14));
    const result = await sendFinanceReportEmail({
      recipient,
      startDate: s,
      endDate: e,
      rangeLabel: rangeLabel || '브리핑',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 자동 스케줄러 (평일 자동 수집 / 선택적 자동 메일 발송)
let syncTask: cron.ScheduledTask | null = null;
let emailTask: cron.ScheduledTask | null = null;

async function refreshCronJobs() {
  syncTask?.stop();
  emailTask?.stop();

  const syncExpr = await getConfigValue('AUTO_SYNC_CRON', '0 7 * * 1-5');
  if (cron.validate(syncExpr)) {
    syncTask = cron.schedule(syncExpr, () => {
      syncAllFinancialData({ allowSampleSeed: false }).catch((e) =>
        console.error('[CRON sync error]', e)
      );
    });
  }

  const emailEnabled = (await getConfigValue('AUTO_EMAIL_ENABLED', 'false')) === 'true';
  const emailExpr = await getConfigValue('AUTO_EMAIL_CRON', '30 7 * * 1-5');
  if (emailEnabled && cron.validate(emailExpr)) {
    emailTask = cron.schedule(emailExpr, () => {
      const today = new Date();
      const s = formatDate(today);
      const e = formatDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7));
      sendFinanceReportEmail({
        startDate: s,
        endDate: e,
        rangeLabel: '주간 자동 브리핑',
      }).catch((err) => console.error('[CRON email error]', err));
    });
  }
}

// 빌드된 정적 웹앱 서빙 (Render / npm start 단일 포트 실행)
const clientDist = path.resolve(process.cwd(), 'dist', 'client');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

async function bootstrap() {
  await initDb();
  const PORT = Number(await getConfigValue('PORT', '3100'));

  const existing = await queryEvents({});
  if (existing.length === 0) {
    console.log('[TellMeFinanceInfomation] 초기 데이터 수집을 시작합니다...');
    const status = await getIntegrationStatus();
    const hasAnyKey = status.fmp || status.fred || status.ecos || status.kis || status.dataGoKr;
    const result = await syncAllFinancialData({ allowSampleSeed: !hasAnyKey });
    console.log('[TellMeFinanceInfomation]', result.summary);
  }
  await refreshCronJobs();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[TellMeFinanceInfomation] 서버 실행 중: http://localhost:${PORT} (DB: ${getDbMode()}, 로그인잠금: ${isAuthEnabled() ? 'ON' : 'OFF'})`
    );
  });
}

bootstrap().catch((err) => {
  console.error('서버 시작 실패:', err);
  process.exit(1);
});
