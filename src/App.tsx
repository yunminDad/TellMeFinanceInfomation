import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Calendar,
  CalendarCheck,
  ChevronDown,
  ChevronUp,
  Download,
  History,
  LogOut,
  Mail,
  Plus,
  RefreshCw,
  Settings,
} from 'lucide-react';
import { api } from './api';
import { CalendarView } from './components/CalendarView';
import { LowerPanels } from './components/LowerPanels';
import { HistoryView } from './components/HistoryView';
import { LoginGate } from './components/LoginGate';
import {
  AddEventModal,
  EmailModal,
  EventDetailModal,
  SettingsModal,
} from './components/Modals';
import type {
  CountryCode,
  EventCategory,
  FinanceEvent,
  IntegrationStatus,
  MarketMetricSnapshot,
} from '../shared/types';

function monthBounds(year: number, month: number) {
  const start = new Date(year, month, 1);
  const end = new Date(year, month + 1, 0);
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  // 달력 그리드 전후 여백 포함
  const gridStart = new Date(year, month, 1 - start.getDay());
  const gridEnd = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + 41);
  return {
    monthStart: fmt(start),
    monthEnd: fmt(end),
    gridStart: fmt(gridStart),
    gridEnd: fmt(gridEnd),
  };
}

export const App: React.FC = () => {
  const now = new Date();
  const [authChecked, setAuthChecked] = useState(false);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [authenticated, setAuthenticated] = useState(true);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'history'>('dashboard');
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());

  const [events, setEvents] = useState<FinanceEvent[]>([]);
  const [unscheduledEvents, setUnscheduledEvents] = useState<FinanceEvent[]>([]);
  const [latestSnapshots, setLatestSnapshots] = useState<MarketMetricSnapshot[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<IntegrationStatus>({
    fmp: false,
    fred: false,
    ecos: false,
    kis: false,
    dataGoKr: false,
    googleCalendarConfigured: false,
    googleCalendarConnected: false,
    smtpConfigured: false,
  });

  const [selectedCategories, setSelectedCategories] = useState<EventCategory[]>([]);
  const [selectedCountries, setSelectedCountries] = useState<CountryCode[]>([]);
  const [search, setSearch] = useState('');

  const [syncing, setSyncing] = useState(false);
  const [googleSyncing, setGoogleSyncing] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<FinanceEvent | null>(null);
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [historyMetricKey, setHistoryMetricKey] = useState('FX_USD_KRW');
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);

  const bounds = useMemo(() => monthBounds(year, month), [year, month]);

  const notify = useCallback((msg: string, error = false) => {
    setToast({ msg, error });
    window.setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 4500);
  }, []);

  const loadData = useCallback(async () => {
    try {
      const [evRes, unschedRes, metricRes, setRes] = await Promise.all([
        api.getEvents({
          startDate: bounds.gridStart,
          endDate: bounds.gridEnd,
          categories: selectedCategories,
          countries: selectedCountries,
          search,
        }),
        api.getEvents({ onlyUnscheduled: true }),
        api.getLatestMetrics(),
        api.getSettings(),
      ]);
      setEvents(evRes.events);
      setUnscheduledEvents(unschedRes.events);
      setLatestSnapshots(metricRes.snapshots);
      setSettings(setRes.settings);
      setStatus(setRes.status);
    } catch (err) {
      notify(err instanceof Error ? err.message : '데이터 로드 오류', true);
    }
  }, [bounds.gridStart, bounds.gridEnd, selectedCategories, selectedCountries, search, notify]);

  useEffect(() => {
    api
      .getAuthStatus()
      .then((res) => {
        setAuthEnabled(res.enabled);
        setAuthenticated(res.authenticated);
      })
      .catch(() => {
        setAuthenticated(true);
      })
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!authChecked || !authenticated) return;
    loadData();
  }, [authChecked, authenticated, loadData]);

  const handleLogout = async () => {
    await api.logout();
    setAuthenticated(false);
  };

  const handleSyncAll = async () => {
    setSyncing(true);
    try {
      const res = await api.syncAll();
      await loadData();
      notify(res.summary, res.status === 'error');
    } catch (err) {
      notify(err instanceof Error ? err.message : '동기화 실패', true);
    } finally {
      setSyncing(false);
    }
  };

  const handleGoogleSync = async () => {
    if (!status.googleCalendarConnected) {
      setShowSettingsModal(true);
      notify('Google Calendar 직접 동기화를 위해 [Google Calendar 연동]을 설정하거나 .ics를 내려받으세요.');
      return;
    }
    setGoogleSyncing(true);
    try {
      const res = await api.syncToGoogle({
        startDate: bounds.monthStart,
        endDate: bounds.monthEnd,
        categories: selectedCategories,
      });
      await loadData();
      notify(`Google Calendar 동기화 완료: ${res.synced}건 등록/갱신 (실패 ${res.failed}건)`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Google Calendar 동기화 실패', true);
    } finally {
      setGoogleSyncing(false);
    }
  };

  const handleDeleteEvent = async (id: string) => {
    await api.deleteEvent(id);
    setSelectedEvent(null);
    await loadData();
    notify('일정이 삭제되었습니다.');
  };

  const handleClearSamples = async () => {
    const res = await api.clearSamples();
    await loadData();
    notify(`샘플 데이터 ${res.deletedEvents}건 일정 / ${res.deletedSnapshots}건 지표를 모두 삭제했습니다.`);
  };

  const hasSampleData = useMemo(
    () =>
      events.some((e) => e.isSample) ||
      unscheduledEvents.some((e) => e.isSample) ||
      latestSnapshots.some((s) => s.isSample),
    [events, unscheduledEvents, latestSnapshots]
  );

  const sourceList = status.sources ?? [];
  const errorSourcesCount = sourceList.filter((s) => s.state === 'error').length;
  const missingKeySourcesCount = sourceList.filter((s) => s.state === 'missing_key').length;
  const pendingSourcesCount = sourceList.filter((s) => s.state === 'pending').length;

  const pillClassForState = (state: string) => {
    if (state === 'ok') return 'live';
    if (state === 'missing_key') return 'warn';
    if (state === 'pending') return 'pending';
    return 'error';
  };

  const pillLabelForState = (state: string) => {
    if (state === 'ok') return '정상';
    if (state === 'missing_key') return '키 미등록';
    if (state === 'pending') return '동기화 필요';
    return '오류';
  };

  const toggleCategory = (cat: EventCategory) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const toggleCountry = (country: CountryCode) => {
    setSelectedCountries((prev) =>
      prev.includes(country) ? prev.filter((c) => c !== country) : [...prev, country]
    );
  };

  if (!authChecked) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b' }}>
        로딩 중...
      </div>
    );
  }

  if (authEnabled && !authenticated) {
    return (
      <LoginGate
        onSuccess={() => {
          setAuthenticated(true);
        }}
      />
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">TF</div>
          <div>
            <div className="brand-title">TellMeFinanceInfomation</div>
            <div className="brand-sub">경제지표 · 선물옵션 만기 · 국내 증권 일정 캘린더</div>
          </div>
        </div>

        <nav className="nav-tabs">
          <button
            className={`nav-tab ${activeTab === 'dashboard' ? 'active' : ''}`}
            onClick={() => setActiveTab('dashboard')}
          >
            <Calendar size={15} /> 캘린더 & 지표
          </button>
          <button
            className={`nav-tab ${activeTab === 'history' ? 'active' : ''}`}
            onClick={() => setActiveTab('history')}
          >
            <History size={15} /> 과거 데이터 히스토리
          </button>
        </nav>

        <div className="topbar-actions">
          <button className="btn btn-primary" disabled={syncing} onClick={handleSyncAll}>
            <RefreshCw size={14} className={syncing ? 'spin' : ''} />
            {syncing ? '동기화 중...' : '데이터 동기화'}
          </button>
          <button
            className="btn btn-dark"
            disabled={googleSyncing}
            onClick={handleGoogleSync}
            title="이번 달 일정을 Google Calendar에 동기화"
          >
            <CalendarCheck size={14} />
            {googleSyncing ? 'GCal 동기화...' : 'Google 캘린더'}
          </button>
          <a
            className="btn btn-dark"
            href={`/api/calendar.ics?startDate=${bounds.monthStart}&endDate=${bounds.monthEnd}`}
            download
            title="Google Calendar 가져오기용 .ics 파일 다운로드"
          >
            <Download size={14} /> .ics
          </a>
          <button className="btn btn-dark" onClick={() => setShowEmailModal(true)}>
            <Mail size={14} /> 메일 발송
          </button>
          <button className="btn btn-dark" onClick={() => setShowAddModal(true)}>
            <Plus size={14} /> 일정 추가
          </button>
          <button className="btn btn-dark" onClick={() => setShowSettingsModal(true)}>
            <Settings size={14} /> 설정
          </button>
          {authEnabled && (
            <button className="btn btn-dark" onClick={handleLogout} title="로그아웃">
              <LogOut size={14} /> 로그아웃
            </button>
          )}
        </div>
      </header>

      <main className="main-content">
        {/* 연동 상태 스트립 */}
        <div className="status-strip">
          <div className="status-pills">
            {sourceList
              .filter((s) => s.id !== 'calculated')
              .map((src) => (
                <button
                  key={src.id}
                  type="button"
                  className={`status-dot ${pillClassForState(src.state)}`}
                  title={`${src.label}: ${src.message} (클릭하면 상세 진단 열기)`}
                  onClick={() => setShowDiagnostics((v) => !v)}
                >
                  <span className="dot" /> {src.shortLabel} · {pillLabelForState(src.state)}
                </button>
              ))}
            <span className={`status-dot ${status.googleCalendarConnected ? 'live' : ''}`}>
              <span className="dot" /> Google Calendar{' '}
              {status.googleCalendarConnected ? '연결됨' : '.ics 지원'}
            </span>
            <span className={`status-dot ${status.smtpConfigured ? 'live' : ''}`}>
              <span className="dot" /> 이메일 {status.smtpConfigured ? '발송가능' : '미설정'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowDiagnostics((v) => !v)}
              title="각 API 키 등록 여부와 오류 원인을 한눈에 확인합니다"
            >
              <Activity size={13} />
              연동 진단
              {errorSourcesCount > 0 ? (
                <span className="key-badge error">오류 {errorSourcesCount}</span>
              ) : missingKeySourcesCount > 0 ? (
                <span className="key-badge missing_key">키 미등록 {missingKeySourcesCount}</span>
              ) : pendingSourcesCount > 0 ? (
                <span className="key-badge pending">동기화 필요 {pendingSourcesCount}</span>
              ) : (
                <span className="key-badge ok">정상</span>
              )}
              {showDiagnostics ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
            {hasSampleData && (
              <button className="btn btn-danger btn-sm" onClick={handleClearSamples}>
                샘플 데이터 모두 삭제
              </button>
            )}
            <span>
              {status.dbMode === 'turso' ? 'Turso 클라우드 영구 DB' : 'SQLite 로컬 DB'} · 모든 시각 KST 기준
            </span>
          </div>
        </div>

        {/* 펼침형 연동 진단 보드 (키 미등록 / API 오류 / 동기화 필요를 한눈에 구분) */}
        {showDiagnostics && sourceList.length > 0 && (
          <section className="diagnostics-panel">
            <div className="diagnostics-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <Activity size={15} color="#1d4ed8" />
                <strong>데이터 소스별 연동 진단</strong>
                <span style={{ color: '#64748b' }}>
                  (API 키가 없는지 / 키는 있는데 호출 오류인지 즉시 확인)
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button className="btn btn-sm" onClick={() => setShowSettingsModal(true)}>
                  <Settings size={13} /> API 키 설정
                </button>
                <button className="btn btn-sm btn-primary" disabled={syncing} onClick={handleSyncAll}>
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
                    <th>원인 / 상세</th>
                    <th>조치</th>
                  </tr>
                </thead>
                <tbody>
                  {sourceList.map((src) => (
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
                        <span className={`key-badge ${src.state}`}>{pillLabelForState(src.state)}</span>
                      </td>
                      <td
                        style={{
                          fontSize: 12,
                          color: src.state === 'error' ? '#b91c1c' : '#334155',
                        }}
                      >
                        {src.message}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {src.state === 'missing_key' ? (
                          <button
                            className="btn btn-sm"
                            onClick={() => setShowSettingsModal(true)}
                          >
                            키 입력
                          </button>
                        ) : src.state === 'pending' ? (
                          <button
                            className="btn btn-sm btn-primary"
                            disabled={syncing}
                            onClick={handleSyncAll}
                          >
                            동기화
                          </button>
                        ) : src.state === 'error' ? (
                          <div style={{ display: 'flex', gap: 6 }}>
                            {src.requiresKey && (
                              <button
                                className="btn btn-sm"
                                onClick={() => setShowSettingsModal(true)}
                              >
                                키 확인
                              </button>
                            )}
                            <button
                              className="btn btn-sm btn-primary"
                              disabled={syncing}
                              onClick={handleSyncAll}
                            >
                              재시도
                            </button>
                          </div>
                        ) : (
                          <span style={{ fontSize: 12, color: '#047857' }}>정상</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {activeTab === 'dashboard' ? (
          <>
            <CalendarView
              year={year}
              month={month}
              events={events}
              selectedCategories={selectedCategories}
              selectedCountries={selectedCountries}
              search={search}
              onChangeMonth={(y, m) => {
                setYear(y);
                setMonth(m);
              }}
              onToggleCategory={toggleCategory}
              onResetCategories={() => setSelectedCategories([])}
              onToggleCountry={toggleCountry}
              onSearchChange={setSearch}
              onSelectEvent={setSelectedEvent}
            />

            <LowerPanels
              snapshots={latestSnapshots}
              unscheduledEvents={unscheduledEvents}
              status={status}
              syncing={syncing}
              onInspectMetricHistory={(key) => {
                setHistoryMetricKey(key);
                setActiveTab('history');
              }}
              onSelectEvent={setSelectedEvent}
              onOpenSettings={() => setShowSettingsModal(true)}
              onSyncAll={handleSyncAll}
            />
          </>
        ) : (
          <HistoryView
            initialMetricKey={historyMetricKey}
            latestSnapshots={latestSnapshots}
            status={status}
            syncing={syncing}
            onOpenSettings={() => setShowSettingsModal(true)}
            onSyncAll={handleSyncAll}
          />
        )}
      </main>

      {selectedEvent && (
        <EventDetailModal
          event={selectedEvent}
          onClose={() => setSelectedEvent(null)}
          onDelete={handleDeleteEvent}
        />
      )}

      {showEmailModal && (
        <EmailModal
          defaultRecipient={settings.MAIL_TO || 'thkim73@gmail.com'}
          monthStart={bounds.monthStart}
          monthEnd={bounds.monthEnd}
          onClose={() => setShowEmailModal(false)}
          onNotify={notify}
        />
      )}

      {showAddModal && (
        <AddEventModal
          onClose={() => setShowAddModal(false)}
          onCreated={loadData}
          onNotify={notify}
        />
      )}

      {showSettingsModal && (
        <SettingsModal
          settings={settings}
          status={status}
          onClose={() => setShowSettingsModal(false)}
          onSaved={(s, st) => {
            setSettings(s);
            setStatus(st);
          }}
          onSaveAndSync={handleSyncAll}
          onNotify={notify}
        />
      )}

      {toast && (
        <div className={`toast ${toast.error ? 'error' : ''}`}>
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
};
