'use strict';
/**
 * 16단계 자동 테스트: 후기·별점 / 팁 / 단골 도우미 / 요청 수정·다시 올리기 / 비밀번호 변경 / 약관 재동의 / 앱 안 탈퇴
 *   서버가 실행 중이어야 합니다 (npm start).   npm run test:step16
 * 완료 기록은 DB 에 직접 넣어(시각을 마음대로 정할 수 있게) 규칙을 확인합니다. 테스트가 만든 데이터는 마지막에 삭제합니다.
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
  return { id: r.data.user.id, token: r.data.accessToken, nickname: u.nickname, deviceId: Number(d.id), label, ident: u };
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
    const A = await signup('F', 'A'); users.push(A.id); // 요청자
    const E = await signup('F', 'E'); users.push(E.id); // 제3자
    const B = await signup('M', 'B'); users.push(B.id); // 도우미
    const C = await signup('F', 'C'); users.push(C.id); // 다른 이웃
    await pool.query('UPDATE users SET premium_until = NOW() + INTERVAL 1 DAY WHERE id IN (?)', [users]);
    for (const u of [A, E, B, C]) {
      const j = await api('POST', '/groups/join', { token: u.token, json: { name: 'Test Group' } });
      if (j.status !== 201 && j.status !== 200) throw new Error(`그룹 가입 실패: ${dump(j)}`);
    }
    const [[g]] = await pool.query('SELECT group_id FROM group_members WHERE user_id = ? LIMIT 1', [A.id]);
    const groupId = Number(g.group_id);

    // hoursAgo: 완료된 시각(몇 시간 전). 숫자만 받는다(우리가 쓰는 값)
    async function seed({ req = A, helper = B, status = 'completed', hoursAgo = 1, title = 'seed', logAccepted = true }) {
      const comp = status === 'completed' ? `DATE_SUB(NOW(), INTERVAL ${Number(hoursAgo)} HOUR)` : 'NULL';
      const acc = `DATE_SUB(NOW(), INTERVAL ${Number(hoursAgo) + 1} HOUR)`;
      const [r] = await pool.query(
        `INSERT INTO help_requests (group_id, requester_id, helper_id, category_id, title, description, latitude, longitude, reward_points, status,
                                    accepted_at, helper_confirmed, completed_at, expires_at, created_at)
         VALUES (?, ?, ?, (SELECT id FROM categories WHERE code = 'errand'), ?, '상세 설명', ?, ?, 100, ?, ${acc}, 1, ${comp}, DATE_ADD(NOW(), INTERVAL 1 DAY), DATE_SUB(NOW(), INTERVAL ${Number(hoursAgo) + 2} HOUR))`,
        [groupId, req.id, helper.id, T(title), CITY.lat, CITY.lng, status]
      );
      if (logAccepted) await pool.query("INSERT INTO help_logs (request_id, actor_id, from_status, to_status, note) VALUES (?, ?, 'waiting', 'accepted', 'seed')", [r.insertId, helper.id]);
      return Number(r.insertId);
    }
    const balanceOf = async (u) => Number((await pool.query('SELECT COALESCE(SUM(delta),0) AS b FROM point_ledger WHERE user_id = ?', [u.id]))[0][0].b);
    const notifs = async (u, type, rid) => Number((await pool.query('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND type = ? AND request_id = ?', [u.id, type, rid]))[0][0].n);
    const get = (u, p) => api('GET', p, { token: u.token });
    const post = (u, p, json) => api('POST', p, { token: u.token, json: json || {} });

    const R1 = await seed({ title: '완료 1' });
    const R2 = await seed({ title: '진행 중', status: 'in_progress' });
    const RO10 = await seed({ title: '10일 전 완료', hoursAgo: 240 });
    const RO20 = await seed({ title: '20일 전 완료', hoursAgo: 480 });
    const R3 = await seed({ title: '팁 동시' });

    section('1. 로그인 필요');
    for (const [m, p, j] of [['GET', `/requests/${R1}/feedback`], ['POST', `/requests/${R1}/review`, { rating: 5 }], ['POST', `/requests/${R1}/tip`, { points: 50 }],
      ['GET', '/favorites'], ['GET', '/me/reviews'], ['PUT', '/me/password', { currentPassword: PW, newPassword: 'Abcd1234xy' }], ['DELETE', '/me', { password: PW, confirm: true }],
      ['GET', '/legal/status'], ['POST', '/legal/consent', {}]]) {
      const r0 = await api(m, p, j ? { json: j } : {});
      check(`${m} ${p} 토큰 없이 → 401`, r0.status === 401, r0.data);
    }

    section('2. 후기·별점');
    let r = await get(A, `/requests/${R1}/feedback`);
    check('요청자 피드백: 완료됨, 후기 가능, 팁 가능, 단골 아님', r.status === 200 && r.data.feedback.role === 'requester' && r.data.feedback.completed === true
      && r.data.feedback.review.canReview === true && r.data.feedback.tip.canTip === true && r.data.feedback.favorite.isFavorite === false, r.data);
    r = await get(E, `/requests/${R1}/feedback`);
    check('제3자는 404', r.status === 404, r.data);
    r = await get(A, `/requests/${R2}/feedback`);
    check('진행 중인 요청은 completed=false, 후기/팁 불가', r.status === 200 && r.data.feedback.completed === false && r.data.feedback.review.canReview === false && r.data.feedback.tip === null, r.data);
    r = await post(B, `/requests/${R2}/review`, { rating: 5 });
    check('완료 전 후기 → 409 NOT_COMPLETED', r.status === 409 && errCode(r) === 'NOT_COMPLETED', r.data);
    r = await post(E, `/requests/${R1}/review`, { rating: 5 });
    check('제3자 후기 → 404', r.status === 404, r.data);
    for (const bad of [{}, { rating: 0 }, { rating: 6 }, { rating: 4.5 }, { rating: 'x' }, { rating: 5, comment: 'a'.repeat(101) }, { rating: 5, comment: 123 }]) {
      r = await post(A, `/requests/${R1}/review`, bad);
      check(`잘못된 후기 ${JSON.stringify(bad).slice(0, 40)} → 400`, r.status === 400, r.data);
    }
    r = await post(A, `/requests/${RO20}/review`, { rating: 5 });
    check('완료 후 14일이 지나면 → 409 REVIEW_CLOSED', r.status === 409 && errCode(r) === 'REVIEW_CLOSED', r.data);
    r = await post(A, `/requests/${R1}/review`, { rating: 5, comment: '  친절하고   빨랐어요  ' });
    check('요청자가 별점 5 + 후기 → 201, 공백 정리', r.status === 201 && r.data.feedback.review.mine.rating === 5 && r.data.feedback.review.mine.comment === '친절하고 빨랐어요' && r.data.feedback.review.canReview === false, r.data);
    r = await post(A, `/requests/${R1}/review`, { rating: 1 });
    check('같은 요청에 두 번째 후기 → 409 ALREADY_REVIEWED', r.status === 409 && errCode(r) === 'ALREADY_REVIEWED', r.data);
    r = await get(B, `/requests/${R1}/feedback`);
    check('도우미는 받은 후기(별점+본문)를 볼 수 있고 아직 자기 후기는 없음', r.status === 200 && r.data.feedback.review.received.rating === 5 && r.data.feedback.review.received.comment === '친절하고 빨랐어요'
      && r.data.feedback.review.mine === null && r.data.feedback.review.canReview === true && r.data.feedback.favorite === null, r.data);
    r = await post(B, `/requests/${R1}/review`, { rating: 3 });
    check('도우미도 요청자에게 후기 (본문 없이) → 201', r.status === 201 && r.data.feedback.review.mine.rating === 3 && r.data.feedback.review.mine.comment === null, r.data);
    await sleep(700);
    check('후기를 받은 사람에게 알림', (await notifs(B, 'review_received', R1)) === 1 && (await notifs(A, 'review_received', R1)) === 1);

    r = await get(B, '/me/stats');
    check('받은 평균 별점 5.0 (1개)', r.status === 200 && r.data.stats.rating.average === 5 && r.data.stats.rating.count === 1, r.data.stats.rating);
    r = await get(A, '/me/stats');
    check('요청자로 받은 별점도 평균에 들어감 (도와주고 + 도움 받고 모두)', r.data.stats.rating.average === 3 && r.data.stats.rating.count === 1, r.data.stats.rating);
    check('별점 배지는 아직 미획득 (후기 5개 필요)', r.data.badges.some((b) => b.code === 'top_rated' && b.earned === false), r.data.badges);
    r = await get(B, '/me/reviews');
    check('내가 받은 후기 목록: 본문은 있고 작성자 정보는 없음', r.status === 200 && r.data.items.length === 1 && r.data.items.some((x) => x.comment === '친절하고 빨랐어요' && x.role === 'helper')
      && !JSON.stringify(r.data).includes(A.nickname) && !('reviewerId' in r.data.items[0]), r.data);
    const RACC = await seed({ title: '수락됨', status: 'accepted' });
    r = await get(A, `/requests/${RACC}/helper-stats`);
    check('수락한 도우미 공개 성공률에 별점 포함, 후기 본문은 없음', r.status === 200 && r.data.stats.rating.average === 5 && r.data.stats.rating.count === 1 && !JSON.stringify(r.data).includes('빨랐어요'), r.data);

    section('3. 팁 (포인트 이체)');
    r = await post(B, `/requests/${R1}/tip`, { points: 100 });
    check('도우미가 팁을 주려 하면 → 403', r.status === 403, r.data);
    r = await post(A, `/requests/${R1}/tip`, { points: 77 });
    check('정해진 금액이 아니면 → 400', r.status === 400, r.data);
    r = await post(A, `/requests/${R1}/tip`, { points: 100 });
    check('포인트가 없으면 → 409 INSUFFICIENT_POINTS', r.status === 409 && errCode(r) === 'INSUFFICIENT_POINTS', r.data);
    await pool.query("INSERT INTO point_ledger (user_id, delta, reason) VALUES (?, 1000, 'adjust')", [A.id]);
    r = await post(A, `/requests/${RO10}/tip`, { points: 100 });
    check('완료 후 7일이 지나면 → 409 TIP_CLOSED', r.status === 409 && errCode(r) === 'TIP_CLOSED', r.data);
    r = await post(A, `/requests/${R2}/tip`, { points: 100 });
    check('완료 전 팁 → 409 NOT_COMPLETED', r.status === 409 && errCode(r) === 'NOT_COMPLETED', r.data);
    const totalBefore = (await balanceOf(A)) + (await balanceOf(B));
    r = await post(A, `/requests/${R1}/tip`, { points: 100 });
    check('팁 100P → 201, 보낸 사람 -100 / 받은 사람 +100', r.status === 201 && r.data.feedback.tip.sent === 100 && r.data.feedback.tip.canTip === false && r.data.feedback.tip.balance === 900
      && (await balanceOf(A)) === 900 && (await balanceOf(B)) === 100, r.data);
    check('두 사람 포인트 합계는 그대로 (새 포인트가 생기지 않음)', (await balanceOf(A)) + (await balanceOf(B)) === totalBefore);
    r = await post(A, `/requests/${R1}/tip`, { points: 50 });
    check('같은 요청에 두 번째 팁 → 409 ALREADY_TIPPED, 잔액 그대로', r.status === 409 && errCode(r) === 'ALREADY_TIPPED' && (await balanceOf(A)) === 900, r.data);
    r = await get(B, `/requests/${R1}/feedback`);
    check('도우미 화면에는 받은 팁 100', r.data.feedback.tip.received === 100 && r.data.feedback.tip.canTip === false, r.data.feedback.tip);
    await sleep(500);
    check('팁을 받은 도우미에게 알림', (await notifs(B, 'tip_received', R1)) === 1);
    const rs = await Promise.all([post(A, `/requests/${R3}/tip`, { points: 300 }), post(A, `/requests/${R3}/tip`, { points: 300 })]);
    const codes = rs.map((x) => x.status).sort();
    check('같은 요청에 동시에 팁 2번 → 한 번만 성공', codes[0] === 201 && codes[1] === 409 && (await balanceOf(A)) === 600 && (await balanceOf(B)) === 400, rs.map((x) => x.status));

    section('4. 단골 도우미');
    r = await post(B, `/requests/${R1}/favorite`);
    check('도우미가 단골 지정 → 403', r.status === 403, r.data);
    r = await post(E, `/requests/${R1}/favorite`);
    check('제3자 → 404', r.status === 404, r.data);
    r = await post(A, `/requests/${R2}/favorite`);
    check('완료 전 → 409', r.status === 409 && errCode(r) === 'NOT_COMPLETED', r.data);
    r = await post(A, `/requests/${R1}/favorite`);
    check('요청자가 단골로 저장 → 201', r.status === 201 && r.data.feedback.favorite.isFavorite === true, r.data);
    r = await post(A, `/requests/${R1}/favorite`);
    check('다시 눌러도 중복 없이 201', r.status === 201);
    r = await get(A, '/favorites');
    const fav = r.data.items && r.data.items[0];
    check('단골 목록에 B (공개 성공률/별점 포함, user id 노출 없음)', r.status === 200 && r.data.items.length === 1 && fav.nickname === B.nickname && fav.active === true
      && fav.stats.rating.count === 1 && fav.stats.pointsEarned === undefined && !('helperId' in fav) && !('userId' in fav), r.data);
    r = await get(E, '/favorites');
    check('남의 단골 목록은 안 보임', r.status === 200 && r.data.items.length === 0, r.data);
    r = await api('DELETE', `/favorites/${fav.id}`, { token: E.token });
    check('남의 단골 삭제 시도 → 404', r.status === 404, r.data);

    // 단골에게 먼저 알리기
    r = await post(A, '/requests', { title: T('단골 요청'), category: 'errand', lat: CITY.lat, lng: CITY.lng, callFavorites: true });
    const RF = r.data.request && r.data.request.id;
    check('단골 먼저 알리기로 요청 등록 → 201', r.status === 201 && !!RF, r.data);
    await sleep(1200);
    check('단골 B 에게는 "단골 요청" 알림만 (일반 새 요청 알림은 없음)', (await notifs(B, 'request_favorite', RF)) === 1 && (await notifs(B, 'request_created', RF)) === 0);
    check('단골이 아닌 이웃 C 에게는 일반 새 요청 알림', (await notifs(C, 'request_created', RF)) === 1 && (await notifs(C, 'request_favorite', RF)) === 0);
    r = await post(A, '/requests', { title: T('일반 요청'), category: 'errand', lat: CITY.lat, lng: CITY.lng });
    const RN = r.data.request.id;
    await sleep(900);
    check('옵션 없이 등록하면 B 도 일반 알림', (await notifs(B, 'request_created', RN)) === 1 && (await notifs(B, 'request_favorite', RN)) === 0);

    r = await api('DELETE', `/requests/${R1}/favorite`, { token: A.token });
    check('요청에서 단골 해제 → isFavorite=false', r.status === 200 && r.data.feedback.favorite.isFavorite === false, r.data);
    r = await get(A, '/favorites');
    check('해제하면 목록이 빔', r.data.items.length === 0, r.data);
    await post(A, `/requests/${R1}/favorite`);
    r = await get(A, '/favorites');
    r = await api('DELETE', `/favorites/${r.data.items[0].id}`, { token: A.token });
    check('목록에서 삭제 → 200', r.status === 200, r.data);

    section('4-1. 내 활동 상태 필터 (쉼표로 여러 개)');
    r = await get(A, '/requests?scope=requested&status=completed');
    check('status=completed → 완료만', r.status === 200 && r.data.items.length >= 3 && r.data.items.every((x) => x.status === 'completed'), r.data.items && r.data.items.map((x) => x.status));
    r = await get(A, '/requests?scope=requested&status=waiting,accepted,in_progress');
    check('status=waiting,accepted,in_progress → 진행 중 묶음', r.status === 200 && r.data.items.length >= 3 && r.data.items.every((x) => ['waiting', 'accepted', 'in_progress'].includes(x.status)) && r.data.items.some((x) => x.status === 'in_progress'), r.data.items && r.data.items.map((x) => x.status));
    r = await get(A, '/requests?scope=requested&status=completed,bogus');
    check('모르는 상태가 섞이면 → 400', r.status === 400, r.data);
    r = await get(A, '/requests?scope=requested&status=,');
    check('빈 상태 목록 → 400', r.status === 400, r.data);

    section('5. 요청 수정 · 마감 연장 · 다시 올리기');
    r = await api('PATCH', `/requests/${RN}`, { token: B.token, json: { title: '남의 요청 고치기' } });
    check('요청자가 아니면 수정 → 403', r.status === 403, r.data);
    r = await api('PATCH', `/requests/${RN}`, { token: A.token, json: {} });
    check('고칠 내용이 없으면 → 400', r.status === 400, r.data);
    r = await api('PATCH', `/requests/${RN}`, { token: A.token, json: { title: 'a' } });
    check('제목이 너무 짧으면 → 400', r.status === 400, r.data);
    r = await api('PATCH', `/requests/${RN}`, { token: A.token, json: { extendMinutes: 5 } });
    check('연장 시간이 범위 밖이면 → 400', r.status === 400, r.data);
    r = await api('PATCH', `/requests/${RN}`, { token: A.token, json: { title: T('고친 제목'), description: '고친 설명' } });
    check('제목/설명 수정 → 200', r.status === 200 && r.data.request.title === T('고친 제목') && r.data.request.description === '고친 설명', r.data);
    const exp0 = new Date(r.data.request.expiresAt).getTime();
    r = await api('PATCH', `/requests/${RN}`, { token: A.token, json: { extendMinutes: 60 } });
    const exp1 = new Date(r.data.request.expiresAt).getTime();
    check('마감 60분 연장', r.status === 200 && Math.abs((exp1 - exp0) - 3600 * 1000) < 2000, [exp0, exp1]);
    await api('PATCH', `/requests/${RN}`, { token: A.token, json: { extendMinutes: 720 } });
    r = await api('PATCH', `/requests/${RN}`, { token: A.token, json: { extendMinutes: 720 } });
    const created = new Date(r.data.request.createdAt).getTime();
    check('마감은 등록 후 24시간을 넘게 늘어나지 않음', r.status === 200 && new Date(r.data.request.expiresAt).getTime() - created <= 24 * 3600 * 1000 + 2000, r.data.request);
    r = await api('PATCH', `/requests/${RACC}`, { token: A.token, json: { title: '수락 뒤에 고치기' } });
    check('수락된 뒤에는 수정 불가 → 409', r.status === 409 && errCode(r) === 'INVALID_STATE', r.data);

    r = await post(A, `/requests/${RN}/repost`);
    check('대기 중(마감 전) 요청은 다시 올릴 수 없음 → 409', r.status === 409, r.data);
    await post(A, `/requests/${RN}/cancel`);
    r = await post(B, `/requests/${RN}/repost`);
    check('요청자가 아니면 다시 올리기 → 403', r.status === 403, r.data);
    r = await post(E, `/requests/${RN}/repost`);
    check('제3자도 → 403', r.status === 403, r.data);
    r = await post(A, `/requests/${RN}/repost`, { expiresInMinutes: 30 });
    check('취소된 요청을 다시 올리기 → 201 (새 요청, 같은 내용)', r.status === 201 && r.data.request.id !== RN && r.data.request.title === T('고친 제목') && r.data.request.description === '고친 설명' && r.data.request.status === 'waiting', r.data);
    r = await post(A, `/requests/${R1}/repost`);
    check('완료된 요청은 다시 올릴 수 없음 → 409', r.status === 409, r.data);

    section('6. 비밀번호 변경');
    const P = await signup('F', 'P'); users.push(P.id);
    await pool.query('UPDATE users SET premium_until = NOW() + INTERVAL 1 DAY WHERE id = ?', [P.id]);
    await post(P, '/groups/join', { name: 'Test Group' });
    await pool.query("INSERT INTO devices (user_id, device_uuid, refresh_token_hash) VALUES (?, ?, ?)", [P.id, 'other-' + rnd(10), crypto.createHash('sha256').update(rnd(8)).digest('hex')]);
    r = await api('PUT', '/me/password', { token: P.token, json: { currentPassword: 'Wrong1234zz', newPassword: 'NewPass1234' } });
    check('현재 비밀번호가 틀리면 → 401', r.status === 401 && errCode(r) === 'WRONG_PASSWORD', r.data);
    r = await api('PUT', '/me/password', { token: P.token, json: { currentPassword: PW, newPassword: 'short1' } });
    check('새 비밀번호가 약하면 → 400', r.status === 400, r.data);
    r = await api('PUT', '/me/password', { token: P.token, json: { currentPassword: PW, newPassword: 'onlyletters' } });
    check('영문만이면 → 400', r.status === 400, r.data);
    r = await api('PUT', '/me/password', { token: P.token, json: { currentPassword: PW, newPassword: PW } });
    check('지금과 같은 비밀번호 → 400', r.status === 400, r.data);
    r = await api('PUT', '/me/password', { token: P.token, json: { currentPassword: PW, newPassword: 'NewPass1234' } });
    check('비밀번호 변경 → 200, 다른 기기 1대 로그아웃', r.status === 200 && r.data.loggedOutDevices === 1, r.data);
    const [[od]] = await pool.query('SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND refresh_token_hash IS NOT NULL', [P.id]);
    check('이 기기만 로그인 상태로 남음', Number(od.n) === 1, od);
    r = await get(P, '/me');
    check('이 기기의 토큰은 그대로 사용 가능', r.status === 200);
    let v = await api('POST', '/auth/verify-identity', { json: P.ident });
    r = await api('POST', '/auth/recover', { json: { verificationToken: v.data.verificationToken, deviceUuid: P.ident.deviceUuid, password: PW } });
    check('예전 비밀번호로는 로그인 불가 → 401', r.status === 401 && errCode(r) === 'WRONG_PASSWORD', r.data);
    r = await api('POST', '/auth/recover', { json: { verificationToken: v.data.verificationToken, deviceUuid: P.ident.deviceUuid, password: 'NewPass1234' } });
    check('새 비밀번호로 로그인 → 200', r.status === 200, r.data);

    section('7. 약관 재동의');
    const V = require('../src/legal/documents').VERSION;
    r = await get(P, '/legal/status');
    check('현재 버전에 동의한 사람은 재동의 불필요', r.status === 200 && r.data.version === V && r.data.needed === false && r.data.missing.length === 0, r.data);
    r = await get(P, '/me');
    check('GET /me consentNeeded=false', r.data.consentNeeded === false, r.data.consentNeeded);
    await pool.query('DELETE FROM user_consents WHERE user_id = ? AND version = ?', [P.id, V]); // 약관 버전이 올라간 상황을 흉내
    await pool.query("INSERT INTO user_consents (user_id, doc_id, version, agreed) VALUES (?, 'terms', '2000-01-01', 1)", [P.id]);
    r = await get(P, '/legal/status');
    check('새 버전에 동의 기록이 없으면 필요 + 빠진 문서 3개', r.data.needed === true && r.data.missing.length === 3, r.data);
    r = await get(P, '/me');
    check('GET /me consentNeeded=true', r.data.consentNeeded === true, r.data.consentNeeded);
    r = await post(P, '/legal/consent', { terms: V, privacy: V });
    check('필수 문서를 빼면 → 400 CONSENT_REQUIRED', r.status === 400 && errCode(r) === 'CONSENT_REQUIRED', r.data);
    r = await post(P, '/legal/consent', { terms: '2000-01-01', privacy: V, location: V });
    check('옛 버전에 동의하면 → 400', r.status === 400, r.data);
    r = await post(P, '/legal/consent', { terms: V, privacy: V, location: V, marketing: true });
    check('모두 동의 → needed=false, 마케팅 동의 기록', r.status === 200 && r.data.needed === false && r.data.marketing === true, r.data);
    r = await post(P, '/legal/consent', { terms: V, privacy: V, location: V, marketing: false });
    check('다시 호출해도 안전 (마케팅 거부로 갱신)', r.status === 200 && r.data.marketing === false, r.data);

    section('8. 앱 안 탈퇴');
    const Z = await signup('F', 'Z'); users.push(Z.id);
    await pool.query('UPDATE users SET premium_until = NOW() + INTERVAL 1 DAY, emoji = ? WHERE id = ?', ['😀', Z.id]);
    await post(Z, '/groups/join', { name: 'Test Group' });
    const zDone = await seed({ req: Z, helper: B, title: 'Z 완료' });
    const zBusy = await seed({ req: Z, helper: B, title: 'Z 진행 중', status: 'in_progress' });
    r = await post(Z, '/requests', { title: T('Z 대기 요청'), category: 'errand', lat: CITY.lat, lng: CITY.lng });
    const zWait = r.data.request.id;
    await pool.query("INSERT INTO point_ledger (user_id, delta, reason, ref_request_id) VALUES (?, 100, 'help_reward', ?)", [Z.id, zDone]);
    await pool.query('INSERT INTO blocks (blocker_id, blocked_id, ref) VALUES (?, ?, ?)', [Z.id, E.id, rnd(12)]);
    await post(A, `/requests/${R1}/favorite`); // A 의 단골은 B (Z 와 무관)

    r = await api('DELETE', '/me', { token: Z.token, json: { password: PW } });
    check('confirm 없이 탈퇴 → 400', r.status === 400, r.data);
    r = await api('DELETE', '/me', { token: Z.token, json: { password: 'Wrong1234zz', confirm: true } });
    check('비밀번호가 틀리면 → 401', r.status === 401 && errCode(r) === 'WRONG_PASSWORD', r.data);
    r = await api('DELETE', '/me', { token: Z.token, json: { password: PW, confirm: true } });
    check('진행 중인 도움이 있으면 → 409 ACTIVE_REQUESTS', r.status === 409 && errCode(r) === 'ACTIVE_REQUESTS', r.data);
    await pool.query("UPDATE help_requests SET status = 'completed', completed_at = NOW() WHERE id = ?", [zBusy]);
    await pool.query("INSERT INTO exchanges (user_id, type, points, status, amount_won) VALUES (?, 'cash', 1000, 'pending', 1000)", [Z.id]);
    r = await api('DELETE', '/me', { token: Z.token, json: { password: PW, confirm: true } });
    check('처리 중인 환전이 있으면 → 409 PENDING_EXCHANGE', r.status === 409 && errCode(r) === 'PENDING_EXCHANGE', r.data);
    await pool.query("UPDATE exchanges SET status = 'rejected' WHERE user_id = ?", [Z.id]);
    const [[before]] = await pool.query('SELECT identity_hash FROM users WHERE id = ?', [Z.id]);
    r = await api('DELETE', '/me', { token: Z.token, json: { password: PW, confirm: true } });
    check('탈퇴 → 200', r.status === 200, r.data);

    const [[zu]] = await pool.query('SELECT nickname, real_name, identity_hash, password_hash, emoji, premium_until, status, deleted_at FROM users WHERE id = ?', [Z.id]);
    check('계정은 익명 처리: 닉네임 "탈퇴회원…", 이름/비밀번호/이모티콘/프리미엄 삭제, 상태 deleted',
      zu.status === 'deleted' && zu.nickname === `탈퇴회원${Z.id}` && zu.real_name === '' && zu.password_hash === null && zu.emoji === null && zu.premium_until === null && zu.deleted_at !== null, zu);
    check('본인인증 값은 무작위 값으로 교체', zu.identity_hash !== before.identity_hash && /^[0-9a-f]{64}$/.test(zu.identity_hash));
    const cnt = async (sql, p) => Number((await pool.query(sql, p))[0][0].n);
    check('기기/그룹 가입/차단 목록은 삭제', (await cnt('SELECT COUNT(*) AS n FROM devices WHERE user_id = ?', [Z.id])) === 0
      && (await cnt('SELECT COUNT(*) AS n FROM group_members WHERE user_id = ?', [Z.id])) === 0
      && (await cnt('SELECT COUNT(*) AS n FROM blocks WHERE blocker_id = ? OR blocked_id = ?', [Z.id, Z.id])) === 0);
    const [[w]] = await pool.query('SELECT status FROM help_requests WHERE id = ?', [zWait]);
    check('올려 둔 대기 요청은 자동 취소', w.status === 'cancelled', w);
    const [[dn]] = await pool.query('SELECT latitude, longitude, description, status FROM help_requests WHERE id = ?', [zDone]);
    check('완료 기록은 남지만 위치 좌표/상세 설명은 지워짐', dn.status === 'completed' && dn.latitude === null && dn.longitude === null && dn.description === null, dn);
    check('포인트 원장은 익명으로 보존', (await cnt('SELECT COUNT(*) AS n FROM point_ledger WHERE user_id = ?', [Z.id])) >= 1);
    r = await get(Z, '/me');
    check('탈퇴한 계정의 토큰은 즉시 무효 → 401', r.status === 401, r.data);
    r = await get(B, `/requests/${zDone}`);
    check('도우미 화면에서 요청자는 "탈퇴회원", 위치 정보는 없음 (오류 없이 조회)', r.status === 200 && r.data.request.requester.nickname === `탈퇴회원${Z.id}` && r.data.request.location === undefined, r.data);
    v = await api('POST', '/auth/verify-identity', { json: Z.ident });
    check('같은 사람이 다시 가입 가능 (이전 기록과는 연결되지 않음)', v.status === 200 && v.data.alreadyRegistered === false, v.data);
    r = await api('POST', '/auth/recover', { json: { verificationToken: v.data.verificationToken, deviceUuid: Z.ident.deviceUuid, password: PW } });
    check('탈퇴한 계정을 복구 시도 → 404 NOT_REGISTERED', r.status === 404 && errCode(r) === 'NOT_REGISTERED', r.data);
    const rg = await api('POST', '/auth/register', { json: { verificationToken: v.data.verificationToken, nickname: Z.ident.nickname, password: PW, consents: CONSENTS, deviceUuid: Z.ident.deviceUuid } });
    check('같은 닉네임으로 새로 가입 → 201', rg.status === 201, rg.data);
    if (rg.status === 201) users.push(rg.data.user.id);

    ok = true;
  } finally {
    if (users.length) {
      await pool.query('DELETE FROM reviews WHERE reviewer_id IN (?) OR reviewee_id IN (?)', [users, users]);
      await pool.query('DELETE FROM exchanges WHERE user_id IN (?)', [users]);
      await pool.query('DELETE FROM blocks WHERE blocker_id IN (?) OR blocked_id IN (?)', [users, users]);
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
