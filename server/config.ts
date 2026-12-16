import dotenv from 'dotenv';
import {
  getActiveRealSources,
  getAllStoredSettings,
  getDbMode,
  getSetting,
  setSetting,
} from './db.ts';
import type {
  DiagnosticSourceId,
  IntegrationStatus,
  SettingsPayload,
  SourceDiagnostic,
  SourceHealthState,
} from '../shared/types.ts';

dotenv.config();

const DIAGNOSTICS_SETTING_KEY = 'LAST_SOURCE_DIAGNOSTICS';

export interface StoredSourceDiagnostic {
  state: SourceHealthState;
  message: string;
  eventsCount?: number;
  metricsCount?: number;
  checkedAt: string;
}

export const SOURCE_DEFINITIONS: Array<{
  id: DiagnosticSourceId;
  label: string;
  shortLabel: string;
  provides: string;
  requiresKey: boolean;
  keyEnvNames: string[];
}> = [
  {
    id: 'calculated',
    label: '선물·옵션 / 중앙은행 / 휴장일 계산엔진',
    shortLabel: '선물옵션/FOMC',
    provides: '선물·옵션 만기일, FOMC/금통위, 증시 휴장일',
    requiresKey: false,
    keyEnvNames: [],
  },
  {
    id: 'frankfurter',
    label: 'Frankfurter (ECB 공식 환율)',
    shortLabel: '환율(ECB)',
    provides: '달러/원·엔·위안·유로 공식 환율',
    requiresKey: false,
    keyEnvNames: [],
  },
  {
    id: 'fred',
    label: '미국 연준 FRED',
    shortLabel: 'FRED (미국 금리·CPI)',
    provides: '미국 기준금리, CPI, 실업률, NFP 및 발표일정',
    requiresKey: true,
    keyEnvNames: ['FRED_API_KEY'],
  },
  {
    id: 'ecos',
    label: '한국은행 ECOS',
    shortLabel: 'ECOS (한국 금리·CPI)',
    provides: '한국 기준금리, 한국 CPI (YoY)',
    requiresKey: true,
    keyEnvNames: ['ECOS_API_KEY'],
  },
  {
    id: 'fmp',
    label: 'FMP 경제지표 캘린더',
    shortLabel: 'FMP 경제지표',
    provides: '글로벌 경제지표 발표 캘린더',
    requiresKey: true,
    keyEnvNames: ['FMP_API_KEY'],
  },
  {
    id: 'data_go_kr',
    label: '공공데이터포털 (금융위)',
    shortLabel: '공공데이터 (배당·권리)',
    provides: '국내 주식 배당·권리(증자/합병/감자) 일정',
    requiresKey: true,
    keyEnvNames: ['DATA_GO_KR_API_KEY'],
  },
  {
    id: 'kis',
    label: '한국투자증권 KIS',
    shortLabel: '한투 KIS',
    provides: '국내 예탁원 6종 일정(배당/공모주/증자/합병 등)',
    requiresKey: true,
    keyEnvNames: ['KIS_APP_KEY', 'KIS_APP_SECRET'],
  },
];

const MANAGED_KEYS: (keyof SettingsPayload)[] = [
  'FMP_API_KEY',
  'FRED_API_KEY',
  'ECOS_API_KEY',
  'KIS_APP_KEY',
  'KIS_APP_SECRET',
  'KIS_ENV',
  'DATA_GO_KR_API_KEY',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_CALENDAR_ID',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURE',
  'SMTP_USER',
  'SMTP_PASS',
  'MAIL_TO',
  'MAIL_FROM_NAME',
  'AUTO_SYNC_CRON',
  'AUTO_EMAIL_CRON',
  'AUTO_EMAIL_ENABLED',
];

const SECRET_KEYS = new Set<string>([
  'FMP_API_KEY',
  'FRED_API_KEY',
  'ECOS_API_KEY',
  'KIS_APP_KEY',
  'KIS_APP_SECRET',
  'DATA_GO_KR_API_KEY',
  'GOOGLE_CLIENT_SECRET',
  'SMTP_PASS',
]);

export async function getConfigValue(key: string, fallback = ''): Promise<string> {
  const dbVal = (await getSetting(key))?.trim();
  if (dbVal) return dbVal;
  const envVal = process.env[key]?.trim();
  if (envVal) return envVal;
  return fallback;
}

function resolveKeyOrigin(
  keyEnvNames: string[],
  stored: Record<string, string>
): { configured: boolean; origin: 'db' | 'env' | 'none' } {
  if (keyEnvNames.length === 0) return { configured: true, origin: 'none' };
  let hasDb = false;
  let hasEnv = false;
  for (const k of keyEnvNames) {
    const dbVal = stored[k]?.trim();
    const envVal = process.env[k]?.trim();
    if (dbVal) {
      hasDb = true;
    } else if (envVal) {
      hasEnv = true;
    } else {
      return { configured: false, origin: 'none' };
    }
  }
  return { configured: true, origin: hasDb ? 'db' : hasEnv ? 'env' : 'none' };
}

export async function getStoredSourceDiagnostics(): Promise<
  Partial<Record<DiagnosticSourceId, StoredSourceDiagnostic>>
> {
  const raw = await getSetting(DIAGNOSTICS_SETTING_KEY);
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Partial<Record<DiagnosticSourceId, StoredSourceDiagnostic>>;
  } catch {
    return {};
  }
}

export async function saveSourceDiagnostics(
  diagnostics: Partial<Record<DiagnosticSourceId, StoredSourceDiagnostic>>
): Promise<void> {
  await setSetting(DIAGNOSTICS_SETTING_KEY, JSON.stringify(diagnostics));
}

export async function getAppBaseUrl(): Promise<string> {
  const explicit = await getConfigValue('APP_BASE_URL');
  if (explicit) return explicit.replace(/\/+$/, '');
  const renderUrl = process.env.RENDER_EXTERNAL_URL?.trim();
  if (renderUrl) return renderUrl.replace(/\/+$/, '');
  const port = process.env.PORT || '3100';
  return `http://localhost:${port}`;
}

export async function saveSettings(payload: SettingsPayload): Promise<void> {
  const changedKeys: string[] = [];
  for (const key of MANAGED_KEYS) {
    const val = payload[key];
    if (val === undefined) continue;
    // 마스킹된 값(••••)이 그대로 돌아온 경우 기존 시크릿 유지
    if (SECRET_KEYS.has(key) && val.includes('••••')) continue;
    const trimmed = val.trim();
    const prev = ((await getSetting(key)) ?? '').trim();
    await setSetting(key, trimmed);
    if (prev !== trimmed) {
      changedKeys.push(key);
    }
  }

  // API 키가 변경된 소스는 이전 오류/미등록 진단을 초기화해 '동기화 필요'로 전환
  if (changedKeys.length > 0) {
    const existingDiag = await getStoredSourceDiagnostics();
    let updated = false;
    for (const def of SOURCE_DEFINITIONS) {
      if (def.keyEnvNames.some((k) => changedKeys.includes(k)) && existingDiag[def.id]) {
        delete existingDiag[def.id];
        updated = true;
      }
    }
    if (updated) {
      await saveSourceDiagnostics(existingDiag);
    }
  }
}

export async function getSanitizedSettings(): Promise<Record<string, string>> {
  const stored = await getAllStoredSettings();
  const result: Record<string, string> = {};
  for (const key of MANAGED_KEYS) {
    const dbVal = stored[key]?.trim();
    const envVal = process.env[key]?.trim();
    const raw = dbVal || envVal || '';
    if (SECRET_KEYS.has(key) && raw.length > 0) {
      result[key] = raw.length <= 6 ? '••••••' : `${raw.slice(0, 3)}••••${raw.slice(-3)}`;
    } else {
      result[key] = raw;
    }
  }
  if (!result.GOOGLE_CALENDAR_ID) result.GOOGLE_CALENDAR_ID = 'primary';
  if (!result.SMTP_HOST) result.SMTP_HOST = 'smtp.gmail.com';
  if (!result.SMTP_PORT) result.SMTP_PORT = '587';
  if (!result.SMTP_SECURE) result.SMTP_SECURE = 'false';
  if (!result.SMTP_USER) result.SMTP_USER = 'thkim73@gmail.com';
  if (!result.MAIL_TO) result.MAIL_TO = 'thkim73@gmail.com';
  if (!result.MAIL_FROM_NAME) result.MAIL_FROM_NAME = 'TellMeFinanceInfomation';
  if (!result.KIS_ENV) result.KIS_ENV = 'prod';
  if (!result.AUTO_SYNC_CRON) result.AUTO_SYNC_CRON = '0 7 * * 1-5';
  if (!result.AUTO_EMAIL_CRON) result.AUTO_EMAIL_CRON = '30 7 * * 1-5';
  if (!result.AUTO_EMAIL_ENABLED) result.AUTO_EMAIL_ENABLED = 'false';
  return result;
}

export async function getIntegrationStatus(): Promise<IntegrationStatus> {
  const [stored, savedDiagnostics, activeSources] = await Promise.all([
    getAllStoredSettings(),
    getStoredSourceDiagnostics(),
    getActiveRealSources(),
  ]);

  const valOf = (k: string) => (stored[k]?.trim() || process.env[k]?.trim() || '');
  const googleTokens = stored.GOOGLE_OAUTH_TOKENS?.trim();

  const sources: SourceDiagnostic[] = SOURCE_DEFINITIONS.map((def) => {
    const { configured, origin } = resolveKeyOrigin(def.keyEnvNames, stored);
    const saved = savedDiagnostics[def.id];

    if (def.requiresKey && !configured) {
      return {
        ...def,
        keyConfigured: false,
        keyOrigin: 'none',
        state: 'missing_key',
        message: `${def.keyEnvNames.join(', ')} 미등록 — [설정]에 API 키를 입력해야 ${def.provides}이(가) 표시됩니다.`,
        checkedAt: saved?.checkedAt ?? null,
      };
    }

    if (saved && (saved.state === 'ok' || saved.state === 'error')) {
      return {
        ...def,
        keyConfigured: configured,
        keyOrigin: origin,
        state: saved.state,
        message: saved.message,
        eventsCount: saved.eventsCount,
        metricsCount: saved.metricsCount,
        checkedAt: saved.checkedAt,
      };
    }

    if (activeSources.has(def.id)) {
      return {
        ...def,
        keyConfigured: configured,
        keyOrigin: origin,
        state: 'ok',
        message: '기존 수집 데이터가 저장되어 있습니다. ([데이터 동기화]로 최신 갱신 가능)',
        checkedAt: null,
      };
    }

    return {
      ...def,
      keyConfigured: configured,
      keyOrigin: origin,
      state: 'pending',
      message: def.requiresKey
        ? `API 키 등록됨(${origin === 'db' ? '웹 설정 DB' : '서버 환경변수'}) — [데이터 동기화]를 눌러 데이터를 불러오세요.`
        : '[데이터 동기화]를 눌러 데이터를 불러오세요.',
      checkedAt: null,
    };
  });

  return {
    fmp: Boolean(valOf('FMP_API_KEY')),
    fred: Boolean(valOf('FRED_API_KEY')),
    ecos: Boolean(valOf('ECOS_API_KEY')),
    kis: Boolean(valOf('KIS_APP_KEY') && valOf('KIS_APP_SECRET')),
    dataGoKr: Boolean(valOf('DATA_GO_KR_API_KEY')),
    googleCalendarConfigured: Boolean(valOf('GOOGLE_CLIENT_ID') && valOf('GOOGLE_CLIENT_SECRET')),
    googleCalendarConnected: Boolean(googleTokens),
    smtpConfigured: Boolean(valOf('SMTP_HOST') && valOf('SMTP_USER') && valOf('SMTP_PASS')),
    dbMode: getDbMode(),
    authEnabled: Boolean(process.env.APP_PASSWORD?.trim()),
    sources,
  };
}
