'use strict';
const { pool } = require('../db');
const { HttpError } = require('../errors');
const { verifyAccess } = require('../utils/tokens');
const { resolveNetwork } = require('../utils/network');

// 정지/차단 계정은 로그인과 모든 API 에서 거부한다 (정지 기간이 지났으면 자동 해제)
function assertUserAllowed(row) {
  if (row.status === 'deleted') {
    throw new HttpError(401, 'ACCOUNT_DELETED', '탈퇴한 계정입니다.');
  }
  if (row.status === 'banned') {
    throw new HttpError(403, 'ACCOUNT_BANNED', '이용이 영구 정지된 계정입니다.');
  }
  if (Number(row.is_suspended) === 1) {
    throw new HttpError(403, 'ACCOUNT_SUSPENDED', '이용이 일시 정지된 계정입니다.', {
      until: row.suspended_until || null,
    });
  }
}

// SQL 조각: 현재 정지 중인지 (status=suspended 이면서 기간이 안 끝남)
const SUSPENDED_SQL =
  "(u.status = 'suspended' AND (u.suspended_until IS NULL OR u.suspended_until > NOW())) AS is_suspended";

// Authorization: Bearer <accessToken> 검증 + 세션(기기) 활성 여부 + 계정 상태 확인
async function requireAuth(req, res, next) {
  try {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    if (!m) throw new HttpError(401, 'UNAUTHORIZED', '로그인이 필요합니다.');

    let claims;
    try {
      claims = verifyAccess(m[1]);
    } catch (e) {
      if (e.name === 'TokenExpiredError') {
        throw new HttpError(401, 'TOKEN_EXPIRED', '액세스 토큰이 만료되었습니다. 리프레시 토큰으로 다시 로그인하세요.');
      }
      throw new HttpError(401, 'UNAUTHORIZED', '유효하지 않은 토큰입니다.');
    }

    const userId = Number(claims.sub);
    const [rows] = await pool.query(
      `SELECT u.id, u.status, u.suspended_until, ${SUSPENDED_SQL},
              (d.refresh_token_hash IS NOT NULL) AS session_active
         FROM devices d JOIN users u ON u.id = d.user_id
        WHERE d.id = ? AND d.user_id = ?`,
      [claims.did, userId]
    );
    // 로그아웃된 기기(refresh_token_hash = NULL)의 액세스 토큰은 즉시 무효
    if (!rows.length || Number(rows[0].session_active) !== 1) {
      throw new HttpError(401, 'SESSION_REVOKED', '로그아웃되었거나 만료된 세션입니다. 다시 로그인하세요.');
    }
    assertUserAllowed(rows[0]);

    req.auth = { userId, deviceId: claims.did };
    next();
  } catch (err) {
    next(err);
  }
}

// 요청 출발지 IP 로 "서버와 같은 로컬 네트워크" 인지 판별하고 req.network 에 담는다
function requireLocalNetwork(req, res, next) {
  const net = resolveNetwork(req.socket.remoteAddress);
  if (!net) {
    return next(new HttpError(403, 'NETWORK_UNKNOWN', '서버와 같은 로컬 네트워크(Wi-Fi)에 연결되어 있지 않습니다.'));
  }
  req.network = net;
  next();
}

// 단순 고정 윈도우 레이트 리밋 (IP 별). 무차별 대입/도배 방지용
function rateLimit({ windowMs = 60_000, max }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, windowMs).unref();

  return (req, res, next) => {
    const key = req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    let e = hits.get(key);
    if (!e || e.reset <= now) {
      e = { count: 0, reset: now + windowMs };
      hits.set(key, e);
    }
    e.count += 1;
    if (e.count > max) {
      res.set('Retry-After', String(Math.ceil((e.reset - now) / 1000)));
      return next(new HttpError(429, 'RATE_LIMITED', '요청이 너무 많습니다. 잠시 후 다시 시도하세요.'));
    }
    next();
  };
}

module.exports = { requireAuth, requireLocalNetwork, rateLimit, assertUserAllowed, SUSPENDED_SQL };
