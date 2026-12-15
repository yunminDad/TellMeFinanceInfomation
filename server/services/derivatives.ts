import type { FinanceEvent } from '../../shared/types.ts';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseLocalDate(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// 한국 증시 고정·주요 공휴일 (2025~2027) - KIS/공공데이터포털 휴장일과 병합 가능
const KR_HOLIDAYS = new Set<string>([
  // 2025
  '2025-01-01', '2025-01-27', '2025-01-28', '2025-01-29', '2025-01-30',
  '2025-03-03', '2025-05-01', '2025-05-05', '2025-05-06', '2025-06-06',
  '2025-08-15', '2025-10-03', '2025-10-06', '2025-10-07', '2025-10-08',
  '2025-10-09', '2025-12-25', '2025-12-31',
  // 2026
  '2026-01-01', '2026-02-16', '2026-02-17', '2026-02-18', '2026-03-02',
  '2026-05-01', '2026-05-05', '2026-05-25', '2026-06-03', '2026-08-17',
  '2026-09-24', '2026-09-25', '2026-10-05', '2026-10-09', '2026-12-25',
  '2026-12-31',
  // 2027
  '2027-01-01', '2027-02-08', '2027-02-09', '2027-03-01', '2027-05-01',
  '2027-05-05', '2027-05-13', '2027-06-06', '2027-08-16', '2027-09-14',
  '2027-09-15', '2027-09-16', '2027-10-04', '2027-10-11', '2027-12-25',
  '2027-12-31',
]);

// 미국 증시(NYSE/NASDAQ) 주요 휴장일 (2025~2027)
const US_HOLIDAYS = new Set<string>([
  // 2025
  '2025-01-01', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26',
  '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
  // 2026
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25',
  '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
  // 2027
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31',
  '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
]);

function isWeekend(d: Date): boolean {
  const day = d.getDay();
  return day === 0 || day === 6;
}

function getNthWeekdayOfMonth(year: number, monthIndex: number, weekday: number, nth: number): Date {
  const firstDay = new Date(year, monthIndex, 1);
  const offset = (weekday - firstDay.getDay() + 7) % 7;
  const dayOfMonth = 1 + offset + (nth - 1) * 7;
  return new Date(year, monthIndex, dayOfMonth);
}

function adjustToPrevBusinessDay(d: Date, holidays: Set<string>): { date: Date; shifted: boolean } {
  const cur = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  let shifted = false;
  while (isWeekend(cur) || holidays.has(formatDate(cur))) {
    cur.setDate(cur.getDate() - 1);
    shifted = true;
  }
  return { date: cur, shifted };
}

/**
 * 한국(KRX) 및 미국(CME/CBOE) 선물·옵션 만기일 일시 계산
 * - KRX: 매월 2번째 목요일 15:20 KST (3·6·9·12월은 선물·옵션 동시만기 / 네 마녀의 날)
 * - US: 매월 3번째 금요일 (3·6·9·12월은 Quadruple Witching, 정규장 마감 기준)
 */
export function generateDerivativesExpirations(
  years: number[],
  extraKrHolidays: string[] = []
): Omit<FinanceEvent, 'fetchedAt' | 'updatedAt'>[] {
  const krHolidaySet = new Set([...KR_HOLIDAYS, ...extraKrHolidays]);
  const events: Omit<FinanceEvent, 'fetchedAt' | 'updatedAt'>[] = [];

  for (const year of years) {
    for (let month = 0; month < 12; month++) {
      const mNum = month + 1;
      const isQuarter = mNum === 3 || mNum === 6 || mNum === 9 || mNum === 12;

      // 1) KRX 둘째 목요일 (weekday = 4)
      const krRaw = getNthWeekdayOfMonth(year, month, 4, 2);
      const krAdj = adjustToPrevBusinessDay(krRaw, krHolidaySet);
      const krDateStr = formatDate(krAdj.date);

      events.push({
        id: `calc-kr-deriv-${year}-${pad(mNum)}`,
        category: 'derivatives',
        subCategory: isQuarter ? 'kr_quad_witching' : 'kr_option_expiry',
        country: 'KR',
        title: isQuarter
          ? `[KRX] ${mNum}월 선물·옵션 동시만기일 (네 마녀의 날)`
          : `[KRX] ${mNum}월 KOSPI200 옵션·주식선물 만기일`,
        eventDate: krDateStr,
        eventTime: '15:20',
        endDate: null,
        isAllDay: false,
        importance: isQuarter ? 'high' : 'medium',
        ticker: 'KOSPI200',
        companyName: '한국거래소(KRX)',
        description:
          (isQuarter
            ? '지수선물·지수옵션·개별주식선물·개별주식옵션 동시만기일입니다. 장 마감 동시호가(15:20~15:30) 변동성에 유의하세요.'
            : 'KOSPI200 월간 옵션 및 개별주식선물 최종거래일(만기일)입니다. 최종거래일 거래 종료는 15:20입니다.') +
          (krAdj.shifted ? ` (원래 둘째 목요일 ${formatDate(krRaw)} 휴장으로 직전 영업일 조정)` : ''),
        source: 'calculated',
        isSample: false,
      });

      // 2) US 셋째 금요일 (weekday = 5)
      const usRaw = getNthWeekdayOfMonth(year, month, 5, 3);
      const usAdj = adjustToPrevBusinessDay(usRaw, US_HOLIDAYS);
      const usDateStr = formatDate(usAdj.date);
      // 미국 서머타임(3월~11월) 장마감 05:00 KST(익일), 동절기 06:00 KST(익일)
      const isDst = mNum >= 3 && mNum <= 10;

      events.push({
        id: `calc-us-deriv-${year}-${pad(mNum)}`,
        category: 'derivatives',
        subCategory: isQuarter ? 'us_quad_witching' : 'us_option_expiry',
        country: 'US',
        title: isQuarter
          ? `[미국] ${mNum}월 선물·옵션 동시만기일 (Quadruple Witching)`
          : `[미국] ${mNum}월 월간 옵션 만기일 (OpEx)`,
        eventDate: usDateStr,
        eventTime: isDst ? '22:30' : '23:30',
        endDate: null,
        isAllDay: false,
        importance: isQuarter ? 'high' : 'medium',
        ticker: 'SPX/NDX',
        companyName: 'CME / CBOE',
        description:
          (isQuarter
            ? '미국 주가지수 선물·주가지수 옵션·개별주식 옵션·단일주식 선물 동시만기일(네 마녀의 날)입니다. 미국 정규장 개장 시각(KST) 기준 표시.'
            : '미국 월간 주식·지수 옵션 만기일(매월 셋째 금요일)입니다. 미국 정규장 개장 시각(KST) 기준 표시.') +
          (usAdj.shifted ? ` (원래 셋째 금요일 ${formatDate(usRaw)} 휴장으로 직전 영업일 조정)` : ''),
        source: 'calculated',
        isSample: false,
      });
    }
  }

  return events;
}

/**
 * 연준(FOMC) 공식 정례회의 기준금리 발표 일정 (KST 기준) 및 한국은행 금융통화위원회 주요 일정
 * 미국 FOMC 발표는 현지 수요일 14:00 ET -> 한국시간 목요일 03:00(서머타임) / 04:00(동절기)
 */
export function generateCentralBankSchedules(): Omit<FinanceEvent, 'fetchedAt' | 'updatedAt'>[] {
  const fomcDatesKst: { date: string; time: string; sep: boolean }[] = [
    // 2026 FOMC (현지 발표일 익일 새벽 KST)
    { date: '2026-01-29', time: '04:00', sep: false },
    { date: '2026-03-19', time: '03:00', sep: true },
    { date: '2026-04-30', time: '03:00', sep: false },
    { date: '2026-06-18', time: '03:00', sep: true },
    { date: '2026-07-30', time: '03:00', sep: false },
    { date: '2026-09-17', time: '03:00', sep: true },
    { date: '2026-10-29', time: '03:00', sep: false },
    { date: '2026-12-10', time: '04:00', sep: true },
    // 2027 FOMC
    { date: '2027-01-28', time: '04:00', sep: false },
    { date: '2027-03-18', time: '03:00', sep: true },
    { date: '2027-04-29', time: '03:00', sep: false },
    { date: '2027-06-17', time: '03:00', sep: true },
    { date: '2027-07-29', time: '03:00', sep: false },
    { date: '2027-09-16', time: '03:00', sep: true },
    { date: '2027-10-28', time: '03:00', sep: false },
    { date: '2027-12-09', time: '04:00', sep: true },
  ];

  const bokDatesKst: string[] = [
    '2026-01-15', '2026-02-26', '2026-04-09', '2026-05-28',
    '2026-07-16', '2026-08-27', '2026-10-15', '2026-11-26',
    '2027-01-14', '2027-02-25', '2027-04-15', '2027-05-27',
    '2027-07-15', '2027-08-26', '2027-10-14', '2027-11-25',
  ];

  const events: Omit<FinanceEvent, 'fetchedAt' | 'updatedAt'>[] = [];

  for (const item of fomcDatesKst) {
    events.push({
      id: `calc-fomc-${item.date}`,
      category: 'economic',
      subCategory: 'fomc',
      country: 'US',
      title: item.sep
        ? '[미국] FOMC 기준금리 결정 & 점도표(SEP) 발표'
        : '[미국] FOMC 기준금리 결정 발표',
      eventDate: item.date,
      eventTime: item.time,
      endDate: null,
      isAllDay: false,
      importance: 'high',
      description:
        '미국 연방공개시장위원회(FOMC) 정책금리 결정 및 성명서 발표(발표 30분 후 연준 의장 기자회견). 한국시간(KST) 기준입니다.',
      source: 'calculated',
      isSample: false,
    });
  }

  for (const date of bokDatesKst) {
    events.push({
      id: `calc-bok-${date}`,
      category: 'economic',
      subCategory: 'rate_decision',
      country: 'KR',
      title: '[한국] 한국은행 금융통화위원회 기준금리 결정',
      eventDate: date,
      eventTime: '10:00',
      endDate: null,
      isAllDay: false,
      importance: 'high',
      description: '한국은행 금융통화위원회 통화정책방향(기준금리) 의결 발표 및 총재 기자간담회.',
      source: 'calculated',
      isSample: false,
    });
  }

  return events;
}

/**
 * 주요 국내·미국 증시 휴장일 캘린더 이벤트 생성
 */
export function generateHolidayEvents(years: number[]): Omit<FinanceEvent, 'fetchedAt' | 'updatedAt'>[] {
  const krLabels: Record<string, string> = {
    '01-01': '신정 (국내 증시 휴장)',
    '05-01': '근로자의 날 (국내 증시 휴장)',
    '05-05': '어린이날 (국내 증시 휴장)',
    '06-06': '현충일 (국내 증시 휴장)',
    '08-15': '광복절 (국내 증시 휴장)',
    '10-03': '개천절 (국내 증시 휴장)',
    '10-09': '한글날 (국내 증시 휴장)',
    '12-25': '성탄절 (국내 증시 휴장)',
    '12-31': '연말 휴장일 (KRX 휴장)',
  };

  const events: Omit<FinanceEvent, 'fetchedAt' | 'updatedAt'>[] = [];
  const yearSet = new Set(years.map(String));

  for (const ymd of KR_HOLIDAYS) {
    if (!yearSet.has(ymd.slice(0, 4))) continue;
    const mmdd = ymd.slice(5);
    const label = krLabels[mmdd] ?? '국내 증시 공휴일 휴장 (KRX)';
    events.push({
      id: `calc-hol-kr-${ymd}`,
      category: 'holiday',
      subCategory: 'market_holiday',
      country: 'KR',
      title: `[KRX 휴장] ${label}`,
      eventDate: ymd,
      eventTime: null,
      endDate: null,
      isAllDay: true,
      importance: 'low',
      description: '한국거래소(KRX) 정규시장 및 파생상품시장 휴장일',
      source: 'calculated',
      isSample: false,
    });
  }

  for (const ymd of US_HOLIDAYS) {
    if (!yearSet.has(ymd.slice(0, 4))) continue;
    const d = parseLocalDate(ymd);
    if (isWeekend(d)) continue;
    events.push({
      id: `calc-hol-us-${ymd}`,
      category: 'holiday',
      subCategory: 'market_holiday',
      country: 'US',
      title: '[미국 증시 휴장] NYSE / NASDAQ 휴장일',
      eventDate: ymd,
      eventTime: null,
      endDate: null,
      isAllDay: true,
      importance: 'low',
      description: '미국 뉴욕증권거래소(NYSE) 및 나스닥(NASDAQ) 공식 휴장일',
      source: 'calculated',
      isSample: false,
    });
  }

  return events;
}
