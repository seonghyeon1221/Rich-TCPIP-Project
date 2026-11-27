'use strict';
const express = require('express');
const helmet = require('helmet');
const config = require('./config');
const { HttpError, asyncHandler } = require('./errors');
const { rateLimit } = require('./middleware/auth');
const devCors = require('./middleware/devcors');
const healthRoutes = require('./routes/health');
const authRoutes = require('./routes/auth');
const groupRoutes = require('./routes/groups');
const meRoutes = require('./routes/me');
const categoryRoutes = require('./routes/categories');
const requestRoutes = require('./routes/requests');
const favoriteRoutes = require('./routes/favorites');
const notificationRoutes = require('./routes/notifications');
const pointRoutes = require('./routes/points');
const membershipRoutes = require('./routes/membership');
const safetyRoutes = require('./routes/safety');
const legalRoutes = require('./routes/legal');
const shopRoutes = require('./routes/shop');
const web = require('./web');
const profile = require('./services/profile');
const { requireAuth } = require('./middleware/auth');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet(web.helmetOptions)); // 웹 앱(Flutter)이 돌아가도록 조정한 보안 헤더 — src/web.js 참고
  app.use(devCors);

  // 프로필 사진 올리기: JSON 이 아니라 사진 파일 그대로 받는다 (최대 2MB). 일반 JSON 제한(100kb)보다 먼저 둬야 한다.
  // 형식은 서버가 파일 앞부분으로 직접 확인한다 (services/profile.js)
  app.put('/me/avatar', requireAuth, rateLimit({ max: config.rate.strict }),
    express.raw({ type: () => true, limit: profile.AVATAR_MAX_BYTES }),
    asyncHandler(async (req, res) => res.json(await profile.setAvatar(req.auth.userId, req.body))));

  app.use(express.json({ limit: '100kb' }));

  // 간단한 요청 로그 (메서드 경로 상태코드 소요시간) — 본문/토큰/쿼리스트링(위치 좌표 등)은 기록하지 않는다
  app.use((req, res, next) => {
    const t = Date.now();
    res.on('finish', () => {
      console.log(`${new Date().toISOString()} ${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${Date.now() - t}ms`);
    });
    next();
  });

  // 크롬용 웹 앱 (app/build/web 이 있을 때만). 정적 파일만 내주고, 없는 경로는 아래 API 로 넘어간다
  web.mountWeb(app);

  // 프로필 사진 파일 (무작위 이름이라 추측 불가. 형식이 맞는 이름만 내준다)
  app.use('/avatars', (req, res, next) => (profile.AVATAR_FILE_RE.test(req.path.slice(1)) ? next() : res.status(404).json({ error: { code: 'NOT_FOUND', message: '사진을 찾을 수 없습니다.' } })),
    express.static(profile.AVATAR_DIR, { maxAge: '30d', immutable: true, index: false, dotfiles: 'deny' }));

  app.use('/health', healthRoutes);
  app.use('/legal', rateLimit({ max: config.rate.normal }), legalRoutes);
  app.use('/auth', rateLimit({ max: config.auth.rateLimitPerMin }), authRoutes);
  app.use('/groups', groupRoutes);
  app.use('/me', meRoutes);
  app.use('/categories', categoryRoutes);
  app.use('/requests', requestRoutes);
  app.use('/favorites', favoriteRoutes);
  app.use('/notifications', notificationRoutes);
  app.use('/shop', shopRoutes); // 포인트 상점: 기프티콘 교환 / 보관함
  app.use('/', pointRoutes); // /points, /points/history, /ads/*, /exchanges
  app.use('/', membershipRoutes); // /membership, /premium/*, PUT /me/emoji
  app.use('/', safetyRoutes); // /reports, /blocks

  // 404
  app.use((req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: `경로를 찾을 수 없습니다: ${req.method} ${req.path}` } });
  });

  // 에러 핸들러 (표준 에러 포맷, 내부 정보 미노출)
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.extra || {}) } });
    }
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'BAD_JSON', message: '잘못된 JSON 형식입니다.' } });
    }
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: { code: 'TOO_LARGE', message: '요청이 너무 큽니다.' } });
    }
    console.error('[error]', err);
    res.status(500).json({ error: { code: 'INTERNAL', message: '서버 오류가 발생했습니다.' } });
  });

  return app;
}

module.exports = { createApp };
