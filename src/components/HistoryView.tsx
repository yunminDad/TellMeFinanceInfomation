import React, { useEffect, useMemo, useState } from 'react';
import { Activity, Database, History, Mail, RefreshCw, Settings, TrendingUp } from 'lucide-react';
import { api } from '../api';
import {
  COUNTRY_META,
  type EmailLog,
  type FetchLog,
  type IntegrationStatus,
  type MarketMetricSnapshot,
} from '../../shared/types';

interface HistoryViewProps {
  initialMetricKey: string;
  latestSnapshots: MarketMetricSnapshot[];
  status: IntegrationStatus;
  syncing: boolean;
  onOpenSettings: () => void;
  onSyncAll: () => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  initialMetricKey,
  latestSnapshots,
  status,
  syncing,
  onOpenSettings,
  onSyncAll,
}) => {
  const [selectedMetric, setSelectedMetric] = useState(
    initialMetricKey || latestSnapshots[0]?.metricKey || 'FX_USD_KRW'
  );
  const [history, setHistory] = useState<MarketMetricSnapshot[]>([]);
  const [dates, setDates] = useState<string[]>([]);
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [dateSnapshots, setDateSnapshots] = useState<MarketMetricSnapshot[]>([]);
  const [fetchLogs, setFetchLogs] = useState<FetchLog[]>([]);
  const [emailLogs, setEmailLogs] = useState<EmailLog[]>([]);

  useEffect(() => {
    if (initialMetricKey) setSelectedMetric(initialMetricKey);
  }, [initialMetricKey]);

  useEffect(() => {
    api.getMetricHistory({ metricKey: selectedMetric }).then((res) => {
      setHistory((res.history ?? []).slice().reverse());
      setDates(res.dates ?? []);
      if (!selectedDate && res.dates?.length) {
        setSelectedDate(res.dates[0]);
      }
    });
  }, [selectedMetric]);

  useEffect(() => {
    if (!selectedDate) return;
    api.getMetricHistory({ asOfDate: selectedDate }).then((res) => {
      setDateSnapshots(res.snapshots ?? []);
    });
  }, [selectedDate]);

  useEffect(() => {
    api.getFetchLogs().then((r) => setFetchLogs(r.logs));
    api.getEmailLogs().then((r) => setEmailLogs(r.logs));
  }, []);

  const chartStats = useMemo(() => {
    if (history.length === 0) return null;
    const vals = history.map((h) => h.value);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || 1;
    const w = 780;
    const h = 210;
    const padX = 38;
    const padY = 20;

    const points = history.map((item, idx) => {
      const x =
        history.length === 1
          ? w / 2
          : padX + (idx / (history.length - 1)) * (w - padX * 2);
      const y = h - padY - ((item.value - min) / span) * (h - padY * 2);
      return { x, y, item };
    });

    const polyline = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    return {
      min,
      max,
      latest: history[history.length - 1],
      points,
      polyline,
      w,
      h,
    };
  }, [history]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* 지표 추이 차트 */}
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <TrendingUp size={18} color="#1d4ed8" /> 누적 저장 지표 추이 히스토리
          </h2>
          <select
            className="search-input"
            value={selectedMetric}
            onChange={(e) => setSelectedMetric(e.target.value)}
          >
            {latestSnapshots.map((m) => (
              <option key={m.metricKey} value={m.metricKey}>
                {COUNTRY_META[m.country]?.flag} {m.label} ({m.metricKey})
              </option>
            ))}
          </select>
        </div>

        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {chartStats ? (
            <>
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
                <span>
                  최신값:{' '}
                  <strong>
                    {chartStats.latest.value.toLocaleString()} {chartStats.latest.unit}
                  </strong>{' '}
                  ({chartStats.latest.asOfDate})
                </span>
                <span>
                  기간 최고: <strong className="up">{chartStats.max.toLocaleString()}</strong>
                </span>
                <span>
                  기간 최저: <strong className="down">{chartStats.min.toLocaleString()}</strong>
                </span>
                <span style={{ color: '#64748b' }}>저장 레코드: {history.length}건</span>
              </div>

              <div className="chart-box">
                <svg
                  viewBox={`0 0 ${chartStats.w} ${chartStats.h}`}
                  style={{ width: '100%', height: 220, display: 'block' }}
                >
                  <line
                    x1="38"
                    y1="20"
                    x2={chartStats.w - 38}
                    y2="20"
                    stroke="#e2e8f0"
                    strokeDasharray="4 4"
                  />
                  <line
                    x1="38"
                    y1={chartStats.h - 20}
                    x2={chartStats.w - 38}
                    y2={chartStats.h - 20}
                    stroke="#e2e8f0"
                    strokeDasharray="4 4"
                  />
                  <polyline
                    fill="none"
                    stroke="#2563eb"
                    strokeWidth="2.5"
                    strokeLinejoin="round"
                    points={chartStats.polyline}
                  />
                  {chartStats.points.map((p) => (
                    <circle key={`${p.item.asOfDate}-${p.item.source}`} cx={p.x} cy={p.y} r="3.5" fill="#1d4ed8">
                      <title>{`${p.item.asOfDate}: ${p.item.value} ${p.item.unit}`}</title>
                    </circle>
                  ))}
                  <text x="6" y="24" fontSize="10" fill="#64748b">
                    {chartStats.max.toFixed(1)}
                  </text>
                  <text x="6" y={chartStats.h - 16} fontSize="10" fill="#64748b">
                    {chartStats.min.toFixed(1)}
                  </text>
                </svg>
              </div>
            </>
          ) : (
            <div style={{ color: '#64748b', fontSize: 13 }}>기록된 히스토리 데이터가 없습니다.</div>
          )}
        </div>
      </section>

      {/* 과거 날짜별 스냅샷 조회 */}
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <History size={18} color="#047857" /> 과거 날짜별 저장 스냅샷 조회
          </h2>
          <select
            className="search-input"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
          >
            {dates.map((d) => (
              <option key={d} value={d}>
                기준일: {d}
              </option>
            ))}
          </select>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>지표</th>
                <th>값</th>
                <th>전일 대비</th>
                <th>출처</th>
                <th>기록 시각</th>
              </tr>
            </thead>
            <tbody>
              {dateSnapshots.map((s) => (
                <tr key={`${s.id}-${s.metricKey}`}>
                  <td>
                    {COUNTRY_META[s.country]?.flag} <strong>{s.label}</strong>
                  </td>
                  <td style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>
                    {s.value.toLocaleString()} {s.unit}
                  </td>
                  <td style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {s.changeValue !== null
                      ? `${s.changeValue > 0 ? '+' : ''}${s.changeValue} (${s.changePercent ?? 0}%)`
                      : '-'}
                  </td>
                  <td style={{ fontSize: 12, color: '#64748b' }}>
                    {s.source}
                    {s.isSample ? ' (샘플)' : ''}
                  </td>
                  <td style={{ fontSize: 12, color: '#64748b' }}>
                    {new Date(s.recordedAt).toLocaleString('ko-KR')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 현재 API 연동 진단 요약 */}
      {status.sources && status.sources.length > 0 && (
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Activity size={18} color="#1d4ed8" /> 데이터 소스별 연동 진단 (키 등록 여부 · 최근 결과)
            </h2>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-sm" onClick={onOpenSettings}>
                <Settings size={13} /> API 키 설정
              </button>
              <button className="btn btn-sm btn-primary" disabled={syncing} onClick={onSyncAll}>
                <RefreshCw size={13} className={syncing ? 'spin' : ''} /> 지금 동기화
              </button>
            </div>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>데이터 소스</th>
                  <th>API 키 상태</th>
                  <th>수집 상태</th>
                  <th>상세 원인 / 결과</th>
                </tr>
              </thead>
              <tbody>
                {status.sources.map((src) => (
                  <tr key={src.id}>
                    <td>
                      <strong>{src.label}</strong>
                      <div style={{ fontSize: 11.5, color: '#64748b' }}>{src.provides}</div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                      {!src.requiresKey ? (
                        <span className="key-badge ok">키 불필요</span>
                      ) : src.keyConfigured ? (
                        <span className="key-badge ok">
                          등록됨 ({src.keyOrigin === 'db' ? '웹 설정 DB' : '환경변수'})
                        </span>
                      ) : (
                        <span className="key-badge missing_key">
                          미등록 ({src.keyEnvNames.join(', ')})
                        </span>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <span className={`key-badge ${src.state}`}>
                        {src.state === 'ok'
                          ? '정상'
                          : src.state === 'missing_key'
                            ? '키 미등록'
                            : src.state === 'pending'
                              ? '동기화 필요'
                              : 'API 오류'}
                      </span>
                    </td>
                    <td style={{ fontSize: 12, color: src.state === 'error' ? '#b91c1c' : '#334155' }}>
                      {src.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 수집 이력 & 이메일 발송 이력 */}
      <div className="lower-section-grid">
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Database size={18} color="#475569" /> 데이터 수집 이력 ({fetchLogs.length})
            </h2>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>수집 시각</th>
                  <th>상태</th>
                  <th>요약</th>
                </tr>
              </thead>
              <tbody>
                {fetchLogs.map((log) => (
                  <tr key={log.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                      {new Date(log.finishedAt).toLocaleString('ko-KR')}
                    </td>
                    <td>
                      <span
                        className="badge"
                        style={
                          log.status === 'success'
                            ? { background: '#ecfdf5', color: '#047857', borderColor: '#a7f3d0' }
                            : { background: '#fffbeb', color: '#b45309', borderColor: '#fde68a' }
                        }
                      >
                        {log.status}
                      </span>
                    </td>
                    <td style={{ fontSize: 12 }}>
                      <div>{log.summary}</div>
                      {log.errors.length > 0 && (
                        <div style={{ color: '#dc2626', marginTop: 3 }}>
                          오류: {log.errors.join(' | ')}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Mail size={18} color="#7c3aed" /> 이메일 발송 이력 ({emailLogs.length})
            </h2>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>발송 시각</th>
                  <th>수신자</th>
                  <th>상태</th>
                  <th>제목 / 비고</th>
                </tr>
              </thead>
              <tbody>
                {emailLogs.length === 0 ? (
                  <tr>
                    <td colSpan={4} style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>
                      아직 발송된 이메일 이력이 없습니다.
                    </td>
                  </tr>
                ) : (
                  emailLogs.map((log) => (
                    <tr key={log.id}>
                      <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                        {new Date(log.sentAt).toLocaleString('ko-KR')}
                      </td>
                      <td style={{ fontSize: 12 }}>{log.recipient}</td>
                      <td>
                        <span
                          className="badge"
                          style={
                            log.status === 'sent'
                              ? { background: '#ecfdf5', color: '#047857', borderColor: '#a7f3d0' }
                              : { background: '#fef2f2', color: '#b91c1c', borderColor: '#fecaca' }
                          }
                        >
                          {log.status === 'sent' ? '발송 완료' : '실패'}
                        </span>
                      </td>
                      <td style={{ fontSize: 12 }}>
                        <div>{log.subject}</div>
                        {log.errorMessage && (
                          <div style={{ color: '#dc2626', marginTop: 2 }}>{log.errorMessage}</div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};
