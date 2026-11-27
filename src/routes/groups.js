'use strict';
const express = require('express');
const { pool } = require('../db');
const { asyncHandler, HttpError } = require('../errors');
const { fail, GROUP_NAME_RE } = require('../validate');
const { requireAuth, requireLocalNetwork } = require('../middleware/auth');
const { getNetworkState, joinGroup, setAlias, touchPresence, listMyGroups, leaveGroup } = require('../services/groups');
const { requireGroupMember } = require('../middleware/group');
const { one } = require('../validate');
const stats = require('../services/stats');

const router = express.Router();
router.use(requireAuth, requireLocalNetwork);

// 현재 네트워크의 그룹 상태 조회 (member / join_available / no_group)
// 앱은 켜져 있는 동안 주기적으로 부른다 → Wi-Fi 가 바뀌면 바로 다른 그룹(또는 가입/생성 안내)으로 전환되고, 접속 중 인원이 갱신된다
router.post('/check', asyncHandler(async (req, res) => {
  await touchPresence(pool, req.auth.deviceId, req.network);
  res.json(await getNetworkState(pool, req.auth.userId, req.network));
}));

// 내가 가입한 Wi-Fi 그룹 목록 (지금 연결된 그룹만 isCurrent = true)
router.get('/mine', asyncHandler(async (req, res) => {
  res.json({ groups: await listMyGroups(req.auth.userId, req.network) });
}));

// 그룹 가입 ("가입하시겠습니까?" 에서 예). 그룹이 없으면 새로 만든다.
// 그룹 이름은 서버가 "Wi-Fi 그룹 A1B2" 같은 일반 이름으로 정한다 (위치는 쓰지 않는다).
// 예전 클라이언트가 보내는 name, lat, lng 는 무시한다.
router.post('/join', asyncHandler(async (req, res) => {
  const result = await joinGroup(req.auth.userId, req.network);
  res.status(result.joined ? 201 : 200).json(result);
}));

// 지금 Wi-Fi 의 그룹에서 나가기 (계정 정보는 그대로, 이 그룹 멤버십만 삭제). 나간 뒤의 네트워크 상태를 함께 돌려준다.
router.post('/leave', asyncHandler(async (req, res) => {
  const result = await leaveGroup(req.auth.userId, req.network);
  res.json({ ...result, network: await getNetworkState(pool, req.auth.userId, req.network) });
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

// 그룹 랭킹: 이 그룹에서 도움을 많이 완료한 순서. ?period=week|month|all (기본 week)
router.get('/ranking', requireGroupMember, asyncHandler(async (req, res) => {
  const period = one(req.query, 'period') ?? 'week';
  if (!Object.keys(stats.PERIODS).includes(period)) throw fail('period 는 week|month|all 중 하나여야 합니다.');
  res.json(await stats.getRanking(req.ctx, period));
}));

// 같은 그룹 멤버의 간략 프로필 (닉네임을 누르면 보이는 카드). ?nickname=… — 다른 그룹·차단 관계·없는 사람은 모두 404
router.get('/profile', requireGroupMember, asyncHandler(async (req, res) => {
  const nickname = (one(req.query, 'nickname') ?? '').trim();
  if (!nickname || nickname.length > 30) throw fail('nickname 이 필요합니다.');
  const profile = await stats.getMemberProfile(req.ctx, nickname);
  if (!profile) throw new HttpError(404, 'NOT_FOUND', '프로필을 볼 수 없는 사용자예요.');
  res.json({ profile });
}));

module.exports = router;
