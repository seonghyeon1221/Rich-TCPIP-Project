'use strict';
const config = require('../config');
const express = require('express');
const { asyncHandler, HttpError } = require('../errors');
const { body, str, num, fail } = require('../validate');
const { requireAuth, requireLocalNetwork, rateLimit } = require('../middleware/auth');
const { requireGroupMember } = require('../middleware/group');
const safety = require('../services/safety');
const { notFound } = require('../services/requests');

const router = express.Router();

const requestId = (v) => {
  if (v === undefined) throw fail('requestId 가 필요합니다.');
  // 숫자 id 만 허용. 형식이 이상한 값도 "없는 요청"과 같은 404 (존재 여부 단서 차단)
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw notFound();
  return v;
};

// ---- 신고 {requestId, reason, detail?, alsoBlock?}  (요청의 참여자만, 상대방은 요청으로만 지정)
router.post('/reports', requireAuth, rateLimit({ max: config.rate.strict }), asyncHandler(async (req, res) => {
  const b = body(req);
  const rid = requestId(b.requestId);
  const reason = str(b, 'reason', { min: 1, max: 20, label: 'reason' });
  if (!safety.REASONS.includes(reason)) throw fail(`reason 은 ${safety.REASONS.join('|')} 중 하나여야 합니다.`);
  let detail = null;
  if (b.detail !== undefined && b.detail !== null) {
    if (typeof b.detail !== 'string' || b.detail.length > 500) throw fail('detail 은 500자 이하 문자열이어야 합니다.');
    detail = b.detail.trim() || null;
  }
  if (b.alsoBlock !== undefined && typeof b.alsoBlock !== 'boolean') throw fail('alsoBlock 은 true/false 여야 합니다.');

  const out = await safety.createReport(req.auth.userId, { requestId: rid, reason, detail });
  if (b.alsoBlock) {
    // 신고는 이미 접수됨. 차단이 안 되는 사정(진행 중 등)이면 이유만 알려준다
    try {
      await safety.blockByRequestAsParticipant(req.auth.userId, rid);
      out.blocked = true;
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      out.blocked = false;
      out.blockError = e.code;
    }
  }
  res.status(201).json(out);
}));

// ---- 차단 {requestId}  (그 요청의 상대방/요청자를 차단. 사용자 id 는 받지도 돌려주지도 않는다)
router.post('/blocks', requireAuth, requireLocalNetwork, requireGroupMember, rateLimit({ max: config.rate.normal }), asyncHandler(async (req, res) => {
  const rid = requestId(body(req).requestId);
  const r = await safety.blockByRequest(req.ctx, rid);
  res.status(r.created ? 201 : 200).json(r);
}));

router.get('/blocks', requireAuth, asyncHandler(async (req, res) => {
  res.json({ blocks: await safety.listBlocks(req.auth.userId) });
}));

router.delete('/blocks/:ref', requireAuth, rateLimit({ max: config.rate.normal }), asyncHandler(async (req, res) => {
  await safety.unblock(req.auth.userId, req.params.ref);
  res.json({ unblocked: true });
}));

module.exports = router;
