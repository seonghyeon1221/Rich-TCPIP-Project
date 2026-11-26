'use strict';
/**
 * 3단계 자동 테스트 — 서버가 실행 중이어야 합니다 (다른 터미널에서 npm start)
 *   npm run test:step3
 *   npm run test:step3 -- --ratelimit   (마지막에 요청 등록 레이트 리밋 검사. 이후 1분간 요청 등록이 제한됩니다)
 * 테스트가 만든 사용자/요청/그룹은 마지막에 삭제합니다 (기존 데이터는 건드리지 않음).
 * 모든 제목에 이번 실행 고유 태그를 붙여 검색하므로 기존 데이터와 섞이지 않습니다.
 */
const crypto = require('crypto');
const { pool, closePool } = require('../src/db');
const { resolveNetwork } = require('../src/utils/network');
const { canTransition, STATES } = require('../src/services/requestStateMachine');
const { expireOverdue } = require('../src/services/requests');

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const HID = process.env.HIDDEN_CATEGORY_CODE; // .env 에서 읽음 (코드에 값을 두지 않는다)
const HIDN = process.env.HIDDEN_CATEGORY_NAME;
if (!HID || !HIDN || process.env.HIDDEN_CATEGORY_GENDER !== 'F') { console.error('테스트는 .env 의 HIDDEN_CATEGORY_CODE/NAME 과 HIDDEN_CATEGORY_GENDER=F 를 가정합니다.'); process.exit(1); }
const PW = 'Test1234pw';
const CONSENTS = (() => { const V = require('../src/legal/documents').VERSION; return { terms: V, privacy: V, location: V, age14: true, marketing: false }; })(); // 약관 동의(현재 버전) // 테스트 계정 공통 비밀번호
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const WITH_RATELIMIT = process.argv.includes('--ratelimit');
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

// 429(레이트 리밋)가 나면 Retry-After 만큼 기다렸다가 한 번 다시 보낸다 (연속 실행해도 테스트가 흔들리지 않게)
async function api(method, path, { json, token, noRetry } = {}) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const headers = {};
    if (json !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(BASE + path, { method, headers, body: json !== undefined ? JSON.stringify(json) : undefined });
    let data = null;
    try { data = await res.json(); } catch { /* 본문 없음 */ }
    if (res.status === 429 && !noRetry && attempt === 0) {
      await sleep((Number(res.headers.get('retry-after')) || 5) * 1000 + 300);
      continue;
    }
    return { status: res.status, data };
  }
  return null;
}

const rnd = (n) => crypto.randomBytes(n).toString('hex');
const errCode = (r) => r.data && r.data.error && r.data.error.code;
const errMsg = (r) => r.data && r.data.error && r.data.error.message;
const dump = (r) => JSON.stringify(r.data);

async function signup(gender, label) {
  const u = {
    name: 'Tester',
    birth: '20050315',
    phone: '010' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'),
    gender,
    nickname: label + rnd(3),
    deviceUuid: 'dev-' + rnd(12),
  };
  const v = await api('POST', '/auth/verify-identity', { json: u });
  const r = await api('POST', '/auth/register', { json: { verificationToken: v.data.verificationToken, nickname: u.nickname, password: PW, consents: CONSENTS, deviceUuid: u.deviceUuid } });
  if (r.status !== 201) throw new Error(`가입 실패(${label}): ${dump(r)}`);
  return { id: r.data.user.id, token: r.data.accessToken, nickname: u.nickname };
}

// 위치: 서울시청 근처 (같은 위도에서 경도 0.0564° ≈ 4.97km)
const CITY = { lat: 37.5665, lng: 126.978 };
const EAST5K = { lat: 37.5665, lng: 127.0344 };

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
    // A(여), C(여), B(남) 는 그룹 가입 / D(남) 는 가입하지 않음
    const A = await signup('F', 'A'); users.push(A.id);
    const C = await signup('F', 'C'); users.push(C.id);
    const B = await signup('M', 'B'); users.push(B.id);
    const D = await signup('M', 'D'); users.push(D.id);
    // 5단계에서 생긴 "하루 요청 등록 한도"에 걸리지 않도록 테스트 사용자는 프리미엄(무제한)으로 둔다 (한도 자체는 test:step5 에서 검사)
    await pool.query('UPDATE users SET premium_until = NOW() + INTERVAL 1 DAY WHERE id IN (?)', [users]);
    for (const u of [A, C, B]) {
      const j = await api('POST', '/groups/join', { token: u.token, json: { name: 'Test Group' } });
      if (j.status !== 201 && j.status !== 200) throw new Error(`그룹 가입 실패: ${dump(j)}`);
    }

    section('1. 인증 / 그룹 멤버십');
    let r = await api('GET', '/requests');
    check('토큰 없이 → 401', r.status === 401, r.data);
    r = await api('GET', '/requests', { token: D.token });
    check('그룹 미가입자 → 403 NOT_GROUP_MEMBER (+가입 안내)', r.status === 403 && errCode(r) === 'NOT_GROUP_MEMBER' && r.data.error.network && r.data.error.network.state === 'join_available', r.data);
    r = await api('GET', '/categories', { token: D.token });
    check('그룹 미가입자는 카테고리도 403', r.status === 403, r.data);
    r = await api('POST', '/requests', { token: D.token, json: { category: 'errand', title: T('x'), lat: CITY.lat, lng: CITY.lng } });
    check('그룹 미가입자는 요청 등록 불가 → 403', r.status === 403, r.data);

    section('2. 카테고리 (히든 카테고리는 남성에게 흔적도 없음)');
    r = await api('GET', '/categories', { token: B.token });
    const bCats = r.data.categories.map((c) => c.code);
    check('남성: 공개 카테고리 목록', r.status === 200 && bCats.includes('errand') && bCats.includes('study') && bCats.length >= 5, r.data);
    check('남성 응답에 히든 카테고리 없음', !dump(r).includes(HID) && !dump(r).includes(HIDN), r.data);
    r = await api('GET', '/categories', { token: A.token });
    check('여성: 히든 카테고리 포함', r.status === 200 && r.data.categories.some((c) => c.code === HID), r.data);
    check('여성 응답에도 성별 정보 필드는 없음', !dump(r).toLowerCase().includes('required_gender') && !dump(r).toLowerCase().includes('gender'));

    section('3. 요청 등록 검증');
    const good = { category: 'errand', title: T('심부름 A1'), description: '편의점', lat: CITY.lat, lng: CITY.lng };
    const bad = [
      ['제목 1자', { ...good, title: 'a' }],
      ['제목 없음', { ...good, title: undefined }],
      ['위도 범위 밖', { ...good, lat: 91 }],
      ['경도 문자열', { ...good, lng: 'abc' }],
      ['위치 없음', { ...good, lat: undefined, lng: undefined }],
      ['마감 5분(최소 10분)', { ...good, expiresInMinutes: 5 }],
      ['마감 소수', { ...good, expiresInMinutes: 30.5 }],
      ['설명 1001자', { ...good, description: 'x'.repeat(1001) }],
      ['카테고리 형식 이상', { ...good, category: 'ERRAND; DROP' }],
    ];
    for (const [name, json] of bad) {
      r = await api('POST', '/requests', { token: A.token, json });
      check(`${name} → 400`, r.status === 400, r.data);
    }
    r = await api('POST', '/requests', { token: A.token });
    check('본문 없음 → 400', r.status === 400, r.data);

    section('4. 요청 등록 / 서버가 정하는 값');
    r = await api('POST', '/requests', { token: A.token, json: { ...good, rewardPoints: 99999, status: 'completed', helperId: B.id, requesterId: B.id } });
    check('A1 등록 → 201 waiting', r.status === 201 && r.data.request.status === 'waiting', r.data);
    const a1 = r.data.request;
    check('보상 포인트는 서버 기본값 100 (클라이언트 값 무시)', a1.rewardPoints === 100, a1);
    check('요청자는 토큰의 사용자, 도우미 없음', a1.requester.id === A.id && a1.helper === null && a1.isMine === true, a1);
    check('시각에 시간대 오프셋 포함', /T\d\d:\d\d:\d\d[+-]\d\d:\d\d$/.test(a1.createdAt) && /[+-]\d\d:\d\d$/.test(a1.expiresAt), a1);
    check('마감 기본 약 120분 뒤', Math.abs((Date.parse(a1.expiresAt) - Date.parse(a1.createdAt)) / 60000 - 120) < 2, a1);
    r = await api('POST', '/requests', { token: A.token, json: { category: HID, title: T('히든 전용 A2'), lat: CITY.lat, lng: 126.98 } });
    check('A(여성) 히든 카테고리 등록 → 201', r.status === 201 && r.data.request.category.code === HID, r.data);
    const a2 = r.data.request;
    r = await api('POST', '/requests', { token: A.token, json: { category: 'study', title: T('스터디 100%_x A3'), description: '도서관', lat: 37.5755, lng: CITY.lng } });
    const a3 = r.data.request;
    r = await api('POST', '/requests', { token: C.token, json: { category: 'errand', title: T('심부름 C1'), lat: EAST5K.lat, lng: EAST5K.lng } });
    const c1 = r.data.request;
    r = await api('POST', '/requests', { token: C.token, json: { category: HID, title: T('히든 전용 C2'), lat: CITY.lat, lng: CITY.lng } });
    const c2 = r.data.request;
    r = await api('POST', '/requests', { token: B.token, json: { category: 'errand', title: T('심부름 B1'), lat: 37.57, lng: CITY.lng } });
    const b1 = r.data.request;
    check('A3/C1/C2/B1 등록 성공', [a3, c1, c2, b1].every((x) => x && x.id > 0), [a3, c1, c2, b1]);
    const [[lg]] = await pool.query('SELECT COUNT(*) AS n FROM help_logs WHERE request_id IN (?)', [[a1.id, a2.id, a3.id, c1.id, c2.id, b1.id]]);
    check('등록마다 help_logs 기록', Number(lg.n) === 6, lg);

    section('5. 히든 카테고리: 남성이 존재를 알 수 없음');
    r = await api('POST', '/requests', { token: B.token, json: { category: HID, title: T('남자가 시도'), lat: CITY.lat, lng: CITY.lng } });
    const hiddenRes = r;
    r = await api('POST', '/requests', { token: B.token, json: { category: 'zzzzz', title: T('없는 카테고리'), lat: CITY.lat, lng: CITY.lng } });
    check('남성이 히든 카테고리 등록 시도 → 400 UNKNOWN_CATEGORY', hiddenRes.status === 400 && errCode(hiddenRes) === 'UNKNOWN_CATEGORY', hiddenRes.data);
    check('없는 카테고리와 응답이 (코드명만 빼고) 완전히 동일', r.status === hiddenRes.status && errMsg(r).replace('zzzzz', 'X') === errMsg(hiddenRes).replace(HID, 'X'), [errMsg(r), errMsg(hiddenRes)]);
    const hq = await api('GET', `/requests?category=${HID}`, { token: B.token });
    const uq = await api('GET', '/requests?category=zzzzz', { token: B.token });
    check('남성이 히든 카테고리로 검색 → 없는 카테고리와 동일한 400', hq.status === 400 && uq.status === 400 && errCode(hq) === errCode(uq) && errMsg(hq).replace(HID, 'X') === errMsg(uq).replace('zzzzz', 'X'), [hq.data, uq.data]);
    for (const [name, path, method] of [
      ['상세', `/requests/${a2.id}`, 'GET'],
      ['수락', `/requests/${a2.id}/accept`, 'POST'],
      ['시작', `/requests/${a2.id}/start`, 'POST'],
      ['포기', `/requests/${a2.id}/withdraw`, 'POST'],
      ['취소', `/requests/${a2.id}/cancel`, 'POST'],
    ]) {
      const json = name === '수락' ? { lat: CITY.lat, lng: CITY.lng } : method === 'POST' ? {} : undefined;
      const x = await api(method, path, { token: B.token, json });
      const y = await api(method, `/requests/99999999999${path.replace(`/requests/${a2.id}`, '')}`, { token: B.token, json });
      check(`남성이 히든 요청 ${name} → 없는 요청과 동일한 404`, x.status === 404 && y.status === 404 && dump(x) === dump(y), [x.data, y.data]);
    }
    const bl = await api('GET', `/requests?q=${encodeURIComponent(tag)}&pageSize=50`, { token: B.token });
    check('남성 목록 전체에 히든 요청 제목/건수 흔적 없음', !dump(bl).includes(HIDN) && !dump(bl).includes(HID), bl.data);
    const [[st]] = await pool.query("SELECT status FROM help_requests WHERE id = ?", [a2.id]);
    check('남성의 시도로 히든 요청 상태 변하지 않음', st.status === 'waiting', st);

    section('6. 목록 / 가시성 / 페이지');
    const q = encodeURIComponent(tag);
    const titles = (x) => x.data.items.map((i) => i.title.replace(tag + ' ', ''));
    r = await api('GET', `/requests?q=${q}`, { token: B.token });
    check('B(남) 열린 요청: 히든·내 것 제외 3건', r.status === 200 && r.data.total === 3 && titles(r).sort().join('|') === ['스터디 100%_x A3', '심부름 A1', '심부름 C1'].sort().join('|'), titles(r));
    check('최신순 정렬 (C1, A3, A1)', titles(r).join('|') === '심부름 C1|스터디 100%_x A3|심부름 A1', titles(r));
    r = await api('GET', `/requests?q=${q}`, { token: C.token });
    check('C(여) 열린 요청: 히든 포함 4건(A1,A2,A3,B1)', r.status === 200 && r.data.total === 4, titles(r));
    r = await api('GET', `/requests?q=${q}`, { token: A.token });
    check('A(여) 열린 요청: C1,C2,B1 3건 (내 것 제외)', r.status === 200 && r.data.total === 3, titles(r));
    r = await api('GET', `/requests?q=${q}&pageSize=2&page=1`, { token: B.token });
    const p1 = r.data;
    r = await api('GET', `/requests?q=${q}&pageSize=2&page=2`, { token: B.token });
    check('페이지 나누기: 3건을 2+1 로, total/totalPages 일치', p1.items.length === 2 && p1.totalPages === 2 && r.data.items.length === 1 && r.data.total === 3 && !p1.items.some((i) => i.id === r.data.items[0].id), [p1.totalPages, r.data]);
    r = await api('GET', `/requests?q=${q}&pageSize=2&page=9`, { token: B.token });
    check('범위 밖 페이지 → 빈 목록(200)', r.status === 200 && r.data.items.length === 0 && r.data.total === 3, r.data);
    r = await api('GET', `/requests?q=${q}&category=study`, { token: B.token });
    check('카테고리 검색(study) → A3 만', r.status === 200 && r.data.total === 1 && r.data.items[0].id === a3.id, r.data);
    r = await api('GET', `/requests?q=${q}&category=errand,study`, { token: B.token });
    check('여러 카테고리 검색 → 3건', r.status === 200 && r.data.total === 3, r.data);
    r = await api('GET', `/requests?q=${q}&category=${HID}`, { token: C.token });
    check('여성은 히든 카테고리 검색 가능 → A2 만', r.status === 200 && r.data.total === 1 && r.data.items[0].id === a2.id, r.data);
    r = await api('GET', `/requests?q=${encodeURIComponent(tag + ' 스터디 100%')}`, { token: B.token });
    check('LIKE: 검색어의 % 는 글자 그대로 (A3 만)', r.status === 200 && r.data.total === 1 && r.data.items[0].id === a3.id, titles(r));
    r = await api('GET', `/requests?q=${encodeURIComponent(tag + ' 스터디 1_0')}`, { token: B.token });
    check('LIKE: 검색어의 _ 는 와일드카드 아님 → 0건', r.status === 200 && r.data.total === 0, r.data);
    r = await api('GET', `/requests?q=${encodeURIComponent(tag + '%')}`, { token: B.token });
    check('LIKE: "%" 로 전체 조회 불가 → 0건', r.status === 200 && r.data.total === 0, r.data);
    r = await api('GET', `/requests?q=${encodeURIComponent('도서관')}&category=study`, { token: B.token });
    check('설명 내용으로도 검색됨', r.status === 200 && r.data.items.some((i) => i.id === a3.id), r.data);

    section('7. 거리 정렬 / 반경');
    const loc = `lat=${CITY.lat}&lng=${CITY.lng}`;
    r = await api('GET', `/requests?q=${q}&${loc}&sort=distance`, { token: C.token });
    check('가까운 순: A1, A2, B1, A3', r.status === 200 && titles(r).join('|') === '심부름 A1|히든 전용 A2|심부름 B1|스터디 100%_x A3', titles(r));
    check('거리는 비참여자에게 100m 단위로만', r.data.items.every((i) => i.distanceM % 100 === 0), r.data.items.map((i) => i.distanceM));
    check('거리 값 대략 맞음 (0 / ~200 / ~400 / ~1000m)', r.data.items[0].distanceM === 0 && r.data.items[1].distanceM === 200 && r.data.items[2].distanceM === 400 && r.data.items[3].distanceM === 1000, r.data.items.map((i) => i.distanceM));
    r = await api('GET', `/requests?q=${q}&${loc}&sort=distance&radiusKm=0.5`, { token: C.token });
    check('반경 0.5km → A1, A2, B1 3건', r.status === 200 && r.data.total === 3, titles(r));
    r = await api('GET', `/requests?q=${q}&${loc}&sort=distance&radiusKm=0.5`, { token: B.token });
    check('같은 반경, 남성은 히든 제외 → A1 만', r.status === 200 && r.data.total === 1 && r.data.items[0].id === a1.id, titles(r));
    r = await api('GET', `/requests?q=${q}&sort=distance`, { token: B.token });
    check('좌표 없이 거리순 → 400', r.status === 400, r.data);
    r = await api('GET', `/requests?q=${q}&lat=37.5`, { token: B.token });
    check('lat 만 보내면 → 400', r.status === 400, r.data);
    r = await api('GET', `/requests?q=${q}&radiusKm=1`, { token: B.token });
    check('좌표 없이 반경 → 400', r.status === 400, r.data);

    section('8. 쿼리 검증');
    for (const [name, p] of [
      ['scope 이상', '?scope=foo'], ['status 이상', '?scope=requested&status=foo'], ['sort 이상', '?sort=foo'],
      ['pageSize 51', '?pageSize=51'], ['page 0', '?page=0'], ['반경 0', `?${loc}&radiusKm=0`],
      ['q 중복 파라미터', '?q=a&q=b'], ['q 객체 파라미터', '?q[x]=1'], ['q 51자', `?q=${'a'.repeat(51)}`],
      ['위도 범위 밖', '?lat=95&lng=10'], ['카테고리 형식 이상', '?category=a;b'],
    ]) {
      r = await api('GET', `/requests${p}`, { token: B.token });
      check(`${name} → 400`, r.status === 400, r.data);
    }
    r = await api('GET', '/requests/abc', { token: B.token });
    check('id 가 숫자가 아님 → 404', r.status === 404, r.data);
    r = await api('GET', '/requests/0', { token: B.token });
    check('id 0 → 404', r.status === 404, r.data);

    section('9. 상세 / 개인정보 보호');
    r = await api('GET', `/requests/${a1.id}`, { token: B.token });
    const dB = r.data.request;
    check('다른 사람은 정확한 위치/도우미/수락시각 못 봄', r.status === 200 && dB.location === undefined && dB.helper === undefined && dB.acceptedAt === undefined && dB.minCompleteAt === undefined, dB);
    check('응답 어디에도 성별/좌표 원문 없음', !dump(r).toLowerCase().includes('gender') && !dump(r).includes('37.5665'), r.data);
    r = await api('GET', `/requests/${a1.id}?${loc}`, { token: B.token });
    check('상세 + 내 위치 → 거리(100m 단위)', r.data.request.distanceM === 0, r.data);
    r = await api('GET', `/requests/${a1.id}`, { token: A.token });
    check('요청자 본인은 위치 확인 가능', r.data.request.location && r.data.request.location.lat === CITY.lat && r.data.request.isMine === true, r.data);

    section('10. 차단 관계 (양방향)');
    await pool.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES (?, ?)', [B.id, A.id]);
    r = await api('GET', `/requests?q=${q}`, { token: B.token });
    check('B 가 A 를 차단 → B 목록에서 A 요청 사라짐 (C1 만)', r.data.total === 1 && r.data.items[0].id === c1.id, titles(r));
    r = await api('GET', `/requests/${a1.id}`, { token: B.token });
    check('차단한 사람 요청 상세 → 404', r.status === 404, r.data);
    r = await api('POST', `/requests/${a1.id}/accept`, { token: B.token, json: { lat: CITY.lat, lng: CITY.lng } });
    check('차단한 사람 요청 수락 → 404', r.status === 404, r.data);
    r = await api('GET', `/requests?q=${q}`, { token: A.token });
    check('A 목록에서도 B 요청 사라짐 (차단당한 쪽도 동일)', r.data.total === 2 && !r.data.items.some((i) => i.id === b1.id), titles(r));
    await pool.query('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', [B.id, A.id]);
    await pool.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES (?, ?)', [A.id, B.id]);
    r = await api('GET', `/requests?q=${q}`, { token: B.token });
    check('반대 방향(A 가 B 차단)도 B 에게 A 요청 안 보임', r.data.total === 1, titles(r));
    await pool.query('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', [A.id, B.id]);
    r = await api('GET', `/requests?q=${q}`, { token: B.token });
    check('차단 해제 → 다시 3건', r.data.total === 3, titles(r));

    section('11. 수락 / 최소 완료 시간');
    r = await api('POST', `/requests/${a1.id}/accept`, { token: A.token, json: { lat: CITY.lat, lng: CITY.lng } });
    check('자기 요청 수락 → 400 CANNOT_ACCEPT_OWN', r.status === 400 && errCode(r) === 'CANNOT_ACCEPT_OWN', r.data);
    r = await api('POST', `/requests/${a1.id}/accept`, { token: B.token, json: {} });
    check('수락에 위치 없음 → 400', r.status === 400, r.data);
    r = await api('POST', `/requests/${a1.id}/accept`, { token: B.token, json: { lat: 'x', lng: 1 } });
    check('수락 위치 형식 이상 → 400', r.status === 400, r.data);
    r = await api('POST', `/requests/${a1.id}/accept`, { token: B.token, json: EAST5K });
    check('B 가 약 5km 떨어진 곳에서 수락 → 200 accepted', r.status === 200 && r.data.request.status === 'accepted' && r.data.request.helper.id === B.id, r.data);
    const [[mc]] = await pool.query('SELECT TIMESTAMPDIFF(MINUTE, accepted_at, min_complete_at) AS m FROM help_requests WHERE id = ?', [a1.id]);
    check('최소 완료 시간 ≈ 걷기 74.6분 + 여유 3분 (76~80분)', Number(mc.m) >= 76 && Number(mc.m) <= 80, mc);
    check('수락 응답에 도우미/완료 가능 시각 (참여자)', r.data.request.minCompleteAt && r.data.request.acceptedAt, r.data);
    r = await api('GET', `/requests/${a1.id}`, { token: C.token });
    check('수락 뒤 제3자(C) 상세: 도우미·위치 숨김', r.status === 200 && r.data.request.helper === undefined && r.data.request.location === undefined && r.data.request.status === 'accepted', r.data);
    r = await api('GET', `/requests?q=${q}`, { token: C.token });
    check('수락된 요청은 열린 목록에서 사라짐', !r.data.items.some((i) => i.id === a1.id), titles(r));
    r = await api('POST', `/requests/${a1.id}/accept`, { token: C.token, json: { lat: CITY.lat, lng: CITY.lng } });
    check('이미 수락된 요청 수락 → 409 REQUEST_UNAVAILABLE', r.status === 409 && errCode(r) === 'REQUEST_UNAVAILABLE', r.data);
    r = await api('GET', `/requests?scope=helping&q=${q}`, { token: B.token });
    check('scope=helping: B 가 돕는 요청 1건 (위치 보임)', r.data.total === 1 && r.data.items[0].id === a1.id && r.data.items[0].location, r.data);
    r = await api('GET', `/requests?scope=requested&q=${q}`, { token: A.token });
    check('scope=requested: A 가 올린 3건(히든 포함)', r.data.total === 3, titles(r));
    r = await api('GET', `/requests?scope=requested&status=accepted&q=${q}`, { token: A.token });
    check('scope=requested + status=accepted → A1', r.data.total === 1 && r.data.items[0].id === a1.id, titles(r));
    r = await api('GET', `/requests?scope=requested&q=${q}`, { token: B.token });
    check('남성의 requested 에는 히든 요청 없음 (B1 만)', r.data.total === 1 && r.data.items[0].id === b1.id, titles(r));

    section('12. 동시 수락 경쟁 (정확히 한 명만 성공)');
    r = await api('POST', '/requests', { token: A.token, json: { category: 'carry', title: T('경쟁 요청'), lat: CITY.lat, lng: CITY.lng } });
    const race = r.data.request;
    const jobs = [];
    for (let i = 0; i < 6; i += 1) jobs.push(api('POST', `/requests/${race.id}/accept`, { token: B.token, json: EAST5K }));
    for (let i = 0; i < 6; i += 1) jobs.push(api('POST', `/requests/${race.id}/accept`, { token: C.token, json: EAST5K }));
    const results = await Promise.all(jobs);
    const wins = results.filter((x) => x.status === 200).length;
    const conflicts = results.filter((x) => x.status === 409 && errCode(x) === 'REQUEST_UNAVAILABLE').length;
    check('12번 동시 수락 → 성공 1, 나머지 11 모두 409', wins === 1 && conflicts === 11, results.map((x) => x.status));
    const [[rc]] = await pool.query("SELECT COUNT(*) AS n FROM help_logs WHERE request_id = ? AND to_status = 'accepted'", [race.id]);
    check('수락 기록(help_logs)도 정확히 1건', Number(rc.n) === 1, rc);

    section('13. 시작 / 포기 / 취소 (역할·상태 검사)');
    r = await api('POST', `/requests/${a1.id}/start`, { token: C.token, json: {} });
    check('도우미가 아닌 사람이 시작 → 403', r.status === 403 && errCode(r) === 'FORBIDDEN', r.data);
    r = await api('POST', `/requests/${a1.id}/start`, { token: A.token, json: {} });
    check('요청자가 시작 → 403', r.status === 403, r.data);
    r = await api('POST', `/requests/${a1.id}/withdraw`, { token: A.token, json: {} });
    check('요청자가 포기 → 403', r.status === 403, r.data);
    r = await api('POST', `/requests/${a1.id}/cancel`, { token: B.token, json: {} });
    check('도우미가 취소 → 403 (취소는 요청자만)', r.status === 403, r.data);
    r = await api('POST', `/requests/${c1.id}/withdraw`, { token: B.token, json: {} });
    check('대기 중(도우미 없음) 요청 포기 → 403', r.status === 403, r.data);
    r = await api('POST', `/requests/${a1.id}/start`, { token: B.token, json: {} });
    check('요청자가 수락을 확인하기 전에는 시작 불가 → 409 NOT_CONFIRMED', r.status === 409 && errCode(r) === 'NOT_CONFIRMED', r.data);
    await api('POST', `/requests/${a1.id}/confirm`, { token: A.token, json: {} });
    r = await api('POST', `/requests/${a1.id}/start`, { token: B.token, json: {} });
    check('도우미 시작 → 200 in_progress', r.status === 200 && r.data.request.status === 'in_progress', r.data);
    r = await api('POST', `/requests/${a1.id}/start`, { token: B.token, json: {} });
    check('이미 진행 중인 요청 시작 → 409 INVALID_STATE', r.status === 409 && errCode(r) === 'INVALID_STATE', r.data);
    r = await api('POST', `/requests/${a1.id}/complete`, { token: B.token, json: {} });
    check('완료는 일회용 토큰이 있어야 함(5단계 QR/NFC) → 본문 없이는 400', r.status === 400, r.data);
    r = await api('POST', `/requests/${a1.id}/withdraw`, { token: B.token, json: {} });
    const wd = r.data && r.data.request;
    check('도우미 포기 → 200 waiting, 도우미/완료시각 초기화', r.status === 200 && wd.status === 'waiting' && wd.helper === undefined, r.data);
    const [[wr]] = await pool.query('SELECT helper_id, accepted_at, min_complete_at, expires_at > NOW() + INTERVAL 29 MINUTE AS ext FROM help_requests WHERE id = ?', [a1.id]);
    check('DB 에서도 helper/accepted_at/min_complete_at NULL, 마감 30분 이상 보장', wr.helper_id === null && wr.accepted_at === null && wr.min_complete_at === null && Number(wr.ext) === 1, wr);
    r = await api('GET', `/requests?q=${q}`, { token: C.token });
    check('포기한 요청은 다시 열린 목록에 등장', r.data.items.some((i) => i.id === a1.id), titles(r));
    r = await api('POST', `/requests/${a1.id}/accept`, { token: C.token, json: { lat: CITY.lat, lng: CITY.lng } });
    check('다른 사람(C) 재수락 → 200 (같은 장소라 최소시간 짧음)', r.status === 200 && r.data.request.helper.id === C.id, r.data);
    const [[mc2]] = await pool.query('SELECT TIMESTAMPDIFF(MINUTE, accepted_at, min_complete_at) AS m FROM help_requests WHERE id = ?', [a1.id]);
    check('같은 위치에서 수락하면 최소 시간은 여유시간 3분', Number(mc2.m) >= 2 && Number(mc2.m) <= 3, mc2);
    r = await api('POST', `/requests/${a1.id}/cancel`, { token: A.token, json: {} });
    check('요청자 취소 → 200 cancelled', r.status === 200 && r.data.request.status === 'cancelled', r.data);
    r = await api('POST', `/requests/${a1.id}/cancel`, { token: A.token, json: {} });
    check('이미 취소된 요청 취소 → 409', r.status === 409 && errCode(r) === 'INVALID_STATE', r.data);
    r = await api('POST', `/requests/${a1.id}/accept`, { token: B.token, json: EAST5K });
    check('취소된 요청 수락 → 409', r.status === 409, r.data);
    const [logs] = await pool.query('SELECT to_status FROM help_logs WHERE request_id = ? ORDER BY id', [a1.id]);
    check('help_logs 순서: waiting→accepted→in_progress→waiting→accepted→cancelled', logs.map((l) => l.to_status).join('>') === 'waiting>accepted>in_progress>waiting>accepted>cancelled', logs);

    section('14. 마감(만료)');
    r = await api('POST', '/requests', { token: A.token, json: { category: 'etc', title: T('곧 만료'), lat: CITY.lat, lng: CITY.lng, expiresInMinutes: 10 } });
    const ex = r.data.request;
    await pool.query('UPDATE help_requests SET expires_at = NOW() - INTERVAL 1 MINUTE WHERE id = ?', [ex.id]);
    r = await api('GET', `/requests?q=${q}`, { token: B.token });
    check('마감 시각이 지난 요청은 (정리 전이라도) 목록에서 제외', !r.data.items.some((i) => i.id === ex.id), titles(r));
    r = await api('POST', `/requests/${ex.id}/accept`, { token: B.token, json: EAST5K });
    check('마감된 요청 수락 → 409', r.status === 409 && errCode(r) === 'REQUEST_UNAVAILABLE', r.data);
    await expireOverdue();
    const [[es]] = await pool.query('SELECT status FROM help_requests WHERE id = ?', [ex.id]);
    check('정리 작업이 expired 로 변경', es.status === 'expired', es);
    const [el] = await pool.query("SELECT COUNT(*) AS n FROM help_logs WHERE request_id = ? AND from_status = 'waiting' AND to_status = 'expired'", [ex.id]);
    check('만료 기록 1건', Number(el[0].n) === 1, el);
    await expireOverdue();
    const [el2] = await pool.query("SELECT COUNT(*) AS n FROM help_logs WHERE request_id = ? AND to_status = 'expired'", [ex.id]);
    check('정리를 다시 실행해도 중복 기록 없음', Number(el2[0].n) === 1, el2);
    r = await api('POST', `/requests/${ex.id}/cancel`, { token: A.token, json: {} });
    check('만료된 요청 취소 → 409', r.status === 409, r.data);
    r = await api('GET', `/requests?scope=requested&status=expired&q=${q}`, { token: A.token });
    check('scope=requested&status=expired 로 확인 가능', r.data.total === 1 && r.data.items[0].id === ex.id, r.data);

    section('15. 상태머신 표 (6x6 = 36 조합)');
    const allowed = new Set(['waiting>accepted', 'waiting>cancelled', 'waiting>expired', 'accepted>in_progress', 'accepted>waiting', 'accepted>cancelled', 'in_progress>completed', 'in_progress>waiting', 'in_progress>cancelled']);
    let bad36 = [];
    for (const f of STATES) for (const t of STATES) if (canTransition(f, t) !== allowed.has(`${f}>${t}`)) bad36.push(`${f}>${t}`);
    check('허용 9개만 통과, 나머지 27개 거부 (완료/취소/만료는 종료 상태)', STATES.length === 6 && bad36.length === 0, bad36);

    if (WITH_RATELIMIT) {
      section('16. 요청 등록 레이트 리밋');
      let limited = null;
      for (let i = 0; i < 200 && !limited; i += 1) {
        const x = await api('POST', '/requests', { token: A.token, json: {}, noRetry: true });
        if (x.status === 429) limited = x;
      }
      check('과도한 등록 → 429 RATE_LIMITED', limited && errCode(limited) === 'RATE_LIMITED', limited && limited.data);
    }
    ok = true;
  } finally {
    // 정리: 요청(help_logs 는 cascade) → 차단 → 사용자 → (테스트가 만든) 빈 그룹
    if (users.length) {
      // 6단계 이후: 포인트/광고/환전 기록은 users 에 FK 만 있고 cascade 가 없어서 먼저 지운다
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
