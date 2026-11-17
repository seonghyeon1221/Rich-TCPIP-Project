'use strict';
const config = require('../config');
const express = require('express');
const { asyncHandler } = require('../errors');
const { body, str, fail } = require('../validate');
const { requireAuth, rateLimit } = require('../middleware/auth');
const membership = require('../services/membership');
const premium = require('../services/premium');

const router = express.Router();
// ※ '/' 에 마운트되므로 라우트마다 requireAuth (없는 경로가 401 이 되지 않게)

router.get('/membership', requireAuth, asyncHandler(async (req, res) => {
  res.json(await membership.getMembership(req.auth.userId));
}));

router.get('/premium', requireAuth, asyncHandler(async (req, res) => {
  res.json(await premium.getInfo(req.auth.userId));
}));

// {plan: 'month'|'year'} → 결제 대기 주문
router.post('/premium/checkout', requireAuth, rateLimit({ max: config.rate.strict }), asyncHandler(async (req, res) => {
  const plan = str(body(req), 'plan', { min: 1, max: 10, label: 'plan' });
  const r = await premium.checkout(req.auth.userId, plan);
  res.status(r.created ? 201 : 200).json({ order: r.order });
}));

// {orderNo} → (모의) 결제 완료
router.post('/premium/confirm', requireAuth, rateLimit({ max: config.rate.strict }), asyncHandler(async (req, res) => {
  const orderNo = str(body(req), 'orderNo', { min: 1, max: 64, label: 'orderNo' });
  res.json({ premium: await premium.confirm(req.auth.userId, orderNo) });
}));

// {emoji: '🔥' | null} 프리미엄 전용
router.put('/me/emoji', requireAuth, rateLimit({ max: config.rate.normal }), asyncHandler(async (req, res) => {
  const b = body(req);
  if (b.emoji !== null && typeof b.emoji !== 'string') throw fail('emoji 는 문자열 또는 null 이어야 합니다.');
  res.json({ premium: await premium.setEmoji(req.auth.userId, b.emoji) });
}));

module.exports = router;
