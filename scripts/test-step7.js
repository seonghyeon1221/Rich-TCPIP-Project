'use strict';
/**
 * 7단계 자동 테스트 — 서버가 실행 중이어야 합니다 (다른 터미널에서 npm start), 먼저 npm run db:init 필요
 *   npm run test:step7
 * 등급 자동 승급 / 프리미엄·이모티콘 / 신고·자동정지 / 차단 / 히든 카테고리 누출 점검
 * 테스트가 만든 사용자/요청/신고/차단/주문 기록은 마지막에 삭제하고, 바꿔 둔 설정값은 원래대로 돌려놓습니다.
 */
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const path = require('path');
const { pool, closePool } = require('../src/db');
const { resolveNetwork } = require('../src/utils/network');

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const HID = process.env.HIDDEN_CATEGORY_CODE; // .env 에서 읽음 (코드에 값을 두지 않는다)
const HIDN = process.env.HIDDEN_CATEGORY_NAME;
if (!HID || !HIDN || process.env.HIDDEN_CATEGORY_GENDER !== 'F') { console.error('테스트는 .env 의 HIDDEN_CATEGORY_CODE/NAME 과 HIDDEN_CATEGORY_GENDER=F 를 가정합니다.'); process.exit(1); }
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
const errCode = (r) => r && r.data && r.data.error && r.data.error.code;
const dump = (r) => JSON.stringify(r && r.data);

async function api(method, p, { json, token } = {}) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const headers = {};
    if (json !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(BASE + p, { method, headers, body: json !== undefined ? JSON.stringify(json) : undefined });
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

const CITY = { lat: 37.5665, lng: 126.978 };
const hasWord = (obj, words) => {
  const s = JSON.stringify(obj).toLowerCase();
  return words.filter((w) => s.includes(w.toLowerCase()));
};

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
  const savedSettings = {};
  let ok = false;

  const setSetting = async (key, value) => {
    if (!(key in savedSettings)) {
      const [[row]] = await pool.query('SELECT setting_value FROM app_settings WHERE setting_key = ?', [key]);
      savedSettings[key] = row ? row.setting_value : null;
    }
    await pool.query('UPDATE app_settings SET setting_value = ? WHERE setting_key = ?', [String(value), key]);
  };

  const mk = async (gender, label, { join = true } = {}) => {
    const u = await signup(gender, label);
    users.push(u.id);
    if (join) {
      const j = await api('POST', '/groups/join', { token: u.token, json: { name: 'Test Group' } });
      if (j.status !== 201 && j.status !== 200) throw new Error(`그룹 가입 실패: ${dump(j)}`);
    }
    return u;
  };
  const premiumSql = (list) => pool.query('UPDATE users SET premium_until = NOW() + INTERVAL 1 DAY WHERE id IN (?)', [list.map((u) => u.id)]);

  const mkReq = async (u, title, category = 'errand') => {
    const r = await api('POST', '/requests', { token: u.token, json: { category, title: T(title), ...CITY } });
    if (r.status !== 201) throw new Error(`요청 등록 실패(${title}): ${dump(r)}`);
    return r.data.request.id;
  };
  const accept = (helper, id) => api('POST', `/requests/${id}/accept`, { token: helper.token, json: CITY });
  const start = (helper, id) => api('POST', `/requests/${id}/start`, { token: helper.token, json: {} });
  async function fullHelp(requester, helper, title = '완료 테스트') {
    const id = await mkReq(requester, title);
    const a = await accept(helper, id);
    if (a.status !== 200) throw new Error(`수락 실패: ${dump(a)}`);
    await api('POST', `/requests/${id}/confirm`, { token: requester.token, json: {} });
    await start(helper, id);
    await pool.query('UPDATE help_requests SET min_complete_at = NOW() - INTERVAL 1 SECOND WHERE id = ?', [id]);
    const q = await api('POST', `/requests/${id}/qr`, { token: requester.token, json: CITY });
    const c = await api('POST', `/requests/${id}/complete`, { token: helper.token, json: { token: q.data.qr.token, ...CITY } });
    return { id, res: c };
  }
  const inbox = async (u) => (await api('GET', '/notifications?limit=50', { token: u.token })).data.items;
  const openIds = async (u, q) => {
    const r = await api('GET', `/requests?scope=open&pageSize=50${q ? `&q=${encodeURIComponent(q)}` : ''}`, { token: u.token });
    return r.data.items.map((i) => i.id);
  };
  const userRow = async (u) => (await pool.query('SELECT status, suspended_until, trust_score, tier_code, total_help_count, premium_until, emoji FROM users WHERE id = ?', [u.id]))[0][0];

  try {
    const A = await mk('F', 'A'); // 신고 대상 요청자
    const B = await mk('M', 'B'); // 도우미 / 신고자
    const C = await mk('F', 'C');
    const D = await mk('M', 'D');
    const E = await mk('F', 'E');
    const P = await mk('F', 'P'); // 프리미엄 테스트 전용 (SQL 로 프리미엄을 주지 않는다)
    const Tt = await mk('M', 'T'); // 등급 테스트용 도우미
    const K = await mk('M', 'K'); // 차단 / 히든 누출 점검 관찰자 (남성)
    const Q = await mk('F', 'Q'); // 차단 대상
    const Z = await mk('M', 'Z', { join: false }); // 그룹 미가입
    await premiumSql([A, B, C, D, E, Tt, K, Q]);

    // ------------------------------------------------------------------ 1. 등급
    section('1. 등급 자동 승급 (누적 도움 횟수)');
    let r = await api('GET', '/membership');
    check('토큰 없이 → 401', r.status === 401, r.data);
    // 프리미엄이 아닌 새 사용자 기준 (프리미엄은 한도 null 이라 구분되지 않으므로 P 로 확인)
    r = await api('GET', '/membership', { token: P.token });
    let m = r.data;
    check('처음엔 브론즈, 누적 0, 하루 요청 3건', m.tier.code === 'bronze' && m.totalHelpCount === 0 && m.tier.dailyRequestLimit === 3, m);
    check('다음 등급 실버까지 10회 남음', m.next && m.next.code === 'silver' && m.next.minHelpCount === 10 && m.next.remaining === 10, m.next);
    check('등급표 4단계 (브론즈/실버/골드/플래티넘) + 현재 표시', m.tiers.length === 4 && m.tiers.filter((t) => t.current).length === 1 && m.tiers[0].current === true, m.tiers);
    check('프리미엄 아님', m.premium.active === false && m.premium.until === null, m.premium);

    await pool.query('UPDATE users SET total_help_count = 8 WHERE id = ?', [Tt.id]);
    let f = await fullHelp(A, Tt, '승급 테스트1');
    check('도움 완료(누적 9) → 아직 브론즈', f.res.status === 200 && (await userRow(Tt)).tier_code === 'bronze' && (await userRow(Tt)).total_help_count === 9, dump(f.res));
    check('승급 알림은 아직 없음', !(await inbox(Tt)).some((n) => n.type === 'tier_up'));

    f = await fullHelp(C, Tt, '승급 테스트2');
    check('누적 10 → 실버로 자동 승급', f.res.status === 200 && (await userRow(Tt)).tier_code === 'silver', await userRow(Tt));
    m = (await api('GET', '/membership', { token: Tt.token })).data;
    check('/membership: 실버, 다음 골드까지 20회, 하루 요청 한도는 프리미엄이라 null', m.tier.code === 'silver' && m.next.code === 'gold' && m.next.remaining === 20 && m.tier.dailyRequestLimit === null, m);
    const tierNotes = (await inbox(Tt)).filter((n) => n.type === 'tier_up');
    check('승급 알림이 알림함에 1건 (요청과 무관, 실버 언급)', tierNotes.length === 1 && tierNotes[0].requestId === null && tierNotes[0].body.includes('실버'), tierNotes);
    r = await api('GET', '/me', { token: Tt.token });
    check('/me 에도 실버 반영 + 누적 10', r.data.tier.code === 'silver' && r.data.totalHelpCount === 10, r.data.tier);

    await pool.query('UPDATE users SET total_help_count = 29 WHERE id = ?', [Tt.id]);
    f = await fullHelp(E, Tt, '승급 테스트3');
    check('누적 30 → 골드', f.res.status === 200 && (await userRow(Tt)).tier_code === 'gold', await userRow(Tt));
    check('요청 화면에서도 도우미 등급이 골드로 보임', f.res.data.request.helper.tier === 'gold', f.res.data.request.helper);

    await pool.query("UPDATE users SET total_help_count = 99 WHERE id = ?", [Tt.id]);
    f = await fullHelp(Q, Tt, '승급 테스트4');
    check('누적 100 → 플래티넘', f.res.status === 200 && (await userRow(Tt)).tier_code === 'platinum', await userRow(Tt));
    m = (await api('GET', '/membership', { token: Tt.token })).data;
    check('최고 등급은 next 가 null', m.tier.code === 'platinum' && m.next === null, m);
    const [[dbTier]] = await pool.query('SELECT daily_request_limit FROM membership_tiers WHERE code = ?', ['platinum']);
    check('플래티넘 하루 요청 한도는 7 (표에 기록)', Number(dbTier.daily_request_limit) === 7 && m.tiers.find((t) => t.code === 'platinum').dailyRequestLimit === 7);
    check('승급 알림은 단계마다 1건씩 (실버/골드/플래티넘 = 3건)', (await inbox(Tt)).filter((n) => n.type === 'tier_up').length === 3);

    // ------------------------------------------------------------------ 2. 프리미엄
    section('2. 프리미엄 (결제 → 기간 → 이모티콘)');
    r = await api('GET', '/premium');
    check('토큰 없이 → 401', r.status === 401, r.data);
    r = await api('GET', '/premium', { token: P.token });
    const p0 = r.data;
    check('처음엔 프리미엄 아님 + 플랜(30일 4900원 / 365일 49000원)', p0.active === false && p0.plans.find((x) => x.code === 'month').days === 30 && p0.plans.find((x) => x.code === 'month').priceWon === 4900 && p0.plans.find((x) => x.code === 'year').days === 365, p0);
    check('이모티콘 선택지 52개(카테고리 5개, 예전 12개 포함) + 모의 결제 표시', p0.emojiOptions.length === 52 && p0.emojiCategories.length === 5 && ['🔥', '✨', '🌟', '💎', '👑', '🚀', '🌈', '🍀', '⚡', '🎉', '💖', '🦄'].every((e) => p0.emojiOptions.includes(e)) && p0.mockPayment === true, p0.emojiOptions);
    r = await api('PUT', '/me/emoji', { token: P.token, json: { emoji: '🔥' } });
    check('프리미엄이 아니면 이모티콘 설정 불가 → 403 PREMIUM_REQUIRED', r.status === 403 && errCode(r) === 'PREMIUM_REQUIRED', r.data);

    r = await api('POST', '/premium/checkout', { json: { plan: 'month' } });
    check('주문: 토큰 없이 → 401', r.status === 401);
    r = await api('POST', '/premium/checkout', { token: P.token });
    check('주문: 본문 없음 → 400', r.status === 400, r.data);
    r = await api('POST', '/premium/checkout', { token: P.token, json: { plan: 'forever' } });
    check('주문: 없는 플랜 → 400', r.status === 400, r.data);
    r = await api('POST', '/premium/checkout', { token: P.token, json: { plan: 'toString' } });
    check('주문: 객체 기본 속성 이름("toString")으로도 플랜 위장 불가 → 400', r.status === 400, r.data);
    r = await api('POST', '/premium/checkout', { token: P.token, json: { plan: 'month' } });
    const order1 = r.data && r.data.order;
    check('월 플랜 주문 → 201 pending, 30일, 4900원, 32자리 주문번호', r.status === 201 && order1.status === 'pending' && order1.days === 30 && order1.amountWon === 4900 && /^[0-9a-f]{32}$/.test(order1.orderNo), r.data);
    r = await api('POST', '/premium/checkout', { token: P.token, json: { plan: 'month' } });
    check('같은 플랜을 다시 주문하면 같은 대기 주문을 돌려줌 (200, 중복 주문 안 생김)', r.status === 200 && r.data.order.orderNo === order1.orderNo);
    const [[oc]] = await pool.query("SELECT COUNT(*) AS n FROM premium_orders WHERE user_id = ? AND status = 'pending'", [P.id]);
    check('DB 에도 대기 주문 1건', Number(oc.n) === 1);

    r = await api('POST', '/premium/confirm', { token: P.token, json: { orderNo: 'zzzz' } });
    const notFoundRef = r;
    check('결제: 형식 이상 주문번호 → 404', r.status === 404, r.data);
    r = await api('POST', '/premium/confirm', { token: P.token, json: { orderNo: rnd(16) } });
    check('결제: 없는 주문번호 → 404 (형식 이상과 같은 응답)', r.status === 404 && errCode(r) === errCode(notFoundRef) && r.data.error.message === notFoundRef.data.error.message, r.data);
    r = await api('POST', '/premium/confirm', { token: B.token, json: { orderNo: order1.orderNo } });
    check('결제: 남의 주문번호 → 404 (없는 주문과 구별 불가)', r.status === 404 && r.data.error.message === notFoundRef.data.error.message, r.data);
    r = await api('POST', '/premium/confirm', { token: P.token, json: {} });
    check('결제: orderNo 없음 → 400', r.status === 400, r.data);
    check('남이 시도해도 주문은 그대로 대기', (await pool.query('SELECT status FROM premium_orders WHERE order_no = ?', [order1.orderNo]))[0][0].status === 'pending');

    const beforeConfirm = Date.now();
    r = await api('POST', '/premium/confirm', { token: P.token, json: { orderNo: order1.orderNo } });
    check('결제 완료 → 200, 프리미엄 활성', r.status === 200 && r.data.premium.active === true && r.data.premium.until, r.data);
    const until1 = new Date(r.data.premium.until).getTime();
    const days1 = (until1 - beforeConfirm) / 86400000;
    check('기간은 지금부터 약 30일', days1 > 29.9 && days1 < 30.1, days1);
    r = await api('GET', '/me', { token: P.token });
    check('/me: 프리미엄 + 하루 요청 한도 해제(null)', r.data.premium.active === true && r.data.tier.dailyRequestLimit === null, r.data.premium);
    r = await api('POST', '/premium/confirm', { token: P.token, json: { orderNo: order1.orderNo } });
    check('같은 주문 다시 결제 → 409 ORDER_ALREADY_PAID', r.status === 409 && errCode(r) === 'ORDER_ALREADY_PAID', r.data);
    check('기간은 늘어나지 않음', new Date((await userRow(P)).premium_until.replace(' ', 'T') + '+09:00').getTime() - until1 < 2000);

    r = await api('POST', '/premium/checkout', { token: P.token, json: { plan: 'month' } });
    const order2 = r.data.order;
    check('결제 끝난 뒤 새 주문 → 새 주문번호(201)', r.status === 201 && order2.orderNo !== order1.orderNo);
    const results = await Promise.all([1, 2, 3].map(() => api('POST', '/premium/confirm', { token: P.token, json: { orderNo: order2.orderNo } })));
    const wins = results.filter((x) => x.status === 200).length;
    check('★ 같은 주문 동시에 3번 결제 → 정확히 1번만 성공', wins === 1 && results.filter((x) => x.status === 409 && errCode(x) === 'ORDER_ALREADY_PAID').length === 2, results.map((x) => x.status));
    const [[dd]] = await pool.query('SELECT TIMESTAMPDIFF(HOUR, ?, premium_until) AS h FROM users WHERE id = ?', [new Date(until1).toISOString().slice(0, 19).replace('T', ' '), P.id]);
    const diffH = Number(dd.h);
    check('남은 기간 뒤에 30일이 이어서 더해짐 (두 번 합쳐 약 60일)', diffH >= 30 * 24 - 10 && diffH <= 30 * 24 + 10, diffH);

    r = await api('POST', '/premium/checkout', { token: P.token, json: { plan: 'year' } });
    const order3 = r.data.order;
    await pool.query('UPDATE premium_orders SET created_at = NOW() - INTERVAL 2 HOUR WHERE order_no = ?', [order3.orderNo]);
    const untilBefore = (await userRow(P)).premium_until;
    r = await api('POST', '/premium/confirm', { token: P.token, json: { orderNo: order3.orderNo } });
    check('유효 시간(30분) 지난 주문 → 409 ORDER_EXPIRED', r.status === 409 && errCode(r) === 'ORDER_EXPIRED', r.data);
    check('→ 기간 변화 없음 + 주문은 pending 그대로', (await userRow(P)).premium_until === untilBefore && (await pool.query('SELECT status FROM premium_orders WHERE order_no = ?', [order3.orderNo]))[0][0].status === 'pending');

    r = await api('PUT', '/me/emoji', { token: P.token });
    check('이모티콘: 본문 없음 → 400', r.status === 400, r.data);
    r = await api('PUT', '/me/emoji', { token: P.token, json: {} });
    check('이모티콘: emoji 키 없음 → 400', r.status === 400, r.data);
    r = await api('PUT', '/me/emoji', { token: P.token, json: { emoji: 5 } });
    check('이모티콘: 숫자 → 400', r.status === 400, r.data);
    r = await api('PUT', '/me/emoji', { token: P.token, json: { emoji: '💩' } }); // 목록(52개)에 없는 이모티콘
    check('이모티콘: 목록에 없는 값 → 400', r.status === 400, r.data);
    r = await api('PUT', '/me/emoji', { token: P.token, json: { emoji: '<script>' } });
    check('이모티콘: 문자열/태그 → 400 (임의 텍스트 저장 불가)', r.status === 400, r.data);
    r = await api('PUT', '/me/emoji', { token: P.token, json: { emoji: '🔥' } });
    check('프리미엄이 이모티콘 설정 → 200', r.status === 200 && r.data.premium.emoji === '🔥', r.data);
    r = await api('GET', '/me', { token: P.token });
    check('/me 에 이모티콘 표시', r.data.emoji === '🔥');
    const pReq = await mkReq(P, '프리미엄 요청');
    r = await api('GET', `/requests/${pReq}`, { token: K.token });
    check('다른 사람이 보는 요청에서 요청자 이름 옆에 이모티콘', r.status === 200 && r.data.request.requester.emoji === '🔥', r.data.request && r.data.request.requester);
    r = await api('PUT', '/me/emoji', { token: P.token, json: { emoji: null } });
    check('null 이면 이모티콘 해제', r.status === 200 && r.data.premium.emoji === null);
    r = await api('GET', `/requests/${pReq}`, { token: K.token });
    check('해제 후 요청 화면에서도 사라짐', r.data.request.requester.emoji === null);
    await api('PUT', '/me/emoji', { token: P.token, json: { emoji: '👑' } });
    await pool.query('UPDATE users SET premium_until = NOW() - INTERVAL 1 MINUTE WHERE id = ?', [P.id]);
    r = await api('GET', `/requests/${pReq}`, { token: K.token });
    check('프리미엄이 끝나면 이모티콘이 자동으로 숨겨짐 (요청 화면)', r.data.request.requester.emoji === null, r.data.request.requester);
    r = await api('GET', '/me', { token: P.token });
    check('프리미엄이 끝나면 /me 도 이모티콘 null, 하루 한도 다시 적용', r.data.emoji === null && r.data.premium.active === false && r.data.tier.dailyRequestLimit === 3, r.data);
    r = await api('PUT', '/me/emoji', { token: P.token, json: { emoji: '🔥' } });
    check('끝난 뒤에는 설정 불가 → 403', r.status === 403 && errCode(r) === 'PREMIUM_REQUIRED');
    r = await api('GET', '/premium', { token: P.token });
    check('/premium: 끝난 상태 (active false, until/emoji null)', r.data.active === false && r.data.until === null && r.data.emoji === null);
    await pool.query("UPDATE help_requests SET status = 'cancelled' WHERE id = ?", [pReq]);

    // ------------------------------------------------------------------ 3. 신고
    section('3. 신고 (장난/허위 요청) — 참여자만, 서로 다른 신고자 3명이면 자동 임시정지');
    const R1 = await mkReq(A, '신고 R1');
    const R4 = await mkReq(A, '신고 R4 대기');
    r = await api('POST', '/reports', { json: { requestId: R1, reason: 'prank' } });
    check('토큰 없이 → 401', r.status === 401);
    r = await api('POST', '/reports', { token: B.token });
    check('본문 없음 → 400', r.status === 400, r.data);
    r = await api('POST', '/reports', { token: B.token, json: { requestId: 'abc', reason: 'prank' } });
    const rptNotFound = r;
    check('requestId 형식 이상 → 404', r.status === 404, r.data);
    r = await api('POST', '/reports', { token: B.token, json: { requestId: R1, reason: 'prank' } });
    check('아직 상대(도우미)가 없는 요청의 신고 → 404 (참여자가 아님)', r.status === 404, r.data);
    r = await api('POST', '/reports', { token: A.token, json: { requestId: R1, reason: 'prank' } });
    check('요청자도 상대(도우미)가 없으면 → 409 NO_COUNTERPART', r.status === 409 && errCode(r) === 'NO_COUNTERPART', r.data);
    r = await accept(B, R1);
    check('(준비) B 가 R1 수락', r.status === 200, r.data);

    r = await api('POST', '/reports', { token: B.token, json: { requestId: R1, reason: 'bogus' } });
    check('reason 이상 → 400', r.status === 400, r.data);
    r = await api('POST', '/reports', { token: B.token, json: { requestId: R1 } });
    check('reason 없음 → 400', r.status === 400, r.data);
    r = await api('POST', '/reports', { token: B.token, json: { requestId: R1, reason: 'prank', detail: 'x'.repeat(501) } });
    check('detail 501자 → 400', r.status === 400, r.data);
    r = await api('POST', '/reports', { token: B.token, json: { requestId: R1, reason: 'prank', alsoBlock: 'yes' } });
    check('alsoBlock 이 boolean 이 아님 → 400', r.status === 400, r.data);
    r = await api('POST', '/reports', { token: C.token, json: { requestId: R1, reason: 'prank' } });
    check('제3자(C)가 남의 요청 신고 → 404', r.status === 404, r.data);
    r = await api('POST', '/reports', { token: C.token, json: { requestId: 9007199254740000, reason: 'prank' } });
    check('→ 없는 요청과 똑같은 응답 (존재 여부 단서 없음)', r.status === 404 && dump(r) === dump(rptNotFound), [dump(r), dump(rptNotFound)]);
    check('→ 거부된 신고는 DB 에 남지 않음', Number((await pool.query('SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ?', [C.id]))[0][0].n) === 0);

    const trustBefore = (await userRow(A)).trust_score;
    r = await api('POST', '/reports', { token: B.token, json: { requestId: R1, reason: 'prank', detail: '현장에 아무도 없음' } });
    check('도우미 B 가 요청자 A 신고 → 201', r.status === 201 && r.data.reported === true, r.data);
    check('응답에 대상 사용자 정보/정지 여부 없음 (reported 하나뿐)', Object.keys(r.data).join() === 'reported', r.data);
    const [[rep1]] = await pool.query('SELECT target_user_id, reason, status, request_id FROM reports WHERE reporter_id = ? AND request_id = ?', [B.id, R1]);
    check('DB: 대상=A, 사유 prank, 처리 대기', rep1 && Number(rep1.target_user_id) === A.id && rep1.reason === 'prank' && rep1.status === 'pending', rep1);
    check('신고 1건 → A 신뢰점수 5 차감', (await userRow(A)).trust_score === trustBefore - 5, [trustBefore, (await userRow(A)).trust_score]);
    r = await api('POST', '/reports', { token: B.token, json: { requestId: R1, reason: 'abuse' } });
    check('같은 요청을 같은 사람이 또 신고 → 409 ALREADY_REPORTED', r.status === 409 && errCode(r) === 'ALREADY_REPORTED', r.data);
    check('→ 신뢰점수 추가 차감 없음', (await userRow(A)).trust_score === trustBefore - 5);
    r = await api('POST', '/reports', { token: A.token, json: { requestId: R1, reason: 'no_show' } });
    check('(사유 목록에 없는 값 거부 재확인) → 400', r.status === 400);
    r = await api('POST', '/reports', { token: A.token, json: { requestId: R1, reason: 'unsafe' } });
    check('요청자 A 도 도우미 B 를 신고 가능 → 201', r.status === 201);
    check('B 의 신뢰점수도 차감', (await userRow(B)).trust_score === 95, (await userRow(B)).trust_score);

    // 자동 임시정지: 서로 다른 신고자 3명 (B, C, D)
    const R2 = await mkReq(A, '신고 R2');
    await accept(C, R2);
    r = await api('POST', '/reports', { token: C.token, json: { requestId: R2, reason: 'spam' } });
    check('두 번째 신고자(C) → 201, 아직 정지 아님', r.status === 201 && (await userRow(A)).status === 'active', await userRow(A));
    check('신고 중인 A 의 대기 요청이 다른 사람(K)에게 아직 보임', (await openIds(K, T('신고 R4'))).includes(R4));
    const R3 = await mkReq(A, '신고 R3');
    await accept(D, R3);
    r = await api('POST', '/reports', { token: D.token, json: { requestId: R3, reason: 'fraud' } });
    check('세 번째 신고자(D) → 201', r.status === 201, r.data);
    check('★ 서로 다른 신고자 3명 → A 자동 임시정지(약 72시간)', (await userRow(A)).status === 'suspended', await userRow(A));
    const [[susp]] = await pool.query('SELECT TIMESTAMPDIFF(HOUR, NOW(), suspended_until) AS h FROM users WHERE id = ?', [A.id]);
    check('정지 기간 약 72시간', Number(susp.h) >= 71 && Number(susp.h) <= 72, susp);
    check('정지 근거 신고는 조치됨(actioned)으로 이동', Number((await pool.query("SELECT COUNT(*) AS n FROM reports WHERE target_user_id = ? AND status = 'actioned'", [A.id]))[0][0].n) === 3);
    r = await api('GET', '/me', { token: A.token });
    check('정지된 A 는 API 사용 불가 → 403 ACCOUNT_SUSPENDED', r.status === 403 && errCode(r) === 'ACCOUNT_SUSPENDED', r.data);
    check('정지된 A 의 대기 요청은 목록에서 사라짐', !(await openIds(K, T('신고 R4'))).includes(R4));
    r = await api('GET', `/requests?scope=open&pageSize=50&q=${encodeURIComponent(T('신고 R4'))}`, { token: K.token });
    check('검색 결과 total 에서도 제외', r.data.total === 0, r.data.total);
    const dAcc = await api('POST', `/requests/${R4}/accept`, { token: Tt.token, json: CITY });
    const noReq = await api('POST', '/requests/9007199254740000/accept', { token: Tt.token, json: CITY });
    check('정지된 요청자의 요청은 직접 수락도 불가 → 없는 요청과 같은 404', dAcc.status === 404 && dump(dAcc) === dump(noReq), [dump(dAcc), dump(noReq)]);

    // 정지 해제 후: 이전 신고(조치됨)는 다시 세지 않는다
    await pool.query("UPDATE users SET status = 'active', suspended_until = NULL WHERE id = ?", [A.id]);
    check('정지가 풀리면 대기 요청이 다시 보임', (await openIds(K, T('신고 R4'))).includes(R4));
    const R5 = await mkReq(A, '신고 R5');
    await accept(E, R5);
    r = await api('POST', `/requests/${R5}/withdraw`, { token: E.token, json: {} });
    check('(준비) E 가 R5 수락 후 포기 → 요청은 다시 대기', r.status === 200 && r.data.request.status === 'waiting', r.data);
    r = await api('POST', '/reports', { token: E.token, json: { requestId: R5, reason: 'prank' } });
    check('포기한 과거 도우미(E)도 요청자 A 를 신고 가능 → 201', r.status === 201, r.data);
    check('★ 정지 해제 뒤 새 신고 1건(조치 전 신고자 1명)만으로는 다시 정지되지 않음', (await userRow(A)).status === 'active', await userRow(A));
    r = await api('POST', '/reports', { token: A.token, json: { requestId: R5, reason: 'abuse' } });
    check('요청자 A 가 과거 도우미(E)를 신고 → 201', r.status === 201, r.data);
    check('요청 번호가 지워지는 경우 대비: reports.request_id 외래키 SET NULL', (await pool.query("SELECT DELETE_RULE AS d FROM information_schema.referential_constraints WHERE constraint_schema = DATABASE() AND constraint_name = 'fk_report_request'"))[0][0].d === 'SET NULL');

    // 하루 신고 한도
    await setSetting('report_daily_limit', 1);
    const R6 = await mkReq(C, '신고 R6');
    await accept(B, R6);
    r = await api('POST', '/reports', { token: C.token, json: { requestId: R6, reason: 'prank' } });
    check('하루 신고 한도(설정 1건) 초과 → 403 DAILY_REPORT_LIMIT', r.status === 403 && errCode(r) === 'DAILY_REPORT_LIMIT', r.data);
    await setSetting('report_daily_limit', savedSettings.report_daily_limit);
    r = await api('POST', '/reports', { token: C.token, json: { requestId: R6, reason: 'prank' } });
    check('한도를 되돌리면 신고 가능 → 201', r.status === 201, r.data);

    // 신고와 함께 차단
    const R8 = await mkReq(A, '신고 R8');
    await accept(B, R8);
    r = await api('POST', '/reports', { token: B.token, json: { requestId: R8, reason: 'prank', alsoBlock: true } });
    check('신고+차단 요청: 진행 중인 도움이 있으면 신고는 접수, 차단은 보류(BLOCK_WHILE_ACTIVE)', r.status === 201 && r.data.reported === true && r.data.blocked === false && r.data.blockError === 'BLOCK_WHILE_ACTIVE', r.data);

    // 운영자 도구
    const run = (...args) => {
      try {
        return { code: 0, out: execFileSync('node', [path.join(__dirname, 'moderate.js'), ...args], { cwd: path.join(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
      } catch (e) { return { code: e.status, out: `${e.stdout || ''}${e.stderr || ''}` }; }
    };
    let o = run('reports', 'all');
    check('운영자: reports all 에 신고 목록(신고자→대상)이 보임', o.code === 0 && o.out.includes(`${B.nickname} → 대상 ${A.nickname}`), o.out.slice(0, 300));
    o = run('user', A.nickname);
    check('운영자: user 로 상태/신뢰점수/받은 신고 확인', o.code === 0 && o.out.includes('받은 신고') && o.out.includes('조치됨'), o.out);
    const [[pend]] = await pool.query("SELECT id FROM reports WHERE reporter_id = ? AND request_id = ?", [E.id, R5]);
    const trustA = (await userRow(A)).trust_score;
    o = run('dismiss', String(pend.id));
    check('운영자: 허위 신고 무혐의 처리 → dismissed + 신뢰점수 복구', o.code === 0 && o.out.includes('→ dismissed') && (await userRow(A)).trust_score === trustA + 5, o.out);
    o = run('dismiss', String(pend.id));
    check('이미 무혐의인 건 다시 처리 → 거부', o.code === 1, o.out);
    o = run('action', String(pend.id));
    check('무혐의 건은 조치 불가 → 거부', o.code === 1, o.out);
    o = run('suspend', A.nickname, '2');
    check('운영자: 임시정지 2시간', o.code === 0 && (await userRow(A)).status === 'suspended');
    o = run('suspend', A.nickname, '0');
    check('운영자: 시간 범위 이상 → 거부', o.code === 1, o.out);
    o = run('ban', A.nickname);
    check('운영자: 영구정지 → API 사용 불가(ACCOUNT_BANNED)', o.code === 0 && errCode(await api('GET', '/me', { token: A.token })) === 'ACCOUNT_BANNED');
    r = await api('GET', `/requests?scope=open&pageSize=50&q=${encodeURIComponent(T('신고 R4'))}`, { token: K.token });
    check('영구정지 계정의 요청도 목록에서 제외', r.data.total === 0, r.data.total);
    o = run('unban', A.nickname);
    check('운영자: 해제 → 다시 사용 가능', o.code === 0 && (await api('GET', '/me', { token: A.token })).status === 200, o.out);
    o = run('user', 'no_such_nick_' + rnd(2));
    check('없는 닉네임 → 거부', o.code === 1, o.out);

    // ------------------------------------------------------------------ 4. 차단
    section('4. 차단 (요청으로 지정, 사용자 id 비노출)');
    const R9 = await mkReq(Q, '차단 R9');
    r = await api('POST', '/blocks', { json: { requestId: R9 } });
    check('토큰 없이 → 401', r.status === 401);
    r = await api('POST', '/blocks', { token: K.token });
    check('본문 없음 → 400', r.status === 400, r.data);
    r = await api('POST', '/blocks', { token: K.token, json: { requestId: 'x' } });
    const blkNotFound = r;
    check('requestId 이상 → 404', r.status === 404, r.data);
    r = await api('POST', '/blocks', { token: K.token, json: { userId: Q.id } });
    check('사용자 id 로는 차단할 수 없음 (requestId 가 필요 → 400)', r.status === 400, r.data);
    r = await api('POST', '/blocks', { token: Z.token, json: { requestId: R9 } });
    check('그룹 미가입자 → 403 NOT_GROUP_MEMBER', r.status === 403 && errCode(r) === 'NOT_GROUP_MEMBER', r.data);
    r = await api('POST', '/blocks', { token: Q.token, json: { requestId: R9 } });
    check('상대가 없는 내 요청으로는 차단 불가 → 409 NO_COUNTERPART (자기 자신 차단 방지)', r.status === 409 && errCode(r) === 'NO_COUNTERPART', r.data);

    const RK = await mkReq(K, '차단 RK');
    check('(차단 전) Q 는 K 의 요청이 보임', (await openIds(Q, T('차단 RK'))).includes(RK));
    r = await api('POST', '/blocks', { token: K.token, json: { requestId: R9 } });
    const blk = r.data && r.data.block;
    check('K 가 Q 의 요청으로 Q 차단 → 201 (ref, 닉네임, 시각)', r.status === 201 && r.data.created === true && /^[0-9a-f]{24}$/.test(blk.ref) && blk.nickname === Q.nickname && blk.blockedAt, r.data);
    check('응답 어디에도 상대 사용자 id 키가 없음', !/"(user)?[iI]d"/.test(JSON.stringify(r.data)), r.data);
    check('응답 키는 ref/nickname/blockedAt 뿐', Object.keys(blk).sort().join() === 'blockedAt,nickname,ref', Object.keys(blk));
    r = await api('POST', '/blocks', { token: K.token, json: { requestId: R9 } });
    check('이미 차단한 상대의 요청은 안 보이므로 같은 요청으로 다시 차단하면 404 (id 추측으로 요청 존재를 확인할 수 없게)', r.status === 404 && dump(r) === dump(blkNotFound), r.data);
    check('DB 행은 1개', Number((await pool.query('SELECT COUNT(*) AS n FROM blocks WHERE blocker_id = ?', [K.id]))[0][0].n) === 1);
    r = await api('GET', '/blocks', { token: K.token });
    check('내 차단 목록: 1명 (id 없이 ref/닉네임)', r.status === 200 && r.data.blocks.length === 1 && r.data.blocks[0].ref === blk.ref && !('userId' in r.data.blocks[0]) && !('id' in r.data.blocks[0]), r.data);
    r = await api('GET', '/blocks', { token: Q.token });
    check('차단당한 쪽 목록은 비어 있음 (차단당한 사실을 알 수 없음)', r.data.blocks.length === 0, r.data);
    r = await api('GET', '/blocks');
    check('목록: 토큰 없이 → 401', r.status === 401);

    check('차단 후: K 는 Q 의 요청이 목록에서 사라짐', !(await openIds(K, T('차단 R9'))).includes(R9));
    check('차단 후: Q 도 K 의 요청이 안 보임 (양방향)', !(await openIds(Q, T('차단 RK'))).includes(RK));
    r = await api('GET', `/requests/${RK}`, { token: Q.token });
    check('→ Q 가 K 의 요청을 직접 열어도 404', r.status === 404, r.data);
    const RK2 = await mkReq(K, '차단 RK2');
    await sleep(300);
    check('→ K 의 새 요청 알림이 Q 에게 가지 않음', !(await inbox(Q)).some((n) => n.requestId === RK2));
    const R9b = await mkReq(Q, '차단 R9b');
    await sleep(300);
    check('→ Q 의 새 요청 알림도 K 에게 가지 않음', !(await inbox(K)).some((n) => n.requestId === R9b));

    r = await api('DELETE', `/blocks/${blk.ref}`, { token: B.token });
    check('남의 ref 로 해제 시도 → 404', r.status === 404, r.data);
    r = await api('DELETE', '/blocks/zzz', { token: K.token });
    check('형식 이상 ref → 404 (남의 ref 와 같은 응답)', r.status === 404 && dump(r) === dump(await api('DELETE', `/blocks/${blk.ref}`, { token: B.token })), r.data);
    check('→ 차단은 그대로 유지', Number((await pool.query('SELECT COUNT(*) AS n FROM blocks WHERE blocker_id = ?', [K.id]))[0][0].n) === 1);

    await setSetting('block_max_per_user', 1);
    r = await api('POST', '/blocks', { token: K.token, json: { requestId: R4 } });
    check('차단 인원 제한(설정 1명) 초과 → 403 BLOCK_LIMIT', r.status === 403 && errCode(r) === 'BLOCK_LIMIT', r.data);
    await setSetting('block_max_per_user', savedSettings.block_max_per_user);

    r = await api('DELETE', `/blocks/${blk.ref}`, { token: K.token });
    check('내 차단 해제 → 200', r.status === 200 && r.data.unblocked === true, r.data);
    r = await api('DELETE', `/blocks/${blk.ref}`, { token: K.token });
    check('이미 해제한 것을 다시 → 404', r.status === 404);
    check('해제 후 다시 서로의 요청이 보임', (await openIds(K, T('차단 R9'))).includes(R9) && (await openIds(Q, T('차단 RK'))).includes(RK));

    // 진행 중인 도움이 있으면 차단 불가
    r = await api('POST', '/blocks', { token: B.token, json: { requestId: R1 } });
    check('진행 중(수락됨)인 도움이 있는 상대는 차단 불가 → 409 BLOCK_WHILE_ACTIVE', r.status === 409 && errCode(r) === 'BLOCK_WHILE_ACTIVE', r.data);
    check('→ 차단 행이 만들어지지 않음', Number((await pool.query('SELECT COUNT(*) AS n FROM blocks WHERE blocker_id = ?', [B.id]))[0][0].n) === 0);
    await api('POST', `/requests/${R1}/cancel`, { token: A.token, json: {} });
    await api('POST', `/requests/${R8}/withdraw`, { token: B.token, json: {} });
    r = await api('POST', '/blocks', { token: B.token, json: { requestId: R8 } });
    check('도움이 끝난 뒤, 포기했던 과거 도우미(B)도 그 요청으로 요청자(A) 차단 가능 → 201', r.status === 201 && r.data.block.nickname === A.nickname, r.data);
    check('차단 후 B 는 A 의 대기 요청이 안 보임', !(await openIds(B, T('신고 R4'))).includes(R4));
    check('차단 행 저장 (B→A)', Number((await pool.query('SELECT COUNT(*) AS n FROM blocks WHERE blocker_id = ? AND blocked_id = ?', [B.id, A.id]))[0][0].n) === 1);
    const firstRef = r.data.block.ref;
    r = await api('POST', '/blocks', { token: B.token, json: { requestId: R8 } });
    check('참여자 관계로 같은 차단을 반복 → 200 (멱등, 같은 ref, 행 1개)', r.status === 200 && r.data.created === false && r.data.block.ref === firstRef && Number((await pool.query('SELECT COUNT(*) AS n FROM blocks WHERE blocker_id = ?', [B.id]))[0][0].n) === 1, r.data);

    // ------------------------------------------------------------------ 5. 히든 카테고리
    section('5. 히든(히든 전용) 카테고리 — DB 보호 + 남성 관찰자 누출 점검');
    const [[hidCat]] = await pool.query('SELECT id FROM categories WHERE code = ?', [HID]);
    const [[errandCat]] = await pool.query("SELECT id FROM categories WHERE code = 'errand'");
    const [[gm]] = await pool.query('SELECT group_id FROM group_members WHERE user_id = ?', [C.id]);
    const sqlErr = async (sql, params) => {
      try { await pool.query(sql, params); return null; } catch (e) { return e; }
    };
    let e1 = await sqlErr(
      "INSERT INTO help_requests (group_id, requester_id, category_id, title, expires_at) VALUES (?, ?, ?, ?, NOW() + INTERVAL 1 HOUR)",
      [gm.group_id, K.id, hidCat.id, T('트리거 남성 요청자')]
    );
    check('★ DB: 남성이 히든 전용 카테고리 요청을 직접 INSERT 해도 거부 (트리거)', e1 && e1.errno === 1644, e1 && e1.message);
    e1 = await sqlErr(
      "INSERT INTO help_requests (group_id, requester_id, category_id, title, expires_at) VALUES (?, ?, ?, ?, NOW() + INTERVAL 1 HOUR)",
      [gm.group_id, C.id, hidCat.id, T('트리거 여성 요청자')]
    );
    check('DB: 여성은 같은 INSERT 가 허용됨', e1 === null, e1 && e1.message);
    const [[trigReq]] = await pool.query('SELECT id FROM help_requests WHERE title = ?', [T('트리거 여성 요청자')]);
    e1 = await sqlErr('UPDATE help_requests SET helper_id = ? WHERE id = ?', [K.id, trigReq.id]);
    check('★ DB: 남성을 히든 전용 요청의 도우미로 UPDATE 해도 거부', e1 && e1.errno === 1644, e1 && e1.message);
    e1 = await sqlErr('UPDATE help_requests SET helper_id = ? WHERE id = ?', [E.id, trigReq.id]);
    check('DB: 여성 도우미는 허용', e1 === null, e1 && e1.message);
    await pool.query('UPDATE help_requests SET helper_id = NULL WHERE id = ?', [trigReq.id]);
    e1 = await sqlErr('UPDATE help_requests SET category_id = ? WHERE id = ?', [errandCat.id, trigReq.id]);
    check('DB: 공개 카테고리로 바꾸는 UPDATE 는 문제없음', e1 === null, e1 && e1.message);
    e1 = await sqlErr("INSERT INTO help_requests (group_id, requester_id, helper_id, category_id, title, expires_at) VALUES (?, ?, ?, ?, ?, NOW() + INTERVAL 1 HOUR)", [gm.group_id, C.id, K.id, hidCat.id, T('트리거 남성 도우미 INSERT')]);
    check('DB: 남성 도우미를 넣은 채 INSERT 도 거부', e1 && e1.errno === 1644, e1 && e1.message);
    e1 = await sqlErr('INSERT INTO user_category_settings (user_id, category_id, notify) VALUES (?, ?, 1)', [K.id, hidCat.id]);
    check('★ DB: 남성의 히든 전용 카테고리 알림 설정 행은 만들 수 없음', e1 && e1.errno === 1644, e1 && e1.message);
    await pool.query('INSERT INTO user_category_settings (user_id, category_id, notify) VALUES (?, ?, 1)', [K.id, errandCat.id]);
    e1 = await sqlErr('UPDATE user_category_settings SET category_id = ? WHERE user_id = ? AND category_id = ?', [hidCat.id, K.id, errandCat.id]);
    check('DB: 남성의 기존 설정 행을 히든 전용 카테고리로 바꾸는 UPDATE 도 거부', e1 && e1.errno === 1644, e1 && e1.message);
    e1 = await sqlErr('INSERT INTO user_category_settings (user_id, category_id, notify) VALUES (?, ?, 0)', [C.id, hidCat.id]);
    check('DB: 여성은 설정 행 허용', e1 === null, e1 && e1.message);

    // 정상 흐름이 트리거 때문에 깨지지 않는지
    const hidLegit = await mkReq(C, '히든 정상 흐름', HID);
    r = await accept(E, hidLegit);
    check('API: 여성 도우미는 히든 요청을 정상 수락 (트리거가 정상 흐름을 막지 않음)', r.status === 200 && r.data.request.status === 'accepted', r.data);
    r = await api('POST', `/requests/${hidLegit}/withdraw`, { token: E.token, json: {} });
    check('API: 포기(상태 변경)도 정상', r.status === 200, r.data);

    // 남성 관찰자(K) 점검: 공개/히든 번갈아 등록
    const created = [];
    for (let i = 0; i < 4; i += 1) {
      created.push({ id: await mkReq(C, `감사 공개${i}`), hidden: false });
      created.push({ id: await mkReq(C, `감사 히든${i}`, HID), hidden: true });
    }
    await sleep(400);
    const hiddenIds = created.filter((c) => c.hidden).map((c) => c.id);
    const pubIds = created.filter((c) => !c.hidden).map((c) => c.id);
    check('생성 순서대로 id 가 항상 커짐 (시간순)', created.every((c, i) => i === 0 || c.id > created[i - 1].id), created.map((c) => c.id));
    check('id 는 1,2,3… 같은 연속 번호가 아님 (시간순 무작위 id)', created.every((c) => c.id > 1e12), created[0].id);
    check('연속으로 등록한 공개 요청 id 의 간격이 "사이에 몇 개 있었는지"를 드러내지 않음 (간격 == 2 가 아님)', pubIds.every((id, i) => i === 0 || id - pubIds[i - 1] !== 2));
    check('id 중복 없음', new Set(created.map((c) => c.id)).size === created.length);

    const seen = await openIds(K, T('감사'));
    check('남성 K 의 목록: 공개 4건만, 히든 0건', pubIds.every((id) => seen.includes(id)) && hiddenIds.every((id) => !seen.includes(id)) && seen.length === 4, seen);
    r = await api('GET', `/requests?scope=open&q=${encodeURIComponent(T('감사'))}`, { token: K.token });
    check('남성 K 의 검색 total 은 공개 건수와 일치 (히든이 숨은 수로도 새지 않음)', r.data.total === 4 && r.data.totalPages === 1, r.data.total);
    r = await api('GET', `/requests?scope=open&q=${encodeURIComponent(T('감사 히든'))}`, { token: K.token });
    check('히든 제목으로 검색해도 0건', r.data.total === 0 && r.data.items.length === 0, r.data);
    r = await api('GET', `/requests?scope=open&category=${HID}&q=${encodeURIComponent(T('감사'))}`, { token: K.token });
    check('히든 카테고리 필터는 없는 카테고리와 같은 400', r.status === 400 && errCode(r) === 'UNKNOWN_CATEGORY', r.data);
    const noCat = await api('GET', `/requests?scope=open&category=nope`, { token: K.token });
    check('→ 없는 카테고리 코드와 응답 본문이 동일', r.status === noCat.status && r.data.error.message.replace(HID, 'X') === noCat.data.error.message.replace('nope', 'X'), [r.data, noCat.data]);

    const ghost = 9007199254740000;
    const probes = [
      ['GET 상세', (id) => api('GET', `/requests/${id}`, { token: K.token })],
      ['수락', (id) => api('POST', `/requests/${id}/accept`, { token: K.token, json: CITY })],
      ['시작', (id) => api('POST', `/requests/${id}/start`, { token: K.token, json: {} })],
      ['포기', (id) => api('POST', `/requests/${id}/withdraw`, { token: K.token, json: {} })],
      ['취소', (id) => api('POST', `/requests/${id}/cancel`, { token: K.token, json: {} })],
      ['QR 발급', (id) => api('POST', `/requests/${id}/qr`, { token: K.token, json: CITY })],
      ['완료', (id) => api('POST', `/requests/${id}/complete`, { token: K.token, json: { token: 'a'.repeat(32), ...CITY } })],
      ['신고', (id) => api('POST', '/reports', { token: K.token, json: { requestId: id, reason: 'prank' } })],
      ['차단', (id) => api('POST', '/blocks', { token: K.token, json: { requestId: id } })],
    ];
    for (const [name, fn] of probes) {
      const hid = await fn(hiddenIds[0]);
      const none = await fn(ghost);
      check(`남성 K 의 ${name}: 히든 요청 == 없는 요청 (상태코드·본문 동일)`, hid.status === 404 && hid.status === none.status && dump(hid) === dump(none), [dump(hid), dump(none)]);
    }
    check('→ 이 시도들로 DB 에 신고/차단이 생기지 않음', Number((await pool.query('SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ?', [K.id]))[0][0].n) === 0 && Number((await pool.query('SELECT COUNT(*) AS n FROM blocks WHERE blocker_id = ?', [K.id]))[0][0].n) === 0);
    r = await api('POST', '/requests', { token: K.token, json: { category: HID, title: T('남성 히든 등록'), ...CITY } });
    const noCatCreate = await api('POST', '/requests', { token: K.token, json: { category: 'nope', title: T('없는 카테고리'), ...CITY } });
    check('남성이 히든 카테고리로 등록 → 없는 카테고리와 같은 400', r.status === 400 && errCode(r) === 'UNKNOWN_CATEGORY' && noCatCreate.status === 400, r.data);

    const notes = await inbox(K);
    const myNotes = notes.filter((n) => n.title && n.body && n.requestId);
    check('남성 K 의 알림함: 히든 요청 알림 0건', hiddenIds.every((id) => !notes.some((n) => n.requestId === id)), notes.map((n) => n.requestId));
    check('남성 K 의 알림함: 공개 요청 알림 4건은 받음', pubIds.every((id) => notes.some((n) => n.requestId === id)));
    check('알림 id 도 연속 번호가 아닌 시간순 무작위 id', notes.length > 0 && notes.every((n) => n.id > 1e12), notes.slice(0, 3).map((n) => n.id));
    const nPub = notes.filter((n) => pubIds.includes(n.requestId)).map((n) => n.id).sort((a, b) => a - b);
    check('받은 공개 알림 id 간격이 "중간에 남이 받은 알림 수"를 드러내지 않음 (간격 == 2 가 아님)', nPub.every((id, i) => i === 0 || id - nPub[i - 1] !== 2), nPub);
    check('알림 id 중복 없음', new Set(notes.map((n) => n.id)).size === notes.length);
    check('알림함 정렬: id 내림차순 == 시간 내림차순', notes.every((n, i) => i === 0 || notes[i - 1].id > n.id));

    const bodies = {};
    bodies.me = (await api('GET', '/me', { token: K.token })).data;
    bodies.categories = (await api('GET', '/categories', { token: K.token })).data;
    bodies.settings = (await api('GET', '/notifications/settings', { token: K.token })).data;
    bodies.inbox = notes;
    bodies.list = (await api('GET', `/requests?scope=open&pageSize=50&q=${encodeURIComponent(T('감사'))}`, { token: K.token })).data;
    bodies.membership = (await api('GET', '/membership', { token: K.token })).data;
    bodies.premium = (await api('GET', '/premium', { token: K.token })).data;
    bodies.points = (await api('GET', '/points', { token: K.token })).data;
    bodies.blocks = (await api('GET', '/blocks', { token: K.token })).data;
    bodies.detail = (await api('GET', `/requests/${pubIds[0]}`, { token: K.token })).data;
    const leaks = hasWord(bodies, [HID, HIDN, 'female', 'required_gender', 'gender', '"F"']);
    check('★ 남성 K 의 모든 응답(내정보/카테고리/설정/알림함/목록/상세/등급/프리미엄/포인트/차단)에 히든·성별 단서 문자열 없음', leaks.length === 0, leaks);
    check('카테고리 목록은 공개 카테고리만', bodies.categories.categories.length === 5 && bodies.categories.categories.every((c) => c.code !== HID), bodies.categories);
    r = await api('GET', '/categories', { token: C.token });
    check('(대조) 여성 C 의 카테고리 목록에는 히든 포함', r.data.categories.some((c) => c.code === HID) && r.data.categories.length === 6);
    r = await api('GET', `/requests?scope=open&q=${encodeURIComponent(T('감사'))}&pageSize=50`, { token: E.token });
    check('(대조) 여성 E 는 C 의 공개 4 + 히든 4 = 8건을 봄', r.data.total === 8, r.data.total);

    r = await api('GET', `/requests/${hiddenIds[0]}`, { token: E.token });
    check('(대조) 여성 E 는 히든 요청 상세를 정상 조회', r.status === 200, r.data);

    ok = true;
  } finally {
    if (users.length) {
      await pool.query('DELETE FROM reports WHERE reporter_id IN (?) OR target_user_id IN (?)', [users, users]);
      await pool.query('DELETE FROM premium_orders WHERE user_id IN (?)', [users]);
      await pool.query('DELETE FROM point_ledger WHERE user_id IN (?)', [users]);
      await pool.query('DELETE FROM help_requests WHERE requester_id IN (?) OR helper_id IN (?)', [users, users]);
      await pool.query('DELETE FROM users WHERE id IN (?)', [users]);
    }
    for (const [k, v] of Object.entries(savedSettings)) {
      if (v !== null) await pool.query('UPDATE app_settings SET setting_value = ? WHERE setting_key = ?', [v, k]);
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
