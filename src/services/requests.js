'use strict';
const { pool } = require('../db');
const { HttpError } = require('../errors');
const { iso } = require('../utils/time');
const { haversineM } = require('../utils/geo');
const { getNumber } = require('./settings');
const { canTransition } = require('./requestStateMachine');
const notifier = require('./notifications');
const limits = require('./limits');
const { newId } = require('../utils/ids');

const notFound = () => new HttpError(404, 'NOT_FOUND', '요청을 찾을 수 없습니다.');

/**
 * ctx = { groupId, userId, gender }  (미들웨어 requireGroupMember 가 만든다. gender 는 응답에 절대 넣지 않는다)
 *
 * ★ 가시성 규칙은 아래 VISIBLE_FROM 한 곳에만 있다. 목록/검색/상세/수락/취소 등 모든 조회가 이걸 거친다.
 *   - 내가 속한 그룹의 요청만
 *   - 카테고리의 required_gender 가 있으면 내 성별과 같을 때만 (성별 제한 카테고리는 다른 성별에게 "없는 것"과 동일)
 *   - 나와 차단 관계(어느 쪽이든)인 사용자의 요청은 제외
 * 안 보이는 요청은 "없는 요청"과 똑같이 404 로 응답한다 (존재 여부 단서 차단).
 */
const VISIBLE_FROM = `
  FROM help_requests r
  JOIN categories c ON c.id = r.category_id
  JOIN users rq ON rq.id = r.requester_id
  LEFT JOIN users hp ON hp.id = r.helper_id
  WHERE r.group_id = ?
    AND (c.required_gender IS NULL OR c.required_gender = ?)
    AND NOT EXISTS (
      SELECT 1 FROM blocks b
       WHERE (b.blocker_id = ? AND b.blocked_id = r.requester_id)
          OR (b.blocker_id = r.requester_id AND b.blocked_id = ?))`;
const visibleParams = (ctx) => [ctx.groupId, ctx.gender, ctx.userId, ctx.userId];

const SELECT_COLS = `
  SELECT r.id, r.title, r.description, r.status, r.reward_points, r.latitude, r.longitude,
         r.requester_id, r.helper_id, r.accepted_at, r.min_complete_at, r.completed_at, r.expires_at, r.created_at,
         c.code AS category_code, c.name AS category_name,
         rq.nickname AS rq_nickname, rq.tier_code AS rq_tier,
         (rq.status = 'banned' OR (rq.status = 'suspended' AND (rq.suspended_until IS NULL OR rq.suspended_until > NOW()))) AS rq_restricted,
         IF(rq.premium_until IS NOT NULL AND rq.premium_until > NOW(), rq.emoji, NULL) AS rq_emoji,
         hp.nickname AS hp_nickname, hp.tier_code AS hp_tier,
         IF(hp.premium_until IS NOT NULL AND hp.premium_until > NOW(), hp.emoji, NULL) AS hp_emoji`;
const DIST_COL = `,
         ST_Distance_Sphere(POINT(r.longitude, r.latitude), POINT(?, ?)) AS distance_m`;

// 응답 변환: 정확한 위치/도우미 정보/완료 가능 시각은 요청자와 도우미(참여자)에게만 준다
function toDto(row, viewerId) {
  const isRequester = Number(row.requester_id) === viewerId;
  const isHelper = row.helper_id !== null && Number(row.helper_id) === viewerId;
  const participant = isRequester || isHelper;

  const dto = {
    id: Number(row.id),
    title: row.title,
    description: row.description,
    category: { code: row.category_code, name: row.category_name },
    status: row.status,
    rewardPoints: Number(row.reward_points),
    createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
    requester: {
      id: Number(row.requester_id),
      nickname: row.rq_nickname,
      tier: row.rq_tier,
      emoji: row.rq_emoji || null,
    },
    isMine: isRequester,
    isHelping: isHelper,
  };

  if (row.distance_m !== undefined && row.distance_m !== null) {
    const step = participant ? 10 : 100; // 참여자가 아니면 100m 단위로만 알려준다
    dto.distanceM = Math.round(Number(row.distance_m) / step) * step;
  }

  if (participant) {
    dto.location = { lat: Number(row.latitude), lng: Number(row.longitude) };
    dto.acceptedAt = iso(row.accepted_at);
    dto.minCompleteAt = iso(row.min_complete_at);
    dto.completedAt = iso(row.completed_at);
    dto.helper = row.helper_id
      ? { id: Number(row.helper_id), nickname: row.hp_nickname, tier: row.hp_tier, emoji: row.hp_emoji || null }
      : null;
  }
  return dto;
}

async function getVisibleRow(ctx, id, loc) {
  const [rows] = await pool.query(
    `${SELECT_COLS}${loc ? DIST_COL : ''}${VISIBLE_FROM} AND r.id = ?`,
    [...(loc ? [loc.lng, loc.lat] : []), ...visibleParams(ctx), id]
  );
  return rows[0] || null;
}

async function getRequest(ctx, id, loc) {
  const row = await getVisibleRow(ctx, id, loc);
  if (!row) throw notFound();
  return toDto(row, ctx.userId);
}

// ---------------------------------------------------------------- 카테고리

async function listCategories(gender) {
  const [rows] = await pool.query(
    `SELECT id, code, name FROM categories
      WHERE is_active = 1 AND (required_gender IS NULL OR required_gender = ?)
      ORDER BY sort_order, id`,
    [gender]
  );
  return rows.map((r) => ({ id: Number(r.id), code: r.code, name: r.name }));
}

// 코드 → 카테고리. 없는 코드와 "내게 안 보이는(히든) 코드"는 똑같은 에러를 낸다
async function resolveCategories(gender, codes) {
  const [rows] = await pool.query(
    `SELECT id, code FROM categories
      WHERE is_active = 1 AND code IN (?) AND (required_gender IS NULL OR required_gender = ?)`,
    [codes, gender]
  );
  const byCode = new Map(rows.map((r) => [r.code, Number(r.id)]));
  return codes.map((code) => {
    if (!byCode.has(code)) throw new HttpError(400, 'UNKNOWN_CATEGORY', `알 수 없는 카테고리입니다: ${code}`);
    return { id: byCode.get(code), code };
  });
}

// ---------------------------------------------------------------- 등록 / 검색

async function createRequest(ctx, { categoryCode, title, description, lat, lng, expiresInMinutes }) {
  const [cat] = await resolveCategories(ctx.gender, [categoryCode]);
  const conn = await pool.getConnection();
  let id;
  try {
    await conn.beginTransaction();
    await limits.assertCanCreateRequest(conn, ctx.userId); // 하루 등록 한도 (사용자 행을 잠가 동시 등록도 한도를 넘지 못함)
    // id 는 연속 번호가 아니라 시간순 무작위 id (번호 공백으로 숨겨진 요청의 존재를 짐작하지 못하게). 드물게 겹치면 새 id 로 재시도
    for (let attempt = 0; ; attempt += 1) {
      id = newId();
      try {
        await conn.query(
          `INSERT INTO help_requests
             (id, group_id, requester_id, category_id, title, description, latitude, longitude, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW() + INTERVAL ? MINUTE)`,
          [id, ctx.groupId, ctx.userId, cat.id, title, description, lat, lng, expiresInMinutes]
        );
        break;
      } catch (e) {
        if (e.code === 'ER_DUP_ENTRY' && attempt < 5) continue;
        throw e;
      }
    }
    await conn.query(
      'INSERT INTO help_logs (request_id, actor_id, from_status, to_status, note) VALUES (?, ?, NULL, ?, ?)',
      [id, ctx.userId, 'waiting', '요청 등록']
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
  notifier.background(notifier.notifyRequestCreated(id)); // 같은 그룹의 받을 자격 있는 사람들에게 알림
  return getRequest(ctx, id);
}

const likeEscape = (s) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

/**
 * scope: open(기본: 다른 사람의 대기 중 요청) | requested(내가 올린 것) | helping(내가 돕는 것)
 * 다른 사람의 수락/진행 중 요청은 목록에 나오지 않는다 (참여자만 본다)
 */
async function searchRequests(ctx, opts) {
  const { scope, status, categoryIds, keyword, loc, radiusKm, sort, page, pageSize } = opts;
  const cond = [];
  const params = [];

  if (scope === 'open') {
    // 정지/영구정지 계정의 대기 요청은 목록에서 제외 (장난 요청자가 계속 새 도우미를 낚지 못하게)
    cond.push("r.status = 'waiting' AND r.expires_at > NOW() AND r.requester_id <> ? AND NOT (rq.status = 'banned' OR (rq.status = 'suspended' AND (rq.suspended_until IS NULL OR rq.suspended_until > NOW())))");
    params.push(ctx.userId);
  } else if (scope === 'requested') {
    cond.push('r.requester_id = ?');
    params.push(ctx.userId);
  } else {
    cond.push('r.helper_id = ?');
    params.push(ctx.userId);
  }
  if (status && scope !== 'open') {
    cond.push('r.status = ?');
    params.push(status);
  }
  if (categoryIds && categoryIds.length) {
    cond.push('r.category_id IN (?)');
    params.push(categoryIds);
  }
  if (keyword) {
    cond.push('(r.title LIKE ? OR r.description LIKE ?)');
    const like = `%${likeEscape(keyword)}%`;
    params.push(like, like);
  }
  if (loc && radiusKm) {
    cond.push('ST_Distance_Sphere(POINT(r.longitude, r.latitude), POINT(?, ?)) <= ?');
    params.push(loc.lng, loc.lat, radiusKm * 1000);
  }
  const extra = cond.map((c) => ` AND ${c}`).join('');
  const base = visibleParams(ctx);

  const [[{ n }]] = await pool.query(`SELECT COUNT(*) AS n ${VISIBLE_FROM}${extra}`, [...base, ...params]);

  const orderBy = sort === 'distance' ? 'ORDER BY distance_m ASC, r.id ASC' : 'ORDER BY r.created_at DESC, r.id DESC';
  const [rows] = await pool.query(
    `${SELECT_COLS}${loc ? DIST_COL : ''}${VISIBLE_FROM}${extra} ${orderBy} LIMIT ? OFFSET ?`,
    [...(loc ? [loc.lng, loc.lat] : []), ...base, ...params, pageSize, (page - 1) * pageSize]
  );

  const total = Number(n);
  return {
    items: rows.map((r) => toDto(r, ctx.userId)),
    page,
    pageSize,
    total,
    totalPages: Math.ceil(total / pageSize),
  };
}

// ---------------------------------------------------------------- 상태 전이

/**
 * 한 요청의 상태를 전이한다. 행을 잠근(FOR UPDATE) 뒤 상태머신 표로 검사하므로
 * 여러 사람이 동시에 수락해도 정확히 한 명만 성공한다. 전이마다 help_logs 에 기록한다.
 */
async function transition(id, { to, actorId, note, set = '', setParams = [], where = '', whereParams = [], conflict, before }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT status FROM help_requests WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) throw notFound();
    const from = rows[0].status;
    const conflictError = () =>
      new HttpError(
        409,
        conflict ? conflict.code : 'INVALID_STATE',
        conflict ? conflict.message : `현재 상태(${from})에서는 처리할 수 없습니다.`
      );

    if (!canTransition(from, to)) throw conflictError();
    if (before) await before(conn); // 상태가 맞을 때만 추가 검사 (예: 수락 일일 한도)
    const [upd] = await conn.query(
      `UPDATE help_requests SET status = ?${set ? `, ${set}` : ''} WHERE id = ? AND status = ? ${where}`,
      [to, ...setParams, id, from, ...whereParams]
    );
    if (upd.affectedRows !== 1) throw conflictError();

    await conn.query(
      'INSERT INTO help_logs (request_id, actor_id, from_status, to_status, note) VALUES (?, ?, ?, ?, ?)',
      [id, actorId, from, to, note]
    );
    await conn.commit();
    return from;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

const forbidden = (msg) => new HttpError(403, 'FORBIDDEN', msg);

// 수락: 도우미의 현재 위치로 "최소 완료 가능 시각"(걸어서 이동 시간 + 여유)을 정한다. 완료 검증은 5단계.
async function acceptRequest(ctx, id, loc) {
  const row = await getVisibleRow(ctx, id);
  if (!row) throw notFound();
  if (Number(row.requester_id) === ctx.userId) {
    throw new HttpError(400, 'CANNOT_ACCEPT_OWN', '자신의 요청은 수락할 수 없습니다.');
  }

  // 정지된 요청자의 요청은 수락 불가 — 존재 여부 단서를 주지 않도록 "없는 요청"과 같은 404
  if (Number(row.rq_restricted) === 1) throw notFound();

  const distM = haversineM(Number(row.latitude), Number(row.longitude), loc.lat, loc.lng);
  const speedKmh = await getNumber('walking_speed_kmh', 4);
  const bufferMin = await getNumber('min_complete_buffer_min', 3);
  const minSec = Math.round((distM / 1000 / speedKmh) * 3600) + Math.round(bufferMin * 60);

  await transition(id, {
    to: 'accepted',
    actorId: ctx.userId,
    note: `수락 (거리 ${Math.round(distM)}m, 최소 ${Math.ceil(minSec / 60)}분)`,
    set: 'helper_id = ?, accepted_at = NOW(), min_complete_at = NOW() + INTERVAL ? SECOND',
    setParams: [ctx.userId, minSec],
    where: 'AND expires_at > NOW() AND requester_id <> ?',
    whereParams: [ctx.userId],
    conflict: { code: 'REQUEST_UNAVAILABLE', message: '이미 다른 사람이 수락했거나 마감된 요청입니다.' },
    before: async (conn) => {
      // 마감 시각이 지났지만 아직 정리 작업 전인 요청은 한도 안내보다 먼저 "마감됨" 으로 알린다
      const [[live]] = await conn.query('SELECT expires_at > NOW() AS live FROM help_requests WHERE id = ?', [id]);
      if (Number(live.live) !== 1) throw new HttpError(409, 'REQUEST_UNAVAILABLE', '이미 다른 사람이 수락했거나 마감된 요청입니다.');
      await limits.assertCanAccept(conn, ctx.userId, Number(row.requester_id));
    },
  });
  notifier.background(notifier.notifyUser(Number(row.requester_id), 'request_accepted', id));
  return getRequest(ctx, id);
}

async function startRequest(ctx, id) {
  const row = await getVisibleRow(ctx, id);
  if (!row) throw notFound();
  if (row.helper_id === null || Number(row.helper_id) !== ctx.userId) throw forbidden('이 요청의 도우미만 시작할 수 있습니다.');
  await transition(id, {
    to: 'in_progress',
    actorId: ctx.userId,
    note: '도움 시작',
    where: 'AND helper_id = ?',
    whereParams: [ctx.userId],
  });
  notifier.background(notifier.notifyUser(Number(row.requester_id), 'request_started', id));
  return getRequest(ctx, id);
}

// 도우미가 포기하면 요청은 다시 대기 상태로 돌아가고, 마감 시각은 최소 30분 뒤로 연장된다
async function withdrawRequest(ctx, id) {
  const row = await getVisibleRow(ctx, id);
  if (!row) throw notFound();
  if (row.helper_id === null || Number(row.helper_id) !== ctx.userId) throw forbidden('이 요청의 도우미만 포기할 수 있습니다.');
  await transition(id, {
    to: 'waiting',
    actorId: ctx.userId,
    note: '도우미가 포기하여 다시 대기',
    set: 'helper_id = NULL, accepted_at = NULL, min_complete_at = NULL, expires_at = GREATEST(expires_at, NOW() + INTERVAL 30 MINUTE)',
    where: 'AND helper_id = ?',
    whereParams: [ctx.userId],
  });
  notifier.background(notifier.notifyUser(Number(row.requester_id), 'request_withdrawn', id));
  return getRequest(ctx, id);
}

async function cancelRequest(ctx, id) {
  const row = await getVisibleRow(ctx, id);
  if (!row) throw notFound();
  if (Number(row.requester_id) !== ctx.userId) throw forbidden('요청을 올린 사람만 취소할 수 있습니다.');
  await transition(id, {
    to: 'cancelled',
    actorId: ctx.userId,
    note: '요청자가 취소',
    where: 'AND requester_id = ?',
    whereParams: [ctx.userId],
  });
  if (row.helper_id !== null) notifier.background(notifier.notifyUser(Number(row.helper_id), 'request_cancelled', id));
  return getRequest(ctx, id);
}

// 마감 시각이 지난 대기 요청을 expired 로 바꾼다 (서버가 1분마다 호출). 조회는 마감 지난 요청을 이미 숨긴다.
async function expireOverdue() {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      "SELECT id, requester_id FROM help_requests WHERE status = 'waiting' AND expires_at <= NOW() FOR UPDATE"
    );
    if (rows.length) {
      const ids = rows.map((r) => r.id);
      await conn.query("UPDATE help_requests SET status = 'expired' WHERE id IN (?) AND status = 'waiting'", [ids]);
      await conn.query(
        `INSERT INTO help_logs (request_id, actor_id, from_status, to_status, note)
         SELECT id, NULL, 'waiting', 'expired', '시간 초과' FROM help_requests WHERE id IN (?)`,
        [ids]
      );
    }
    await conn.commit();
    for (const r of rows) notifier.background(notifier.notifyUser(Number(r.requester_id), 'request_expired', Number(r.id)));
    return rows.length;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

module.exports = {
  notFound, listCategories, resolveCategories, createRequest, searchRequests, getRequest,
  acceptRequest, startRequest, withdrawRequest, cancelRequest, expireOverdue, getVisibleRow,
};
