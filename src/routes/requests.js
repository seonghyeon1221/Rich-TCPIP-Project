'use strict';
const express = require('express');
const config = require('../config');
const { asyncHandler, HttpError } = require('../errors');
const { body, str, num, one, fail } = require('../validate');
const { requireAuth, requireLocalNetwork, rateLimit } = require('../middleware/auth');
const { requireGroupMember } = require('../middleware/group');
const svc = require('../services/requests');
const completion = require('../services/completion');
const chat = require('../services/chat');
const stats = require('../services/stats');
const feedback = require('../services/feedback');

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
  const request = await svc.createRequest(req.ctx, { categoryCode, title, description, lat: loc.lat, lng: loc.lng, expiresInMinutes, callFavorites: b.callFavorites === true });
  res.status(201).json({ request });
}));

// 내 읽지 않은 채팅 개수 (탭 배지용). '/:id' 보다 먼저 등록해야 한다.
router.get('/chat-unread', asyncHandler(async (req, res) => {
  res.json(await require('../services/chatUnread').summary(req.ctx.userId));
}));

// 실시간 현황판: 우리 동네의 오늘 대기/진행/완료 현황. '/:id' 보다 먼저 등록해야 한다.
router.get('/board', asyncHandler(async (req, res) => {
  res.json(await stats.getBoard(req.ctx));
}));

// 목록 / 검색
router.get('/', asyncHandler(async (req, res) => {
  const q = req.query;
  const scope = one(q, 'scope') ?? 'open';
  if (!SCOPES.includes(scope)) throw fail(`scope 는 ${SCOPES.join('|')} 중 하나여야 합니다.`);
  // status 는 하나 또는 쉼표로 여러 개 (예: waiting,accepted,in_progress)
  const statusRaw = one(q, 'status');
  let status;
  if (statusRaw !== undefined) {
    status = [...new Set(statusRaw.split(',').map((x) => x.trim()).filter(Boolean))];
    if (!status.length || status.some((x) => !STATUSES.includes(x))) throw fail(`status 는 ${STATUSES.join('|')} 중에서 쉼표로 고를 수 있습니다.`);
  }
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

// 이 요청을 수락한 도우미의 타율 (요청자와 그 도우미 본인만). 수락을 확인하기 전에 참고하라고 보여 준다.
router.get('/:id/helper-stats', asyncHandler(async (req, res) => {
  const id = idParam(req);
  const row = await svc.getVisibleRow(req.ctx, id);
  if (!row) throw svc.notFound();
  const isRequester = Number(row.requester_id) === req.ctx.userId;
  const isHelper = row.helper_id !== null && Number(row.helper_id) === req.ctx.userId;
  if (!isRequester && !isHelper) throw svc.notFound(); // 제3자에게는 "없는 요청"과 같은 응답
  if (row.helper_id === null) throw new HttpError(409, 'NO_HELPER', '아직 수락한 도우미가 없습니다.');
  res.json({ stats: stats.publicStats(await stats.getHelperStats(Number(row.helper_id))) });
}));

// 요청자: 대기 중인 내 요청 고치기 { title?, description?, extendMinutes? }
router.patch('/:id', asyncHandler(async (req, res) => {
  const id = idParam(req);
  const b = body(req);
  const patch = {};
  if (b.title !== undefined) patch.title = str(b, 'title', { min: 2, max: 100, label: '제목' });
  if (b.description !== undefined) {
    if (b.description !== null && (typeof b.description !== 'string' || b.description.length > 1000)) throw fail('설명은 1000자 이하 문자열이어야 합니다.');
    patch.description = b.description === null ? null : (b.description.trim() || null);
  }
  if (b.extendMinutes !== undefined) patch.extendMinutes = num(b.extendMinutes, 'extendMinutes', { min: 10, max: 720, int: true });
  res.json({ request: await svc.updateRequest(req.ctx, id, patch) });
}));

// 요청자: 취소/마감된 요청을 같은 내용으로 다시 올리기 { expiresInMinutes?, callFavorites? }
router.post('/:id/repost', rateLimit({ max: config.limits.requestCreatePerMin }), asyncHandler(async (req, res) => {
  const id = idParam(req);
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const expiresInMinutes = b.expiresInMinutes === undefined ? 120 : num(b.expiresInMinutes, 'expiresInMinutes', { min: 10, max: 1440, int: true });
  res.status(201).json({ request: await svc.repostRequest(req.ctx, id, { expiresInMinutes, callFavorites: b.callFavorites === true }) });
}));

// ---------------------------------------------------------------- 도움이 끝난 뒤: 후기 · 팁 · 단골 도우미
router.get('/:id/feedback', asyncHandler(async (req, res) => {
  res.json({ feedback: await feedback.getFeedback(req.ctx, idParam(req)) });
}));

router.post('/:id/review', rateLimit({ max: config.rate.normal }), asyncHandler(async (req, res) => {
  const id = idParam(req);
  const b = body(req);
  const rating = num(b.rating, '별점', { min: 1, max: 5, int: true });
  let comment = null;
  if (b.comment !== undefined && b.comment !== null) {
    if (typeof b.comment !== 'string') throw fail('후기는 문자열이어야 합니다.');
    comment = b.comment.replace(/\s+/g, ' ').trim();
    if (comment.length > 100) throw fail('후기는 100자 이하로 적어 주세요.');
    comment = comment || null;
  }
  res.status(201).json({ feedback: await feedback.submitReview(req.ctx, id, { rating, comment }) });
}));

router.post('/:id/tip', rateLimit({ max: config.rate.strict }), asyncHandler(async (req, res) => {
  const id = idParam(req);
  res.status(201).json({ feedback: await feedback.sendTip(req.ctx, id, num(body(req).points, '팁 포인트', { min: 1, max: 100000, int: true })) });
}));

router.post('/:id/favorite', rateLimit({ max: config.rate.normal }), asyncHandler(async (req, res) => {
  res.status(201).json({ feedback: await feedback.addFavorite(req.ctx, idParam(req)) });
}));

router.delete('/:id/favorite', asyncHandler(async (req, res) => {
  res.json({ feedback: await feedback.removeFavoriteByRequest(req.ctx, idParam(req)) });
}));

router.post('/:id/accept', asyncHandler(async (req, res) => {
  const id = idParam(req);
  const b = body(req);
  const loc = latLng(b.lat, b.lng, true);
  res.json({ request: await svc.acceptRequest(req.ctx, id, loc) });
}));

// 요청자: 도우미의 수락을 확인(수락) / 거절. 확인하면 1:1 채팅이 열리고 도우미가 도움을 시작할 수 있다.
router.post('/:id/confirm', asyncHandler(async (req, res) => {
  res.json({ request: await svc.confirmHelper(req.ctx, idParam(req)) });
}));

router.post('/:id/reject', asyncHandler(async (req, res) => {
  res.json({ request: await svc.rejectHelper(req.ctx, idParam(req)) });
}));

// 1:1 채팅 (요청자 ↔ 도우미). 확인 전에는 409 CHAT_NOT_AVAILABLE
const msgId = (v, name) => {
  if (v === undefined) return undefined;
  if (!/^[1-9][0-9]{0,17}$/.test(v)) throw fail(`${name} 가 올바르지 않습니다.`);
  return v;
};
router.get('/:id/messages', asyncHandler(async (req, res) => {
  const q = req.query;
  const limit = one(q, 'limit') === undefined ? 50 : num(one(q, 'limit'), 'limit', { min: 1, max: 100, int: true });
  res.json(await chat.listMessages(req.ctx, idParam(req), { after: msgId(one(q, 'after'), 'after'), before: msgId(one(q, 'before'), 'before'), limit }));
}));

// 채팅방을 보고 있는 동안 도착한 메시지를 읽음으로 표시 → 내 전체 읽지 않은 개수를 돌려준다
router.post('/:id/messages/read', asyncHandler(async (req, res) => {
  res.json(await chat.markRoomRead(req.ctx, idParam(req)));
}));

router.post('/:id/messages', rateLimit({ max: config.rate.chat }), asyncHandler(async (req, res) => {
  res.status(201).json({ message: await chat.sendMessage(req.ctx, idParam(req), body(req).body) });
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
