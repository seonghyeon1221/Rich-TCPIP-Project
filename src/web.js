'use strict';
/**
 * 크롬(웹)으로 같은 Wi-Fi 사람이 앱 설치 없이 들어오게 하는 부분.
 *  1) 서버가 Flutter 웹 빌드(app/build/web, `npm run web:build`)를 API 와 같은 주소에서 내준다
 *     → 크롬에서 http(s)://서버IP:포트 로 열면 바로 앱이 뜬다. 같은 출처라 CORS 설정이 필요 없다.
 *  2) 다른 기기의 크롬은 https 에서만 위치·카메라를 허용한다 → 자체 서명 인증서로 https 도 연다.
 *     인증서는 처음 실행할 때 openssl 로 secrets/ 에 만든다 (깃에 올라가지 않음).
 *     공인 인증서가 아니라 처음 접속할 때 "안전하지 않음" 경고가 한 번 뜬다 → "고급 → 계속".
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const express = require('express');
const config = require('./config');

/**
 * 보안 헤더(helmet) 설정. 웹 앱이 돌아가려면 기본값에서 몇 가지를 바꿔야 한다.
 *  - HSTS 끔: 자체 서명 인증서에 HSTS 가 붙으면 크롬이 "계속" 버튼을 아예 없애 버린다.
 *  - upgrade-insecure-requests 끔: http 로 연 페이지의 요청(ws:// 포함)까지 https 로 바뀌어 깨진다.
 *  - 'wasm-unsafe-eval': Flutter 웹 엔진(CanvasKit)이 WebAssembly 를 쓴다.
 *  - fonts.gstatic.com: Flutter 가 이모티콘 등 앱에 없는 글자의 폰트를 받아 온다.
 *  - cdn.jsdelivr.net: QR 스캔(mobile_scanner)이 웹에서 스캔 라이브러리를 받아 온다.
 *  - connect-src blob:: 웹에서 고른 사진(프로필 사진)은 브라우저 안의 blob: 주소로 만들어지고, 앱이 그 주소를 읽어 서버로 올린다.
 */
const helmetOptions = {
  hsts: false,
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'upgrade-insecure-requests': null,
      'script-src': ["'self'", "'wasm-unsafe-eval'", 'https://cdn.jsdelivr.net'],
      'style-src': ["'self'", "'unsafe-inline'"],
      'img-src': ["'self'", 'data:', 'blob:'],
      'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com'],
      'connect-src': ["'self'", 'blob:', 'ws:', 'wss:', 'https://fonts.gstatic.com', 'https://cdn.jsdelivr.net'],
      'worker-src': ["'self'", 'blob:'],
      'media-src': ["'self'", 'blob:'],
      'manifest-src': ["'self'"],
    },
  },
};

// https 서버가 실제로 떠 있는지 (server.js 가 켠 뒤 알려 준다)
let httpsReady = false;
function setHttpsReady(v) { httpsReady = v; }
function isHttpsReady() { return httpsReady; }

/**
 * 다른 기기에서 http 로 앱 페이지를 열면 https 로 보낸다 (http 에서는 위치·카메라가 막혀 요청/완료를 못 하므로).
 * 앱 페이지(/, /index.html)만 옮기고, API(네이티브 앱이 http 로 부름)와 이 PC 의 localhost 는 그대로 둔다.
 */
function redirectPageToHttps(req, res, next) {
  if (!httpsReady || req.secure || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
  if (req.path !== '/' && req.path !== '/index.html') return next();
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return next();
  if (!lanIps().includes(host)) return next(); // 서버 자신의 Wi-Fi IP 로 접속했을 때만 (Host 헤더로 엉뚱한 곳에 보내지 않게)
  res.redirect(302, `https://${host}:${config.web.httpsPort}/`);
}

/** 웹 빌드가 있으면 정적 파일로 내준다. 없으면 아무것도 하지 않고 false. (API 경로와 겹치는 파일은 없다) */
function mountWeb(app) {
  const dir = config.web.dir;
  if (!fs.existsSync(path.join(dir, 'index.html'))) return false;
  app.use(redirectPageToHttps);
  app.use(express.static(dir, {
    index: 'index.html',
    // 빌드할 때마다 파일 이름이 같으므로, 새 빌드가 바로 보이게 매번 확인(ETag)하게 한다
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
  }));
  return true;
}

function lanIps() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(i.address);
  }
  return out;
}

/** 지금 인증서를 그대로 써도 되는지: 서버 인증용(serverAuth)이고, 인증기관(CA)용이 아니고, 지금 Wi-Fi IP 가 이름에 들어 있고, 기간이 남았는지 */
function certUsable(pem) {
  try {
    const c = new crypto.X509Certificate(pem);
    if (c.ca) return false; // 인증기관용 인증서를 서버에 쓰면 iPhone·일부 크롬이 "계속" 없이 막는다
    if (!(c.keyUsage || []).includes('1.3.6.1.5.5.7.3.1')) return false; // serverAuth 없으면 애플 기기가 연결 자체를 거부
    if (new Date(c.validTo) < new Date(Date.now() + 7 * 24 * 3600 * 1000)) return false;
    const san = c.subjectAltName || '';
    return lanIps().every((ip) => san.includes(`IP Address:${ip}`));
  } catch (_) {
    return false;
  }
}

/**
 * https 용 자체 서명 인증서 (없거나 쓸 수 없으면 openssl 로 새로 만든다). 반환: { key, cert } 또는 실패하면 null.
 * 애플 기기 규칙에 맞춘다: 서버 인증용(extendedKeyUsage=serverAuth), CA 아님, 유효기간 825일 이하(여기선 397일), 이름(SAN)에 IP.
 * Wi-Fi IP 가 바뀌면 다음 실행 때 자동으로 다시 만든다 (그때 기기에서 경고가 한 번 더 뜬다).
 */
function ensureCert() {
  const dir = config.web.certDir;
  const keyPath = path.join(dir, 'https-key.pem');
  const certPath = path.join(dir, 'https-cert.pem');
  const ok = fs.existsSync(keyPath) && fs.existsSync(certPath) && certUsable(fs.readFileSync(certPath));
  if (!ok) {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const san = ['DNS:localhost', 'IP:127.0.0.1', ...lanIps().map((ip) => `IP:${ip}`)].join(',');
      execFileSync('openssl', [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '397',
        '-keyout', keyPath, '-out', certPath,
        '-subj', '/CN=Rich LAN Server',
        '-addext', `subjectAltName=${san}`,
        '-addext', 'basicConstraints=critical,CA:FALSE',
        '-addext', 'keyUsage=critical,digitalSignature,keyEncipherment',
        '-addext', 'extendedKeyUsage=serverAuth',
      ], { stdio: 'ignore' });
      fs.chmodSync(keyPath, 0o600);
      console.log(`[startup] https 용 자체 서명 인증서를 새로 만들었습니다: ${dir}`);
    } catch (e) {
      console.warn(`[startup] https 인증서를 만들지 못해 https 는 끕니다 (openssl 필요): ${e.message}`);
      return null;
    }
  }
  return { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
}

module.exports = { helmetOptions, mountWeb, ensureCert, lanIps, setHttpsReady, isHttpsReady };
