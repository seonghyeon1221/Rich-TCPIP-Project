'use strict';
const hub = require('../realtime/hub');
const express = require('express');
const config = require('../config');
const { pool } = require('../db');
const { HttpError, asyncHandler } = require('../errors');
const { body, str, fail, isRealDate, NICKNAME_RE, NAME_RE, DEVICE_UUID_RE } = require('../validate');
const {
  sha256, identityHash, signAccess, signIdentity, verifyIdentity, newRefreshToken,
} = require('../utils/tokens');
const { requireAuth, requireLocalNetwork, rateLimit, assertUserAllowed, SUSPENDED_SQL } = require('../middleware/auth');
const { getNetworkState } = require('../services/groups');

const router = express.Router();

/**
 * 1) 본인인증 (모의)
 * 실서비스에서는 PASS/NICE 같은 본인인증 업체가 이름/생년월일/전화번호/성별을 검증해 돌려준다.
 * 이 프로젝트에서는 클라이언트가 보낸 값을 그대로 쓰되, 이미 가입된 사람이면 "저장된 성별"이 우선한다.
 * → 성별은 최초 인증 시 확정되고 이후 어떤 경로로도 바뀌지 않는다.
 */
router.post('/verify-identity', asyncHandler(async (req, res) => {
  const b = body(req);
  const name = str(b, 'name', { min: 2, max: 20, pattern: NAME_RE, label: '이름(한글/영문 2~20자)' });
  const birth = str(b, 'birth', { min: 8, max: 8, pattern: /^\d{8}$/, label: '생년월일(YYYYMMDD)' });
  if (!isRealDate(birth)) throw fail('생년월일이 올바르지 않습니다.');
  const phone = str(b, 'phone', { min: 10, max: 13, label: '전화번호' }).replace(/-/g, '');
  if (!/^01[016789]\d{7,8}$/.test(phone)) throw fail('전화번호 형식이 올바르지 않습니다.');
  if (b.gender !== 'M' && b.gender !== 'F') throw fail("gender 는 'M' 또는 'F' 여야 합니다.");

  const ih = identityHash(name, birth, phone);
  const [rows] = await pool.query('SELECT gender FROM users WHERE identity_hash = ?', [ih]);
  const alreadyRegistered = rows.length > 0;
  const gender = alreadyRegistered ? rows[0].gender : b.gender;

  res.json({
    verificationToken: signIdentity({ identityHash: ih, gender, realName: name }),
    expiresInSec: config.auth.identityTtlSec,
    alreadyRegistered,
  });
}));

/** 2) 회원가입 (본인인증 토큰 + 닉네임 + 기기 등록) → 토큰 발급 */
router.post('/register', asyncHandler(async (req, res) => {
  const b = body(req);
  const vToken = str(b, 'verificationToken', { min: 20, max: 2000, label: 'verificationToken' });
  const nickname = str(b, 'nickname', { pattern: NICKNAME_RE, label: '닉네임(한글/영문/숫자/_ 2~12자)' });
  const deviceUuid = str(b, 'deviceUuid', { pattern: DEVICE_UUID_RE, label: 'deviceUuid(영문/숫자/- 16~64자)' });

  let claims;
  try {
    claims = verifyIdentity(vToken);
  } catch {
    throw new HttpError(401, 'INVALID_VERIFICATION', '본인인증이 만료되었거나 유효하지 않습니다. 다시 인증해 주세요.');
  }

  const refreshToken = newRefreshToken();
  const conn = await pool.getConnection();
  let userId;
  let deviceId;
  try {
    await conn.beginTransaction();
    const [u] = await conn.query(
      'INSERT INTO users (nickname, real_name, gender, identity_hash, verified_at) VALUES (?, ?, ?, ?, NOW())',
      [nickname, claims.rn, claims.g, claims.ih]
    );
    userId = u.insertId;
    const [d] = await conn.query(
      'INSERT INTO devices (user_id, device_uuid, refresh_token_hash, last_seen_at) VALUES (?, ?, ?, NOW())',
      [userId, deviceUuid, sha256(refreshToken)]
    );
    deviceId = d.insertId;
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    if (e.code === 'ER_DUP_ENTRY') {
      if (String(e.sqlMessage).includes('uq_users_nickname')) {
        throw new HttpError(409, 'NICKNAME_TAKEN', '이미 사용 중인 닉네임입니다.');
      }
      if (String(e.sqlMessage).includes('uq_users_identity')) {
        throw new HttpError(409, 'ALREADY_REGISTERED', '이미 가입된 사용자입니다.');
      }
    }
    throw e;
  } finally {
    conn.release();
  }

  res.status(201).json({
    accessToken: signAccess({ userId, deviceId }),
    expiresInSec: config.auth.accessTtlSec,
    refreshToken,
    user: { id: userId, nickname, tier: 'bronze' },
  });
}));

/**
 * 3) 자동 로그인 — 앱을 켜거나 Wi-Fi 에 접속할 때마다 호출
 * 저장해 둔 리프레시 토큰으로 로그인하고(토큰은 매번 교체), 현재 네트워크의 그룹 상태를 함께 돌려준다.
 *   network.state === 'member'         → 바로 접속 완료
 *   network.state === 'join_available' → "그룹에 가입하시겠습니까?"
 *   network.state === 'no_group'       → "새 그룹을 만들고 가입하시겠습니까?"
 */
router.post('/login', requireLocalNetwork, asyncHandler(async (req, res) => {
  const b = body(req);
  const deviceUuid = str(b, 'deviceUuid', { pattern: DEVICE_UUID_RE, label: 'deviceUuid' });
  const refreshToken = str(b, 'refreshToken', { min: 20, max: 200, label: 'refreshToken' });
  const oldHash = sha256(refreshToken);

  const [rows] = await pool.query(
    `SELECT d.id AS device_id, u.id AS user_id, u.nickname, u.tier_code, u.status, u.suspended_until,
            ${SUSPENDED_SQL},
            (d.last_seen_at IS NOT NULL AND d.last_seen_at >= NOW() - INTERVAL ? DAY) AS fresh
       FROM devices d JOIN users u ON u.id = d.user_id
      WHERE d.device_uuid = ? AND d.refresh_token_hash = ?`,
    [config.auth.refreshTtlDays, deviceUuid, oldHash]
  );
  if (!rows.length) {
    throw new HttpError(401, 'INVALID_REFRESH', '자동 로그인 정보가 올바르지 않습니다. 다시 로그인해 주세요.');
  }
  const r = rows[0];
  if (Number(r.fresh) !== 1) {
    throw new HttpError(401, 'REFRESH_EXPIRED', '오래 접속하지 않아 자동 로그인이 만료되었습니다. 본인인증으로 다시 로그인해 주세요.');
  }
  assertUserAllowed(r);

  // 리프레시 토큰 교체(rotation). 같은 토큰으로 동시에 두 번 오면 한 번만 성공한다.
  const newRefresh = newRefreshToken();
  const [upd] = await pool.query(
    'UPDATE devices SET refresh_token_hash = ?, last_seen_at = NOW(), last_network_hash = ? WHERE id = ? AND refresh_token_hash = ?',
    [sha256(newRefresh), req.network.hash, r.device_id, oldHash]
  );
  if (upd.affectedRows !== 1) {
    throw new HttpError(401, 'INVALID_REFRESH', '자동 로그인 정보가 올바르지 않습니다. 다시 로그인해 주세요.');
  }

  res.json({
    accessToken: signAccess({ userId: r.user_id, deviceId: r.device_id }),
    expiresInSec: config.auth.accessTtlSec,
    refreshToken: newRefresh,
    user: { id: r.user_id, nickname: r.nickname, tier: r.tier_code },
    network: await getNetworkState(pool, r.user_id, req.network),
  });
}));

/**
 * 3-1) 계정 복구 — 앱을 지웠다 다시 깔았거나 기기를 바꿔서 자동 로그인 정보(리프레시 토큰)를 잃었을 때.
 * 본인인증(verify-identity)을 다시 거친 토큰으로 "이미 가입된 내 계정"에 이 기기를 등록하고 로그인시킨다.
 *  - 보안: 분실/도난 기기를 막기 위해 이 계정의 다른 기기 로그인은 모두 해제한다 (실시간 연결도 곧 끊김).
 *  - 닉네임/성별/포인트/등급은 그대로. 성별은 본인인증으로 이미 확정돼 있어 바뀌지 않는다.
 *  - 가입 정보가 없으면 NOT_REGISTERED (신규 가입은 /register).
 */
router.post('/recover', requireLocalNetwork, rateLimit({ max: 20 }), asyncHandler(async (req, res) => {
  const b = body(req);
  const vToken = str(b, 'verificationToken', { min: 20, max: 2000, label: 'verificationToken' });
  const deviceUuid = str(b, 'deviceUuid', { pattern: DEVICE_UUID_RE, label: 'deviceUuid(영문/숫자/- 16~64자)' });

  let claims;
  try {
    claims = verifyIdentity(vToken);
  } catch {
    throw new HttpError(401, 'INVALID_VERIFICATION', '본인인증이 만료되었거나 유효하지 않습니다. 다시 인증해 주세요.');
  }

  const [rows] = await pool.query(
    `SELECT u.id AS user_id, u.nickname, u.tier_code, u.status, u.suspended_until, ${SUSPENDED_SQL}
       FROM users u WHERE u.identity_hash = ?`,
    [claims.ih]
  );
  if (!rows.length) throw new HttpError(404, 'NOT_REGISTERED', '가입된 정보가 없습니다. 새로 가입해 주세요.');
  const u = rows[0];
  assertUserAllowed(u);

  const refreshToken = newRefreshToken();
  const conn = await pool.getConnection();
  let deviceId;
  try {
    await conn.beginTransaction();
    // 같은 기기(uuid)가 이미 있으면 토큰만 교체, 없으면 새 기기로 등록
    await conn.query(
      `INSERT INTO devices (user_id, device_uuid, refresh_token_hash, last_seen_at, last_network_hash)
       VALUES (?, ?, ?, NOW(), ?)
       ON DUPLICATE KEY UPDATE refresh_token_hash = VALUES(refresh_token_hash), last_seen_at = NOW(), last_network_hash = VALUES(last_network_hash)`,
      [u.user_id, deviceUuid, sha256(refreshToken), req.network.hash]
    );
    const [[d]] = await conn.query('SELECT id FROM devices WHERE user_id = ? AND device_uuid = ?', [u.user_id, deviceUuid]);
    deviceId = d.id;
    await conn.query('UPDATE devices SET refresh_token_hash = NULL WHERE user_id = ? AND id <> ?', [u.user_id, deviceId]);
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }

  res.json({
    accessToken: signAccess({ userId: u.user_id, deviceId }),
    expiresInSec: config.auth.accessTtlSec,
    refreshToken,
    user: { id: u.user_id, nickname: u.nickname, tier: u.tier_code },
    network: await getNetworkState(pool, u.user_id, req.network),
  });
}));

/** 4) 로그아웃 — 이 기기의 자동 로그인 해제 (액세스 토큰도 즉시 무효) */
router.post('/logout', requireAuth, asyncHandler(async (req, res) => {
  await pool.query('UPDATE devices SET refresh_token_hash = NULL WHERE id = ? AND user_id = ?', [
    req.auth.deviceId,
    req.auth.userId,
  ]);
  hub.closeDevice(req.auth.deviceId); // 이 기기의 실시간 연결도 즉시 끊는다
  res.json({ ok: true });
}));

module.exports = router;
