'use strict';
const { pool } = require('../db');
const config = require('../config');

// app_settings 의 숫자 설정값 (운영 중 DB 에서 바꾸면 바로 반영). 없거나 숫자가 아니면 fallback
// db: 트랜잭션 안에서 부를 때는 반드시 그 트랜잭션의 연결(conn)을 넘긴다.
// pool 을 또 쓰면, 잠금 대기 중인 다른 요청들이 연결을 다 잡고 있을 때 잠금을 쥔 쪽이 새 연결을 못 얻어 서로 기다리게 된다(연결 고갈 교착).
async function getNumber(key, fallback, db = pool) {
  const [rows] = await db.query('SELECT setting_value FROM app_settings WHERE setting_key = ?', [key]);
  const n = rows.length ? Number(rows[0].setting_value) : NaN;
  if (Number.isFinite(n)) return n;
  // DB 에 없으면 .env 기준값 (보안/남용 방지 값은 코드에 기본값이 없다)
  const t = config.tuning[key];
  return Number.isFinite(t) ? t : fallback;
}

module.exports = { getNumber };
