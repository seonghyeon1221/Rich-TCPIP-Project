# 리치(Rich) — 같은 학교·회사(같은 Wi-Fi) 사람끼리 가볍게 돕는 앱

같은 로컬 네트워크(Wi-Fi)에 있는 사람들이 하나의 그룹이 되어, 도움을 요청하고 수락하고 완료(일회용 QR)하면 포인트를 받는 앱입니다.
- **서버**: Node.js + Express + MySQL (이 폴더 `src/`, `db/`, `scripts/`)
- **앱**: Flutter, iOS / Android / (테스트용) 크롬 — 소스는 `app_src/`, 실제 프로젝트(`app/`)는 `tools/setup_app.sh` 가 만들어 줍니다
- 주요 기능: 그룹 자동 가입(Wi-Fi 그룹 자동 이름), 도움 요청/검색/실시간 알림, 일일 한도·최소 완료 시간, QR 완료, 포인트·광고·환전, 등급·프리미엄, 신고·차단, 비공개 카테고리
- 아직 **모의(mock)** 인 부분: 본인인증, 결제, 광고, 환전 지급 (각 단계 문서의 "지금은 모의인 부분" 참고), 원격 푸시 알림과 NFC 는 미구현

## 요구사항
- Node.js 18 이상
- MySQL **8.0.16 이상** (CHECK 제약 적용에 필요)

## 한 번에 켜고 끄기 (권장)

| | Windows | macOS |
|---|---|---|
| 켜기 | `start-server.bat` 더블클릭 | `start-server.command` 더블클릭 |
| 끄기 | `stop-server.bat` 더블클릭 | `stop-server.command` 더블클릭 |

켜기 스크립트가 순서대로 해 줍니다: Node.js·`.env` 확인 → (처음이면) `npm install` → DB 준비/업데이트(`npm run db:init`, 여러 번 해도 안전) → (Flutter 가 있고 웹 앱이 없으면) 크롬용 웹 앱 빌드 → 서버 실행.
서버가 켜지면 **이 PC 의 실제 Wi-Fi 주소**로 접속 주소를 보여 줍니다 (가상 어댑터·VPN 주소는 빼고, 인터넷으로 나가는 기본 경로의 주소를 고름):
```
  📱 폰 앱의 서버 주소      http://192.168.0.10:3000
  🌐 크롬으로 접속           https://192.168.0.10:3443   (처음 한 번 경고 → 고급 → 이동)
```
처음 쓰는 PC 라면 먼저 MySQL 을 설치·실행하고, `.env.example` 을 `.env` 로 복사해 값을 채우세요 (아래 "실행 순서" 참고).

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

## 크롬으로 같은 Wi-Fi 사람이 접속하기 (앱 설치 없이)

```bash
npm run web:build     # Flutter 웹 앱을 빌드 (app_src 를 고칠 때마다 다시)
npm start             # 서버가 웹 앱도 함께 내준다
```
- 서버를 켜면 접속 주소가 출력됩니다: **`https://<서버 PC 의 Wi-Fi IP>:3443`** — 같은 Wi-Fi 의 노트북·폰 크롬에서 이 주소로 열면 바로 앱이 뜹니다.
- 처음 한 번 "연결이 비공개로 설정되어 있지 않습니다" 경고가 뜹니다 → **고급 → (주소)(으)로 이동** 을 누르세요. 공인 인증서가 아니라 자체 서명 인증서라서 뜨는 경고입니다.
- 왜 https 인가: 크롬은 https(또는 이 PC 의 localhost)에서만 위치·카메라를 허용합니다. 요청 올리기·수락·완료에 위치가, QR 스캔에 카메라가 필요합니다. 그래서 다른 기기에서 `http://IP:3000` 으로 앱 페이지를 열면 자동으로 https 주소로 옮겨 줍니다(API 는 그대로 http 도 됨).
- 인증서는 처음 실행할 때 `secrets/https-*.pem` 으로 자동 생성됩니다(깃에 올라가지 않음, openssl 필요). Wi-Fi IP 가 바뀌어도 그대로 쓸 수 있습니다.
- 그룹은 접속한 기기의 IP 로 정해지므로, 크롬으로 들어와도 같은 Wi-Fi 여야 같은 그룹이 됩니다. 푸시 알림은 웹에서 쓰지 않고, 앱이 열려 있는 동안 실시간 알림으로 받습니다.
- QR 스캔 라이브러리와 이모티콘 폰트는 인터넷(jsDelivr, Google Fonts)에서 받아 오므로, 그 Wi-Fi 가 인터넷에 연결돼 있어야 합니다. (QR 은 코드 직접 입력으로도 완료할 수 있어요)
- macOS 에서 처음 켤 때 "node 가 들어오는 연결을 허용할까요?" 창이 뜨면 **허용** 을 누르세요.
- 포트 바꾸기: `.env` 에 `HTTPS_PORT=3443` (0 이면 https 끔). 웹 앱은 http 3000·https 3443 주소에서 열리면 그 주소를 서버로 자동 사용합니다.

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
| `npm run test:all` | **전체 자동 검사 (권장).** 푸시를 끄고 실제 Wi-Fi 그룹과 분리된 테스트 서버(포트 3101)를 직접 띄워서 돌린다. 평소 서버를 꺼 둘 필요 없음 |
| `npm run test:step2` … `test:step16` | 단계별 검사. ⚠ 평소 서버(npm start)에 대고 돌리면 테스트 요청이 실제 그룹에 올라가 멤버들 폰에 푸시가 간다 — `npm run test:all -- 3` 처럼 단계를 골라 쓰세요 |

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
- 학교·회사처럼 같은 Wi-Fi 를 쓰는 사람들의 그룹이라 위치(동네 이름)는 쓰지 않습니다. 이름은 네트워크 식별값 앞 4자리로 만든 **"Wi-Fi 그룹 A1B2"** 형식이고, 겹치면 번호를 붙입니다. 위치를 외부 서비스로 보내지 않습니다.
- 각자 보기 좋은 이름(예: "3층 개발팀", "도서관 열람실")은 아래 별칭으로 정합니다.

### 내가 보는 그룹 이름 (나에게만 보임)
- `PUT /groups/alias` `{ "name": "우리 기숙사" }` 로 내 화면의 그룹 이름을 바꾸고, `{ "name": null }` 이면 기본 이름으로 돌아갑니다.
- `group_members.alias` 에 사용자별로 저장되며 다른 멤버·가입 전 사용자에게는 어떤 응답에도 나가지 않습니다. 응답의 `group` 은 `name`(내가 보는 이름), `defaultName`, `customName`(없으면 null) 을 가집니다.

```bash
npm run db:init       # 먼저! (group_members.alias 컬럼 추가)
npm run test:step9    # 43개 검사 (서버를 켜 둔 상태에서)
```

## 10단계: 비밀번호 로그인
- **가입**: 본인인증 → 닉네임 → 비밀번호(영문+숫자 8~64자). 비밀번호는 `scrypt` + 사용자별 salt + 서버 비밀값(`PASSWORD_PEPPER`, `.env`)으로 해시해서 저장하고, 평문은 어디에도 남기지 않습니다. 앞뒤 공백도 그대로 비교합니다.
- **로그인**(`POST /auth/recover`): 본인인증 + 비밀번호. 앱 재설치/기기 변경 때 쓰며, 평소에는 자동 로그인(리프레시 토큰)입니다.
- **무차별 대입 방어**: 비밀번호를 `LOGIN_MAX_FAILS` 번 연속 틀리면 `LOGIN_LOCK_MINUTES` 분 동안 잠기고(429 `LOGIN_LOCKED`), 로그인 호출에는 분당 횟수 제한(`RECOVER_RATE_LIMIT_PER_MIN`)이 있습니다. 잠금 중에는 맞는 비밀번호도 거부합니다.
- **도입 전 가입자**: 비밀번호가 없는 기존 계정은 본인인증을 통과한 뒤 처음 입력한 비밀번호(규칙 검사)가 비밀번호로 저장됩니다. `verify-identity` 응답의 `passwordSet` 으로 구분합니다.
- **주의**: `PASSWORD_PEPPER` 를 바꾸면 기존 비밀번호가 모두 무효가 됩니다. 테스트: `npm run test:step10` (로그인 제한에 걸리면 알아서 기다립니다).
- 아직 없음: 비밀번호 변경/재설정 화면.

## 11단계: 약관 동의 · 만 14세 미만 차단 · 기기 3대 제한 · 설정 탭

### 약관 (회원가입 전에 반드시 읽고 동의)
- `GET /legal` (로그인 불필요) 이 약관 4종을 내려줍니다: 이용약관·개인정보 처리방침·위치기반서비스 이용약관(필수), 마케팅 수신(선택). 본문은 `src/legal/documents.js` 에서 관리하고, 내용을 바꾸면 `VERSION` 도 올려야 합니다.
- 앱은 각 문서를 끝까지 내려야 "읽었고 동의합니다" 가 켜집니다. 서버는 **현재 버전에 동의했는지**만 확인합니다(`CONSENT_REQUIRED`). "실제로 읽었는지"는 서버가 알 수 없으므로 읽기 강제는 앱 화면에서만 합니다.
- 동의 내역은 `user_consents` 에 문서·버전·동의 여부로 남습니다.
- 운영자 이름/연락처는 `.env` 의 `LEGAL_OPERATOR_NAME`, `LEGAL_CONTACT` 로 채웁니다(비어 있으면 약관에 안내 문구가 표시됨).
- **법률 자문이 아닙니다.** 실제 서비스 전에는 변호사 검토가 필요합니다.

### 만 14세 미만
- 개인정보보호법상 만 14세 미만은 법정대리인 동의가 필요하므로 가입을 받지 않습니다. 본인인증 단계에서 `UNDER_AGE`(403). 기준 나이는 `.env` 의 `MIN_SIGNUP_AGE`.

### 기기 최대 3대
- 계정당 로그인 가능 기기는 `.env` 의 `MAX_DEVICES_PER_USER`(3) 대. 로그인(recover)해도 다른 기기는 로그아웃되지 않습니다.
- 가득 찬 상태에서 새 기기가 로그인하면 `409 DEVICE_LIMIT` + 기기 목록이 오고, 앱에서 하나를 골라 `replaceDeviceId` 로 다시 요청하면 그 기기가 로그아웃되고 새 기기가 로그인됩니다. 비밀번호가 맞아야만 기기 목록을 알려 줍니다.
- `GET /me/devices`, `DELETE /me/devices/:id`(다른 기기 로그아웃, 실시간 연결도 끊김).

### 앱 화면
- 알림은 하단 탭 대신 각 화면 오른쪽 위 종 아이콘(안 읽은 개수 배지).
- 하단 4번째 탭은 **설정**: 계정, 로그인된 기기, 알림 설정, 차단 관리, 약관 및 정책, 서버 주소, 앱 버전, 로그아웃.
- 로그인 버튼 문구는 "로그인".
- 테스트: `npm run test:step11`

### 아직 없는 것
위치정보 이용 기록 보관, 개인정보 자동 파기. (회원 탈퇴·비밀번호 변경·약관 재동의는 16단계, OS 푸시는 14단계에서 구현)

## 12단계: 수락 확인 팝업 · 1:1 채팅

### 새 수락 흐름 (기존 기능은 그대로)
1. 도우미가 수락(`POST /requests/:id/accept`) — 지금까지처럼 바로 도우미로 지정되고 한도 검사·최소 완료 시간 계산도 그대로입니다.
2. 요청자에게 알림(`request_accepted`)이 가고, 앱은 **"OO님이 … 요청을 수락했습니다. 수락할까요?"** 팝업을 띄웁니다(수락/거절 중 하나를 골라야 닫힘). 앱이 꺼져 있었다면 다음에 켤 때 다시 묻습니다.
3. **수락** `POST /requests/:id/confirm` (요청자만, 여러 번 눌러도 안전) → `helperConfirmed=true`, 도우미에게 `request_confirmed` 알림, 1:1 채팅이 열리고 도우미가 `start` 할 수 있습니다. 확인 전 `start` 는 `409 NOT_CONFIRMED`.
4. **거절** `POST /requests/:id/reject` (요청자만, 확인 전에만) → 요청은 다시 `waiting`(마감 최소 30분 연장), 그 도우미는 같은 요청을 다시 수락할 수 없습니다(`request_rejections`), 도우미에게 `request_declined` 알림.
5. 요청자가 `.env` 의 `CONFIRM_TIMEOUT_MIN` 분 안에 확인하지 않으면 서버(1분 주기 정리 작업)가 수락을 자동 취소하고 다시 `waiting` 으로 돌립니다(양쪽에 알림). 이 경우 도우미는 다시 수락할 수 있습니다.
- 요청 응답(참여자만)에 `helperConfirmed` 가 추가됩니다. 확인은 `help_logs` 에 기록하지 않습니다(일일 수락 횟수 계산에 쓰이기 때문).

### 1:1 채팅 (요청 하나 = 요청자 ↔ 그 요청의 도우미)
- `GET /requests/:id/messages?after=&before=&limit=` (오래된 순), `POST /requests/:id/messages {body}`.
- 열리는 조건: 요청자가 확인한 뒤(`409 CHAT_NOT_AVAILABLE` 그 전까지). 쓰기는 수락/진행 중에만, 완료·취소 뒤에는 읽기 전용(`409 CHAT_CLOSED`). 차단 관계면 쓰기 불가.
- 참여자(요청자·도우미)만 접근 가능, 그 외는 403. 도우미가 바뀌면 이전 도우미와의 대화는 새 도우미(와 요청자)에게 보이지 않습니다(`chat_messages.helper_id`).
- 상대가 접속 중이면 WebSocket 으로 `{type:'chat', requestId, message}` 가 바로 갑니다. 꺼져 있으면 채팅방을 열 때 목록으로 받습니다(OS 푸시는 FCM 단계에서).
- 메시지는 1~1000자, 제어문자 제거, HTML 로 해석하지 않음. 전송 횟수는 `CHAT_RATE_LIMIT_PER_MIN`, 보관 기간은 `CHAT_RETENTION_DAYS`(지나면 서버가 1시간마다 삭제).
- 개인정보 처리방침/이용약관에 채팅 수집·보관·열람 범위를 추가했습니다(법률 검토 필요).
- 테스트: `npm run test:step12`

### 알려진 한계
앱이 꺼져 있을 때 오는 채팅 알림은 14단계(푸시)에서 추가했습니다. 메시지는 DB 에 암호화되어 저장되지만 종단간 암호화는 아닙니다(13단계 참고).

## 13단계: 채팅 암호화 저장 · 읽지 않은 채팅 표시

### 채팅 메시지는 DB 에 암호문으로만 저장
- AES-256-GCM. 키는 `.env` 의 `CHAT_ENCRYPTION_KEY`(16진수 64자). 소스 코드/DB 에는 없습니다. 생성: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
- 저장 형식 `[버전][IV 12][태그 16][암호문]` → `chat_messages.body_enc`. 메시지마다 IV 가 달라서 같은 문장도 매번 다른 값입니다. 평문 열(`body`)은 없습니다.
- 메시지 id/요청/도우미/보낸 사람을 함께 인증(AAD)하므로 DB 에서 암호문을 고치거나 다른 행으로 옮기면 그 메시지만 "[읽을 수 없는 메시지]" 로 보입니다(나머지 대화는 정상).
- `npm run db:init` 은 예전에 평문으로 쌓인 메시지를 암호화해서 옮기고 평문 열을 지웁니다(여러 번 실행해도 안전).
- **키를 바꾸거나 잃어버리면 기존 대화는 읽을 수 없습니다.** 키를 안전한 곳에 따로 백업해 두세요. (`PASSWORD_PEPPER` 와 같은 성격)
- **지켜 주는 것**: DB 파일/백업/SQL 덤프가 유출되는 경우. **지켜 주지 못하는 것**: 서버와 `.env` 를 함께 가진 사람(운영자)은 복호화할 수 있습니다. 서버가 읽을 수 없게 하려면 앱끼리 키를 주고받는 종단간 암호화(E2EE)가 필요하며, 그러면 신고 처리 때 서버가 대화를 확인할 수 없게 됩니다.

### 읽지 않은 채팅
- 읽은 위치를 `chat_reads` 에 저장하고, 내가 보내지 않았고 읽은 위치보다 새로운 메시지를 셉니다. 현재 도우미와의 대화만 세고, 차단 관계·확인 전·도우미가 바뀌기 전의 대화는 세지 않습니다.
- 요청 응답(참여자만)에 `chatUnread`, `GET /requests/chat-unread` → `{total, rooms:[{requestId, unread}]}`.
- 읽음 처리: 채팅 목록 조회(최신 쪽)·메시지를 보냈을 때·`POST /requests/:id/messages/read`(보고 있는 동안 도착한 메시지, 응답으로 새 합계). "이전 대화 더 보기"(`before`)는 읽음에 영향을 주지 않습니다.
- 실시간 `chat` 이벤트에 보낸 사람 닉네임(`from`)이 들어 있어, 다른 화면을 보고 있을 때 배너로 알릴 수 있습니다.
- 앱: 내 활동 탭 배지, 요청 목록의 "채팅 N", 상세 화면의 "채팅 (안 읽음 N)", 다른 화면에서 새 메시지 배너(보기 → 채팅방).
- 테스트: `npm run test:step13`

## 14단계: 푸시 알림 (FCM)

앱이 꺼져 있거나 백그라운드일 때도 OS 알림으로 알려 줍니다(새 요청, 수락, 시작/완료, 새 채팅 메시지 등). **Firebase 설정이 없으면 푸시만 꺼지고** 서버/앱은 지금처럼(앱 안 실시간 알림) 동작합니다.

### 어떻게 동작하나
- 앱이 로그인 후 FCM 토큰을 받아 서버에 등록합니다(`PUT /me/push-token`, 기기당 1개). 로그아웃하면 서버와 기기에서 토큰을 지웁니다(`DELETE /me/push-token`). 로그아웃/해제된 기기, 영구정지 계정에는 토큰이 남아 있어도 보내지 않습니다.
- 같은 폰에서 계정을 바꿔 로그인하면 토큰이 새 계정으로 옮겨집니다(이전 계정 알림이 뜨지 않음).
- **푸시에는 내용을 싣지 않습니다.** 구글/애플 서버를 거치기 때문에 제목(예: "도우미가 수락했어요")과 고정 문구, 이동용 번호만 보냅니다. 채팅 본문, 요청 제목·설명, 카테고리 이름(히든 포함)은 절대 들어가지 않고, 채팅은 "OO님이 메시지를 보냈어요."까지만 보입니다. 알림을 누르면 번호로 서버에서 내용을 받아 해당 화면(채팅방/요청 상세/수락 팝업)을 엽니다.
- 받을 사람은 기존 알림과 같은 규칙입니다(카테고리 알림 설정, 성별 전용 카테고리, 차단, 정지 반영). 앱이 앞에 떠 있으면 OS 알림은 뜨지 않고 기존처럼 앱 안 배너가 보입니다.
- 같은 요청/채팅방의 알림은 쌓이지 않고 하나로 교체됩니다(collapse key). FCM 이 "없는 토큰"이라고 하면 그 토큰은 자동 삭제됩니다.
- API: `PUT /me/push-token {token, platform:"android"|"ios"}`, `DELETE /me/push-token`, `POST /me/push-test`(내 기기로만 시험 푸시, 서버에 FCM 설정이 있어야 함)
- 약관/개인정보 처리방침에 푸시 토큰 수집과 구글·애플로의 전달(국외 이전)을 추가했습니다. 실서비스 전에는 법률 검토가 필요합니다.

### 푸시 알림 켜기 (직접 해야 하는 설정)
Firebase 프로젝트는 제가 대신 만들 수 없습니다. 아래 순서로 한 번만 하면 됩니다. **여기서 받는 두 파일은 비밀 값이라 절대 깃허브에 올리면 안 됩니다**(`.gitignore` 에 이미 들어 있음).
1. https://console.firebase.google.com 에서 프로젝트를 만들고(애널리틱스는 꺼도 됩니다), Android 앱을 추가합니다. 패키지 이름은 **`com.rich.rich_app`**.
2. `google-services.json` 을 내려받아 **`app/android/app/google-services.json`** 에 둡니다(`app/` 는 setup_app.sh 가 만든 폴더).
3. 프로젝트 설정 > 서비스 계정 > "새 비공개 키 생성" 으로 받은 JSON 을 **프로젝트 폴더 밖**(예: `~/.rich-secrets/fcm-service-account.json`)에 두고 `chmod 600` 합니다.
4. 서버 `.env` 에 그 파일의 **절대 경로**를 적습니다: `FCM_SERVICE_ACCOUNT_PATH=/Users/<이름>/.rich-secrets/fcm-service-account.json`
5. `npm run push:check` — 인증이 되는지 검증 전용(실제 알림 없음)으로 확인합니다. 서버를 다시 시작하면 "푸시 알림(FCM) 켜짐" 이 보입니다.
6. `bash tools/setup_app.sh` — `google-services.json` 이 있으면 Gradle 에 플러그인을 자동으로 추가합니다. 그 뒤 실제 안드로이드 폰/에뮬레이터(Google Play 포함 이미지)에서 실행하고 로그인한 다음, 앱을 완전히 닫고 다른 계정으로 수락/채팅을 해 보세요. 시험은 `POST /me/push-test` 로도 할 수 있습니다.

### iOS 는 추가 조건이 있습니다
- Apple Developer Program(유료) 계정에서 APNs 인증 키(.p8)를 만들어 Firebase 콘솔(프로젝트 설정 > 클라우드 메시징)에 올리고, `GoogleService-Info.plist` 를 Xcode 의 Runner 에 추가하며, Runner 의 Signing & Capabilities 에서 **Push Notifications** 와 Background Modes(Remote notifications)를 켜야 합니다. 이 부분은 Xcode 설정이라 스크립트로 자동화하지 않았습니다.
- iOS 시뮬레이터는 FCM 푸시를 받지 못합니다. 데모는 안드로이드로 먼저 확인하는 것을 권합니다.
- 웹(크롬)과 데스크톱에서는 푸시를 쓰지 않습니다(앱 안 알림만).

### 알려진 한계
- 안드로이드는 기본 알림 채널을 쓰므로 알림이 화면 위에 크게 뜨지 않고 상단 바에만 쌓일 수 있습니다(중요도 높은 채널은 flutter_local_notifications 도입 때 추가).
- 개발 서버는 같은 Wi-Fi 안의 http 입니다. FCM 서버(구글)와의 통신은 서버가 인터넷에 연결돼 있어야 합니다.
- 테스트: `npm run test:step14` (실제 FCM 은 부르지 않고 가짜 발송기로 대상·내용을 검증)

## 15단계: 앱 전체 재설계 (현황판 · 도우미 성공률 · 그룹 랭킹 · 업적 배지 · 다크/라이트)

### 새 화면 구성
- 아래 탭(폰) / 위쪽 메뉴(크롬 등 넓은 화면): **현황 · 요청 · 내 활동 · 내 정보 · 설정**
- **현황**: 우리 그룹 오늘의 대기/진행/완료 현황판(상태 알약 · LIVE 표시) + **그룹 랭킹**(이번 주/이번 달/전체). 폰에서는 위쪽 탭, 넓은 화면에서는 2열.
- **요청**: 넓은 화면에서는 왼쪽 목록 + 오른쪽 상세 2열.
- **내 정보**: 프로필 · 포인트 · **내 도우미 성공률**(75% 처럼 퍼센트로 표시) · **업적 배지** · 오늘 사용량 · 등급/차단.
- 요청자가 도우미 수락을 확인하는 팝업과 요청 상세에는 그 **도우미의 성공률**이 같이 보인다.
- 색은 **기기 설정(라이트/다크)을 따라간다.** 설정 > 화면 모드에서 라이트/다크로 고정할 수도 있다.

### 서버 API
| API | 설명 |
|---|---|
| `GET /me/stats` | 내 성공률(수락 수/완료/놓침/진행/평균 수락·완료 시간/최근 결과/받은 포인트)과 배지 목록 |
| `GET /requests/board` | 우리 그룹 오늘의 현황판(대기/진행/오늘 완료). 요약 숫자 + 최대 40건 |
| `GET /requests/:id/helper-stats` | 이 요청을 수락한 도우미의 성공률 (요청자·그 도우미 본인만, 제3자는 404) |
| `GET /groups/ranking?period=week\|month\|all` | 그룹 랭킹 (닉네임 · 횟수만) + 내 순위(me) |
| `PUT /me/ranking-visibility` `{hidden}` | 랭킹에서 내 이름 숨기기 |

### 계산 규칙
- **성공률 = 완료 ÷ (완료 + 놓침)**. 수락했지만 아직 진행 중인 건은 분모에서 뺀다. 놓침 = 포기 / 요청자 거절 / 취소 / 마감.
- 배지는 DB 에 저장하지 않고 기록에서 매번 계산한다 (`src/services/stats.js` 의 `BADGE_DEFS` 한 곳): 첫 도움, 든든한 도우미(10), 그룹의 영웅(50), 번개 도우미, 100% 달성, 올빼미, 꾸준함.

### 개인정보
- 현황판: 남의 진행/완료 요청은 카테고리·보상만 (제목·닉네임 비공개). 정확한 위치는 없다. 성별 제한 카테고리와 차단 관계는 기존 가시성 규칙(`VISIBLE_FROM`)을 그대로 쓴다.
- 랭킹: 닉네임과 횟수만. "숨기기"를 켜면 다른 사람 순위표에서 사라지고, 남은 사람끼리 순위를 다시 매겨서 숨긴 사람이 순위 틈으로 드러나지 않는다. 내 순위는 나에게만 보인다.
- 약관/개인정보 처리방침에 위 내용을 추가했다 (문서 버전 2026-11-25).

### 테스트
`npm run test:step15` (51개) — 성공률 계산, 배지, 공개 범위(제3자/성별 제한/차단/그룹 미가입), 랭킹 동점·숨기기.

### 알려진 한계
- 다크/라이트 전환은 화면 전체를 다시 그리는 방식이다 (전환 순간 잠깐 깜빡일 수 있음).
- 크롬 창 크기를 위쪽 메뉴 기준(840px) 경계 넘나들면 탭 안의 스크롤 위치가 초기화된다.

## 16단계: 후기·별점 · 팁 · 단골 도우미 · 요청 수정/다시 올리기 · 계정(탈퇴·비밀번호 변경·약관 재동의) · 메뉴 정리

### 서버 API (모두 로그인 필요)
| API | 설명 |
|---|---|
| `GET /requests/:id/feedback` | 완료된 요청의 후기·팁·단골 상태 (참여자만, 제3자는 404) |
| `POST /requests/:id/review` `{rating 1~5, comment?≤100자}` | 완료 후 14일 안에 서로 한 번씩. 후기 본문은 받은 사람에게만 보인다 |
| `POST /requests/:id/tip` `{points}` | 요청자 → 도우미. 50/100/300/500P 중 하나, 완료 후 7일 안에 요청당 한 번 |
| `POST/DELETE /requests/:id/favorite` | 요청자가 도우미를 단골로 저장/해제 |
| `GET /favorites`, `DELETE /favorites/:id` | 내 단골 목록(공개 성공률·별점 포함, 사용자 id 없음) |
| `GET /me/reviews` | 내가 받은 후기와 도우미 평균 별점 (작성자는 알려 주지 않음) |
| `PATCH /requests/:id` `{title?, description?, extendMinutes?}` | 대기 중인 내 요청 수정, 마감 연장(등록 후 최대 24시간) |
| `POST /requests/:id/repost` | 취소/마감된 내 요청을 같은 내용으로 다시 올리기 |
| `POST /requests` `callFavorites:true` | 단골 도우미에게 "단골 요청" 알림을 먼저 (나머지 멤버는 평소 알림) |
| `GET /requests?status=a,b` | 상태를 쉼표로 여러 개 (내 활동 필터용) |
| `PUT /me/password` `{currentPassword,newPassword}` | 비밀번호 변경. 성공하면 이 기기를 뺀 다른 기기는 로그아웃 |
| `DELETE /me` `{password, confirm:true}` | 앱 안 탈퇴 |
| `GET /legal/status`, `POST /legal/consent` | 약관 버전이 올라갔을 때 재동의 (`GET /me` 의 `consentNeeded`) |

### 규칙
- **별점**: 도우미로 받은 별점만 "도우미 성공률 카드"의 평균에 들어간다. 요청자로 받은 별점은 평균에 안 들어간다. 후기 5개 이상 + 평균 4.5 이상이면 배지 "별점 만점".
- **팁**: 이미 가진 포인트를 옮기는 것이라 새 포인트가 생기지 않는다(합계 0). 두 사용자 행을 id 순서로 잠근 트랜잭션에서 이체하고, 원장의 UNIQUE(user, reason, request)가 중복 팁을 막는다. 동시에 두 번 눌러도 한 번만 성공.
- **탈퇴**: 진행 중인 도움(수락/진행 중)이나 처리 중인 환전이 있으면 409. 올려 둔 대기 요청은 자동 취소.
  - 바로 지움: 이름, 본인인증 값(무작위 값으로 교체), 비밀번호, 기기/푸시, 알림, 그룹 가입, 차단·단골 목록, 내가 보낸 채팅, 이모티콘/프리미엄, 내가 올린 요청의 좌표·상세 설명·완료 토큰
  - 익명으로 남김: 요청/완료 기록, 포인트 원장, 후기, 신고 (닉네임 "탈퇴회원<번호>"). 같은 사람이 다시 가입할 수는 있지만 기록은 이어지지 않는다.
- **약관 재동의**: 약관 버전을 올리면(현재 2026-11-26) 앱이 "약관이 바뀌었어요" 화면으로 막고, 필수 문서를 읽고 동의해야 계속 쓸 수 있다. 서버는 `consentNeeded` 로 알려 줄 뿐 API 를 막지는 않는다 (앱이 막는다).

### 앱 화면 정리
- **내 정보**: 차단 관리 제거(설정 > 개인정보 및 안전에만 둠). 받은 후기 · 단골 도우미 카드 추가. 포인트/프리미엄에는 "시연용" 표시.
- **설정**: "계정 관리"(비밀번호 변경 · 로그인된 기기 · 회원 탈퇴) 신설, 서버 주소는 접힌 "개발자 옵션" 안으로.
- **내 활동**: 상태 필터(전체/진행 중/완료/취소·마감).
- **요청 상세**: 대기 중이면 내용 수정·마감 늘리기, 취소/마감이면 "같은 내용으로 다시 올리기", 완료되면 "도움은 어땠나요?" 카드(별점·후기·팁·단골).
- **요청 작성**: 단골 도우미가 있으면 "단골 도우미에게 먼저 알리기" 스위치.
- 포인트/환전/프리미엄 화면 맨 위에 "시연용" 안내 띠.

### 테스트
`npm run test:step16` (108개) — 후기 규칙, 팁 이체·중복·동시성, 단골·알림 분리, 수정/연장/다시 올리기, 비밀번호 변경, 약관 재동의, 탈퇴(익명화·재가입).
이미 만들어진 DB 는 `npm run db:init` 한 번 실행 (users.deleted_at, ENUM 값 추가, favorite_helpers 테이블).

### 알려진 한계
- 관리자 화면(신고 처리 웹), 주간 미션/연속 기록, 카테고리 그룹화, 방해금지 시간대는 아직 없다.
- 팁/포인트는 시연용이다 (실제 환전 없음).
- 앱 화면은 Flutter 분석기(`flutter analyze`)를 이 환경에서 돌릴 수 없어 괄호·const 점검만 했다. `bash tools/build_app.sh` 에서 오류가 나면 알려 주세요.
