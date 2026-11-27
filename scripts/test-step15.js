'use strict';
/**
 * 15단계 자동 테스트: 도우미 성공률 / 업적 배지 / 실시간 현황판 / 동네 랭킹 — 서버가 실행 중이어야 합니다 (npm start)
 *   npm run test:step15
 * 완료 기록은 DB 에 직접 넣어(시각을 마음대로 정할 수 있게) 계산 결과와 공개 범위를 확인합니다.
 * 테스트가 만든 사용자/요청/알림/그룹/채팅은 마지막에 삭제합니다.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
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

  try {
    const A = await signup('F', 'A'); users.push(A.id); // 요청자 (여성: 비공개 카테고리 가능)
    const E = await signup('F', 'E'); users.push(E.id); // 제3자 (여성)
    const B = await signup('M', 'B'); users.push(B.id); // 도우미 1
    const C = await signup('F', 'C'); users.push(C.id); // 도우미 2 (여성: 비공개 카테고리 도우미 가능)
    const D = await signup('M', 'D'); users.push(D.id); // 그룹 미가입자
    await pool.query('UPDATE users SET premium_until = NOW() + INTERVAL 1 DAY WHERE id IN (?)', [users]); // 하루 요청 한도 해제
    for (const u of [A, E, B, C]) {
      const j = await api('POST', '/groups/join', { token: u.token, json: { name: 'Test Group' } });
      if (j.status !== 201 && j.status !== 200) throw new Error(`그룹 가입 실패: ${dump(j)}`);
    }
    const [[g]] = await pool.query('SELECT group_id FROM group_members WHERE user_id = ? LIMIT 1', [A.id]);
    const groupId = Number(g.group_id);

    // 완료/진행 기록을 직접 만든다. when 은 우리가 만든 SQL 식(사용자 입력 아님)
    const night = (k) => `DATE_ADD(DATE_SUB(CURDATE(), INTERVAL ${k} DAY), INTERVAL 23 HOUR)`;
    async function seed({ helper, status, cat = 'errand', comp = null, acc = null, cr = null, log = true, title = 'seed' }) {
      const [r] = await pool.query(
        `INSERT INTO help_requests (group_id, requester_id, helper_id, category_id, title, latitude, longitude, reward_points, status,
                                    accepted_at, helper_confirmed, completed_at, expires_at, created_at)
         VALUES (?, ?, ?, (SELECT id FROM categories WHERE code = ?), ?, ?, ?, 100, ?, ${acc || 'NULL'}, 1, ${comp || 'NULL'}, DATE_ADD(NOW(), INTERVAL 1 DAY), ${cr || 'NOW()'})`,
        [groupId, A.id, helper.id, cat, T(title), CITY.lat, CITY.lng, status]
      );
      if (log) await pool.query("INSERT INTO help_logs (request_id, actor_id, from_status, to_status, note) VALUES (?, ?, 'waiting', 'accepted', 'seed')", [r.insertId, helper.id]);
      return Number(r.insertId);
    }
    const doneAt = (k) => ({ comp: night(k), acc: `DATE_SUB(${night(k)}, INTERVAL 10 MINUTE)`, cr: `DATE_SUB(${night(k)}, INTERVAL 12 MINUTE)` });

    section('1. 로그인 필요 / 기록이 없을 때');
    for (const [m, p] of [['GET', '/me/stats'], ['GET', '/requests/board'], ['GET', '/groups/ranking'], ['PUT', '/me/ranking-visibility']]) {
      const r0 = await api(m, p, m === 'PUT' ? { json: { hidden: true } } : {});
      check(`${m} ${p} 토큰 없이 → 401`, r0.status === 401, r0.data);
    }
    let r = await api('GET', '/me/stats', { token: B.token });
    check('기록이 없으면 수락 수 0, 성공률 null', r.status === 200 && r.data.stats.attempts === 0 && r.data.stats.average === null && r.data.stats.recent.length === 0, r.data);
    check('기록이 없으면 배지는 전부 미획득', r.data.badges.length >= 5 && r.data.badges.every((b) => b.earned === false && b.progress === 0), r.data.badges);

    section('2. 도우미 성공률 계산');
    await seed({ helper: B, status: 'completed', ...doneAt(1) });
    await seed({ helper: B, status: 'completed', ...doneAt(2) });
    await seed({ helper: B, status: 'completed', ...doneAt(3) });
    await seed({ helper: B, status: 'cancelled', acc: 'DATE_SUB(NOW(), INTERVAL 1 DAY)' });
    const pId = await seed({ helper: B, status: 'in_progress', acc: 'DATE_SUB(NOW(), INTERVAL 5 MINUTE)', cr: 'DATE_SUB(NOW(), INTERVAL 8 MINUTE)' });
    r = await api('GET', '/me/stats', { token: B.token });
    const s = r.data.stats;
    check('완료 3 / 놓침 1 / 진행 1 → 수락 수 4, 완료 3, 성공률 0.75', s.attempts === 4 && s.hits === 3 && s.misses === 1 && s.pending === 1 && s.average === 0.75, s);
    check('평균 수락 시간 120초, 평균 완료 시간 10분, 이번 주 3건', s.avgAcceptSec === 120 && s.avgDoneMin === 10 && s.weekHits === 3, s);
    check('최근 결과는 최신이 앞 (진행 중은 제외)', JSON.stringify(s.recent) === JSON.stringify(['M', 'H', 'H', 'H']), s.recent);
    check('획득 포인트는 숫자', typeof s.pointsEarned === 'number', s);
    const bd = Object.fromEntries(r.data.badges.map((b) => [b.code, b]));
    check('배지: 첫 도움/번개 도우미/올빼미/꾸준함 획득', bd.first_help.earned && bd.fast_responder.earned && bd.night_owl.earned && bd.regular.earned, r.data.badges);
    check('배지: 동네 단골(10번)은 3/10, 100% 달성는 미획득', !bd.help_10.earned && bd.help_10.progress === 3 && bd.help_10.target === 10 && !bd.perfect_average.earned && !bd.help_50.earned, r.data.badges);
    r = await api('GET', '/me/stats', { token: A.token });
    check('기록 없는 다른 사람 것은 영향 없음', r.data.stats.attempts === 0, r.data.stats);

    section('3. 요청자가 보는 도우미 성공률');
    r = await api('GET', `/requests/${pId}/helper-stats`, { token: A.token });
    check('요청자는 수락한 도우미의 성공률을 봄', r.status === 200 && r.data.stats.attempts === 4 && r.data.stats.average === 0.75, r.data);
    check('공개용에는 세부(평균 완료 시간/획득 포인트)가 없고 최근 결과는 5개 이하', r.data.stats.avgDoneMin === undefined && r.data.stats.pointsEarned === undefined && r.data.stats.recent.length <= 5, r.data);
    r = await api('GET', `/requests/${pId}/helper-stats`, { token: B.token });
    check('도우미 본인도 볼 수 있음', r.status === 200, r.data);
    r = await api('GET', `/requests/${pId}/helper-stats`, { token: E.token });
    check('제3자는 404 (없는 요청과 같음)', r.status === 404, r.data);
    r = await api('GET', `/requests/${pId}/helper-stats`, { token: D.token });
    check('그룹 미가입자는 403', r.status === 403, r.data);
    r = await api('GET', `/requests/${pId}/helper-stats`);
    check('토큰 없이 → 401', r.status === 401);

    section('4. 실시간 현황판');
    const mkReq = async (u, category, title) => {
      const x = await api('POST', '/requests', { token: u.token, json: { category, title: T(title), ...CITY } });
      if (x.status !== 201) throw new Error(`요청 등록 실패: ${dump(x)}`);
      return x.data.request.id;
    };
    const wId = await mkReq(A, 'errand', '택배 받아 주세요');
    const wHid = await mkReq(A, HID, '비공개 요청');
    r = await api('GET', `/requests/${wId}/helper-stats`, { token: A.token });
    check('아직 수락한 도우미가 없으면 409 NO_HELPER', r.status === 409 && errCode(r) === 'NO_HELPER', r.data);
    const c1 = await seed({ helper: C, status: 'completed', comp: 'NOW()', acc: 'DATE_SUB(NOW(), INTERVAL 10 MINUTE)', cr: 'DATE_SUB(NOW(), INTERVAL 12 MINUTE)' });
    const c2 = await seed({ helper: C, status: 'completed', cat: HID, comp: 'NOW()', acc: 'DATE_SUB(NOW(), INTERVAL 10 MINUTE)', cr: 'DATE_SUB(NOW(), INTERVAL 12 MINUTE)' });
    const c3 = await seed({ helper: C, status: 'completed', cat: HID, comp: 'NOW()', acc: 'DATE_SUB(NOW(), INTERVAL 10 MINUTE)', cr: 'DATE_SUB(NOW(), INTERVAL 12 MINUTE)' });

    const boardOf = async (u) => (await api('GET', '/requests/board', { token: u.token }));
    r = await boardOf(E);
    const byId = (rr) => Object.fromEntries(rr.data.items.map((i) => [i.id, i]));
    let m = byId(r);
    check('제3자(여성)에게: 대기 요청은 제목과 닉네임이 보임', r.status === 200 && m[wId] && m[wId].title === T('택배 받아 주세요') && m[wId].requesterNickname === A.nickname, r.data);
    check('제3자에게: 남의 진행 중 요청은 카테고리만 (제목/닉네임 null)', m[pId] && m[pId].status === 'in_progress' && m[pId].title === null && m[pId].requesterNickname === null, m[pId]);
    check('제3자에게: 오늘 완료된 남의 요청도 제목 비공개', m[c1] && m[c1].status === 'completed' && m[c1].title === null, m[c1]);
    check('제3자(여성)에게는 비공개 카테고리 항목도 보임', !!m[wHid] && !!m[c2] && !!m[c3]);
    check('취소된 요청과 어제 완료된 요청은 안 나옴', Object.values(m).every((i) => i.status !== 'cancelled') && !Object.values(m).some((i) => i.completedAt && new Date(i.completedAt).getTime() < Date.now() - 20 * 3600 * 1000 && i.title === T('seed')), r.data.items);
    check('정확한 위치/요청자 id 같은 필드는 없음', !JSON.stringify(r.data).includes('latitude') && !JSON.stringify(r.data).includes('requester_id') && !JSON.stringify(r.data).includes('"location"'), r.data);
    check('정렬: 진행 → 대기 → 완료 순', (() => { const rank = { in_progress: 0, accepted: 1, waiting: 2, completed: 3 }; const a = r.data.items.map((i) => rank[i.status]); return a.every((v, i) => i === 0 || a[i - 1] <= v); })(), r.data.items.map((i) => i.status));
    const sm = r.data.summary;
    check('요약: 대기 2 이상 / 진행 1 이상 / 오늘 완료 3 이상 / 멤버 4 이상', sm.waiting >= 2 && sm.active >= 1 && sm.doneToday >= 3 && sm.members >= 4 && sm.createdToday >= 2, sm);

    r = await boardOf(B);
    m = byId(r);
    check('도우미 B: 자기가 하는 요청은 제목이 보이고 isHelping', m[pId] && m[pId].title === T('seed') && m[pId].isHelping === true && m[pId].isMine === false, m[pId]);
    check('남성(B)에게는 비공개 카테고리 요청이 현황판에 없음', !m[wHid] && !m[c2] && !m[c3] && !!m[wId] && !!m[c1], Object.keys(m));
    r = await boardOf(A);
    m = byId(r);
    check('요청자 A: 내 요청은 isMine + 제목', m[pId] && m[pId].isMine === true && m[pId].title === T('seed') && m[wId].isMine === true, m[pId]);
    r = await boardOf(D);
    check('그룹 미가입자는 403', r.status === 403 && errCode(r) === 'NOT_GROUP_MEMBER', r.data);

    section('5. 그룹 랭킹');
    const rankOf = async (u, period = 'all') => api('GET', `/groups/ranking?period=${period}`, { token: u.token });
    const pick = (rr, nick) => rr.data.top.find((x) => x.nickname === nick);
    // 그룹에 테스트 밖의 실제 기록이 있어도 통과하도록 절대 순위 대신 "횟수에 맞는 순위인가"를 본다 (동점은 같은 순위, 숨긴 사람 때문에 틈이 생기지 않음)
    const above = (rr, count) => rr.data.top.filter((x) => x.count > count).length;
    const rankOk = (rr, nick) => { const e = pick(rr, nick); return !!e && e.rank === 1 + above(rr, e.count); };
    r = await rankOf(B);
    check('B 가 보는 전체 랭킹: B 3건(isMe), C 1건, 횟수 순서대로', r.status === 200 && rankOk(r, B.nickname) && pick(r, B.nickname).count === 3 && pick(r, B.nickname).isMe === true && rankOk(r, C.nickname) && pick(r, C.nickname).count === 1 && pick(r, C.nickname).rank > pick(r, B.nickname).rank, r.data);
    check('내 순위(me) 가 같이 옴', r.data.me.rank === pick(r, B.nickname).rank && r.data.me.count === 3 && r.data.me.hidden === false, r.data.me);
    check('랭킹에는 닉네임/횟수만 (id 없음)', !/"(id|userId|user_id)"/.test(JSON.stringify(r.data)), r.data);
    r = await rankOf(A);
    check('A(여성)가 보는 랭킹: C 는 비공개 카테고리 2건 포함 3건 → B 와 동점', pick(r, C.nickname).count === 3 && rankOk(r, C.nickname) && pick(r, C.nickname).rank === pick(r, B.nickname).rank, r.data.top);
    check('도움 기록 없는 A 의 me: 순위 null, 0건', r.data.me.rank === null && r.data.me.count === 0, r.data.me);
    r = await rankOf(B, 'week');
    check('이번 주 랭킹: 오늘 완료한 C 가 들어 있음', r.status === 200 && pick(r, C.nickname) && pick(r, C.nickname).count >= 1, r.data);
    r = await rankOf(B, 'month');
    check('이번 달 랭킹 응답', r.status === 200 && pick(r, C.nickname) && pick(r, C.nickname).count >= 1, r.data);
    r = await rankOf(B, 'year');
    check('period 가 잘못되면 400', r.status === 400 && errCode(r) === 'VALIDATION', r.data);
    r = await rankOf(D);
    check('그룹 미가입자는 403', r.status === 403, r.data);

    section('6. 랭킹에서 숨기기');
    r = await api('PUT', '/me/ranking-visibility', { token: B.token, json: { hidden: 'yes' } });
    check('hidden 이 boolean 이 아니면 400', r.status === 400, r.data);
    r = await api('PUT', '/me/ranking-visibility', { token: B.token, json: { hidden: true } });
    check('숨기기 켜기 → 200', r.status === 200 && r.data.hideFromRanking === true, r.data);
    r = await api('GET', '/me', { token: B.token });
    check('내 정보에 hideFromRanking: true', r.data.hideFromRanking === true, r.data);
    r = await rankOf(A);
    check('다른 사람(A)의 랭킹에서 B 가 사라지고, 순위는 남은 사람끼리', !pick(r, B.nickname) && rankOk(r, C.nickname), r.data.top);
    r = await rankOf(B);
    check('B 본인에게는 me 로만 보임 (숨김 표시 + 내 순위)', r.data.me.hidden === true && r.data.me.rank === 1 + above(r, 3) && r.data.me.count === 3 && !pick(r, B.nickname), r.data);
    check('숨긴 B 의 존재가 다른 사람의 순위 틈으로 새지 않음 (C 의 순위가 남은 사람 기준)', rankOk(r, C.nickname), r.data.top);
    await api('PUT', '/me/ranking-visibility', { token: B.token, json: { hidden: false } });
    r = await rankOf(A);
    check('다시 켜면 B 가 보임', !!pick(r, B.nickname), r.data.top);

    section('7. 차단 관계는 랭킹/현황판에서 제외');
    await pool.query('INSERT INTO blocks (blocker_id, blocked_id, ref) VALUES (?, ?, ?)', [A.id, C.id, rnd(12)]);
    r = await rankOf(A);
    check('내가 차단한 C 는 내 랭킹에 안 나옴', !pick(r, C.nickname) && !!pick(r, B.nickname), r.data.top);
    r = await rankOf(B);
    check('차단과 무관한 B 가 보는 랭킹에는 C 가 그대로', !!pick(r, C.nickname));
    r = await boardOf(A);
    check('차단한 C 가 도운 요청도 현황판에서 사라지지는 않음 (요청자는 A 본인이므로) — 대신 응답 형식은 정상', r.status === 200 && Array.isArray(r.data.items), r.data);
    const profOf = async (u, nick) => api('GET', `/groups/profile?nickname=${encodeURIComponent(nick)}`, { token: u.token });
    r = await profOf(A, C.nickname);
    check('차단한 사람의 프로필은 404 (없는 사람과 같은 응답)', r.status === 404 && errCode(r) === 'NOT_FOUND', r.data);
    await pool.query('DELETE FROM blocks WHERE blocker_id = ?', [A.id]);

    section('8. 멤버 간략 프로필 (닉네임을 누르면)');
    r = await profOf(A, B.nickname);
    const pf = r.data.profile;
    check('같은 그룹 멤버 프로필 → 200, 성공률·별점·배지 포함', r.status === 200 && pf.nickname === B.nickname && pf.stats.hits === 3 && 'average' in pf.stats && 'rating' in pf.stats && Array.isArray(pf.badges), r.data);
    check('얻은 배지만 (첫 도움 포함)', pf.badges.length > 0 && pf.badges.every((b) => b.earned === true) && pf.badges.some((b) => b.code === 'first_help'), pf.badges);
    check('프로필에 id·실명·성별·포인트 없음', !/"(id|userId|user_id|realName|real_name|gender|pointsEarned)"/.test(JSON.stringify(r.data)), r.data);
    check('남의 프로필은 isMe=false', pf.isMe === false);
    r = await profOf(B, B.nickname);
    check('내 프로필은 isMe=true', r.status === 200 && r.data.profile.isMe === true, r.data);
    r = await profOf(A, 'nobody' + rnd(4));
    check('없는 닉네임 → 404', r.status === 404, r.data);
    r = await api('GET', '/groups/profile', { token: A.token });
    check('nickname 없이 → 400', r.status === 400 && errCode(r) === 'VALIDATION', r.data);
    r = await profOf(D, B.nickname);
    check('그룹 미가입자는 403', r.status === 403, r.data);

    section('9. 닉네임 바꾸기 (30일에 한 번) · 프로필 사진');
    const putJson = (u, path, json) => api('PUT', path, { token: u.token, json });
    r = await putJson(A, '/me/nickname', { nickname: 'x' });
    check('형식이 틀린 닉네임 → 400', r.status === 400, r.data);
    r = await putJson(A, '/me/nickname', { nickname: B.nickname });
    check('남이 쓰는 닉네임 → 409 NICKNAME_TAKEN', r.status === 409 && errCode(r) === 'NICKNAME_TAKEN', r.data);
    r = await putJson(A, '/me/nickname', { nickname: A.nickname });
    check('지금 닉네임과 같으면 → 400 SAME_NICKNAME', r.status === 400 && errCode(r) === 'SAME_NICKNAME', r.data);
    const newNick = 'nn' + rnd(4);
    r = await putJson(A, '/me/nickname', { nickname: newNick });
    const nextAt = r.data && r.data.nicknameChange && Date.parse(r.data.nicknameChange.nextAvailableAt);
    check('첫 변경은 바로 → 200, 다음 변경 가능 날짜는 ISO 형식으로 약 30일 뒤', r.status === 200 && r.data.nickname === newNick && r.data.nicknameChange.canChange === false
      && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/.test(r.data.nicknameChange.nextAvailableAt) && Math.abs(nextAt - Date.now() - 30 * 86400000) < 120000, r.data);
    A.nickname = newNick;
    r = await putJson(A, '/me/nickname', { nickname: 'nn' + rnd(4) });
    check('30일 안에 또 바꾸면 → 409 NICKNAME_CHANGE_LIMIT (+다음 가능 날짜)', r.status === 409 && errCode(r) === 'NICKNAME_CHANGE_LIMIT' && !!r.data.error.nextAvailableAt, r.data);
    r = await api('GET', '/me', { token: A.token });
    check('/me 에 바뀐 닉네임과 변경 가능 여부(같은 날짜)', r.data.nickname === newNick && r.data.nicknameChange.canChange === false && Date.parse(r.data.nicknameChange.nextAvailableAt) === nextAt, r.data.nicknameChange);
    await pool.query('UPDATE users SET nickname_changed_at = NOW() - INTERVAL 31 DAY WHERE id = ?', [A.id]);
    r = await api('GET', '/me', { token: A.token });
    check('30일이 지나면 다시 바꿀 수 있음', r.data.nicknameChange.canChange === true, r.data.nicknameChange);

    const upload = async (u, bytes, type = 'application/octet-stream') => {
      const res = await fetch(BASE + '/me/avatar', { method: 'PUT', headers: { Authorization: 'Bearer ' + u.token, 'Content-Type': type }, body: bytes });
      let data = null; try { data = await res.json(); } catch {}
      return { status: res.status, data };
    };
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
    r = await upload(A, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'image/jpeg');
    check('사진인 척한 SVG/스크립트 → 400 BAD_IMAGE', r.status === 400 && errCode(r) === 'BAD_IMAGE', r.data);
    r = await upload(A, Buffer.alloc(2 * 1024 * 1024 + 10, 0xff), 'image/jpeg');
    check('2MB 넘는 사진 → 413', r.status === 413, r.data);
    r = await upload(A, png, 'image/png');
    const url1 = r.data && r.data.avatarUrl;
    check('PNG 올리기 → 200 + 무작위 이름의 사진 주소', r.status === 200 && /^\/avatars\/[0-9a-f]{32}\.png$/.test(url1 || ''), r.data);
    let f = await fetch(BASE + url1);
    check('사진 주소로 받기 → 200 image/png, nosniff', f.status === 200 && f.headers.get('content-type') === 'image/png' && f.headers.get('x-content-type-options') === 'nosniff', [f.status, f.headers.get('content-type')]);
    f = await fetch(BASE + '/avatars/../.env');
    check('사진 폴더 밖 파일은 못 받음', f.status === 404, f.status);
    r = await api('GET', `/groups/profile?nickname=${encodeURIComponent(newNick)}`, { token: B.token });
    check('같은 그룹 멤버의 프로필에 사진 주소', r.status === 200 && r.data.profile.avatarUrl === url1, r.data);
    r = await upload(A, png, 'image/png');
    const url2 = r.data && r.data.avatarUrl;
    f = await fetch(BASE + url1);
    check('새 사진을 올리면 예전 사진 파일은 지워짐', url2 !== url1 && f.status === 404, [url1, url2, f.status]);
    r = await api('DELETE', '/me/avatar', { token: A.token });
    f = await fetch(BASE + url2);
    check('사진 지우기 → avatarUrl null, 파일도 삭제', r.status === 200 && r.data.avatarUrl === null && f.status === 404, [r.data, f.status]);

    ok = true;
  } finally {
    if (users.length) {
      await pool.query('DELETE FROM help_logs WHERE actor_id IN (?)', [users]);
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
