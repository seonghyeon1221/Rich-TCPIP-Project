'use strict';
const express = require('express');
const { pool } = require('../db');
const { asyncHandler, HttpError } = require('../errors');
const { body, num, one, fail } = require('../validate');
const { requireAuth } = require('../middleware/auth');
const svc = require('../services/notifications');

const router = express.Router();
router.use(requireAuth);

const CODE_RE = /^[a-z0-9_]{1,30}$/;

async function myGender(userId) {
  const [rows] = await pool.query('SELECT gender FROM users WHERE id = ?', [userId]);
  return rows[0].gender; // 서버 내부 판단용 — 응답에는 넣지 않는다
}

// ---- 카테고리별 알림 설정 (기본: 전부 켜짐)
router.get('/settings', asyncHandler(async (req, res) => {
  res.json({ categories: await svc.getSettings(req.auth.userId, await myGender(req.auth.userId)) });
}));

// { settings: { errand: false, study: true } }  부분 변경  또는  { all: false }  전체 끄기/켜기
router.put('/settings', asyncHandler(async (req, res) => {
  const b = body(req);
  const hasSettings = b.settings !== undefined;
  const hasAll = b.all !== undefined;
  if (hasSettings === hasAll) throw fail('settings 또는 all 중 하나만 보내세요.');

  let input;
  if (hasAll) {
    if (typeof b.all !== 'boolean') throw fail('all 은 true/false 여야 합니다.');
    input = { all: b.all };
  } else {
    const s = b.settings;
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw fail('settings 는 { 카테고리코드: true/false } 객체여야 합니다.');
    const entries = Object.entries(s);
    if (!entries.length || entries.length > 30) throw fail('settings 는 1~30개 항목이어야 합니다.');
    for (const [code, on] of entries) {
      if (!CODE_RE.test(code)) throw new HttpError(400, 'UNKNOWN_CATEGORY', `알 수 없는 카테고리입니다: ${code.slice(0, 30)}`);
      if (typeof on !== 'boolean') throw fail(`${code} 값은 true/false 여야 합니다.`);
    }
    input = { changes: s };
  }
  res.json({ categories: await svc.updateSettings(req.auth.userId, await myGender(req.auth.userId), input) });
}));

// ---- 알림 목록 (오프라인일 때 놓친 알림 확인)
router.get('/', asyncHandler(async (req, res) => {
  const q = req.query;
  const unread = one(q, 'unreadOnly');
  if (unread !== undefined && unread !== 'true' && unread !== 'false') throw fail('unreadOnly 는 true|false 여야 합니다.');
  const limit = one(q, 'limit') === undefined ? 30 : num(one(q, 'limit'), 'limit', { min: 1, max: 50, int: true });
  const before = one(q, 'before') === undefined ? null : num(one(q, 'before'), 'before', { min: 1, max: Number.MAX_SAFE_INTEGER, int: true });
  res.json(await svc.listNotifications(req.auth.userId, { unreadOnly: unread === 'true', limit, before }));
}));

// { ids: [1,2,3] } 또는 { all: true }
router.post('/read', asyncHandler(async (req, res) => {
  const b = body(req);
  if ((b.ids === undefined) === (b.all === undefined)) throw fail('ids 또는 all 중 하나만 보내세요.');
  if (b.all !== undefined) {
    if (b.all !== true) throw fail('all 은 true 여야 합니다.');
    return res.json(await svc.markRead(req.auth.userId, null));
  }
  if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 100 || !b.ids.every((i) => Number.isSafeInteger(i) && i > 0)) {
    throw fail('ids 는 1~100개의 양의 정수 배열이어야 합니다.');
  }
  res.json(await svc.markRead(req.auth.userId, b.ids));
}));

module.exports = router;
