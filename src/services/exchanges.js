'use strict';
const { pool } = require('../db');
const { HttpError } = require('../errors');
const { iso } = require('../utils/time');
const { getNumber } = require('./settings');
const points = require('./points');

const toDto = (r) => ({
  id: Number(r.id), type: r.type, points: Number(r.points),
  amountWon: r.amount_won === null ? null : Number(r.amount_won),
  status: r.status, createdAt: iso(r.created_at), processedAt: iso(r.processed_at),
  payoutRef: r.status === 'paid' ? r.payout_ref : null, // 기프티콘 코드 등은 지급 완료 후에만 보인다
});

/**
 * 환전 신청 (현금 / 기프티콘). 신청 즉시 포인트를 차감하고 pending 으로 접수 → 운영자가 승인/지급(scripts/process-exchanges.js)
 * 조건: 최소 포인트, 단위의 배수, 하루 한도, 환전 직전 광고 1회 시청(광고 수익이 환전 비용을 충당), 잔액
 * 실제 송금/기프티콘 발송은 외부 결제 서비스 연동이 필요해서 지금은 운영자 처리 단계까지만 모의로 구현한다.
 */
async function createExchange(userId, { type, pts, adLogId }) {
  const minPoints = await getNumber('exchange_min_points', 1000);
  const unit = await getNumber('exchange_unit_points', 100);
  if (pts < minPoints) throw new HttpError(400, 'EXCHANGE_MIN', `환전은 ${minPoints}포인트부터 가능합니다.`, { minPoints });
  if (pts % unit !== 0) throw new HttpError(400, 'EXCHANGE_UNIT', `환전은 ${unit}포인트 단위로만 가능합니다.`, { unitPoints: unit });
  const valueWon = await getNumber('point_value_won', 1);
  const limit = await getNumber('exchange_daily_limit');
  const windowMin = await getNumber('exchange_ad_window_min', 15);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await points.lockUser(conn, userId);

    const used = await points.exchangesToday(conn, userId);
    if (used >= limit) {
      throw new HttpError(403, 'DAILY_EXCHANGE_LIMIT', `하루 환전 신청은 ${limit}번까지 가능합니다.`, { limit, used });
    }
    // 이 사용자가 방금 시청한(최근 N분), 아직 환전에 쓰지 않은 exchange_gate 광고만 인정. 프리미엄은 광고 면제
    const premium = await points.isPremium(conn, userId);
    let usedAdId = null;
    if (!premium) {
      const [ad] = adLogId == null ? [[]] : await conn.query(
        `SELECT a.id FROM ad_logs a
          WHERE a.id = ? AND a.user_id = ? AND a.placement = 'exchange_gate'
            AND a.created_at >= NOW() - INTERVAL ? MINUTE
            AND NOT EXISTS (SELECT 1 FROM exchanges e WHERE e.ad_log_id = a.id)`,
        [adLogId, userId, windowMin]
      );
      if (!ad.length) throw new HttpError(403, 'AD_REQUIRED', '환전하려면 먼저 광고를 시청해야 합니다.');
      usedAdId = adLogId;
    }

    const balance = await points.getBalance(conn, userId);
    if (balance < pts) throw new HttpError(409, 'INSUFFICIENT_POINTS', '포인트가 부족합니다.', { balance });

    const [ins] = await conn.query(
      "INSERT INTO exchanges (user_id, type, points, ad_log_id, status, amount_won) VALUES (?, ?, ?, ?, 'pending', ?)",
      [userId, type, pts, usedAdId, pts * valueWon]
    );
    await conn.query("INSERT INTO point_ledger (user_id, delta, reason) VALUES (?, ?, 'exchange')", [userId, -pts]);
    const [[row]] = await conn.query('SELECT * FROM exchanges WHERE id = ?', [ins.insertId]);
    const newBalance = balance - pts;
    await conn.commit();
    return { exchange: toDto(row), balance: newBalance };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

async function listExchanges(userId) {
  const [rows] = await pool.query('SELECT * FROM exchanges WHERE user_id = ? ORDER BY id DESC LIMIT 50', [userId]);
  return rows.map(toDto);
}

module.exports = { createExchange, listExchanges };
