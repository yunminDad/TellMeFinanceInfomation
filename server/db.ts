import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CountryCode,
  DataSource,
  EmailLog,
  EventCategory,
  FetchLog,
  FinanceEvent,
  ImportanceLevel,
  MarketMetricSnapshot,
  MetricType,
} from '../shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'finance.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    sub_category TEXT NOT NULL,
    country TEXT NOT NULL,
    title TEXT NOT NULL,
    event_date TEXT,
    event_time TEXT,
    end_date TEXT,
    is_all_day INTEGER NOT NULL DEFAULT 0,
    importance TEXT NOT NULL DEFAULT 'medium',
    ticker TEXT,
    company_name TEXT,
    previous_value TEXT,
    forecast_value TEXT,
    actual_value TEXT,
    unit TEXT,
    description TEXT,
    source TEXT NOT NULL,
    is_sample INTEGER NOT NULL DEFAULT 0,
    google_event_id TEXT,
    fetched_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_events_date ON events(event_date);
  CREATE INDEX IF NOT EXISTS idx_events_category ON events(category);
  CREATE INDEX IF NOT EXISTS idx_events_country ON events(country);

  CREATE TABLE IF NOT EXISTS market_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    metric_type TEXT NOT NULL,
    metric_key TEXT NOT NULL,
    label TEXT NOT NULL,
    country TEXT NOT NULL,
    value REAL NOT NULL,
    unit TEXT NOT NULL,
    change_value REAL,
    change_percent REAL,
    as_of_date TEXT NOT NULL,
    source TEXT NOT NULL,
    is_sample INTEGER NOT NULL DEFAULT 0,
    recorded_at TEXT NOT NULL,
    UNIQUE(metric_key, as_of_date, source)
  );

  CREATE INDEX IF NOT EXISTS idx_snapshots_key_date ON market_snapshots(metric_key, as_of_date DESC);

  CREATE TABLE IF NOT EXISTS fetch_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT NOT NULL,
    finished_at TEXT NOT NULL,
    status TEXT NOT NULL,
    sources_run TEXT NOT NULL,
    events_upserted INTEGER NOT NULL DEFAULT 0,
    metrics_recorded INTEGER NOT NULL DEFAULT 0,
    summary TEXT NOT NULL,
    errors TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS email_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sent_at TEXT NOT NULL,
    recipient TEXT NOT NULL,
    subject TEXT NOT NULL,
    range_label TEXT NOT NULL,
    event_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    error_message TEXT
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

function mapEventRow(row: Record<string, unknown>): FinanceEvent {
  return {
    id: String(row.id),
    category: row.category as EventCategory,
    subCategory: String(row.sub_category),
    country: row.country as CountryCode,
    title: String(row.title),
    eventDate: row.event_date ? String(row.event_date) : null,
    eventTime: row.event_time ? String(row.event_time) : null,
    endDate: row.end_date ? String(row.end_date) : null,
    isAllDay: Boolean(row.is_all_day),
    importance: row.importance as ImportanceLevel,
    ticker: row.ticker ? String(row.ticker) : null,
    companyName: row.company_name ? String(row.company_name) : null,
    previousValue: row.previous_value ? String(row.previous_value) : null,
    forecastValue: row.forecast_value ? String(row.forecast_value) : null,
    actualValue: row.actual_value ? String(row.actual_value) : null,
    unit: row.unit ? String(row.unit) : null,
    description: row.description ? String(row.description) : null,
    source: row.source as DataSource,
    isSample: Boolean(row.is_sample),
    googleEventId: row.google_event_id ? String(row.google_event_id) : null,
    fetchedAt: String(row.fetched_at),
    updatedAt: String(row.updated_at),
  };
}

function mapSnapshotRow(row: Record<string, unknown>): MarketMetricSnapshot {
  return {
    id: Number(row.id),
    metricType: row.metric_type as MetricType,
    metricKey: String(row.metric_key),
    label: String(row.label),
    country: row.country as CountryCode,
    value: Number(row.value),
    unit: String(row.unit),
    changeValue: row.change_value === null || row.change_value === undefined ? null : Number(row.change_value),
    changePercent:
      row.change_percent === null || row.change_percent === undefined ? null : Number(row.change_percent),
    asOfDate: String(row.as_of_date),
    source: row.source as DataSource,
    isSample: Boolean(row.is_sample),
    recordedAt: String(row.recorded_at),
  };
}

export function upsertEvents(events: Omit<FinanceEvent, 'fetchedAt' | 'updatedAt'>[]): number {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO events (
      id, category, sub_category, country, title, event_date, event_time, end_date,
      is_all_day, importance, ticker, company_name, previous_value, forecast_value,
      actual_value, unit, description, source, is_sample, google_event_id, fetched_at, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    )
    ON CONFLICT(id) DO UPDATE SET
      category = excluded.category,
      sub_category = excluded.sub_category,
      country = excluded.country,
      title = excluded.title,
      event_date = excluded.event_date,
      event_time = excluded.event_time,
      end_date = excluded.end_date,
      is_all_day = excluded.is_all_day,
      importance = excluded.importance,
      ticker = excluded.ticker,
      company_name = excluded.company_name,
      previous_value = COALESCE(excluded.previous_value, events.previous_value),
      forecast_value = COALESCE(excluded.forecast_value, events.forecast_value),
      actual_value = COALESCE(excluded.actual_value, events.actual_value),
      unit = COALESCE(excluded.unit, events.unit),
      description = excluded.description,
      source = excluded.source,
      is_sample = excluded.is_sample,
      google_event_id = COALESCE(excluded.google_event_id, events.google_event_id),
      updated_at = excluded.updated_at
  `);

  let count = 0;
  for (const ev of events) {
    stmt.run(
      ev.id,
      ev.category,
      ev.subCategory,
      ev.country,
      ev.title,
      ev.eventDate ?? null,
      ev.eventTime ?? null,
      ev.endDate ?? null,
      ev.isAllDay ? 1 : 0,
      ev.importance,
      ev.ticker ?? null,
      ev.companyName ?? null,
      ev.previousValue ?? null,
      ev.forecastValue ?? null,
      ev.actualValue ?? null,
      ev.unit ?? null,
      ev.description ?? null,
      ev.source,
      ev.isSample ? 1 : 0,
      ev.googleEventId ?? null,
      now,
      now
    );
    count++;
  }
  return count;
}

export function deleteSampleEventsByCategories(categories: EventCategory[]): void {
  if (categories.length === 0) return;
  const placeholders = categories.map(() => '?').join(', ');
  db.prepare(`DELETE FROM events WHERE is_sample = 1 AND category IN (${placeholders})`).run(...categories);
}

export function deleteSampleEventsByCountryAndCategory(country: CountryCode, category: EventCategory): void {
  db.prepare(`DELETE FROM events WHERE is_sample = 1 AND country = ? AND category = ?`).run(
    country,
    category
  );
}

export function deleteSampleSnapshotsByKeys(metricKeys: string[]): void {
  if (metricKeys.length === 0) return;
  const placeholders = metricKeys.map(() => '?').join(', ');
  db.prepare(`DELETE FROM market_snapshots WHERE is_sample = 1 AND metric_key IN (${placeholders})`).run(
    ...metricKeys
  );
}

export function deleteAllSampleData(): { deletedEvents: number; deletedSnapshots: number } {
  const evRes = db.prepare('DELETE FROM events WHERE is_sample = 1').run();
  const snapRes = db.prepare('DELETE FROM market_snapshots WHERE is_sample = 1').run();
  return {
    deletedEvents: Number(evRes.changes),
    deletedSnapshots: Number(snapRes.changes),
  };
}

/**
 * 동일 출처(source)의 특정 기간 데이터를 갱신할 때,
 * 이번 응답에서 사라졌거나 날짜가 변경된 기존(구) 레코드를 자동 정리한 뒤 최신 데이터로 업서트합니다.
 */
export function replaceSourceEventsInRange(
  source: DataSource,
  startDate: string,
  endDate: string,
  freshEvents: Omit<FinanceEvent, 'fetchedAt' | 'updatedAt'>[]
): number {
  const freshIds = new Set(freshEvents.map((e) => e.id));
  const existingRows = db
    .prepare('SELECT id FROM events WHERE source = ? AND event_date >= ? AND event_date <= ?')
    .all(source, startDate, endDate) as { id: string }[];

  const delStmt = db.prepare('DELETE FROM events WHERE id = ?');
  for (const row of existingRows) {
    if (!freshIds.has(row.id)) {
      delStmt.run(row.id);
    }
  }
  return upsertEvents(freshEvents);
}

export function deleteEventById(id: string): boolean {
  const result = db.prepare('DELETE FROM events WHERE id = ?').run(id);
  return Number(result.changes) > 0;
}

export function setEventGoogleId(eventId: string, googleEventId: string): void {
  db.prepare('UPDATE events SET google_event_id = ?, updated_at = ? WHERE id = ?').run(
    googleEventId,
    new Date().toISOString(),
    eventId
  );
}

export function queryEvents(filters: {
  startDate?: string;
  endDate?: string;
  categories?: string[];
  countries?: string[];
  includeUnscheduled?: boolean;
  onlyUnscheduled?: boolean;
  search?: string;
}): FinanceEvent[] {
  const clauses: string[] = [];
  const params: (string | number)[] = [];

  if (filters.onlyUnscheduled) {
    clauses.push('event_date IS NULL');
  } else if (filters.startDate && filters.endDate) {
    if (filters.includeUnscheduled) {
      clauses.push('(event_date IS NULL OR (event_date >= ? AND event_date <= ?))');
    } else {
      clauses.push('event_date >= ? AND event_date <= ?');
    }
    params.push(filters.startDate, filters.endDate);
  }

  if (filters.categories && filters.categories.length > 0) {
    clauses.push(`category IN (${filters.categories.map(() => '?').join(', ')})`);
    params.push(...filters.categories);
  }

  if (filters.countries && filters.countries.length > 0) {
    clauses.push(`country IN (${filters.countries.map(() => '?').join(', ')})`);
    params.push(...filters.countries);
  }

  if (filters.search && filters.search.trim()) {
    clauses.push('(title LIKE ? OR company_name LIKE ? OR description LIKE ? OR ticker LIKE ?)');
    const q = `%${filters.search.trim()}%`;
    params.push(q, q, q, q);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT * FROM events ${where} ORDER BY event_date IS NULL ASC, event_date ASC, COALESCE(event_time, '99:99') ASC, title ASC`
    )
    .all(...params) as Record<string, unknown>[];

  return rows.map(mapEventRow);
}

export function getEventById(id: string): FinanceEvent | null {
  const row = db.prepare('SELECT * FROM events WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapEventRow(row) : null;
}

export function upsertMarketSnapshots(snapshots: Omit<MarketMetricSnapshot, 'id' | 'recordedAt'>[]): number {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO market_snapshots (
      metric_type, metric_key, label, country, value, unit,
      change_value, change_percent, as_of_date, source, is_sample, recorded_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(metric_key, as_of_date, source) DO UPDATE SET
      label = excluded.label,
      value = excluded.value,
      unit = excluded.unit,
      change_value = excluded.change_value,
      change_percent = excluded.change_percent,
      is_sample = excluded.is_sample,
      recorded_at = excluded.recorded_at
  `);

  let count = 0;
  for (const s of snapshots) {
    stmt.run(
      s.metricType,
      s.metricKey,
      s.label,
      s.country,
      s.value,
      s.unit,
      s.changeValue ?? null,
      s.changePercent ?? null,
      s.asOfDate,
      s.source,
      s.isSample ? 1 : 0,
      now
    );
    count++;
  }
  return count;
}

export function getLatestMarketSnapshots(): MarketMetricSnapshot[] {
  const rows = db
    .prepare(`
      SELECT ms.*
      FROM market_snapshots ms
      INNER JOIN (
        SELECT metric_key,
               MAX(CASE WHEN is_sample = 0 THEN 1 ELSE 0 END) AS has_real
        FROM market_snapshots
        GROUP BY metric_key
      ) pref ON ms.metric_key = pref.metric_key
        AND (pref.has_real = 0 OR ms.is_sample = 0)
      ORDER BY ms.as_of_date DESC, ms.recorded_at DESC
    `)
    .all() as Record<string, unknown>[];

  const seen = new Set<string>();
  const latest: MarketMetricSnapshot[] = [];
  for (const row of rows) {
    const key = String(row.metric_key);
    if (!seen.has(key)) {
      seen.add(key);
      latest.push(mapSnapshotRow(row));
    }
  }
  return latest;
}

export function getMarketSnapshotHistory(metricKey?: string, limit = 180): MarketMetricSnapshot[] {
  if (metricKey) {
    const rows = db
      .prepare(
        `SELECT * FROM market_snapshots WHERE metric_key = ? ORDER BY as_of_date DESC, is_sample ASC, recorded_at DESC LIMIT ?`
      )
      .all(metricKey, limit) as Record<string, unknown>[];
    return rows.map(mapSnapshotRow);
  }
  const rows = db
    .prepare(`SELECT * FROM market_snapshots ORDER BY as_of_date DESC, recorded_at DESC LIMIT ?`)
    .all(limit) as Record<string, unknown>[];
  return rows.map(mapSnapshotRow);
}

export function getDistinctSnapshotDates(): string[] {
  const rows = db
    .prepare(`SELECT DISTINCT as_of_date FROM market_snapshots ORDER BY as_of_date DESC LIMIT 90`)
    .all() as { as_of_date: string }[];
  return rows.map((r) => r.as_of_date);
}

export function getSnapshotsByDate(asOfDate: string): MarketMetricSnapshot[] {
  const rows = db
    .prepare(
      `SELECT * FROM market_snapshots WHERE as_of_date = ? ORDER BY metric_type ASC, country ASC, is_sample ASC`
    )
    .all(asOfDate) as Record<string, unknown>[];
  return rows.map(mapSnapshotRow);
}

export function insertFetchLog(log: Omit<FetchLog, 'id'>): number {
  const res = db
    .prepare(
      `INSERT INTO fetch_logs (started_at, finished_at, status, sources_run, events_upserted, metrics_recorded, summary, errors)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      log.startedAt,
      log.finishedAt,
      log.status,
      JSON.stringify(log.sourcesRun),
      log.eventsUpserted,
      log.metricsRecorded,
      log.summary,
      JSON.stringify(log.errors)
    );
  return Number(res.lastInsertRowid);
}

export function getFetchLogs(limit = 30): FetchLog[] {
  const rows = db
    .prepare(`SELECT * FROM fetch_logs ORDER BY id DESC LIMIT ?`)
    .all(limit) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    startedAt: String(r.started_at),
    finishedAt: String(r.finished_at),
    status: r.status as FetchLog['status'],
    sourcesRun: JSON.parse(String(r.sources_run)) as string[],
    eventsUpserted: Number(r.events_upserted),
    metricsRecorded: Number(r.metrics_recorded),
    summary: String(r.summary),
    errors: JSON.parse(String(r.errors)) as string[],
  }));
}

export function insertEmailLog(log: Omit<EmailLog, 'id'>): number {
  const res = db
    .prepare(
      `INSERT INTO email_logs (sent_at, recipient, subject, range_label, event_count, status, error_message)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      log.sentAt,
      log.recipient,
      log.subject,
      log.rangeLabel,
      log.eventCount,
      log.status,
      log.errorMessage ?? null
    );
  return Number(res.lastInsertRowid);
}

export function getEmailLogs(limit = 30): EmailLog[] {
  const rows = db
    .prepare(`SELECT * FROM email_logs ORDER BY id DESC LIMIT ?`)
    .all(limit) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    sentAt: String(r.sent_at),
    recipient: String(r.recipient),
    subject: String(r.subject),
    rangeLabel: String(r.range_label),
    eventCount: Number(r.event_count),
    status: r.status as EmailLog['status'],
    errorMessage: r.error_message ? String(r.error_message) : null,
  }));
}

export function getSetting(key: string): string | undefined {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value;
}

export function setSetting(key: string, value: string): void {
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, value, new Date().toISOString());
}

export function getAllStoredSettings(): Record<string, string> {
  const rows = db.prepare('SELECT key, value FROM app_settings').all() as { key: string; value: string }[];
  const map: Record<string, string> = {};
  for (const r of rows) {
    map[r.key] = r.value;
  }
  return map;
}
