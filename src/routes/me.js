'use strict';
const express = require('express');
const config = require('../config');
const { pool } = require('../db');
const { HttpError, asyncHandler } = require('../errors');
const hub = require('../realtime/hub');
const { requireAuth, rateLimit } = require('../middleware/auth');
const push = require('../services/push');
const { getUsage } = require('../services/limits');
const { getBalance } = require('../services/points');
const stats = require('../services/stats');
const feedback = require('../services/feedback');
const consents = require('../services/consents');
const account = require('../services/account');
const { body, password: pwField, fail } = require('../validate');

const profile = require('../services/profile');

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
            u.total_help_count, u.trust_score, u.emoji, u.premium_until, u.hide_from_ranking, u.avatar,
            DATE_ADD(u.nickname_changed_at, INTERVAL ${profile.NICKNAME_CHANGE_DAYS} DAY) AS nick_next,
            (u.nickname_changed_at IS NULL OR DATE_ADD(u.nickname_changed_at, INTERVAL ${profile.NICKNAME_CHANGE_DAYS} DAY) <= NOW()) AS nick_can,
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
    avatarUrl: profile.avatarUrl(u.avatar), // 프로필 사진 (없으면 null)
    nicknameChange: profile.nicknameStatus(u), // 닉네임은 30일에 한 번 { canChange, nextAvailableAt }
    totalHelpCount: Number(u.total_help_count),
    trustScore: Number(u.trust_score),
    hideFromRanking: Number(u.hide_from_ranking) === 1,
    consentNeeded: (await consents.missingRequired(pool, req.auth.userId)).length > 0, // 약관 버전이 올라가서 다시 동의가 필요한지
    groups: groups.map((g) => ({ id: Number(g.id), name: g.alias || g.name, defaultName: g.name, customName: g.alias || null })),
    points: await getBalance(pool, req.auth.userId),
    limits: await getUsage(pool, req.auth.userId), // 오늘 사용량 (요청 등록 / 도움 수락)
  });
}));

// 닉네임 바꾸기 { nickname } — 30일에 한 번 (처음 한 번은 바로)
router.put('/nickname', requireAuth, rateLimit({ max: config.rate.strict }), asyncHandler(async (req, res) => {
  res.json(await profile.changeNickname(req.auth.userId, body(req).nickname));
}));

// 프로필 사진 지우기 (올리기는 app.js 의 PUT /me/avatar — 사진 파일을 그대로 받아야 해서 따로 둔다)
router.delete('/avatar', requireAuth, rateLimit({ max: config.rate.strict }), asyncHandler(async (req, res) => {
  res.json(await profile.removeAvatar(req.auth.userId));
}));

// 내 도우미 타율 + 업적 배지
router.get('/stats', requireAuth, asyncHandler(async (req, res) => {
  res.json(await stats.getMyStats(req.auth.userId));
}));

// 그룹 랭킹에서 내 닉네임 숨기기 { hidden: true|false }
router.put('/ranking-visibility', requireAuth, rateLimit({ max: config.rate.strict }), asyncHandler(async (req, res) => {
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (typeof b.hidden !== 'boolean') throw new HttpError(400, 'VALIDATION', 'hidden 은(는) true 또는 false 여야 합니다.');
  await pool.query('UPDATE users SET hide_from_ranking = ? WHERE id = ?', [b.hidden ? 1 : 0, req.auth.userId]);
  res.json({ hideFromRanking: b.hidden });
}));

// 내가 받은 후기 (본문은 나에게만 보인다. 누가 썼는지는 알려 주지 않는다)
router.get('/reviews', requireAuth, asyncHandler(async (req, res) => {
  res.json({ rating: await feedback.ratingOf(req.auth.userId), items: await feedback.listReceived(req.auth.userId, 20) });
}));

// 비밀번호 변경 { currentPassword, newPassword } — 성공하면 이 기기를 뺀 다른 기기는 모두 로그아웃된다
router.put('/password', requireAuth, rateLimit({ max: config.rate.strict }), asyncHandler(async (req, res) => {
  const b = body(req);
  const current = typeof b.currentPassword === 'string' ? b.currentPassword : '';
  const next = pwField(b, 'newPassword');
  res.json(await account.changePassword(req.auth, current, next));
}));

// 탈퇴 { password, confirm: true } — 개인정보는 바로 지우고 기록은 익명으로 남긴다 (services/account.js)
router.delete('/', requireAuth, rateLimit({ max: config.rate.strict }), asyncHandler(async (req, res) => {
  const b = body(req);
  if (b.confirm !== true) throw fail('탈퇴 확인(confirm)이 필요합니다.');
  res.json(await account.deleteAccount(req.auth, typeof b.password === 'string' ? b.password : ''));
}));

// 로그인된 내 기기 목록 (이 기기 표시 포함). 기기 id 는 내 기기끼리만 쓰는 번호이며, 다른 사람의 기기는 볼 수 없다.
router.get('/devices', requireAuth, asyncHandler(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT id, device_name, last_seen_at, created_at FROM devices
      WHERE user_id = ? AND refresh_token_hash IS NOT NULL ORDER BY last_seen_at DESC, id DESC`,
    [req.auth.userId]
  );
  res.json({
    maxDevices: config.auth.maxDevices,
    devices: rows.map((d) => ({
      id: Number(d.id),
      name: d.device_name || '알 수 없는 기기',
      lastSeenAt: d.last_seen_at,
      current: Number(d.id) === Number(req.auth.deviceId),
    })),
  });
}));

// 다른 기기 로그아웃 (그 기기의 자동 로그인 해제 + 실시간 연결 끊기). 이 기기는 로그아웃 버튼으로.
router.delete('/devices/:id', requireAuth, asyncHandler(async (req, res) => {
  if (!/^\d{1,18}$/.test(req.params.id)) throw new HttpError(400, 'VALIDATION', '기기 번호가 올바르지 않습니다.');
  const id = Number(req.params.id);
  if (id === Number(req.auth.deviceId)) {
    throw new HttpError(400, 'CURRENT_DEVICE', '지금 쓰는 기기는 로그아웃 버튼으로 로그아웃해 주세요.');
  }
  const [r] = await pool.query(
    'UPDATE devices SET refresh_token_hash = NULL WHERE id = ? AND user_id = ? AND refresh_token_hash IS NOT NULL',
    [id, req.auth.userId]
  );
  if (!r.affectedRows) throw new HttpError(404, 'NOT_FOUND', '해당 기기를 찾을 수 없습니다.');
  hub.closeDevice(id);
  await push.forgetDevice(id);
  res.json({ ok: true });
}));

// 푸시 알림 토큰 등록/갱신 (이 기기 한 개). 앱이 FCM 토큰을 받거나 바뀔 때마다 호출
const TOKEN_RE = /^[A-Za-z0-9_:.\-]{20,512}$/;
router.put('/push-token', requireAuth, rateLimit({ max: config.rate.normal }), asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (typeof b.token !== 'string' || !TOKEN_RE.test(b.token)) throw new HttpError(400, 'VALIDATION', '푸시 토큰 형식이 올바르지 않습니다.');
  if (b.platform !== 'android' && b.platform !== 'ios') throw new HttpError(400, 'VALIDATION', 'platform 은 android 또는 ios 여야 합니다.');
  await push.registerToken(req.auth.userId, req.auth.deviceId, b.token, b.platform);
  res.json({ ok: true, pushEnabled: push.enabled() });
}));

// 이 기기의 푸시 토큰 삭제 (푸시 끄기 / 로그아웃 직전)
router.delete('/push-token', requireAuth, rateLimit({ max: config.rate.normal }), asyncHandler(async (req, res) => {
  await push.forgetDevice(req.auth.deviceId);
  res.json({ ok: true });
}));

// 내 기기들에 시험 푸시 보내기 (설정 확인용). 내 기기에만 간다
router.post('/push-test', requireAuth, rateLimit({ max: config.rate.strict }), asyncHandler(async (req, res) => {
  if (!push.enabled()) throw new HttpError(409, 'PUSH_DISABLED', '서버에 푸시 설정(FCM)이 되어 있지 않습니다.');
  const sent = await push.sendToUsers([req.auth.userId], { title: '리치 시험 알림', body: '푸시 알림이 잘 도착했어요.', data: { kind: 'test' }, collapseKey: 'push-test' });
  res.json({ sent });
}));

module.exports = router;
