'use strict';
const http = require('http');
const os = require('os');

// 설정(.env) 오류는 스택 트레이스 없이 원인만 보여주고 종료
let config;
try {
  config = require('./config');
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

const { createApp } = require('./app');
const { checkDb, closePool } = require('./db');
const { expireOverdue } = require('./services/requests');
const { purgeOld } = require('./services/notifications');
const chat = require('./services/chat');
const hub = require('./realtime/hub');

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal) out.push(i.address);
    }
  }
  return out;
}

async function main() {
  // 1) DB가 준비되지 않았으면 바로 원인을 알려주고 종료 (조용히 떠서 나중에 터지는 것 방지)
  const db = await checkDb();
  if (!db.ok) {
    console.error('[startup] DB 점검 실패:', JSON.stringify(db));
    console.error('  - MySQL 실행 여부, .env 의 DB_* 값, `npm run db:init` 실행 여부를 확인하세요.');
    await closePool().catch(() => {});
    process.exit(1);
  }
  console.log(`[startup] MySQL ${db.version} 연결 OK (${db.latencyMs}ms, tz=${db.timeZone}, tables=${db.tableCount})`);

  if (config.payment.mock) {
    console.warn('[startup] ⚠ 모의 결제 켜짐: 누구나 돈 없이 프리미엄을 활성화할 수 있습니다. 실서비스에서는 NODE_ENV=production 으로 실행하고 실제 결제를 연동하세요.');
  }

  // 푸시(FCM): 키 파일이 설정돼 있으면 켜고, 없으면 꺼 둔다 (설정이 잘못됐으면 여기서 바로 알려 준다)
  try {
    console.log(require('./services/push').init() ? '[startup] 푸시 알림(FCM) 켜짐' : '[startup] 푸시 알림(FCM) 꺼짐 — FCM_SERVICE_ACCOUNT_PATH 가 없습니다 (앱 안 실시간 알림만 동작)');
  } catch (e) {
    console.error(e.message);
    await closePool().catch(() => {});
    process.exit(1);
  }

  // 2) HTTP 서버 + WebSocket(/ws)
  const server = http.createServer(createApp());
  hub.attach(server);
  server.listen(config.port, config.host, () => {
    console.log(`[startup] 리치 서버 실행: http://localhost:${config.port}`);
    for (const ip of lanAddresses()) {
      console.log(`          같은 Wi-Fi 기기에서 접속: http://${ip}:${config.port}/health`);
    }
  });

  // 마감 시각이 지난 대기 요청을 1분마다 expired 로 정리
  let ticks = 0;
  const sweeper = setInterval(() => {
    expireOverdue().catch((e) => console.error('[sweeper]', e.message));
    ticks += 1;
    if (ticks % 60 === 0) {
      purgeOld(14).catch((e) => console.error('[purge]', e.message)); // 1시간마다 14일 지난 알림 삭제
      chat.purgeOld(config.match.chatRetentionDays).catch((e) => console.error('[purge-chat]', e.message)); // 보관 기간이 지난 채팅 삭제
    }
  }, 60_000);
  sweeper.unref();

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.error(`[startup] 포트 ${config.port} 가 이미 사용 중입니다. .env 의 PORT 를 바꾸세요.`);
    else console.error('[server error]', err);
    process.exit(1);
  });

  // 3) 안전한 종료 (Ctrl+C)
  let closing = false;
  async function shutdown(sig) {
    if (closing) return;
    closing = true;
    clearInterval(sweeper);
    hub.shutdown();
    console.log(`\n[shutdown] ${sig} 수신, 정리 중...`);
    server.close(async () => {
      await closePool().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  }
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
main().catch((e) => { console.error('[startup] 치명적 오류:', e.message); process.exit(1); });
