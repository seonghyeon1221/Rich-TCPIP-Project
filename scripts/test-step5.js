'use strict';
/**
 * 5단계 자동 테스트 — 서버가 실행 중이어야 합니다 (다른 터미널에서 npm start)
 *   npm run test:step5
 * 테스트가 만든 사용자/요청/토큰/그룹은 마지막에 삭제합니다 (기존 데이터는 건드리지 않음).
 * ※ 요청 등록은 IP 당 분당 30회 제한이라, 한도에 닿으면 자동으로 잠깐 기다렸다가 이어갑니다.
 */
const crypto = require('crypto');
const WebSocket = require('ws');
const { pool, closePool } = require('../src/db');
const { resolveNetwork } = require('../src/utils/network');
const { sha256 } = require('../src/utils/tokens');

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const HID = process.env.HIDDEN_CATEGORY_CODE; // .env 에서 읽음 (코드에 값을 두지 않는다)
const HIDN = process.env.HIDDEN_CATEGORY_NAME;
if (!HID || !HIDN || process.env.HIDDEN_CATEGORY_GENDER !== 'F') { console.error('테스트는 .env 의 HIDDEN_CATEGORY_CODE/NAME 과 HIDDEN_CATEGORY_GENDER=F 를 가정합니다.'); process.exit(1); }
const PW = 'Test1234pw';
const CONSENTS = (() => { const V = require('../src/legal/documents').VERSION; return { terms: V, privacy: V, location: V, age14: true, marketing: false }; })(); // 약관 동의(현재 버전) // 테스트 계정 공통 비밀번호
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const WS_URL = BASE.replace(/^http/, 'ws') + '/ws';
let pass = 0;
let failed = 0;

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log(`  ✅ ${name}`);
  } else {
    failed += 1;
    const d = detail === undefined ? '' : `  → ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`;
    console.log(`  ❌ ${name}${d}`);
  }
}
const section = (t) => console.log(`\n■ ${t}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (n) => crypto.randomBytes(n).toString('hex');
const errCode = (r) => r.data && r.data.error && r.data.error.code;
const dump = (r) => JSON.stringify(r.data);

async function api(method, path, { json, token } = {}) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const headers = {};
    if (json !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(BASE + path, { method, headers, body: json !== undefined ? JSON.stringify(json) : undefined });
    let data = null;
    try { data = await res.json(); } catch { /* 본문 없음 */ }
    if (res.status === 429 && attempt === 0) {
      await sleep((Number(res.headers.get('retry-after')) || 5) * 1000 + 300);
      continue;
    }
    return { status: res.status, data };
  }
  return null;
}

async function signup(gender, label) {
  const u = {
    name: 'Tester', birth: '20050315', gender,
    phone: '010' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'),
    nickname: label + rnd(3), deviceUuid: 'dev-' + rnd(12),
  };
  const v = await api('POST', '/auth/verify-identity', { json: u });
  const r = await api('POST', '/auth/register', { json: { verificationToken: v.data.verificationToken, nickname: u.nickname, password: PW, consents: CONSENTS, deviceUuid: u.deviceUuid } });
  if (r.status !== 201) throw new Error(`가입 실패(${label}): ${dump(r)}`);
  return { id: r.data.user.id, token: r.data.accessToken, nickname: u.nickname, label };
}

const CITY = { lat: 37.5665, lng: 126.978 };
const NEAR = { lat: CITY.lat + 0.0001, lng: CITY.lng }; // 약 11m
const FAR = { lat: CITY.lat + 0.01, lng: CITY.lng }; // 약 1.1km

async function main() {
  try {
    const h = await api('GET', '/health');
    if (h.status !== 200) throw new Error(`status ${h.status}`);
  } catch (e) {
    console.error(`서버에 연결할 수 없습니다 (${BASE}): ${e.message}\n→ 다른 터미널에서 npm start 를 먼저 실행하세요.`);
    process.exit(2);
  }

  const lo = resolveNetwork('127.0.0.1');
  const [pre] = await pool.query('SELECT id FROM local_groups WHERE network_hash = ?', [lo.hash]);
  const preExisting = pre.length > 0;
  const tag = 'tg' + rnd(3);
  const T = (s) => `${tag} ${s}`;
  const users = [];
  const sockets = [];
  let ok = false;

  const mk = async (gender, label) => {
    const u = await signup(gender, label);
    users.push(u.id);
    const j = await api('POST', '/groups/join', { token: u.token, json: { name: 'Test Group' } });
    if (j.status !== 201 && j.status !== 200) throw new Error(`그룹 가입 실패: ${dump(j)}`);
    return u;
  };
  const post = (u, json) => api('POST', '/requests', { token: u.token, json: { category: 'errand', lat: CITY.lat, lng: CITY.lng, ...json } });
  const accept = (u, id, loc = CITY) => api('POST', `/requests/${id}/accept`, { token: u.token, json: loc });
  const me = async (u) => (await api('GET', '/me', { token: u.token })).data;

  try {
    const Q = await mk('F', 'Q');
    const R = await mk('F', 'R');
    const A = await mk('F', 'A');
    const C = await mk('F', 'C');
    const E = await mk('F', 'E');
    const B = await mk('M', 'B');
    const H = await mk('M', 'H');
    const X = await mk('F', 'X');
    const Y = await mk('M', 'Y');
    const Z = await mk('M', 'Z');

    section('1. 하루 요청 등록 한도 (브론즈 3건, 프리미엄 무제한)');
    let m = await me(Q);
    check('/me 에 오늘 사용량: 한도 3, 사용 0', m.limits && m.limits.request.limit === 3 && m.limits.request.used === 0 && m.limits.request.remaining === 3, m.limits);
    check('/me 에 도움 수락 한도도 표시 (기본 5)', m.limits.helpAccept.limit === 5 && m.limits.helpAccept.remaining === 5, m.limits);
    check('초기화 시각은 내일 0시(+09:00)', /^\d{4}-\d\d-\d\dT00:00:00[+-]\d\d:\d\d$/.test(m.limits.resetAt) && Date.parse(m.limits.resetAt) > Date.now() && Date.parse(m.limits.resetAt) - Date.now() <= 24 * 3600 * 1000, m.limits.resetAt);
    const q = [];
    for (let i = 1; i <= 3; i += 1) {
      const r = await post(Q, { title: T(`Q${i}`) });
      check(`Q 요청 ${i}/3 → 201`, r.status === 201, r.data);
      q.push(r.data.request);
    }
    let r = await post(Q, { title: T('Q4') });
    check('4번째 → 403 DAILY_REQUEST_LIMIT (+한도/사용/초기화 시각)', r.status === 403 && errCode(r) === 'DAILY_REQUEST_LIMIT' && r.data.error.limit === 3 && r.data.error.used === 3 && !!r.data.error.resetAt, r.data);
    m = await me(Q);
    check('/me 사용량 3, 남은 0', m.limits.request.used === 3 && m.limits.request.remaining === 0, m.limits);
    await pool.query("UPDATE help_requests SET status = 'expired' WHERE id = ?", [q[0].id]);
    r = await post(Q, { title: T('Q5 마감 하나 빠짐') });
    check('마감(expired)된 요청은 세지 않음 → 다시 등록 가능', r.status === 201, r.data);
    r = await post(Q, { title: T('Q6') });
    check('다시 한도 → 403', r.status === 403 && errCode(r) === 'DAILY_REQUEST_LIMIT', r.data);
    await api('POST', `/requests/${q[1].id}/cancel`, { token: Q.token, json: {} });
    m = await me(Q);
    check('취소한 요청은 계속 셈 (등록 후 취소 반복 방지)', m.limits.request.used === 3, m.limits);
    await pool.query('UPDATE users SET premium_until = NOW() + INTERVAL 1 DAY WHERE id = ?', [Q.id]);
    r = await post(Q, { title: T('프리미엄 1') });
    const r2 = await post(Q, { title: T('프리미엄 2') });
    check('프리미엄 → 한도 없이 등록 가능', r.status === 201 && r2.status === 201, [r.data, r2.data]);
    m = await me(Q);
    check('/me: 프리미엄은 한도/남은 횟수가 null (무제한)', m.limits.request.limit === null && m.limits.request.remaining === null, m.limits);
    await pool.query('UPDATE users SET premium_until = NOW() - INTERVAL 1 MINUTE WHERE id = ?', [Q.id]);
    r = await post(Q, { title: T('프리미엄 끝난 뒤') });
    check('프리미엄이 끝나면 다시 한도 적용 → 403', r.status === 403 && errCode(r) === 'DAILY_REQUEST_LIMIT', r.data);
    await pool.query("UPDATE users SET tier_code = 'silver' WHERE id = ?", [Q.id]);
    m = await me(Q);
    check('실버 등급은 하루 4건', m.limits.request.limit === 4, m.limits);
    await pool.query('UPDATE users SET tier_code = "bronze" WHERE id = ?', [Q.id]);
    await pool.query('UPDATE help_requests SET created_at = created_at - INTERVAL 1 DAY WHERE requester_id = ?', [Q.id]);
    m = await me(Q);
    r = await post(Q, { title: T('다음 날') });
    check('어제 등록한 요청은 오늘 한도에 안 셈 (날짜가 바뀌면 초기화)', m.limits.request.used === 0 && r.status === 201, [m.limits, r.data]);

    const par = await Promise.all(Array.from({ length: 5 }, (_, i) => post(R, { title: T(`R${i}`) })));
    check('동시에 5건 등록 → 정확히 3건만 성공 (한도 초과 불가)', par.filter((x) => x.status === 201).length === 3 && par.filter((x) => x.status === 403 && errCode(x) === 'DAILY_REQUEST_LIMIT').length === 2, par.map((x) => x.status));
    const [[rc]] = await pool.query('SELECT COUNT(*) AS n FROM help_requests WHERE requester_id = ?', [R.id]);
    check('DB 에도 3건만 저장', Number(rc.n) === 3, rc);

    section('2. 하루 도움 수락 한도 / 같은 두 사람 한도');
    const a = [];
    for (let i = 1; i <= 3; i += 1) a.push((await post(A, { title: T(`A${i}`) })).data.request);
    r = await accept(B, a[0].id);
    const r1 = r;
    r = await accept(B, a[1].id);
    check('B 가 A 의 요청 2건 수락 → 200, 200', r1.status === 200 && r.status === 200, [r1.data, r.data]);
    m = await me(B);
    check('/me: B 의 오늘 도움 수락 사용 2, 남은 3', m.limits.helpAccept.used === 2 && m.limits.helpAccept.remaining === 3, m.limits);
    r = await accept(B, a[2].id);
    check('같은 사람(A)의 3번째 → 403 PAIR_DAILY_LIMIT', r.status === 403 && errCode(r) === 'PAIR_DAILY_LIMIT' && r.data.error.limit === 2, r.data);
    const [[st]] = await pool.query('SELECT status FROM help_requests WHERE id = ?', [a[2].id]);
    check('거절된 수락은 상태를 바꾸지 않음 (waiting)', st.status === 'waiting', st);
    const b1 = (await post(B, { title: T('B1') })).data.request;
    r = await accept(A, b1.id);
    check('반대 방향(A 가 B 의 요청 수락)도 같은 두 사람으로 합산 → 403', r.status === 403 && errCode(r) === 'PAIR_DAILY_LIMIT', r.data);
    await api('POST', `/requests/${a[0].id}/withdraw`, { token: B.token, json: {} });
    r = await accept(B, a[0].id);
    check('수락 후 포기했다가 다시 수락해도 횟수는 그대로 셈 → 403', r.status === 403 && errCode(r) === 'PAIR_DAILY_LIMIT', r.data);

    const c = [];
    for (let i = 1; i <= 3; i += 1) c.push((await post(C, { title: T(`C${i}`) })).data.request);
    const e = [];
    for (let i = 1; i <= 2; i += 1) e.push((await post(E, { title: T(`E${i}`) })).data.request);
    const seq = [c[0], c[1], e[0], e[1], a[2]];
    const rs = [];
    for (const x of seq) rs.push(await accept(H, x.id));
    check('H 가 서로 다른 요청자 3명의 요청 5건 수락 → 전부 200', rs.every((x) => x.status === 200), rs.map((x) => x.status));
    r = await accept(H, c[2].id);
    check('6번째 → 403 DAILY_HELP_LIMIT (한도 5)', r.status === 403 && errCode(r) === 'DAILY_HELP_LIMIT' && r.data.error.limit === 5 && r.data.error.used === 5, r.data);
    r = await accept(H, c[0].id);
    check('이미 다른 사람이 수락한 요청은 한도보다 먼저 409 로 안내', r.status === 409 && errCode(r) === 'REQUEST_UNAVAILABLE', r.data);
    m = await me(H);
    check('/me: H 의 남은 횟수 0', m.limits.helpAccept.remaining === 0, m.limits);
    await pool.query('UPDATE help_logs SET created_at = created_at - INTERVAL 1 DAY WHERE actor_id = ?', [H.id]);
    r = await accept(H, c[2].id);
    check('날짜가 바뀌면(어제 기록) 다시 수락 가능', r.status === 200, r.data);

    section('3. 도움 완료: 최소 시간 / 일회용 QR·NFC / GPS 근접');
    const wsX = await new Promise((resolve, reject) => {
      const w = new WebSocket(WS_URL);
      const c0 = { ws: w, msgs: [] };
      w.on('message', (raw) => c0.msgs.push(JSON.parse(raw.toString())));
      w.on('open', () => { w.send(JSON.stringify({ type: 'auth', token: X.token })); resolve(c0); });
      w.on('error', reject);
    });
    sockets.push(wsX.ws);

    const x1 = (await post(X, { title: T('완료 테스트 X1') })).data.request;
    const dummy = '000000'; // 형식은 맞는 완료 코드 (최소 시간 검사가 먼저 걸리는지 보려고)
    await accept(Y, x1.id);
    r = await api('POST', `/requests/${x1.id}/complete`, { token: Y.token, json: { token: dummy, ...NEAR } });
    check('시작 전(accepted)에는 완료 불가 → 409 INVALID_STATE', r.status === 409 && errCode(r) === 'INVALID_STATE', r.data);
    r = await api('POST', `/requests/${x1.id}/qr`, { token: X.token, json: CITY });
    check('시작 전에는 토큰도 못 만듦 → 409 INVALID_STATE', r.status === 409 && errCode(r) === 'INVALID_STATE', r.data);
    await api('POST', `/requests/${x1.id}/confirm`, { token: X.token, json: {} });
    await api('POST', `/requests/${x1.id}/start`, { token: Y.token, json: {} });
    r = await api('POST', `/requests/${x1.id}/qr`, { token: X.token, json: CITY });
    check('최소 완료 시각 전 토큰 발급 → 409 TOO_EARLY (+남은 초)', r.status === 409 && errCode(r) === 'TOO_EARLY' && r.data.error.remainingSec > 0 && r.data.error.remainingSec <= 200 && !!r.data.error.minCompleteAt, r.data);
    r = await api('POST', `/requests/${x1.id}/complete`, { token: Y.token, json: { token: dummy, ...NEAR } });
    check('최소 완료 시각 전 완료 시도 → 409 TOO_EARLY', r.status === 409 && errCode(r) === 'TOO_EARLY', r.data);
    await pool.query('UPDATE help_requests SET min_complete_at = NOW() - INTERVAL 1 SECOND WHERE id = ?', [x1.id]);

    r = await api('POST', `/requests/${x1.id}/qr`, { token: Y.token, json: CITY });
    check('도우미는 토큰을 만들 수 없음 → 403', r.status === 403, r.data);
    r = await api('POST', `/requests/${x1.id}/qr`, { token: Z.token, json: CITY });
    check('제3자도 토큰을 만들 수 없음 → 403', r.status === 403, r.data);
    r = await api('POST', `/requests/${x1.id}/qr`, { token: X.token, json: {} });
    check('토큰 발급에 위치 없음 → 400', r.status === 400, r.data);
    r = await api('POST', `/requests/${x1.id}/qr`, { token: X.token, json: { lat: 200, lng: 1 } });
    check('토큰 발급 위치 범위 이상 → 400', r.status === 400, r.data);
    r = await api('POST', `/requests/${x1.id}/qr`, { token: X.token, json: CITY });
    const qr1 = r.data.qr;
    check('요청자가 완료 코드 발급 → 201 (숫자 6자리, 만료 시각, 60초)', r.status === 201 && /^\d{6}$/.test(qr1.token) && qr1.ttlSeconds === 60 && Math.abs(Date.parse(qr1.expiresAt) - Date.now() - 60000) < 5000, r.data);
    const [[pl]] = await pool.query('SELECT COUNT(*) AS n FROM qr_tokens WHERE token_hash = ?', [qr1.token]);
    const ch = (code, id = x1.id) => sha256(`${id}:${code}`); // 6자리는 요청끼리 겹칠 수 있어 요청 번호를 섞어 해시
    const [[hs]] = await pool.query('SELECT COUNT(*) AS n FROM qr_tokens WHERE token_hash = ?', [ch(qr1.token)]);
    check('DB 에는 토큰 원문이 아니라 SHA-256 해시만 저장', Number(pl.n) === 0 && Number(hs.n) === 1, [pl, hs]);
    r = await api('POST', `/requests/${x1.id}/qr`, { token: X.token, json: CITY });
    const qr2 = r.data.qr;
    check('토큰은 매번 다른 값', qr2.token !== qr1.token);
    const [[nt]] = await pool.query('SELECT COUNT(*) AS n FROM qr_tokens WHERE request_id = ? AND used_at IS NULL', [x1.id]);
    check('새 토큰을 만들면 이전 토큰은 폐기 (유효 토큰 1개)', Number(nt.n) === 1, nt);
    r = await api('POST', `/requests/${x1.id}/complete`, { token: Y.token, json: { token: qr1.token, ...NEAR } });
    check('폐기된 이전 토큰으로 완료 → 400 INVALID_QR', r.status === 400 && errCode(r) === 'INVALID_QR', r.data);

    const complete = (u, json, id = x1.id) => api('POST', `/requests/${id}/complete`, { token: u.token, json });
    r = await complete(Z, { token: qr2.token, ...NEAR });
    check('제3자가 토큰으로 완료 시도 → 403', r.status === 403, r.data);
    r = await complete(X, { token: qr2.token, ...NEAR });
    check('요청자 본인이 완료 시도 → 403 (도우미만 가능)', r.status === 403, r.data);
    r = await complete(Y, { ...NEAR });
    check('토큰 없음 → 400 INVALID_QR', r.status === 400 && errCode(r) === 'INVALID_QR', r.data);
    r = await complete(Y, { token: 12345, ...NEAR });
    check('토큰 형식 이상(숫자) → 400', r.status === 400, r.data);
    r = await complete(Y, { token: 'short', ...NEAR });
    check('토큰 형식 이상(너무 짧음) → 400', r.status === 400, r.data);
    r = await complete(Y, { token: qr2.token });
    check('완료에 위치 없음 → 400 VALIDATION', r.status === 400 && errCode(r) === 'VALIDATION', r.data);
    r = await complete(Y, { token: qr2.token, ...NEAR, method: 'bluetooth' });
    check('method 값 이상 → 400', r.status === 400, r.data);
    r = await complete(Y, { token: crypto.randomBytes(32).toString('base64url'), ...NEAR });
    check('예전 형식(긴 문자열) → 400 INVALID_QR', r.status === 400 && errCode(r) === 'INVALID_QR', r.data);
    const wrong = (c) => String((Number(c) + 1) % 1000000).padStart(6, '0');
    r = await complete(Y, { token: wrong(qr2.token), ...NEAR });
    check('틀린 6자리 코드 → 400 INVALID_QR (코드는 아직 유효)', r.status === 400 && errCode(r) === 'INVALID_QR', r.data);
    r = await complete(Y, { token: qr2.token, ...FAR });
    check('요청자와 멀리(약 1.1km) 떨어진 곳에서 완료 → 409 NOT_NEARBY', r.status === 409 && errCode(r) === 'NOT_NEARBY' && r.data.error.maxDistanceM === 100, r.data);
    const [[ut]] = await pool.query('SELECT used_at FROM qr_tokens WHERE token_hash = ?', [ch(qr2.token)]);
    check('위치 때문에 실패해도 토큰은 소모되지 않음', ut.used_at === null, ut);
    await pool.query('UPDATE qr_tokens SET expires_at = NOW() - INTERVAL 1 SECOND WHERE token_hash = ?', [ch(qr2.token)]);
    r = await complete(Y, { token: qr2.token, ...NEAR });
    check('만료된 토큰 → 400 QR_EXPIRED', r.status === 400 && errCode(r) === 'QR_EXPIRED', r.data);
    r = await api('POST', `/requests/${x1.id}/qr`, { token: X.token, json: CITY });
    const qrW = r.data.qr;
    let last;
    for (let i = 0; i < 5; i += 1) last = await complete(Y, { token: wrong(qrW.token), ...NEAR });
    check('틀린 코드를 5번 내면 코드 폐기 → 400 QR_EXPIRED', last.status === 400 && errCode(last) === 'QR_EXPIRED', last.data);
    r = await complete(Y, { token: qrW.token, ...NEAR });
    check('폐기된 뒤에는 맞는 코드도 안 됨 (대입 방지)', r.status === 400 && errCode(r) === 'INVALID_QR', r.data);
    r = await api('POST', `/requests/${x1.id}/qr`, { token: X.token, json: CITY });
    const qr3 = r.data.qr;
    r = await complete(Y, { token: `${qr3.token.slice(0, 3)} ${qr3.token.slice(3)}`, ...NEAR, method: 'nfc' }); // 띄어 쓴 코드도 받는다
    check('가까운 위치 + 새 코드(띄어 써도 됨) → 200 completed (NFC)', r.status === 200 && r.data.request.status === 'completed' && !!r.data.request.completedAt, r.data);
    const [[lg]] = await pool.query("SELECT note FROM help_logs WHERE request_id = ? AND to_status = 'completed'", [x1.id]);
    check('기록(help_logs)에 완료 방식 NFC', lg && lg.note === '완료 (NFC)', lg);
    const [[hc]] = await pool.query('SELECT total_help_count AS n FROM users WHERE id = ?', [Y.id]);
    check('도우미 누적 도움 횟수 +1', Number(hc.n) === 1, hc);
    const [[ut3]] = await pool.query('SELECT used_at FROM qr_tokens WHERE token_hash = ?', [ch(qr3.token)]);
    check('사용한 토큰은 사용 완료 처리', ut3.used_at !== null, ut3);
    const got = await (async () => {
      for (let i = 0; i < 25; i += 1) {
        const f = wsX.msgs.find((x) => x.type === 'notification' && x.notification.type === 'request_completed' && x.notification.requestId === x1.id);
        if (f) return f;
        await sleep(100);
      }
      return null;
    })();
    check('요청자 X 에게 실시간 request_completed 알림', !!got, wsX.msgs.map((x) => x.notification && x.notification.type));
    r = await complete(Y, { token: qr3.token, ...NEAR });
    check('같은 토큰 재사용 → 409 (이미 완료됨)', r.status === 409 && errCode(r) === 'INVALID_STATE', r.data);
    r = await api('POST', `/requests/${x1.id}/qr`, { token: X.token, json: CITY });
    check('완료된 요청엔 토큰 발급 불가 → 409', r.status === 409, r.data);
    r = await api('POST', `/requests/${x1.id}/cancel`, { token: X.token, json: {} });
    check('완료된 요청은 취소 불가 → 409', r.status === 409, r.data);
    r = await api('GET', '/requests?scope=helping&status=completed&q=' + encodeURIComponent(tag), { token: Y.token });
    check('도우미의 완료 목록에 표시', r.data.total === 1 && r.data.items[0].id === x1.id && r.data.items[0].completedAt, r.data);

    const x2 = (await post(X, { title: T('완료 경쟁 X2') })).data.request;
    await accept(Y, x2.id);
    await api('POST', `/requests/${x2.id}/confirm`, { token: X.token, json: {} });
    await api('POST', `/requests/${x2.id}/start`, { token: Y.token, json: {} });
    await pool.query('UPDATE help_requests SET min_complete_at = NOW() - INTERVAL 1 SECOND WHERE id = ?', [x2.id]);
    r = await api('POST', `/requests/${x2.id}/qr`, { token: X.token, json: CITY });
    const t2 = r.data.qr;
    r = await complete(Y, { token: qr3.token, ...NEAR }, x2.id);
    check('다른 요청의 토큰으로는 완료 불가 → 400 INVALID_QR', r.status === 400 && errCode(r) === 'INVALID_QR', r.data);
    const both = await Promise.all([
      complete(Y, { token: t2.token, ...NEAR, method: 'qr' }, x2.id),
      complete(Y, { token: t2.token, ...NEAR, method: 'qr' }, x2.id),
      complete(Y, { token: t2.token, ...NEAR, method: 'qr' }, x2.id),
    ]);
    check('같은 토큰으로 동시에 3번 제출 → 정확히 1번만 성공', both.filter((x) => x.status === 200).length === 1 && both.filter((x) => x.status !== 200).every((x) => x.status === 409), both.map((x) => x.status));
    const [[cl]] = await pool.query("SELECT COUNT(*) AS n FROM help_logs WHERE request_id = ? AND to_status = 'completed'", [x2.id]);
    const [[hc2]] = await pool.query('SELECT total_help_count AS n FROM users WHERE id = ?', [Y.id]);
    check('완료 기록 1건, 누적 횟수는 정확히 +1 (총 2)', Number(cl.n) === 1 && Number(hc2.n) === 2, [cl, hc2]);

    section('4. 히든 카테고리 요청은 남성에게 없는 것처럼');
    const w = (await post(X, { category: HID, title: T('히든 전용 완료') })).data.request;
    const nx = await api('POST', '/requests/99999999999/qr', { token: Z.token, json: CITY });
    const hx = await api('POST', `/requests/${w.id}/qr`, { token: Z.token, json: CITY });
    check('남성이 히든 요청 토큰 발급 시도 → 없는 요청과 동일한 404', hx.status === 404 && dump(hx) === dump(nx), [hx.data, nx.data]);
    const nc = await api('POST', '/requests/99999999999/complete', { token: Z.token, json: { token: dummy, ...NEAR } });
    const hc3 = await api('POST', `/requests/${w.id}/complete`, { token: Z.token, json: { token: dummy, ...NEAR } });
    check('남성이 히든 요청 완료 시도 → 없는 요청과 동일한 404', hc3.status === 404 && dump(hc3) === dump(nc), [hc3.data, nc.data]);

    ok = true;
  } finally {
    for (const s of sockets) { try { s.terminate(); } catch { /* 무시 */ } }
    if (users.length) {
      // 6단계 이후: 포인트/광고/환전 기록은 users 에 FK 만 있고 cascade 가 없어서 먼저 지운다
      await pool.query('DELETE FROM exchanges WHERE user_id IN (?)', [users]);
      await pool.query('DELETE FROM ad_logs WHERE user_id IN (?)', [users]);
      await pool.query('DELETE FROM point_ledger WHERE user_id IN (?)', [users]);
      await pool.query('DELETE FROM help_requests WHERE requester_id IN (?) OR helper_id IN (?)', [users, users]); // 토큰/알림/기록은 cascade
      await pool.query('DELETE FROM users WHERE id IN (?)', [users]);
    }
    if (!preExisting) {
      await pool.query(
        'DELETE FROM local_groups WHERE network_hash = ? AND NOT EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = local_groups.id)',
        [lo.hash]
      );
    }
    if (!ok) console.log('\n(테스트 도중 중단되어 테스트 데이터만 정리했습니다)');
  }
}

main()
  .catch((e) => {
    failed += 1;
    console.error('\n테스트 중 예외 발생:', e);
  })
  .finally(async () => {
    console.log(`\n결과: ✅ ${pass} 통과 / ❌ ${failed} 실패`);
    await closePool().catch(() => {});
    process.exit(failed ? 1 : 0);
  });
