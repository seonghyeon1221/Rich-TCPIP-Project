'use strict';
// 프로필 사진 주소 (profile.js 를 직접 부르면 순환 참조가 생겨 같은 규칙을 여기서 계산)
const avatarUrl = (f) => (f && /^[0-9a-f]{32}\.(jpg|png|webp)$/.test(f) ? `/avatars/${f}` : null);
const { pool } = require('../db');
const { HttpError } = require('../errors');
const { iso } = require('../utils/time');
const { haversineM } = require('../utils/geo');
const { getNumber } = require('./settings');
const { canTransition } = require('./requestStateMachine');
const notifier = require('./notifications');
const limits = require('./limits');
const { newId } = require('../utils/ids');
const config = require('../config');
const chatUnread = require('./chatUnread');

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
         r.requester_id, r.helper_id, r.helper_confirmed, r.accepted_at, r.min_complete_at, r.completed_at, r.expires_at, r.created_at,
         c.code AS category_code, c.name AS category_name,
         rq.nickname AS rq_nickname, rq.tier_code AS rq_tier,
         (rq.status = 'banned' OR (rq.status = 'suspended' AND (rq.suspended_until IS NULL OR rq.suspended_until > NOW()))) AS rq_restricted,
         IF(rq.premium_until IS NOT NULL AND rq.premium_until > NOW(), rq.emoji, NULL) AS rq_emoji, rq.avatar AS rq_avatar,
         hp.nickname AS hp_nickname, hp.tier_code AS hp_tier,
         IF(hp.premium_until IS NOT NULL AND hp.premium_until > NOW(), hp.emoji, NULL) AS hp_emoji, hp.avatar AS hp_avatar`;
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
      avatarUrl: avatarUrl(row.rq_avatar),
    },
    isMine: isRequester,
    isHelping: isHelper,
  };

  if (row.distance_m !== undefined && row.distance_m !== null) {
    const step = participant ? 10 : 100; // 참여자가 아니면 100m 단위로만 알려준다
    dto.distanceM = Math.round(Number(row.distance_m) / step) * step;
  }

  if (participant) {
    if (row.latitude !== null && row.longitude !== null) dto.location = { lat: Number(row.latitude), lng: Number(row.longitude) }; // 탈퇴한 요청자의 요청은 좌표가 지워져 있다
    dto.acceptedAt = iso(row.accepted_at);
    dto.minCompleteAt = iso(row.min_complete_at);
    dto.completedAt = iso(row.completed_at);
    dto.helper = row.helper_id
      ? { id: Number(row.helper_id), nickname: row.hp_nickname, tier: row.hp_tier, emoji: row.hp_emoji || null, avatarUrl: avatarUrl(row.hp_avatar) }
      : null;
    // 요청자가 도우미를 확인(수락)했는지. false 면 확인 대기 중 → 채팅/시작 불가
    dto.helperConfirmed = row.helper_id !== null && Number(row.helper_confirmed) === 1;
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

// 내가 참여자이고 도우미가 확인된 요청에만 읽지 않은 채팅 개수(chatUnread)를 붙인다 (제3자에게는 필드 자체가 없음)
async function withChatUnread(dtos, userId) {
  const mine = dtos.filter((d) => d.helperConfirmed === true);
  if (!mine.length) return dtos;
  const counts = await chatUnread.countsFor(userId, mine.map((d) => d.id));
  for (const d of mine) d.chatUnread = counts.get(String(d.id)) || 0;
  return dtos;
}

async function getRequest(ctx, id, loc) {
  const row = await getVisibleRow(ctx, id, loc);
  if (!row) throw notFound();
  return (await withChatUnread([toDto(row, ctx.userId)], ctx.userId))[0];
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

async function createRequest(ctx, { categoryCode, title, description, lat, lng, expiresInMinutes, callFavorites = false }) {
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
  notifier.background(notifier.notifyRequestCreated(id, { callFavorites })); // 같은 그룹의 받을 자격 있는 사람들에게 알림 (callFavorites 면 단골 도우미에게 먼저)
  return getRequest(ctx, id);
}

/**
 * 요청자: 대기 중인 내 요청 고치기 (제목/설명) + 마감 시간 늘리기.
 * 수락한 사람이 생긴 뒤에는 내용이 바뀌면 안 되므로 대기(waiting) 중일 때만. 마감은 등록 후 최대 24시간까지만 늘어난다.
 */
async function updateRequest(ctx, id, { title, description, extendMinutes }) {
  const row = await getVisibleRow(ctx, id);
  if (!row) throw notFound();
  if (Number(row.requester_id) !== ctx.userId) throw new HttpError(403, 'FORBIDDEN', '요청을 올린 사람만 고칠 수 있습니다.');
  if (row.status !== 'waiting') throw new HttpError(409, 'INVALID_STATE', '대기 중인 요청만 고칠 수 있어요.');
  const [[t]] = await pool.query('SELECT (expires_at > NOW()) AS live FROM help_requests WHERE id = ?', [id]);
  if (Number(t.live) !== 1) throw new HttpError(409, 'INVALID_STATE', '이미 마감된 요청이에요. "다시 올리기"를 이용해 주세요.');

  const sets = [];
  const params = [];
  if (title !== undefined) { sets.push('title = ?'); params.push(title); }
  if (description !== undefined) { sets.push('description = ?'); params.push(description); }
  if (extendMinutes !== undefined) {
    sets.push('expires_at = LEAST(expires_at + INTERVAL ? MINUTE, created_at + INTERVAL 1440 MINUTE)');
    params.push(extendMinutes);
  }
  if (!sets.length) throw new HttpError(400, 'VALIDATION', '고칠 내용이 없습니다.');
  const [r] = await pool.query(`UPDATE help_requests SET ${sets.join(', ')} WHERE id = ? AND status = 'waiting'`, [...params, id]);
  if (r.affectedRows !== 1) throw new HttpError(409, 'INVALID_STATE', '이미 처리된 요청입니다.');
  return getRequest(ctx, id);
}

/** 요청자: 취소/마감된 내 요청을 같은 내용으로 새로 올리기 (하루 등록 한도에 포함) */
async function repostRequest(ctx, id, { expiresInMinutes, callFavorites }) {
  const row = await getVisibleRow(ctx, id);
  if (!row) throw notFound();
  if (Number(row.requester_id) !== ctx.userId) throw new HttpError(403, 'FORBIDDEN', '요청을 올린 사람만 다시 올릴 수 있습니다.');
  const [[t]] = await pool.query('SELECT (expires_at <= NOW()) AS is_over FROM help_requests WHERE id = ?', [id]);
  const done = row.status === 'cancelled' || row.status === 'expired' || (row.status === 'waiting' && Number(t.is_over) === 1);
  if (!done) throw new HttpError(409, 'INVALID_STATE', '취소되었거나 마감된 요청만 다시 올릴 수 있어요.');
  return createRequest(ctx, {
    categoryCode: row.category_code, title: row.title, description: row.description,
    lat: Number(row.latitude), lng: Number(row.longitude), expiresInMinutes, callFavorites,
  });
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
  if (status && status.length && scope !== 'open') {
    cond.push('r.status IN (?)');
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
    items: await withChatUnread(rows.map((r) => toDto(r, ctx.userId)), ctx.userId),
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
    set: 'helper_id = ?, helper_confirmed = 0, accepted_at = NOW(), min_complete_at = NOW() + INTERVAL ? SECOND',
    setParams: [ctx.userId, minSec],
    where: 'AND expires_at > NOW() AND requester_id <> ?',
    whereParams: [ctx.userId],
    conflict: { code: 'REQUEST_UNAVAILABLE', message: '이미 다른 사람이 수락했거나 마감된 요청입니다.' },
    before: async (conn) => {
      // 마감 시각이 지났지만 아직 정리 작업 전인 요청은 한도 안내보다 먼저 "마감됨" 으로 알린다
      const [[live]] = await conn.query('SELECT expires_at > NOW() AS live FROM help_requests WHERE id = ?', [id]);
      if (Number(live.live) !== 1) throw new HttpError(409, 'REQUEST_UNAVAILABLE', '이미 다른 사람이 수락했거나 마감된 요청입니다.');
      // 요청자가 이미 거절한 사람은 같은 요청을 다시 수락할 수 없다 (다른 사람이 수락한 것과 같은 안내)
      const [rej] = await conn.query('SELECT 1 FROM request_rejections WHERE request_id = ? AND helper_id = ?', [id, ctx.userId]);
      if (rej.length) throw new HttpError(409, 'REQUEST_UNAVAILABLE', '이미 다른 사람이 수락했거나 마감된 요청입니다.');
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
    before: async (conn) => {
      const [[cur]] = await conn.query('SELECT helper_confirmed FROM help_requests WHERE id = ?', [id]);
      if (Number(cur.helper_confirmed) !== 1) throw new HttpError(409, 'NOT_CONFIRMED', '요청자가 수락을 확인한 뒤에 시작할 수 있어요.');
    },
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
    set: 'helper_id = NULL, helper_confirmed = 0, accepted_at = NULL, min_complete_at = NULL, expires_at = GREATEST(expires_at, NOW() + INTERVAL 30 MINUTE)',
    where: 'AND helper_id = ?',
    whereParams: [ctx.userId],
  });
  notifier.background(notifier.notifyUser(Number(row.requester_id), 'request_withdrawn', id));
  return getRequest(ctx, id);
}

// 요청자: 도우미가 수락한 것을 확인(수락). 이때부터 1:1 채팅이 열리고 도우미가 도움을 시작할 수 있다. 여러 번 눌러도 안전.
async function confirmHelper(ctx, id) {
  const row = await getVisibleRow(ctx, id);
  if (!row) throw notFound();
  if (Number(row.requester_id) !== ctx.userId) throw forbidden('요청을 올린 사람만 도우미를 확인할 수 있습니다.');
  const conn = await pool.getConnection();
  let changed = false;
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT status, helper_id, helper_confirmed FROM help_requests WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) throw notFound();
    const r = rows[0];
    if (r.status === 'accepted' && r.helper_id !== null && Number(r.helper_confirmed) === 0) {
      await conn.query('UPDATE help_requests SET helper_confirmed = 1 WHERE id = ?', [id]); // help_logs 는 건드리지 않는다 (일일 수락 횟수 계산에 쓰임)
      changed = true;
    } else if (!(['accepted', 'in_progress'].includes(r.status) && r.helper_id !== null && Number(r.helper_confirmed) === 1)) {
      throw new HttpError(409, 'NO_PENDING_HELPER', '확인할 도우미가 없습니다. 이미 취소되었거나 다시 대기 상태로 돌아간 요청이에요.');
    }
    await conn.commit();
    if (changed) notifier.background(notifier.notifyUser(Number(row.helper_id), 'request_confirmed', id));
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
  return getRequest(ctx, id);
}

// 요청자: 수락한 도우미를 거절 → 요청은 다시 대기 상태로 돌아가고(마감 최소 30분 연장), 그 도우미는 이 요청을 다시 수락할 수 없다
async function rejectHelper(ctx, id) {
  const row = await getVisibleRow(ctx, id);
  if (!row) throw notFound();
  if (Number(row.requester_id) !== ctx.userId) throw forbidden('요청을 올린 사람만 도우미를 거절할 수 있습니다.');
  let helperId = null;
  await transition(id, {
    to: 'waiting',
    actorId: ctx.userId,
    note: '요청자가 도우미를 거절하여 다시 대기',
    set: 'helper_id = NULL, helper_confirmed = 0, accepted_at = NULL, min_complete_at = NULL, expires_at = GREATEST(expires_at, NOW() + INTERVAL 30 MINUTE)',
    where: 'AND requester_id = ? AND helper_confirmed = 0',
    whereParams: [ctx.userId],
    conflict: { code: 'NO_PENDING_HELPER', message: '거절할 수 있는 도우미가 없습니다. 이미 확인했거나 상태가 바뀐 요청이에요.' },
    before: async (conn) => {
      const [[cur]] = await conn.query('SELECT status, helper_id, helper_confirmed FROM help_requests WHERE id = ?', [id]);
      if (cur.status !== 'accepted' || cur.helper_id === null || Number(cur.helper_confirmed) === 1) {
        throw new HttpError(409, 'NO_PENDING_HELPER', '거절할 수 있는 도우미가 없습니다. 이미 확인했거나 상태가 바뀐 요청이에요.');
      }
      helperId = Number(cur.helper_id);
      await conn.query('INSERT IGNORE INTO request_rejections (request_id, helper_id) VALUES (?, ?)', [id, helperId]);
    },
  });
  if (helperId !== null) notifier.background(notifier.notifyUser(helperId, 'request_declined', id));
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
    // 요청자가 제한 시간 안에 확인하지 않은 수락 → 도우미를 풀고 다시 대기로 (거절과 달리 그 도우미가 다시 수락할 수는 있다)
    const [stale] = await conn.query(
      "SELECT id, requester_id, helper_id FROM help_requests WHERE status = 'accepted' AND helper_confirmed = 0 AND accepted_at <= NOW() - INTERVAL ? MINUTE FOR UPDATE",
      [config.match.confirmTimeoutMin]
    );
    if (stale.length) {
      const sids = stale.map((r) => r.id);
      await conn.query(
        "UPDATE help_requests SET status = 'waiting', helper_id = NULL, helper_confirmed = 0, accepted_at = NULL, min_complete_at = NULL, expires_at = GREATEST(expires_at, NOW() + INTERVAL 30 MINUTE) WHERE id IN (?) AND status = 'accepted' AND helper_confirmed = 0",
        [sids]
      );
      await conn.query(
        `INSERT INTO help_logs (request_id, actor_id, from_status, to_status, note)
         SELECT id, NULL, 'accepted', 'waiting', '요청자가 시간 안에 확인하지 않아 다시 대기' FROM help_requests WHERE id IN (?)`,
        [sids]
      );
    }
    await conn.commit();
    for (const r of rows) notifier.background(notifier.notifyUser(Number(r.requester_id), 'request_expired', Number(r.id)));
    for (const r of stale) {
      notifier.background(notifier.notifyUser(Number(r.requester_id), 'request_confirm_timeout', Number(r.id)));
      notifier.background(notifier.notifyUser(Number(r.helper_id), 'request_confirm_timeout_helper', Number(r.id)));
    }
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
  acceptRequest, confirmHelper, rejectHelper, startRequest, withdrawRequest, cancelRequest, expireOverdue, getVisibleRow,
  VISIBLE_FROM, visibleParams, updateRequest, repostRequest,
};
