'use strict';
const config = require('../config');
const express = require('express');
const { asyncHandler } = require('../errors');
const { body, num } = require('../validate');
const { requireAuth, rateLimit } = require('../middleware/auth');
const shop = require('../services/shop');

const router = express.Router();
router.use(requireAuth);

// 상점 첫 화면 (카테고리, 상품, 잔액, 오늘 교환 횟수)
router.get('/', asyncHandler(async (req, res) => {
  res.json(await shop.getShop(req.auth.userId));
}));

// 교환 { productId, adLogId: 교환 직전 시청한 exchange_gate 광고 id }
// 그룹 가입 여부와 상관없이 교환할 수 있다
router.post('/purchase', rateLimit({ max: config.rate.strict }), asyncHandler(async (req, res) => {
  const b = body(req);
  const productId = num(b.productId, 'productId', { min: 1, max: 4_294_967_295, int: true });
  // 프리미엄은 광고 없이 가능하므로 adLogId 는 선택 (일반 회원이 빼면 서비스에서 403 AD_REQUIRED)
  const adLogId = b.adLogId === undefined || b.adLogId === null ? null : num(b.adLogId, 'adLogId', { min: 1, max: Number.MAX_SAFE_INTEGER, int: true });
  res.status(201).json(await shop.purchase(req.auth.userId, { productId, adLogId }));
}));

// 내 기프티콘 보관함
router.get('/gifticons', asyncHandler(async (req, res) => {
  res.json({ gifticons: await shop.listGifticons(req.auth.userId) });
}));

// 사용 완료 표시 / 되돌리기 { used: true|false }
router.post('/gifticons/:id/used', rateLimit({ max: config.rate.normal }), asyncHandler(async (req, res) => {
  const id = num(req.params.id, 'id', { min: 1, max: Number.MAX_SAFE_INTEGER, int: true });
  const used = body(req).used !== false;
  res.json({ gifticon: await shop.setUsed(req.auth.userId, id, used) });
}));

module.exports = router;
