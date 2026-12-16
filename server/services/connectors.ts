import {
  getConfigValue,
  saveSourceDiagnostics,
  type StoredSourceDiagnostic,
} from '../config.ts';
import {
  deleteSampleEventsByCategories,
  deleteSampleEventsByCountryAndCategory,
  deleteSampleSnapshotsByKeys,
  insertFetchLog,
  replaceSourceEventsInRange,
  upsertEvents,
  upsertMarketSnapshots,
} from '../db.ts';
import {
  formatDate,
  generateCentralBankSchedules,
  generateDerivativesExpirations,
  generateHolidayEvents,
} from './derivatives.ts';
import type {
  CountryCode,
  DiagnosticSourceId,
  EventCategory,
  FinanceEvent,
  MarketMetricSnapshot,
} from '../../shared/types.ts';

type NewEvent = Omit<FinanceEvent, 'fetchedAt' | 'updatedAt'>;
type NewSnapshot = Omit<MarketMetricSnapshot, 'id' | 'recordedAt'>;

function addDays(base: Date, days: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

function utcIsoToKstParts(utcString: string): { date: string; time: string } {
  const normalized = utcString.includes('T') ? utcString : utcString.replace(' ', 'T') + 'Z';
  const dt = new Date(normalized);
  if (Number.isNaN(dt.getTime())) {
    return { date: utcString.slice(0, 10), time: '09:00' };
  }
  const kstMs = dt.getTime() + 9 * 60 * 60 * 1000;
  const kst = new Date(kstMs);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(kst.getUTCDate()).padStart(2, '0');
  const hh = String(kst.getUTCHours()).padStart(2, '0');
  const mm = String(kst.getUTCMinutes()).padStart(2, '0');
  return { date: `${y}-${m}-${d}`, time: `${hh}:${mm}` };
}

/**
 * 1) Frankfurter (ECB 공식 환율 API, 완전 무료·무키)
 * 한국(KRW), 일본(JPY), 중국(CNY), 유럽(EUR) 환율 및 최근 30일 히스토리 수집
 */
async function fetchFrankfurterFx(): Promise<{ snapshots: NewSnapshot[]; error?: string }> {
  try {
    const today = new Date();
    const start = formatDate(addDays(today, -35));
    const url = `https://api.frankfurter.dev/v1/${start}..?base=USD&symbols=KRW,JPY,CNY,EUR`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as {
      rates?: Record<string, Record<string, number>>;
    };
    const ratesByDate = json.rates ?? {};
    const dates = Object.keys(ratesByDate).sort();
    if (dates.length === 0) throw new Error('환율 응답 데이터가 비어 있습니다.');

    const snapshots: NewSnapshot[] = [];
    for (let i = 0; i < dates.length; i++) {
      const d = dates[i];
      const r = ratesByDate[d];
      const prev = i > 0 ? ratesByDate[dates[i - 1]] : undefined;

      const krw = r.KRW;
      const jpy = r.JPY;
      const cny = r.CNY;
      const eur = r.EUR;

      const pushMetric = (
        metricKey: string,
        label: string,
        country: CountryCode,
        val: number | undefined,
        prevVal: number | undefined,
        unit: string
      ) => {
        if (val === undefined || !Number.isFinite(val)) return;
        const rounded = Number(val.toFixed(2));
        const chg = prevVal !== undefined ? Number((val - prevVal).toFixed(2)) : null;
        const pct =
          prevVal !== undefined && prevVal !== 0
            ? Number((((val - prevVal) / prevVal) * 100).toFixed(2))
            : null;
        snapshots.push({
          metricType: 'fx_rate',
          metricKey,
          label,
          country,
          value: rounded,
          unit,
          changeValue: chg,
          changePercent: pct,
          asOfDate: d,
          source: 'frankfurter',
          isSample: false,
        });
      };

      pushMetric('FX_USD_KRW', '달러/원 (USD/KRW)', 'KR', krw, prev?.KRW, '원');
      pushMetric('FX_USD_JPY', '달러/엔 (USD/JPY)', 'JP', jpy, prev?.JPY, '엔');
      if (krw && jpy) {
        const jpy100 = (krw / jpy) * 100;
        const prevJpy100 = prev?.KRW && prev?.JPY ? (prev.KRW / prev.JPY) * 100 : undefined;
        pushMetric('FX_JPY_KRW', '엔/원 (100JPY/KRW)', 'JP', jpy100, prevJpy100, '원');
      }
      pushMetric('FX_USD_CNY', '달러/위안 (USD/CNY)', 'CN', cny, prev?.CNY, '위안');
      if (krw && cny) {
        const cnyKrw = krw / cny;
        const prevCnyKrw = prev?.KRW && prev?.CNY ? prev.KRW / prev.CNY : undefined;
        pushMetric('FX_CNY_KRW', '위안/원 (CNY/KRW)', 'CN', cnyKrw, prevCnyKrw, '원');
      }
      if (eur) {
        const eurUsd = 1 / eur;
        const prevEurUsd = prev?.EUR ? 1 / prev.EUR : undefined;
        pushMetric('FX_EUR_USD', '유로/달러 (EUR/USD)', 'EU', eurUsd, prevEurUsd, 'USD');
      }
      if (krw && eur) {
        const eurKrw = krw / eur;
        const prevEurKrw = prev?.KRW && prev?.EUR ? prev.KRW / prev.EUR : undefined;
        pushMetric('FX_EUR_KRW', '유로/원 (EUR/KRW)', 'EU', eurKrw, prevEurKrw, '원');
      }
    }

    return { snapshots };
  } catch (err) {
    return {
      snapshots: [],
      error: `Frankfurter 환율 API 오류: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * 2) Financial Modeling Prep (FMP) Economic Calendar API
 * CPI, 고용지표, FOMC, 기준금리 발표 일시 수집
 */
async function fetchFmpEconomicCalendar(): Promise<{
  events: NewEvent[];
  skipped?: boolean;
  error?: string;
}> {
  const apiKey = await getConfigValue('FMP_API_KEY');
  if (!apiKey) return { events: [], skipped: true };

  try {
    const today = new Date();
    const from = formatDate(addDays(today, -15));
    const to = formatDate(addDays(today, 60));
    const url = `https://financialmodelingprep.com/stable/economic-calendar?from=${from}&to=${to}&apikey=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (res.status === 401) {
      return {
        events: [],
        error: 'FMP API 키 인증 실패 (HTTP 401) — 키 값이 올바른지 확인하세요.',
      };
    }
    if (res.status === 402 || res.status === 403) {
      const bodyText = await res.text().catch(() => '');
      if (bodyText.toLowerCase().includes('invalid api key')) {
        return {
          events: [],
          error: `FMP API 키 인증 실패 (HTTP ${res.status}) — 키 값이 올바른지 확인하세요.`,
        };
      }
      return {
        events: [],
        error: `FMP 무료 플랜은 경제지표 캘린더 유료 제한(HTTP ${res.status}) — 미국 CPI/고용/GDP/PCE는 FRED 공식 API로 자동 수집됩니다.`,
      };
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(data)) throw new Error('예상치 못한 응답 형식');

    const allowedCountries = new Set(['US', 'KR', 'JP', 'CN', 'EU', 'DE']);
    const keywords = [
      'cpi', 'consumer price', 'inflation', 'pce',
      'non farm', 'nonfarm', 'payroll', 'unemployment', 'employment', 'jobless',
      'fomc', 'fed', 'interest rate', 'rate decision', 'bok', 'ecb', 'boj', 'pboc', 'gdp',
    ];

    const events: NewEvent[] = [];
    for (const row of data) {
      const rawCountry = String(row.country ?? '').toUpperCase();
      if (!allowedCountries.has(rawCountry)) continue;
      const country: CountryCode = rawCountry === 'DE' ? 'EU' : (rawCountry as CountryCode);
      const title = String(row.event ?? '').trim();
      const lower = title.toLowerCase();
      if (!keywords.some((kw) => lower.includes(kw))) continue;

      const rawDate = String(row.date ?? '');
      if (!rawDate) continue;
      const { date, time } = utcIsoToKstParts(rawDate);

      let subCategory = 'macro_other';
      if (lower.includes('cpi') || lower.includes('consumer price') || lower.includes('pce')) {
        subCategory = 'cpi';
      } else if (
        lower.includes('payroll') ||
        lower.includes('unemployment') ||
        lower.includes('employment') ||
        lower.includes('jobless')
      ) {
        subCategory = 'employment';
      } else if (lower.includes('fomc')) {
        subCategory = 'fomc';
      } else if (lower.includes('interest rate') || lower.includes('rate decision')) {
        subCategory = 'rate_decision';
      }

      const rawImpact = String(row.impact ?? '').toLowerCase();
      const importance =
        rawImpact.includes('high') ? 'high' : rawImpact.includes('low') ? 'low' : 'medium';

      const safeId = `fmp-${country}-${date}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`;
      events.push({
        id: safeId,
        category: 'economic',
        subCategory,
        country,
        title: `[${country}] ${title}`,
        eventDate: date,
        eventTime: time,
        endDate: null,
        isAllDay: false,
        importance,
        previousValue: row.previous !== null && row.previous !== undefined ? String(row.previous) : null,
        forecastValue: row.estimate !== null && row.estimate !== undefined ? String(row.estimate) : null,
        actualValue: row.actual !== null && row.actual !== undefined ? String(row.actual) : null,
        unit: row.unit ? String(row.unit) : null,
        description: `FMP 공식 경제지표 캘린더 (${country}, 발표시각 KST 변환)`,
        source: 'fmp',
        isSample: false,
      });
    }
    return { events };
  } catch (err) {
    return {
      events: [],
      error: `FMP 경제지표 API 오류: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * 3) 미국 연준 FRED API (100% 무료)
 * - 미국 기준금리: FOMC 목표금리 상단 일별(DFEDTARU) -> FOMC 발표 즉시 반영
 * - 월간 거시지표: 미국 CPI YoY(CPIAUCSL pc1), 실업률(UNRATE), 비농업고용 변동(PAYEMS chg)
 * - 공식 발표일 캘린더: CPI(10), 고용지표 NFP/실업률(50), GDP(53), PCE 물가(54)
 */
async function fetchFredData(): Promise<{
  snapshots: NewSnapshot[];
  events: NewEvent[];
  skipped?: boolean;
  error?: string;
}> {
  const apiKey = await getConfigValue('FRED_API_KEY');
  if (!apiKey) return { snapshots: [], events: [], skipped: true };

  const seriesList: Array<{
    seriesId: string;
    units?: string;
    limit?: number;
    metricType: NewSnapshot['metricType'];
    metricKey: string;
    label: string;
    unit: string;
  }> = [
    { seriesId: 'DFEDTARU', limit: 120, metricType: 'interest_rate', metricKey: 'RATE_US', label: '미국 기준금리 (FOMC 상단)', unit: '%' },
    { seriesId: 'CPIAUCSL', units: 'pc1', limit: 15, metricType: 'macro_latest', metricKey: 'CPI_US', label: '미국 CPI (YoY)', unit: '%' },
    { seriesId: 'UNRATE', limit: 15, metricType: 'macro_latest', metricKey: 'UNEMP_US', label: '미국 실업률 (UNRATE)', unit: '%' },
    { seriesId: 'PAYEMS', units: 'chg', limit: 15, metricType: 'macro_latest', metricKey: 'NFP_US', label: '미국 비농업고용 변동 (NFP)', unit: '천명' },
  ];

  const snapshots: NewSnapshot[] = [];
  const events: NewEvent[] = [];
  const errors: string[] = [];

  // 최신 발표치(actual) 및 직전치(previous) 보관 -> 발표일 이벤트에 자동 부착
  const latestBySeries: Record<
    string,
    { actual: string; previous: string | null; realtimeStart: string; obsDate: string }
  > = {};

  for (const s of seriesList) {
    try {
      const unitsParam = s.units ? `&units=${s.units}` : '';
      const limit = s.limit ?? 15;
      const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${s.seriesId}${unitsParam}&api_key=${encodeURIComponent(apiKey)}&file_type=json&sort_order=desc&limit=${limit}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        let detail = `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(errBody) as { error_message?: string };
          if (parsed.error_message) detail = `${detail} (${parsed.error_message})`;
        } catch {
          // ignore non-json error body
        }
        if (res.status === 400 && detail.toLowerCase().includes('api_key')) {
          throw new Error(`FRED API 키가 유효하지 않습니다 — ${detail}`);
        }
        throw new Error(detail);
      }
      const json = (await res.json()) as {
        observations?: Array<{ date: string; value: string; realtime_start?: string }>;
      };
      const obs = (json.observations ?? []).filter((o) => o.value !== '.' && Number.isFinite(Number(o.value))).reverse();
      for (let i = 0; i < obs.length; i++) {
        const val = Number(obs[i].value);
        const prev = i > 0 ? Number(obs[i - 1].value) : undefined;
        snapshots.push({
          metricType: s.metricType,
          metricKey: s.metricKey,
          label: s.label,
          country: 'US',
          value: Number(val.toFixed(2)),
          unit: s.unit,
          changeValue: prev !== undefined ? Number((val - prev).toFixed(2)) : null,
          changePercent: prev && prev !== 0 ? Number((((val - prev) / prev) * 100).toFixed(2)) : null,
          asOfDate: obs[i].date,
          source: 'fred',
          isSample: false,
        });
      }
      if (obs.length > 0) {
        const last = obs[obs.length - 1];
        const prev = obs.length > 1 ? obs[obs.length - 2] : undefined;
        const fmtVal = (v: string) =>
          s.unit === '천명'
            ? `${Number(v) > 0 ? '+' : ''}${Math.round(Number(v))}K`
            : `${Number(v).toFixed(2)}${s.unit}`;
        latestBySeries[s.seriesId] = {
          actual: fmtVal(last.value),
          previous: prev ? fmtVal(prev.value) : null,
          realtimeStart: last.realtime_start ?? '',
          obsDate: last.date,
        };
      }
    } catch (err) {
      errors.push(`${s.seriesId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // FRED 공식 경제지표 발표일정 조회 (과거 45일 ~ 향후 90일)
  const today = new Date();
  const rStart = formatDate(addDays(today, -45));
  const rEnd = formatDate(addDays(today, 90));
  const todayStr = formatDate(today);

  const releaseDefs: Array<{
    releaseId: number;
    subCategory: string;
    title: string;
    description: string;
    seriesId?: string;
    importance: 'high' | 'medium';
  }> = [
    {
      releaseId: 10,
      subCategory: 'cpi',
      title: '[미국] 소비자물가지수 (CPI) 발표',
      description: '미국 노동통계국(BLS) 공식 소비자물가지수 발표 (FRED 공식 발표일정, KST 기준 21:30 서머타임 / 22:30 동절기).',
      seriesId: 'CPIAUCSL',
      importance: 'high',
    },
    {
      releaseId: 50,
      subCategory: 'employment',
      title: '[미국] 비농업부문 고용지표 (NFP) & 실업률 발표',
      description: '미국 노동통계국(BLS) 공식 고용보고서 발표 (FRED 공식 발표일정).',
      seriesId: 'PAYEMS',
      importance: 'high',
    },
    {
      releaseId: 53,
      subCategory: 'macro_other',
      title: '[미국] 국내총생산 (GDP) 발표',
      description: '미국 경제분석국(BEA) 공식 GDP 발표 (FRED 공식 발표일정).',
      importance: 'high',
    },
    {
      releaseId: 54,
      subCategory: 'cpi',
      title: '[미국] 개인소비지출 물가지수 (PCE) 발표',
      description: '연준(Fed)이 가장 중시하는 인플레이션 지표 PCE 발표 (FRED 공식 발표일정).',
      importance: 'high',
    },
  ];

  for (const rel of releaseDefs) {
    try {
      const url = `https://api.stlouisfed.org/fred/release/dates?release_id=${rel.releaseId}&include_release_dates_with_no_data=true&realtime_start=${rStart}&realtime_end=${rEnd}&api_key=${encodeURIComponent(apiKey)}&file_type=json&sort_order=desc&limit=12`;
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        let detail = `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(errBody) as { error_message?: string };
          if (parsed.error_message) detail = `${detail} (${parsed.error_message})`;
        } catch {
          // ignore non-json error body
        }
        if (res.status === 400 && detail.toLowerCase().includes('api_key')) {
          throw new Error(`FRED API 키가 유효하지 않습니다 — ${detail}`);
        }
        throw new Error(detail);
      }
      const json = (await res.json()) as { release_dates?: Array<{ date: string }> };
      const dates = json.release_dates ?? [];

      // 가장 최근 이미 발표된 날짜 찾기 (실제치 부착용)
      const latestPublishedDate = dates.find((d) => d.date <= todayStr)?.date;

      for (const d of dates) {
        const monthNum = Number(d.date.slice(5, 7));
        const isDst = monthNum >= 3 && monthNum <= 10;
        const kstTime = isDst ? '21:30' : '22:30';
        const isLatestPublished = d.date === latestPublishedDate;

        let actualValue: string | null = null;
        let previousValue: string | null = null;
        if (isLatestPublished && rel.seriesId && latestBySeries[rel.seriesId]) {
          const info = latestBySeries[rel.seriesId];
          if (rel.seriesId === 'PAYEMS' && latestBySeries.UNRATE) {
            actualValue = `NFP ${info.actual} / 실업률 ${latestBySeries.UNRATE.actual}`;
            previousValue = info.previous
              ? `NFP ${info.previous} / 실업률 ${latestBySeries.UNRATE.previous ?? '-'}`
              : null;
          } else {
            actualValue = info.actual;
            previousValue = info.previous;
          }
        }

        events.push({
          id: `fred-rel-${rel.releaseId}-${d.date}`,
          category: 'economic',
          subCategory: rel.subCategory,
          country: 'US',
          title: rel.title,
          eventDate: d.date,
          eventTime: kstTime,
          endDate: null,
          isAllDay: false,
          importance: rel.importance,
          previousValue,
          forecastValue: null,
          actualValue,
          unit: null,
          description: rel.description,
          source: 'fred',
          isSample: false,
        });
      }
    } catch (err) {
      errors.push(`FRED release ${rel.releaseId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { snapshots, events, error: errors.length ? `FRED API 오류: ${errors.join('; ')}` : undefined };
}

/**
 * 4) 한국은행 ECOS API (한국 기준금리 722Y001 + 한국 CPI 901Y009 전년동월비 YoY %)
 */
async function fetchEcosMetrics(): Promise<{
  snapshots: NewSnapshot[];
  skipped?: boolean;
  error?: string;
}> {
  const apiKey = await getConfigValue('ECOS_API_KEY');
  if (!apiKey) return { snapshots: [], skipped: true };

  const snapshots: NewSnapshot[] = [];
  const errors: string[] = [];
  const today = new Date();
  const endYm = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}`;

  // 4-a) 한국 기준금리 일별 (722Y001/D, 금통위 결정 즉시 반영; 빈 응답 시 월별 M 폴백)
  try {
    const startYmd = formatDate(addDays(today, -120)).replace(/-/g, '');
    const endYmd = formatDate(today).replace(/-/g, '');
    const dailyUrl = `https://ecos.bok.or.kr/api/StatisticSearch/${encodeURIComponent(apiKey)}/json/kr/1/200/722Y001/D/${startYmd}/${endYmd}/0101000`;
    const res = await fetch(dailyUrl, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let json = (await res.json()) as {
      StatisticSearch?: { row?: Array<{ TIME: string; DATA_VALUE: string }> };
      RESULT?: { CODE?: string; MESSAGE?: string };
    };
    let rows = json.StatisticSearch?.row ?? [];
    let isDaily = rows.length > 0;

    // 일별 데이터 부재 시(INFO-200 등) 월별 폴백
    if (!isDaily && json.RESULT?.CODE === 'INFO-200') {
      const startYm = `${today.getFullYear() - 1}01`;
      const monthlyUrl = `https://ecos.bok.or.kr/api/StatisticSearch/${encodeURIComponent(apiKey)}/json/kr/1/24/722Y001/M/${startYm}/${endYm}/0101000`;
      const mRes = await fetch(monthlyUrl, { signal: AbortSignal.timeout(10000) });
      if (mRes.ok) {
        json = (await mRes.json()) as typeof json;
        rows = json.StatisticSearch?.row ?? [];
      }
    }

    if (rows.length === 0 && json.RESULT?.CODE) {
      throw new Error(`${json.RESULT.CODE}: ${json.RESULT.MESSAGE || '인증키 또는 요청 오류'}`);
    }
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const val = Number(r.DATA_VALUE);
      if (!Number.isFinite(val)) continue;
      const prev = i > 0 ? Number(rows[i - 1].DATA_VALUE) : undefined;
      const y = r.TIME.slice(0, 4);
      const m = r.TIME.slice(4, 6);
      const d = isDaily && r.TIME.length >= 8 ? r.TIME.slice(6, 8) : '01';
      snapshots.push({
        metricType: 'interest_rate',
        metricKey: 'RATE_KR',
        label: '한국 기준금리 (한국은행)',
        country: 'KR',
        value: Number(val.toFixed(2)),
        unit: '%',
        changeValue: prev !== undefined ? Number((val - prev).toFixed(2)) : null,
        changePercent: prev && prev !== 0 ? Number((((val - prev) / prev) * 100).toFixed(2)) : null,
        asOfDate: `${y}-${m}-${d}`,
        source: 'ecos',
        isSample: false,
      });
    }
  } catch (err) {
    errors.push(`기준금리: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 4-b) 한국 소비자물가지수 CPI (901Y009 총지수 -> 전년동월비 YoY % 계산)
  try {
    const startYmCpi = `${today.getFullYear() - 2}01`;
    const url = `https://ecos.bok.or.kr/api/StatisticSearch/${encodeURIComponent(apiKey)}/json/kr/1/48/901Y009/M/${startYmCpi}/${endYm}/0`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as {
      StatisticSearch?: { row?: Array<{ TIME: string; DATA_VALUE: string }> };
      RESULT?: { CODE?: string; MESSAGE?: string };
    };
    const rows = json.StatisticSearch?.row ?? [];
    if (rows.length === 0 && json.RESULT?.CODE) {
      throw new Error(`${json.RESULT.CODE}: ${json.RESULT.MESSAGE || '인증키 또는 요청 오류'}`);
    }
    const byYm = new Map<string, number>();
    for (const r of rows) {
      const v = Number(r.DATA_VALUE);
      if (Number.isFinite(v)) byYm.set(r.TIME, v);
    }

    const yoyPoints: Array<{ time: string; yoy: number }> = [];
    for (const r of rows) {
      const cur = byYm.get(r.TIME);
      const prevYrKey = `${Number(r.TIME.slice(0, 4)) - 1}${r.TIME.slice(4, 6)}`;
      const prevYr = byYm.get(prevYrKey);
      if (cur !== undefined && prevYr !== undefined && prevYr > 0) {
        yoyPoints.push({
          time: r.TIME,
          yoy: Number((((cur - prevYr) / prevYr) * 100).toFixed(2)),
        });
      }
    }

    for (let i = 0; i < yoyPoints.length; i++) {
      const p = yoyPoints[i];
      const prev = i > 0 ? yoyPoints[i - 1].yoy : undefined;
      const y = p.time.slice(0, 4);
      const m = p.time.slice(4, 6);
      snapshots.push({
        metricType: 'macro_latest',
        metricKey: 'CPI_KR',
        label: '한국 CPI (YoY)',
        country: 'KR',
        value: p.yoy,
        unit: '%',
        changeValue: prev !== undefined ? Number((p.yoy - prev).toFixed(2)) : null,
        changePercent: prev && prev !== 0 ? Number((((p.yoy - prev) / prev) * 100).toFixed(2)) : null,
        asOfDate: `${y}-${m}-01`,
        source: 'ecos',
        isSample: false,
      });
    }
  } catch (err) {
    errors.push(`CPI: ${err instanceof Error ? err.message : String(err)}`);
  }

  return {
    snapshots,
    error: errors.length ? `한국은행 ECOS API 오류: ${errors.join('; ')}` : undefined,
  };
}

/**
 * 5) 한국투자증권 Open API (KIS Developers)
 * 예탁원정보 6종: 배당일정, 공모주청약/상장, 유상/무상증자, 합병·분할, 액면교체, 자본감소
 */
async function fetchKisCorporateEvents(): Promise<{
  events: NewEvent[];
  coveredCategories: EventCategory[];
  skipped?: boolean;
  error?: string;
}> {
  const appKey = await getConfigValue('KIS_APP_KEY');
  const appSecret = await getConfigValue('KIS_APP_SECRET');
  if (!appKey || !appSecret) return { events: [], coveredCategories: [], skipped: true };

  const baseUrl =
    (await getConfigValue('KIS_ENV', 'prod')) === 'mock'
      ? 'https://openapivts.koreainvestment.com:29443'
      : 'https://openapi.koreainvestment.com:9443';

  try {
    const tokenRes = await fetch(`${baseUrl}/oauth2/tokenP`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'client_credentials',
        appkey: appKey,
        appsecret: appSecret,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!tokenRes.ok) {
      const errText = await tokenRes.text().catch(() => '');
      let reason = `HTTP ${tokenRes.status}`;
      try {
        const parsed = JSON.parse(errText) as { error_description?: string; msg1?: string };
        const msg = parsed.error_description || parsed.msg1;
        if (msg) reason = `${reason} (${msg})`;
      } catch {
        // ignore
      }
      throw new Error(`KIS 토큰 발급 실패 — App Key/Secret 확인 필요 (${reason})`);
    }
    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    const token = tokenJson.access_token;
    if (!token) throw new Error('KIS access_token 누락');

    const today = new Date();
    const fDt = formatDate(addDays(today, -15)).replace(/-/g, '');
    const tDt = formatDate(addDays(today, 60)).replace(/-/g, '');

    const kisEndpoints: Array<{
      path: string;
      trId: string;
      category: EventCategory;
      subCategory: string;
      prefix: string;
      dateField: string;
      payDateField?: string;
      nameField: string;
      codeField: string;
      extraParams?: Record<string, string>;
    }> = [
      {
        path: '/uapi/domestic-stock/v1/ksdinfo/dividend',
        trId: 'HHKDB669102C0',
        category: 'dividend',
        subCategory: 'dividend_record',
        prefix: '배당',
        dateField: 'record_date',
        payDateField: 'divi_pay_dt',
        nameField: 'isin_name',
        codeField: 'sht_cd',
        extraParams: { CTS: '', GB1: '0', HIGH_GB: '' },
      },
      {
        path: '/uapi/domestic-stock/v1/ksdinfo/pub-offer',
        trId: 'HHKDB669108C0',
        category: 'ipo',
        subCategory: 'ipo_subscription',
        prefix: '공모주 청약',
        dateField: 'subscr_dt',
        nameField: 'isin_name',
        codeField: 'sht_cd',
        extraParams: { CTS: '' },
      },
      {
        path: '/uapi/domestic-stock/v1/ksdinfo/list-info',
        trId: 'HHKDB669107C0',
        category: 'ipo',
        subCategory: 'ipo_listing',
        prefix: '신규 상장',
        dateField: 'list_dt',
        nameField: 'isin_name',
        codeField: 'sht_cd',
        extraParams: { CTS: '' },
      },
      {
        path: '/uapi/domestic-stock/v1/ksdinfo/paidin-capin',
        trId: 'HHKDB669100C0',
        category: 'capital_increase',
        subCategory: 'paid_in_capital',
        prefix: '유상증자',
        dateField: 'record_date',
        nameField: 'isin_name',
        codeField: 'sht_cd',
        extraParams: { CTS: '', GB1: '1' },
      },
      {
        path: '/uapi/domestic-stock/v1/ksdinfo/bonus-issue',
        trId: 'HHKDB669101C0',
        category: 'capital_increase',
        subCategory: 'bonus_issue',
        prefix: '무상증자',
        dateField: 'record_date',
        nameField: 'isin_name',
        codeField: 'sht_cd',
        extraParams: { CTS: '', GB1: '1' },
      },
      {
        path: '/uapi/domestic-stock/v1/ksdinfo/merger-split',
        trId: 'HHKDB669104C0',
        category: 'corporate_action',
        subCategory: 'merger',
        prefix: '합병·분할',
        dateField: 'record_date',
        nameField: 'isin_name',
        codeField: 'sht_cd',
        extraParams: { CTS: '' },
      },
      {
        path: '/uapi/domestic-stock/v1/ksdinfo/rev-split',
        trId: 'HHKDB669105C0',
        category: 'corporate_action',
        subCategory: 'par_value_change',
        prefix: '액면교체',
        dateField: 'record_date',
        nameField: 'isin_name',
        codeField: 'sht_cd',
        extraParams: { CTS: '' },
      },
      {
        path: '/uapi/domestic-stock/v1/ksdinfo/cap-decrease',
        trId: 'HHKDB669106C0',
        category: 'corporate_action',
        subCategory: 'capital_reduction',
        prefix: '자본감소',
        dateField: 'record_date',
        nameField: 'isin_name',
        codeField: 'sht_cd',
        extraParams: { CTS: '' },
      },
    ];

    const events: NewEvent[] = [];
    const covered = new Set<EventCategory>();
    const fmtYmd = (raw: string) =>
      raw && raw.length >= 8 ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : null;

    for (const ep of kisEndpoints) {
      const qs = new URLSearchParams({
        F_DT: fDt,
        T_DT: tDt,
        SHT_CD: '',
        ...(ep.extraParams ?? {}),
      });
      const r = await fetch(`${baseUrl}${ep.path}?${qs.toString()}`, {
        headers: {
          authorization: `Bearer ${token}`,
          appkey: appKey,
          appsecret: appSecret,
          tr_id: ep.trId,
          custtype: 'P',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) continue;
      const body = (await r.json()) as { output1?: Array<Record<string, string>> };
      const rows = body.output1 ?? [];
      if (rows.length > 0) covered.add(ep.category);
      for (const row of rows.slice(0, 60)) {
        const name = (row[ep.nameField] ?? '').trim();
        const code = (row[ep.codeField] ?? '').trim();
        const dt = fmtYmd((row[ep.dateField] ?? '').replace(/[^0-9]/g, ''));
        if (!name) continue;
        events.push({
          id: `kis-${ep.subCategory}-${code || name}-${dt ?? 'tbd'}`,
          category: ep.category,
          subCategory: ep.subCategory,
          country: 'KR',
          title: `[${ep.prefix}] ${name}${code ? ` (${code})` : ''}`,
          eventDate: dt,
          eventTime: null,
          endDate: null,
          isAllDay: true,
          importance: ep.category === 'ipo' ? 'high' : 'medium',
          ticker: code || null,
          companyName: name,
          description: `한국투자증권 예탁원정보 API (${ep.prefix})${
            ep.payDateField && row[ep.payDateField] ? ` / 지급일: ${row[ep.payDateField]}` : ''
          }`,
          source: 'kis',
          isSample: false,
        });

        if (ep.payDateField && row[ep.payDateField]) {
          const payDt = fmtYmd(row[ep.payDateField].replace(/[^0-9]/g, ''));
          if (payDt) {
            events.push({
              id: `kis-dividend-pay-${code || name}-${payDt}`,
              category: 'dividend',
              subCategory: 'dividend_pay',
              country: 'KR',
              title: `[배당지급일] ${name}${code ? ` (${code})` : ''}`,
              eventDate: payDt,
              eventTime: null,
              endDate: null,
              isAllDay: true,
              importance: 'medium',
              ticker: code || null,
              companyName: name,
              description: `현금/주식 배당금 지급 예정일 (기준일: ${dt ?? '미정'})`,
              source: 'kis',
              isSample: false,
            });
          }
        }
      }
    }

    return { events, coveredCategories: [...covered] };
  } catch (err) {
    return {
      events: [],
      coveredCategories: [],
      error: `한국투자증권 KIS API 오류: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * 5-b) 공공데이터포털 (data.go.kr) 금융위원회 주식배당정보(15043284) & 주식권리일정정보(15059609) V2 API
 * - 금융위원회 1160100 API는 기준일자(basDt) 없이 호출하면 전체 기간 스캔으로 SERVICETIMEOUT_ERROR가 발생하므로
 *   영업일 기준 T-1일부터 최근 영업일을 순차 조회해 최신 데이터를 안정적으로 가져옵니다.
 */
async function fetchDataGoKrCorporateEvents(): Promise<{
  events: NewEvent[];
  coveredCategories: EventCategory[];
  skipped?: boolean;
  error?: string;
}> {
  const serviceKey = await getConfigValue('DATA_GO_KR_API_KEY');
  if (!serviceKey) return { events: [], coveredCategories: [], skipped: true };

  const encodedKey = serviceKey.includes('%') ? serviceKey : encodeURIComponent(serviceKey);
  const fmtYmd = (raw?: string) => {
    if (!raw || raw.length < 8) return null;
    if (raw.startsWith('9999') || raw.startsWith('0000')) return null;
    return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  };

  // 최근 영업일 후보 (금융위 API는 영업일 기준 익일 오후 1시 이후 갱신 -> 전 영업일부터 최대 6영업일 탐색)
  const getRecentBusinessDayYmds = (base: Date, count = 6): string[] => {
    const out: string[] = [];
    let offset = -1;
    while (out.length < count && offset > -20) {
      const d = addDays(base, offset);
      const dow = d.getDay();
      if (dow !== 0 && dow !== 6) {
        out.push(formatDate(d).replace(/-/g, ''));
      }
      offset -= 1;
    }
    return out;
  };

  const recentBasDts = getRecentBusinessDayYmds(new Date(), 6);

  const extractDataGoKrError = (apiLabel: string, openApiId: string, status: number, text: string): string => {
    if (text.includes('SERVICE_KEY_IS_NOT_REGISTERED_ERROR')) {
      return `${apiLabel}(${openApiId}) 활용신청 미완료 또는 승인 후 반영 대기(30분~2시간) — data.go.kr/data/${openApiId}/openapi.do`;
    }
    if (text.includes('SERVICETIMEOUT_ERROR')) {
      return `${apiLabel} 금융위원회 서버 응답 지연(SERVICETIMEOUT_ERROR) — 잠시 후 재시도하세요`;
    }
    if (text.includes('LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR')) {
      return `${apiLabel} 일일 호출 한도 초과`;
    }
    const authMsgMatch = text.match(/<returnAuthMsg>([^<]+)<\/returnAuthMsg>/i);
    const errMsgMatch = text.match(/<errMsg>([^<]+)<\/errMsg>/i);
    if (authMsgMatch || errMsgMatch) {
      return `${apiLabel} 오류 (${errMsgMatch?.[1] || authMsgMatch?.[1]})`;
    }
    return `${apiLabel} HTTP ${status}`;
  };

  const fetchLatestByBasDt = async (
    endpointUrls: string[],
    apiLabel: string,
    openApiId: string,
    extraQuery = ''
  ): Promise<{ items: Array<Record<string, string>>; basDt?: string; error?: string }> => {
    let lastError: string | undefined;

    for (const endpoint of endpointUrls) {
      let endpointNotFound = false;

      for (const basDt of recentBasDts) {
        const url = `${endpoint}?serviceKey=${encodedKey}&resultType=json&numOfRows=150&pageNo=1&basDt=${basDt}${extraQuery}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
        const text = await res.text();

        if (!res.ok || !text.trim().startsWith('{')) {
          if (res.status === 404 || text.includes('NO_OPENAPI_SERVICE_ERROR')) {
            endpointNotFound = true;
            lastError = extractDataGoKrError(apiLabel, openApiId, res.status, text);
            break;
          }
          const errMsg = extractDataGoKrError(apiLabel, openApiId, res.status, text);
          // 키 미등록 / 한도 초과는 날짜를 바꿔도 동일하므로 즉시 중단
          if (
            text.includes('SERVICE_KEY_IS_NOT_REGISTERED_ERROR') ||
            text.includes('LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR')
          ) {
            return { items: [], error: errMsg };
          }
          lastError = errMsg;
          continue;
        }

        const json = JSON.parse(text) as {
          response?: {
            header?: { resultCode?: string; resultMsg?: string };
            body?: { items?: { item?: Array<Record<string, string>> | Record<string, string> } | string };
          };
        };

        if (json.response?.header?.resultCode && json.response.header.resultCode !== '00') {
          lastError = `${apiLabel} 오류 (${json.response.header.resultCode}: ${json.response.header.resultMsg || ''})`;
          continue;
        }

        const rawItemsContainer = json.response?.body?.items;
        const rawItem =
          rawItemsContainer && typeof rawItemsContainer === 'object' ? rawItemsContainer.item : undefined;
        const items = Array.isArray(rawItem) ? rawItem : rawItem ? [rawItem] : [];

        if (items.length > 0) {
          return { items, basDt };
        }
      }

      if (!endpointNotFound) {
        break;
      }
    }

    return { items: [], error: lastError };
  };

  const events: NewEvent[] = [];
  const covered = new Set<EventCategory>();
  const errs: string[] = [];

  // 1) 금융위원회_주식배당정보 V2 (15043284)
  // - basDt만 넣으면 1990~2024 과거 이력이 앞 페이지에 나오므로, 전월말/당월말/익월말/기준일 dvdnBasDt로 현재·예정 배당 조회
  try {
    const now = new Date();
    const monthEndYmd = (yearOffsetMonths: number) => {
      const d = new Date(now.getFullYear(), now.getMonth() + 1 + yearOffsetMonths, 0);
      return formatDate(d).replace(/-/g, '');
    };
    const divTargetDates = Array.from(
      new Set([monthEndYmd(0), monthEndYmd(1), monthEndYmd(-1), recentBasDts[0]])
    );

    const divEndpoint = 'https://apis.data.go.kr/1160100/GetStocDiviInfoService_V2/getDiviInfo_V2';
    // 먼저 가장 최근 영업일 basDt를 확인한 뒤 해당 basDt 기준으로 배당기준일별 조회
    const probeRes = await fetchLatestByBasDt([divEndpoint], '주식배당정보', '15043284');
    if (probeRes.error) {
      errs.push(probeRes.error);
    } else if (probeRes.basDt) {
      const latestBasDt = probeRes.basDt;
      const allDivRows: Array<Record<string, string>> = [];
      for (const dvdnDt of divTargetDates) {
        const url = `${divEndpoint}?serviceKey=${encodedKey}&resultType=json&numOfRows=100&pageNo=1&basDt=${latestBasDt}&dvdnBasDt=${dvdnDt}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) continue;
        const text = await res.text();
        if (!text.trim().startsWith('{')) continue;
        const json = JSON.parse(text) as {
          response?: {
            body?: { items?: { item?: Array<Record<string, string>> | Record<string, string> } | string };
          };
        };
        const rawItemsContainer = json.response?.body?.items;
        const rawItem =
          rawItemsContainer && typeof rawItemsContainer === 'object' ? rawItemsContainer.item : undefined;
        const rows = Array.isArray(rawItem) ? rawItem : rawItem ? [rawItem] : [];
        allDivRows.push(...rows);
      }

      for (const row of allDivRows) {
        const name = (row.stckIssuCmpyNm ?? '').trim();
        const dt = fmtYmd(row.dvdnBasDt);
        if (!name || !dt) continue;
        const amtNum = Number(row.stckGenrDvdnAmt ?? 0);
        const amtLabel = Number.isFinite(amtNum) && amtNum > 0 ? ` (주당 ${amtNum.toLocaleString()}원)` : '';
        const divType = (row.stckDvdnRcdNm ?? '배당').trim();
        covered.add('dividend');
        events.push({
          id: `datagokr-div-${row.crno || name}-${dt}-${row.scrsItmsKcd || '0'}`,
          category: 'dividend',
          subCategory: 'dividend_record',
          country: 'KR',
          title: `[배당기준일] ${name}${amtLabel}`,
          eventDate: dt,
          eventTime: null,
          endDate: null,
          isAllDay: true,
          importance: 'medium',
          companyName: name,
          description: `공공데이터포털 금융위원회 주식배당정보 (${divType}${row.scrsItmsKcdNm ? ` · ${row.scrsItmsKcdNm}` : ''}, 현금배당: ${amtNum > 0 ? `${amtNum.toLocaleString()}원` : '미정'}, 지급일: ${fmtYmd(row.cashDvdnPayDt) || '미정'})`,
          source: 'data_go_kr',
          isSample: false,
        });

        const payDt = fmtYmd(row.cashDvdnPayDt);
        if (payDt) {
          events.push({
            id: `datagokr-div-pay-${row.crno || name}-${payDt}-${row.scrsItmsKcd || '0'}`,
            category: 'dividend',
            subCategory: 'dividend_pay',
            country: 'KR',
            title: `[배당지급일] ${name}${amtLabel}`,
            eventDate: payDt,
            eventTime: null,
            endDate: null,
            isAllDay: true,
            importance: 'medium',
            companyName: name,
            description: `공공데이터포털 금융위원회 배당금 지급일 (기준일: ${dt})`,
            source: 'data_go_kr',
            isSample: false,
          });
        }
      }
    }
  } catch (err) {
    errs.push(`주식배당정보: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2) 금융위원회_주식권리일정정보 V2 (15059609) - 증자/합병/분할/액면교체/감자/총회 등
  try {
    const righRes = await fetchLatestByBasDt(
      [
        'https://apis.data.go.kr/1160100/GetStocRighScheService_V2/getRighExerReasSche_V2',
        'https://apis.data.go.kr/1160100/GetStocRighScheService_V2/getRighExerReasSche',
      ],
      '주식권리일정정보',
      '15059609'
    );
    if (righRes.error) {
      errs.push(righRes.error);
    } else {
      for (const row of righRes.items) {
        const name = (row.stckIssuCmpyNm ?? row.scrsIssuMnbdCdNm ?? row.issuCmpyNm ?? '').trim();
        const issuReason = (row.stckIssuRcdNm ?? '').trim();
        const exertType = (row.rgtExertRcdNm ?? row.rghExrcRsnCdNm ?? row.righExerReasCdNm ?? '권리행사').trim();
        const reason = issuReason && issuReason !== '기타' ? `${issuReason} · ${exertType}` : exertType;
        const dt = fmtYmd(row.rgtExertSttgDt ?? row.rghExrcSttDt ?? row.righExerSttDt ?? row.basDt);
        const endDt = fmtYmd(row.rgtExertEdDt ?? row.rghExrcEndDt ?? row.righExerEndDt);
        if (!name || !dt) continue;

        let category: EventCategory = 'corporate_action';
        let subCategory = 'merger';
        const combined = `${issuReason} ${exertType}`;
        if (combined.includes('유상')) {
          category = 'capital_increase';
          subCategory = 'paid_in_capital';
        } else if (combined.includes('무상')) {
          category = 'capital_increase';
          subCategory = 'bonus_issue';
        } else if (combined.includes('배당')) {
          category = 'dividend';
          subCategory = 'dividend_record';
        } else if (combined.includes('액면')) {
          category = 'corporate_action';
          subCategory = 'par_value_change';
        } else if (combined.includes('감자') || combined.includes('자본감소')) {
          category = 'corporate_action';
          subCategory = 'capital_reduction';
        }
        covered.add(category);

        events.push({
          id: `datagokr-righ-${row.crno || name}-${row.stckIssuRcd || issuReason}-${row.rgtExertRcd || exertType}-${dt}`,
          category,
          subCategory,
          country: 'KR',
          title: `[${reason}] ${name}`,
          eventDate: dt,
          eventTime: null,
          endDate: endDt && endDt !== dt ? endDt : null,
          isAllDay: true,
          importance: 'medium',
          companyName: name,
          description: `공공데이터포털 금융위원회 주식권리일정정보 (${reason}, 기준일 ${righRes.basDt ?? '-'})`,
          source: 'data_go_kr',
          isSample: false,
        });
      }
    }
  } catch (err) {
    errs.push(`주식권리일정정보: ${err instanceof Error ? err.message : String(err)}`);
  }

  return {
    events,
    coveredCategories: [...covered],
    error: errs.length ? `공공데이터포털: ${errs.join(' / ')}` : undefined,
  };
}

/**
 * 6) API 키 미등록 항목에 대한 초기 샘플 시드 (화면 확인·Google 캘린더·이메일 테스트용)
 * 실제 API 키가 입력되어 공식 데이터가 수집되면 자동으로 대체됩니다.
 */
function buildSampleData(): { events: NewEvent[]; snapshots: NewSnapshot[] } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const ymd = (offsetDays: number) => formatDate(addDays(now, offsetDays));
  const monthDay = (day: number) =>
    `${y}-${String(m + 1).padStart(2, '0')}-${String(Math.min(day, 28)).padStart(2, '0')}`;

  const events: NewEvent[] = [
    // 경제지표 발표일 샘플 (CPI, 고용지표)
    {
      id: `sample-econ-us-cpi-${y}-${m + 1}`,
      category: 'economic',
      subCategory: 'cpi',
      country: 'US',
      title: '[미국] 소비자물가지수 (CPI YoY) 발표',
      eventDate: monthDay(12),
      eventTime: '22:30',
      isAllDay: false,
      importance: 'high',
      previousValue: '2.6%',
      forecastValue: '2.5%',
      actualValue: null,
      unit: '%',
      description: '미국 노동통계국(BLS) 월간 소비자물가지수 발표. FMP API 키를 입력하면 실시간 공식 일정으로 자동 교체됩니다.',
      source: 'sample',
      isSample: true,
    },
    {
      id: `sample-econ-us-nfp-${y}-${m + 1}`,
      category: 'economic',
      subCategory: 'employment',
      country: 'US',
      title: '[미국] 비농업부문 고용지표 (NFP) & 실업률',
      eventDate: monthDay(6),
      eventTime: '22:30',
      isAllDay: false,
      importance: 'high',
      previousValue: '185K / 4.1%',
      forecastValue: '190K / 4.1%',
      actualValue: null,
      unit: 'K',
      description: '매월 첫째 금요일 발표되는 미국 핵심 고용지표(Nonfarm Payrolls & Unemployment Rate).',
      source: 'sample',
      isSample: true,
    },
    {
      id: `sample-econ-kr-cpi-${y}-${m + 1}`,
      category: 'economic',
      subCategory: 'cpi',
      country: 'KR',
      title: '[한국] 소비자물가동향 (CPI YoY) 발표',
      eventDate: monthDay(4),
      eventTime: '08:00',
      isAllDay: false,
      importance: 'high',
      previousValue: '1.9%',
      forecastValue: '2.0%',
      actualValue: null,
      unit: '%',
      description: '통계청 월간 소비자물가동향 발표 (오전 08:00 KST).',
      source: 'sample',
      isSample: true,
    },
    {
      id: `sample-econ-kr-emp-${y}-${m + 1}`,
      category: 'economic',
      subCategory: 'employment',
      country: 'KR',
      title: '[한국] 고용동향 (실업률·취업자수) 발표',
      eventDate: monthDay(16),
      eventTime: '08:00',
      isAllDay: false,
      importance: 'medium',
      previousValue: '2.7%',
      forecastValue: '2.7%',
      actualValue: null,
      unit: '%',
      description: '통계청 월간 고용동향 발표.',
      source: 'sample',
      isSample: true,
    },
    // 배당일정 (배당기준일, 지급일)
    {
      id: `sample-div-record-005930-${y}-${m + 1}`,
      category: 'dividend',
      subCategory: 'dividend_record',
      country: 'KR',
      title: '[배당기준일] 삼성전자 (005930) 결산배당 기준일',
      eventDate: monthDay(28),
      eventTime: null,
      isAllDay: true,
      importance: 'medium',
      ticker: '005930',
      companyName: '삼성전자',
      description: '결산 현금배당 기준일 예시. 한국투자증권 KIS API 키 등록 시 실제 전체 상장사 배당일정으로 자동 대체됩니다.',
      source: 'sample',
      isSample: true,
    },
    {
      id: `sample-div-pay-005380-${y}-${m + 1}`,
      category: 'dividend',
      subCategory: 'dividend_pay',
      country: 'KR',
      title: '[배당지급일] 현대차 (005380) 분기배당 지급',
      eventDate: ymd(5),
      eventTime: null,
      isAllDay: true,
      importance: 'medium',
      ticker: '005380',
      companyName: '현대차',
      description: '분기 현금배당금 지급 예정일 예시.',
      source: 'sample',
      isSample: true,
    },
    // 공모주 청약일정, 상장정보일정
    {
      id: `sample-ipo-sub-${y}-${m + 1}`,
      category: 'ipo',
      subCategory: 'ipo_subscription',
      country: 'KR',
      title: '[공모주 청약] 넥스트에이아이 (공모가 18,000원)',
      eventDate: ymd(3),
      endDate: ymd(4),
      eventTime: '10:00',
      isAllDay: false,
      importance: 'high',
      companyName: '넥스트에이아이',
      description: '일반 투자자 공모주 청약 기간 (10:00~16:00). KIS API 연동 시 실제 청약일정으로 대체됩니다.',
      source: 'sample',
      isSample: true,
    },
    {
      id: `sample-ipo-list-${y}-${m + 1}`,
      category: 'ipo',
      subCategory: 'ipo_listing',
      country: 'KR',
      title: '[신규 상장] 넥스트에이아이 코스닥 상장일',
      eventDate: ymd(11),
      eventTime: '09:00',
      isAllDay: false,
      importance: 'high',
      companyName: '넥스트에이아이',
      description: '코스닥 신규 상장 매매 개시 (상장일 가격제한폭 60%~400%).',
      source: 'sample',
      isSample: true,
    },
    // 유상증자, 무상증자 일정
    {
      id: `sample-cap-paid-${y}-${m + 1}`,
      category: 'capital_increase',
      subCategory: 'paid_in_capital',
      country: 'KR',
      title: '[유상증자] 한화시스템 주주배정 청약 시작',
      eventDate: ymd(7),
      endDate: ymd(8),
      eventTime: null,
      isAllDay: true,
      importance: 'medium',
      ticker: '272210',
      companyName: '한화시스템',
      description: '주주배정 후 실권주 일반공모 유상증자 청약 일정 예시.',
      source: 'sample',
      isSample: true,
    },
    {
      id: `sample-cap-bonus-${y}-${m + 1}`,
      category: 'capital_increase',
      subCategory: 'bonus_issue',
      country: 'KR',
      title: '[무상증자] 알테오젠 신주배정 기준일',
      eventDate: ymd(14),
      eventTime: null,
      isAllDay: true,
      importance: 'medium',
      ticker: '196170',
      companyName: '알테오젠',
      description: '무상증자 신주배정 기준일 (권리락은 기준일 1영업일 전).',
      source: 'sample',
      isSample: true,
    },
    // 합병·분할 / 액면교체 / 자본감소 일정
    {
      id: `sample-corp-merger-${y}-${m + 1}`,
      category: 'corporate_action',
      subCategory: 'merger',
      country: 'KR',
      title: '[합병·분할] SK이노베이션 합병 신주상장 예정',
      eventDate: ymd(9),
      eventTime: null,
      isAllDay: true,
      importance: 'medium',
      ticker: '096770',
      companyName: 'SK이노베이션',
      description: '합병·분할 관련 매매거래정지 해제 및 신주 상장 예정일 예시.',
      source: 'sample',
      isSample: true,
    },
    {
      id: `sample-corp-par-${y}-${m + 1}`,
      category: 'corporate_action',
      subCategory: 'par_value_change',
      country: 'KR',
      title: '[액면교체] 카카오 액면분할 신주권 변경상장',
      eventDate: ymd(18),
      eventTime: null,
      isAllDay: true,
      importance: 'medium',
      ticker: '035720',
      companyName: '카카오',
      description: '액면분할/병합에 따른 구주권 제출 및 변경상장 일정 예시.',
      source: 'sample',
      isSample: true,
    },
    {
      id: `sample-corp-red-${y}-${m + 1}`,
      category: 'corporate_action',
      subCategory: 'capital_reduction',
      country: 'KR',
      title: '[자본감소] 무상감자 매매거래정지 개시',
      eventDate: ymd(21),
      eventTime: null,
      isAllDay: true,
      importance: 'medium',
      companyName: '샘플기업',
      description: '자본감소(감자) 기준일 및 매매거래정지 일정 예시.',
      source: 'sample',
      isSample: true,
    },
    // 달력에 표시할 수 없는(일자 미확정) 일정 -> 달력 아래 표에 나열됨
    {
      id: `sample-tbd-ipo-1`,
      category: 'ipo',
      subCategory: 'ipo_subscription',
      country: 'KR',
      title: '[일정 미확정] 케이뱅크 상장 예비심사 승인 (청약일 추후 공시)',
      eventDate: null,
      eventTime: null,
      isAllDay: true,
      importance: 'medium',
      companyName: '케이뱅크',
      description: '구체적인 청약·상장 일자가 아직 확정되지 않아 달력 하단 미확정 일정 영역에 표시됩니다.',
      source: 'sample',
      isSample: true,
    },
    {
      id: `sample-tbd-div-1`,
      category: 'dividend',
      subCategory: 'dividend_pay',
      country: 'KR',
      title: '[일정 미확정] KB금융 이사회 결의 대기 분기배당',
      eventDate: null,
      eventTime: null,
      isAllDay: true,
      importance: 'low',
      ticker: '105560',
      companyName: 'KB금융',
      description: '배당 기준일·지급일 확정 전 이사회 검토 예정 건.',
      source: 'sample',
      isSample: true,
    },
  ];

  const todayStr = formatDate(now);
  const snapshots: NewSnapshot[] = [
    {
      metricType: 'interest_rate',
      metricKey: 'RATE_US',
      label: '미국 기준금리 (Fed Funds)',
      country: 'US',
      value: 3.75,
      unit: '%',
      changeValue: 0,
      changePercent: 0,
      asOfDate: todayStr,
      source: 'sample',
      isSample: true,
    },
    {
      metricType: 'interest_rate',
      metricKey: 'RATE_KR',
      label: '한국 기준금리 (한국은행)',
      country: 'KR',
      value: 2.5,
      unit: '%',
      changeValue: 0,
      changePercent: 0,
      asOfDate: todayStr,
      source: 'sample',
      isSample: true,
    },
    {
      metricType: 'macro_latest',
      metricKey: 'CPI_US',
      label: '미국 CPI (YoY)',
      country: 'US',
      value: 2.6,
      unit: '%',
      changeValue: -0.1,
      changePercent: -3.7,
      asOfDate: todayStr,
      source: 'sample',
      isSample: true,
    },
    {
      metricType: 'macro_latest',
      metricKey: 'CPI_KR',
      label: '한국 CPI (YoY)',
      country: 'KR',
      value: 1.9,
      unit: '%',
      changeValue: 0.1,
      changePercent: 5.56,
      asOfDate: todayStr,
      source: 'sample',
      isSample: true,
    },
    {
      metricType: 'macro_latest',
      metricKey: 'UNEMP_US',
      label: '미국 실업률',
      country: 'US',
      value: 4.1,
      unit: '%',
      changeValue: 0,
      changePercent: 0,
      asOfDate: todayStr,
      source: 'sample',
      isSample: true,
    },
  ];

  return { events, snapshots };
}

/**
 * 전체 데이터 동기화 실행 + SQLite 저장 + 수집 로그 기록
 * - 공식 API에서 날짜가 변경/취소된 구 일정은 replaceSourceEventsInRange로 자동 정리됩니다.
 * - allowSampleSeed=true는 API 키가 하나도 없는 최초 부팅 시에만 사용되며,
 *   수동 동기화 시에는 가짜 샘플 데이터를 다시 집어넣지 않습니다.
 */
export async function syncAllFinancialData(options: { allowSampleSeed?: boolean } = {}): Promise<{
  status: 'success' | 'partial' | 'error';
  sourcesRun: string[];
  eventsUpserted: number;
  metricsRecorded: number;
  summary: string;
  errors: string[];
}> {
  const startedAt = new Date().toISOString();
  const sourcesRun: string[] = [];
  const skippedKeys: string[] = [];
  const errors: string[] = [];
  const diagnostics: Partial<Record<DiagnosticSourceId, StoredSourceDiagnostic>> = {};
  let eventsUpserted = 0;
  let metricsRecorded = 0;

  const today = new Date();
  const syncRangeStart = formatDate(addDays(today, -45));
  const syncRangeEnd = formatDate(addDays(today, 90));

  // 1) 자체 정밀 계산: 선물·옵션 만기일 + FOMC/금통위 + 증시 휴장일
  const currentYear = today.getFullYear();
  const years = [currentYear - 1, currentYear, currentYear + 1];
  const calcEvents = [
    ...generateDerivativesExpirations(years),
    ...generateCentralBankSchedules(),
    ...generateHolidayEvents(years),
  ];
  const calcCount = await replaceSourceEventsInRange(
    'calculated',
    `${currentYear - 1}-01-01`,
    `${currentYear + 1}-12-31`,
    calcEvents
  );
  eventsUpserted += calcCount;
  sourcesRun.push('선물·옵션/중앙은행/휴장일 계산엔진');
  diagnostics.calculated = {
    state: 'ok',
    message: `정상 생성 (일정 ${calcCount}건)`,
    eventsCount: calcCount,
    checkedAt: new Date().toISOString(),
  };

  // 2) Frankfurter ECB 공식 환율 (KRW, JPY, CNY, EUR - 무료/무키 실시간+30일 히스토리)
  const fxRes = await fetchFrankfurterFx();
  if (fxRes.snapshots.length > 0) {
    metricsRecorded += await upsertMarketSnapshots(fxRes.snapshots);
    sourcesRun.push('Frankfurter(ECB) 공식 환율');
  }
  if (fxRes.error) errors.push(fxRes.error);
  diagnostics.frankfurter = fxRes.error
    ? { state: 'error', message: fxRes.error, metricsCount: fxRes.snapshots.length, checkedAt: new Date().toISOString() }
    : {
        state: 'ok',
        message: `정상 수집 (환율 스냅샷 ${fxRes.snapshots.length}건)`,
        metricsCount: fxRes.snapshots.length,
        checkedAt: new Date().toISOString(),
      };

  // 3) FMP 경제지표 캘린더 (키 있을 때)
  const fmpRes = await fetchFmpEconomicCalendar();
  if (fmpRes.events.length > 0) {
    await deleteSampleEventsByCategories(['economic']);
    eventsUpserted += await replaceSourceEventsInRange(
      'fmp',
      formatDate(addDays(today, -15)),
      formatDate(addDays(today, 60)),
      fmpRes.events
    );
    sourcesRun.push('FMP 경제지표 캘린더');
  }
  if (fmpRes.error) errors.push(fmpRes.error);
  if (fmpRes.skipped) {
    skippedKeys.push('FMP');
    diagnostics.fmp = {
      state: 'missing_key',
      message: 'FMP_API_KEY 미등록으로 건너뜀',
      checkedAt: new Date().toISOString(),
    };
  } else if (fmpRes.error) {
    diagnostics.fmp = {
      state: 'error',
      message: fmpRes.error,
      eventsCount: fmpRes.events.length,
      checkedAt: new Date().toISOString(),
    };
  } else {
    diagnostics.fmp = {
      state: 'ok',
      message: `정상 수집 (경제일정 ${fmpRes.events.length}건)`,
      eventsCount: fmpRes.events.length,
      checkedAt: new Date().toISOString(),
    };
  }

  // 4) FRED 미국 금리/CPI/실업률/고용 + 공식 발표일정 (키 있을 때)
  const fredRes = await fetchFredData();
  if (fredRes.snapshots.length > 0) {
    await deleteSampleSnapshotsByKeys(fredRes.snapshots.map((s) => s.metricKey));
    metricsRecorded += await upsertMarketSnapshots(fredRes.snapshots);
  }
  if (fredRes.events.length > 0) {
    await deleteSampleEventsByCountryAndCategory('US', 'economic');
    eventsUpserted += await replaceSourceEventsInRange('fred', syncRangeStart, syncRangeEnd, fredRes.events);
  }
  if (fredRes.snapshots.length > 0 || fredRes.events.length > 0) {
    sourcesRun.push('FRED 연준 거시지표·발표일정');
  }
  if (fredRes.error) errors.push(fredRes.error);
  if (fredRes.skipped) {
    skippedKeys.push('FRED');
    diagnostics.fred = {
      state: 'missing_key',
      message: 'FRED_API_KEY 미등록으로 건너뜀',
      checkedAt: new Date().toISOString(),
    };
  } else if (fredRes.error) {
    diagnostics.fred = {
      state: 'error',
      message: fredRes.error,
      eventsCount: fredRes.events.length,
      metricsCount: fredRes.snapshots.length,
      checkedAt: new Date().toISOString(),
    };
  } else if (fredRes.snapshots.length === 0 && fredRes.events.length === 0) {
    diagnostics.fred = {
      state: 'error',
      message: 'FRED API 응답에 유효한 데이터가 없습니다.',
      checkedAt: new Date().toISOString(),
    };
  } else {
    diagnostics.fred = {
      state: 'ok',
      message: `정상 수집 (일정 ${fredRes.events.length}건 · 지표 ${fredRes.snapshots.length}건)`,
      eventsCount: fredRes.events.length,
      metricsCount: fredRes.snapshots.length,
      checkedAt: new Date().toISOString(),
    };
  }

  // 5) 한국은행 ECOS 기준금리 + 한국 CPI YoY (키 있을 때)
  const ecosRes = await fetchEcosMetrics();
  if (ecosRes.snapshots.length > 0) {
    await deleteSampleSnapshotsByKeys(ecosRes.snapshots.map((s) => s.metricKey));
    metricsRecorded += await upsertMarketSnapshots(ecosRes.snapshots);
    sourcesRun.push('한국은행 ECOS (기준금리·CPI)');
  }
  if (ecosRes.error) errors.push(ecosRes.error);
  if (ecosRes.skipped) {
    skippedKeys.push('ECOS');
    diagnostics.ecos = {
      state: 'missing_key',
      message: 'ECOS_API_KEY 미등록으로 건너뜀',
      checkedAt: new Date().toISOString(),
    };
  } else if (ecosRes.error) {
    diagnostics.ecos = {
      state: 'error',
      message: ecosRes.error,
      metricsCount: ecosRes.snapshots.length,
      checkedAt: new Date().toISOString(),
    };
  } else if (ecosRes.snapshots.length === 0) {
    diagnostics.ecos = {
      state: 'error',
      message: '한국은행 ECOS 응답에 유효한 지표 데이터가 없습니다. (인증키 및 조회 기간 확인)',
      checkedAt: new Date().toISOString(),
    };
  } else {
    diagnostics.ecos = {
      state: 'ok',
      message: `정상 수집 (금리·CPI 스냅샷 ${ecosRes.snapshots.length}건)`,
      metricsCount: ecosRes.snapshots.length,
      checkedAt: new Date().toISOString(),
    };
  }

  // 6) 한국투자증권 KIS 예탁원정보 6종 (키 있을 때)
  const kisRes = await fetchKisCorporateEvents();
  if (kisRes.events.length > 0) {
    await deleteSampleEventsByCategories(kisRes.coveredCategories);
    eventsUpserted += await replaceSourceEventsInRange(
      'kis',
      formatDate(addDays(today, -15)),
      formatDate(addDays(today, 60)),
      kisRes.events
    );
    sourcesRun.push('한국투자증권 KIS 예탁원정보');
  }
  if (kisRes.error) errors.push(kisRes.error);
  if (kisRes.skipped) {
    skippedKeys.push('KIS');
    diagnostics.kis = {
      state: 'missing_key',
      message: 'KIS_APP_KEY/SECRET 미등록으로 건너뜀',
      checkedAt: new Date().toISOString(),
    };
  } else if (kisRes.error) {
    diagnostics.kis = {
      state: 'error',
      message: kisRes.error,
      eventsCount: kisRes.events.length,
      checkedAt: new Date().toISOString(),
    };
  } else {
    diagnostics.kis = {
      state: 'ok',
      message: `정상 수집 (국내 증권일정 ${kisRes.events.length}건)`,
      eventsCount: kisRes.events.length,
      checkedAt: new Date().toISOString(),
    };
  }

  // 6-b) 공공데이터포털 주식배당정보 / 주식권리일정정보 (키 있을 때)
  const dataGoRes = await fetchDataGoKrCorporateEvents();
  if (dataGoRes.events.length > 0) {
    await deleteSampleEventsByCategories(dataGoRes.coveredCategories);
    eventsUpserted += await upsertEvents(dataGoRes.events);
    sourcesRun.push('공공데이터포털(금융위)');
  }
  if (dataGoRes.error) errors.push(dataGoRes.error);
  if (dataGoRes.skipped) {
    skippedKeys.push('공공데이터포털');
    diagnostics.data_go_kr = {
      state: 'missing_key',
      message: 'DATA_GO_KR_API_KEY 미등록으로 건너뜀',
      checkedAt: new Date().toISOString(),
    };
  } else if (dataGoRes.error) {
    diagnostics.data_go_kr = {
      state: 'error',
      message: dataGoRes.error,
      eventsCount: dataGoRes.events.length,
      checkedAt: new Date().toISOString(),
    };
  } else {
    diagnostics.data_go_kr = {
      state: 'ok',
      message: `정상 수집 (배당·권리일정 ${dataGoRes.events.length}건)`,
      eventsCount: dataGoRes.events.length,
      checkedAt: new Date().toISOString(),
    };
  }

  // 7) 샘플 시드는 최초 빈 DB 부팅 시(allowSampleSeed=true)에만 1회 채움 -> 재동기화 시 구 샘플 부활 방지
  if (options.allowSampleSeed) {
    const sample = buildSampleData();
    const coveredCats = new Set<EventCategory>([
      ...kisRes.coveredCategories,
      ...dataGoRes.coveredCategories,
      ...(fmpRes.events.length > 0 ? (['economic'] as EventCategory[]) : []),
    ]);
    const hasRealUsEconomic = fredRes.events.length > 0 || fmpRes.events.length > 0;
    const sampleEventsToInsert = sample.events.filter((e) => {
      if (coveredCats.has(e.category)) return false;
      if (hasRealUsEconomic && e.category === 'economic' && e.country === 'US') return false;
      return true;
    });
    if (sampleEventsToInsert.length > 0) {
      eventsUpserted += await upsertEvents(sampleEventsToInsert);
    }
    const realMetricKeys = new Set([
      ...fredRes.snapshots.map((s) => s.metricKey),
      ...ecosRes.snapshots.map((s) => s.metricKey),
    ]);
    const sampleSnapshotsToInsert = sample.snapshots.filter((s) => !realMetricKeys.has(s.metricKey));
    if (sampleSnapshotsToInsert.length > 0) {
      metricsRecorded += await upsertMarketSnapshots(sampleSnapshotsToInsert);
    }
  }

  await saveSourceDiagnostics(diagnostics);

  const status: 'success' | 'partial' | 'error' =
    errors.length === 0 ? 'success' : sourcesRun.length > 0 ? 'partial' : 'error';
  const skippedSuffix = skippedKeys.length > 0 ? ` · 키 미등록 건너뜀: ${skippedKeys.join(', ')}` : '';
  const summary = `총 ${eventsUpserted}건 일정, ${metricsRecorded}건 지표 스냅샷 저장 (${sourcesRun.join(', ')})${skippedSuffix}`;

  await insertFetchLog({
    startedAt,
    finishedAt: new Date().toISOString(),
    status,
    sourcesRun,
    eventsUpserted,
    metricsRecorded,
    summary,
    errors,
  });

  return { status, sourcesRun, eventsUpserted, metricsRecorded, summary, errors };
}
