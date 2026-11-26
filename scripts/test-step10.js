'use strict';
/**
 * 비밀번호 로그인 테스트 — 서버가 실행 중이어야 합니다 (npm start). npm run test:step10
 * 가입 시 비밀번호 저장(해시), 로그인 시 검증, 연속 실패 잠금, 도입 전 가입자의 최초 설정. 테스트 데이터는 마지막에 삭제합니다.
 */
const crypto = require('crypto');
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { pool, closePool } = require('../src/db');
const CONSENTS = (() => { const V = require('../src/legal/documents').VERSION; return { terms: V, privacy: V, location: V, age14: true, marketing: false }; })();
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const MAX_FAILS = Number(process.env.LOGIN_MAX_FAILS);
let pass = 0, fail = 0;
const ck = (n, c, d) => { if (c) { pass++; console.log('  ✅ ' + n); } else { fail++; console.log('  ❌ ' + n + (d ? '  → ' + JSON.stringify(d) : '')); } };
const rnd = (n) => crypto.randomBytes(n).toString('hex');
async function api(m, p, { json, token } = {}) {
  const h = {}; if (json !== undefined) h['Content-Type'] = 'application/json'; if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + p, { method: m, headers: h, body: json !== undefined ? JSON.stringify(json) : undefined });
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, data: d };
}
const phoneOf = () => '010' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
const code = (r) => r.data && r.data.error && r.data.error.code;

(async () => {
  const ids = [];
  try {
    if (!MAX_FAILS) throw new Error('.env 의 LOGIN_MAX_FAILS 가 필요합니다.');
    const PW = 'Pass1234word';
    const u = { name: 'Tester', birth: '20050315', gender: 'F', phone: phoneOf() };
    const dev = () => 'dev-' + rnd(12);
    const verify = async () => (await api('POST', '/auth/verify-identity', { json: u })).data;

    console.log('\n■ 가입: 비밀번호 규칙');
    let v = await verify();
    ck('신규는 alreadyRegistered=false, passwordSet 없음', v.alreadyRegistered === false && v.passwordSet === undefined, v);
    const reg = (pw, nick) => api('POST', '/auth/register', { json: { verificationToken: v.verificationToken, nickname: nick || 'pw' + rnd(3), consents: CONSENTS, deviceUuid: dev(), ...(pw === undefined ? {} : { password: pw }) } });
    let r = await reg(undefined);
    ck('비밀번호 없이 가입 → 400', r.status === 400 && code(r) === 'VALIDATION', r.data);
    r = await reg('abc12');
    ck('8자 미만 → 400', r.status === 400 && code(r) === 'VALIDATION', r.data);
    r = await reg('onlyletters');
    ck('숫자 없음 → 400', r.status === 400 && code(r) === 'VALIDATION', r.data);
    r = await reg('12345678');
    ck('영문 없음 → 400', r.status === 400 && code(r) === 'VALIDATION', r.data);
    r = await reg('a1'.repeat(40));
    ck('64자 초과 → 400', r.status === 400 && code(r) === 'VALIDATION', r.data);
    r = await reg({ x: 1 });
    ck('문자열이 아닌 값 → 400', r.status === 400 && code(r) === 'VALIDATION', r.data);
    r = await reg(PW);
    ck('정상 가입 → 201', r.status === 201, r.data);
    const userId = r.data.user.id; ids.push(userId);

    console.log('\n■ 저장 방식');
    const [[row]] = await pool.query('SELECT password_hash FROM users WHERE id = ?', [userId]);
    ck('DB 에 평문이 아니라 scrypt 해시로 저장', row.password_hash.startsWith('scrypt$') && !row.password_hash.includes(PW), row.password_hash.slice(0, 12));
    const j = JSON.stringify((await api('GET', '/me', { token: r.data.accessToken })).data);
    ck('/me 응답에 비밀번호/해시 없음', !j.includes('scrypt') && !j.toLowerCase().includes('password'), j.slice(0, 80));

    console.log('\n■ 로그인 (recover): 비밀번호 검증');
    v = await verify();
    ck('기존 가입자: alreadyRegistered=true, passwordSet=true', v.alreadyRegistered === true && v.passwordSet === true, v);
    // 로그인 호출은 분당 횟수 제한이 있다. 앞선 테스트와 겹쳐 제한에 걸리면 창이 지나길 기다렸다가 한 번 다시 시도한다.
    const recDev = dev(); // 같은 기기에서 반복 로그인 (기기는 계정당 최대 대수 제한이 있다)
    const rec = async (pw) => {
      const call = () => api('POST', '/auth/recover', { json: { verificationToken: v.verificationToken, deviceUuid: recDev, ...(pw === undefined ? {} : { password: pw }) } });
      let res = await call();
      if (res.status === 429 && code(res) === 'RATE_LIMITED') {
        console.log('  (호출 제한에 걸려 65초 기다립니다)');
        await new Promise((r) => setTimeout(r, 65_000));
        res = await call();
      }
      return res;
    };
    r = await rec(undefined);
    ck('비밀번호 없이 로그인 → 400', r.status === 400, r.data);
    r = await rec('Wrong1234pass');
    ck('틀린 비밀번호 → 401 WRONG_PASSWORD', r.status === 401 && code(r) === 'WRONG_PASSWORD', r.data);
    ck('응답에 토큰이 없다', !r.data.accessToken && !r.data.refreshToken, r.data);
    r = await rec(PW.toUpperCase());
    ck('대소문자가 다르면 실패', r.status === 401, r.data);
    r = await rec(PW + ' ');
    ck('끝에 공백이 붙어도 실패 (공백을 자르지 않음)', r.status === 401, r.data);
    r = await rec(PW);
    ck('맞는 비밀번호 → 200 + 토큰', r.status === 200 && !!r.data.accessToken && !!r.data.refreshToken, r.data);
    const [[c0]] = await pool.query('SELECT login_fail_count AS n FROM users WHERE id = ?', [userId]);
    ck('성공하면 실패 횟수 0', Number(c0.n) === 0, c0);

    console.log('\n■ 연속 실패 잠금 (LOGIN_MAX_FAILS=' + MAX_FAILS + ')');
    v = await verify();
    for (let i = 0; i < MAX_FAILS - 1; i++) {
      r = await rec('Wrong1234pass');
      if (r.status !== 401) break;
    }
    ck(`${MAX_FAILS - 1}번 틀려도 아직 잠기지 않음`, r.status === 401 && code(r) === 'WRONG_PASSWORD', r.data);
    r = await rec('Wrong1234pass');
    ck(`${MAX_FAILS}번째 실패 → 401 (이 시점에 잠금)`, r.status === 401 && code(r) === 'WRONG_PASSWORD', r.data);
    r = await rec(PW);
    ck('잠긴 동안은 맞는 비밀번호도 거부 → 429 LOGIN_LOCKED', r.status === 429 && code(r) === 'LOGIN_LOCKED', r.data);
    await pool.query('UPDATE users SET login_locked_until = NOW() - INTERVAL 1 MINUTE WHERE id = ?', [userId]);
    r = await rec(PW);
    ck('잠금 시간이 지나면 맞는 비밀번호로 다시 로그인', r.status === 200, r.data);
    const [[c1]] = await pool.query('SELECT login_fail_count AS n FROM users WHERE id = ?', [userId]);
    ck('잠금 해제 후 실패 횟수 0', Number(c1.n) === 0, c1);

    console.log('\n■ 비밀번호 도입 전 가입자 (password_hash 없음)');
    await pool.query('UPDATE users SET password_hash = NULL WHERE id = ?', [userId]);
    v = await verify();
    ck('passwordSet=false 로 알려 준다', v.alreadyRegistered === true && v.passwordSet === false, v);
    r = await rec('short1');
    ck('최초 설정은 비밀번호 규칙을 검사 → 400', r.status === 400, r.data);
    const [[c2]] = await pool.query('SELECT password_hash FROM users WHERE id = ?', [userId]);
    ck('규칙에 맞지 않으면 저장되지 않음', c2.password_hash === null, c2);
    r = await rec('NewPass5678');
    ck('규칙에 맞는 비밀번호로 로그인 → 200 (이 값이 처음 비밀번호가 됨)', r.status === 200, r.data);
    v = await verify();
    r = await rec(PW);
    ck('이전 비밀번호는 더 이상 안 됨', r.status === 401, r.data);
    r = await rec('NewPass5678');
    ck('새로 정한 비밀번호로 로그인', r.status === 200, r.data);

    console.log('\n■ 해시 함수');
    const { hashPassword, verifyPassword } = require('../src/utils/password');
    const h1 = await hashPassword('Abcdef12'), h2 = await hashPassword('Abcdef12');
    ck('같은 비밀번호도 salt 때문에 해시가 매번 다름', h1 !== h2);
    ck('둘 다 검증 통과', (await verifyPassword('Abcdef12', h1)) && (await verifyPassword('Abcdef12', h2)));
    ck('깨진 형식의 저장값은 false', (await verifyPassword('x', 'garbage')) === false && (await verifyPassword('x', null)) === false);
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
