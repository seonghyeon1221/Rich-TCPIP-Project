'use strict';
/**
 * 2단계 자동 테스트 — 서버가 실행 중이어야 합니다 (다른 터미널에서 npm start)
 *   npm run test:step2
 *   npm run test:step2 -- --ratelimit   (마지막에 레이트 리밋 검사. 이후 1분간 /auth 요청이 제한됩니다)
 * 테스트가 만든 사용자/그룹은 마지막에 삭제합니다 (기존 데이터는 건드리지 않음).
 */
const crypto = require('crypto');
const { pool, closePool } = require('../src/db');
const { resolveNetwork } = require('../src/utils/network');
const { getNetworkState } = require('../src/services/groups');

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

async function api(method, path, { json, token } = {}) {
  const headers = {};
  if (json !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, { method, headers, body: json !== undefined ? JSON.stringify(json) : undefined });
  let data = null;
  try { data = await res.json(); } catch { /* 본문 없음 */ }
  return { status: res.status, data };
}

const rnd = (n) => crypto.randomBytes(n).toString('hex');
function makeUser(gender) {
  return {
    name: 'Tester',
    birth: '20050315',
    phone: '010' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'),
    gender,
    nickname: 'T' + rnd(4),
    deviceUuid: 'dev-' + rnd(12),
  };
}
const decodeJwt = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8'));
const errCode = (r) => r.data && r.data.error && r.data.error.code;

async function main() {
  // 서버 연결 확인
  try {
    const h = await api('GET', '/health');
    if (h.status !== 200) throw new Error(`status ${h.status}`);
  } catch (e) {
    console.error(`서버에 연결할 수 없습니다 (${BASE}): ${e.message}\n→ 다른 터미널에서 npm start 를 먼저 실행하세요.`);
    process.exit(2);
  }

  const lo = resolveNetwork('127.0.0.1'); // 테스트는 loopback 에서 보내므로 이 네트워크의 그룹이 대상
  const [pre] = await pool.query('SELECT id FROM local_groups WHERE network_hash = ?', [lo.hash]);
  const preExisting = pre.length > 0;
  let baseMembers = 0;
  if (preExisting) {
    const [[c]] = await pool.query('SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?', [pre[0].id]);
    baseMembers = Number(c.n);
  }

  const A = makeUser('F');
  const B = makeUser('M');
  let aTokens;
  let bTokens;

  section('1. 본인인증 (모의) 입력 검증');
  let r = await api('POST', '/auth/verify-identity', { json: { ...A, birth: '20051340' } });
  check('존재하지 않는 생년월일 → 400', r.status === 400 && errCode(r) === 'VALIDATION', r.data);
  r = await api('POST', '/auth/verify-identity', { json: { ...A, gender: 'X' } });
  check('성별 값 이상 → 400', r.status === 400, r.data);
  r = await api('POST', '/auth/verify-identity', { json: { ...A, phone: '12345' } });
  check('전화번호 형식 이상 → 400', r.status === 400, r.data);
  r = await api('POST', '/auth/verify-identity', {});
  check('본문 없음 → 400', r.status === 400, r.data);
  r = await api('POST', '/auth/verify-identity', { json: { ...A } });
  check('정상 인증 → 200 + 토큰, 미가입', r.status === 200 && r.data.verificationToken && r.data.alreadyRegistered === false, r.data);
  const vTokenA = r.data.verificationToken;

  section('2. 회원가입');
  r = await api('POST', '/auth/register', { json: { verificationToken: 'x'.repeat(40), nickname: A.nickname, password: PW, consents: CONSENTS, deviceUuid: A.deviceUuid } });
  check('위조 본인인증 토큰 → 401', r.status === 401 && errCode(r) === 'INVALID_VERIFICATION', r.data);
  r = await api('POST', '/auth/register', { json: { verificationToken: vTokenA, nickname: 'a', password: PW, consents: CONSENTS, deviceUuid: A.deviceUuid } });
  check('닉네임 형식 이상 → 400', r.status === 400, r.data);
  r = await api('POST', '/auth/register', { json: { verificationToken: vTokenA, nickname: A.nickname, password: PW, consents: CONSENTS, deviceUuid: 'short' } });
  check('deviceUuid 형식 이상 → 400', r.status === 400, r.data);
  r = await api('POST', '/auth/register', { json: { verificationToken: vTokenA, nickname: A.nickname, password: PW, consents: CONSENTS, deviceUuid: A.deviceUuid } });
  check('A 가입 → 201 + 토큰', r.status === 201 && r.data.accessToken && r.data.refreshToken, r.data);
  aTokens = r.data;
  const aId = aTokens.user.id;

  r = await api('GET', '/me', { token: vTokenA });
  check('본인인증 토큰으로 API 호출 불가(용도 분리) → 401', r.status === 401, r.data);

  section('3. 중복/성별 불변');
  r = await api('POST', '/auth/verify-identity', { json: { ...A, gender: 'M' } }); // 같은 사람이 성별을 바꿔 재인증
  check('같은 사람 재인증 → 이미 가입됨 표시', r.status === 200 && r.data.alreadyRegistered === true, r.data);
  check('재인증 토큰의 성별은 저장된 값(F) 유지', decodeJwt(r.data.verificationToken).g === 'F');
  const rr = await api('POST', '/auth/register', { json: { verificationToken: r.data.verificationToken, nickname: 'Z' + rnd(4), password: PW, consents: CONSENTS, deviceUuid: 'dev-' + rnd(12) } });
  check('중복 가입 시도 → 409 ALREADY_REGISTERED', rr.status === 409 && errCode(rr) === 'ALREADY_REGISTERED', rr.data);

  const vB = await api('POST', '/auth/verify-identity', { json: { ...B } });
  r = await api('POST', '/auth/register', { json: { verificationToken: vB.data.verificationToken, nickname: A.nickname, password: PW, consents: CONSENTS, deviceUuid: B.deviceUuid } });
  check('닉네임 중복 → 409 NICKNAME_TAKEN', r.status === 409 && errCode(r) === 'NICKNAME_TAKEN', r.data);
  r = await api('POST', '/auth/register', { json: { verificationToken: vB.data.verificationToken, nickname: B.nickname, password: PW, consents: CONSENTS, deviceUuid: B.deviceUuid } });
  check('B 가입 → 201 (롤백 후 같은 인증 토큰 재사용 가능)', r.status === 201, r.data);
  bTokens = r.data;
  const bId = bTokens.user.id;

  await pool.query("UPDATE users SET gender = 'M' WHERE id = ?", [aId]); // 앱 계정으로 직접 변경 시도
  const [[g]] = await pool.query('SELECT gender FROM users WHERE id = ?', [aId]);
  check('DB 에서 성별 UPDATE 해도 변경되지 않음(트리거)', g.gender === 'F', g);

  section('4. 인증/내 정보');
  r = await api('GET', '/me');
  check('토큰 없이 /me → 401', r.status === 401 && errCode(r) === 'UNAUTHORIZED', r.data);
  r = await api('GET', '/me', { token: 'abc.def.ghi' });
  check('이상한 토큰 → 401', r.status === 401, r.data);
  r = await api('GET', '/me', { token: aTokens.accessToken });
  check('/me → 200, 브론즈, 프리미엄 아님', r.status === 200 && r.data.tier.code === 'bronze' && r.data.premium.active === false && r.data.emoji === null, r.data);
  check('/me 응답에 성별 정보 없음', !JSON.stringify(r.data).toLowerCase().includes('gender'));
  check('이름은 마스킹되어 표시', /^T\*+r$/.test(r.data.maskedName), r.data.maskedName);

  section('5. 그룹 (같은 로컬 네트워크)');
  r = await api('POST', '/groups/check');
  check('토큰 없이 그룹 조회 → 401', r.status === 401, r.data);
  r = await api('POST', '/groups/check', { token: aTokens.accessToken });
  const firstState = preExisting ? 'join_available' : 'no_group';
  check(`A 첫 접속 → ${firstState}`, r.status === 200 && r.data.state === firstState, r.data);
  check('가입 여부를 묻는 문구 포함', typeof r.data.prompt === 'string' && r.data.prompt.includes('가입'));
  r = await api('POST', '/groups/join', { json: { name: '!!' }, token: aTokens.accessToken });
  check('A 그룹 가입 → 201 (name 은 무시, 이름은 서버가 자동 생성)', r.status === 201 && r.data.joined === true && r.data.created === !preExisting && r.data.group.name !== '!!' && r.data.group.name.length >= 2, r.data);
  check('멤버 수 반영', r.data.group.memberCount === baseMembers + 1, r.data);
  r = await api('POST', '/groups/join', { token: aTokens.accessToken });
  check('A 재가입 시도 → 200 (중복 없음)', r.status === 200 && r.data.joined === false && r.data.group.memberCount === baseMembers + 1, r.data);
  r = await api('POST', '/groups/check', { token: bTokens.accessToken });
  check('B 는 → 그룹은 있으나 미가입(join_available)', r.status === 200 && r.data.state === 'join_available', r.data);
  check('미가입자에게 그룹 id 는 노출하지 않음', r.data.group && !('id' in r.data.group), r.data);
  r = await api('POST', '/groups/join', { token: bTokens.accessToken });
  check('B 가입 → 201, 멤버 수 +1', r.status === 201 && r.data.group.memberCount === baseMembers + 2, r.data);
  r = await api('POST', '/groups/check', { token: aTokens.accessToken });
  check('A → member', r.status === 200 && r.data.state === 'member' && r.data.group.id > 0, r.data);
  r = await api('GET', '/me', { token: aTokens.accessToken });
  check('/me 의 groups 에 가입 그룹 포함', r.data.groups.length === 1, r.data);

  section('6. 자동 로그인 (리프레시 토큰 교체)');
  r = await api('POST', '/auth/login', { json: { deviceUuid: A.deviceUuid, refreshToken: 'short' } });
  check('형식 이상 → 400', r.status === 400, r.data);
  r = await api('POST', '/auth/login', { json: { deviceUuid: A.deviceUuid, refreshToken: aTokens.refreshToken } });
  check('같은 네트워크 재접속 → 200, 바로 member', r.status === 200 && r.data.network.state === 'member', r.data);
  check('리프레시 토큰이 새 값으로 교체됨', r.data.refreshToken && r.data.refreshToken !== aTokens.refreshToken);
  const oldRefreshA = aTokens.refreshToken;
  aTokens = { ...aTokens, ...r.data };
  r = await api('GET', '/me', { token: aTokens.accessToken });
  check('새 액세스 토큰으로 /me → 200', r.status === 200, r.data);
  r = await api('POST', '/auth/login', { json: { deviceUuid: A.deviceUuid, refreshToken: oldRefreshA } });
  check('이미 쓴 리프레시 토큰 재사용 → 401', r.status === 401 && errCode(r) === 'INVALID_REFRESH', r.data);
  r = await api('POST', '/auth/login', { json: { deviceUuid: 'dev-' + rnd(12), refreshToken: aTokens.refreshToken } });
  check('다른 기기 uuid 로 토큰 사용 → 401', r.status === 401, r.data);
  r = await api('POST', '/auth/login', { json: { deviceUuid: A.deviceUuid, refreshToken: aTokens.refreshToken } });
  check('연속 자동 로그인 → 200', r.status === 200, r.data);
  aTokens = { ...aTokens, ...r.data };

  section('7. 네트워크 판별 (서버 측, iOS/Android 공통)');
  const fake = {
    en0: [{ family: 'IPv4', cidr: '192.168.0.5/24', mac: 'aa:bb:cc:dd:ee:ff' }],
    bridge0: [{ family: 'IPv4', cidr: '192.168.0.1/25', mac: '11:22:33:44:55:66' }],
    en1: [{ family: 'IPv4', cidr: '10.20.0.9/16', mac: '77:88:99:aa:bb:cc' }],
    lo0: [{ family: 'IPv4', cidr: '127.0.0.1/8', mac: '00:00:00:00:00:00' }],
    en2: [{ family: 'IPv6', cidr: 'fe80::1/64', mac: 'de:ad:be:ef:00:01' }],
  };
  let n = resolveNetwork('192.168.0.200', fake);
  check('192.168.0.200 → en0 192.168.0.0/24', n && n.iface === 'en0' && n.subnet === '192.168.0.0/24' && n.bssid === 'AA:BB:CC:DD:EE:FF', n);
  n = resolveNetwork('192.168.0.42', fake);
  check('겹치는 네트워크는 더 구체적인(/25) 쪽 선택', n && n.iface === 'bridge0' && n.subnet === '192.168.0.0/25', n);
  const n2 = resolveNetwork('::ffff:192.168.0.200', fake);
  check('IPv4-mapped IPv6 주소도 동일하게 판별', n2 && n2.hash === resolveNetwork('192.168.0.200', fake).hash);
  n = resolveNetwork('10.20.77.3', fake);
  check('10.20.x.x → en1 10.20.0.0/16', n && n.subnet === '10.20.0.0/16', n);
  check('서버와 다른 네트워크(8.8.8.8) → null', resolveNetwork('8.8.8.8', fake) === null);
  check('같은 대역의 다른 서브넷(192.168.1.9) → null', resolveNetwork('192.168.1.9', fake) === null);
  check('IPv6 / 이상한 값 → null', resolveNetwork('2001:db8::1', fake) === null && resolveNetwork('garbage', fake) === null && resolveNetwork(undefined, fake) === null);
  check('::1 → loopback 으로 판별', (resolveNetwork('::1', fake) || {}).iface === 'lo0');
  check('서로 다른 네트워크는 그룹 키가 다름', resolveNetwork('10.20.77.3', fake).hash !== resolveNetwork('192.168.0.200', fake).hash);
  const other = await getNetworkState(pool, aId, { hash: '0'.repeat(64) });
  check('처음 보는 다른 네트워크 → no_group (가입 질문)', other.state === 'no_group', other);

  section('8. 만료/로그아웃/정지/차단');
  await pool.query('UPDATE devices SET last_seen_at = NOW() - INTERVAL 40 DAY WHERE device_uuid = ?', [B.deviceUuid]);
  r = await api('POST', '/auth/login', { json: { deviceUuid: B.deviceUuid, refreshToken: bTokens.refreshToken } });
  check('30일 넘게 미접속 → 401 REFRESH_EXPIRED', r.status === 401 && errCode(r) === 'REFRESH_EXPIRED', r.data);

  await pool.query("UPDATE users SET status = 'suspended', suspended_until = NOW() + INTERVAL 1 HOUR WHERE id = ?", [bId]);
  r = await api('GET', '/me', { token: bTokens.accessToken });
  check('정지 중 → 403 ACCOUNT_SUSPENDED (+해제 시각)', r.status === 403 && errCode(r) === 'ACCOUNT_SUSPENDED' && r.data.error.until, r.data);
  await pool.query('UPDATE users SET suspended_until = NOW() - INTERVAL 1 MINUTE WHERE id = ?', [bId]);
  r = await api('GET', '/me', { token: bTokens.accessToken });
  check('정지 기간이 끝나면 자동 해제 → 200', r.status === 200, r.data);
  await pool.query("UPDATE users SET status = 'banned' WHERE id = ?", [bId]);
  r = await api('GET', '/me', { token: bTokens.accessToken });
  check('영구 차단 → 403 ACCOUNT_BANNED', r.status === 403 && errCode(r) === 'ACCOUNT_BANNED', r.data);
  await pool.query('UPDATE devices SET last_seen_at = NOW() WHERE device_uuid = ?', [B.deviceUuid]);
  r = await api('POST', '/auth/login', { json: { deviceUuid: B.deviceUuid, refreshToken: bTokens.refreshToken } });
  check('차단 계정은 자동 로그인도 거부 → 403', r.status === 403 && errCode(r) === 'ACCOUNT_BANNED', r.data);

  r = await api('POST', '/auth/logout', { token: aTokens.accessToken });
  check('A 로그아웃 → 200', r.status === 200 && r.data.ok === true, r.data);
  r = await api('GET', '/me', { token: aTokens.accessToken });
  check('로그아웃 직후 기존 액세스 토큰 즉시 무효 → 401', r.status === 401 && errCode(r) === 'SESSION_REVOKED', r.data);
  r = await api('POST', '/auth/login', { json: { deviceUuid: A.deviceUuid, refreshToken: aTokens.refreshToken } });
  check('로그아웃된 기기의 자동 로그인 → 401', r.status === 401 && errCode(r) === 'INVALID_REFRESH', r.data);

  section('9. 기타');
  r = await api('GET', '/nope');
  check('없는 경로 → 404 표준 에러', r.status === 404 && errCode(r) === 'NOT_FOUND', r.data);
  const [[cnt]] = await pool.query('SELECT COUNT(*) AS n FROM users WHERE identity_hash IS NULL OR real_name = ""');
  check('DB 에 빈 사용자 데이터 없음', Number(cnt.n) === 0);

  if (WITH_RATELIMIT) {
    section('10. 레이트 리밋 (/auth)');
    let limited = null;
    for (let i = 0; i < 200 && !limited; i += 1) {
      const x = await api('POST', '/auth/verify-identity', { json: {} });
      if (x.status === 429) limited = x;
    }
    check('과도한 요청 → 429 RATE_LIMITED', limited && errCode(limited) === 'RATE_LIMITED', limited && limited.data);
  }

  // 정리: 테스트 사용자 삭제(기기/멤버십은 cascade), 테스트가 만든 빈 그룹 삭제
  await pool.query('DELETE FROM users WHERE id IN (?, ?)', [aId, bId]);
  if (!preExisting) {
    await pool.query(
      'DELETE FROM local_groups WHERE network_hash = ? AND NOT EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = local_groups.id)',
      [lo.hash]
    );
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
