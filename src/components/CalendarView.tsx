import React, { useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  List,
  Search,
} from 'lucide-react';
import {
  CATEGORY_META,
  COUNTRY_META,
  type CountryCode,
  type EventCategory,
  type FinanceEvent,
} from '../../shared/types';

interface CalendarViewProps {
  year: number;
  month: number; // 0-indexed
  events: FinanceEvent[];
  selectedCategories: EventCategory[];
  selectedCountries: CountryCode[];
  search: string;
  onChangeMonth: (year: number, month: number) => void;
  onToggleCategory: (cat: EventCategory) => void;
  onResetCategories: () => void;
  onToggleCountry: (c: CountryCode) => void;
  onSearchChange: (v: string) => void;
  onSelectEvent: (ev: FinanceEvent) => void;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const ALL_CATEGORIES = Object.keys(CATEGORY_META) as EventCategory[];
const FILTER_COUNTRIES: CountryCode[] = ['KR', 'US', 'JP', 'CN', 'EU'];

function fmtYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  year,
  month,
  events,
  selectedCategories,
  selectedCountries,
  search,
  onChangeMonth,
  onToggleCategory,
  onResetCategories,
  onToggleCountry,
  onSearchChange,
  onSelectEvent,
}) => {
  const [viewMode, setViewMode] = useState<'month' | 'list'>('month');
  const [expandedDay, setExpandedDay] = useState<string | null>(null);

  const todayStr = fmtYmd(new Date());

  const scheduledEvents = useMemo(() => events.filter((e) => Boolean(e.eventDate)), [events]);

  const countsByCategory = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of scheduledEvents) {
      map[e.category] = (map[e.category] || 0) + 1;
    }
    return map;
  }, [scheduledEvents]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, FinanceEvent[]>();
    for (const ev of scheduledEvents) {
      if (!ev.eventDate) continue;
      const list = map.get(ev.eventDate) ?? [];
      list.push(ev);
      map.set(ev.eventDate, list);
    }
    return map;
  }, [scheduledEvents]);

  const calendarDays = useMemo(() => {
    const first = new Date(year, month, 1);
    const startOffset = first.getDay();
    const startDate = new Date(year, month, 1 - startOffset);
    const days: { date: Date; ymd: string; inMonth: boolean }[] = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i);
      days.push({
        date: d,
        ymd: fmtYmd(d),
        inMonth: d.getMonth() === month,
      });
    }
    return days;
  }, [year, month]);

  const goPrev = () => {
    if (month === 0) onChangeMonth(year - 1, 11);
    else onChangeMonth(year, month - 1);
  };

  const goNext = () => {
    if (month === 11) onChangeMonth(year + 1, 0);
    else onChangeMonth(year, month + 1);
  };

  const goToday = () => {
    const now = new Date();
    onChangeMonth(now.getFullYear(), now.getMonth());
  };

  return (
    <section className="card">
      <div className="card-header">
        <div className="cal-month-nav">
          <button className="btn btn-sm" onClick={goPrev} aria-label="이전 달">
            <ChevronLeft size={16} />
          </button>
          <div className="cal-month-label">
            {year}년 {month + 1}월
          </div>
          <button className="btn btn-sm" onClick={goNext} aria-label="다음 달">
            <ChevronRight size={16} />
          </button>
          <button className="btn btn-sm" onClick={goToday}>
            오늘
          </button>
        </div>

        <div className="cal-toolbar">
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <Search
              size={14}
              style={{ position: 'absolute', left: 10, color: '#64748b', pointerEvents: 'none' }}
            />
            <input
              className="search-input"
              style={{ paddingLeft: 30 }}
              placeholder="지표명, 종목명 검색..."
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>

          <div className="chip-group">
            <button
              className={`btn btn-sm ${viewMode === 'month' ? 'btn-primary' : ''}`}
              onClick={() => setViewMode('month')}
            >
              <CalendarIcon size={14} /> 달력 보기
            </button>
            <button
              className={`btn btn-sm ${viewMode === 'list' ? 'btn-primary' : ''}`}
              onClick={() => setViewMode('list')}
            >
              <List size={14} /> 목록 보기 ({scheduledEvents.length})
            </button>
          </div>
        </div>
      </div>

      {/* Category & Country Filters */}
      <div className="filter-bar">
        <div className="filter-row">
          <div className="chip-group">
            <button
              className={`chip ${selectedCategories.length === 0 ? 'active' : ''}`}
              style={
                selectedCategories.length === 0
                  ? { background: '#0f172a', color: '#fff', borderColor: '#0f172a' }
                  : undefined
              }
              onClick={onResetCategories}
            >
              전체 일정 <span className="chip-count">{scheduledEvents.length}</span>
            </button>
            {ALL_CATEGORIES.map((cat) => {
              const meta = CATEGORY_META[cat];
              const active = selectedCategories.includes(cat);
              return (
                <button
                  key={cat}
                  className={`chip ${active ? 'active' : ''}`}
                  style={{
                    color: meta.color,
                    background: active ? meta.bg : '#fff',
                    borderColor: active ? meta.color : meta.border,
                  }}
                  onClick={() => onToggleCategory(cat)}
                >
                  {meta.shortLabel}
                  <span className="chip-count">{countsByCategory[cat] ?? 0}</span>
                </button>
              );
            })}
          </div>

          <div className="chip-group">
            {FILTER_COUNTRIES.map((c) => {
              const active = selectedCountries.includes(c);
              return (
                <button
                  key={c}
                  className={`chip ${active ? 'active' : ''}`}
                  style={
                    active
                      ? { background: '#eff6ff', color: '#1d4ed8', borderColor: '#2563eb' }
                      : undefined
                  }
                  onClick={() => onToggleCountry(c)}
                >
                  {COUNTRY_META[c].flag} {COUNTRY_META[c].label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {viewMode === 'month' ? (
        <div>
          <div className="cal-weekdays">
            {WEEKDAYS.map((day, i) => (
              <div
                key={day}
                className={`cal-weekday ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}`}
              >
                {day}
              </div>
            ))}
          </div>

          <div className="cal-grid">
            {calendarDays.map(({ date, ymd, inMonth }) => {
              const dayEvents = eventsByDate.get(ymd) ?? [];
              const isToday = ymd === todayStr;
              const dow = date.getDay();
              const isExpanded = expandedDay === ymd;
              const visible = isExpanded ? dayEvents : dayEvents.slice(0, 3);
              const hiddenCount = dayEvents.length - visible.length;

              return (
                <div
                  key={ymd}
                  className={`cal-cell ${inMonth ? '' : 'other-month'} ${isToday ? 'today' : ''}`}
                >
                  <div className="cal-day-head">
                    <span
                      className={`cal-day-num ${dow === 0 ? 'sun' : dow === 6 ? 'sat' : ''}`}
                    >
                      {date.getDate()}
                    </span>
                    {dayEvents.length > 0 && (
                      <span style={{ fontSize: 10, color: '#94a3b8', fontWeight: 600 }}>
                        {dayEvents.length}건
                      </span>
                    )}
                  </div>

                  {visible.map((ev) => {
                    const meta = CATEGORY_META[ev.category];
                    return (
                      <button
                        key={ev.id}
                        className="event-pill"
                        style={{
                          background: meta.bg,
                          color: meta.color,
                          borderColor: meta.border,
                        }}
                        title={`${ev.eventTime ? `[${ev.eventTime}] ` : ''}${ev.title}`}
                        onClick={() => onSelectEvent(ev)}
                      >
                        {ev.eventTime && <span className="event-time-badge">{ev.eventTime}</span>}
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {ev.title}
                        </span>
                      </button>
                    );
                  })}

                  {hiddenCount > 0 && (
                    <button className="more-btn" onClick={() => setExpandedDay(ymd)}>
                      +{hiddenCount}건 더보기
                    </button>
                  )}
                  {isExpanded && dayEvents.length > 3 && (
                    <button className="more-btn" onClick={() => setExpandedDay(null)}>
                      접기
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>일시 (KST)</th>
                <th>분류</th>
                <th>국가</th>
                <th>일정</th>
                <th>이전 / 예상 / 실제</th>
                <th>출처</th>
              </tr>
            </thead>
            <tbody>
              {scheduledEvents.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                    표시할 일정이 없습니다. 필터를 조정하거나 [데이터 동기화]를 실행해 보세요.
                  </td>
                </tr>
              ) : (
                scheduledEvents.map((ev) => {
                  const meta = CATEGORY_META[ev.category];
                  return (
                    <tr
                      key={ev.id}
                      style={{ cursor: 'pointer' }}
                      onClick={() => onSelectEvent(ev)}
                    >
                      <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        <strong>{ev.eventDate}</strong>{' '}
                        <span style={{ color: '#64748b' }}>
                          {ev.eventTime ? ev.eventTime : '종일'}
                        </span>
                      </td>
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
                      <td style={{ whiteSpace: 'nowrap' }}>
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
                      <td style={{ fontSize: 12, color: '#475569' }}>
                        {[
                          ev.previousValue ? `이전 ${ev.previousValue}` : null,
                          ev.forecastValue ? `예상 ${ev.forecastValue}` : null,
                          ev.actualValue ? `실제 ${ev.actualValue}` : null,
                        ]
                          .filter(Boolean)
                          .join(' / ') || '-'}
                      </td>
                      <td style={{ fontSize: 11, color: '#64748b' }}>
                        {ev.source}
                        {ev.googleEventId ? ' · GCal✓' : ''}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
