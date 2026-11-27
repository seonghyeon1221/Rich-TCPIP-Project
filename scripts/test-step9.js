'use strict';
/**
 * 그룹 이름 자동 생성 테스트 — 서버가 실행 중이어야 합니다 (npm start). npm run test:step9
 * 그룹 이름은 위치를 쓰지 않는 일반 이름(Wi-Fi 그룹 XXXX)입니다. 테스트 데이터는 마지막에 삭제합니다.
 */
const crypto = require('crypto');
const { pool, closePool } = require('../src/db');
const naming = require('../src/services/groupNaming');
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
    console.log('\n■ 이름 검증');
    ck('isBlocked: 띄어쓰기 우회도 차단', naming.isBlocked('시 발 모임') === true);
    ck('isValidName: 정상 이름', naming.isValidName('Wi-Fi 그룹 A1B2') === true);
    ck('isValidName: 차단어 거부', naming.isValidName('씨발 모임') === false && naming.isValidName('Fuck room') === false);

    console.log('\n■ generateGroupName (위치를 쓰지 않는 일반 이름)');
    const g1 = await naming.generateGroupName({ hash: 'abcdef012345' });
    ck('네트워크 식별값 앞 4자리로 이름', g1.name === 'Wi-Fi 그룹 ABCD' && naming.isValidName(g1.name), g1);
    const g2 = await naming.generateGroupName({ hash: 'abcdef012345', isTaken: async (n) => n === g1.name });
    ck('이미 있는 이름이면 번호를 붙임', g2.name === 'Wi-Fi 그룹 ABCD 2', g2);
    const g3 = await naming.generateGroupName({});
    ck('식별값이 없어도 허용 형식', naming.isValidName(g3.name), g3);
    let n = 0; const takenAll = async () => (n++ < 20);
    const g4 = await naming.generateGroupName({ hash: '00aa', isTaken: takenAll });
    ck('이름이 계속 겹치면 번호를 붙여 유일하게', naming.isValidName(g4.name) && /\d$/.test(g4.name), g4);
    let called = false;
    const realFetch = global.fetch;
    global.fetch = async (...a) => { called = true; return realFetch(...a); };
    await naming.generateGroupName({ hash: 'a1b2c3', lat: 37.5, lng: 127.0 });
    global.fetch = realFetch;
    ck('외부(지도/AI) 호출 없음 — 위치를 밖으로 보내지 않음', called === false);

    console.log('\n■ API: POST /groups/join (이름 자동 생성)');
    const mk = async () => {
      const u = { name: 'Tester', birth: '20050315', gender: 'F', phone: '010' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0') };
      const v = await api('POST', '/auth/verify-identity', { json: u });
      const r = await api('POST', '/auth/register', { json: { verificationToken: v.data.verificationToken, nickname: 'gn' + rnd(3), password: PW, consents: CONSENTS, deviceUuid: 'dev-' + rnd(12) } });
      ids.push(r.data.user.id);
      return r.data.accessToken;
    };
    const t1 = await mk();
    const [[net]] = await pool.query('SELECT 1 x'); // DB 연결 확인
    const chk = await api('POST', '/groups/check', { token: t1 });
    // 기존 그룹이 있으면(개발 DB) 이름 생성 경로가 안 타므로, 새 그룹이 만들어지는 상황만 검증
    const had = chk.data.state !== 'no_group';
    const before = had ? null : true;
    const j = await api('POST', '/groups/join', { token: t1, json: { name: '내가 정한 이름', lat: 37.5001, lng: 127.0361 } });
    ck('join 성공(201/200)', j.status === 201 || j.status === 200, j);
    ck('보낸 name 은 무시됨', j.data.group.name !== '내가 정한 이름', j.data.group);
    ck('이름이 허용 형식', naming.isValidName(j.data.group.name), j.data.group);
    if (!had) ck('새 그룹은 created=true', j.data.created === true, j.data);
    const old = await api('POST', '/groups/join', { token: t1, json: { lat: 999, lng: 0 } });
    ck('예전 앱이 보내는 좌표는 무시 (가입 상태 그대로 200)', old.status === 200 && old.data.group.name === j.data.group.name, old);
    const again = await api('POST', '/groups/join', { token: t1, json: {} });
    ck('이미 가입 → 200, 이름 불변', again.status === 200 && again.data.group.name === j.data.group.name, again.data);
    const t2 = await mk();
    const j2 = await api('POST', '/groups/join', { token: t2 });
    ck('두 번째 사용자: 같은 그룹/같은 이름', j2.data.group.id === j.data.group.id && j2.data.group.name === j.data.group.name, j2.data);

    console.log('\n■ 내가 정한 그룹 이름 (나에게만 보임)');
    const base = j.data.group.name;
    ck('기본 응답: defaultName=name, customName=null', j.data.group.defaultName === base && j.data.group.customName === null, j.data.group);
    const a1 = await api('PUT', '/groups/alias', { token: t1, json: { name: '  우리   기숙사  ' } });
    ck('이름 변경 200 + 공백 정리', a1.status === 200 && a1.data.group.name === '우리 기숙사' && a1.data.group.customName === '우리 기숙사' && a1.data.group.defaultName === base, a1);
    const c1 = await api('POST', '/groups/check', { token: t1 });
    ck('나: /groups/check 에 내 이름', c1.data.group.name === '우리 기숙사', c1.data);
    const m1 = await api('GET', '/me', { token: t1 });
    ck('나: /me 의 groups 에 내 이름', m1.data.groups[0].name === '우리 기숙사' && m1.data.groups[0].defaultName === base, m1.data.groups);
    const c2 = await api('POST', '/groups/check', { token: t2 });
    ck('다른 멤버: 여전히 기본 이름, 내 이름 노출 없음', c2.data.group.name === base && c2.data.group.customName === null && !JSON.stringify(c2.data).includes('우리 기숙사'), c2.data);
    const m2 = await api('GET', '/me', { token: t2 });
    ck('다른 멤버 /me: 기본 이름만', m2.data.groups[0].name === base && !JSON.stringify(m2.data).includes('우리 기숙사'), m2.data.groups);
    const t3 = await mk();
    const c3 = await api('POST', '/groups/check', { token: t3 });
    ck('가입 전 사용자: 기본 이름만 (id 없음)', c3.data.state === 'join_available' && c3.data.group.name === base && !('id' in c3.data.group) && !JSON.stringify(c3.data).includes('우리 기숙사'), c3.data);
    const j3 = await api('POST', '/groups/join', { token: t3 });
    ck('새로 가입한 사람도 기본 이름', j3.data.group.name === base && j3.data.group.customName === null && !JSON.stringify(j3.data).includes('우리 기숙사'), j3.data);
    const again2 = await api('POST', '/groups/join', { token: t1 });
    ck('재가입 시도해도 내 이름 유지', again2.data.group.name === '우리 기숙사', again2.data);
    const a2 = await api('PUT', '/groups/alias', { token: t2, json: { name: '내 모임' } });
    const c1b = await api('POST', '/groups/check', { token: t1 });
    ck('다른 사람의 이름 변경은 나에게 영향 없음', a2.data.group.name === '내 모임' && c1b.data.group.name === '우리 기숙사', c1b.data);
    const ab1 = await api('PUT', '/groups/alias', { token: t1, json: { name: 'a' } });
    const ab2 = await api('PUT', '/groups/alias', { token: t1, json: { name: '<script>' } });
    const ab3 = await api('PUT', '/groups/alias', { token: t1, json: { name: 123 } });
    const ab4 = await api('PUT', '/groups/alias', { token: t1, json: {} });
    const ab5 = await api('PUT', '/groups/alias', { token: t1, json: { name: 'x'.repeat(31) } });
    ck('잘못된 이름/형식 → 400', [ab1, ab2, ab3, ab4, ab5].every((r) => r.status === 400), [ab1.status, ab2.status, ab3.status, ab4.status, ab5.status]);
    const nt = await api('PUT', '/groups/alias', { json: { name: '무인증' } });
    ck('토큰 없이 → 401', nt.status === 401, nt.status);
    const r1 = await api('PUT', '/groups/alias', { token: t1, json: { name: null } });
    ck('null → 기본 이름으로 되돌림', r1.data.group.name === base && r1.data.group.customName === null, r1.data);
    await api('PUT', '/groups/alias', { token: t1, json: { name: '임시 이름' } });
    const r2 = await api('PUT', '/groups/alias', { token: t1, json: { name: '   ' } });
    ck('빈 문자열도 되돌림', r2.data.group.name === base, r2.data);
    const same = await api('PUT', '/groups/alias', { token: t1, json: { name: null } });
    ck('같은 값 반복해도 200', same.status === 200 && same.data.group.name === base, same);
  } catch (e) {
    fail++; console.log('  ❌ 예외', e);
  } finally {
    if (ids.length) {
      const q = ids.map(() => '?').join(',');
      // 이 테스트가 새로 만든 그룹만 지운다 (만든 사람이 테스트 계정이고 다른 멤버가 없는 그룹)
      const [gs] = await pool.query(`SELECT g.id FROM local_groups g WHERE g.created_by IN (${q})`, ids);
      for (const g of gs) {
        const [[o]] = await pool.query('SELECT COUNT(*) n FROM group_members WHERE group_id = ? AND user_id NOT IN (' + q + ')', [g.id, ...ids]);
        if (Number(o.n) === 0) { await pool.query('DELETE FROM group_members WHERE group_id = ?', [g.id]); await pool.query('DELETE FROM local_groups WHERE id = ?', [g.id]); }
      }
      await pool.query(`DELETE FROM group_members WHERE user_id IN (${q})`, ids);
      await pool.query(`DELETE FROM users WHERE id IN (${q})`, ids).catch(() => {});
    }
    await closePool();
    console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
    process.exit(fail ? 1 : 0);
  }
})();
