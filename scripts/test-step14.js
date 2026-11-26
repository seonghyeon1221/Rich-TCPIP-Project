'use strict';
/**
 * 14단계 자동 테스트: 푸시(FCM) 토큰 등록 / 발송 대상·내용 — 서버가 실행 중이어야 합니다 (npm start)
 *   npm run test:step14
 * 실제 FCM 은 부르지 않고, 이 테스트 프로세스 안에서 가짜 발송기를 끼워 "누구에게 무엇을 보내는지"만 확인합니다.
 * 테스트가 만든 사용자/요청/알림/그룹/채팅은 마지막에 삭제합니다.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../src/config');
const { pool, closePool } = require('../src/db');
const { resolveNetwork } = require('../src/utils/network');
const { expireOverdue } = require('../src/services/requests');
const push = require('../src/services/push');
const notifications = require('../src/services/notifications');
const chat = require('../src/services/chat');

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


const CITY = { lat: 37.5665, lng: 126.978 };
const tokenOf = (label) => `tok_${label}_${rnd(12)}_${rnd(12)}`; // 형식 검사를 통과하는 가짜 FCM 토큰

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
  let ok = false;

  // 가짜 발송기: 호출 기록을 모으고, FAIL 로 시작하는 토큰은 "없는 토큰" 으로 응답
  const calls = [];
  const mock = async (tokens, msg) => {
    calls.push({ tokens: [...tokens], msg });
    return tokens.map((t) => (t.startsWith('FAILtok') ? { ok: false, invalid: true } : { ok: true, invalid: false }));
  };
  const reset = () => { calls.length = 0; };
  const sentTo = () => calls.flatMap((c) => c.tokens);

  try {
    const A = await signup('F', 'A'); users.push(A.id); // 요청자
    const E = await signup('F', 'E'); users.push(E.id); // 제3자(여성: 히든 카테고리 수신 대상)
    const B = await signup('M', 'B'); users.push(B.id); // 도우미
    await pool.query('UPDATE users SET premium_until = NOW() + INTERVAL 1 DAY WHERE id IN (?)', [users]);
    for (const u of [A, E, B]) {
      const j = await api('POST', '/groups/join', { token: u.token, json: { name: 'Test Group' } });
      if (j.status !== 201 && j.status !== 200) throw new Error(`그룹 가입 실패: ${dump(j)}`);
    }
    const reg = (u, token, platform = 'android') => api('PUT', '/me/push-token', { token: u.token, json: { token, platform } });
    const rowsOf = async (token) => (await pool.query('SELECT device_id, user_id FROM push_tokens WHERE token = ?', [token]))[0];
    const ctxOf = async (u) => {
      const [[g]] = await pool.query('SELECT group_id FROM group_members WHERE user_id = ? LIMIT 1', [u.id]);
      const [[x]] = await pool.query('SELECT gender FROM users WHERE id = ?', [u.id]);
      return { userId: u.id, groupId: Number(g.group_id), gender: x.gender };
    };

    section('1. 토큰 등록 API');
    let r = await api('PUT', '/me/push-token', { json: { token: tokenOf('x'), platform: 'android' } });
    check('토큰 없이 등록 → 401', r.status === 401, r.data);
    r = await reg(A, 'short');
    check('너무 짧은 토큰 → 400', r.status === 400 && errCode(r) === 'VALIDATION', r.data);
    r = await reg(A, 'bad token with spaces and ; semicolons 12345');
    check('허용되지 않는 문자가 있는 토큰 → 400', r.status === 400, r.data);
    r = await reg(A, tokenOf('A'), 'windows');
    check('platform 이 android/ios 가 아니면 400', r.status === 400, r.data);
    const tA = tokenOf('A');
    r = await reg(A, tA);
    check('정상 등록 → 200 + pushEnabled(true/false)', r.status === 200 && r.data.ok === true && typeof r.data.pushEnabled === 'boolean', r.data);
    check('DB 에 그 기기(device_id)와 사용자로 저장됨', (await rowsOf(tA)).length === 1 && Number((await rowsOf(tA))[0].device_id) === A.deviceId && Number((await rowsOf(tA))[0].user_id) === A.id);
    r = await reg(A, tA);
    check('같은 토큰을 다시 등록해도 1행 (멱등)', r.status === 200 && (await rowsOf(tA)).length === 1);
    const tA2 = tokenOf('A2');
    await reg(A, tA2, 'ios');
    const [aRows] = await pool.query('SELECT token FROM push_tokens WHERE device_id = ?', [A.deviceId]);
    check('토큰이 갱신되면 그 기기의 행은 새 토큰 1개', aRows.length === 1 && aRows[0].token === tA2, aRows);
    r = await api('DELETE', '/me/push-token', { token: A.token });
    check('삭제 → 200 이고 행이 사라짐', r.status === 200 && (await rowsOf(tA2)).length === 0, r.data);

    section('2. 같은 폰에서 계정을 바꾸면 토큰이 새 계정으로 옮겨짐');
    const shared = tokenOf('shared');
    await reg(B, shared);
    await reg(E, shared);
    const sr = await rowsOf(shared);
    check('같은 토큰은 한 기기에만 (마지막으로 등록한 E)', sr.length === 1 && Number(sr[0].user_id) === E.id, sr);

    section('3. 알림 → 푸시 (대상/내용)');
    push.setSender(mock);
    const tAx = tokenOf('A'); const tBx = tokenOf('B');
    await reg(A, tAx); await reg(B, tBx);
    const mk = async (title, category = 'errand') => {
      const r2 = await api('POST', '/requests', { token: A.token, json: { category, title: T(title), ...CITY } });
      if (r2.status !== 201) throw new Error(`요청 등록 실패: ${dump(r2)}`);
      return r2.data.request.id;
    };
    const r1 = await mk('택배 좀 받아 주세요');
    reset();
    await notifications.notifyUser(A.id, 'request_accepted', r1);
    await sleep(300);
    check('요청자 A 의 기기에만 발송 (B 에게는 안 감)', sentTo().length === 1 && sentTo()[0] === tAx, sentTo());
    const m1 = calls[0] && calls[0].msg;
    check('제목은 알림 제목, 본문은 고정 문구', m1 && m1.title === '도우미가 수락했어요' && m1.body === '자세한 내용은 앱에서 확인해 주세요.', m1);
    check('푸시 어디에도 요청 제목/닉네임이 없음 (내용 비노출)', m1 && !JSON.stringify(m1).includes(tag) && !JSON.stringify(m1).includes(B.nickname), m1);
    check('data 는 문자열만 (kind/type/requestId)', m1 && m1.data.kind === 'notification' && m1.data.type === 'request_accepted' && m1.data.requestId === String(r1) && Object.values(m1.data).every((v) => typeof v === 'string'), m1 && m1.data);

    reset();
    const HIDDEN_TITLE = T('비공개 카테고리 요청');
    const hr = await mk('비공개 카테고리 요청', HID);
    await reg(E, tokenOf('E')); // E: 공유 토큰은 위에서 E 로 옮겨졌으니 새 토큰도 하나 더
    reset();
    await notifications.notifyRequestCreated(hr);
    await sleep(300);
    const mh = calls.map((c) => c.msg);
    check('히든 카테고리 새 요청 푸시: 수신 대상(같은 성별)에게만 감', calls.length >= 1 && !sentTo().includes(tAx) && !sentTo().includes(tBx), sentTo());
    check('푸시에 카테고리 이름/요청 제목이 없음', mh.length >= 1 && mh.every((m) => !JSON.stringify(m).includes(HIDN) && !JSON.stringify(m).includes(HIDDEN_TITLE) && !JSON.stringify(m).includes(tag)), mh);

    section('4. 로그아웃/세션 해제된 기기에는 보내지 않음');
    await api('POST', '/auth/logout', { token: B.token });
    check('로그아웃하면 토큰이 삭제됨', (await rowsOf(tBx)).length === 0);
    await pool.query('UPDATE devices SET refresh_token_hash = NULL WHERE id = ?', [A.deviceId]); // 서버가 모르게 세션만 끊긴 경우
    reset();
    await notifications.notifyUser(A.id, 'request_started', r1);
    await sleep(300);
    check('세션이 끊긴 기기(토큰이 남아 있어도)에는 발송하지 않음', calls.length === 0, sentTo());
    await pool.query("UPDATE devices SET refresh_token_hash = 'x' WHERE id = ?", [A.deviceId]);
    reset();
    await pool.query("UPDATE users SET status = 'banned' WHERE id = ?", [A.id]);
    await notifications.notifyUser(A.id, 'request_started', r1);
    await sleep(300);
    check('영구정지 계정에는 발송하지 않음', calls.length === 0, sentTo());
    await pool.query("UPDATE users SET status = 'active' WHERE id = ?", [A.id]);

    section('5. 없는 토큰은 정리');
    const dead = 'FAILtok_' + rnd(14);
    await reg(A, dead);
    reset();
    await notifications.notifyUser(A.id, 'request_started', r1);
    await sleep(300);
    check('FCM 이 없는 토큰이라고 하면 그 토큰을 삭제', (await rowsOf(dead)).length === 0 && calls.length === 1, calls.length);

    section('6. 채팅 → 푸시 (본문 비노출)');
    const B2 = await signup('M', 'B2'); users.push(B2.id);
    await pool.query('UPDATE users SET premium_until = NOW() + INTERVAL 1 DAY WHERE id = ?', [B2.id]);
    await api('POST', '/groups/join', { token: B2.token, json: { name: 'Test Group' } });
    const tA3 = tokenOf('A3'); const tB2 = tokenOf('B2');
    await reg(A, tA3); await reg(B2, tB2);
    const r2 = await mk('채팅 푸시');
    await pool.query("DELETE FROM help_logs WHERE to_status = 'accepted' AND actor_id = ?", [B2.id]);
    await api('POST', `/requests/${r2}/accept`, { token: B2.token, json: CITY });
    await api('POST', `/requests/${r2}/confirm`, { token: A.token, json: {} });
    reset();
    const SECRET = 'SECRETBODY' + rnd(5);
    await chat.sendMessage(await ctxOf(B2), r2, SECRET);
    await sleep(300);
    check('B2 가 보내면 상대 A 의 기기에만 발송', calls.length === 1 && calls[0].tokens.includes(tA3) && !calls[0].tokens.includes(tB2), calls.map((c) => c.tokens));
    const mc = calls[0] && calls[0].msg;
    check('채팅 푸시: 제목 고정, 본문은 닉네임만, 메시지 내용 없음', mc && mc.title === '새 채팅 메시지' && mc.body.includes(B2.nickname) && !JSON.stringify(mc).includes(SECRET), mc);
    check('data 에 kind=chat, requestId, sender', mc && mc.data.kind === 'chat' && mc.data.requestId === String(r2) && mc.data.sender === B2.nickname, mc && mc.data);
    check('모든 푸시 data 키가 FCM 예약어(from, notification, gcm*, google* 등)가 아님', calls.every((c) => Object.keys(c.msg.data).every((k) => !push.RESERVED_DATA_KEY.test(k))), calls.map((c) => Object.keys(c.msg.data)));
    check('같은 방은 같은 collapseKey (알림이 쌓이지 않고 교체)', mc && mc.collapseKey === `chat-${r2}`, mc);
    reset();
    await chat.sendMessage(await ctxOf(A), r2, 'reply');
    await sleep(300);
    check('A 가 답하면 B2 에게만 발송', calls.length === 1 && calls[0].tokens.includes(tB2) && !calls[0].tokens.includes(tA3), calls.map((c) => c.tokens));

    section('6-1. 토큰 삭제 기준');
    const keep = tokenOf('keepme');
    await reg(A, keep);
    push.setSender(async (tokens) => tokens.map(() => ({ ok: false, invalid: false, code: 'messaging/invalid-argument' })));
    await push.sendToUsers([A.id], { title: 't', body: 'b', data: { kind: 'x' }, collapseKey: 'k' });
    check('invalid-argument(형식 오류)로는 토큰을 지우지 않음', (await rowsOf(keep)).length === 1);
    push.setSender(async (tokens) => tokens.map(() => ({ ok: false, invalid: true, code: 'messaging/registration-token-not-registered' })));
    await push.sendToUsers([A.id], { title: 't', body: 'b', data: { kind: 'x' }, collapseKey: 'k' });
    check('registration-token-not-registered 이면 토큰을 지움', (await rowsOf(keep)).length === 0);
    push.setSender(mock);
    reset();
    const bad = await push.sendToUsers([A.id], { title: 't', body: 'b', data: { from: 'x' }, collapseKey: 'k' });
    check('예약어 data 키를 쓰면 보내지 않고 0 (미리 막음)', bad === 0 && calls.length === 0, bad);

    section('7. 시험 푸시 / 꺼짐 상태');
    r = await api('POST', '/me/push-test', { token: A.token, json: {} });
    check('서버 푸시가 꺼져 있으면 409 PUSH_DISABLED, 켜져 있으면 sent 개수', (r.status === 409 && errCode(r) === 'PUSH_DISABLED') || (r.status === 200 && typeof r.data.sent === 'number'), r.data);
    r = await api('POST', '/me/push-test', { json: {} });
    check('토큰 없이 시험 푸시 → 401', r.status === 401, r.data);
    push.setSender(null);
    reset();
    const n = await push.sendToUsers([A.id], { title: 't', body: 'b', data: {}, collapseKey: 'k' });
    check('발송기가 없으면(푸시 꺼짐) 아무것도 보내지 않고 0', n === 0 && calls.length === 0, n);
    check('설정 안 된 상태의 enabled() 는 false', push.enabled() === false);

    ok = true;
  } finally {
    push.setSender(null);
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
