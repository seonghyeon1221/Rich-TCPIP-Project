'use strict';
/**
 * 약관 동의 / 만 14세 미만 차단 / 기기 최대 대수 / 기기 관리 테스트 — 서버가 실행 중이어야 합니다 (npm start). npm run test:step11
 * 테스트 데이터는 마지막에 삭제합니다.
 */
const crypto = require('crypto');
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const legal = require('../src/legal/documents');
const { pool, closePool } = require('../src/db');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const PW = 'Test1234pw';
const V = legal.VERSION;
const MAXD = Number(process.env.MAX_DEVICES_PER_USER);
let pass = 0, fail = 0;
const ck = (n, c, d) => { if (c) { pass++; console.log('  ✅ ' + n); } else { fail++; console.log('  ❌ ' + n + (d ? '  → ' + JSON.stringify(d) : '')); } };
const rnd = (n) => crypto.randomBytes(n).toString('hex');
async function api(m, p, { json, token } = {}) {
  const h = {}; if (json !== undefined) h['Content-Type'] = 'application/json'; if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + p, { method: m, headers: h, body: json !== undefined ? JSON.stringify(json) : undefined });
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, data: d };
}
const code = (r) => r.data && r.data.error && r.data.error.code;
const phoneOf = () => '010' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
const good = { terms: V, privacy: V, location: V, age14: true, marketing: false };

(async () => {
  const ids = [];
  try {
    if (!MAXD) throw new Error('.env 의 MAX_DEVICES_PER_USER 가 필요합니다.');

    console.log('\n■ 약관 문서 제공');
    let r = await api('GET', '/legal');
    ck('GET /legal 는 로그인 없이 200', r.status === 200 && Array.isArray(r.data.documents), r.status);
    const docs = r.data.documents || [];
    const byId = Object.fromEntries(docs.map((d) => [d.id, d]));
    ck('필수 문서 3종 + 선택 1종', ['terms', 'privacy', 'location'].every((i) => byId[i] && byId[i].required === true) && byId.marketing && byId.marketing.required === false, docs.map((d) => d.id));
    ck('모든 문서에 현재 버전/본문이 있고 치환되지 않은 {{ }} 가 없다', docs.every((d) => d.version === V && d.body.length > 200 && !d.body.includes('{{')), docs.map((d) => d.body.length));
    ck('이용약관에 기기 3대 제한이 적혀 있다', byId.terms.body.includes('최대 3대'));
    ck('개인정보 방침에 보호책임자/국외이전/파기가 있다', ['보호책임자', '국외', '파기', '열람'].every((w) => byId.privacy.body.includes(w)));
    ck('문서 어디에도 .env 비밀 값이나 성별 제한 카테고리 이름이 없다', !docs.some((d) => d.body.includes(process.env.JWT_SECRET) || d.body.includes(process.env.HIDDEN_CATEGORY_NAME) || d.body.includes(process.env.HIDDEN_CATEGORY_CODE)));

    console.log('\n■ 만 14세 미만 차단');
    const thisYear = new Date().getFullYear();
    const kid = { name: 'Kidtester', birth: `${thisYear - 10}0101`, gender: 'F', phone: phoneOf() };
    r = await api('POST', '/auth/verify-identity', { json: kid });
    ck('10살 → 403 UNDER_AGE, 인증 토큰 없음', r.status === 403 && code(r) === 'UNDER_AGE' && !r.data.verificationToken, r.data);
    const today = new Date(Date.now() + 9 * 3600e3);
    const pad = (n) => String(n).padStart(2, '0');
    const dayBefore13 = `${thisYear - 14}${pad(today.getUTCMonth() + 1)}${pad(today.getUTCDate() + 1 > 28 ? 28 : today.getUTCDate() + 1)}`;
    const almost = { name: 'Almost', birth: today.getUTCDate() >= 28 ? `${thisYear - 13}${pad(today.getUTCMonth() + 1)}28` : dayBefore13, gender: 'M', phone: phoneOf() };
    r = await api('POST', '/auth/verify-identity', { json: almost });
    ck('생일이 아직 안 지난 만 13세 → 차단', r.status === 403 && code(r) === 'UNDER_AGE', [almost.birth, r.data]);
    const exact = { name: 'Exactage', birth: `${thisYear - 14}${pad(today.getUTCMonth() + 1)}${pad(today.getUTCDate())}`, gender: 'M', phone: phoneOf() };
    r = await api('POST', '/auth/verify-identity', { json: exact });
    ck('오늘이 만 14세 생일 → 통과', r.status === 200 && !!r.data.verificationToken, [exact.birth, r.data]);

    console.log('\n■ 가입: 약관 동의 필수');
    const u = { name: 'Tester', birth: '20050315', gender: 'F', phone: phoneOf() };
    const v = (await api('POST', '/auth/verify-identity', { json: u })).data;
    const reg = (consents, extra = {}) => api('POST', '/auth/register', { json: { verificationToken: v.verificationToken, nickname: 'cs' + rnd(3), password: PW, deviceUuid: 'dev-' + rnd(12), ...(consents === undefined ? {} : { consents }), ...extra } });
    r = await reg(undefined);
    ck('동의 정보 없이 가입 → 400 CONSENT_REQUIRED', r.status === 400 && code(r) === 'CONSENT_REQUIRED', r.data);
    for (const id of ['terms', 'privacy', 'location']) {
      r = await reg({ ...good, [id]: undefined });
      ck(`${id} 동의 빠짐 → 거부`, r.status === 400 && code(r) === 'CONSENT_REQUIRED', r.data);
    }
    r = await reg({ ...good, terms: '1999-01-01' });
    ck('옛날 버전에 동의 → 거부', r.status === 400 && code(r) === 'CONSENT_REQUIRED', r.data);
    r = await reg({ ...good, age14: false });
    ck('만 14세 이상 확인 안 함 → 거부', r.status === 400 && code(r) === 'CONSENT_REQUIRED', r.data);
    r = await reg({ ...good, privacy: true });
    ck('버전 대신 true 를 보내면 거부', r.status === 400 && code(r) === 'CONSENT_REQUIRED', r.data);
    const [[c0]] = await pool.query("SELECT COUNT(*) AS n FROM users WHERE real_name = 'Tester' AND created_at > NOW() - INTERVAL 1 MINUTE");
    r = await reg(good, { deviceName: 'Android <script>' });
    ck('모두 동의하면 201', r.status === 201, r.data);
    const uid = r.data.user.id; ids.push(uid);
    const [cons] = await pool.query('SELECT doc_id, version, agreed FROM user_consents WHERE user_id = ? ORDER BY doc_id', [uid]);
    ck('동의 기록이 문서·버전·동의 여부와 함께 저장 (5건)', cons.length === 5 && cons.every((c) => c.version === V), cons);
    ck('선택 동의(marketing)는 거부(0)로 기록', cons.find((c) => c.doc_id === 'marketing').agreed === 0, cons);
    const [[dv]] = await pool.query('SELECT device_name FROM devices WHERE user_id = ?', [uid]);
    ck('기기 이름은 허용 문자만 저장 (태그 기호 제거)', dv.device_name === 'Android script', dv);

    console.log(`\n■ 기기 최대 ${MAXD}대`);
    const verify = async () => (await api('POST', '/auth/verify-identity', { json: u })).data.verificationToken;
    const rec = async (devUuid, extra = {}) => api('POST', '/auth/recover', { json: { verificationToken: await verify(), password: PW, deviceUuid: devUuid, deviceName: 'Phone', ...extra } });
    const devs = [];
    // 가입한 기기가 1번. 나머지를 MAXD-1 대까지 로그인
    const firstDevUuid = (await pool.query('SELECT device_uuid FROM devices WHERE user_id = ?', [uid]))[0][0].device_uuid;
    for (let i = 1; i < MAXD; i++) {
      const du = 'dev-' + rnd(12);
      r = await rec(du);
      ck(`${i + 1}번째 기기 로그인 → 200`, r.status === 200, r.data);
      devs.push({ uuid: du, token: r.data.accessToken, refresh: r.data.refreshToken });
    }
    const du4 = 'dev-' + rnd(12);
    r = await rec(du4);
    ck(`${MAXD + 1}번째 기기 → 409 DEVICE_LIMIT`, r.status === 409 && code(r) === 'DEVICE_LIMIT', r.data);
    ck('응답에 기기 목록(id/이름/마지막 접속)과 최대 대수가 있고 토큰은 없다', r.data.error.devices.length === MAXD && r.data.error.maxDevices === MAXD && !r.data.accessToken && r.data.error.devices.every((d) => d.id && d.name), r.data);
    const list4 = r.data.error.devices;
    const [[n4]] = await pool.query('SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND device_uuid = ?', [uid, du4]);
    ck('거부된 기기는 DB 에 등록되지 않음', Number(n4.n) === 0, n4);
    r = await rec(devs[0].uuid);
    ck('이미 로그인된 기기에서 다시 로그인은 자리를 더 쓰지 않아 200', r.status === 200, r.data);
    devs[0].token = r.data.accessToken;
    r = await rec(du4, { replaceDeviceId: 99999999 });
    ck('내 기기가 아닌 번호로는 교체 불가 → 409', r.status === 409 && code(r) === 'DEVICE_LIMIT', r.data);
    r = await rec(du4, { replaceDeviceId: 'abc' });
    ck('replaceDeviceId 형식 이상 → 400', r.status === 400, r.data);
    const wrong = await api('POST', '/auth/recover', { json: { verificationToken: await verify(), password: 'Wrong1234pass', deviceUuid: du4, replaceDeviceId: list4[0].id } });
    ck('비밀번호가 틀리면 교체도 불가 (기기 목록도 안 알려줌)', wrong.status === 401 && !wrong.data.error.devices, wrong.data);
    const victim = list4.find((d) => d.id !== undefined);
    r = await rec(du4, { replaceDeviceId: victim.id });
    ck('replaceDeviceId 로 하나를 로그아웃시키고 로그인 → 200', r.status === 200 && !!r.data.accessToken, r.data);
    const newTok = r.data.accessToken;
    const [[act]] = await pool.query('SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND refresh_token_hash IS NOT NULL', [uid]);
    ck(`로그인된 기기는 여전히 ${MAXD}대`, Number(act.n) === MAXD, act);
    const [[vrow]] = await pool.query('SELECT refresh_token_hash FROM devices WHERE id = ?', [victim.id]);
    ck('선택한 기기는 로그아웃됨', vrow.refresh_token_hash === null, vrow);

    console.log('\n■ 기기 목록 / 해제 API');
    r = await api('GET', '/me/devices');
    ck('로그인 없이는 401', r.status === 401, r.status);
    r = await api('GET', '/me/devices', { token: newTok });
    ck('내 기기 목록: 최대 대수와 현재 기기 표시', r.status === 200 && r.data.maxDevices === MAXD && r.data.devices.length === MAXD && r.data.devices.filter((d) => d.current).length === 1, r.data);
    const others = r.data.devices.filter((d) => !d.current);
    r = await api('DELETE', `/me/devices/${r.data.devices.find((d) => d.current).id}`, { token: newTok });
    ck('현재 기기는 여기서 해제 불가 → 400 CURRENT_DEVICE', r.status === 400 && code(r) === 'CURRENT_DEVICE', r.data);
    r = await api('DELETE', '/me/devices/abc', { token: newTok });
    ck('번호 형식 이상 → 400', r.status === 400, r.data);
    // 다른 사람의 기기는 건드릴 수 없다
    const other = { name: 'Other', birth: '20040202', gender: 'M', phone: phoneOf() };
    const ov = (await api('POST', '/auth/verify-identity', { json: other })).data;
    const oreg = await api('POST', '/auth/register', { json: { verificationToken: ov.verificationToken, nickname: 'ot' + rnd(3), password: PW, consents: good, deviceUuid: 'dev-' + rnd(12) } });
    ids.push(oreg.data.user.id);
    r = await api('DELETE', `/me/devices/${others[0].id}`, { token: oreg.data.accessToken });
    ck('남의 기기 번호로 해제 시도 → 404', r.status === 404, r.data);
    const [[stillIn]] = await pool.query('SELECT refresh_token_hash FROM devices WHERE id = ?', [others[0].id]);
    ck('남의 시도로는 로그아웃되지 않음', stillIn.refresh_token_hash !== null, stillIn);
    const target = devs.find((d) => d.uuid) ;
    r = await api('DELETE', `/me/devices/${others[0].id}`, { token: newTok });
    ck('내 다른 기기 해제 → 200', r.status === 200 && r.data.ok === true, r.data);
    r = await api('DELETE', `/me/devices/${others[0].id}`, { token: newTok });
    ck('이미 해제된 기기를 또 해제 → 404', r.status === 404, r.data);
    const [[left]] = await pool.query('SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND refresh_token_hash IS NOT NULL', [uid]);
    ck('해제 후 로그인된 기기는 ' + (MAXD - 1) + '대', Number(left.n) === MAXD - 1, left);
    r = await api('GET', '/me', { token: [firstDevUuid, ...devs.map((d) => d.uuid)] && newTok });
    ck('해제하지 않은 현재 기기는 계속 사용 가능', r.status === 200, r.status);
    void c0; void target;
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
