'use strict';
const http = require('http');
const https = require('https');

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
const web = require('./web');
const network = require('./utils/network');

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

  // 2) HTTP 서버 + WebSocket(/ws). 크롬용 웹 앱이 빌드돼 있으면 같은 주소에서 내준다.
  const app = createApp();
  const hasWeb = require('fs').existsSync(require('path').join(config.web.dir, 'index.html'));
  // 이 PC 의 실제 Wi-Fi 주소 (가상 어댑터를 빼고, 기본 경로로 확인). 접속 안내와 그룹 판별(127.0.0.1 → 이 Wi-Fi)에 쓴다
  const primaryIp = await network.detectPrimaryLanIp();
  network.setPreferredLanIp(primaryIp);
  const otherIps = network.lanCandidates().map((c) => c.address).filter((ip) => ip !== primaryIp);

  const server = http.createServer(app);
  hub.attach(server);
  let httpUp = false;
  let httpsUp = !config.web.httpsPort; // https 를 끈 경우는 기다리지 않는다
  const banner = () => {
    if (!httpUp || !httpsUp) return;
    const hasHttps = web.isHttpsReady();
    const line = '='.repeat(64);
    const out = ['', line, '  리치 서버가 켜졌어요', line];
    if (primaryIp) {
      out.push(`  📱 폰 앱의 서버 주소      http://${primaryIp}:${config.port}`);
      if (hasWeb && hasHttps) out.push(`  🌐 크롬으로 접속           https://${primaryIp}:${config.web.httpsPort}   (처음 한 번 경고 → 고급 → 이동)`);
      else if (hasWeb) out.push(`  🌐 크롬으로 접속           http://${primaryIp}:${config.port}   (https 꺼짐: 위치·카메라 안 됨)`);
      else out.push('  🌐 크롬용 웹 앱 없음 — `npm run web:build` 하면 크롬으로도 접속할 수 있어요');
      out.push('     → 같은 Wi-Fi 에 연결된 기기에서만 접속돼요');
    } else {
      out.push('  ⚠ Wi-Fi(랜) 주소를 찾지 못했어요. 이 PC 가 Wi-Fi 에 연결돼 있는지 확인하세요.');
    }
    out.push(`  💻 이 PC 에서              http://localhost:${config.port}`);
    if (otherIps.length) out.push(`  (다른 네트워크 주소: ${otherIps.join(', ')} — 위 주소로 안 될 때만)`);
    out.push('  끄기: stop-server.bat / stop-server.command, 또는 이 창에서 Ctrl+C', line, '');
    console.log(out.join('\n'));
  };
  server.listen(config.port, config.host, () => {
    httpUp = true;
    banner();
  });

  // 2-1) https (같은 Wi-Fi 의 다른 기기 크롬은 https 에서만 위치·카메라를 허용한다)
  let secure = null;
  if (config.web.httpsPort) {
    const cred = web.ensureCert();
    if (cred) {
      secure = https.createServer(cred, app);
      hub.attach(secure);
      secure.on('error', (err) => {
        console.error(err.code === 'EADDRINUSE'
          ? `[startup] https 포트 ${config.web.httpsPort} 가 이미 사용 중이라 https 는 끕니다 (.env 의 HTTPS_PORT 로 바꿀 수 있어요)`
          : `[https error] ${err.message}`);
        httpsUp = true;
        banner();
      });
      secure.listen(config.web.httpsPort, config.host, () => {
        web.setHttpsReady(true); // 이제 다른 기기에서 http 로 앱 페이지를 열면 https 로 보낸다
        httpsUp = true;
        banner();
      });
    } else {
      httpsUp = true;
    }
  }

  // 끄기 스크립트(stop-server.bat / .command)가 이 프로세스를 찾을 수 있게 PID 를 남긴다 (종료할 때 지움)
  // (자동 테스트용 서버는 RICH_NO_PIDFILE=1 로 쓰지 않는다 — 진짜 서버의 기록을 덮어쓰지 않게)
  if (process.env.RICH_NO_PIDFILE !== '1') {
    const fs = require('fs');
    const pidFile = require('path').join(__dirname, '..', '.server.pid');
    try { fs.writeFileSync(pidFile, String(process.pid)); } catch (_) { /* 쓰기 실패해도 서버는 동작 */ }
    process.on('exit', () => {
      try { if (fs.readFileSync(pidFile, 'utf8').trim() === String(process.pid)) fs.unlinkSync(pidFile); } catch (_) { /* 이미 없음 */ }
    });
  }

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
    if (secure) secure.close();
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
