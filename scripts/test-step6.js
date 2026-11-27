'use strict';
/**
 * 6단계 자동 테스트 — 서버가 실행 중이어야 합니다 (다른 터미널에서 npm start)
 *   npm run test:step6
 * 실제로 5초 광고 시청을 한 번 기다리므로 약 10초 걸립니다.
 * 테스트가 만든 사용자/요청/포인트/광고/환전 기록은 마지막에 삭제합니다 (기존 데이터는 건드리지 않음).
 */
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const path = require('path');
const jwt = require('jsonwebtoken');
const config = require('../src/config');
const { pool, closePool } = require('../src/db');
const { resolveNetwork } = require('../src/utils/network');

const PW = 'Test1234pw';
const CONSENTS = (() => { const V = require('../src/legal/documents').VERSION; return { terms: V, privacy: V, location: V, age14: true, marketing: false }; })(); // 약관 동의(현재 버전) // 테스트 계정 공통 비밀번호
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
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
  return { id: r.data.user.id, token: r.data.accessToken, nickname: u.nickname };
}

// 시청 시간이 이미 지난 것처럼 iat 를 과거로 둔 광고 세션 토큰 (서버와 같은 비밀키로 서명 → 서버가 정상 토큰으로 인정해야 함)
const forgeAd = (userId, placement, { ageSec = 100, jti = rnd(16), expSec = 600, typ = 'ad' } = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign({ typ, sub: String(userId), pl: placement, jti, iat: now - ageSec, exp: now - ageSec + expSec }, config.auth.jwtSecret, { algorithm: 'HS256' });
};
const CITY = { lat: 37.5665, lng: 126.978 };
const NEAR = { lat: CITY.lat + 0.0001, lng: CITY.lng };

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

  const mk = async (gender, label) => {
    const u = await signup(gender, label);
    users.push(u.id);
    const j = await api('POST', '/groups/join', { token: u.token, json: { name: 'Test Group' } });
    if (j.status !== 201 && j.status !== 200) throw new Error(`그룹 가입 실패: ${dump(j)}`);
    return u;
  };
  const bal = async (u) => (await api('GET', '/points', { token: u.token })).data.balance;
  const ledgerCount = async (uid, reason) => Number((await pool.query('SELECT COUNT(*) AS n FROM point_ledger WHERE user_id = ? AND reason = ?', [uid, reason]))[0][0].n);

  // 도움 한 건을 끝까지 진행해서 완료시키는 도우미 함수 (4단계 QR 흐름 그대로)
  async function helpFlow(req, helper, requester, { rewardPoints } = {}) {
    const r = await api('POST', '/requests', { token: requester.token, json: { category: 'errand', title: T('포인트 테스트'), ...CITY } });
    const id = r.data.request.id;
    if (rewardPoints) await pool.query('UPDATE help_requests SET reward_points = ? WHERE id = ?', [rewardPoints, id]);
    await api('POST', `/requests/${id}/accept`, { token: helper.token, json: CITY });
    await api('POST', `/requests/${id}/confirm`, { token: requester.token, json: {} });
    await api('POST', `/requests/${id}/start`, { token: helper.token, json: {} });
    await pool.query('UPDATE help_requests SET min_complete_at = NOW() - INTERVAL 1 SECOND WHERE id = ?', [id]);
    const q = await api('POST', `/requests/${id}/qr`, { token: requester.token, json: CITY });
    return { id, token: q.data.qr.token };
  }

  try {
    const A = await mk('F', 'A'); // 요청자
    const B = await mk('M', 'B'); // 도우미
    const C = await mk('F', 'C'); // 다른 요청자
    await pool.query('UPDATE users SET premium_until = NOW() + INTERVAL 1 DAY WHERE id IN (?)', [users]);

    section('1. 도움 완료 → 도우미에게 포인트 지급');
    let r = await api('GET', '/points');
    check('토큰 없이 → 401', r.status === 401, r.data);
    r = await api('GET', '/points', { token: B.token });
    check('처음 잔액 0, 환전 최소 1000P / 100P 단위 / 1원=1P', r.status === 200 && r.data.balance === 0 && r.data.exchange.minPoints === 1000 && r.data.exchange.unitPoints === 100 && r.data.pointValueWon === 1 && r.data.exchange.canExchangeNow === false, r.data);
    const f1 = await helpFlow(null, B, A);
    r = await api('POST', `/requests/${f1.id}/complete`, { token: B.token, json: { token: f1.token, lat: CITY.lat + 0.01, lng: CITY.lng } });
    check('완료 실패(너무 멀리)해도 포인트는 지급 안 됨', r.status === 409 && (await bal(B)) === 0, r.data);
    r = await api('POST', `/requests/${f1.id}/complete`, { token: B.token, json: { token: f1.token, ...NEAR } });
    check('완료 성공 → 200', r.status === 200 && r.data.request.status === 'completed', r.data);
    check('도우미 B 에게 +100P (요청의 보상 포인트)', (await bal(B)) === 100);
    check('요청자 A 의 포인트는 그대로 0 (재원은 요청자가 아니라 광고)', (await bal(A)) === 0);
    r = await api('GET', '/me', { token: B.token });
    check('/me 에도 포인트 표시', r.data.points === 100, r.data.points);
    r = await api('GET', '/points/history', { token: B.token });
    check('내역: help_reward +100 (요청 id 연결)', r.data.items.length === 1 && r.data.items[0].reason === 'help_reward' && r.data.items[0].delta === 100 && r.data.items[0].requestId === f1.id && /[+-]\d\d:\d\d$/.test(r.data.items[0].createdAt), r.data);
    let dupErr = null;
    try {
      await pool.query("INSERT INTO point_ledger (user_id, delta, reason, ref_request_id) VALUES (?, 100, 'help_reward', ?)", [B.id, f1.id]);
    } catch (e) { dupErr = e.code; }
    check('★ DB 수준에서도 같은 요청 보상 중복 지급 불가 (UNIQUE)', dupErr === 'ER_DUP_ENTRY', dupErr);

    const f2 = await helpFlow(null, B, C, { rewardPoints: 250 });
    const par = await Promise.all([1, 2, 3].map(() => api('POST', `/requests/${f2.id}/complete`, { token: B.token, json: { token: f2.token, ...NEAR } })));
    check('같은 토큰 동시 3번 제출 → 1번만 성공', par.filter((x) => x.status === 200).length === 1, par.map((x) => x.status));
    check('보상은 정확히 1번만 (저장된 보상 포인트 250P 사용)', (await ledgerCount(B.id, 'help_reward')) === 2 && (await bal(B)) === 350, await bal(B));
    r = await api('GET', '/points/history?limit=1', { token: B.token });
    check('내역 페이지: 최신순 limit/nextBefore', r.data.items.length === 1 && r.data.items[0].delta === 250 && r.data.nextBefore === r.data.items[0].id, r.data);
    r = await api('GET', `/points/history?limit=1&before=${r.data.nextBefore}`, { token: B.token });
    check('다음 페이지', r.data.items.length === 1 && r.data.items[0].delta === 100, r.data);
    for (const p of ['?limit=0', '?limit=51', '?before=x', '?limit=1&limit=2']) {
      r = await api('GET', `/points/history${p}`, { token: B.token });
      check(`내역 검증 ${p} → 400`, r.status === 400, r.data);
    }

    section('2. 광고 시청 → 보너스 포인트 (광고가 포인트 재원)');
    r = await api('POST', '/ads/start', { token: B.token, json: { placement: 'banner' } });
    check('placement 가 banner/이상한 값 → 400', r.status === 400, r.data);
    r = await api('POST', '/ads/start', { token: B.token, json: {} });
    check('placement 없음 → 400', r.status === 400, r.data);
    r = await api('POST', '/ads/start', { token: B.token, json: { placement: 'reward_bonus' } });
    const s1 = r.data && r.data.ad;
    check('광고 시작 → 201 (세션 토큰, 최소 시청 5초)', r.status === 201 && s1.sessionId.length > 40 && s1.minWatchSeconds === 5 && s1.placement === 'reward_bonus', r.data);
    r = await api('POST', '/ads/complete', { token: B.token, json: { sessionId: s1.sessionId } });
    check('시작 직후 완료 → 409 AD_TOO_SHORT (+남은 초)', r.status === 409 && errCode(r) === 'AD_TOO_SHORT' && r.data.error.remainingSec >= 1, r.data);
    check('→ 포인트 변화 없음', (await bal(B)) === 350);
    r = await api('POST', '/ads/complete', { token: B.token, json: { sessionId: 'abc.def.ghi-abc' } });
    check('위조/이상한 세션 → 400 INVALID_AD_SESSION', r.status === 400 && errCode(r) === 'INVALID_AD_SESSION', r.data);
    r = await api('POST', '/ads/complete', { token: B.token, json: {} });
    check('sessionId 없음 → 400', r.status === 400, r.data);
    r = await api('POST', '/ads/complete', { token: B.token, json: { sessionId: B.token } });
    check('액세스 토큰을 광고 세션으로 쓸 수 없음(용도 분리) → 400', r.status === 400 && errCode(r) === 'INVALID_AD_SESSION', r.data);
    r = await api('GET', '/me', { token: s1.sessionId });
    check('광고 세션 토큰으로 API 호출 불가 → 401', r.status === 401, r.data);
    r = await api('POST', '/ads/complete', { token: C.token, json: { sessionId: forgeAd(B.id, 'reward_bonus') } });
    check('다른 사용자(C)가 B 의 세션으로 완료 시도 → 400', r.status === 400 && errCode(r) === 'INVALID_AD_SESSION', r.data);
    r = await api('POST', '/ads/complete', { token: B.token, json: { sessionId: forgeAd(B.id, 'reward_bonus', { ageSec: 700, expSec: 600 }) } });
    check('10분 지난 세션 → 400 AD_SESSION_EXPIRED', r.status === 400 && errCode(r) === 'AD_SESSION_EXPIRED', r.data);
    r = await api('POST', '/ads/complete', { token: B.token, json: { sessionId: forgeAd(B.id, 'banner') } });
    check('placement 가 이상한 세션 → 400', r.status === 400, r.data);
    // 광고 보너스 포인트·하루 횟수는 운영 설정값을 읽어서 검사한다 (지금: 30P, 하루 3회)
    const [[{ setting_value: bonusRaw }]] = await pool.query("SELECT setting_value FROM app_settings WHERE setting_key = 'ad_bonus_points'");
    const [[{ setting_value: limitRaw }]] = await pool.query("SELECT setting_value FROM app_settings WHERE setting_key = 'ad_bonus_daily_limit'");
    const BONUS = Number(bonusRaw);
    const LIMIT = Number(limitRaw);
    const base = await bal(B);
    check(`광고 설정: 1회 ${BONUS}P, 하루 ${LIMIT}회 (요청: 30P × 3회)`, BONUS === 30 && LIMIT === 3, { BONUS, LIMIT });
    const used = forgeAd(B.id, 'reward_bonus');
    r = await api('POST', '/ads/complete', { token: B.token, json: { sessionId: used } });
    const bonusAdId = r.data.ad && r.data.ad.id;
    check(`충분히 시청한 세션 → 200, 보너스 +${BONUS}P`, r.status === 200 && r.data.ad.bonusPoints === BONUS && r.data.ad.balance === base + BONUS && r.data.ad.id > 0, r.data);
    const [[al]] = await pool.query('SELECT revenue_won, placement FROM ad_logs WHERE id = ?', [r.data.ad.id]);
    check('광고 수익(예상 15원)이 ad_logs 에 기록', Number(al.revenue_won) === 15 && al.placement === 'reward_bonus', al);
    r = await api('POST', '/ads/complete', { token: B.token, json: { sessionId: used } });
    check('같은 세션 재사용 → 409 AD_ALREADY_USED, 포인트 그대로', r.status === 409 && errCode(r) === 'AD_ALREADY_USED' && (await bal(B)) === base + BONUS, r.data);
    const same = forgeAd(B.id, 'reward_bonus', { jti: rnd(16) });
    const racers = await Promise.all([1, 2, 3, 4].map(() => api('POST', '/ads/complete', { token: B.token, json: { sessionId: same } })));
    check('같은 세션을 동시에 4번 → 정확히 1번만 인정', racers.filter((x) => x.status === 200).length === 1, racers.map((x) => x.status));
    check('→ 보너스는 1번분만', (await bal(B)) === base + 2 * BONUS, await bal(B));
    for (let i = 0; i < LIMIT - 2; i += 1) await api('POST', '/ads/complete', { token: B.token, json: { sessionId: forgeAd(B.id, 'reward_bonus') } });
    r = await api('POST', '/ads/complete', { token: B.token, json: { sessionId: forgeAd(B.id, 'reward_bonus') } });
    check(`하루 ${LIMIT}회 초과 → 403 DAILY_AD_LIMIT, 포인트 지급 없음`, r.status === 403 && errCode(r) === 'DAILY_AD_LIMIT' && (await bal(B)) === base + LIMIT * BONUS && (await ledgerCount(B.id, 'ad_bonus')) === LIMIT, r.data);
    r = await api('GET', '/points', { token: B.token });
    check(`/points: 광고 보너스 사용 ${LIMIT}/${LIMIT}`, r.data.adBonus.usedToday === LIMIT && r.data.adBonus.dailyLimit === LIMIT && r.data.adBonus.pointsPerView === BONUS, r.data.adBonus);
    r = await api('POST', '/ads/complete', { token: B.token, json: { sessionId: forgeAd(B.id, 'exchange_gate') } });
    check('환전용(exchange_gate) 광고는 한도와 별개이고 보너스 없음', r.status === 200 && r.data.ad.bonusPoints === 0 && r.data.ad.balance === base + LIMIT * BONUS, r.data);
    // 실제 흐름 한 번: start → 5초 시청 → complete
    r = await api('POST', '/ads/start', { token: C.token, json: { placement: 'reward_bonus' } });
    process.stdout.write('  (실제 광고 시청 5초 대기 중...)\n');
    await sleep(5500);
    const real = await api('POST', '/ads/complete', { token: C.token, json: { sessionId: r.data.ad.sessionId } });
    check(`실제 start → 5초 후 complete 흐름 → 200 +${BONUS}P`, real.status === 200 && real.data.ad.bonusPoints === BONUS && (await bal(C)) === BONUS, real.data);

    section('3. 환전 신청 (최소 포인트 / 단위 / 광고 필수 / 잔액 / 하루 1회)');
    // 위에서 요청 한도 때문에 모두 프리미엄으로 만들었는데, 프리미엄은 광고가 면제되므로 B 는 일반 회원으로 되돌린다
    await pool.query('UPDATE users SET premium_until = NULL WHERE id = ?', [B.id]);
    await pool.query("INSERT INTO point_ledger (user_id, delta, reason) VALUES (?, ?, 'adjust')", [B.id, 2000 - (await bal(B))]); // 도움을 많이 해서 2000P 쌓인 상황
    check('잔액 2000P 준비', (await bal(B)) === 2000);
    const gate = async (u = B, opts = {}) => {
      const x = await api('POST', '/ads/complete', { token: u.token, json: { sessionId: forgeAd(u.id, 'exchange_gate', opts) } });
      return x.data.ad.id;
    };
    const ex = (u, json) => api('POST', '/exchanges', { token: u.token, json });
    let g = await gate();
    r = await ex(B, { type: 'bitcoin', points: 1000, adLogId: g });
    check('type 이상 → 400', r.status === 400, r.data);
    r = await ex(B, { type: 'cash', points: 1000 });
    check('일반 회원이 광고 없이(adLogId 없음) → 403 AD_REQUIRED', r.status === 403 && errCode(r) === 'AD_REQUIRED', r.data);
    r = await ex(B, { type: 'cash', points: 1000.5, adLogId: g });
    check('points 소수 → 400', r.status === 400, r.data);
    r = await ex(B, { type: 'cash', points: 500, adLogId: g });
    check('최소 포인트(1000) 미만 → 400 EXCHANGE_MIN', r.status === 400 && errCode(r) === 'EXCHANGE_MIN' && r.data.error.minPoints === 1000, r.data);
    r = await ex(B, { type: 'cash', points: 1050, adLogId: g });
    check('100P 단위가 아님 → 400 EXCHANGE_UNIT', r.status === 400 && errCode(r) === 'EXCHANGE_UNIT', r.data);
    r = await ex(B, { type: 'cash', points: 1000, adLogId: 999999999 });
    check('없는 광고 id → 403 AD_REQUIRED', r.status === 403 && errCode(r) === 'AD_REQUIRED', r.data);
    r = await ex(B, { type: 'cash', points: 1000, adLogId: bonusAdId });
    check('보너스용 광고는 환전 조건으로 인정 안 됨 → 403 AD_REQUIRED', r.status === 403 && errCode(r) === 'AD_REQUIRED', r.data);
    const cG = await gate(C);
    r = await ex(B, { type: 'cash', points: 1000, adLogId: cG });
    check('다른 사람이 본 광고는 인정 안 됨 → 403 AD_REQUIRED', r.status === 403 && errCode(r) === 'AD_REQUIRED', r.data);
    await pool.query("UPDATE ad_logs SET created_at = NOW() - INTERVAL 20 MINUTE WHERE id = ?", [g]);
    r = await ex(B, { type: 'cash', points: 1000, adLogId: g });
    check('20분 전에 본 광고(15분 초과) → 403 AD_REQUIRED', r.status === 403 && errCode(r) === 'AD_REQUIRED', r.data);
    g = await gate();
    r = await ex(B, { type: 'cash', points: 2100, adLogId: g });
    check('잔액보다 큰 금액 → 409 INSUFFICIENT_POINTS (+잔액)', r.status === 409 && errCode(r) === 'INSUFFICIENT_POINTS' && r.data.error.balance === 2000, r.data);
    check('→ 실패한 신청으로 포인트/기록 변화 없음', (await bal(B)) === 2000 && Number((await pool.query('SELECT COUNT(*) AS n FROM exchanges WHERE user_id = ?', [B.id]))[0][0].n) === 0);
    r = await ex(B, { type: 'cash', points: 1000, adLogId: g });
    const e1 = r.data && r.data.exchange;
    check('현금 1000P 환전 신청 → 201 pending, 1000원', r.status === 201 && e1.status === 'pending' && e1.amountWon === 1000 && e1.type === 'cash' && r.data.balance === 1000 && e1.payoutRef === null, r.data);
    check('신청 즉시 포인트 차감 (원장 exchange -1000)', (await bal(B)) === 1000 && (await ledgerCount(B.id, 'exchange')) === 1);
    r = await ex(B, { type: 'gifticon', points: 1000, adLogId: await gate() });
    check('같은 날 두 번째 신청 → 403 DAILY_EXCHANGE_LIMIT (잔액이 있어도)', r.status === 403 && errCode(r) === 'DAILY_EXCHANGE_LIMIT', r.data);
    await pool.query('UPDATE exchanges SET created_at = created_at - INTERVAL 1 DAY WHERE user_id = ?', [B.id]);
    r = await ex(B, { type: 'gifticon', points: 1000, adLogId: g });
    check('이미 환전에 쓴 광고는 재사용 불가 → 403 AD_REQUIRED', r.status === 403 && errCode(r) === 'AD_REQUIRED', r.data);
    const races = await Promise.all([await gate(), await gate(), await gate()].map((id) => ex(B, { type: 'gifticon', points: 1000, adLogId: id })));
    check('★ 잔액 1000P 로 동시에 3번 신청 → 정확히 1번만 성공', races.filter((x) => x.status === 201).length === 1, races.map((x) => [x.status, errCode(x)]));
    check('★ 잔액은 절대 마이너스가 되지 않음 (0P)', (await bal(B)) === 0, await bal(B));
    const winner = races.find((x) => x.status === 201).data.exchange;
    r = await api('GET', '/exchanges', { token: B.token });
    check('내 환전 목록: 최신순 2건', r.status === 200 && r.data.exchanges.length === 2 && r.data.exchanges[0].id === winner.id, r.data);
    r = await api('GET', '/exchanges', { token: A.token });
    check('다른 사람의 환전 내역은 보이지 않음', r.data.exchanges.length === 0, r.data);

    // 프리미엄은 광고 없이 환전 가능
    await pool.query("INSERT INTO point_ledger (user_id, delta, reason) VALUES (?, 1000, 'adjust')", [C.id]);
    await pool.query('UPDATE users SET premium_until = NOW() + INTERVAL 30 DAY WHERE id = ?', [C.id]);
    r = await ex(C, { type: 'cash', points: 1000 });
    check('★ 프리미엄은 광고 없이 환전 → 201', r.status === 201 && r.data.exchange && r.data.exchange.points === 1000, r.data);
    const [[cEx]] = await pool.query('SELECT ad_log_id FROM exchanges WHERE user_id = ? ORDER BY id DESC LIMIT 1', [C.id]);
    check('프리미엄 환전에는 광고 기록이 연결되지 않음 (ad_log_id NULL)', cEx && cEx.ad_log_id === null, cEx);

    // 프리미엄은 광고 없이 포인트 보너스 (하루 한도는 같다)
    r = await api('POST', '/ads/premium-bonus', { token: B.token, json: {} });
    check('일반 회원은 광고 없는 보너스 불가 → 403 PREMIUM_REQUIRED', r.status === 403 && errCode(r) === 'PREMIUM_REQUIRED', r.data);
    const cBefore = await bal(C);
    const cUsed = await ledgerCount(C.id, 'ad_bonus'); // 위의 실제 광고 흐름에서 1번 받음
    const claims = [];
    for (let i = 0; i < LIMIT + 1; i += 1) claims.push(await api('POST', '/ads/premium-bonus', { token: C.token, json: {} }));
    const okClaims = claims.filter((x) => x.status === 201);
    check(`★ 프리미엄은 광고 없이 보너스 → 201 +${BONUS}P (남은 ${LIMIT - cUsed}회)`, okClaims.length === LIMIT - cUsed && okClaims.every((x) => x.data.ad.bonusPoints === BONUS), claims.map((x) => x.status));
    check('하루 한도를 넘으면 → 403 DAILY_AD_LIMIT', claims[claims.length - 1].status === 403 && errCode(claims[claims.length - 1]) === 'DAILY_AD_LIMIT', claims[claims.length - 1].data);
    check('포인트는 받은 횟수만큼만', (await bal(C)) === cBefore + okClaims.length * BONUS, await bal(C));

    section('4. 운영자 처리 (npm run exchanges) — 승인 / 지급 / 거절·환불');
    const run = (...args) => {
      try {
        return { code: 0, out: execFileSync('node', [path.join(__dirname, 'process-exchanges.js'), ...args], { cwd: path.join(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
      } catch (e) { return { code: e.status, out: `${e.stdout || ''}${e.stderr || ''}` }; }
    };
    let o = run('list', 'pending');
    check('list pending 에 내 신청이 보임', o.code === 0 && o.out.includes(`#${e1.id}`) && o.out.includes(`#${winner.id}`), o.out);
    o = run('pay', String(e1.id));
    check('승인 전에 지급 시도 → 거부 (exit 1)', o.code === 1 && o.out.includes('pending'), o.out);
    o = run('approve', String(e1.id));
    check('승인 → approved', o.code === 0 && o.out.includes('pending → approved'), o.out);
    o = run('approve', String(e1.id));
    check('이미 승인된 건 다시 승인 → 거부', o.code === 1, o.out);
    o = run('pay', String(e1.id), 'TRANSFER-TEST-1');
    check('지급 → paid', o.code === 0 && o.out.includes('approved → paid'), o.out);
    r = await api('GET', '/exchanges', { token: B.token });
    const paid = r.data.exchanges.find((x) => x.id === e1.id);
    check('사용자에게 paid + 지급 번호가 보임', paid.status === 'paid' && paid.payoutRef === 'TRANSFER-TEST-1' && !!paid.processedAt, paid);
    r = await api('GET', '/notifications', { token: B.token });
    check('승인/지급 알림이 알림함에 도착', r.data.items.some((n) => n.type === 'exchange_approved') && r.data.items.some((n) => n.type === 'exchange_paid'), r.data.items.map((n) => n.type));
    r = await api('GET', '/exchanges', { token: B.token });
    check('지급 전(pending)인 기프티콘 코드/번호는 숨김', r.data.exchanges.find((x) => x.id === winner.id).payoutRef === null);
    o = run('reject', String(winner.id));
    check('거절 → rejected', o.code === 0 && o.out.includes('pending → rejected'), o.out);
    check('★ 거절하면 포인트 1000P 환불 (원장 adjust)', (await bal(B)) === 1000, await bal(B));
    o = run('reject', String(winner.id));
    check('이미 거절된 건 다시 거절 불가 → 환불이 두 번 되지 않음', o.code === 1 && (await bal(B)) === 1000, o.out);
    o = run('reject', String(e1.id));
    check('이미 지급된 건은 거절 불가', o.code === 1 && (await bal(B)) === 1000, o.out);
    o = run('approve', 'abc');
    check('id 형식 이상 → 거부', o.code === 1, o.out);
    o = run('report');
    check('report: 광고 수익 vs 지급 현황 출력', o.code === 0 && o.out.includes('광고 시청') && o.out.includes('보유 중인 포인트'), o.out);
    r = await api('GET', '/points', { token: B.token });
    check('/points: 거절된 신청은 오늘 한도에서 제외되어 canExchangeNow 계산됨', r.data.exchange.usedToday === 0 && r.data.exchange.canExchangeNow === true, r.data.exchange);

    section('5. 원장 불변식');
    const [neg] = await pool.query('SELECT user_id, SUM(delta) AS b FROM point_ledger WHERE user_id IN (?) GROUP BY user_id HAVING b < 0', [users]);
    check('어떤 사용자의 잔액도 마이너스가 아님', neg.length === 0, neg);
    const [[tot]] = await pool.query("SELECT SUM(delta) AS s FROM point_ledger WHERE user_id IN (?) AND reason IN ('help_reward','ad_bonus','adjust')", [users]);
    const [[exs]] = await pool.query("SELECT COALESCE(SUM(delta),0) AS s FROM point_ledger WHERE user_id IN (?) AND reason = 'exchange'", [users]);
    const [[bs]] = await pool.query('SELECT SUM(delta) AS s FROM point_ledger WHERE user_id IN (?)', [users]);
    check('적립 합계 + 환전(차감) 합계 = 전체 잔액', Number(tot.s) + Number(exs.s) === Number(bs.s), [tot, exs, bs]);

    ok = true;
  } finally {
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
