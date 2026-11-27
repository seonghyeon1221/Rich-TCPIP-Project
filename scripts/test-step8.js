'use strict';
/**
 * 계정 복구 테스트 — 서버가 실행 중이어야 합니다 (npm start). npm run test:step8
 * 앱 재설치/기기 변경 시 본인인증으로 같은 계정에 다시 로그인(POST /auth/recover). 테스트 데이터는 마지막에 삭제합니다.
 */
const crypto = require('crypto');
const { pool, closePool } = require('../src/db');
const PW = 'Test1234pw';
const CONSENTS = (() => { const V = require('../src/legal/documents').VERSION; return { terms: V, privacy: V, location: V, age14: true, marketing: false }; })(); // 약관 동의(현재 버전) // 테스트 계정 공통 비밀번호
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
let pass = 0, fail = 0;
const ck = (n, c, d) => { if (c) { pass++; console.log('  ✅ ' + n); } else { fail++; console.log('  ❌ ' + n + (d ? '  → ' + JSON.stringify(d) : '')); } };
const rnd = (n) => crypto.randomBytes(n).toString('hex');
async function api(m, p, { json, token } = {}) {
  const h = {}; if (json !== undefined) h['Content-Type'] = 'application/json'; if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + p, { method: m, headers: h, body: json !== undefined ? JSON.stringify(json) : undefined });
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, data: d };
}
(async () => {
  const ids = [];
  try {
    const u = { name: 'Tester', birth: '20050315', gender: 'F', phone: '010' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0') };
    const nick = 'rc' + rnd(3), dev1 = 'dev-' + rnd(12), dev2 = 'dev-' + rnd(12);
    const v1 = await api('POST', '/auth/verify-identity', { json: u });
    const reg = await api('POST', '/auth/register', { json: { verificationToken: v1.data.verificationToken, nickname: nick, password: PW, consents: CONSENTS, deviceUuid: dev1 } });
    ids.push(reg.data.user.id);
    await api('POST', '/groups/join', { token: reg.data.accessToken, json: { name: 'Test Group' } });
    await pool.query("INSERT INTO point_ledger (user_id, delta, reason) VALUES (?, 77, 'adjust')", [reg.data.user.id]);

    console.log('\n■ 앱 재설치 시나리오 (새 deviceUuid, 리프레시 토큰 없음)');
    const v2 = await api('POST', '/auth/verify-identity', { json: { ...u, gender: 'M' } });
    ck('verify-identity: alreadyRegistered true', v2.data.alreadyRegistered === true, v2.data);
    const re = await api('POST', '/auth/register', { json: { verificationToken: v2.data.verificationToken, nickname: 'x' + rnd(3), password: PW, consents: CONSENTS, deviceUuid: dev2 } });
    ck('register 는 409 ALREADY_REGISTERED (기존 동작 유지)', re.status === 409 && re.data.error.code === 'ALREADY_REGISTERED', re.data);
    const rc = await api('POST', '/auth/recover', { json: { verificationToken: v2.data.verificationToken, password: PW, deviceUuid: dev2 } });
    ck('recover 200 + accessToken/refreshToken/user/network', rc.status === 200 && rc.data.accessToken && rc.data.refreshToken && rc.data.user.nickname === nick && rc.data.network && rc.data.network.state, rc.data);
    ck('network.state member (이미 그룹 멤버)', rc.data.network.state === 'member', rc.data.network);
    const me = (await api('GET', '/me', { token: rc.data.accessToken })).data;
    ck('같은 계정: 닉네임/포인트 77', me.nickname === nick && me.points === 77, me);
    const old = await api('GET', '/me', { token: reg.data.accessToken });
    ck('다른 기기의 로그인은 유지된다 (한 계정 최대 기기 수 안에서)', old.status === 200, old.data);
    const oldLogin = await api('POST', '/auth/login', { json: { deviceUuid: dev1, refreshToken: reg.data.refreshToken } });
    ck('이전 기기 자동 로그인도 계속 가능', oldLogin.status === 200, oldLogin.data);
    const lg = await api('POST', '/auth/login', { json: { deviceUuid: dev2, refreshToken: rc.data.refreshToken } });
    ck('새 기기 자동 로그인 OK', lg.status === 200, lg.data);
    const [[g]] = await pool.query('SELECT gender FROM users WHERE id = ?', [ids[0]]);
    ck('DB 성별 F 유지 (M 으로 보내도 안 바뀜)', g.gender === 'F', g);

    console.log('\n■ 같은 기기에서 다시 복구 / 예외');
    const v3 = await api('POST', '/auth/verify-identity', { json: u });
    const rc2 = await api('POST', '/auth/recover', { json: { verificationToken: v3.data.verificationToken, password: PW, deviceUuid: dev2 } });
    ck('같은 기기 재복구 OK (토큰 교체)', rc2.status === 200 && rc2.data.refreshToken !== lg.data.refreshToken, rc2.status);
    const [[cnt]] = await pool.query('SELECT COUNT(*) n FROM devices WHERE user_id = ?', [ids[0]]);
    ck('기기 행은 2개(이전+현재)로 유지', Number(cnt.n) === 2, cnt);
    const un = { name: 'Nobody', birth: '19990101', phone: '010' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), gender: 'M' };
    const vu = await api('POST', '/auth/verify-identity', { json: un });
    const nr = await api('POST', '/auth/recover', { json: { verificationToken: vu.data.verificationToken, password: PW, deviceUuid: 'dev-' + rnd(12) } });
    ck('가입 안 한 사람 → 404 NOT_REGISTERED', nr.status === 404 && nr.data.error.code === 'NOT_REGISTERED', nr.data);
    const bad = await api('POST', '/auth/recover', { json: { verificationToken: 'x'.repeat(30), password: PW, deviceUuid: dev2 } });
    ck('가짜 인증 토큰 → 401 INVALID_VERIFICATION', bad.status === 401 && bad.data.error.code === 'INVALID_VERIFICATION', bad.data);
    await pool.query("UPDATE users SET status='banned' WHERE id = ?", [ids[0]]);
    const bn = await api('POST', '/auth/recover', { json: { verificationToken: v3.data.verificationToken, password: PW, deviceUuid: 'dev-' + rnd(12) } });
    ck('영구 정지 계정은 복구 불가 (403 ACCOUNT_BANNED)', bn.status === 403 && bn.data.error.code === 'ACCOUNT_BANNED', bn.data);
  } catch (e) { fail++; console.log('  ❌ 예외: ' + e.stack); }
  finally {
    if (ids.length) {
      await pool.query('DELETE FROM point_ledger WHERE user_id IN (?)', [ids]);
      await pool.query('DELETE FROM users WHERE id IN (?)', [ids]);
    }
    await closePool();
    console.log(`\n결과: ${pass} 통과 / ${fail} 실패`); process.exit(fail ? 1 : 0);
  }
})();
