'use strict';
/**
 * 12단계 자동 테스트: 수락 확인(요청자 팝업) / 거절 / 확인 시간 초과 / 1:1 채팅 — 서버가 실행 중이어야 합니다 (npm start)
 *   npm run test:step12
 * 테스트가 만든 사용자/요청/알림/그룹/채팅은 마지막에 삭제합니다.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const WebSocket = require('ws');
const config = require('../src/config');
const { pool, closePool } = require('../src/db');
const { resolveNetwork } = require('../src/utils/network');
const { expireOverdue } = require('../src/services/requests');
const chatSvc = require('../src/services/chat');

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
    const A = await signup('F', 'A'); users.push(A.id); // 요청자
    const E = await signup('F', 'E'); users.push(E.id); // 제3자
    const B = await signup('M', 'B'); users.push(B.id); // 도우미 1
    const C = await signup('M', 'C'); users.push(C.id); // 도우미 2
    await pool.query('UPDATE users SET premium_until = NOW() + INTERVAL 1 DAY WHERE id IN (?)', [users]);
    for (const u of [A, E, B, C]) {
      const j = await api('POST', '/groups/join', { token: u.token, json: { name: 'Test Group' } });
      if (j.status !== 201 && j.status !== 200) throw new Error(`그룹 가입 실패: ${dump(j)}`);
    }
    const mk = async (title) => {
      const r = await api('POST', '/requests', { token: A.token, json: { category: 'errand', title: T(title), ...CITY } });
      if (r.status !== 201) throw new Error(`요청 등록 실패: ${dump(r)}`);
      return r.data.request.id;
    };
    // 이 테스트는 같은 두 사람이 하루에 여러 번 수락하므로, 테스트 사용자의 오늘 수락 기록을 수락 직전에 비워 일일/쌍 한도에 걸리지 않게 한다 (한도 자체는 test:step5 에서 검사)
    const accept = async (u, id) => {
      await pool.query("DELETE FROM help_logs WHERE to_status = 'accepted' AND actor_id IN (?)", [[B.id, C.id]]);
      return api('POST', `/requests/${id}/accept`, { token: u.token, json: CITY });
    };
    const post = (u, id, b, path = 'confirm') => api('POST', `/requests/${id}/${path}`, { token: u.token, json: b === undefined ? {} : b });
    const msgs = (u, id, q = '') => api('GET', `/requests/${id}/messages${q}`, { token: u.token });
    const say = (u, id, body) => api('POST', `/requests/${id}/messages`, { token: u.token, json: { body } });
    const reqRow = async (id) => (await pool.query('SELECT status, helper_id, helper_confirmed FROM help_requests WHERE id = ?', [id]))[0][0];

    const wsA = await connect(A); sockets.push(wsA.c);
    const wsB = await connect(B); sockets.push(wsB.c);
    const wsE = await connect(E); sockets.push(wsE.c);

    section('1. 수락 → 요청자에게 "수락할까요?" 알림, 확인 전에는 채팅/시작 불가');
    const r1 = await mk('채팅 요청');
    let r = await accept(B, r1);
    check('도우미 수락 → 200 accepted (기존 동작 유지)', r.status === 200 && r.data.request.status === 'accepted', r.data);
    check('확인 전: helperConfirmed=false (요청자/도우미 모두)', r.data.request.helperConfirmed === false, r.data.request);
    const acc = await waitFor(wsA.c, (m) => m.type === 'notification' && m.notification.type === 'request_accepted' && m.notification.requestId === r1);
    check('요청자에게 "OO님이 … 수락했습니다. 수락할까요?" 알림', !!acc && acc.notification.body.includes(B.nickname) && acc.notification.body.endsWith('수락할까요?'), acc);
    r = await msgs(A, r1);
    check('확인 전 채팅 조회(요청자) → 409 CHAT_NOT_AVAILABLE', r.status === 409 && errCode(r) === 'CHAT_NOT_AVAILABLE', r.data);
    r = await say(B, r1, '안녕하세요');
    check('확인 전 채팅 전송(도우미) → 409 CHAT_NOT_AVAILABLE', r.status === 409 && errCode(r) === 'CHAT_NOT_AVAILABLE', r.data);
    r = await post(B, r1, {}, 'start');
    check('확인 전 도움 시작 → 409 NOT_CONFIRMED', r.status === 409 && errCode(r) === 'NOT_CONFIRMED', r.data);
    r = await api('GET', `/requests/${r1}`, { token: E.token });
    check('제3자에게는 helperConfirmed 가 보이지 않음', r.status === 200 && r.data.request.helperConfirmed === undefined && r.data.request.helper === undefined, r.data);

    section('2. 요청자 확인(수락)');
    r = await post(B, r1);
    check('도우미가 확인 시도 → 403', r.status === 403, r.data);
    r = await post(E, r1);
    check('제3자가 확인 시도 → 403', r.status === 403, r.data);
    r = await api('POST', `/requests/${r1}/confirm`, { json: {} });
    check('토큰 없이 → 401', r.status === 401, r.data);
    r = await post(A, r1);
    check('요청자 확인 → 200, helperConfirmed=true', r.status === 200 && r.data.request.helperConfirmed === true && r.data.request.status === 'accepted', r.data);
    const conf = await waitFor(wsB.c, (m) => m.type === 'notification' && m.notification.type === 'request_confirmed' && m.notification.requestId === r1);
    check('도우미에게 request_confirmed 알림', !!conf, wsB.c.msgs.map((m) => m.type));
    const before = notes(wsB.c, 'request_confirmed').length;
    r = await post(A, r1);
    await sleep(300);
    check('다시 확인해도 200 (멱등), 알림은 한 번만', r.status === 200 && notes(wsB.c, 'request_confirmed').length === before, r.data);
    const [[lg]] = await pool.query("SELECT COUNT(*) AS n FROM help_logs WHERE request_id = ? AND to_status = 'accepted'", [r1]);
    check('확인은 수락 기록(help_logs)을 늘리지 않음 (일일 수락 한도 계산 보호)', Number(lg.n) === 1, lg);
    r = await post(A, r1, {}, 'reject');
    check('이미 확인한 도우미는 거절 불가 → 409 NO_PENDING_HELPER', r.status === 409 && errCode(r) === 'NO_PENDING_HELPER', r.data);

    section('3. 1:1 채팅');
    r = await msgs(A, r1);
    check('확인 후 조회 → 200, 빈 목록, 상대 닉네임, 쓰기 가능', r.status === 200 && r.data.messages.length === 0 && r.data.peer.nickname === B.nickname && r.data.canWrite === true, r.data);
    r = await msgs(B, r1);
    check('도우미 쪽 상대 닉네임은 요청자', r.data.peer.nickname === A.nickname, r.data);
    r = await msgs(E, r1);
    check('제3자 조회 → 403', r.status === 403 && errCode(r) === 'FORBIDDEN', r.data);
    r = await say(E, r1, '끼어들기');
    check('제3자 전송 → 403', r.status === 403, r.data);
    r = await api('GET', `/requests/${r1}/messages`);
    check('토큰 없이 조회 → 401', r.status === 401, r.data);
    r = await msgs(A, 9007199254740000);
    check('없는 요청 → 404', r.status === 404, r.data);
    r = await msgs(A, r1, '?after=abc');
    check('after 형식 이상 → 400', r.status === 400, r.data);
    r = await msgs(A, r1, '?limit=0');
    check('limit 범위 밖 → 400', r.status === 400, r.data);

    r = await say(B, r1, '안녕하세요, 지금 출발할게요');
    check('도우미 전송 → 201', r.status === 201 && r.data.message.mine === true && r.data.message.body === '안녕하세요, 지금 출발할게요', r.data);
    const m1 = r.data.message.id;
    const pushed = await waitFor(wsA.c, (m) => m.type === 'chat' && m.requestId === r1);
    check('요청자에게 실시간(chat) 전달, mine=false', !!pushed && pushed.message.body.includes('출발') && pushed.message.mine === false, pushed);
    await sleep(300);
    check('보낸 사람 본인과 제3자에게는 chat 이벤트가 오지 않음', !wsB.c.msgs.some((m) => m.type === 'chat') && !wsE.c.msgs.some((m) => m.type === 'chat'));
    r = await say(A, r1, '네, 앞에서 기다릴게요');
    const m2 = r.data.message.id;
    check('요청자 전송 → 201', r.status === 201, r.data);
    r = await msgs(B, r1);
    check('양쪽 대화가 시간순으로 보임, mine 이 시점별로 다름', r.data.messages.length === 2 && r.data.messages[0].id === m1 && r.data.messages[1].id === m2 && r.data.messages[0].mine === true && r.data.messages[1].mine === false, r.data);
    r = await msgs(A, r1, `?after=${m1}`);
    check('after: 그 뒤 메시지만', r.data.messages.length === 1 && r.data.messages[0].id === m2, r.data);
    r = await msgs(A, r1, `?limit=1`);
    check('limit=1: 가장 최근 1개 + hasMore', r.data.messages.length === 1 && r.data.messages[0].id === m2 && r.data.hasMore === true, r.data);
    r = await msgs(A, r1, `?before=${m2}&limit=5`);
    check('before: 더 오래된 것', r.data.messages.length === 1 && r.data.messages[0].id === m1, r.data);
    r = await say(B, r1, '');
    check('빈 메시지 → 400', r.status === 400, r.data);
    r = await say(B, r1, '   \n\t  ');
    check('공백뿐인 메시지 → 400', r.status === 400, r.data);
    r = await api('POST', `/requests/${r1}/messages`, { token: B.token, json: { body: 123 } });
    check('문자열이 아님 → 400', r.status === 400, r.data);
    r = await api('POST', `/requests/${r1}/messages`, { token: B.token, json: {} });
    check('body 없음 → 400', r.status === 400, r.data);
    r = await say(B, r1, 'a'.repeat(1001));
    check('1001자 → 400', r.status === 400, r.data);
    r = await say(B, r1, '가'.repeat(1000));
    check('1000자(한글) → 201', r.status === 201, r.data);
    r = await say(B, r1, '안녕\u0000하\u0007세요');
    check('제어문자는 제거되어 저장', r.status === 201 && r.data.message.body === '안녕하세요', r.data);
    r = await say(B, r1, '<b>굵게</b> <script>alert(1)</script>');
    check('HTML 은 해석하지 않고 글자 그대로 저장', r.status === 201 && r.data.message.body === '<b>굵게</b> <script>alert(1)</script>', r.data);
    r = await say(B, r1, "'; DROP TABLE chat_messages; --");
    check('SQL 문자열도 그대로 저장 (파라미터 바인딩)', r.status === 201, r.data);
    const [[tbl]] = await pool.query("SELECT COUNT(*) AS n FROM chat_messages WHERE request_id = ?", [r1]);
    check('테이블이 멀쩡하고 메시지가 쌓임', Number(tbl.n) === 6, tbl);

    section('4. 차단 / 시작 / 끝난 뒤');
    await pool.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES (?, ?)', [A.id, B.id]);
    r = await say(B, r1, '차단 뒤에 보냄');
    check('차단 관계에서는 전송 불가 (404/403)', r.status === 404 || r.status === 403, r.data);
    r = await say(A, r1, '내가 차단했지만 보냄');
    check('차단한 쪽도 전송 불가 (404/403)', r.status === 404 || r.status === 403, r.data);
    await pool.query('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', [A.id, B.id]);
    r = await post(B, r1, {}, 'start');
    check('확인 뒤 도움 시작 → 200 in_progress', r.status === 200 && r.data.request.status === 'in_progress', r.data);
    r = await say(A, r1, '진행 중에도 대화 가능');
    check('진행 중 채팅 가능', r.status === 201, r.data);
    await pool.query("UPDATE help_requests SET status = 'completed', completed_at = NOW() WHERE id = ?", [r1]);
    r = await msgs(A, r1);
    check('완료 뒤에는 읽기만 (canWrite=false)', r.status === 200 && r.data.canWrite === false && r.data.messages.length >= 7, r.data);
    r = await say(B, r1, '완료 뒤 전송');
    check('완료 뒤 전송 → 409 CHAT_CLOSED', r.status === 409 && errCode(r) === 'CHAT_CLOSED', r.data);

    section('5. 요청자 거절');
    const r2 = await mk('거절 테스트');
    await accept(C, r2);
    wsA.c.msgs.length = 0;
    r = await post(B, r2, {}, 'reject');
    check('도우미/제3자가 거절 → 403', r.status === 403, r.data);
    r = await post(A, r2, {}, 'reject');
    check('요청자 거절 → 200, 다시 waiting, 도우미 없음', r.status === 200 && r.data.request.status === 'waiting' && r.data.request.helper === null, r.data);
    const row2 = await reqRow(r2);
    check('DB 에서도 helper 해제 + 확인 표시 0', row2.helper_id === null && Number(row2.helper_confirmed) === 0, row2);
    // C 는 소켓이 없으므로 알림함으로 확인
    await sleep(500);
    const inboxC = (await api('GET', '/notifications?limit=20', { token: C.token })).data.items;
    check('거절당한 도우미(C)에게 request_declined 알림', inboxC.some((n) => n.type === 'request_declined' && n.requestId === r2), inboxC.map((n) => n.type));
    r = await post(A, r2, {}, 'reject');
    check('다시 거절 → 409 NO_PENDING_HELPER', r.status === 409 && errCode(r) === 'NO_PENDING_HELPER', r.data);
    r = await post(A, r2);
    check('도우미 없는 요청 확인 → 409 NO_PENDING_HELPER', r.status === 409 && errCode(r) === 'NO_PENDING_HELPER', r.data);
    r = await accept(C, r2);
    check('거절당한 도우미는 같은 요청을 다시 수락 불가 → 409 REQUEST_UNAVAILABLE', r.status === 409 && errCode(r) === 'REQUEST_UNAVAILABLE', r.data);
    r = await accept(B, r2);
    check('다른 도우미(B)는 수락 가능', r.status === 200, r.data);
    r = await msgs(C, r2);
    check('거절당한 C 는 채팅에 접근 불가 (403)', r.status === 403, r.data);
    await post(A, r2, {}, 'reject');

    section('6. 도우미가 바뀌면 이전 대화는 새 도우미에게 안 보임');
    const r3 = await mk('도우미 교체');
    await accept(B, r3);
    await post(A, r3);
    r = await say(B, r3, '비밀 이야기 B');
    check('B 와 대화', r.status === 201, r.data);
    r = await post(B, r3, {}, 'withdraw');
    check('B 포기 → waiting', r.status === 200 && r.data.request.status === 'waiting', r.data);
    r = await msgs(A, r3);
    check('포기 뒤 요청자 채팅 조회 → 409 CHAT_NOT_AVAILABLE', r.status === 409 && errCode(r) === 'CHAT_NOT_AVAILABLE', r.data);
    r = await msgs(B, r3);
    check('포기한 B 도 채팅 접근 불가 (403)', r.status === 403, r.data);
    await accept(C, r3);
    r = await msgs(C, r3);
    check('C 수락(미확인) → 아직 채팅 불가', r.status === 409, r.data);
    await post(A, r3);
    r = await msgs(C, r3);
    check('C 확인 뒤 채팅 열림, B 와의 대화는 보이지 않음', r.status === 200 && r.data.messages.length === 0 && !dump(r).includes('비밀 이야기'), r.data);
    r = await msgs(A, r3);
    check('요청자에게도 B 와의 대화는 보이지 않음', r.status === 200 && r.data.messages.length === 0, r.data);

    section('7. 취소 → 읽기 전용');
    const r5 = await mk('취소 테스트');
    await accept(B, r5);
    await post(A, r5);
    await say(A, r5, '곧 취소할게요');
    r = await post(A, r5, {}, 'cancel');
    check('요청자 취소 → cancelled', r.status === 200 && r.data.request.status === 'cancelled', r.data);
    r = await msgs(B, r5);
    check('취소 뒤에는 읽기만', r.status === 200 && r.data.canWrite === false && r.data.messages.length === 1, r.data);
    r = await say(B, r5, '취소 뒤 전송');
    check('취소 뒤 전송 → 409 CHAT_CLOSED', r.status === 409 && errCode(r) === 'CHAT_CLOSED', r.data);

    section('8. 확인 시간 초과 (CONFIRM_TIMEOUT_MIN=' + config.match.confirmTimeoutMin + ')');
    const r4 = await mk('시간 초과');
    await accept(B, r4);
    const r6 = await mk('확인된 요청은 유지');
    await accept(C, r6);
    await post(A, r6);
    await pool.query('UPDATE help_requests SET accepted_at = NOW() - INTERVAL ? MINUTE WHERE id IN (?, ?)', [config.match.confirmTimeoutMin + 1, r4, r6]);
    await expireOverdue();
    await sleep(600); // 알림은 백그라운드로 저장된다
    const row4 = await reqRow(r4);
    check('확인이 없던 요청은 다시 waiting, 도우미 해제', row4.status === 'waiting' && row4.helper_id === null && Number(row4.helper_confirmed) === 0, row4);
    const row6 = await reqRow(r6);
    check('이미 확인한 요청은 그대로 accepted', row6.status === 'accepted' && Number(row6.helper_id) === C.id && Number(row6.helper_confirmed) === 1, row6);
    const inboxA = (await api('GET', '/notifications?limit=30', { token: A.token })).data.items;
    const inboxB = (await api('GET', '/notifications?limit=30', { token: B.token })).data.items;
    check('요청자에게 request_confirm_timeout 알림', inboxA.some((n) => n.type === 'request_confirm_timeout' && n.requestId === r4), inboxA.map((n) => n.type));
    check('도우미에게 request_confirm_timeout_helper 알림', inboxB.some((n) => n.type === 'request_confirm_timeout_helper' && n.requestId === r4), inboxB.map((n) => n.type));
    r = await post(A, r4);
    check('시간 초과 뒤 확인 시도 → 409 NO_PENDING_HELPER', r.status === 409 && errCode(r) === 'NO_PENDING_HELPER', r.data);
    r = await accept(B, r4);
    check('시간 초과된 도우미는 다시 수락할 수 있음 (거절과 다름)', r.status === 200, r.data);

    section('9. 보관 기간이 지난 채팅 삭제');
    await pool.query("INSERT INTO chat_messages (id, request_id, helper_id, sender_id, body_enc, created_at) VALUES (?, ?, ?, ?, ?, NOW() - INTERVAL ? DAY)", [1, r1, B.id, B.id, Buffer.from('old'), config.match.chatRetentionDays + 5]);
    const del = await chatSvc.purgeOld(config.match.chatRetentionDays);
    const [[oldLeft]] = await pool.query('SELECT COUNT(*) AS n FROM chat_messages WHERE id = 1');
    const [[newLeft]] = await pool.query('SELECT COUNT(*) AS n FROM chat_messages WHERE request_id = ?', [r1]);
    check('오래된 메시지만 삭제되고 최근 메시지는 남음', del >= 1 && Number(oldLeft.n) === 0 && Number(newLeft.n) >= 7, { del, oldLeft, newLeft });

    ok = true;
  } finally {
    for (const s of sockets) { try { s.ws.terminate(); } catch { /* 무시 */ } }
    if (users.length) {
      await pool.query('DELETE FROM exchanges WHERE user_id IN (?)', [users]);
      await pool.query('DELETE FROM ad_logs WHERE user_id IN (?)', [users]);
      await pool.query('DELETE FROM point_ledger WHERE user_id IN (?)', [users]);
      await pool.query('DELETE FROM help_requests WHERE requester_id IN (?) OR helper_id IN (?)', [users, users]);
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
