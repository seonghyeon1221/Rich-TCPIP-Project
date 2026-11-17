'use strict';
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// 본인인증 고유값: 이름|생년월일|전화번호 를 서버 비밀값(pepper)으로 HMAC (DB 유출돼도 역산 불가)
function identityHash(name, birth, phone) {
  return crypto.createHmac('sha256', config.auth.identityPepper).update(`${name}|${birth}|${phone}`).digest('hex');
}

function sign(payload, ttlSec) {
  return jwt.sign(payload, config.auth.jwtSecret, { algorithm: 'HS256', expiresIn: ttlSec });
}

// typ 를 검사해서 용도가 다른 토큰(예: 본인인증 토큰으로 API 호출)을 거부한다
function verify(token, typ) {
  const p = jwt.verify(token, config.auth.jwtSecret, { algorithms: ['HS256'] });
  if (p.typ !== typ) {
    const e = new Error('wrong token type');
    e.name = 'JsonWebTokenError';
    throw e;
  }
  return p;
}

const signAccess = ({ userId, deviceId }) =>
  sign({ typ: 'access', sub: String(userId), did: deviceId }, config.auth.accessTtlSec);
const verifyAccess = (t) => verify(t, 'access');

const signIdentity = ({ identityHash: ih, gender, realName }) =>
  sign({ typ: 'identity', ih, g: gender, rn: realName }, config.auth.identityTtlSec);
const verifyIdentity = (t) => verify(t, 'identity');

// 광고 시청 세션 토큰. jti 는 광고 한 번을 구분하는 id → DB 의 UNIQUE 로 한 번만 인정
const signAd = ({ userId, placement, jti }) => sign({ typ: 'ad', sub: String(userId), pl: placement, jti }, config.auth.adSessionTtlSec);
const verifyAd = (t) => verify(t, 'ad');

// 리프레시 토큰은 랜덤 문자열. DB 에는 해시만 저장한다 (원문은 기기에만 존재)
const newRefreshToken = () => crypto.randomBytes(48).toString('base64url');

module.exports = {
  sha256, identityHash, signAccess, verifyAccess, signIdentity, verifyIdentity, newRefreshToken, signAd, verifyAd,
};
