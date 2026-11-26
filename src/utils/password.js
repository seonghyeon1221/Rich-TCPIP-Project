'use strict';
const crypto = require('crypto');
const { promisify } = require('util');
const config = require('../config');

const scrypt = promisify(crypto.scrypt);
// 느린 해시(scrypt) + 사용자별 무작위 salt + 서버 비밀값(pepper, .env). DB 가 유출돼도 비밀번호를 바로 알아낼 수 없게 한다.
const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;
const MAXMEM = 64 * 1024 * 1024;

const prehash = (pw) => crypto.createHmac('sha256', config.auth.passwordPepper).update(pw, 'utf8').digest();

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(prehash(pw), salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM });
  return `scrypt$${N}$${salt.toString('base64')}$${key.toString('base64')}`;
}

async function verifyPassword(pw, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  if (!Number.isInteger(n) || n < 1024 || n > 1 << 20) return false;
  const salt = Buffer.from(parts[2], 'base64');
  const expected = Buffer.from(parts[3], 'base64');
  const key = await scrypt(prehash(pw), salt, expected.length, { N: n, r: R, p: P, maxmem: MAXMEM });
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

module.exports = { hashPassword, verifyPassword };
