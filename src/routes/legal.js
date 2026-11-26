'use strict';
const express = require('express');
const legal = require('../legal/documents');
const { asyncHandler } = require('../errors');
const { requireAuth } = require('../middleware/auth');
const consents = require('../services/consents');

const router = express.Router();

// 약관 문서 목록 (가입 전에도 볼 수 있어야 하므로 로그인/네트워크 검사 없음)
router.get('/', (req, res) => {
  res.json({ version: legal.VERSION, documents: legal.list() });
});

// 내가 지금 약관 버전에 동의했는지 (재동의 필요 여부)
router.get('/status', requireAuth, asyncHandler(async (req, res) => {
  res.json(await consents.status(req.auth.userId));
}));

// 새 버전 약관에 동의 { terms, privacy, location: <현재 버전>, marketing?: boolean }
router.post('/consent', requireAuth, asyncHandler(async (req, res) => {
  res.json(await consents.agree(req.auth.userId, req.body));
}));

module.exports = router;
