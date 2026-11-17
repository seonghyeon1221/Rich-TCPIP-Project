'use strict';
const express = require('express');
const { pool } = require('../db');
const { HttpError, asyncHandler } = require('../errors');
const { requireAuth } = require('../middleware/auth');
const { getUsage } = require('../services/limits');
const { getBalance } = require('../services/points');

const router = express.Router();

// 이름 마스킹: 홍길동 → 홍*동, 홍길 → 홍*
function maskName(name) {
  const chars = [...name];
  if (chars.length <= 1) return name;
  if (chars.length === 2) return `${chars[0]}*`;
  return chars[0] + '*'.repeat(chars.length - 2) + chars[chars.length - 1];
}

// 내 정보. 성별(gender)은 서버 내부 판단용이라 응답에 넣지 않는다 (히든 카테고리 존재 단서 차단)
router.get('/', requireAuth, asyncHandler(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT u.id, u.nickname, u.real_name, u.tier_code, t.name AS tier_name, t.daily_request_limit,
            u.total_help_count, u.trust_score, u.emoji, u.premium_until,
            (u.premium_until IS NOT NULL AND u.premium_until > NOW()) AS premium_active
       FROM users u JOIN membership_tiers t ON t.code = u.tier_code
      WHERE u.id = ?`,
    [req.auth.userId]
  );
  if (!rows.length) throw new HttpError(404, 'NOT_FOUND', '사용자를 찾을 수 없습니다.');
  const u = rows[0];
  const premium = Number(u.premium_active) === 1;

  const [groups] = await pool.query(
    `SELECT g.id, g.name, m.alias FROM group_members m JOIN local_groups g ON g.id = m.group_id
      WHERE m.user_id = ? ORDER BY m.joined_at`,
    [req.auth.userId]
  );

  res.json({
    id: Number(u.id),
    nickname: u.nickname,
    maskedName: maskName(u.real_name),
    tier: { code: u.tier_code, name: u.tier_name, dailyRequestLimit: premium ? null : Number(u.daily_request_limit) },
    premium: { active: premium, until: premium ? u.premium_until : null },
    emoji: premium ? u.emoji : null, // 움직이는 이모티콘은 프리미엄 전용
    totalHelpCount: Number(u.total_help_count),
    trustScore: Number(u.trust_score),
    groups: groups.map((g) => ({ id: Number(g.id), name: g.alias || g.name, defaultName: g.name, customName: g.alias || null })),
    points: await getBalance(pool, req.auth.userId),
    limits: await getUsage(pool, req.auth.userId), // 오늘 사용량 (요청 등록 / 도움 수락)
  });
}));

module.exports = router;
