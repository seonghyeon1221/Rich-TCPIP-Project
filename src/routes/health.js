'use strict';
const express = require('express');
const { checkDb } = require('../db');
const pkg = require('../../package.json');

const router = express.Router();

// 서버 생존 확인 (DB 미사용) — 앱/로드밸런서의 기본 ping 용
router.get('/', (req, res) => {
  res.json({
    status: 'ok',
    service: pkg.name,
    version: pkg.version,
    uptimeSec: Math.round(process.uptime()),
    time: new Date().toISOString(),
  });
});

// DB 연결 + 스키마 점검 — 비즈니스 데이터(카테고리 등)는 절대 노출하지 않는다
router.get('/db', async (req, res) => {
  const db = await checkDb();
  res.status(db.ok ? 200 : 503).json({ status: db.ok ? 'ok' : 'error', db });
});

module.exports = router;
