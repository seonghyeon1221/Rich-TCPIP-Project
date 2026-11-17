# 리치(Rich) — 같은 Wi-Fi 이웃끼리 서로 돕는 앱

같은 로컬 네트워크(Wi-Fi)에 있는 사람들이 하나의 그룹이 되어, 도움을 요청하고 수락하고 완료(일회용 QR)하면 포인트를 받는 앱입니다.
- **서버**: Node.js + Express + MySQL (이 폴더 `src/`, `db/`, `scripts/`)
- **앱**: Flutter, iOS / Android / (테스트용) 크롬 — 소스는 `app_src/`, 실제 프로젝트(`app/`)는 `tools/setup_app.sh` 가 만들어 줍니다
- 주요 기능: 그룹 자동 가입(위치 기반 자동 이름), 도움 요청/검색/실시간 알림, 일일 한도·최소 완료 시간, QR 완료, 포인트·광고·환전, 등급·프리미엄, 신고·차단, 여성 전용 히든 카테고리
- 아직 **모의(mock)** 인 부분: 본인인증, 결제, 광고, 환전 지급 (각 단계 문서의 "지금은 모의인 부분" 참고), 원격 푸시 알림과 NFC 는 미구현

## 요구사항
- Node.js 18 이상
- MySQL **8.0.16 이상** (CHECK 제약 적용에 필요)

## 실행 순서

```bash
# 1) 패키지 설치
npm install

# 2) 환경변수 파일 생성 후 모든 빈 값 채우기 (비밀번호, 비밀키, 제한 기준값 등)
cp .env.example .env          # Windows: copy .env.example .env

# 3) DB 생성 (테이블 17개 + 기본 데이터 + 앱 전용 계정)
npm run db:init

# 4) 서버 실행
npm start                     # 개발 중 자동 재시작: npm run dev
```

`.env` 에는 비밀번호·비밀키뿐 아니라 토큰 유효시간, 요청 제한 횟수, 남용 방지 기준값, 비공개 카테고리 설정이 모두 들어갑니다.
코드와 시드 파일에는 이 값들이 없어서, `.env` 의 빈 값이 있으면 서버/`db:init` 이 어떤 항목이 비었는지 알려주고 멈춥니다.
`.env` 는 `.gitignore` 로 제외되어 GitHub 에 올라가지 않고, 올리는 항목 목록은 `.env.example`(값 없음)로만 공유됩니다.

정상이면 이렇게 출력됩니다.
```
[startup] MySQL 8.0.xx 연결 OK (..ms, tz=+09:00, tables=17)
[startup] 리치 서버 실행: http://localhost:3000
          같은 Wi-Fi 기기에서 접속: http://192.168.x.x:3000/health
```

## 올리기 전 주의 (GitHub)
- `.env`(비밀번호·JWT 키·pepper), 인증서/키 파일, 서비스 계정 파일(`google-services.json`, `GoogleService-Info.plist` 등)은 **절대 올리지 않습니다** (`.gitignore` 에 등록). 예시는 `.env.example` 에 가짜 값으로만 있습니다.
- `bash tools/publish_github.sh <저장소 주소>` 는 올리기 전에 위 파일과 비밀 값이 코드에 섞여 있는지 점검하고, 걸리면 중단합니다.

## 앱(Flutter) 실행

Flutter SDK 가 필요합니다. 서버를 켠 상태에서:

```bash
bash tools/setup_app.sh                       # app/ 생성 + app_src 복사 + 패키지 설치 + 분석 (코드를 고칠 때마다 다시 실행)
cd app && flutter run                         # iOS 시뮬레이터 / Android 에뮬레이터
cd app && flutter run -d chrome --web-port=8090   # 크롬 (두 번째 계정 테스트용)
```
- 시뮬레이터/크롬은 서버 주소가 `http://127.0.0.1:3000` 이라 서로 같은 그룹이 됩니다. 실제 폰은 앱의 설정(⚙)에서 서버 PC 의 같은 Wi-Fi IP (예: `http://192.168.0.10:3000`) 로 바꿉니다.
- 디버그 빌드의 설정(⚙)에는 "테스트 위치"가 있어, 시뮬레이터/크롬에서도 같은 좌표를 쓸 수 있습니다.
- 개발용 http(암호화 없음) 통신과 모의 기능은 개발 중에만 쓰는 설정입니다.

## 테스트

```bash
curl http://localhost:3000/health        # 200, 서버 생존 확인
curl http://localhost:3000/health/db     # 200, DB 연결 + 테이블 18개 점검 (실패 시 503)
```
스마트폰 브라우저에서 `http://<서버PC의 IP>:3000/health` 로 접속되면 같은 Wi-Fi 통신이 성공한 것입니다.
접속이 안 되면 → PC 방화벽에서 3000 포트 허용, 폰과 PC가 같은 공유기인지 확인하세요.

## 명령어
| 명령 | 설명 |
|---|---|
| `npm run db:init`  | DB/테이블/기본 데이터/앱 계정 생성 (여러 번 실행해도 안전) |
| `npm run db:reset` | DB 전체 삭제 후 재생성 (**데이터 전부 삭제, 개발용**) |
| `npm run groups:reset` | 그룹 목록 보기 (`-- --yes` 를 붙이면 모든 그룹 삭제, 개발용) |
| `npm run test:step2` … `test:step9` | 단계별 자동 검사 (서버를 켠 상태에서, **한 번에 하나씩** 실행) |

## 설계 메모
- `groups` 는 MySQL 8 예약어라서 테이블명을 `local_groups` 로 사용
- 서버는 SELECT/INSERT/UPDATE/DELETE 권한만 있는 `rich_user` 로 접속 (DDL 불가), 관리자 계정은 `db:init` 에서만 사용
- `users.gender` 는 트리거로 UPDATE 해도 바뀌지 않음 (본인인증 후 변경 불가 요구사항)
- 히든 카테고리는 `categories.required_gender` 로 표시, 3단계 이후 API에서 서버가 필터링
- `/health` 계열 응답에는 카테고리 등 비즈니스 데이터를 절대 넣지 않음 (히든 카테고리 존재 노출 방지)
- 시간대는 `+09:00`(KST) 로 통일 → "일일 제한"을 한국 날짜 기준으로 계산
- 스키마 변경 시 `db:reset` 으로 재생성 (프로젝트 초기 단계 기준)

## 폴더 구조
```
db/schema.sql, db/seed.sql     테이블/기본 데이터
scripts/db-init.js             DB 초기화
src/config.js                  환경변수 검증
src/db.js                      MySQL 커넥션 풀 + 헬스 점검
src/app.js                     Express 앱 (미들웨어, 404, 에러 핸들러)
src/server.js                  HTTP 서버 시작/종료 (4단계에서 WebSocket 연결)
src/routes/health.js           /health, /health/db
```

## 3단계: 도움 요청 / 상태 관리 / 검색 / 히든 카테고리

모든 `/requests`, `/categories` 요청은 `Authorization: Bearer <accessToken>` + 서버와 같은 Wi-Fi + **그룹 가입** 이 필요합니다
(미가입이면 `403 NOT_GROUP_MEMBER` 와 가입 안내가 내려옵니다).

| 메서드/경로 | 설명 |
|---|---|
| `GET /categories` | 내가 볼 수 있는 카테고리 (히든은 해당 성별에게만) |
| `POST /requests` | 등록 `{category, title, description?, lat, lng, expiresInMinutes?}` (보상 100P 는 서버 고정) |
| `GET /requests` | 목록/검색. `scope=open\|requested\|helping`, `status`, `category=a,b`, `q`, `lat&lng`, `radiusKm`, `sort=recent\|distance`, `page`, `pageSize` |
| `GET /requests/:id` | 상세 (`?lat&lng` 로 거리) |
| `POST /requests/:id/accept` | 수락 `{lat,lng}` — 거리 기반 최소 완료 시각 계산 |
| `POST /requests/:id/start` | 도우미가 시작 |
| `POST /requests/:id/withdraw` | 도우미가 포기 → 다시 대기 |
| `POST /requests/:id/cancel` | 요청자가 취소 |

- 상태: `waiting → accepted → in_progress → completed(5단계)`, 취소/만료는 종료. 허용 전이는 `src/services/requestStateMachine.js` 한 곳에만 있습니다.
- 최소 완료 시간 = 거리(km) ÷ `walking_speed_kmh`(기본 4) × 3600초 + `min_complete_buffer_min`(기본 3분). 값은 `app_settings` 에서 바꿉니다.
- 개인정보: 정확한 좌표·도우미·완료 가능 시각은 요청자/도우미만 봅니다. 다른 사람에게는 100m 단위 거리만 보입니다. 로그에도 쿼리스트링(좌표)을 남기지 않습니다.
- 히든 카테고리: 남성에게는 카테고리 목록, 검색, 상세, 수락 등 어디에서도 "없는 것"과 똑같은 응답(400/404)이 나갑니다.
- 차단 관계(양방향)인 사용자의 요청은 보이지 않습니다 (차단 기능 API 는 7단계).
- 마감이 지난 대기 요청은 1분마다 `expired` 로 정리됩니다.

```bash
npm run test:step3          # 서버를 켜 둔 상태에서 다른 터미널에서 실행 (120개 검사)
```

## 4단계: 실시간 알림(WebSocket) / 카테고리별 알림 설정

> 처음 한 번 `npm install` (ws 패키지 추가) 과 `npm run db:init` (notifications 테이블 추가, 기존 데이터는 그대로) 를 실행하세요.

### WebSocket `ws://<서버IP>:3000/ws`
1. 연결 직후 **5초 안에** `{"type":"auth","token":"<액세스 토큰>"}` 전송 (토큰을 URL 에 넣지 않습니다)
2. 서버가 `{"type":"ready"}` 를 보내면 준비 완료. 이후 `{"type":"notification","notification":{id,type,title,body,requestId,createdAt,read}}` 가 실시간으로 옵니다
3. 25초마다 `{"type":"ping"}` → `{"type":"pong"}` (세션/계정 상태도 함께 확인)
4. 액세스 토큰은 15분 뒤 만료되며 그 시각에 서버가 4401 로 닫습니다. **만료 전에** 새 토큰으로 `auth` 메시지를 다시 보내면 연결이 유지됩니다
5. 닫기 코드: `4401` 인증 실패/만료/로그아웃/정지, `4403` 같은 네트워크 아님·그룹 미가입, `4400` 형식 오류, `4409` 같은 기기의 새 연결로 교체, `1009` 메시지 4KB 초과

서버와 같은 Wi-Fi + 그 그룹의 멤버만 연결할 수 있고, 알림은 연결된 그룹의 것만 전달됩니다.

### 누가 어떤 알림을 받나
| 알림 | 받는 사람 |
|---|---|
| `request_created` 새 요청 | 같은 그룹 멤버 중: 내 요청 제외 · **성별 전용 카테고리는 해당 성별만** · 그 카테고리 알림을 끄지 않음 · 차단 관계(양방향) 아님 · 정지 계정 아님 |
| `request_accepted` / `request_started` / `request_withdrawn` / `request_expired` | 요청자 본인 |
| `request_cancelled` | 그 요청의 도우미 |

내 요청과 관련된 상태 알림은 카테고리 알림 설정과 상관없이 항상 옵니다. 알림에는 좌표·성별·요청자 정보가 들어가지 않습니다 (자세한 건 `GET /requests/:id`).

### REST
| 메서드/경로 | 설명 |
|---|---|
| `GET /notifications/settings` | 카테고리별 알림 on/off (기본 전부 켜짐, 내가 볼 수 있는 카테고리만) |
| `PUT /notifications/settings` | `{settings:{errand:false}}` 부분 변경 또는 `{all:false}` 전체 변경. 모르는 코드가 하나라도 있으면 전부 반영하지 않음 |
| `GET /notifications` | 알림함 (오프라인 중 놓친 알림). `unreadOnly`, `limit`(≤50), `before`(커서) |
| `POST /notifications/read` | `{ids:[...]}` 또는 `{all:true}` — 내 알림만 읽음 처리 |

- 접속 중이 아니어도 알림은 DB 에 저장되어 알림함에서 볼 수 있고, 14일이 지나면 자동 삭제됩니다.
- 앱이 완전히 꺼져 있을 때 폰의 푸시 알림은 Apple(APNs)/Google(FCM) 계정이 필요해서 8단계(클라이언트)에서 연결합니다. 서버는 이미 알림을 한 곳(`services/notifications.js`)에서 만들기 때문에 그 자리에 전송만 추가하면 됩니다.

```bash
npm run test:step4                 # 84개 검사 (서버를 켜 둔 상태에서)
npm run test:step4 -- --sweeper    # + 서버의 1분 주기 마감 처리 → 실시간 알림까지 (최대 75초 더)
```

## 5단계: 일일 제한 / 최소 완료 시간 / 일회용 QR·NFC 완료

> `npm run db:init` 을 한 번 다시 실행하세요 (qr_tokens 에 위치 컬럼 추가 + 설정값 갱신. 기존 데이터는 그대로). 새 패키지는 없습니다.

### 하루 한도 (한국 시간 0시 초기화, `GET /me` 의 `limits` 로 확인)
| 한도 | 기본 | 규칙 | 에러 |
|---|---|---|---|
| 요청 등록 | 등급별 3/4/5/7건 · **프리미엄 무제한** | 마감(expired)된 요청은 세지 않고, 취소한 요청은 센다 | `403 DAILY_REQUEST_LIMIT` |
| 도움 수락 | 5번 (`daily_help_accept_limit`) | 수락 후 포기해도 센다 | `403 DAILY_HELP_LIMIT` |
| 같은 두 사람 | 2번 (`pair_daily_limit`) | A→B, B→A 합산 (서로 번갈아 돕는 포인트 어뷰징 방지) | `403 PAIR_DAILY_LIMIT` |

에러 응답에는 `limit`, `used`, `resetAt` 이 들어 있어 앱이 안내 문구를 만들 수 있습니다. 한도 검사는 사용자 행을 잠근 트랜잭션 안에서 해서, 동시에 여러 번 눌러도 한도를 넘지 못합니다. 이미 수락됐거나 마감된 요청은 한도 안내보다 먼저 `409` 로 알립니다.

### 도움 완료 흐름
```
도우미: 수락 → 시작(in_progress) → (현장 도착) →
요청자: POST /requests/:id/qr        {lat,lng}                 → 일회용 토큰 (60초 유효) 을 QR 로 띄우거나 NFC 로 전달
도우미: POST /requests/:id/complete  {token,lat,lng,method?}   → 스캔/태그한 토큰 제출 → completed
```
서버가 완료 때 전부 다시 검사합니다 (앱을 믿지 않음).
1. 도우미 본인이고 상태가 `in_progress` (아니면 `409 INVALID_STATE`)
2. **최소 완료 시각 경과** — 수락 때 거리로 계산한 `min_complete_at` 전이면 `409 TOO_EARLY` (+`remainingSec`). 토큰 발급도 이때부터 가능
3. 토큰이 이 요청의 것이고 안 쓰였고 안 만료됨 (`400 INVALID_QR` / `QR_EXPIRED`). DB 에는 SHA-256 해시만 저장, 새 토큰을 만들면 이전 토큰은 폐기
4. **GPS 근접** — 도우미 위치가 토큰 발급 때의 요청자 위치와 `arrival_radius_m`(기본 100m) 이내 (`409 NOT_NEARBY`). 실패해도 토큰은 소모되지 않음
5. 토큰 사용 + 상태 변경 + 도우미 누적 횟수 +1 + 기록이 한 트랜잭션 → 같은 토큰을 동시에 여러 번 제출해도 한 번만 성공

완료되면 요청자에게 `request_completed` 알림이 실시간으로 갑니다. 포인트 지급은 6단계에서 같은 트랜잭션에 붙입니다 (`services/completion.js` 의 표시된 자리).

**NFC 참고:** 서버는 QR 이든 NFC 든 같은 토큰 문자열만 받습니다(`method` 는 기록용). 다만 폰끼리 NFC 로 토큰을 주고받는 건 **안드로이드만** 가능하고(요청자 폰이 카드처럼 동작), 아이폰은 NFC 를 "읽기"만 할 수 있어서 아이폰 요청자는 QR 을 써야 합니다. 그래서 QR 이 기본, NFC 는 안드로이드 보조 수단으로 8단계에서 붙입니다.

```bash
npm run test:step5    # 67개 검사 (서버를 켜 둔 상태에서)
```

## 6단계: 포인트 / 광고 / 환전

> `npm run db:init` 을 한 번 다시 실행하세요 (컬럼·설정값 추가. 기존 데이터와 **이미 조정한 설정값은 그대로**). 새 패키지는 없습니다.

### 돈의 흐름: 광고가 재원
```
도움 완료 ──► 도우미에게 +보상 포인트 (요청자는 차감 없음)
광고 시청 ──► +보너스 포인트, 광고 수익(원)을 ad_logs 에 기록        ← 포인트 지급 비용을 충당
포인트 ──► 환전 신청(현금/기프티콘) ──► 운영자 승인 ──► 지급
            └ 신청 전에 광고 1회 시청 필수 (환전 비용도 광고 수익으로)
```
- 포인트 **원장(point_ledger)** 이 유일한 진실이고 잔액 = 합계(SUM). 같은 요청의 보상은 DB UNIQUE 로 두 번 지급될 수 없고, 환전 차감은 사용자 행을 잠근 트랜잭션에서 해서 동시에 신청해도 잔액이 마이너스가 되지 않습니다.
- 도움 보상은 완료와 **같은 트랜잭션**에서 지급됩니다 (완료만 되고 지급이 빠지는 일 없음).

### API (모두 로그인 필요)
| 메서드/경로 | 설명 |
|---|---|
| `GET /points` | 잔액, 환전 조건(최소 1000P·100P 단위·하루 1회), 오늘 광고 보너스 사용량, `canExchangeNow` |
| `GET /points/history` | 포인트 내역 (`limit`≤50, `before` 커서) — `help_reward`/`ad_bonus`/`exchange`/`adjust` |
| `POST /ads/start` `{placement}` | `reward_bonus`(보너스용) / `exchange_gate`(환전용) → 광고 세션 토큰 |
| `POST /ads/complete` `{sessionId}` | 최소 5초 시청 후 인정. 세션은 **한 번만** 인정, 보너스는 하루 5회 |
| `POST /exchanges` `{type:'cash'\|'gifticon', points, adLogId}` | 환전 신청 (adLogId = 직전 15분 안에 본 `exchange_gate` 광고의 id) |
| `GET /exchanges` | 내 환전 내역 (지급 번호/기프티콘 코드는 `paid` 이후에만 보임) |

에러: `EXCHANGE_MIN`, `EXCHANGE_UNIT`(400) · `AD_REQUIRED`, `DAILY_EXCHANGE_LIMIT`, `DAILY_AD_LIMIT`(403) · `INSUFFICIENT_POINTS`, `AD_TOO_SHORT`, `AD_ALREADY_USED`(409) · `INVALID_AD_SESSION`, `AD_SESSION_EXPIRED`(400)

### 운영자 도구 (이 컴퓨터에서만)
```bash
npm run exchanges -- list pending     # 대기 중인 환전 신청
npm run exchanges -- approve 3        # 승인 (사용자에게 알림)
npm run exchanges -- pay 3            # 지급 완료 (기프티콘은 모의 코드 자동 생성)
npm run exchanges -- reject 3         # 거절 → 포인트 환불
npm run exchanges -- report           # 광고 수익 vs 지급한 포인트/보유 포인트 (광고가 비용을 충당하는지)
```

### 값 조정 (DB 의 app_settings, 서버 재시작 없이 바로 반영)
`ad_bonus_points`(10) · `ad_bonus_daily_limit`(5) · `ad_min_watch_seconds`(5) · `ad_revenue_won_per_view`(15) · `exchange_min_points`(1000) · `exchange_unit_points`(100) · `exchange_daily_limit`(1) · `exchange_ad_window_min`(15) · `point_value_won`(1)
도움 보상(기본 100P)은 요청의 `reward_points` 기본값입니다.

### 지금은 "모의"인 부분 (실제 서비스 전에 교체)
- **광고**: 서버는 "시작 후 5초 경과" 만 확인합니다. 실제 광고 SDK(AdMob 등)를 붙일 땐 광고 네트워크의 서버 검증(SSV) 콜백으로 시청을 확인하도록 `services/ads.js` 의 해당 자리만 바꾸면 됩니다 (세션 1회용/한도/장부 로직은 그대로).
- **현금/기프티콘 지급**: 외부 송금·기프티콘 서비스 연동 없이 운영자 승인·지급 "기록"까지만 처리합니다. 계좌번호 같은 금융 정보는 서버에 저장하지 않습니다.
- 포인트를 실제 현금으로 바꿔 주는 서비스는 법적 검토(전자금융/상품권 관련 규제)가 필요해서, 학교 프로젝트에서는 모의 상태로 두는 것을 권장합니다.

```bash
npm run test:step6    # 75개 검사 (서버를 켜 둔 상태에서, 광고 5초 시청 대기 포함 ~10초)
```

## 7단계: 등급 / 프리미엄 / 신고 / 차단 / 히든 카테고리 보강

### 등급 (누적 도움 횟수로 자동 승급)
브론즈(0) → 실버(10) → 골드(30) → 플래티넘(100). 하루 요청 한도는 3/4/5/7건.
도움이 **완료되는 트랜잭션 안에서** 누적 횟수 +1 과 승급이 함께 반영되고, 승급하면 알림(`tier_up`)이 갑니다. (`npm run db:init` 은 기준표를 바꿨을 때 기존 사용자 등급도 다시 맞춥니다)

### API (모두 로그인 필요)
| 메서드/경로 | 설명 |
|---|---|
| `GET /membership` | 현재 등급, 누적 횟수, 다음 등급까지 남은 횟수, 등급표, 프리미엄 상태 |
| `GET /premium` | 프리미엄 상태/플랜(월 30일 4,900원 · 연 365일 49,000원)/이모티콘 선택지 12개 |
| `POST /premium/checkout` `{plan:'month'\|'year'}` | 결제 대기 주문 (같은 플랜의 대기 주문이 있으면 그대로 돌려줌, 30분 유효) |
| `POST /premium/confirm` `{orderNo}` | **모의 결제 완료** → 프리미엄 기간 연장 (남은 기간 뒤에 이어 붙음) |
| `PUT /me/emoji` `{emoji:'🔥'\|null}` | 이름 옆 이모티콘 (프리미엄 활성 중에만, 목록에 있는 값만). 프리미엄이 끝나면 자동으로 숨겨짐 |
| `POST /reports` `{requestId, reason, detail?, alsoBlock?}` | 신고 — 그 요청의 요청자/도우미(였던 사람)만, **상대는 요청으로만 지정** |
| `POST /blocks` `{requestId}` · `GET /blocks` · `DELETE /blocks/:ref` | 차단/목록/해제. 사용자 id 를 받지도 돌려주지도 않음 (`ref` 로만 해제) |

신고 사유: `prank`(장난) `abuse` `spam` `fraud` `unsafe` `other`

### 신고·제재 규칙 (값은 app_settings 에서 서버 재시작 없이 조정)
- 같은 요청에 한 사람이 한 번만, 하루 `report_daily_limit`(5)건까지 → 허위 신고 도배 방지
- 신고 1건당 대상자 신뢰점수 `report_trust_penalty`(5) 차감
- 최근 `report_window_days`(30)일 안에 **서로 다른 신고자** `report_suspend_threshold`(3)명 → 자동 임시정지 `report_suspend_hours`(72)시간. 정지 근거가 된 신고는 "조치됨"으로 넘겨서, 정지가 풀린 뒤 신고 1건만으로 다시 정지되지 않습니다.
- 정지/영구정지 계정은 API 사용 불가, 그 사람의 대기 요청은 목록·검색에서 빠지고 직접 수락도 불가(없는 요청과 같은 404)
- 신고 응답에는 상대의 상태/정지 여부를 넣지 않습니다.
- 차단은 양방향으로 요청 목록·상세·알림에서 서로 안 보이게 합니다. 둘 사이에 **진행 중(수락/진행)** 도움이 있으면 차단할 수 없습니다(`BLOCK_WHILE_ACTIVE`) — 차단하면 도움이 중간에 멈추기 때문. 차단은 최대 `block_max_per_user`(200)명.
- 에러: `NO_COUNTERPART`·`BLOCK_WHILE_ACTIVE`·`ALREADY_REPORTED`·`ORDER_ALREADY_PAID`·`ORDER_EXPIRED`(409) · `DAILY_REPORT_LIMIT`·`BLOCK_LIMIT`·`PREMIUM_REQUIRED`(403) · `PAYMENT_NOT_CONFIGURED`(501)

### 운영자 도구 (이 컴퓨터에서만, 사용자는 닉네임으로 지정)
```bash
npm run moderate -- reports [pending|actioned|dismissed|all]   # 신고 목록
npm run moderate -- user 닉네임                                 # 상태/신뢰점수/받은 신고
npm run moderate -- dismiss 12      # 무혐의(허위 신고) → 신뢰점수 복구
npm run moderate -- action 12       # 신고 인정
npm run moderate -- suspend 닉네임 24   # 임시정지(시간)
npm run moderate -- ban 닉네임          # 영구정지
npm run moderate -- unban 닉네임        # 해제
```

### 히든 카테고리 — 이번 단계에서 더 단단하게
- **DB 트리거**: 앱 코드가 틀리거나 SQL 을 직접 실행해도 남성은 제한 카테고리 요청의 요청자/도우미가 될 수 없고, 제한 카테고리의 알림 설정 행도 만들 수 없습니다.
- **연속 번호 제거**: 요청 id 와 알림 id 는 `1,2,3…` 이 아니라 **시간순 무작위 id**(`utils/ids.js`)입니다. 연속 번호면 `5, 7` 처럼 빈 번호로 "안 보이는 글이 있다"는 사실이 새기 때문입니다.
- **신고/차단도 요청으로만 지정**: 사용자 id 를 받으면 id 를 바꿔 가며 존재 여부를 확인할 수 있어서, 요청을 통해서만 상대를 지정합니다. 남성이 히든 요청에 대해 어떤 API 를 호출해도 응답은 "없는 요청"과 완전히 같습니다(테스트가 상세/수락/시작/포기/취소/QR/완료/신고/차단 9개를 비교).

### 지금은 "모의"인 부분 (실제 서비스 전에 교체)
- **결제**: `POST /premium/confirm` 은 돈 없이 프리미엄을 켭니다. 개발 중에만 켜지며(`NODE_ENV=production` 이면 `MOCK_PAYMENT=1` 을 명시하지 않는 한 501), 서버 시작 때 경고가 출력됩니다. 실제 서비스에서는 앱스토어/구글 결제 영수증을 서버에서 검증한 뒤 같은 처리(기간 연장)를 호출하도록 바꿔야 합니다.
- **움직이는 이모티콘**: 서버는 이모티콘 문자만 저장하고, 움직이는 표시는 앱(8단계)에서 합니다.

```bash
npm run db:init       # 먼저! (프리미엄 주문 테이블, 트리거, 차단/신고 인덱스 추가)
npm run test:step7    # 184개 검사 (서버를 켜 둔 상태에서)
```

## 9단계: 회원가입/로그인 분리 · 그룹 이름 자동 생성 · 내가 보는 그룹 이름

### 회원가입 / 로그인
- 앱 첫 화면에서 **회원가입**(이름·생년월일·전화번호·성별·닉네임)과 **로그인**(이름·생년월일·전화번호)을 나눕니다.
- 로그인은 본인인증으로 기존 계정을 찾는 `POST /auth/recover` 를 씁니다. 다른 기기의 로그인은 해제되고, 닉네임·포인트·등급은 그대로입니다. 성별은 최초 인증 값이 유지됩니다.

### 그룹 이름은 사용자가 정하지 않는다
- 이 네트워크의 첫 가입자가 `POST /groups/join` 을 호출하면 서버가 이름을 만듭니다. 보낸 `name` 은 무시합니다.
- 앱이 보내는 좌표(`lat`, `lng`, 선택)를 소수 셋째 자리로 뭉개 OpenStreetMap(Nominatim)에서 **동네/구 이름만** 조회해 "역삼1동 이웃" 같은 이름을 만듭니다. 도로명·건물·우편번호는 쓰지 않고, 좌표는 저장하지 않습니다.
- 차단어 필터와 중복 회피를 거치고, 위치가 없거나 조회에 실패하면 "포근한 이웃" 같은 일반 이름이 됩니다(가입은 막히지 않음).
- 선택: `GROUP_NAMING_LLM=1` 과 `ANTHROPIC_API_KEY` 를 `.env` 에 넣으면 LLM 이 동네 이름을 다듬습니다(좌표는 보내지 않고, 결과는 같은 검증을 통과해야 채택). `GROUP_NAMING_GEOCODE=0` 이면 지오코딩을 끕니다. 상용에서는 유료 지도 API 로 교체하세요.

### 내가 보는 그룹 이름 (나에게만 보임)
- `PUT /groups/alias` `{ "name": "우리 기숙사" }` 로 내 화면의 그룹 이름을 바꾸고, `{ "name": null }` 이면 기본 이름으로 돌아갑니다.
- `group_members.alias` 에 사용자별로 저장되며 다른 멤버·가입 전 사용자에게는 어떤 응답에도 나가지 않습니다. 응답의 `group` 은 `name`(내가 보는 이름), `defaultName`, `customName`(없으면 null) 을 가집니다.

```bash
npm run db:init       # 먼저! (group_members.alias 컬럼 추가)
npm run test:step9    # 43개 검사 (서버를 켜 둔 상태에서)
```
