'use strict';
const crypto = require('crypto');
const { pool } = require('../db');
const { HttpError } = require('../errors');
const { iso } = require('../utils/time');
const { getNumber } = require('./settings');
const { getVisibleRow, notFound } = require('./requests');

/**
 * 신고(장난/허위 요청 등)와 차단.
 *
 * ★ 상대 사용자를 id 로 지정하지 않고 "요청(requestId)"로만 지정한다.
 *   id 를 직접 받으면 id 를 바꿔 가며 존재 여부를 확인(열거)할 수 있고, 만난 적 없는 사람도 신고/차단할 수 있다.
 *   요청으로 지정하면 "내가 실제로 마주친(요청자·도우미) 사람"만 대상이 되고, 내게 안 보이는 요청(히든 카테고리 등)은
 *   없는 요청과 똑같이 404 가 된다.
 */

// 이 요청의 "도우미였던 적 있는 사람" (현재 도우미가 아니어도: 포기/취소 뒤에도 신고할 수 있게)
async function pastHelperId(db, requestId) {
  const [rows] = await db.query(
    "SELECT actor_id FROM help_logs WHERE request_id = ? AND to_status = 'accepted' AND actor_id IS NOT NULL ORDER BY id DESC LIMIT 1",
    [requestId]
  );
  return rows.length ? Number(rows[0].actor_id) : null;
}

/**
 * 요청의 참여자(요청자/현재·과거 도우미)이면 상대방 id 를, 아니면 null.
 * 요청이 없거나 내가 참여자가 아니면 { notParticipant: true }
 */
async function counterpartIfParticipant(db, userId, requestId) {
  const [rows] = await db.query('SELECT requester_id, helper_id FROM help_requests WHERE id = ?', [requestId]);
  if (!rows.length) return { notParticipant: true };
  const requester = Number(rows[0].requester_id);
  const helper = rows[0].helper_id === null ? null : Number(rows[0].helper_id);
  if (requester === userId) {
    const other = helper !== null ? helper : await pastHelperId(db, requestId);
    return { other };
  }
  if (helper === userId || (await pastHelperId(db, requestId)) === userId) return { other: requester };
  return { notParticipant: true };
}

const noCounterpart = () =>
  new HttpError(409, 'NO_COUNTERPART', '아직 상대방이 없는 요청입니다. 도우미가 수락한 뒤에 할 수 있습니다.');

// ---------------------------------------------------------------- 차단

// 내가 보는 요청에서 차단 대상 찾기: 내가 참여자면 상대방, 아니면 (내게 보이는) 요청의 요청자
async function blockTarget(ctx, requestId) {
  const part = await counterpartIfParticipant(pool, ctx.userId, requestId);
  if (!part.notParticipant) {
    if (part.other === null) throw noCounterpart();
    return part.other;
  }
  const row = await getVisibleRow(ctx, requestId);
  if (!row) throw notFound();
  return Number(row.requester_id);
}

const blockDto = (b) => ({ ref: b.ref, nickname: b.nickname, blockedAt: iso(b.created_at) });

async function blockByRequest(ctx, requestId) {
  return blockUser(ctx.userId, await blockTarget(ctx, requestId));
}

// 신고와 함께 차단할 때: 참여자 관계(상대방)로만 지정
async function blockByRequestAsParticipant(userId, requestId) {
  const part = await counterpartIfParticipant(pool, userId, requestId);
  if (part.notParticipant) throw notFound();
  if (part.other === null) throw noCounterpart();
  return blockUser(userId, part.other);
}

async function blockUser(userId, target) {
  const ctx = { userId };
  if (target === ctx.userId) throw new HttpError(400, 'CANNOT_BLOCK_SELF', '자신은 차단할 수 없습니다.');
  const max = await getNumber('block_max_per_user');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [ctx.userId]); // 내 차단 목록 변경 직렬화

    // 이미 차단했으면 그대로 성공 (멱등)
    const [exRows] = await conn.query(
      'SELECT b.ref, u.nickname, b.created_at FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ? AND b.blocked_id = ?',
      [ctx.userId, target]
    );
    const existing = exRows[0];
    if (existing) {
      await conn.commit();
      return { created: false, block: blockDto(existing) };
    }

    // 둘 사이에 진행 중(수락/진행)인 도움이 있으면 차단 불가 — 차단하면 서로의 요청이 안 보여 도움이 중간에 멈춘다
    const [active] = await conn.query(
      `SELECT 1 FROM help_requests WHERE status IN ('accepted','in_progress')
          AND ((requester_id = ? AND helper_id = ?) OR (requester_id = ? AND helper_id = ?)) LIMIT 1`,
      [ctx.userId, target, target, ctx.userId]
    );
    if (active.length) {
      throw new HttpError(409, 'BLOCK_WHILE_ACTIVE', '진행 중인 도움이 있는 상대는 차단할 수 없습니다. 도움을 취소/포기/완료한 뒤에 차단하세요.');
    }
    const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM blocks WHERE blocker_id = ?', [ctx.userId]);
    if (Number(n) >= max) throw new HttpError(403, 'BLOCK_LIMIT', `차단은 최대 ${max}명까지 가능합니다.`);

    const ref = crypto.randomBytes(12).toString('hex');
    await conn.query('INSERT INTO blocks (blocker_id, blocked_id, ref) VALUES (?, ?, ?)', [ctx.userId, target, ref]);
    const [[row]] = await conn.query(
      'SELECT b.ref, u.nickname, b.created_at FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.ref = ?', [ref]
    );
    await conn.commit();
    return { created: true, block: blockDto(row) };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

async function listBlocks(userId) {
  const [rows] = await pool.query(
    'SELECT b.ref, u.nickname, b.created_at FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ? ORDER BY b.created_at DESC, b.ref',
    [userId]
  );
  return rows.map(blockDto);
}

// 내 차단만 해제 (남의 ref 나 없는 ref 는 똑같이 404)
async function unblock(userId, ref) {
  if (typeof ref !== 'string' || !/^[0-9a-f]{24}$/.test(ref)) throw new HttpError(404, 'NOT_FOUND', '차단 항목을 찾을 수 없습니다.');
  const [r] = await pool.query('DELETE FROM blocks WHERE blocker_id = ? AND ref = ?', [userId, ref]);
  if (!r.affectedRows) throw new HttpError(404, 'NOT_FOUND', '차단 항목을 찾을 수 없습니다.');
}

// ---------------------------------------------------------------- 신고

const REASONS = ['prank', 'abuse', 'spam', 'fraud', 'unsafe', 'other'];

/**
 * 신고 접수. 요청의 참여자(요청자/도우미였던 사람)만 상대방을 신고할 수 있다.
 *  - 같은 요청에 대해 한 사람이 한 번만 (UNIQUE), 하루 신고 횟수 제한 (허위 신고 도배 방지)
 *  - 신고 1건마다 대상자 신뢰점수 차감
 *  - 최근 N일 안에 "서로 다른 신고자" 가 기준 이상 모이면 자동 임시정지 (한 사람이 여러 번 신고해도 1명으로 셈)
 * 응답에는 상대방의 계정 상태/정지 여부를 절대 넣지 않는다 (신고자가 결과로 상대를 추적하지 못하게).
 */
async function createReport(userId, { requestId, reason, detail }) {
  const part = await counterpartIfParticipant(pool, userId, requestId);
  if (part.notParticipant) throw notFound();
  if (part.other === null) throw noCounterpart();
  const target = part.other;

  const dailyLimit = await getNumber('report_daily_limit');
  const threshold = await getNumber('report_suspend_threshold');
  const hours = await getNumber('report_suspend_hours');
  const windowDays = await getNumber('report_window_days');
  const penalty = await getNumber('report_trust_penalty');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // 두 사용자 행을 id 오름차순으로 잠가서 (A↔B 가 동시에 서로 신고해도) 교착이 없고, 정지 판정이 직렬화된다
    await conn.query('SELECT id FROM users WHERE id IN (?, ?) ORDER BY id FOR UPDATE', [userId, target]);

    const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at >= CURDATE()', [userId]);
    if (Number(n) >= dailyLimit) {
      throw new HttpError(403, 'DAILY_REPORT_LIMIT', `신고는 하루 ${dailyLimit}건까지 가능합니다.`, { limit: dailyLimit });
    }
    try {
      await conn.query(
        'INSERT INTO reports (reporter_id, target_user_id, request_id, reason, detail) VALUES (?, ?, ?, ?, ?)',
        [userId, target, requestId, reason, detail]
      );
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'ALREADY_REPORTED', '이미 이 요청에 대해 신고하셨습니다.');
      throw e;
    }
    await conn.query('UPDATE users SET trust_score = GREATEST(0, trust_score - ?) WHERE id = ?', [penalty, target]);

    // 자동 임시정지: 활성 계정에 한해, 최근 기간의 "처리 대기" 신고자 수가 기준 이상일 때
    const [[{ reporters }]] = await conn.query(
      "SELECT COUNT(DISTINCT reporter_id) AS reporters FROM reports WHERE target_user_id = ? AND status = 'pending' AND created_at > NOW() - INTERVAL ? DAY",
      [target, windowDays]
    );
    if (Number(reporters) >= threshold) {
      const [upd] = await conn.query(
        `UPDATE users SET status = 'suspended', suspended_until = NOW() + INTERVAL ? HOUR
          WHERE id = ? AND status = 'active'`,
        [hours, target]
      );
      if (upd.affectedRows === 1) {
        // 정지 근거가 된 신고는 "조치됨" 으로 넘긴다 (정지가 풀린 뒤 신고 1건만으로 곧바로 다시 정지되지 않도록)
        await conn.query("UPDATE reports SET status = 'actioned' WHERE target_user_id = ? AND status = 'pending'", [target]);
      }
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
  return { reported: true };
}

module.exports = { REASONS, blockByRequest, blockByRequestAsParticipant, listBlocks, unblock, createReport, counterpartIfParticipant };
