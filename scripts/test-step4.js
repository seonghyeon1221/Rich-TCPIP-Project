'use strict';
/**
 * 4단계 자동 테스트 — 서버가 실행 중이어야 합니다 (다른 터미널에서 npm start)
 *   npm run test:step4
 *   npm run test:step4 -- --sweeper   (서버의 1분 주기 만료 정리 → 실시간 알림까지 확인. 최대 75초 더 걸림)
 * 테스트가 만든 사용자/요청/알림/그룹은 마지막에 삭제합니다 (기존 데이터는 건드리지 않음).
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const WebSocket = require('ws');
const config = require('../src/config');
const { pool, closePool } = require('../src/db');
const { resolveNetwork } = require('../src/utils/network');
const { expireOverdue } = require('../src/services/requests');

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const HID = process.env.HIDDEN_CATEGORY_CODE; // .env 에서 읽음 (코드에 값을 두지 않는다)
const HIDN = process.env.HIDDEN_CATEGORY_NAME;
if (!HID || !HIDN || process.env.HIDDEN_CATEGORY_GENDER !== 'F') { console.error('테스트는 .env 의 HIDDEN_CATEGORY_CODE/NAME 과 HIDDEN_CATEGORY_GENDER=F 를 가정합니다.'); process.exit(1); }
const PW = 'Test1234pw';
const CONSENTS = (() => { const V = require('../src/legal/documents').VERSION; return { terms: V, privacy: V, location: V, age14: true, marketing: false }; })(); // 약관 동의(현재 버전) // 테스트 계정 공통 비밀번호
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const WS_URL = BASE.replace(/^http/, 'ws') + '/ws';
const WITH_SWEEPER = process.argv.includes('--sweeper');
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
const errMsg = (r) => r.data && r.data.error && r.data.error.message;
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
  const [[d]] = await pool.query('SELECT id FROM devices WHERE user_id = ? AND device_uuid = ?', [r.data.user.id, u.deviceUuid]);
  return { id: r.data.user.id, token: r.data.accessToken, nickname: u.nickname, deviceId: Number(d.id), label };
}

// ---- WebSocket 클라이언트 도우미: 받은 메시지를 모으고, 닫힘 정보를 기록한다
function wsOpen(label) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const c = { ws, label, msgs: [], closed: null, waiters: [] };
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      c.msgs.push(m);
      c.waiters = c.waiters.filter((w) => !w(m));
    });
    ws.on('close', (code, reason) => { c.closed = { code, reason: reason.toString() }; c.waiters.forEach((w) => w(null)); });
    ws.on('open', () => resolve(c));
    ws.on('error', reject);
  });
}
const waitFor = (c, pred, ms = 2500) => new Promise((resolve) => {
  const hit = c.msgs.find(pred);
  if (hit) return resolve(hit);
  if (c.closed) return resolve(null);
  const t = setTimeout(() => resolve(null), ms);
  c.waiters.push((m) => {
    if (m && pred(m)) { clearTimeout(t); resolve(m); return true; }
    if (m === null) { clearTimeout(t); resolve(null); return true; }
    return false;
  });
});
const waitClose = async (c, ms = 3000) => {
  const t0 = Date.now();
  while (!c.closed && Date.now() - t0 < ms) await sleep(30);
  return c.closed;
};
const send = (c, obj) => c.ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
async function connect(u, token = u.token) {
  const c = await wsOpen(u.label);
  send(c, { type: 'auth', token });
  const ready = await waitFor(c, (m) => m.type === 'ready');
  return { c, ready };
}
const notes = (c, type) => c.msgs.filter((m) => m.type === 'notification' && (!type || m.notification.type === type)).map((m) => m.notification);
const CITY = { lat: 37.5665, lng: 126.978 };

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

  try {
    const A = await signup('F', 'A'); users.push(A.id);
    const C = await signup('F', 'C'); users.push(C.id);
    const E = await signup('F', 'E'); users.push(E.id);
    const B = await signup('M', 'B'); users.push(B.id);
    const D = await signup('M', 'D'); users.push(D.id); // 그룹 미가입
    // 5단계에서 생긴 "하루 요청 등록 한도"에 걸리지 않도록 테스트 사용자는 프리미엄(무제한)으로 둔다 (한도 자체는 test:step5 에서 검사)
    await pool.query('UPDATE users SET premium_until = NOW() + INTERVAL 1 DAY WHERE id IN (?)', [users]);
    for (const u of [A, C, E, B]) {
      const j = await api('POST', '/groups/join', { token: u.token, json: { name: 'Test Group' } });
      if (j.status !== 201 && j.status !== 200) throw new Error(`그룹 가입 실패: ${dump(j)}`);
    }

    section('1. 카테고리별 알림 설정 (REST)');
    let r = await api('GET', '/notifications/settings');
    check('토큰 없이 → 401', r.status === 401, r.data);
    r = await api('GET', '/notifications/settings', { token: B.token });
    check('남성: 기본값 전부 켜짐', r.status === 200 && r.data.categories.length >= 5 && r.data.categories.every((c) => c.notify === true), r.data);
    check('남성 응답에 히든 카테고리 / 성별 정보 없음', !dump(r).includes(HID) && !dump(r).includes(HIDN) && !dump(r).toLowerCase().includes('gender'), r.data);
    r = await api('GET', '/notifications/settings', { token: A.token });
    check('여성: 히든 카테고리 포함 (켜짐)', r.data.categories.some((c) => c.code === HID && c.notify === true), r.data);
    r = await api('PUT', '/notifications/settings', { token: A.token });
    check('본문 없음 → 400', r.status === 400, r.data);
    r = await api('PUT', '/notifications/settings', { token: A.token, json: { settings: { errand: 'no' } } });
    check('값이 boolean 이 아님 → 400', r.status === 400, r.data);
    r = await api('PUT', '/notifications/settings', { token: A.token, json: { settings: { errand: false }, all: true } });
    check('settings 와 all 동시 → 400', r.status === 400, r.data);
    r = await api('PUT', '/notifications/settings', { token: A.token, json: { settings: [] } });
    check('settings 가 배열 → 400', r.status === 400, r.data);
    r = await api('PUT', '/notifications/settings', { token: A.token, json: { settings: {} } });
    check('settings 가 비어 있음 → 400', r.status === 400, r.data);
    r = await api('PUT', '/notifications/settings', { token: A.token, json: { settings: { 'BAD CODE!': true } } });
    check('코드 형식 이상 → 400 UNKNOWN_CATEGORY', r.status === 400 && errCode(r) === 'UNKNOWN_CATEGORY', r.data);
    const hid = await api('PUT', '/notifications/settings', { token: B.token, json: { settings: { [HID]: false } } });
    const unk = await api('PUT', '/notifications/settings', { token: B.token, json: { settings: { zzzzz: false } } });
    check('남성이 히든 카테고리 설정 시도 → 없는 카테고리와 동일한 400', hid.status === 400 && unk.status === 400 && errCode(hid) === 'UNKNOWN_CATEGORY' && errMsg(hid).replace(HID, 'X') === errMsg(unk).replace('zzzzz', 'X'), [hid.data, unk.data]);
    const [[cnt0]] = await pool.query("SELECT COUNT(*) AS n FROM user_category_settings s JOIN categories c ON c.id = s.category_id WHERE s.user_id = ? AND c.code = ?", [B.id, HID]);
    check('남성의 히든 카테고리 설정은 DB 에도 만들어지지 않음', Number(cnt0.n) === 0, cnt0);
    r = await api('PUT', '/notifications/settings', { token: A.token, json: { settings: { errand: false, zzzzz: true } } });
    check('모르는 코드가 섞이면 400 이고 아무것도 반영 안 됨(원자적)', r.status === 400, r.data);
    r = await api('GET', '/notifications/settings', { token: A.token });
    check('→ errand 여전히 켜짐', r.data.categories.find((c) => c.code === 'errand').notify === true, r.data);
    r = await api('PUT', '/notifications/settings', { token: E.token, json: { settings: { errand: false } } });
    check('E: errand 끄기 → 200, 나머지는 켜짐', r.status === 200 && r.data.categories.find((c) => c.code === 'errand').notify === false && r.data.categories.filter((c) => c.notify).length === r.data.categories.length - 1, r.data);
    r = await api('PUT', '/notifications/settings', { token: E.token, json: { settings: { errand: false } } });
    check('같은 요청 반복 → 200 (멱등)', r.status === 200, r.data);
    const [[cnt1]] = await pool.query('SELECT COUNT(*) AS n FROM user_category_settings WHERE user_id = ?', [E.id]);
    check('DB 행은 1개 (중복 없음)', Number(cnt1.n) === 1, cnt1);
    r = await api('PUT', '/notifications/settings', { token: D.token, json: { all: false } });
    check('D(그룹 미가입)도 설정은 가능 → 전부 꺼짐', r.status === 200 && r.data.categories.every((c) => c.notify === false), r.data);
    r = await api('PUT', '/notifications/settings', { token: D.token, json: { all: true } });
    check('all:true → 전부 켜짐', r.data.categories.every((c) => c.notify === true), r.data);

    section('2. WebSocket 연결 / 인증');
    const [bad404] = await new Promise((resolve) => {
      const w = new WebSocket(BASE.replace(/^http/, 'ws') + '/nope');
      w.on('unexpected-response', (req, res) => resolve([res.statusCode]));
      w.on('error', () => resolve(['error']));
      w.on('open', () => resolve(['open']));
    });
    check('/ws 가 아닌 경로 → 업그레이드 거부(404)', bad404 === 404 || bad404 === 'error', bad404);
    let t = await wsOpen('x'); sockets.push(t.ws);
    send(t.c || t, { type: 'auth', token: 'abc.def.ghi' });
    let cl = await waitClose(t);
    check('이상한 토큰 → error(UNAUTHORIZED) + 4401 로 닫힘', cl && cl.code === 4401 && t.msgs.some((m) => m.type === 'error' && m.code === 'UNAUTHORIZED'), [cl, t.msgs]);
    t = await wsOpen('x'); sockets.push(t.ws);
    send(t, { type: 'ping' });
    cl = await waitClose(t);
    check('인증 전에 다른 메시지 → 4401', cl && cl.code === 4401, cl);
    t = await wsOpen('x'); sockets.push(t.ws);
    send(t, 'not json');
    cl = await waitClose(t);
    check('JSON 이 아님 → 4400', cl && cl.code === 4400, cl);
    t = await wsOpen('x'); sockets.push(t.ws);
    send(t, 'x'.repeat(5000));
    cl = await waitClose(t);
    check('4KB 넘는 메시지 → 1009 로 닫힘', cl && cl.code === 1009, cl);
    t = await wsOpen('x'); sockets.push(t.ws);
    const idTok = jwt.sign({ typ: 'identity', ih: 'x', g: 'F', rn: 'x' }, config.auth.jwtSecret, { expiresIn: 60 });
    send(t, { type: 'auth', token: idTok });
    cl = await waitClose(t);
    check('본인인증 토큰으로 연결 불가(용도 분리) → 4401', cl && cl.code === 4401, cl);
    t = await wsOpen('x'); sockets.push(t.ws);
    send(t, { type: 'auth', token: A.token.slice(0, -3) + 'abc' });
    cl = await waitClose(t);
    check('서명이 틀린 토큰 → 4401', cl && cl.code === 4401, cl);
    t = await wsOpen('D'); sockets.push(t.ws);
    send(t, { type: 'auth', token: D.token });
    cl = await waitClose(t);
    check('그룹 미가입자 → 4403 NOT_GROUP_MEMBER', cl && cl.code === 4403 && t.msgs.some((m) => m.code === 'NOT_GROUP_MEMBER'), [cl, t.msgs]);

    const ws = {};
    for (const u of [A, C, E, B]) {
      const x = await connect(u);
      ws[u.label] = x.c;
      sockets.push(x.c.ws);
      check(`${u.label}: 인증 → ready`, x.ready && !!x.ready.serverTime, x.c.msgs);
    }
    send(ws.A, { type: 'ping' });
    check('ping → pong', !!(await waitFor(ws.A, (m) => m.type === 'pong')));
    const dup = await connect(A);
    sockets.push(dup.c.ws);
    cl = await waitClose(ws.A);
    check('같은 기기로 다시 연결하면 이전 연결은 4409 로 교체됨', cl && cl.code === 4409, cl);
    ws.A = dup.c;

    section('3. 새 요청 알림: 누가 받는가');
    const post = (u, json) => api('POST', '/requests', { token: u.token, json: { lat: CITY.lat, lng: CITY.lng, ...json } });
    r = await post(A, { category: 'errand', title: T('편의점 심부름') });
    const a1 = r.data.request;
    const nC = await waitFor(ws.C, (m) => m.type === 'notification' && m.notification.requestId === a1.id);
    const nB = await waitFor(ws.B, (m) => m.type === 'notification' && m.notification.requestId === a1.id);
    check('C(여), B(남) 는 공개 카테고리 새 요청 알림을 받음', !!nC && !!nB, [nC, nB]);
    check('알림 내용: 유형/제목/본문/요청 id', nC.notification.type === 'request_created' && nC.notification.title === '새 도움 요청' && nC.notification.body.includes(T('편의점 심부름')) && nC.notification.body.includes('[잠깐 부탁]') && nC.notification.read === false, nC);
    check('알림에 좌표/성별/요청자 정보 없음', !JSON.stringify(nC).toLowerCase().includes('gender') && !JSON.stringify(nC).includes('37.56') && !JSON.stringify(nC).includes('requester'), nC);
    await sleep(500);
    check('요청자 본인(A)에게는 알림 없음', notes(ws.A, 'request_created').length === 0, notes(ws.A));
    check('E 는 errand 알림을 꺼 둠 → 받지 않음', notes(ws.E, 'request_created').length === 0, notes(ws.E));

    r = await post(A, { category: HID, title: T('히든 전용 요청') });
    const a2 = r.data.request;
    const wC = await waitFor(ws.C, (m) => m.type === 'notification' && m.notification.requestId === a2.id);
    const wE = await waitFor(ws.E, (m) => m.type === 'notification' && m.notification.requestId === a2.id);
    check('히든 요청은 여성 C, E 가 받음 (E 는 errand 만 껐으므로)', !!wC && !!wE && wC.notification.body.includes('[') , [wC, wE]);
    await sleep(700);
    check('★ 남성 B 에게는 히든 요청 알림이 오지 않음 (실시간)', !ws.B.msgs.some((m) => m.type === 'notification' && m.notification.requestId === a2.id), ws.B.msgs);
    const [[bn]] = await pool.query('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND request_id = ?', [B.id, a2.id]);
    check('★ 남성 B 의 알림 DB/인박스에도 히든 요청 알림 없음', Number(bn.n) === 0, bn);

    r = await api('PUT', '/notifications/settings', { token: C.token, json: { settings: { [HID]: false } } });
    r = await post(A, { category: HID, title: T('히든 전용 두번째') });
    const a2b = r.data.request;
    const wE2 = await waitFor(ws.E, (m) => m.type === 'notification' && m.notification.requestId === a2b.id);
    await sleep(500);
    check('C 가 히든 알림을 끄면 C 만 제외, E 는 받음', !!wE2 && !ws.C.msgs.some((m) => m.type === 'notification' && m.notification.requestId === a2b.id), ws.C.msgs.length);

    r = await api('PUT', '/notifications/settings', { token: B.token, json: { settings: { study: false } } });
    r = await post(A, { category: 'study', title: T('스터디 모집') });
    const a3 = r.data.request;
    const sC = await waitFor(ws.C, (m) => m.type === 'notification' && m.notification.requestId === a3.id);
    await sleep(500);
    check('B 가 study 를 끄면 B 는 못 받고 C 는 받음', !!sC && !ws.B.msgs.some((m) => m.type === 'notification' && m.notification.requestId === a3.id), ws.B.msgs.length);
    r = await api('PUT', '/notifications/settings', { token: B.token, json: { settings: { study: true } } });
    r = await post(A, { category: 'study', title: T('스터디 다시') });
    const a3b = r.data.request;
    const sB = await waitFor(ws.B, (m) => m.type === 'notification' && m.notification.requestId === a3b.id);
    check('다시 켜면 바로 받음', !!sB, ws.B.msgs.length);

    await pool.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES (?, ?)', [B.id, C.id]);
    r = await post(C, { category: 'errand', title: T('C 의 심부름') });
    const c1 = r.data.request;
    const cA = await waitFor(ws.A, (m) => m.type === 'notification' && m.notification.requestId === c1.id);
    await sleep(600);
    check('차단 관계(B→C)에서는 B 에게 알림 없음, A 는 받음', !!cA && !ws.B.msgs.some((m) => m.type === 'notification' && m.notification.requestId === c1.id), ws.B.msgs.length);
    await pool.query('DELETE FROM blocks WHERE blocker_id = ?', [B.id]);
    await pool.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES (?, ?)', [C.id, B.id]);
    r = await post(C, { category: 'errand', title: T('C 의 심부름 2') });
    const c2 = r.data.request;
    await waitFor(ws.A, (m) => m.type === 'notification' && m.notification.requestId === c2.id);
    await sleep(500);
    check('반대 방향(C→B 차단)도 B 에게 알림 없음', !ws.B.msgs.some((m) => m.type === 'notification' && m.notification.requestId === c2.id), ws.B.msgs.length);
    await pool.query('DELETE FROM blocks WHERE blocker_id = ?', [C.id]);

    section('4. 내 요청의 상태 변화 알림');
    r = await api('POST', `/requests/${a1.id}/accept`, { token: B.token, json: CITY });
    const acc = await waitFor(ws.A, (m) => m.type === 'notification' && m.notification.type === 'request_accepted' && m.notification.requestId === a1.id);
    check('수락 → 요청자 A 에게 request_accepted (도우미 닉네임 포함)', !!acc && acc.notification.body.includes(B.nickname), acc);
    await sleep(400);
    check('제3자(C, E)에게는 상태 알림 없음', notes(ws.C, 'request_accepted').length === 0 && notes(ws.E, 'request_accepted').length === 0);
    await api('POST', `/requests/${a1.id}/confirm`, { token: A.token, json: {} });
    await api('POST', `/requests/${a1.id}/start`, { token: B.token, json: {} });
    check('시작 → A 에게 request_started', !!(await waitFor(ws.A, (m) => m.type === 'notification' && m.notification.type === 'request_started')));
    await api('POST', `/requests/${a1.id}/withdraw`, { token: B.token, json: {} });
    check('포기 → A 에게 request_withdrawn', !!(await waitFor(ws.A, (m) => m.type === 'notification' && m.notification.type === 'request_withdrawn')));
    await api('POST', `/requests/${a1.id}/accept`, { token: C.token, json: CITY });
    await waitFor(ws.A, (m) => m.type === 'notification' && m.notification.type === 'request_accepted' && m.notification.body.includes(C.nickname));
    await api('POST', `/requests/${a1.id}/cancel`, { token: A.token, json: {} });
    const canc = await waitFor(ws.C, (m) => m.type === 'notification' && m.notification.type === 'request_cancelled');
    check('요청자 취소 → 도우미 C 에게 request_cancelled', !!canc && canc.notification.requestId === a1.id, canc);
    r = await post(A, { category: 'etc', title: T('곧 만료'), expiresInMinutes: 10 });
    const ex = r.data.request;
    await sleep(300);
    await pool.query('UPDATE help_requests SET expires_at = NOW() - INTERVAL 1 MINUTE WHERE id = ?', [ex.id]);
    if (WITH_SWEEPER) {
      console.log('  (서버의 1분 주기 정리 작업이 만료 처리할 때까지 최대 75초 기다립니다...)');
      check('마감 → (서버 정리 작업이) A 에게 실시간 request_expired', !!(await waitFor(ws.A, (m) => m.type === 'notification' && m.notification.type === 'request_expired' && m.notification.requestId === ex.id, 75000)));
    } else {
      await expireOverdue(); // 테스트 프로세스에서 직접 실행 → 알림은 DB 에 저장됨 (실시간 전달은 서버 프로세스에서만 가능: --sweeper 옵션)
      await sleep(300);
      r = await api('GET', '/notifications', { token: A.token });
      check('마감 → A 의 알림함에 request_expired 저장', r.data.items.some((n) => n.type === 'request_expired' && n.requestId === ex.id), r.data.items.map((n) => n.type));
    }

    section('5. 오프라인 사용자 / 알림함');
    ws.E.ws.close();
    await waitClose(ws.E);
    r = await post(A, { category: HID, title: T('E 가 오프라인일 때') });
    const off = r.data.request;
    await sleep(700);
    r = await api('GET', '/notifications?unreadOnly=true', { token: E.token });
    check('오프라인(E)이어도 알림함에 쌓임', r.status === 200 && r.data.items.some((n) => n.requestId === off.id) && r.data.unreadCount >= 1, r.data);
    const total = r.data.unreadCount;
    check('알림함 항목 구조 (id/type/title/body/requestId/createdAt/read)', ['id', 'type', 'title', 'body', 'requestId', 'createdAt', 'read'].every((k) => k in r.data.items[0]) && /[+-]\d\d:\d\d$/.test(r.data.items[0].createdAt), r.data.items[0]);
    check('최신순 정렬', r.data.items.every((n, i, arr) => i === 0 || arr[i - 1].id > n.id));
    const liveId = notes(ws.C, 'request_created')[0].id;
    r = await api('GET', '/notifications', { token: C.token });
    check('실시간으로 받은 알림의 id 가 알림함 id 와 같음', r.data.items.some((n) => n.id === liveId), r.data);
    r = await api('GET', '/notifications?limit=2', { token: C.token });
    check('limit=2 → 2건 + nextBefore', r.data.items.length === 2 && r.data.nextBefore === r.data.items[1].id, r.data);
    const nb = r.data.nextBefore;
    const first = r.data.items.map((n) => n.id);
    r = await api('GET', `/notifications?limit=2&before=${nb}`, { token: C.token });
    check('before 로 다음 페이지 (겹치지 않음)', r.data.items.length >= 1 && r.data.items.every((n) => n.id < nb && !first.includes(n.id)), r.data);
    for (const [name, p] of [['limit 0', '?limit=0'], ['limit 51', '?limit=51'], ['unreadOnly 이상', '?unreadOnly=maybe'], ['before 문자', '?before=abc'], ['limit 중복', '?limit=1&limit=2']]) {
      r = await api('GET', `/notifications${p}`, { token: C.token });
      check(`${name} → 400`, r.status === 400, r.data);
    }
    r = await api('GET', '/notifications?unreadOnly=true', { token: E.token });
    const someIds = r.data.items.slice(0, 1).map((n) => n.id);
    r = await api('POST', '/notifications/read', { token: A.token, json: { ids: someIds } });
    check('남의 알림 id 로 읽음 처리 → 0건 변경 (영향 없음)', r.status === 200 && r.data.updated === 0, r.data);
    r = await api('POST', '/notifications/read', { token: E.token, json: { ids: someIds } });
    check('내 알림 1건 읽음 → updated 1, 안 읽은 수 감소', r.data.updated === 1 && r.data.unreadCount === total - 1, r.data);
    r = await api('POST', '/notifications/read', { token: E.token, json: { ids: someIds } });
    check('이미 읽은 알림 재요청 → updated 0', r.data.updated === 0, r.data);
    r = await api('POST', '/notifications/read', { token: E.token, json: { all: true } });
    check('전체 읽음 → unreadCount 0', r.data.unreadCount === 0, r.data);
    r = await api('GET', '/notifications?unreadOnly=true', { token: E.token });
    check('안 읽은 알림 목록 비어 있음', r.data.items.length === 0, r.data);
    for (const [name, json] of [['본문 없음', undefined], ['ids 와 all 동시', { ids: [1], all: true }], ['ids 비어 있음', { ids: [] }], ['ids 에 문자', { ids: ['a'] }], ['all:false', { all: false }], ['ids 101개', { ids: Array.from({ length: 101 }, (_, i) => i + 1) }]]) {
      r = await api('POST', '/notifications/read', { token: E.token, json });
      check(`읽음 처리 검증: ${name} → 400`, r.status === 400, r.data);
    }
    r = await api('GET', '/notifications', { token: B.token });
    check('★ 남성 B 의 알림함 어디에도 히든 카테고리 흔적 없음', !dump(r).includes(HIDN) && !dump(r).includes(HID), r.data);

    section('6. 세션 / 토큰 만료와 실시간 연결');
    const short = jwt.sign({ typ: 'access', sub: String(C.id), did: C.deviceId }, config.auth.jwtSecret, { algorithm: 'HS256', expiresIn: 2 });
    const sc = await connect(C, short); sockets.push(sc.c.ws);
    check('만료 2초짜리 토큰으로 연결 → ready', !!sc.ready);
    cl = await waitClose(sc.c, 4500);
    check('토큰 만료 시각에 4401 TOKEN_EXPIRED 로 닫힘', cl && cl.code === 4401 && sc.c.msgs.some((m) => m.code === 'TOKEN_EXPIRED'), [cl, sc.c.msgs]);
    const short2 = jwt.sign({ typ: 'access', sub: String(C.id), did: C.deviceId }, config.auth.jwtSecret, { algorithm: 'HS256', expiresIn: 2 });
    const sd = await connect(C, short2); sockets.push(sd.c.ws);
    await sleep(800);
    send(sd.c, { type: 'auth', token: C.token }); // 만료 전에 새 토큰으로 갱신
    await waitFor(sd.c, (m) => m.type === 'ready' && sd.c.msgs.filter((x) => x.type === 'ready').length >= 2);
    await sleep(2200);
    check('만료 전에 새 토큰으로 auth 하면 연결 유지', !sd.c.closed, sd.c.closed);
    send(sd.c, { type: 'auth', token: A.token });
    cl = await waitClose(sd.c);
    check('다른 사용자의 토큰으로 갱신 시도 → 4401', cl && cl.code === 4401, cl);
    ws.C = (await connect(C)).c; sockets.push(ws.C.ws);

    await pool.query("UPDATE users SET status = 'suspended', suspended_until = NOW() + INTERVAL 1 HOUR WHERE id = ?", [E.id]);
    const se = await connect(E); sockets.push(se.c.ws);
    cl = await waitClose(se.c);
    check('정지된 계정은 연결 불가 → 4401 ACCOUNT_SUSPENDED', cl && cl.code === 4401 && se.c.msgs.some((m) => m.code === 'ACCOUNT_SUSPENDED'), [cl, se.c.msgs]);
    await pool.query("UPDATE users SET status = 'active', suspended_until = NULL WHERE id = ?", [E.id]);
    ws.E = (await connect(E)).c; sockets.push(ws.E.ws);
    check('정지 해제 후 다시 연결 가능', !!ws.E.msgs.find((m) => m.type === 'ready'), ws.E.msgs);
    await pool.query("UPDATE users SET status = 'suspended', suspended_until = NOW() + INTERVAL 1 HOUR WHERE id = ?", [E.id]);
    send(ws.E, { type: 'ping' });
    cl = await waitClose(ws.E);
    check('연결 중 정지되면 다음 ping 에서 4401 로 끊김', cl && cl.code === 4401, cl);
    await pool.query("UPDATE users SET status = 'active', suspended_until = NULL WHERE id = ?", [E.id]);

    r = await api('POST', '/auth/logout', { token: A.token, json: {} });
    cl = await waitClose(ws.A, 2000);
    check('로그아웃하면 그 기기의 실시간 연결이 즉시 닫힘 (SESSION_REVOKED)', r.status === 200 && cl && cl.code === 4401 && ws.A.msgs.some((m) => m.code === 'SESSION_REVOKED'), [cl, ws.A.msgs.slice(-2)]);
    const again = await connect(A); sockets.push(again.c.ws);
    cl = await waitClose(again.c);
    check('로그아웃된 기기의 토큰으로는 다시 연결 불가', cl && cl.code === 4401, cl);

    ok = true;
  } finally {
    for (const s of sockets) { try { s.terminate(); } catch { /* 무시 */ } }
    if (users.length) {
      // 6단계 이후: 포인트/광고/환전 기록은 users 에 FK 만 있고 cascade 가 없어서 먼저 지운다
      await pool.query('DELETE FROM exchanges WHERE user_id IN (?)', [users]);
      await pool.query('DELETE FROM ad_logs WHERE user_id IN (?)', [users]);
      await pool.query('DELETE FROM point_ledger WHERE user_id IN (?)', [users]);
      await pool.query('DELETE FROM help_requests WHERE requester_id IN (?) OR helper_id IN (?)', [users, users]);
      await pool.query('DELETE FROM users WHERE id IN (?)', [users]); // 알림/설정/차단은 cascade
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
