import React from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Clock,
  Coins,
  KeyRound,
  Landmark,
  RefreshCw,
  Settings,
  TrendingUp,
} from 'lucide-react';
import {
  CATEGORY_META,
  COUNTRY_META,
  type DiagnosticSourceId,
  type FinanceEvent,
  type IntegrationStatus,
  type MarketMetricSnapshot,
  type SourceDiagnostic,
} from '../../shared/types';

interface LowerPanelsProps {
  snapshots: MarketMetricSnapshot[];
  unscheduledEvents: FinanceEvent[];
  status: IntegrationStatus;
  syncing: boolean;
  onInspectMetricHistory: (metricKey: string) => void;
  onSelectEvent: (ev: FinanceEvent) => void;
  onOpenSettings: () => void;
  onSyncAll: () => void;
}

export const LowerPanels: React.FC<LowerPanelsProps> = ({
  snapshots,
  unscheduledEvents,
  status,
  syncing,
  onInspectMetricHistory,
  onSelectEvent,
  onOpenSettings,
  onSyncAll,
}) => {
  const rates = snapshots.filter((s) => s.metricType === 'interest_rate');
  const macros = snapshots.filter((s) => s.metricType === 'macro_latest');
  const fxRates = snapshots.filter((s) => s.metricType === 'fx_rate');

  const getSource = (id: DiagnosticSourceId): SourceDiagnostic | undefined =>
    status.sources?.find((s) => s.id === id);

  const fredDiag = getSource('fred');
  const ecosDiag = getSource('ecos');
  const fxDiag = getSource('frankfurter');

  const hasUsMacro = [...rates, ...macros].some((m) => m.country === 'US' && !m.isSample);
  const hasKrMacro = [...rates, ...macros].some((m) => m.country === 'KR' && !m.isSample);

  const renderSourceNotice = (
    flag: string,
    title: string,
    diag: SourceDiagnostic | undefined,
    hasRealData: boolean
  ) => {
    if (!diag) return null;
    if (diag.state === 'ok' && hasRealData) return null;

    const tone =
      diag.state === 'missing_key'
        ? 'warn'
        : diag.state === 'error'
          ? 'error'
          : 'pending';

    return (
      <div key={diag.id} className={`inline-notice ${tone}`}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          {diag.state === 'missing_key' ? (
            <KeyRound size={15} style={{ marginTop: 2, flexShrink: 0 }} />
          ) : diag.state === 'error' ? (
            <AlertTriangle size={15} style={{ marginTop: 2, flexShrink: 0 }} />
          ) : (
            <RefreshCw size={15} style={{ marginTop: 2, flexShrink: 0 }} />
          )}
          <div>
            <strong>
              {flag} {title}:{' '}
              {diag.state === 'missing_key'
                ? 'API 키 미등록'
                : diag.state === 'error'
                  ? 'API 호출 오류'
                  : '데이터 동기화 필요'}
            </strong>
            <div style={{ marginTop: 2, opacity: 0.9 }}>{diag.message}</div>
          </div>
        </div>
        <div className="inline-notice-actions">
          {diag.requiresKey && (diag.state === 'missing_key' || diag.state === 'error') && (
            <button className="btn btn-sm" onClick={onOpenSettings}>
              <Settings size={13} /> {diag.state === 'missing_key' ? '키 입력' : '키 확인'}
            </button>
          )}
          {diag.state !== 'missing_key' && (
            <button className="btn btn-sm btn-primary" disabled={syncing} onClick={onSyncAll}>
              <RefreshCw size={13} className={syncing ? 'spin' : ''} /> 지금 동기화
            </button>
          )}
        </div>
      </div>
    );
  };

  const formatMetricDate = (m: MarketMetricSnapshot) => {
    if (m.metricType === 'macro_latest' && /^\d{4}-\d{2}-01$/.test(m.asOfDate)) {
      return `${m.asOfDate.slice(0, 7)}월분 (월간)`;
    }
    return m.asOfDate;
  };

  const renderMetricCard = (m: MarketMetricSnapshot) => {
    const isUp = (m.changeValue ?? 0) > 0;
    const isDown = (m.changeValue ?? 0) < 0;
    return (
      <div
        key={m.metricKey}
        className="metric-card"
        onClick={() => onInspectMetricHistory(m.metricKey)}
        title="클릭하면 과거 추이 히스토리를 볼 수 있습니다"
      >
        <div className="metric-label">
          <span>
            {COUNTRY_META[m.country]?.flag} {m.label}
          </span>
          {m.isSample && <span className="sample-tag">샘플</span>}
        </div>
        <div className="metric-val">
          {m.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}{' '}
          <span style={{ fontSize: 13, fontWeight: 600, color: '#64748b' }}>{m.unit}</span>
        </div>
        <div className="metric-sub">
          <span className={isUp ? 'up' : isDown ? 'down' : ''}>
            {m.changeValue !== null ? (
              <>
                {isUp && <ArrowUpRight size={12} style={{ verticalAlign: -2 }} />}
                {isDown && <ArrowDownRight size={12} style={{ verticalAlign: -2 }} />}
                {m.changeValue > 0 ? '+' : ''}
                {m.changeValue}
                {m.changePercent !== null ? ` (${m.changePercent > 0 ? '+' : ''}${m.changePercent}%)` : ''}
              </>
            ) : (
              '변동 없음'
            )}
          </span>
          <span>{formatMetricDate(m)}</span>
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* 달력 아래 상시 핵심 지표 (금리 / 거시지표 / 환율) */}
      <div className="lower-section-grid">
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Landmark size={18} color="#1d4ed8" /> 기준금리 (미국·한국) & 주요 거시지표
            </h2>
            <span style={{ fontSize: 12, color: '#64748b' }}>
              기준금리 일별(FOMC·금통위 즉시 반영) · 거시지표 월간 최신 · 클릭 시 추이 차트
            </span>
          </div>
          <div className="card-body">
            {(rates.length > 0 || macros.length > 0) && (
              <div className="metric-cards">
                {[...rates, ...macros].map(renderMetricCard)}
              </div>
            )}
            <div className="inline-notices">
              {renderSourceNotice('🇺🇸', '미국 기준금리·CPI·실업률 (FRED)', fredDiag, hasUsMacro)}
              {renderSourceNotice('🇰🇷', '한국 기준금리·CPI (한국은행 ECOS)', ecosDiag, hasKrMacro)}
            </div>
            {rates.length === 0 && macros.length === 0 && !fredDiag && !ecosDiag && (
              <div style={{ color: '#64748b', fontSize: 13 }}>수집된 금리/지표 데이터가 없습니다.</div>
            )}
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Coins size={18} color="#047857" /> 주요 환율 현황 (한국·일본·중국·유럽)
            </h2>
            <span style={{ fontSize: 12, color: '#64748b' }}>
              ECB 공식 환율 자동 연동 · 클릭 시 추이 확인
            </span>
          </div>
          <div className="card-body">
            {fxRates.length > 0 && (
              <div className="metric-cards">{fxRates.map(renderMetricCard)}</div>
            )}
            <div className="inline-notices">
              {renderSourceNotice('🌐', 'ECB 공식 환율 (Frankfurter)', fxDiag, fxRates.length > 0)}
            </div>
            {fxRates.length === 0 && !fxDiag && (
              <div style={{ color: '#64748b', fontSize: 13 }}>
                [데이터 동기화]를 눌러 최신 환율(KRW, JPY, CNY, EUR)을 불러오세요.
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 달력에 표시할 수 없는(일자 미확정 / 상시 참고) 일정 나열 */}
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Clock size={18} color="#7c3aed" /> 달력 외 나열 정보 — 일자 미확정 & 상시 참고 일정
          </h2>
          <span style={{ fontSize: 12, color: '#64748b' }}>
            <TrendingUp size={13} style={{ verticalAlign: -2 }} /> 총 {unscheduledEvents.length}건
          </span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>분류</th>
                <th>국가</th>
                <th>일정 / 종목</th>
                <th>설명</th>
                <th>출처</th>
              </tr>
            </thead>
            <tbody>
              {unscheduledEvents.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', padding: 20, color: '#64748b' }}>
                    일자 미확정 일정이 없습니다. [+ 일정 추가]에서 날짜 미정 건을 등록할 수 있습니다.
                  </td>
                </tr>
              ) : (
                unscheduledEvents.map((ev) => {
                  const meta = CATEGORY_META[ev.category];
                  return (
                    <tr
                      key={ev.id}
                      style={{ cursor: 'pointer' }}
                      onClick={() => onSelectEvent(ev)}
                    >
                      <td>
                        <span
                          className="badge"
                          style={{
                            background: meta.bg,
                            color: meta.color,
                            borderColor: meta.border,
                          }}
                        >
                          {meta.shortLabel}
                        </span>
                      </td>
                      <td>
                        {COUNTRY_META[ev.country]?.flag} {COUNTRY_META[ev.country]?.label}
                      </td>
                      <td>
                        <strong>{ev.title}</strong>
                        {ev.isSample && (
                          <span className="sample-tag" style={{ marginLeft: 6 }}>
                            샘플
                          </span>
                        )}
                      </td>
                      <td style={{ color: '#475569', fontSize: 12 }}>{ev.description || '-'}</td>
                      <td style={{ color: '#64748b', fontSize: 12 }}>{ev.source}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
