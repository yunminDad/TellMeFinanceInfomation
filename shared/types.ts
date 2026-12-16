export type EventCategory =
  | 'economic'
  | 'derivatives'
  | 'dividend'
  | 'ipo'
  | 'capital_increase'
  | 'corporate_action'
  | 'holiday';

export type CountryCode = 'KR' | 'US' | 'JP' | 'CN' | 'EU' | 'GLOBAL';

export type ImportanceLevel = 'high' | 'medium' | 'low';

export type DataSource =
  | 'calculated'
  | 'fmp'
  | 'fred'
  | 'ecos'
  | 'kis'
  | 'data_go_kr'
  | 'frankfurter'
  | 'manual'
  | 'sample';

export interface FinanceEvent {
  id: string;
  category: EventCategory;
  subCategory: string;
  country: CountryCode;
  title: string;
  eventDate: string | null; // YYYY-MM-DD (null이면 달력 아래 미확정 일정 영역에 표시)
  eventTime: string | null; // HH:mm (KST)
  endDate?: string | null; // YYYY-MM-DD (청약 기간 등)
  isAllDay: boolean;
  importance: ImportanceLevel;
  ticker?: string | null;
  companyName?: string | null;
  previousValue?: string | null;
  forecastValue?: string | null;
  actualValue?: string | null;
  unit?: string | null;
  description?: string | null;
  source: DataSource;
  isSample: boolean;
  googleEventId?: string | null;
  fetchedAt: string;
  updatedAt: string;
}

export type MetricType = 'interest_rate' | 'fx_rate' | 'macro_latest';

export interface MarketMetricSnapshot {
  id?: number;
  metricType: MetricType;
  metricKey: string;
  label: string;
  country: CountryCode;
  value: number;
  unit: string;
  changeValue: number | null;
  changePercent: number | null;
  asOfDate: string; // YYYY-MM-DD
  source: DataSource;
  isSample: boolean;
  recordedAt: string; // ISO timestamp
}

export interface FetchLog {
  id: number;
  startedAt: string;
  finishedAt: string;
  status: 'success' | 'partial' | 'error';
  sourcesRun: string[];
  eventsUpserted: number;
  metricsRecorded: number;
  summary: string;
  errors: string[];
}

export interface EmailLog {
  id: number;
  sentAt: string;
  recipient: string;
  subject: string;
  rangeLabel: string;
  eventCount: number;
  status: 'sent' | 'failed';
  errorMessage?: string | null;
}

export type SourceHealthState = 'ok' | 'missing_key' | 'error' | 'pending';

export type DiagnosticSourceId =
  | 'calculated'
  | 'frankfurter'
  | 'fred'
  | 'ecos'
  | 'fmp'
  | 'kis'
  | 'data_go_kr';

export interface SourceDiagnostic {
  id: DiagnosticSourceId;
  label: string;
  shortLabel: string;
  provides: string;
  requiresKey: boolean;
  keyEnvNames: string[];
  keyConfigured: boolean;
  keyOrigin: 'db' | 'env' | 'none';
  state: SourceHealthState;
  message: string;
  eventsCount?: number;
  metricsCount?: number;
  checkedAt?: string | null;
}

export interface IntegrationStatus {
  fmp: boolean;
  fred: boolean;
  ecos: boolean;
  kis: boolean;
  dataGoKr: boolean;
  googleCalendarConfigured: boolean;
  googleCalendarConnected: boolean;
  smtpConfigured: boolean;
  dbMode?: 'turso' | 'local';
  authEnabled?: boolean;
  sources?: SourceDiagnostic[];
}

export interface SettingsPayload {
  FMP_API_KEY?: string;
  FRED_API_KEY?: string;
  ECOS_API_KEY?: string;
  KIS_APP_KEY?: string;
  KIS_APP_SECRET?: string;
  KIS_ENV?: 'prod' | 'mock';
  DATA_GO_KR_API_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_CALENDAR_ID?: string;
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_SECURE?: string;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  MAIL_TO?: string;
  MAIL_FROM_NAME?: string;
  AUTO_SYNC_CRON?: string;
  AUTO_EMAIL_CRON?: string;
  AUTO_EMAIL_ENABLED?: string;
}

export const CATEGORY_META: Record<
  EventCategory,
  { label: string; shortLabel: string; color: string; bg: string; border: string }
> = {
  economic: {
    label: '경제지표 발표',
    shortLabel: '경제지표',
    color: '#1d4ed8',
    bg: '#eff6ff',
    border: '#bfdbfe',
  },
  derivatives: {
    label: '선물·옵션 만기',
    shortLabel: '선물옵션',
    color: '#b91c1c',
    bg: '#fef2f2',
    border: '#fecaca',
  },
  dividend: {
    label: '배당 일정',
    shortLabel: '배당',
    color: '#047857',
    bg: '#ecfdf5',
    border: '#a7f3d0',
  },
  ipo: {
    label: '공모주·상장',
    shortLabel: '공모주',
    color: '#7c3aed',
    bg: '#f5f3ff',
    border: '#ddd6fe',
  },
  capital_increase: {
    label: '유·무상증자',
    shortLabel: '증자',
    color: '#b45309',
    bg: '#fffbeb',
    border: '#fde68a',
  },
  corporate_action: {
    label: '합병·분할·액면·감자',
    shortLabel: '기업권리',
    color: '#0f766e',
    bg: '#f0fdfa',
    border: '#99f6e4',
  },
  holiday: {
    label: '증시 휴장일',
    shortLabel: '휴장일',
    color: '#475569',
    bg: '#f1f5f9',
    border: '#cbd5e1',
  },
};

export const COUNTRY_META: Record<CountryCode, { label: string; flag: string }> = {
  KR: { label: '한국', flag: '🇰🇷' },
  US: { label: '미국', flag: '🇺🇸' },
  JP: { label: '일본', flag: '🇯🇵' },
  CN: { label: '중국', flag: '🇨🇳' },
  EU: { label: '유럽', flag: '🇪🇺' },
  GLOBAL: { label: '글로벌', flag: '🌐' },
};
