'use strict';
const { HttpError } = require('../errors');
const { iso } = require('../utils/time');
const { getNumber } = require('./settings');

/**
 * 포인트 원장(point_ledger)이 유일한 진실: 잔액 = SUM(delta). 잔액 컬럼을 따로 두지 않아서 어긋날 일이 없다.
 *  - 적립(+): help_reward(도움 완료), ad_bonus(광고 시청)
 *  - 차감(-): exchange(환전 신청). 거절되면 adjust(+)로 환불
 * 잔액을 확인하고 차감하는 곳은 항상 "사용자 행을 FOR UPDATE 로 잠근 트랜잭션" 안에서 한다 (동시 신청으로 마이너스가 되는 것 방지)
 */
async function getBalance(db, userId) {
  const [[r]] = await db.query('SELECT COALESCE(SUM(delta), 0) AS b FROM point_ledger WHERE user_id = ?', [userId]);
  return Number(r.b);
}

async function adBonusUsedToday(db, userId) {
  const [[r]] = await db.query(
    "SELECT COUNT(*) AS n FROM ad_logs WHERE user_id = ? AND placement = 'reward_bonus' AND created_at >= CURDATE()",
    [userId]
  );
  return Number(r.n);
}

async function exchangesToday(db, userId) {
  const [[r]] = await db.query(
    "SELECT COUNT(*) AS n FROM exchanges WHERE user_id = ? AND created_at >= CURDATE() AND status <> 'rejected'",
    [userId]
  );
  return Number(r.n);
}

async function getSummary(db, userId) {
  const balance = await getBalance(db, userId);
  const minPoints = await getNumber('exchange_min_points', 1000);
  const unit = await getNumber('exchange_unit_points', 100);
  const valueWon = await getNumber('point_value_won', 1);
  const bonusPoints = await getNumber('ad_bonus_points', 30);
  const bonusLimit = await getNumber('ad_bonus_daily_limit');
  const exLimit = await getNumber('exchange_daily_limit');
  const bonusUsed = await adBonusUsedToday(db, userId);
  const exUsed = await exchangesToday(db, userId);
  return {
    balance,
    pointValueWon: valueWon,
    balanceWon: balance * valueWon,
    exchange: {
      minPoints, unitPoints: unit, dailyLimit: exLimit, usedToday: exUsed,
      canExchangeNow: balance >= minPoints && exUsed < exLimit,
    },
    adBonus: { pointsPerView: bonusPoints, dailyLimit: bonusLimit, usedToday: bonusUsed },
  };
}

async function listHistory(db, userId, { limit, before }) {
  const [rows] = await db.query(
    `SELECT id, delta, reason, ref_request_id, created_at FROM point_ledger
      WHERE user_id = ?${before ? ' AND id < ?' : ''} ORDER BY id DESC LIMIT ?`,
    before ? [userId, before, limit] : [userId, limit]
  );
  return {
    items: rows.map((r) => ({
      id: Number(r.id), delta: Number(r.delta), reason: r.reason,
      requestId: r.ref_request_id === null ? null : Number(r.ref_request_id), createdAt: iso(r.created_at),
    })),
    nextBefore: rows.length === limit ? Number(rows[rows.length - 1].id) : null,
  };
}

// 사용자 행 잠금 (잔액 확인 + 차감을 직렬화)
async function lockUser(conn, userId) {
  const [rows] = await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
  if (!rows.length) throw new HttpError(404, 'NOT_FOUND', '사용자를 찾을 수 없습니다.');
}

/** 프리미엄 회원인지 (트랜잭션 안에서 사용자 행을 잠근 뒤 확인). 프리미엄은 교환·환전 전 광고 시청을 건너뛴다. */
async function isPremium(db, userId) {
  const [[u]] = await db.query('SELECT (premium_until IS NOT NULL AND premium_until > NOW()) AS p FROM users WHERE id = ?', [userId]);
  return !!u && Number(u.p) === 1;
}

module.exports = { isPremium, getBalance, adBonusUsedToday, exchangesToday, getSummary, listHistory, lockUser };
