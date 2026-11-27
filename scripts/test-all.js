'use strict';
/**
 * 전체 자동 테스트 (npm run test:all) — 실제 사용자에게 알림이 가지 않는 "격리된 테스트 서버"를 직접 띄워서 돌린다.
 *
 * 왜 따로 띄우나
 *  - 테스트는 요청을 수십 개 올린다. 평소 서버(npm start)로 돌리면 그 요청이 실제 Wi-Fi 그룹에 올라가서
 *    그룹 멤버의 폰에 "새 도움 요청" 푸시가 테스트 수만큼 간다.
 *  - 그래서 테스트 서버는 ① 푸시(FCM)를 끄고 ② 127.0.0.1 을 실제 Wi-Fi 그룹으로 묶지 않으며(NETWORK_LOOPBACK_AS_LAN=0)
 *    ③ 다른 포트(기본 3101)에서 돈다. 실시간 알림도 이 서버에 붙은 테스트 계정에게만 간다.
 *  - 로그인 횟수 제한(IP 별, 메모리)에 걸리지 않도록 단계마다 서버를 새로 띄운다.
 *
 * 사용: npm run test:all            (2~16단계 전부)
 *       npm run test:all -- 3 15    (고른 단계만)
 */
const { spawn } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.TEST_PORT || 3101);
const BASE = `http://127.0.0.1:${PORT}`;
const ALL = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const steps = process.argv.slice(2).map(Number).filter((n) => ALL.includes(n));

const testEnv = { ...process.env, PORT: String(PORT), HTTPS_PORT: '0', RICH_NO_PIDFILE: '1', FCM_SERVICE_ACCOUNT_PATH: '', NETWORK_LOOPBACK_AS_LAN: '0' };

async function waitHealthy(ms = 10000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return true;
    } catch (_) {
      // 아직 안 뜸
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

function startServer() {
  const srv = spawn(process.execPath, ['src/server.js'], { cwd: ROOT, env: testEnv, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  srv.stderr.on('data', (d) => { err += d; });
  srv.lastErr = () => err.slice(-2000);
  return srv;
}

function stopServer(srv) {
  return new Promise((resolve) => {
    if (srv.exitCode !== null) return resolve();
    srv.once('exit', resolve);
    srv.kill('SIGTERM');
    setTimeout(() => { try { srv.kill('SIGKILL'); } catch (_) { /* 이미 종료 */ } }, 5000).unref();
  });
}

function runStep(n) {
  return new Promise((resolve) => {
    let out = '';
    const p = spawn(process.execPath, [`scripts/test-step${n}.js`], { cwd: ROOT, env: { ...testEnv, BASE_URL: BASE } });
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (code) => resolve({ code, out }));
  });
}

(async () => {
  try {
    await fetch(`${BASE}/health`);
    console.error(`포트 ${PORT} 를 이미 다른 프로그램이 쓰고 있습니다. TEST_PORT=다른번호 npm run test:all 로 바꿔 주세요.`);
    process.exit(2);
  } catch (_) {
    // 비어 있음 — 정상
  }

  console.log(`격리된 테스트 서버(포트 ${PORT}, 푸시 꺼짐, 실제 Wi-Fi 그룹과 분리)로 테스트합니다.\n`);
  let failed = 0;
  for (const n of steps.length ? steps : ALL) {
    const srv = startServer();
    if (!(await waitHealthy())) {
      console.log(`step${n}: ❌ 테스트 서버가 뜨지 않았습니다\n${srv.lastErr()}`);
      await stopServer(srv);
      failed += 1;
      continue;
    }
    const { code, out } = await runStep(n);
    await stopServer(srv);
    const summary = (out.match(/결과:.*$/m) || ['(결과 줄 없음)'])[0];
    console.log(`step${n}: ${code === 0 ? '✅' : '❌'} ${summary}`);
    if (code !== 0) {
      failed += 1;
      const bad = out.split('\n').filter((l) => /❌|예외|Error/.test(l)).slice(0, 8);
      for (const l of bad) console.log(`    ${l.trim()}`);
    }
  }
  console.log(failed ? `\n${failed}개 단계 실패` : '\n전부 통과');
  process.exit(failed ? 1 : 0);
})();
