'use strict';
const express = require('express');
const { asyncHandler } = require('../errors');
const { requireAuth, requireLocalNetwork } = require('../middleware/auth');
const { requireGroupMember } = require('../middleware/group');
const svc = require('../services/requests');

const router = express.Router();
router.use(requireAuth, requireLocalNetwork, requireGroupMember);

// 내가 볼 수 있는 카테고리만 (성별 전용 카테고리는 해당 성별에게만 — 다른 성별 응답에는 흔적도 없다)
router.get('/', asyncHandler(async (req, res) => {
  res.json({ categories: await svc.listCategories(req.ctx.gender) });
}));

module.exports = router;
