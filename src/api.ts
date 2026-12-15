import type {
  EmailLog,
  FetchLog,
  FinanceEvent,
  IntegrationStatus,
  MarketMetricSnapshot,
  SettingsPayload,
} from '../shared/types';

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `요청 실패 (HTTP ${res.status})`);
  }
  return data as T;
}

export const api = {
  getAuthStatus() {
    return apiFetch<{ enabled: boolean; authenticated: boolean }>('/api/auth/status');
  },

  login(password: string) {
    return apiFetch<{ ok: boolean; enabled: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  },

  logout() {
    return apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },
  getEvents(params: {
    startDate?: string;
    endDate?: string;
    categories?: string[];
    countries?: string[];
    includeUnscheduled?: boolean;
    onlyUnscheduled?: boolean;
    search?: string;
  }) {
    const qs = new URLSearchParams();
    if (params.startDate) qs.set('startDate', params.startDate);
    if (params.endDate) qs.set('endDate', params.endDate);
    if (params.categories?.length) qs.set('categories', params.categories.join(','));
    if (params.countries?.length) qs.set('countries', params.countries.join(','));
    if (params.includeUnscheduled) qs.set('includeUnscheduled', 'true');
    if (params.onlyUnscheduled) qs.set('onlyUnscheduled', 'true');
    if (params.search) qs.set('search', params.search);
    return apiFetch<{ events: FinanceEvent[] }>(`/api/events?${qs.toString()}`);
  },

  createEvent(payload: Partial<FinanceEvent>) {
    return apiFetch<{ ok: boolean; id: string }>('/api/events', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteEvent(id: string) {
    return apiFetch<{ ok: boolean }>(`/api/events/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  getLatestMetrics() {
    return apiFetch<{ snapshots: MarketMetricSnapshot[] }>('/api/metrics/latest');
  },

  getMetricHistory(params: { metricKey?: string; asOfDate?: string }) {
    const qs = new URLSearchParams();
    if (params.metricKey) qs.set('metricKey', params.metricKey);
    if (params.asOfDate) qs.set('asOfDate', params.asOfDate);
    return apiFetch<{
      dates: string[];
      history?: MarketMetricSnapshot[];
      asOfDate?: string;
      snapshots?: MarketMetricSnapshot[];
    }>(`/api/metrics/history?${qs.toString()}`);
  },

  syncAll() {
    return apiFetch<{
      status: string;
      sourcesRun: string[];
      eventsUpserted: number;
      metricsRecorded: number;
      summary: string;
      errors: string[];
    }>('/api/sync', { method: 'POST' });
  },

  clearSamples() {
    return apiFetch<{ ok: boolean; deletedEvents: number; deletedSnapshots: number }>(
      '/api/sample/clear',
      { method: 'POST' }
    );
  },

  getFetchLogs() {
    return apiFetch<{ logs: FetchLog[] }>('/api/logs/fetch');
  },

  getEmailLogs() {
    return apiFetch<{ logs: EmailLog[] }>('/api/logs/email');
  },

  getSettings() {
    return apiFetch<{ settings: Record<string, string>; status: IntegrationStatus }>('/api/settings');
  },

  saveSettings(payload: SettingsPayload) {
    return apiFetch<{ ok: boolean; settings: Record<string, string>; status: IntegrationStatus }>(
      '/api/settings',
      { method: 'PUT', body: JSON.stringify(payload) }
    );
  },

  getGoogleAuthUrl() {
    return apiFetch<{ url: string }>('/api/google/auth-url');
  },

  disconnectGoogle() {
    return apiFetch<{ ok: boolean; status: IntegrationStatus }>('/api/google/disconnect', {
      method: 'POST',
    });
  },

  syncToGoogle(payload: { startDate?: string; endDate?: string; categories?: string[] }) {
    return apiFetch<{ synced: number; failed: number; errors: string[] }>('/api/google/sync', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  previewEmail(payload: { startDate: string; endDate: string; rangeLabel: string }) {
    return apiFetch<{ subject: string; html: string; eventCount: number; unscheduledCount: number }>(
      '/api/email/preview',
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  sendEmail(payload: {
    recipient: string;
    startDate: string;
    endDate: string;
    rangeLabel: string;
  }) {
    return apiFetch<{ ok: boolean; recipient: string; subject: string; error?: string }>(
      '/api/email/send',
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },
};

export function buildGoogleQuickAddUrl(ev: FinanceEvent): string {
  const base = 'https://calendar.google.com/calendar/render';
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: ev.title,
    details: [
      ev.description || '',
      ev.previousValue ? `이전치: ${ev.previousValue}` : '',
      ev.forecastValue ? `예상치: ${ev.forecastValue}` : '',
      ev.actualValue ? `실제치: ${ev.actualValue}` : '',
      'TellMeFinanceInfomation에서 추가됨',
    ]
      .filter(Boolean)
      .join('\n'),
  });

  if (ev.eventDate) {
    const compact = ev.eventDate.replace(/-/g, '');
    if (ev.isAllDay || !ev.eventTime) {
      const [y, m, d] = (ev.endDate || ev.eventDate).split('-').map(Number);
      const next = new Date(y, m - 1, d + 1);
      const nextCompact = `${next.getFullYear()}${String(next.getMonth() + 1).padStart(2, '0')}${String(next.getDate()).padStart(2, '0')}`;
      params.set('dates', `${compact}/${nextCompact}`);
    } else {
      const start = new Date(`${ev.eventDate}T${ev.eventTime}:00+09:00`);
      const end = new Date(start.getTime() + 60 * 60 * 1000);
      const fmt = (dt: Date) => dt.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
      params.set('dates', `${fmt(start)}/${fmt(end)}`);
    }
  }
  return `${base}?${params.toString()}`;
}
