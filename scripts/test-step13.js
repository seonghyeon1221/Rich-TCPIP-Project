'use strict';
/**
 * 13단계 자동 테스트: 채팅 암호화 저장 / 읽지 않은 채팅 개수 — 서버가 실행 중이어야 합니다 (npm start)
 *   npm run test:step13
 * 테스트가 만든 사용자/요청/알림/그룹/채팅은 마지막에 삭제합니다.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const WebSocket = require('ws');
const config = require('../src/config');
const { pool, closePool } = require('../src/db');
const { resolveNetwork } = require('../src/utils/network');
const { expireOverdue } = require('../src/services/requests');
const fs = require('fs');
const cc = require('../src/utils/chatCrypto');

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
    const accept = async (u, id) => {
      await pool.query("DELETE FROM help_logs WHERE to_status = 'accepted' AND actor_id IN (?)", [[B.id, C.id]]);
      return api('POST', `/requests/${id}/accept`, { token: u.token, json: CITY });
    };
    const act = (u, id, path) => api('POST', `/requests/${id}/${path}`, { token: u.token, json: {} });
    const msgs = (u, id, q = '') => api('GET', `/requests/${id}/messages${q}`, { token: u.token });
    const say = (u, id, body) => api('POST', `/requests/${id}/messages`, { token: u.token, json: { body } });
    const unreadOf = async (u, id) => (await api('GET', `/requests/${id}`, { token: u.token })).data.request.chatUnread;
    const summary = (u) => api('GET', '/requests/chat-unread', { token: u.token });

    const wsA = await connect(A); sockets.push(wsA.c);

    const r1 = await mk('암호화/읽음 테스트');
    await accept(B, r1);
    await act(A, r1, 'confirm');

    section('1. 메시지는 DB 에 암호문으로만 저장');
    const [cols] = await pool.query("SELECT column_name AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'chat_messages'");
    check('평문 열(body)이 없고 body_enc 만 있음', !cols.some((c) => c.n === 'body') && cols.some((c) => c.n === 'body_enc'), cols);
    const MARK = rnd(6); // 로그 검사용 무작위 표식
    const SECRET = '비밀번호는 4321 이에요 😀 ' + MARK;
    let r = await say(B, r1, SECRET);
    check('전송 → 201, 응답에는 평문', r.status === 201 && r.data.message.body === SECRET, r.data);
    const id1 = r.data.message.id;
    const [[row1]] = await pool.query('SELECT body_enc FROM chat_messages WHERE id = ?', [id1]);
    const raw = row1.body_enc;
    check('DB 값은 Buffer 이고 버전 바이트(1)로 시작', Buffer.isBuffer(raw) && raw[0] === cc.VERSION, raw && raw.length);
    check('DB 값 어디에도 평문(한글/숫자/이모지)이 없음', !raw.toString('utf8').includes('4321') && !raw.toString('latin1').includes('4321') && !raw.includes(Buffer.from(SECRET.slice(0, 6))), raw.toString('hex').slice(0, 60));
    check('암호문은 평문보다 길다 (IV 12 + 태그 16 + 버전 1)', raw.length === 1 + 12 + 16 + Buffer.byteLength(SECRET), [raw.length, Buffer.byteLength(SECRET)]);
    r = await say(B, r1, SECRET);
    const [[row2]] = await pool.query('SELECT body_enc FROM chat_messages WHERE id = ?', [r.data.message.id]);
    check('같은 문장을 다시 보내도 암호문이 다름 (매번 새 IV)', !row2.body_enc.equals(raw), null);
    r = await msgs(A, r1);
    check('조회하면 평문으로 복호화되어 보임', r.status === 200 && r.data.messages.length === 2 && r.data.messages.every((m) => m.body === SECRET), r.data);
    r = await say(B, r1, '😀'.repeat(1000));
    check('4바이트 문자(이모지) 1000자도 저장/복호화 가능', r.status === 201 && r.data.message.body === '😀'.repeat(1000), r.status);
    const emojiId = r.data.message.id;
    const [[big]] = await pool.query('SELECT LENGTH(body_enc) AS n FROM chat_messages WHERE id = ?', [emojiId]);
    check('가장 긴 경우도 열 크기(4100바이트) 안', Number(big.n) <= 4100, big);
    r = await msgs(A, r1, `?after=${row2 ? id1 : 0}&limit=100`);
    check('after 조회도 복호화', r.status === 200 && r.data.messages.length >= 2, r.status);

    section('2. 변조/바꿔치기 감지 (AAD 로 행에 묶임)');
    const [all] = await pool.query('SELECT id, body_enc FROM chat_messages WHERE request_id = ? ORDER BY id', [r1]);
    const [m1row, m2row] = all;
    // (a) 한 바이트 변조
    const tampered = Buffer.from(m1row.body_enc); tampered[tampered.length - 1] ^= 0x01;
    await pool.query('UPDATE chat_messages SET body_enc = ? WHERE id = ?', [tampered, m1row.id]);
    r = await msgs(A, r1);
    const t1 = r.data.messages.find((m) => m.id === m1row.id);
    check('변조된 메시지만 "[읽을 수 없는 메시지]" 로 표시', t1.body === '[읽을 수 없는 메시지]' && r.data.messages.filter((m) => m.body === SECRET).length === 1, r.data.messages.map((m) => m.body.slice(0, 10)));
    check('나머지 대화와 응답 자체는 정상 (500 아님)', r.status === 200 && r.data.messages.length === all.length, r.status);
    // (b) 다른 행의 암호문을 옮겨 붙임
    await pool.query('UPDATE chat_messages SET body_enc = ? WHERE id = ?', [m1row.body_enc, m1row.id]); // 원복
    await pool.query('UPDATE chat_messages SET body_enc = ? WHERE id = ?', [m2row.body_enc, m1row.id]);
    r = await msgs(A, r1);
    const swapped = r.data.messages.find((m) => m.id === m1row.id);
    check('다른 행의 암호문을 붙여 넣으면 복호화 실패', swapped.body === '[읽을 수 없는 메시지]', swapped);
    await pool.query('UPDATE chat_messages SET body_enc = ? WHERE id = ?', [m1row.body_enc, m1row.id]); // 원복
    r = await msgs(A, r1);
    check('원복하면 다시 정상', r.data.messages.find((m) => m.id === m1row.id).body === SECRET, null);
    // (c) 다른 키
    const otherKey = Buffer.alloc(32, 7);
    check('다른 키로는 복호화 불가 (null)', cc.decrypt(m1row.body_enc, { id: m1row.id, requestId: r1, helperId: B.id, senderId: B.id }, otherKey) === null, null);
    check('올바른 키 + 올바른 문맥이면 복호화됨', cc.decrypt(m1row.body_enc, { id: m1row.id, requestId: r1, helperId: B.id, senderId: B.id }) === SECRET, null);
    check('문맥(보낸 사람)이 다르면 복호화 불가', cc.decrypt(m1row.body_enc, { id: m1row.id, requestId: r1, helperId: B.id, senderId: A.id }) === null, null);

    const logPath = process.env.SERVER_LOG || '/tmp/claude-0/server.log';
    if (fs.existsSync(logPath)) {
      const log = fs.readFileSync(logPath, 'utf8');
      check('서버 로그에 메시지 내용이 남지 않음', !log.includes(MARK) && !log.includes('비밀번호는'), null);
    }
    check('.env 의 암호화 키가 응답/문서 어디에도 노출되지 않음', !dump(await api('GET', '/legal')).includes(process.env.CHAT_ENCRYPTION_KEY), null);

    section('3. 읽지 않은 채팅 개수');
    const r2 = await mk('읽음 표시');
    await accept(B, r2);
    r = await api('GET', `/requests/${r2}`, { token: A.token });
    check('확인 전에는 chatUnread 필드가 없음', r.data.request.chatUnread === undefined && r.data.request.helperConfirmed === false, r.data.request);
    r = await summary(A);
    check('확인 전 대화는 합계에 없음 (방 목록에 r2 없음)', r.status === 200 && !r.data.rooms.some((x) => x.requestId === r2), r.data);
    await act(A, r2, 'confirm');
    check('확인 직후 0', (await unreadOf(A, r2)) === 0 && (await unreadOf(B, r2)) === 0);
    await say(B, r2, 'one'); await say(B, r2, 'two'); await say(B, r2, 'three');
    check('B 가 3개 보내면 요청자 A 의 chatUnread=3', (await unreadOf(A, r2)) === 3);
    check('보낸 사람 B 본인은 0 (자기 메시지는 안 셈)', (await unreadOf(B, r2)) === 0);
    r = await api('GET', `/requests/${r2}`, { token: E.token });
    check('제3자에게는 chatUnread 필드가 없음', r.status === 200 && r.data.request.chatUnread === undefined, r.data.request);
    r = await api('GET', '/requests?scope=requested&status=accepted&pageSize=20', { token: A.token });
    const listed = r.data.items.find((i) => i.id === r2);
    check('목록(내가 올린 요청)에도 chatUnread=3', listed && listed.chatUnread === 3, listed);
    r = await api('GET', '/requests?scope=helping&pageSize=20', { token: B.token });
    check('도우미 목록에서는 0', r.data.items.find((i) => i.id === r2).chatUnread === 0, r.data.items);
    r = await summary(A);
    const roomR2 = r.data.rooms.find((x) => x.requestId === r2);
    check('GET /requests/chat-unread: 합계/방별 개수', r.status === 200 && roomR2 && roomR2.unread === 3 && r.data.total >= 3, r.data);
    r = await summary(E);
    check('제3자의 합계는 0', r.data.total === 0 && r.data.rooms.length === 0, r.data);
    r = await api('GET', '/requests/chat-unread');
    check('토큰 없이 → 401', r.status === 401, r.data);
    const push = await waitFor(wsA.c, (m) => m.type === 'chat' && m.requestId === r2);
    check('실시간 chat 이벤트에 보낸 사람 닉네임(from)이 있음', !!push && push.from === B.nickname, push);

    r = await msgs(A, r2, '?limit=1');
    check('A 가 채팅을 열면(최신 조회) 모두 읽음 → 0', r.status === 200 && (await unreadOf(A, r2)) === 0, r.data);
    await say(B, r2, 'four');
    check('이후 새 메시지만 다시 셈 → 1', (await unreadOf(A, r2)) === 1);
    const first = (await msgs(A, r2, '?limit=1')).data.messages[0]; // 이 호출로 다시 읽음 처리됨
    await say(B, r2, 'five');
    r = await msgs(A, r2, `?before=${first.id}&limit=5`);
    check('이전 대화 더 보기(before)는 읽음에 영향 없음 → 여전히 1', r.status === 200 && (await unreadOf(A, r2)) === 1, null);
    r = await api('POST', `/requests/${r2}/messages/read`, { token: A.token, json: {} });
    check('읽음 표시 API → 200, 전체 합계 반환', r.status === 200 && typeof r.data.total === 'number' && !r.data.rooms.some((x) => x.requestId === r2), r.data);
    check('→ chatUnread=0', (await unreadOf(A, r2)) === 0);
    r = await api('POST', `/requests/${r2}/messages/read`, { token: E.token, json: {} });
    check('제3자의 읽음 표시 → 403', r.status === 403, r.data);
    r = await api('POST', `/requests/${r2}/messages/read`, { json: {} });
    check('토큰 없이 읽음 표시 → 401', r.status === 401, r.data);
    const r2b = await mk('확인 전 읽음');
    await accept(B, r2b);
    r = await api('POST', `/requests/${r2b}/messages/read`, { token: A.token, json: {} });
    check('확인 전 읽음 표시 → 409 CHAT_NOT_AVAILABLE', r.status === 409 && errCode(r) === 'CHAT_NOT_AVAILABLE', r.data);

    await say(B, r2, 'six');
    await say(A, r2, '답장');
    check('내가 답장을 보내면 그 시점까지 읽은 것으로 처리 → 0', (await unreadOf(A, r2)) === 0);
    check('답장을 받은 B 는 1', (await unreadOf(B, r2)) === 1);

    section('4. 읽지 않은 개수가 새어 나가지 않는 경우');
    const r3 = await mk('도우미 교체');
    await accept(B, r3);
    await act(A, r3, 'confirm');
    await say(B, r3, '이전 도우미의 메시지');
    check('B 의 메시지 → A 의 chatUnread=1', (await unreadOf(A, r3)) === 1);
    await act(B, r3, 'withdraw');
    r = await summary(A);
    check('도우미가 포기하면 그 방의 읽지 않은 개수는 합계에서 빠짐', !r.data.rooms.some((x) => x.requestId === r3), r.data);
    await accept(C, r3);
    await act(A, r3, 'confirm');
    check('새 도우미 C 와의 방은 0 부터 (이전 도우미 메시지 안 셈)', (await unreadOf(A, r3)) === 0 && (await unreadOf(C, r3)) === 0);
    await say(C, r3, 'C 입니다');
    check('C 의 메시지만 셈 → 1', (await unreadOf(A, r3)) === 1);
    await pool.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES (?, ?)', [A.id, C.id]);
    r = await summary(A);
    check('차단한 사람과의 방은 합계에서 제외', !r.data.rooms.some((x) => x.requestId === r3), r.data);
    await pool.query('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', [A.id, C.id]);
    r = await summary(A);
    check('차단을 풀면 다시 셈', r.data.rooms.some((x) => x.requestId === r3 && x.unread === 1), r.data);
    await pool.query("UPDATE help_requests SET status = 'completed', completed_at = NOW() WHERE id = ?", [r3]);
    check('완료된 요청의 안 읽은 메시지도 읽을 때까지 표시', (await unreadOf(A, r3)) === 1);
    r = await msgs(A, r3);
    check('완료 뒤에 열어서 읽으면 0', r.status === 200 && (await unreadOf(A, r3)) === 0, r.data);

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
