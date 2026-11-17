'use strict';
const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../errors');
const { num, fail, GROUP_NAME_RE } = require('../validate');
const { requireAuth, requireLocalNetwork } = require('../middleware/auth');
const { getNetworkState, joinGroup, setAlias } = require('../services/groups');

const router = express.Router();
router.use(requireAuth, requireLocalNetwork);

// 현재 네트워크의 그룹 상태 조회 (member / join_available / no_group)
router.post('/check', asyncHandler(async (req, res) => {
  res.json(await getNetworkState(pool, req.auth.userId, req.network));
}));

// 그룹 가입 ("가입하시겠습니까?" 에서 예). 그룹이 없으면 새로 만든다.
// 그룹 이름은 서버가 위치(동네 단위)를 보고 자동으로 정한다. 선택: { lat, lng } (이름 생성에만 쓰이고 저장되지 않는다)
// 예전 클라이언트가 보내는 name 은 무시한다.
router.post('/join', asyncHandler(async (req, res) => {
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  let loc = null;
  if (b.lat !== undefined || b.lng !== undefined) {
    if (b.lat === undefined || b.lng === undefined) throw fail('lat, lng 는 함께 보내야 합니다.');
    loc = { lat: num(b.lat, 'lat', { min: -90, max: 90 }), lng: num(b.lng, 'lng', { min: -180, max: 180 }) };
  }
  const result = await joinGroup(req.auth.userId, req.network, loc);
  res.status(result.joined ? 201 : 200).json(result);
}));

// 내가 보는 그룹 이름 바꾸기 (나에게만 보인다). { name: "우리 기숙사" } / 기본 이름으로 되돌리기: { name: null }
router.put('/alias', asyncHandler(async (req, res) => {
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (!('name' in b)) throw fail('name 이 필요합니다. (기본 이름으로 되돌리려면 null)');
  let name = null;
  if (b.name !== null) {
    if (typeof b.name !== 'string') throw fail('name 은(는) 문자열 또는 null 이어야 합니다.');
    const t = b.name.trim().replace(/\s+/g, ' ');
    if (t !== '') {
      if (!GROUP_NAME_RE.test(t)) throw fail('그룹 이름은 한글/영문/숫자/공백/_/- 2~30자로 입력해 주세요.');
      name = t;
    }
  }
  res.json({ group: await setAlias(req.auth.userId, req.network, name) });
}));

module.exports = router;
