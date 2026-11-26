'use strict';
/**
 * 푸시(FCM) 설정 점검:  npm run push:check
 *  - .env 의 FCM_SERVICE_ACCOUNT_PATH 키 파일을 읽어 Firebase 에 인증이 되는지 "검증 전용(dry run)" 으로 확인합니다.
 *  - 실제 알림은 보내지 않고, 키/비밀 값은 출력하지 않습니다.
 */
const fs = require('fs');
const config = require('../src/config');

(async () => {
  const p = config.push.serviceAccountPath;
  if (!p) {
    console.log('❌ .env 에 FCM_SERVICE_ACCOUNT_PATH 가 없습니다. (푸시 꺼짐)');
    process.exit(1);
  }
  let cred;
  try { cred = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) {
    console.log(`❌ 키 파일을 읽을 수 없습니다 (${e.code || e.message}). 경로/권한을 확인하세요.`);
    process.exit(1);
  }
  if (cred.type !== 'service_account' || !cred.private_key || !cred.client_email) {
    console.log('❌ Firebase "서비스 계정" 키 JSON 이 아닙니다. (google-services.json 과는 다른 파일입니다)');
    process.exit(1);
  }
  const mode = (fs.statSync(p).mode & 0o077) !== 0;
  if (mode) console.log('⚠ 키 파일 권한이 넓습니다. chmod 600 으로 줄이세요.');
  const { initializeApp, cert } = require('firebase-admin/app');
  const { getMessaging } = require('firebase-admin/messaging');
  const app = initializeApp({ credential: cert(cred) }, 'rich-check');
  try {
    // 형식은 맞지만 존재하지 않는 토큰 + dryRun: 인증이 되면 "토큰이 잘못됨" 류의 오류가, 인증이 안 되면 인증 오류가 온다
    await getMessaging(app).send({ token: 'x'.repeat(152), notification: { title: 't', body: 'b' } }, true);
    console.log('✅ 인증 OK (dry run 성공)');
  } catch (e) {
    const c = e.code || '';
    if (c === 'messaging/invalid-argument' || c === 'messaging/registration-token-not-registered' || c === 'messaging/invalid-registration-token') {
      console.log('✅ 인증 OK — Firebase 가 키를 받아들였습니다 (가짜 토큰이라 거절된 것은 정상).');
    } else if (c.includes('auth') || c.includes('credential') || c.includes('third-party') || c === 'messaging/authentication-error') {
      console.log(`❌ 인증 실패 (${c}). 다른 프로젝트의 키이거나 키가 폐기됐을 수 있습니다.`);
      process.exit(1);
    } else {
      console.log(`❌ 확인하지 못했습니다 (${c || e.message}). 인터넷 연결(Google 서버 접속)과 Firebase Cloud Messaging API 사용 설정을 확인하세요.`);
      process.exit(1);
    }
  }
  process.exit(0);
})();
