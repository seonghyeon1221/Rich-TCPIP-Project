'use strict';
const crypto = require('crypto');
const { pool } = require('../db');
const { HttpError } = require('../errors');
const { sha256 } = require('../utils/tokens');
const { haversineM } = require('../utils/geo');
const { iso } = require('../utils/time');
const { getNumber } = require('./settings');
const { canTransition } = require('./requestStateMachine');
const { notFound, getVisibleRow, getRequest } = require('./requests');
const notifier = require('./notifications');
const membership = require('./membership');

/**
 * 도움 완료 = "요청자의 화면에 뜨는 일회용 토큰(QR 또는 NFC)" 을 "도우미가 스캔/태그" 해서 서버에 제출
 *
 *   요청자  POST /requests/:id/qr       {lat,lng}                 → 일회용 토큰 (기본 60초 유효, 새로 만들면 이전 토큰 폐기)
 *   도우미  POST /requests/:id/complete {token,lat,lng,method?}   → 완료
 *
 * 서버가 완료 때 전부 다시 검사한다 (클라이언트를 믿지 않음)
 *   1. 도우미 본인이고 상태가 진행 중(in_progress)
 *   2. 수락 때 계산한 최소 완료 시각(min_complete_at)이 지났음  ← 이동 시간도 안 걸린 가짜 완료 차단
 *   3. 토큰이 이 요청의 것이고, 아직 안 쓰였고, 안 만료됨 (DB 에는 SHA-256 해시만 저장)
 *   4. 도우미 GPS 가 토큰 발급 시점 요청자 GPS 와 arrival_radius_m 이내
 *   5. 토큰 사용 + 상태 변경 + 도우미 누적 횟수 +1 + 기록이 한 트랜잭션 → 같은 토큰으로 동시에 두 번 눌러도 한 번만 성공
 * NFC 든 QR 이든 서버가 받는 건 같은 토큰 문자열이다 (전달 수단만 다름).
 *
 * 완료 코드는 숫자 6자리 (QR 을 못 찍을 때 손으로 칠 수 있게. 화면에는 "482 913" 처럼 띄어서 보여 준다).
 * 짧아도 안전한 이유: 그 요청의 도우미만 낼 수 있고, 60초면 만료되고, 한 번 쓰면 끝이고, 요청자 근처에서만 되며,
 * 틀린 코드를 MAX_WRONG 번 내면 그 코드를 폐기한다 → 100만 가지 중 하나를 맞히는 대입은 사실상 불가능.
 * 6자리는 요청끼리 겹칠 수 있으므로 해시에 요청 번호를 섞어 저장한다 (codeHash).
 */
const CODE_RE = /^\d{6}$/;
const MAX_WRONG = 5;
const codeHash = (id, code) => sha256(`${id}:${code}`);
const normalizeCode = (v) => (typeof v === 'string' ? v.replace(/[\s-]/g, '') : v); // "482 913", "482-913" 도 받는다

const tooEarly = (minCompleteAt, remainingSec) =>
  new HttpError(409, 'TOO_EARLY', '아직 완료할 수 없습니다. 이동에 필요한 최소 시간이 지나지 않았습니다.', {
    minCompleteAt: iso(minCompleteAt), remainingSec: Math.max(0, Number(remainingSec)),
  });

async function earlyCheck(db, id) {
  const [[r]] = await db.query(
    'SELECT min_complete_at, (min_complete_at IS NOT NULL AND min_complete_at > NOW()) AS early, TIMESTAMPDIFF(SECOND, NOW(), min_complete_at) AS remain FROM help_requests WHERE id = ?',
    [id]
  );
  if (r && Number(r.early) === 1) throw tooEarly(r.min_complete_at, r.remain);
}

// 요청자: 일회용 토큰 발급
async function createQr(ctx, id, loc) {
  const row = await getVisibleRow(ctx, id);
  if (!row) throw notFound();
  if (Number(row.requester_id) !== ctx.userId) throw new HttpError(403, 'FORBIDDEN', '요청을 올린 사람만 완료 토큰을 만들 수 있습니다.');

  const ttl = await getNumber('qr_ttl_seconds');
  const token = String(crypto.randomInt(0, 1000000)).padStart(6, '0'); // 숫자 6자리 (암호학적 난수)
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT status FROM help_requests WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) throw notFound();
    if (rows[0].status !== 'in_progress') {
      throw new HttpError(409, 'INVALID_STATE', '도우미가 도움을 시작한 뒤에 완료 토큰을 만들 수 있습니다.');
    }
    await earlyCheck(conn, id);
    await conn.query('DELETE FROM qr_tokens WHERE request_id = ? AND used_at IS NULL', [id]); // 이전 토큰 폐기
    await conn.query(
      'INSERT INTO qr_tokens (request_id, token_hash, expires_at, requester_lat, requester_lng) VALUES (?, ?, NOW() + INTERVAL ? SECOND, ?, ?)',
      [id, codeHash(id, token), ttl, loc.lat, loc.lng]
    );
    const [[t]] = await conn.query('SELECT expires_at FROM qr_tokens WHERE token_hash = ?', [codeHash(id, token)]);
    await conn.commit();
    return { token, expiresAt: iso(t.expires_at), ttlSeconds: ttl };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

// 도우미: 완료
async function completeRequest(ctx, id, { token: rawToken, lat, lng, method }) {
  const token = normalizeCode(rawToken);
  const row = await getVisibleRow(ctx, id);
  if (!row) throw notFound();
  if (row.helper_id === null || Number(row.helper_id) !== ctx.userId) {
    throw new HttpError(403, 'FORBIDDEN', '이 요청의 도우미만 완료할 수 있습니다.');
  }
  if (typeof token !== 'string' || !CODE_RE.test(token)) {
    throw new HttpError(400, 'INVALID_QR', '완료 코드는 숫자 6자리예요.');
  }

  const radius = await getNumber('arrival_radius_m');
  const conn = await pool.getConnection();
  let promoted = null;
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT status, helper_id, reward_points FROM help_requests WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) throw notFound();
    if (!canTransition(rows[0].status, 'completed') || Number(rows[0].helper_id) !== ctx.userId) {
      throw new HttpError(409, 'INVALID_STATE', `현재 상태(${rows[0].status})에서는 완료할 수 없습니다.`);
    }
    await earlyCheck(conn, id);

    const [toks] = await conn.query(
      'SELECT id, used_at, requester_lat, requester_lng, (expires_at > NOW()) AS live FROM qr_tokens WHERE request_id = ? AND token_hash = ? FOR UPDATE',
      [id, codeHash(id, token)]
    );
    if (!toks.length) {
      // 틀린 코드: 지금 살아 있는 코드의 실패 횟수를 올리고, MAX_WRONG 번이 되면 그 코드를 폐기한다 (대입 방지).
      // 이 기록은 남아야 하므로 커밋한 뒤에 오류를 던진다.
      await conn.query('UPDATE qr_tokens SET wrong_count = wrong_count + 1 WHERE request_id = ? AND used_at IS NULL', [id]);
      const [del] = await conn.query('DELETE FROM qr_tokens WHERE request_id = ? AND used_at IS NULL AND wrong_count >= ?', [id, MAX_WRONG]);
      await conn.commit();
      if (del.affectedRows > 0) {
        throw new HttpError(400, 'QR_EXPIRED', `코드를 ${MAX_WRONG}번 틀려서 그 코드는 폐기됐어요. 요청자에게 새 코드를 받아 주세요.`);
      }
      throw new HttpError(400, 'INVALID_QR', '완료 코드가 맞지 않아요. 요청자 화면의 숫자 6자리를 확인해 주세요.');
    }
    const t = toks[0];
    if (t.used_at !== null || Number(t.live) !== 1) {
      throw new HttpError(400, 'QR_EXPIRED', '만료되었거나 이미 사용된 토큰입니다. 요청자에게 새 토큰을 만들어 달라고 하세요.');
    }
    const dist = haversineM(Number(t.requester_lat), Number(t.requester_lng), lat, lng);
    if (dist > radius) {
      throw new HttpError(409, 'NOT_NEARBY', '요청자와 가까운 위치에서만 완료할 수 있습니다.', { maxDistanceM: radius });
    }

    const [used] = await conn.query('UPDATE qr_tokens SET used_at = NOW() WHERE id = ? AND used_at IS NULL', [t.id]);
    const [upd] = await conn.query(
      "UPDATE help_requests SET status = 'completed', completed_at = NOW() WHERE id = ? AND status = 'in_progress' AND helper_id = ?",
      [id, ctx.userId]
    );
    if (used.affectedRows !== 1 || upd.affectedRows !== 1) throw new HttpError(409, 'INVALID_STATE', '이미 처리된 요청입니다.');
    await conn.query('UPDATE users SET total_help_count = total_help_count + 1 WHERE id = ?', [ctx.userId]);
    promoted = await membership.recomputeTier(conn, ctx.userId); // 누적 횟수 +1 과 같은 트랜잭션에서 자동 승급
    // 도우미 보상 지급 (포인트 재원은 광고 수익 → 요청자에게서 차감하지 않는다). 같은 트랜잭션이라 완료와 지급은 항상 함께 성공/실패
    // point_ledger 의 UNIQUE(user, reason, request) 가 DB 수준에서 같은 요청의 중복 지급을 막는다
    await conn.query(
      "INSERT INTO point_ledger (user_id, delta, reason, ref_request_id) VALUES (?, ?, 'help_reward', ?)",
      [ctx.userId, Number(rows[0].reward_points), id]
    );
    await conn.query(
      'INSERT INTO help_logs (request_id, actor_id, from_status, to_status, note) VALUES (?, ?, ?, ?, ?)',
      [id, ctx.userId, 'in_progress', 'completed', `완료 (${method === 'nfc' ? 'NFC' : 'QR'})`]
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
  notifier.background(notifier.notifyUser(Number(row.requester_id), 'request_completed', id));
  if (promoted) notifier.background(notifier.notifyTierUp(ctx.userId, ctx.groupId, promoted.toName));
  return getRequest(ctx, id);
}

module.exports = { createQr, completeRequest };
