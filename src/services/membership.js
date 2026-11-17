'use strict';
const { pool } = require('../db');
const { iso } = require('../utils/time');

/**
 * 등급(브론즈→실버→골드→플래티넘)은 "누적 도움 완료 횟수"로 자동 결정된다.
 * 도움이 완료되는 트랜잭션 안에서 recomputeTier 를 호출해 누적 횟수 +1 과 승급이 항상 함께 반영된다.
 * 누적 횟수는 줄지 않으므로 등급이 내려가는 일은 없다.
 */
async function recomputeTier(conn, userId) {
  const [[u]] = await conn.query('SELECT tier_code, total_help_count FROM users WHERE id = ? FOR UPDATE', [userId]);
  const [[t]] = await conn.query(
    'SELECT code, name FROM membership_tiers WHERE min_help_count <= ? ORDER BY min_help_count DESC LIMIT 1',
    [Number(u.total_help_count)]
  );
  if (!t || t.code === u.tier_code) return null;
  await conn.query('UPDATE users SET tier_code = ? WHERE id = ?', [t.code, userId]);
  return { from: u.tier_code, to: t.code, toName: t.name };
}

async function getMembership(userId) {
  const [[u]] = await pool.query(
    `SELECT u.tier_code, u.total_help_count, u.premium_until, u.emoji,
            (u.premium_until IS NOT NULL AND u.premium_until > NOW()) AS premium_active
       FROM users u WHERE u.id = ?`,
    [userId]
  );
  const [tiers] = await pool.query('SELECT code, name, min_help_count, daily_request_limit FROM membership_tiers ORDER BY min_help_count');
  const total = Number(u.total_help_count);
  const premium = Number(u.premium_active) === 1;
  const idx = tiers.findIndex((t) => t.code === u.tier_code);
  const cur = tiers[idx];
  const next = idx >= 0 && idx < tiers.length - 1 ? tiers[idx + 1] : null;
  return {
    tier: { code: cur.code, name: cur.name, dailyRequestLimit: premium ? null : Number(cur.daily_request_limit) },
    totalHelpCount: total,
    next: next
      ? { code: next.code, name: next.name, minHelpCount: Number(next.min_help_count), remaining: Math.max(0, Number(next.min_help_count) - total) }
      : null,
    premium: { active: premium, until: premium ? iso(u.premium_until) : null },
    tiers: tiers.map((t) => ({
      code: t.code, name: t.name, minHelpCount: Number(t.min_help_count), dailyRequestLimit: Number(t.daily_request_limit),
      current: t.code === cur.code,
    })),
  };
}

module.exports = { recomputeTier, getMembership };
