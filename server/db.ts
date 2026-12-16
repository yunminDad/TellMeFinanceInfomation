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

type SqlParam = string | number | null;
type SqlRow = Record<string, unknown>;

interface ExecResult {
  rows: SqlRow[];
  affectedRows: number;
  lastInsertRowid: number;
}

interface SqlStatement {
  sql: string;
  params?: SqlParam[];
}

// ============================================================
// Dual Storage Driver:
//   - Cloud (Render): Turso HTTP Pipeline API (TURSO_DATABASE_URL + TURSO_AUTH_TOKEN)
//   - Local PC: Built-in node:sqlite (data/finance.db)
// ============================================================

type LocalDatabase = {
  exec(sql: string): void;
  prepare(sql: string): {
    all(...params: SqlParam[]): SqlRow[];
    get(...params: SqlParam[]): SqlRow | undefined;
    run(...params: SqlParam[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  };
};

let localDb: LocalDatabase | null = null;
let initialized = false;

export function getDbMode(): 'turso' | 'local' {
  return process.env.TURSO_DATABASE_URL?.trim() ? 'turso' : 'local';
}

function getTursoEndpoint(): { url: string; token: string } {
  const raw = (process.env.TURSO_DATABASE_URL ?? '').trim();
  const token = (process.env.TURSO_AUTH_TOKEN ?? '').trim();
  if (!raw || !token) {
    throw new Error('TURSO_DATABASE_URL 및 TURSO_AUTH_TOKEN 환경 변수가 모두 필요합니다.');
  }
  const httpBase = raw.replace(/^libsql:\/\//i, 'https://').replace(/\/+$/, '');
  return { url: `${httpBase}/v2/pipeline`, token };
}

function encodeTursoArg(v: SqlParam) {
  if (v === null || v === undefined) return { type: 'null' };
  if (typeof v === 'number') {
    if (Number.isInteger(v)) return { type: 'integer', value: String(v) };
    if (Number.isFinite(v)) return { type: 'float', value: v };
    return { type: 'null' };
  }
  return { type: 'text', value: String(v) };
}

function decodeTursoCell(cell: { type: string; value?: string | number | null }): unknown {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer' || cell.type === 'float') return Number(cell.value);
  return cell.value ?? null;
}

async function runTursoBatch(statements: SqlStatement[]): Promise<ExecResult[]> {
  if (statements.length === 0) return [];
  const { url, token } = getTursoEndpoint();

  const requests = [
    ...statements.map((st) => ({
      type: 'execute',
      stmt: {
        sql: st.sql,
        args: (st.params ?? []).map(encodeTursoArg),
      },
    })),
    { type: 'close' },
  ];

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ requests }),
    signal: AbortSignal.timeout(20000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Turso DB HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  const json = (await res.json()) as {
    results: Array<{
      type: 'ok' | 'error';
      error?: { message?: string };
      response?: {
        type: string;
        result?: {
          cols?: Array<{ name: string }>;
          rows?: Array<Array<{ type: string; value?: string | number | null }>>;
          affected_row_count?: number;
          last_insert_rowid?: string | number | null;
        };
      };
    }>;
  };

  const outputs: ExecResult[] = [];
  for (let i = 0; i < statements.length; i++) {
    const entry = json.results[i];
    if (!entry || entry.type === 'error') {
      throw new Error(`Turso SQL 오류: ${entry?.error?.message ?? '알 수 없는 오류'}`);
    }
    const r = entry.response?.result;
    const cols = (r?.cols ?? []).map((c) => c.name);
    const rows: SqlRow[] = (r?.rows ?? []).map((rawRow) => {
      const obj: SqlRow = {};
      for (let c = 0; c < cols.length; c++) {
        obj[cols[c]] = decodeTursoCell(rawRow[c]);
      }
      return obj;
    });
    outputs.push({
      rows,
      affectedRows: Number(r?.affected_row_count ?? 0),
      lastInsertRowid: r?.last_insert_rowid ? Number(r.last_insert_rowid) : 0,
    });
  }
  return outputs;
}

async function ensureLocalDb(): Promise<LocalDatabase> {
  if (localDb) return localDb;
  const DATA_DIR = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const dbPath = path.join(DATA_DIR, 'finance.db');
  const { DatabaseSync } = await import('node:sqlite');
  const instance = new DatabaseSync(dbPath) as unknown as LocalDatabase;
  instance.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  localDb = instance;
  return localDb;
}

async function queryAll(sql: string, params: SqlParam[] = []): Promise<SqlRow[]> {
  if (getDbMode() === 'turso') {
    const [res] = await runTursoBatch([{ sql, params }]);
    return res.rows;
  }
  const db = await ensureLocalDb();
  return db.prepare(sql).all(...params);
}

async function queryOne(sql: string, params: SqlParam[] = []): Promise<SqlRow | undefined> {
  const rows = await queryAll(sql, params);
  return rows[0];
}

async function executeOne(sql: string, params: SqlParam[] = []): Promise<ExecResult> {
  if (getDbMode() === 'turso') {
    const [res] = await runTursoBatch([{ sql, params }]);
    return res;
  }
  const db = await ensureLocalDb();
  const res = db.prepare(sql).run(...params);
  return {
    rows: [],
    affectedRows: Number(res.changes),
    lastInsertRowid: Number(res.lastInsertRowid),
  };
}

async function executeBatch(statements: SqlStatement[]): Promise<void> {
  if (statements.length === 0) return;
  if (getDbMode() === 'turso') {
    // 50건 단위로 배치 전송 (Turso 요청 크기 제한 안전)
    const chunkSize = 50;
    for (let i = 0; i < statements.length; i += chunkSize) {
      await runTursoBatch(statements.slice(i, i + chunkSize));
    }
    return;
  }
  const db = await ensureLocalDb();
  db.exec('BEGIN');
  try {
    for (const st of statements) {
      db.prepare(st.sql).run(...(st.params ?? []));
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS events (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_events_date ON events(event_date)`,
  `CREATE INDEX IF NOT EXISTS idx_events_category ON events(category)`,
  `CREATE INDEX IF NOT EXISTS idx_events_country ON events(country)`,
  `CREATE TABLE IF NOT EXISTS market_snapshots (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_snapshots_key_date ON market_snapshots(metric_key, as_of_date DESC)`,
  `CREATE TABLE IF NOT EXISTS fetch_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT NOT NULL,
    finished_at TEXT NOT NULL,
    status TEXT NOT NULL,
    sources_run TEXT NOT NULL,
    events_upserted INTEGER NOT NULL DEFAULT 0,
    metrics_recorded INTEGER NOT NULL DEFAULT 0,
    summary TEXT NOT NULL,
    errors TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS email_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sent_at TEXT NOT NULL,
    recipient TEXT NOT NULL,
    subject TEXT NOT NULL,
    range_label TEXT NOT NULL,
    event_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    error_message TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
];

export async function initDb(): Promise<void> {
  if (initialized) return;
  if (getDbMode() === 'turso') {
    await runTursoBatch(SCHEMA_STATEMENTS.map((sql) => ({ sql })));
    console.log('[TellMeFinanceInfomation] DB 연결 완료: Turso 영구 클라우드 DB');
  } else {
    const db = await ensureLocalDb();
    for (const sql of SCHEMA_STATEMENTS) {
      db.exec(sql);
    }
    console.log('[TellMeFinanceInfomation] DB 연결 완료: 로컬 SQLite (data/finance.db)');
  }
  initialized = true;
}

function mapEventRow(row: SqlRow): FinanceEvent {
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

function mapSnapshotRow(row: SqlRow): MarketMetricSnapshot {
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

const UPSERT_EVENT_SQL = `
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
`;

export async function upsertEvents(
  events: Omit<FinanceEvent, 'fetchedAt' | 'updatedAt'>[]
): Promise<number> {
  if (events.length === 0) return 0;
  const now = new Date().toISOString();
  const statements: SqlStatement[] = events.map((ev) => ({
    sql: UPSERT_EVENT_SQL,
    params: [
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
      now,
    ],
  }));
  await executeBatch(statements);
  return events.length;
}

export async function deleteSampleEventsByCategories(categories: EventCategory[]): Promise<void> {
  if (categories.length === 0) return;
  const placeholders = categories.map(() => '?').join(', ');
  await executeOne(`DELETE FROM events WHERE is_sample = 1 AND category IN (${placeholders})`, categories);
}

export async function deleteSampleEventsByCountryAndCategory(
  country: CountryCode,
  category: EventCategory
): Promise<void> {
  await executeOne(`DELETE FROM events WHERE is_sample = 1 AND country = ? AND category = ?`, [
    country,
    category,
  ]);
}

export async function deleteSampleSnapshotsByKeys(metricKeys: string[]): Promise<void> {
  if (metricKeys.length === 0) return;
  const placeholders = metricKeys.map(() => '?').join(', ');
  await executeOne(
    `DELETE FROM market_snapshots WHERE is_sample = 1 AND metric_key IN (${placeholders})`,
    metricKeys
  );
}

export async function deleteAllSampleData(): Promise<{
  deletedEvents: number;
  deletedSnapshots: number;
}> {
  const evRes = await executeOne('DELETE FROM events WHERE is_sample = 1');
  const snapRes = await executeOne('DELETE FROM market_snapshots WHERE is_sample = 1');
  return {
    deletedEvents: evRes.affectedRows,
    deletedSnapshots: snapRes.affectedRows,
  };
}

export async function replaceSourceEventsInRange(
  source: DataSource,
  startDate: string,
  endDate: string,
  freshEvents: Omit<FinanceEvent, 'fetchedAt' | 'updatedAt'>[]
): Promise<number> {
  const freshIds = new Set(freshEvents.map((e) => e.id));
  const existingRows = await queryAll(
    'SELECT id FROM events WHERE source = ? AND event_date >= ? AND event_date <= ?',
    [source, startDate, endDate]
  );

  const deleteStatements: SqlStatement[] = [];
  for (const row of existingRows) {
    const id = String(row.id);
    if (!freshIds.has(id)) {
      deleteStatements.push({ sql: 'DELETE FROM events WHERE id = ?', params: [id] });
    }
  }
  if (deleteStatements.length > 0) {
    await executeBatch(deleteStatements);
  }
  return upsertEvents(freshEvents);
}

export async function deleteEventById(id: string): Promise<boolean> {
  const result = await executeOne('DELETE FROM events WHERE id = ?', [id]);
  return result.affectedRows > 0;
}

export async function setEventGoogleId(eventId: string, googleEventId: string): Promise<void> {
  await executeOne('UPDATE events SET google_event_id = ?, updated_at = ? WHERE id = ?', [
    googleEventId,
    new Date().toISOString(),
    eventId,
  ]);
}

export async function queryEvents(filters: {
  startDate?: string;
  endDate?: string;
  categories?: string[];
  countries?: string[];
  includeUnscheduled?: boolean;
  onlyUnscheduled?: boolean;
  search?: string;
}): Promise<FinanceEvent[]> {
  const clauses: string[] = [];
  const params: SqlParam[] = [];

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
  const rows = await queryAll(
    `SELECT * FROM events ${where} ORDER BY event_date IS NULL ASC, event_date ASC, COALESCE(event_time, '99:99') ASC, title ASC`,
    params
  );

  return rows.map(mapEventRow);
}

export async function getEventById(id: string): Promise<FinanceEvent | null> {
  const row = await queryOne('SELECT * FROM events WHERE id = ?', [id]);
  return row ? mapEventRow(row) : null;
}

const UPSERT_SNAPSHOT_SQL = `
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
`;

export async function upsertMarketSnapshots(
  snapshots: Omit<MarketMetricSnapshot, 'id' | 'recordedAt'>[]
): Promise<number> {
  if (snapshots.length === 0) return 0;
  const now = new Date().toISOString();
  const statements: SqlStatement[] = snapshots.map((s) => ({
    sql: UPSERT_SNAPSHOT_SQL,
    params: [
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
      now,
    ],
  }));
  await executeBatch(statements);
  return snapshots.length;
}

export async function getLatestMarketSnapshots(): Promise<MarketMetricSnapshot[]> {
  const rows = await queryAll(`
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
  `);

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

export async function getMarketSnapshotHistory(
  metricKey?: string,
  limit = 180
): Promise<MarketMetricSnapshot[]> {
  if (metricKey) {
    const rows = await queryAll(
      `SELECT * FROM market_snapshots WHERE metric_key = ? ORDER BY as_of_date DESC, is_sample ASC, recorded_at DESC LIMIT ?`,
      [metricKey, limit]
    );
    return rows.map(mapSnapshotRow);
  }
  const rows = await queryAll(
    `SELECT * FROM market_snapshots ORDER BY as_of_date DESC, recorded_at DESC LIMIT ?`,
    [limit]
  );
  return rows.map(mapSnapshotRow);
}

export async function getDistinctSnapshotDates(): Promise<string[]> {
  const rows = await queryAll(
    `SELECT DISTINCT as_of_date FROM market_snapshots ORDER BY as_of_date DESC LIMIT 90`
  );
  return rows.map((r) => String(r.as_of_date));
}

export async function getSnapshotsByDate(asOfDate: string): Promise<MarketMetricSnapshot[]> {
  const rows = await queryAll(
    `SELECT * FROM market_snapshots WHERE as_of_date = ? ORDER BY metric_type ASC, country ASC, is_sample ASC`,
    [asOfDate]
  );
  return rows.map(mapSnapshotRow);
}

export async function insertFetchLog(log: Omit<FetchLog, 'id'>): Promise<number> {
  const res = await executeOne(
    `INSERT INTO fetch_logs (started_at, finished_at, status, sources_run, events_upserted, metrics_recorded, summary, errors)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      log.startedAt,
      log.finishedAt,
      log.status,
      JSON.stringify(log.sourcesRun),
      log.eventsUpserted,
      log.metricsRecorded,
      log.summary,
      JSON.stringify(log.errors),
    ]
  );
  return res.lastInsertRowid;
}

export async function getFetchLogs(limit = 30): Promise<FetchLog[]> {
  const rows = await queryAll(`SELECT * FROM fetch_logs ORDER BY id DESC LIMIT ?`, [limit]);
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

export async function insertEmailLog(log: Omit<EmailLog, 'id'>): Promise<number> {
  const res = await executeOne(
    `INSERT INTO email_logs (sent_at, recipient, subject, range_label, event_count, status, error_message)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      log.sentAt,
      log.recipient,
      log.subject,
      log.rangeLabel,
      log.eventCount,
      log.status,
      log.errorMessage ?? null,
    ]
  );
  return res.lastInsertRowid;
}

export async function getEmailLogs(limit = 30): Promise<EmailLog[]> {
  const rows = await queryAll(`SELECT * FROM email_logs ORDER BY id DESC LIMIT ?`, [limit]);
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

export async function getSetting(key: string): Promise<string | undefined> {
  const row = await queryOne('SELECT value FROM app_settings WHERE key = ?', [key]);
  return row ? String(row.value) : undefined;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await executeOne(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value, new Date().toISOString()]
  );
}

export async function getAllStoredSettings(): Promise<Record<string, string>> {
  const rows = await queryAll('SELECT key, value FROM app_settings');
  const map: Record<string, string> = {};
  for (const r of rows) {
    map[String(r.key)] = String(r.value);
  }
  return map;
}

export async function getActiveRealSources(): Promise<Set<string>> {
  const [evRows, snapRows] = await Promise.all([
    queryAll('SELECT DISTINCT source FROM events WHERE is_sample = 0'),
    queryAll('SELECT DISTINCT source FROM market_snapshots WHERE is_sample = 0'),
  ]);
  const active = new Set<string>();
  for (const r of evRows) {
    if (r.source) active.add(String(r.source));
  }
  for (const r of snapRows) {
    if (r.source) active.add(String(r.source));
  }
  return active;
}
