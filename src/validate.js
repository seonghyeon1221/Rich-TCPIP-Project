'use strict';
const { HttpError } = require('./errors');

const fail = (msg) => new HttpError(400, 'VALIDATION', msg);

function body(req) {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    throw fail('요청 본문(JSON 객체)이 필요합니다.');
  }
  return req.body;
}

// 문자열 필드: 타입/길이/패턴 검사 후 trim 된 값을 반환
function str(obj, key, { min = 1, max = 255, pattern, label } = {}) {
  const v = obj[key];
  const name = label || key;
  if (typeof v !== 'string') throw fail(`${name} 은(는) 문자열이어야 합니다.`);
  const s = v.trim();
  if (s.length < min || s.length > max) throw fail(`${name} 은(는) ${min}~${max}자여야 합니다.`);
  if (pattern && !pattern.test(s)) throw fail(`${name} 형식이 올바르지 않습니다.`);
  return s;
}

// 숫자 필드: JSON 숫자 또는 쿼리스트링 문자열("37.5") 모두 허용, 범위/정수 검사
function num(v, name, { min, max, int = false }) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || (int && !Number.isInteger(n)) || n < min || n > max) {
    throw fail(`${name} 은(는) ${min}~${max} 범위의 ${int ? '정수' : '숫자'}여야 합니다.`);
  }
  return n;
}

// 쿼리스트링 값은 문자열 하나만 허용 (?q=a&q=b, ?q[x]=1 같은 변형 차단)
function one(query, key) {
  const v = query[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'string') throw fail(`${key} 값이 올바르지 않습니다.`);
  return v;
}

function isRealDate(yyyymmdd) {
  const y = Number(yyyymmdd.slice(0, 4));
  const m = Number(yyyymmdd.slice(4, 6));
  const d = Number(yyyymmdd.slice(6, 8));
  const dt = new Date(Date.UTC(y, m - 1, d));
  const valid = dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  return valid && y >= 1900 && dt.getTime() <= Date.now();
}

const NICKNAME_RE = /^[가-힣A-Za-z0-9_]{2,12}$/;
const NAME_RE = /^[가-힣A-Za-z]{2,20}$/;
const DEVICE_UUID_RE = /^[A-Za-z0-9-]{16,64}$/;
const GROUP_NAME_RE = /^[가-힣A-Za-z0-9 _-]{2,30}$/;

module.exports = { fail, body, str, num, one, isRealDate, NICKNAME_RE, NAME_RE, DEVICE_UUID_RE, GROUP_NAME_RE };
