'use strict';
const express = require('express');
const config = require('../config');
const { asyncHandler, HttpError } = require('../errors');
const { body, str, num, one, fail } = require('../validate');
const { requireAuth, requireLocalNetwork, rateLimit } = require('../middleware/auth');
const { requireGroupMember } = require('../middleware/group');
const svc = require('../services/requests');
const completion = require('../services/completion');

const router = express.Router();
router.use(requireAuth, requireLocalNetwork, requireGroupMember);

const CODE_RE = /^[a-z0-9_]{1,30}$/;
const SCOPES = ['open', 'requested', 'helping'];
const STATUSES = ['waiting', 'accepted', 'in_progress', 'completed', 'cancelled', 'expired'];

const idParam = (req) => {
  if (!/^[1-9][0-9]{0,17}$/.test(req.params.id)) throw svc.notFound();
  return req.params.id;
};
const latLng = (lat, lng, required) => {
  if (lat === undefined && lng === undefined && !required) return null;
  if (lat === undefined || lng === undefined) throw fail('lat, lng 는 함께 보내야 합니다.');
  return { lat: num(lat, 'lat', { min: -90, max: 90 }), lng: num(lng, 'lng', { min: -180, max: 180 }) };
};

// 요청 등록 (보상 포인트는 서버 기본값 고정 — 클라이언트 값은 무시)
router.post('/', rateLimit({ max: config.limits.requestCreatePerMin }), asyncHandler(async (req, res) => {
  const b = body(req);
  const title = str(b, 'title', { min: 2, max: 100, label: '제목' });
  let description = null;
  if (b.description !== undefined && b.description !== null) {
    if (typeof b.description !== 'string' || b.description.length > 1000) throw fail('설명은 1000자 이하 문자열이어야 합니다.');
    description = b.description.trim() || null;
  }
  const categoryCode = str(b, 'category', { min: 1, max: 30, label: '카테고리' });
  if (!CODE_RE.test(categoryCode)) throw new HttpError(400, 'UNKNOWN_CATEGORY', `알 수 없는 카테고리입니다: ${categoryCode}`);
  const loc = latLng(b.lat, b.lng, true);
  const expiresInMinutes = b.expiresInMinutes === undefined ? 120 : num(b.expiresInMinutes, 'expiresInMinutes', { min: 10, max: 1440, int: true });
  const request = await svc.createRequest(req.ctx, { categoryCode, title, description, lat: loc.lat, lng: loc.lng, expiresInMinutes });
  res.status(201).json({ request });
}));

// 목록 / 검색
router.get('/', asyncHandler(async (req, res) => {
  const q = req.query;
  const scope = one(q, 'scope') ?? 'open';
  if (!SCOPES.includes(scope)) throw fail(`scope 는 ${SCOPES.join('|')} 중 하나여야 합니다.`);
  const status = one(q, 'status');
  if (status !== undefined && !STATUSES.includes(status)) throw fail(`status 는 ${STATUSES.join('|')} 중 하나여야 합니다.`);
  const sort = one(q, 'sort') ?? 'recent';
  if (!['recent', 'distance'].includes(sort)) throw fail('sort 는 recent|distance 중 하나여야 합니다.');

  const loc = latLng(one(q, 'lat'), one(q, 'lng'), false);
  if (sort === 'distance' && !loc) throw fail('거리순 정렬에는 lat, lng 가 필요합니다.');
  const radiusRaw = one(q, 'radiusKm');
  if (radiusRaw !== undefined && !loc) throw fail('radiusKm 에는 lat, lng 가 필요합니다.');
  const radiusKm = radiusRaw === undefined ? null : num(radiusRaw, 'radiusKm', { min: 0.1, max: 50 });

  let keyword = one(q, 'q');
  keyword = keyword === undefined ? undefined : keyword.trim();
  if (keyword && keyword.length > 50) throw fail('검색어는 50자 이하여야 합니다.');

  const page = one(q, 'page') === undefined ? 1 : num(one(q, 'page'), 'page', { min: 1, max: 100000, int: true });
  const pageSize = one(q, 'pageSize') === undefined ? 20 : num(one(q, 'pageSize'), 'pageSize', { min: 1, max: 50, int: true });

  let categoryIds;
  const catRaw = one(q, 'category');
  if (catRaw) {
    const codes = [...new Set(catRaw.split(',').map((s) => s.trim()).filter(Boolean))];
    if (codes.length > 10 || codes.some((c) => !CODE_RE.test(c))) {
      throw new HttpError(400, 'UNKNOWN_CATEGORY', `알 수 없는 카테고리입니다: ${catRaw.slice(0, 30)}`);
    }
    categoryIds = (await svc.resolveCategories(req.ctx.gender, codes)).map((c) => c.id);
  }

  res.json(await svc.searchRequests(req.ctx, { scope, status, categoryIds, keyword, loc, radiusKm, sort, page, pageSize }));
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const id = idParam(req);
  const q = req.query;
  const loc = latLng(one(q, 'lat'), one(q, 'lng'), false);
  res.json({ request: await svc.getRequest(req.ctx, id, loc) });
}));

router.post('/:id/accept', asyncHandler(async (req, res) => {
  const id = idParam(req);
  const b = body(req);
  const loc = latLng(b.lat, b.lng, true);
  res.json({ request: await svc.acceptRequest(req.ctx, id, loc) });
}));

router.post('/:id/start', asyncHandler(async (req, res) => {
  res.json({ request: await svc.startRequest(req.ctx, idParam(req)) });
}));

router.post('/:id/withdraw', asyncHandler(async (req, res) => {
  res.json({ request: await svc.withdrawRequest(req.ctx, idParam(req)) });
}));

router.post('/:id/cancel', asyncHandler(async (req, res) => {
  res.json({ request: await svc.cancelRequest(req.ctx, idParam(req)) });
}));

// 요청자: 도우미에게 보여줄 일회용 완료 토큰 (QR 로 표시하거나 NFC 로 전달). {lat,lng} = 요청자의 현재 위치
router.post('/:id/qr', rateLimit({ max: 60 }), asyncHandler(async (req, res) => {
  const id = idParam(req);
  const loc = latLng(body(req).lat, body(req).lng, true);
  res.status(201).json({ qr: await completion.createQr(req.ctx, id, loc) });
}));

// 도우미: 토큰을 스캔/태그한 뒤 제출 {token, lat, lng, method?: 'qr'|'nfc'}
router.post('/:id/complete', rateLimit({ max: 60 }), asyncHandler(async (req, res) => {
  const id = idParam(req);
  const b = body(req);
  const loc = latLng(b.lat, b.lng, true);
  if (b.method !== undefined && b.method !== 'qr' && b.method !== 'nfc') throw fail('method 는 qr|nfc 중 하나여야 합니다.');
  res.json({ request: await completion.completeRequest(req.ctx, id, { token: b.token, lat: loc.lat, lng: loc.lng, method: b.method }) });
}));

module.exports = router;
