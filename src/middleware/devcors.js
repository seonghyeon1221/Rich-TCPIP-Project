'use strict';
const config = require('../config');

/**
 * 개발용 CORS — 크롬(Flutter web)으로 앱을 띄워 시뮬레이터와 함께 두 계정으로 테스트할 때만 필요하다.
 *  - localhost / 127.0.0.1 에서 뜬 웹 페이지(어느 포트든)만 허용한다. 다른 출처는 아무 헤더도 붙이지 않는다.
 *  - 운영(NODE_ENV=production)에서는 DEV_CORS=1 을 명시하지 않으면 꺼진다.
 *  - 인증은 Authorization 헤더(Bearer 토큰)만 쓰고 쿠키를 쓰지 않으므로 credentials 는 허용하지 않는다.
 */
const ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

function devCors(req, res, next) {
  if (!config.devCors) return next();
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !ORIGIN_RE.test(origin)) return next();

  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept');
    res.setHeader('Access-Control-Max-Age', '600');
    return res.status(204).end();
  }
  next();
}

module.exports = devCors;
