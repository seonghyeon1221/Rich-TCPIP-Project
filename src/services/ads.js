'use strict';
const config = require('../config');
const crypto = require('crypto');
const { pool } = require('../db');
const { HttpError } = require('../errors');
const { signAd, verifyAd } = require('../utils/tokens');
const { getNumber } = require('./settings');
const points = require('./points');

/**
 * 광고 → 포인트 재원. 보상형 광고(reward_bonus)를 끝까지 보면 보너스 포인트, 환전 전에는 광고 1회 시청이 필요(exchange_gate).
 *   POST /ads/start    {placement}   → 광고 세션 토큰 (10분 유효)
 *   (앱이 광고를 재생)
 *   POST /ads/complete {sessionId}   → 최소 시청 시간이 지났고 처음 쓰는 세션이면 인정
 * ※ 지금은 모의 광고: 서버가 "시작 후 N초 경과" 만 확인한다. 실제 광고 SDK(AdMob 등)를 붙일 때는 이 자리에서
 *    광고 네트워크의 서버 검증(SSV) 콜백으로 시청을 확인하도록 바꾼다. 세션 1회용/한도/장부 로직은 그대로 쓴다.
 */
const PLACEMENTS = ['reward_bonus', 'exchange_gate'];

async function startAd(userId, placement) {
  const sessionId = crypto.randomBytes(16).toString('hex');
  return {
    sessionId: signAd({ userId, placement, jti: sessionId }),
    placement,
    minWatchSeconds: await getNumber('ad_min_watch_seconds', 5),
    expiresInSeconds: config.auth.adSessionTtlSec,
  };
}

async function completeAd(userId, sessionToken) {
  let claims;
  try {
    claims = verifyAd(sessionToken);
  } catch (e) {
    if (e.name === 'TokenExpiredError') throw new HttpError(400, 'AD_SESSION_EXPIRED', '광고 세션이 만료되었습니다. 광고를 다시 시작하세요.');
    throw new HttpError(400, 'INVALID_AD_SESSION', '유효하지 않은 광고 세션입니다.');
  }
  if (Number(claims.sub) !== userId || !PLACEMENTS.includes(claims.pl) || !/^[0-9a-f]{32}$/.test(String(claims.jti))) {
    throw new HttpError(400, 'INVALID_AD_SESSION', '유효하지 않은 광고 세션입니다.');
  }
  const minWatch = await getNumber('ad_min_watch_seconds', 5);
  const watched = Date.now() / 1000 - claims.iat;
  if (watched < minWatch - 1) { // iat 는 초 단위로 내림되어 있어 1초 여유
    throw new HttpError(409, 'AD_TOO_SHORT', '광고를 끝까지 시청해야 합니다.', { remainingSec: Math.max(1, Math.ceil(minWatch - watched)) });
  }

  const revenue = await getNumber('ad_revenue_won_per_view', 15);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await points.lockUser(conn, userId);
    let bonus = 0;
    if (claims.pl === 'reward_bonus') {
      const limit = await getNumber('ad_bonus_daily_limit', undefined, conn);
      const used = await points.adBonusUsedToday(conn, userId);
      if (used >= limit) {
        throw new HttpError(403, 'DAILY_AD_LIMIT', `오늘 광고 보너스(${limit}회)를 모두 받았습니다. 내일 0시에 초기화됩니다.`, { limit, used });
      }
      bonus = await getNumber('ad_bonus_points', 30, conn);
    }
    let adId;
    try {
      const [ins] = await conn.query(
        'INSERT INTO ad_logs (user_id, placement, revenue_won, session_id) VALUES (?, ?, ?, ?)',
        [userId, claims.pl, revenue, claims.jti]
      );
      adId = Number(ins.insertId);
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'AD_ALREADY_USED', '이미 사용된 광고 세션입니다.');
      throw e;
    }
    if (bonus > 0) {
      await conn.query("INSERT INTO point_ledger (user_id, delta, reason) VALUES (?, ?, 'ad_bonus')", [userId, bonus]);
    }
    const balance = await points.getBalance(conn, userId);
    await conn.commit();
    return { id: adId, placement: claims.pl, bonusPoints: bonus, balance };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

/**
 * 프리미엄: 광고 없이 오늘의 보너스 받기. 하루 횟수(ad_bonus_daily_limit)와 1회 포인트(ad_bonus_points)는 광고 보너스와 같다.
 * 같은 하루 한도를 쓰도록 ad_logs 에 reward_bonus 로 남기되, 광고를 보지 않았으므로 수익은 0원·세션 없음.
 */
async function premiumBonus(userId) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await points.lockUser(conn, userId);
    if (!(await points.isPremium(conn, userId))) {
      throw new HttpError(403, 'PREMIUM_REQUIRED', '광고 없이 보너스를 받는 건 프리미엄 혜택이에요. 광고를 보고 받아 주세요.');
    }
    const limit = await getNumber('ad_bonus_daily_limit', undefined, conn);
    const used = await points.adBonusUsedToday(conn, userId);
    if (used >= limit) {
      throw new HttpError(403, 'DAILY_AD_LIMIT', `오늘 보너스(${limit}회)를 모두 받았습니다. 내일 0시에 초기화됩니다.`, { limit, used });
    }
    const bonus = await getNumber('ad_bonus_points', 30, conn);
    const [ins] = await conn.query("INSERT INTO ad_logs (user_id, placement, revenue_won, session_id) VALUES (?, 'reward_bonus', 0, NULL)", [userId]);
    await conn.query("INSERT INTO point_ledger (user_id, delta, reason) VALUES (?, ?, 'ad_bonus')", [userId, bonus]);
    const balance = await points.getBalance(conn, userId);
    await conn.commit();
    return { id: Number(ins.insertId), placement: 'reward_bonus', bonusPoints: bonus, balance, premium: true };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

module.exports = { PLACEMENTS, startAd, completeAd, premiumBonus };
