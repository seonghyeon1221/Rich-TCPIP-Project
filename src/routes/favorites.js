'use strict';
const express = require('express');
const { asyncHandler, HttpError } = require('../errors');
const { requireAuth, requireLocalNetwork } = require('../middleware/auth');
const { requireGroupMember } = require('../middleware/group');
const feedback = require('../services/feedback');
const stats = require('../services/stats');

// 내 단골 도우미 (요청자가 완료된 요청에서 즐겨찾기 한 도우미). 추가는 POST /requests/:id/favorite
const router = express.Router();
router.use(requireAuth, requireLocalNetwork, requireGroupMember);

router.get('/', asyncHandler(async (req, res) => {
  res.json(await feedback.listFavorites(req.ctx.userId, req.ctx.groupId, stats.publicStats, stats.getHelperStats));
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  if (!/^[1-9][0-9]{0,17}$/.test(req.params.id)) throw new HttpError(404, 'NOT_FOUND', '단골 도우미를 찾을 수 없어요.');
  res.json(await feedback.removeFavorite(req.ctx.userId, req.params.id));
}));

module.exports = router;
