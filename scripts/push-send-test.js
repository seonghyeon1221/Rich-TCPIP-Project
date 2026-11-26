'use strict';
/**
 * 푸시 시험 발송:  npm run push:test -- <닉네임>
 *  - 그 사용자의 로그인된 기기(토큰 등록된 곳)로 시험 푸시를 보내고, 어디서 막히는지 단계별로 알려 줍니다.
 *  - 토큰/키 값은 출력하지 않습니다.
 */
const { pool, closePool } = require('../src/db');
const push = require('../src/services/push');

(async () => {
  const nick = process.argv[2];
  if (!nick) {
    console.log('사용법: npm run push:test -- <닉네임>');
    process.exit(1);
  }
  try {
    if (!push.init()) {
      console.log('❌ 1) .env 에 FCM_SERVICE_ACCOUNT_PATH 가 없습니다 → 서버 푸시가 꺼져 있습니다.');
      return;
    }
    console.log('✅ 1) 서버 푸시 설정 읽음');
    const [[u]] = await pool.query('SELECT id, status FROM users WHERE nickname = ?', [nick]);
    if (!u) { console.log(`❌ 2) 닉네임 "${nick}" 사용자를 찾을 수 없습니다.`); return; }
    console.log(`✅ 2) 사용자 찾음 (상태: ${u.status})`);
    const [toks] = await pool.query(
      `SELECT pt.platform, pt.updated_at, (d.refresh_token_hash IS NOT NULL) AS logged_in
         FROM push_tokens pt JOIN devices d ON d.id = pt.device_id WHERE pt.user_id = ?`, [u.id]);
    if (!toks.length) {
      console.log('❌ 3) 이 사용자의 푸시 토큰이 서버에 없습니다 → 앱이 토큰을 등록하지 못했습니다.');
      console.log('   (앱에서 알림 권한 "허용"을 눌렀는지, 푸시 포함 빌드인지, 로그인 뒤 앱을 한 번 열어 뒀는지 확인)');
      return;
    }
    console.log(`✅ 3) 등록된 토큰 ${toks.length}개: ` + toks.map((t) => `${t.platform}${t.logged_in ? '' : '(로그아웃됨)'} ${new Date(t.updated_at).toLocaleString('ko-KR')}`).join(', '));
    const sent = await push.sendToUsers([u.id], { title: '리치 시험 알림', body: '푸시 알림이 잘 도착했어요.', data: { kind: 'test' }, collapseKey: 'push-test' });
    if (sent > 0) console.log(`✅ 4) FCM 이 ${sent}개 기기로 발송을 받아들였습니다. 기기에 알림이 와야 합니다 (앱을 완전히 끄고 확인).`);
    else console.log('❌ 4) 발송 실패 — 위쪽 [push] 오류 코드를 확인하세요. (토큰이 거절되면 서버가 자동으로 지웁니다)');
  } finally {
    await closePool().catch(() => {});
    process.exit(0);
  }
})().catch((e) => { console.error('오류:', e.message); process.exit(1); });
