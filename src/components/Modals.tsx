import React, { useEffect, useState } from 'react';
import {
  CalendarPlus,
  Download,
  ExternalLink,
  Mail,
  RefreshCw,
  Save,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { api, buildGoogleQuickAddUrl } from '../api';
import {
  CATEGORY_META,
  COUNTRY_META,
  type CountryCode,
  type DiagnosticSourceId,
  type EventCategory,
  type FinanceEvent,
  type ImportanceLevel,
  type IntegrationStatus,
  type SettingsPayload,
  type SourceDiagnostic,
} from '../../shared/types';

export const EventDetailModal: React.FC<{
  event: FinanceEvent;
  onClose: () => void;
  onDelete: (id: string) => void;
}> = ({ event, onClose, onDelete }) => {
  const meta = CATEGORY_META[event.category];
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              className="badge"
              style={{ background: meta.bg, color: meta.color, borderColor: meta.border }}
            >
              {meta.label}
            </span>
            <span style={{ fontSize: 13, color: '#64748b' }}>
              {COUNTRY_META[event.country]?.flag} {COUNTRY_META[event.country]?.label}
            </span>
            {event.isSample && <span className="sample-tag">샘플</span>}
          </div>
          <button className="btn btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          <h3 style={{ margin: 0, fontSize: 18 }}>{event.title}</h3>
          <div className="form-grid" style={{ background: '#f8fafc', padding: 14, borderRadius: 10 }}>
            <div>
              <div style={{ fontSize: 11, color: '#64748b' }}>일시 (KST)</div>
              <div style={{ fontWeight: 700 }}>
                {event.eventDate
                  ? `${event.eventDate}${event.endDate ? ` ~ ${event.endDate}` : ''}${event.eventTime ? ` ${event.eventTime}` : ' (종일)'}`
                  : '일자 미확정'}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: '#64748b' }}>데이터 출처 / Google 캘린더</div>
              <div style={{ fontWeight: 600 }}>
                {event.source} {event.googleEventId ? '· Google 동기화됨 ✓' : ''}
              </div>
            </div>
            {(event.companyName || event.ticker) && (
              <div>
                <div style={{ fontSize: 11, color: '#64748b' }}>기관 / 종목</div>
                <div style={{ fontWeight: 600 }}>
                  {event.companyName || '-'} {event.ticker ? `(${event.ticker})` : ''}
                </div>
              </div>
            )}
            {(event.previousValue || event.forecastValue || event.actualValue) && (
              <div>
                <div style={{ fontSize: 11, color: '#64748b' }}>이전 / 예상 / 실제</div>
                <div style={{ fontWeight: 700 }}>
                  {event.previousValue || '-'} / {event.forecastValue || '-'} /{' '}
                  {event.actualValue || '발표 전'}
                </div>
              </div>
            )}
          </div>

          {event.description && (
            <div style={{ fontSize: 13, color: '#334155', whiteSpace: 'pre-line' }}>
              {event.description}
            </div>
          )}
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <button className="btn btn-danger btn-sm" onClick={() => onDelete(event.id)}>
            <Trash2 size={14} /> 삭제
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            {event.eventDate && (
              <a
                className="btn btn-primary btn-sm"
                href={buildGoogleQuickAddUrl(event)}
                target="_blank"
                rel="noreferrer"
              >
                <CalendarPlus size={14} /> Google 캘린더에 바로 추가 <ExternalLink size={12} />
              </a>
            )}
            <button className="btn btn-sm" onClick={onClose}>
              닫기
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const EmailModal: React.FC<{
  defaultRecipient: string;
  monthStart: string;
  monthEnd: string;
  onClose: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}> = ({ defaultRecipient, monthStart, monthEnd, onClose, onNotify }) => {
  const today = new Date();
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const plus7 = fmt(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7));

  const [preset, setPreset] = useState<'week' | 'month' | 'custom'>('month');
  const [startDate, setStartDate] = useState(monthStart);
  const [endDate, setEndDate] = useState(monthEnd);
  const [recipient, setRecipient] = useState(defaultRecipient || 'thkim73@gmail.com');
  const [preview, setPreview] = useState<{ subject: string; html: string; eventCount: number } | null>(null);
  const [sending, setSending] = useState(false);

  const rangeLabel =
    preset === 'week'
      ? '향후 7일 브리핑'
      : preset === 'month'
        ? '월간 브리핑'
        : '사용자 지정 기간';

  useEffect(() => {
    if (preset === 'week') {
      setStartDate(fmt(today));
      setEndDate(plus7);
    } else if (preset === 'month') {
      setStartDate(monthStart);
      setEndDate(monthEnd);
    }
  }, [preset, monthStart, monthEnd]);

  useEffect(() => {
    api.previewEmail({ startDate, endDate, rangeLabel }).then(setPreview).catch(() => {});
  }, [startDate, endDate, rangeLabel]);

  const handleSend = async () => {
    setSending(true);
    try {
      const res = await api.sendEmail({ recipient, startDate, endDate, rangeLabel });
      onNotify(`이메일 발송 완료: ${res.recipient}`);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '메일 발송 실패', true);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-lg" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Mail size={18} color="#1d4ed8" /> 정리된 금융·증권 브리핑 메일 발송
          </h3>
          <button className="btn btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          <div className="form-grid">
            <div className="field">
              <label>수신자 이메일</label>
              <input value={recipient} onChange={(e) => setRecipient(e.target.value)} />
            </div>
            <div className="field">
              <label>기간 선택</label>
              <select
                value={preset}
                onChange={(e) => setPreset(e.target.value as 'week' | 'month' | 'custom')}
              >
                <option value="month">현재 보고 있는 월 전체</option>
                <option value="week">오늘부터 7일간</option>
                <option value="custom">직접 지정</option>
              </select>
            </div>
            {preset === 'custom' && (
              <>
                <div className="field">
                  <label>시작일</label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>종료일</label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                  />
                </div>
              </>
            )}
          </div>

          {preview && (
            <>
              <div style={{ fontSize: 12, color: '#475569' }}>
                제목: <strong>{preview.subject}</strong> · 포함 일정 {preview.eventCount}건 + 금리/환율 요약
              </div>
              <iframe
                className="email-preview-frame"
                title="이메일 미리보기"
                srcDoc={preview.html}
              />
            </>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            취소
          </button>
          <button className="btn btn-primary" disabled={sending} onClick={handleSend}>
            <Send size={14} /> {sending ? '발송 중...' : '지금 메일 발송'}
          </button>
        </div>
      </div>
    </div>
  );
};

export const AddEventModal: React.FC<{
  onClose: () => void;
  onCreated: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}> = ({ onClose, onCreated, onNotify }) => {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<EventCategory>('economic');
  const [country, setCountry] = useState<CountryCode>('KR');
  const [eventDate, setEventDate] = useState('');
  const [eventTime, setEventTime] = useState('');
  const [importance, setImportance] = useState<ImportanceLevel>('medium');
  const [companyName, setCompanyName] = useState('');
  const [description, setDescription] = useState('');

  const handleSave = async () => {
    if (!title.trim()) {
      onNotify('일정 제목을 입력해 주세요.', true);
      return;
    }
    try {
      await api.createEvent({
        title,
        category,
        country,
        eventDate: eventDate || null,
        eventTime: eventTime || null,
        isAllDay: !eventTime,
        importance,
        companyName: companyName || null,
        description: description || null,
      });
      onNotify('일정이 저장되었습니다.');
      onCreated();
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '저장 실패', true);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 style={{ margin: 0 }}>새 금융·증권 일정 직접 추가</h3>
          <button className="btn btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body">
          <div className="form-grid">
            <div className="field full">
              <label>일정 제목 *</label>
              <input
                placeholder="예: [공모주 청약] OO기업 / [배당지급일] 삼성전자"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="field">
              <label>카테고리</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as EventCategory)}
              >
                {(Object.keys(CATEGORY_META) as EventCategory[]).map((k) => (
                  <option key={k} value={k}>
                    {CATEGORY_META[k].label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>국가</label>
              <select value={country} onChange={(e) => setCountry(e.target.value as CountryCode)}>
                {(Object.keys(COUNTRY_META) as CountryCode[]).map((c) => (
                  <option key={c} value={c}>
                    {COUNTRY_META[c].flag} {COUNTRY_META[c].label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>날짜 (비워두면 달력 아래 '일자 미확정'에 표시)</label>
              <input type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} />
            </div>
            <div className="field">
              <label>시각 (KST, 선택)</label>
              <input type="time" value={eventTime} onChange={(e) => setEventTime(e.target.value)} />
            </div>
            <div className="field">
              <label>기관/종목명</label>
              <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
            </div>
            <div className="field">
              <label>중요도</label>
              <select
                value={importance}
                onChange={(e) => setImportance(e.target.value as ImportanceLevel)}
              >
                <option value="high">높음</option>
                <option value="medium">보통</option>
                <option value="low">낮음</option>
              </select>
            </div>
            <div className="field full">
              <label>상세 메모</label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            취소
          </button>
          <button className="btn btn-primary" onClick={handleSave}>
            <Save size={14} /> 저장
          </button>
        </div>
      </div>
    </div>
  );
};

export const SettingsModal: React.FC<{
  settings: Record<string, string>;
  status: IntegrationStatus;
  onClose: () => void;
  onSaved: (settings: Record<string, string>, status: IntegrationStatus) => void;
  onSaveAndSync?: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}> = ({ settings, status, onClose, onSaved, onSaveAndSync, onNotify }) => {
  const [form, setForm] = useState<Record<string, string>>({ ...settings });
  const [tab, setTab] = useState<'apis' | 'google' | 'email'>('apis');
  const [saving, setSaving] = useState(false);

  const setVal = (key: string, val: string) => setForm((p) => ({ ...p, [key]: val }));

  const getDiag = (id: DiagnosticSourceId): SourceDiagnostic | undefined =>
    status.sources?.find((s) => s.id === id);

  const renderKeyBadge = (id: DiagnosticSourceId) => {
    const diag = getDiag(id);
    if (!diag) return null;
    const originText =
      diag.keyOrigin === 'db' ? 'DB 저장' : diag.keyOrigin === 'env' ? '환경변수' : '';
    if (diag.state === 'missing_key') {
      return <span className="key-badge missing_key">미등록</span>;
    }
    if (diag.state === 'error') {
      return <span className="key-badge error">오류{originText ? ` (${originText})` : ''}</span>;
    }
    if (diag.state === 'pending') {
      return (
        <span className="key-badge pending">
          등록됨 · 동기화 필요{originText ? ` (${originText})` : ''}
        </span>
      );
    }
    return <span className="key-badge ok">정상{originText ? ` (${originText})` : ''}</span>;
  };

  const renderErrorHint = (id: DiagnosticSourceId) => {
    const diag = getDiag(id);
    if (!diag || diag.state !== 'error') return null;
    return <div className="field-error-hint">원인: {diag.message}</div>;
  };

  const handleSave = async (runSyncAfter = false) => {
    setSaving(true);
    try {
      const res = await api.saveSettings(form as SettingsPayload);
      setForm({ ...res.settings });
      onSaved(res.settings, res.status);
      if (runSyncAfter && onSaveAndSync) {
        onNotify('설정이 저장되었습니다. 최신 데이터를 동기화합니다...');
        await onSaveAndSync();
      } else {
        onNotify('설정이 저장되었습니다. [데이터 동기화]를 눌러 반영하세요.');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '설정 저장 실패', true);
    } finally {
      setSaving(false);
    }
  };

  const handleConnectGoogle = async () => {
    try {
      await handleSave(false);
      const { url } = await api.getGoogleAuthUrl();
      window.open(url, '_blank', 'width=540,height=680');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Google 연결 실패', true);
    }
  };

  const handleDisconnectGoogle = async () => {
    const res = await api.disconnectGoogle();
    onSaved(form, res.status);
    onNotify('Google Calendar 연결이 해제되었습니다.');
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-lg" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 style={{ margin: 0 }}>API 연동 · Google Calendar · 이메일 설정</h3>
          <button className="btn btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          <div className="chip-group">
            <button
              className={`btn btn-sm ${tab === 'apis' ? 'btn-primary' : ''}`}
              onClick={() => setTab('apis')}
            >
              1. 금융·경제 공식 API 키
            </button>
            <button
              className={`btn btn-sm ${tab === 'google' ? 'btn-primary' : ''}`}
              onClick={() => setTab('google')}
            >
              2. Google Calendar 연동
            </button>
            <button
              className={`btn btn-sm ${tab === 'email' ? 'btn-primary' : ''}`}
              onClick={() => setTab('email')}
            >
              3. 이메일(Gmail) & 스케줄
            </button>
          </div>

          {tab === 'apis' && (
            <div className="form-grid">
              <div className="field">
                <div className="field-label-row">
                  <label>FRED API Key (미국 기준금리/CPI/실업률)</label>
                  {renderKeyBadge('fred')}
                </div>
                <input
                  value={form.FRED_API_KEY || ''}
                  onChange={(e) => setVal('FRED_API_KEY', e.target.value)}
                  placeholder="fred.stlouisfed.org 무료 키"
                />
                {renderErrorHint('fred')}
              </div>
              <div className="field">
                <div className="field-label-row">
                  <label>한국은행 ECOS API Key (한국 기준금리/CPI)</label>
                  {renderKeyBadge('ecos')}
                </div>
                <input
                  value={form.ECOS_API_KEY || ''}
                  onChange={(e) => setVal('ECOS_API_KEY', e.target.value)}
                  placeholder="ecos.bok.or.kr 무료 키"
                />
                {renderErrorHint('ecos')}
              </div>
              <div className="field">
                <div className="field-label-row">
                  <label>FMP API Key (경제지표 캘린더)</label>
                  {renderKeyBadge('fmp')}
                </div>
                <input
                  value={form.FMP_API_KEY || ''}
                  onChange={(e) => setVal('FMP_API_KEY', e.target.value)}
                  placeholder="financialmodelingprep.com 키"
                />
                {renderErrorHint('fmp')}
              </div>
              <div className="field">
                <div className="field-label-row">
                  <label>공공데이터포털 API Key (금융위 배당/권리일정)</label>
                  {renderKeyBadge('data_go_kr')}
                </div>
                <input
                  value={form.DATA_GO_KR_API_KEY || ''}
                  onChange={(e) => setVal('DATA_GO_KR_API_KEY', e.target.value)}
                  placeholder="data.go.kr 인증키"
                />
                {renderErrorHint('data_go_kr')}
              </div>
              <div className="field">
                <div className="field-label-row">
                  <label>한국투자증권 KIS App Key (예탁원 6종 일정)</label>
                  {renderKeyBadge('kis')}
                </div>
                <input
                  value={form.KIS_APP_KEY || ''}
                  onChange={(e) => setVal('KIS_APP_KEY', e.target.value)}
                  placeholder="apiportal.koreainvestment.com"
                />
                {renderErrorHint('kis')}
              </div>
              <div className="field">
                <label>한국투자증권 KIS App Secret</label>
                <input
                  value={form.KIS_APP_SECRET || ''}
                  onChange={(e) => setVal('KIS_APP_SECRET', e.target.value)}
                  placeholder="KIS App Secret"
                />
              </div>
              <div className="field full">
                <small>
                  * 환율(KRW·JPY·CNY·EUR)과 선물·옵션 만기일·FOMC/금통위 일정은 API 키 없이도 자동으로 수집/계산됩니다.
                  <br />* 현재 저장소:{' '}
                  <strong>
                    {status.dbMode === 'turso'
                      ? 'Turso 클라우드 영구 DB (웹에서 저장한 키가 재배포 후에도 유지됩니다)'
                      : 'SQLite 로컬 DB (Render 등 클라우드에서는 환경변수 또는 Turso 연결 권장)'}
                  </strong>
                </small>
              </div>
            </div>
          )}

          {tab === 'google' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                style={{
                  background: '#eff6ff',
                  border: '1px solid #bfdbfe',
                  borderRadius: 10,
                  padding: 14,
                  fontSize: 13,
                }}
              >
                <strong>즉시 사용 방법 (.ics 가져오기)</strong>: Google Cloud 설정 없이도 아래 버튼으로{' '}
                <code>.ics</code> 파일을 내려받아 Google Calendar → 설정 → 가져오기에서 바로 등록할 수 있습니다.
                <div style={{ marginTop: 10 }}>
                  <a className="btn btn-sm btn-primary" href="/api/calendar.ics" download>
                    <Download size={14} /> 전체 일정 .ics 파일 다운로드
                  </a>
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Google OAuth Client ID</label>
                  <input
                    value={form.GOOGLE_CLIENT_ID || ''}
                    onChange={(e) => setVal('GOOGLE_CLIENT_ID', e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>Google OAuth Client Secret</label>
                  <input
                    value={form.GOOGLE_CLIENT_SECRET || ''}
                    onChange={(e) => setVal('GOOGLE_CLIENT_SECRET', e.target.value)}
                  />
                </div>
                <div className="field full">
                  <label>대상 Calendar ID (기본값: primary)</label>
                  <input
                    value={form.GOOGLE_CALENDAR_ID || 'primary'}
                    onChange={(e) => setVal('GOOGLE_CALENDAR_ID', e.target.value)}
                  />
                  <small>
                    Google Cloud Console 승인된 리디렉션 URI에{' '}
                    <code>http://localhost:3100/api/google/callback</code>을 등록하세요.
                  </small>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                {status.googleCalendarConnected ? (
                  <>
                    <span className="status-dot live">
                      <span className="dot" /> Google Calendar 연결됨
                    </span>
                    <button className="btn btn-danger btn-sm" onClick={handleDisconnectGoogle}>
                      연결 해제
                    </button>
                  </>
                ) : (
                  <button className="btn btn-success btn-sm" onClick={handleConnectGoogle}>
                    Google 계정 OAuth 연결하기
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === 'email' && (
            <div className="form-grid">
              <div className="field">
                <label>SMTP 서버</label>
                <input
                  value={form.SMTP_HOST || 'smtp.gmail.com'}
                  onChange={(e) => setVal('SMTP_HOST', e.target.value)}
                />
              </div>
              <div className="field">
                <label>SMTP 포트</label>
                <input
                  value={form.SMTP_PORT || '587'}
                  onChange={(e) => setVal('SMTP_PORT', e.target.value)}
                />
              </div>
              <div className="field">
                <label>발신 이메일 계정 (Gmail)</label>
                <input
                  value={form.SMTP_USER || 'thkim73@gmail.com'}
                  onChange={(e) => setVal('SMTP_USER', e.target.value)}
                />
              </div>
              <div className="field">
                <label>Gmail 앱 비밀번호 (16자리)</label>
                <input
                  type="password"
                  value={form.SMTP_PASS || ''}
                  onChange={(e) => setVal('SMTP_PASS', e.target.value)}
                  placeholder="Google 계정 > 보안 > 앱 비밀번호"
                />
              </div>
              <div className="field">
                <label>기본 수신 이메일</label>
                <input
                  value={form.MAIL_TO || 'thkim73@gmail.com'}
                  onChange={(e) => setVal('MAIL_TO', e.target.value)}
                />
              </div>
              <div className="field">
                <label>평일 자동 브리핑 메일 발송</label>
                <select
                  value={form.AUTO_EMAIL_ENABLED || 'false'}
                  onChange={(e) => setVal('AUTO_EMAIL_ENABLED', e.target.value)}
                >
                  <option value="false">수동 발송만 사용</option>
                  <option value="true">매일 평일 오전 자동 발송</option>
                </select>
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            닫기
          </button>
          <button className="btn" disabled={saving} onClick={() => handleSave(false)}>
            <Save size={14} /> {saving ? '저장 중...' : '설정 저장'}
          </button>
          {onSaveAndSync && (
            <button
              className="btn btn-primary"
              disabled={saving}
              onClick={() => handleSave(true)}
            >
              <RefreshCw size={14} className={saving ? 'spin' : ''} />
              {saving ? '처리 중...' : '저장 후 바로 동기화'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
