# TellMeFinanceInfomation

경제지표 발표일(CPI·고용·FOMC·금리), 주요 환율(한국·일본·중국·유럽), 선물·옵션 만기일, 국내 증권 일정(배당·공모주·상장·증자·합병/분할·액면교체·감자)을 한눈에 보고 **Google Calendar 연동**, **HTML 이메일 브리핑 발송**, **SQLite 히스토리 기록**까지 지원하는 개인용 금융·증권 캘린더 웹앱입니다.

---

## 주요 기능

1. **브라우저 달력 & 목록 뷰**
   - 월간 달력 / 목록 보기 전환, 카테고리별(7종)·국가별(KR/US/JP/CN/EU) 필터, 검색
   - 일정 클릭 시 상세 정보 확인 및 **Google 캘린더 원클릭 추가**
2. **달력 아래 핵심 정보 나열**
   - 기준금리(미국·한국), 주요 거시지표 최신치(CPI·실업률)
   - 주요 환율 현황(한국 KRW · 일본 JPY · 중국 CNY · 유럽 EUR — ECB 공식 환율 자동 연동)
   - 일자 미확정 / 상시 참고 일정 테이블
3. **Google Calendar 표시 (2가지 방식)**
   - **즉시 사용**: 상단 `.ics` 다운로드 또는 개별 일정 "Google 캘린더에 바로 추가"
   - **자동 동기화**: Google Cloud OAuth 2.0 연결 후 버튼 클릭으로 중복 없이 자동 등록/갱신
4. **이메일 브리핑 발송**
   - 선택한 기간의 일정 + 금리·환율 요약을 HTML 리포트로 미리보기 후 Gmail(SMTP) 발송
   - 평일 오전 자동 발송 스케줄링 지원
5. **과거 데이터 누적 저장 & 히스토리 조회**
   - 로컬 SQLite(`data/finance.db`)에 모든 일정·지표 스냅샷·수집 이력·메일 발송 이력 자동 저장
   - 지표별 과거 추이 차트 & 과거 날짜별 스냅샷 비교

---

## 실행 방법 (Antigravity IDE / 터미널)

```powershell
# 1) 의존성 설치
npm.cmd install

# 2) 개발 모드 실행 (API 3100 + Vite 5173)
npm.cmd run dev

# 3) 프로덕션 빌드 및 단일 포트 실행 (http://localhost:3100)
npm.cmd run build
npm.cmd start
```

브라우저에서 `http://localhost:3100` (개발 모드는 `http://localhost:5173`)을 여세요.

---

## 공식 API 키 설정 (웹 UI 우측 상단 [설정] 또는 `.env`)

웹 UI 우측 상단 **`[설정 > 1. 금융·경제 공식 API 키]`** 또는 프로젝트 루트의 `.env` 파일에 아래 키 값을 입력한 뒤 **`[데이터 동기화]`** 버튼을 누르면 공식 실시간 데이터로 자동 갱신됩니다.

| 영역 | 제공처 | 소스/환경변수 Key | 신청·발급 URL | 비용 / 비고 |
|---|---|---|---|---|
| 환율 (KRW·JPY·CNY·EUR) | Frankfurter (ECB 공식) | *(키 불필요)* | https://frankfurter.dev/ | **무료·자동 연동** |
| 선물·옵션 만기일 / FOMC / 금통위 | 내장 거래소 규칙 계산 엔진 | *(키 불필요)* | *(내장 자동 계산)* | **무료·자동 계산** |
| 경제지표 발표일 (CPI·고용·금리) | Financial Modeling Prep (FMP) | `FMP_API_KEY` | https://financialmodelingprep.com/dashboard | 무료 티어 (일 250회) |
| 미국 기준금리·CPI·실업률·고용 및 공식 발표일 | 미국 연준 FRED | `FRED_API_KEY` | https://fredaccount.stlouisfed.org/apikeys | **100% 무료** |
| 한국 기준금리·한국 CPI (YoY) | 한국은행 ECOS | `ECOS_API_KEY` | https://ecos.bok.or.kr/api/#/ | **100% 무료** |
| 배당·공모주·상장·증자·합병/분할·액면·감자 | 한국투자증권 KIS Developers | `KIS_APP_KEY`<br>`KIS_APP_SECRET` | https://apiportal.koreainvestment.com | 계좌 보유 시 무료 |
| 국내 주식배당·권리일정 (증자/합병/감자) | 공공데이터포털 (금융위원회) | `DATA_GO_KR_API_KEY` | [주식배당정보](https://www.data.go.kr/data/15043284/openapi.do)<br>[주식권리일정정보](https://www.data.go.kr/data/15059609/openapi.do) | 무료 (두 API 모두 활용신청, 동일 인증키 사용) |

### 각 API 키 발급 방법 요약
1. **FMP (`FMP_API_KEY`)**: [FMP 대시보드](https://financialmodelingprep.com/dashboard) 회원가입 및 이메일 인증 → 대시보드 `API Keys`에서 키 복사 *(무료 플랜에서 경제 캘린더가 제한될 경우 미국 CPI/고용/GDP/PCE는 FRED 공식 API로 자동 수집됩니다)*
2. **FRED (`FRED_API_KEY`)**: [FRED API Keys](https://fredaccount.stlouisfed.org/apikeys) 로그인(또는 가입) → `Request API Key` → 사용 목적(예: 개인 금융 캘린더) 입력 후 즉시 발급 ([공식 문서](https://fred.stlouisfed.org/docs/api/fred/))
3. **한국은행 ECOS (`ECOS_API_KEY`)**: [ECOS Open API](https://ecos.bok.or.kr/api/#/) 회원가입/로그인 → `인증키 신청` 메뉴에서 즉시 발급
4. **한국투자증권 KIS (`KIS_APP_KEY`, `KIS_APP_SECRET`)**: [KIS Developers 포털](https://apiportal.koreainvestment.com)에서 한국투자증권 계좌 로그인 → Open API 서비스 신청 → `APP Key` / `APP Secret` 발급 (실전투자 기준 `KIS_ENV=prod`)
5. **공공데이터포털 (`DATA_GO_KR_API_KEY`)**: 아래 **2개 API**에서 각각 `활용신청`을 누른 뒤 마이페이지 > 오픈API > 개발계정의 일반 인증키 1개를 복사해 입력합니다. *(같은 인증키로 2개 모두 호출됩니다)*
   - 금융위원회_주식배당정보: https://www.data.go.kr/data/15043284/openapi.do
   - 금융위원회_주식권리일정정보: https://www.data.go.kr/data/15059609/openapi.do

### Gmail 발송 설정 (`SMTP_USER`, `SMTP_PASS`)
1. [Google 계정 앱 비밀번호](https://myaccount.google.com/apppasswords) 접속 (사전에 Google 계정 보안에서 **2단계 인증** 활성화 필요)
2. 앱 이름(예: `TellMeFinanceInfomation`) 입력 후 **16자리 앱 비밀번호** 생성
3. 웹 UI `[설정 > 3. 이메일(Gmail) & 스케줄]`에 발신 계정(`SMTP_USER`)과 앱 비밀번호(`SMTP_PASS`) 입력 후 저장

### Google Calendar OAuth 자동 동기화 설정 (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`)
1. [Google Cloud Console](https://console.cloud.google.com/) → 새 프로젝트 생성 → **Google Calendar API** 사용 설정
2. OAuth 동의 화면 구성 → 사용자 인증 정보 → **OAuth 클라이언트 ID (웹 애플리케이션)** 생성
3. 승인된 리디렉션 URI 추가: `http://localhost:3100/api/google/callback`
4. 발급된 `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`을 `[설정 > 2. Google Calendar 연동]`에 입력 후 연결

---

## Git & GitHub 버전 관리 설정 (`thkim73@gmail.com`)

> Windows에 Git이 아직 설치되어 있지 않다면 먼저 설치하세요:
> ```powershell
> winget install --id Git.Git -e --source winget
> ```
> 설치 후 터미널(또는 Antigravity IDE)을 다시 열고 아래 명령을 실행하세요.

```powershell
cd C:\Work\TelMeFinaInfo
git init
git branch -M main
git config user.name "yunminDad"
git config user.email "thkim73@gmail.com"
git add .
git commit -m "feat: initial TellMeFinanceInfomation web app"

# GitHub에서 'TellMeFinanceInfomation' 저장소를 만든 뒤 연결:
git remote add origin https://github.com/<GitHub_Username>/TellMeFinanceInfomation.git
git push -u origin main
```

---

## 무료 클라우드 배포 가이드 (Render + Turso + 비밀번호 잠금)

내 PC를 꺼놓아도 **100% 무료(신용카드 등록 불필요)**로 외부에서 나만 접속하고, 데이터를 영구 저장하며, GitHub에 푸시할 때마다 자동 반영되도록 설정하는 방법입니다.

### 1단계: Turso 영구 클라우드 DB 만들기 (무료 · 카드 불필요)
1. https://turso.tech 접속 → **GitHub 계정으로 로그인**
2. **Create Database** 클릭 → 이름 예: `tellmefinance` (리전: 가까운 Tokyo 등) 생성
3. 생성된 DB 화면에서 아래 2개 값을 복사해 둡니다:
   - **Database URL** (`libsql://tellmefinance-...turso.io`) → `TURSO_DATABASE_URL`
   - **Generate Token** (Expiration: Never 선택) → `TURSO_AUTH_TOKEN`

### 2단계: Render 무료 웹 서비스 연결 & 자동 배포 (무료 · 카드 불필요)
1. https://render.com 접속 → **GitHub 계정으로 로그인**
2. 상단 **New +** → **Blueprint** (또는 **Web Service**) 선택 → 본인 GitHub의 `TellMeFinanceInfomation` 저장소 선택
   - *(Web Service로 직접 만들 경우)*
     - **Build Command**: `npm install --include=dev && npm run build`
     - **Start Command**: `npm start`
     - **Instance Type**: `Free`
3. **Environment Variables**에 아래 값을 입력하고 **Deploy** 클릭:
   - `NODE_VERSION` = `22.14.0`
   - `TURSO_DATABASE_URL` = *(1단계에서 복사한 `libsql://...` 주소)*
   - `TURSO_AUTH_TOKEN` = *(1단계에서 복사한 토큰)*
   - `APP_PASSWORD` = *(본인만 알 수 있는 접속 비밀번호 — 이 값을 넣으면 로그인 잠금이 자동 활성화됩니다!)*
   - `FRED_API_KEY`, `ECOS_API_KEY`, `DATA_GO_KR_API_KEY` *(웹 UI `[설정]`에서도 언제든 추가·수정 가능하며 Turso에 영구 저장됩니다)*
4. 배포 완료 후 발급되는 `https://tellmefinanceinfomation.onrender.com` 주소로 스마트폰·외부 PC 어디서나 접속!
5. **자동 반영**: 앞으로 로컬 IDE에서 소스를 수정하고 `git push`만 하면 Render가 자동으로 다시 빌드·배포합니다.

### 3단계 (선택): 매일 아침 자동 데이터 동기화 (GitHub Actions 무료)
Render 무료 서버는 15분 미접속 시 절전되므로, 평일 아침마다 자동으로 최신 지표를 수집하고 싶다면 GitHub 저장소의 **`Settings > Secrets and variables > Actions > New repository secret`**에 아래 2개만 등록해 두면 `.github/workflows/daily-sync.yml`이 매일 평일 오전 07:30(KST)에 자동으로 동기화를 실행합니다.
- `RENDER_APP_URL`: `https://본인앱주소.onrender.com`
- `CRON_SECRET`: Render 환경 변수의 `CRON_SECRET` 값

