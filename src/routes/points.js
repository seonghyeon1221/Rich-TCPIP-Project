'use strict';
const config = require('../config');
const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../errors');
const { body, num, one, str, fail } = require('../validate');
const { requireAuth, rateLimit } = require('../middleware/auth');
const points = require('../services/points');
const ads = require('../services/ads');
const exchanges = require('../services/exchanges');

const router = express.Router();
// ※ '/' 에 마운트되므로 router.use(requireAuth) 를 쓰면 없는 경로까지 401 이 된다 → 라우트마다 지정

// ---- 포인트
router.get('/points', requireAuth, asyncHandler(async (req, res) => {
  res.json(await points.getSummary(pool, req.auth.userId));
}));

router.get('/points/history', requireAuth, asyncHandler(async (req, res) => {
  const limit = one(req.query, 'limit') === undefined ? 30 : num(one(req.query, 'limit'), 'limit', { min: 1, max: 50, int: true });
  const before = one(req.query, 'before') === undefined ? null : num(one(req.query, 'before'), 'before', { min: 1, max: Number.MAX_SAFE_INTEGER, int: true });
  res.json(await points.listHistory(pool, req.auth.userId, { limit, before }));
}));

// ---- 광고
router.post('/ads/start', requireAuth, rateLimit({ max: config.rate.normal }), asyncHandler(async (req, res) => {
  const placement = str(body(req), 'placement', { min: 1, max: 30, label: 'placement' });
  if (!ads.PLACEMENTS.includes(placement)) throw fail(`placement 는 ${ads.PLACEMENTS.join('|')} 중 하나여야 합니다.`);
  res.status(201).json({ ad: await ads.startAd(req.auth.userId, placement) });
}));

// 프리미엄: 광고 없이 오늘의 보너스 받기 (하루 한도는 광고 보너스와 같다)
router.post('/ads/premium-bonus', requireAuth, rateLimit({ max: config.rate.normal }), asyncHandler(async (req, res) => {
  res.status(201).json({ ad: await ads.premiumBonus(req.auth.userId) });
}));

router.post('/ads/complete', requireAuth, rateLimit({ max: config.rate.normal }), asyncHandler(async (req, res) => {
  const sessionId = str(body(req), 'sessionId', { min: 10, max: 2048, label: 'sessionId' });
  res.json({ ad: await ads.completeAd(req.auth.userId, sessionId) });
}));

// ---- 환전
router.get('/exchanges', requireAuth, asyncHandler(async (req, res) => {
  res.json({ exchanges: await exchanges.listExchanges(req.auth.userId) });
}));

// { type: 'cash'|'gifticon', points: 1000, adLogId: <환전 직전 시청한 exchange_gate 광고의 id> }
router.post('/exchanges', requireAuth, rateLimit({ max: config.rate.strict }), asyncHandler(async (req, res) => {
  const b = body(req);
  if (b.type !== 'cash' && b.type !== 'gifticon') throw fail('type 은 cash|gifticon 중 하나여야 합니다.');
  const pts = num(b.points, 'points', { min: 1, max: 10_000_000, int: true });
  // 프리미엄은 광고 없이 가능하므로 adLogId 는 선택 (일반 회원이 빼면 서비스에서 403 AD_REQUIRED)
  const adLogId = b.adLogId === undefined || b.adLogId === null ? null : num(b.adLogId, 'adLogId', { min: 1, max: Number.MAX_SAFE_INTEGER, int: true });
  res.status(201).json(await exchanges.createExchange(req.auth.userId, { type: b.type, pts, adLogId }));
}));

module.exports = router;
