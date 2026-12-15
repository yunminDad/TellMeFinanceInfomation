import dotenv from 'dotenv';
import { getAllStoredSettings, getDbMode, getSetting, setSetting } from './db.ts';
import type { IntegrationStatus, SettingsPayload } from '../shared/types.ts';

dotenv.config();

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
  const dbVal = await getSetting(key);
  if (dbVal !== undefined && dbVal !== '') return dbVal;
  const envVal = process.env[key];
  if (envVal !== undefined && envVal !== '') return envVal;
  return fallback;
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
  for (const key of MANAGED_KEYS) {
    const val = payload[key];
    if (val === undefined) continue;
    // 마스킹된 값(••••)이 그대로 돌아온 경우 기존 시크릿 유지
    if (SECRET_KEYS.has(key) && val.includes('••••')) continue;
    await setSetting(key, val.trim());
  }
}

export async function getSanitizedSettings(): Promise<Record<string, string>> {
  const stored = await getAllStoredSettings();
  const result: Record<string, string> = {};
  for (const key of MANAGED_KEYS) {
    const raw = stored[key] ?? process.env[key] ?? '';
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
  const googleTokens = await getSetting('GOOGLE_OAUTH_TOKENS');
  return {
    fmp: Boolean(await getConfigValue('FMP_API_KEY')),
    fred: Boolean(await getConfigValue('FRED_API_KEY')),
    ecos: Boolean(await getConfigValue('ECOS_API_KEY')),
    kis: Boolean((await getConfigValue('KIS_APP_KEY')) && (await getConfigValue('KIS_APP_SECRET'))),
    dataGoKr: Boolean(await getConfigValue('DATA_GO_KR_API_KEY')),
    googleCalendarConfigured: Boolean(
      (await getConfigValue('GOOGLE_CLIENT_ID')) && (await getConfigValue('GOOGLE_CLIENT_SECRET'))
    ),
    googleCalendarConnected: Boolean(googleTokens),
    smtpConfigured: Boolean(
      (await getConfigValue('SMTP_HOST')) &&
        (await getConfigValue('SMTP_USER')) &&
        (await getConfigValue('SMTP_PASS'))
    ),
    dbMode: getDbMode(),
    authEnabled: Boolean(process.env.APP_PASSWORD?.trim()),
  };
}
