'use strict';
/**
 * 16단계: 도움이 끝난 뒤의 "후기 · 팁 · 단골 도우미".
 *
 * 규칙
 *  - 완료(completed)된 요청의 참여자(요청자/도우미)만, 완료 후 REVIEW_DAYS 일 안에 서로 한 번씩 후기(별점 1~5 + 한 줄)를 남긴다.
 *  - 후기 본문(한 줄)은 "받은 사람 본인"에게만 보인다. 다른 사람에게는 평균 별점과 개수만 보인다.
 *  - 팁은 요청자 → 도우미, 완료 후 TIP_DAYS 일 안에 요청당 한 번. 이미 가진 포인트를 옮기는 것이라 새 포인트가 생기지 않는다 (합계 0).
 *    잔액 확인 + 이체는 두 사용자 행을 id 순서로 잠근 트랜잭션 안에서 한다 (동시 요청으로 마이너스가 되거나 교착되지 않게).
 *  - 단골 도우미는 요청자가 완료된 요청의 도우미를 즐겨찾기 하는 것. 새 요청을 올릴 때 "단골에게 먼저 알리기"를 고를 수 있다.
 */
const { pool } = require('../db');
const { HttpError } = require('../errors');
const { iso } = require('../utils/time');
const { getVisibleRow, notFound } = require('./requests');
const { lockUser, getBalance } = require('./points');
const notifier = require('./notifications');

const REVIEW_DAYS = 14;
const TIP_DAYS = 7;
const TIP_OPTIONS = [50, 100, 300, 500];
const MAX_FAVORITES = 20;

const roleOf = (row, userId) => (Number(row.requester_id) === userId ? 'requester' : (row.helper_id !== null && Number(row.helper_id) === userId ? 'helper' : null));

// 참여자만 통과. 제3자에게는 "없는 요청"과 같은 404
async function loadParticipantRow(ctx, id) {
  const row = await getVisibleRow(ctx, id);
  if (!row) throw notFound();
  const role = roleOf(row, ctx.userId);
  if (!role) throw notFound();
  return { row, role };
}

function assertCompleted(row) {
  if (row.status !== 'completed' || row.helper_id === null) {
    throw new HttpError(409, 'NOT_COMPLETED', '도움이 완료된 요청에서만 할 수 있어요.');
  }
}

async function withinDays(completedAt, days) {
  const [[r]] = await pool.query('SELECT (? >= NOW() - INTERVAL ? DAY) AS ok', [completedAt, days]);
  return Number(r.ok) === 1;
}

// ---------------------------------------------------------------- 후기

const reviewDto = (r) => (r ? { rating: Number(r.rating), comment: r.comment || null, createdAt: iso(r.created_at) } : null);

async function submitReview(ctx, id, { rating, comment }) {
  const { row, role } = await loadParticipantRow(ctx, id);
  assertCompleted(row);
  if (!(await withinDays(row.completed_at, REVIEW_DAYS))) {
    throw new HttpError(409, 'REVIEW_CLOSED', `후기는 완료 후 ${REVIEW_DAYS}일 안에만 남길 수 있어요.`);
  }
  const revieweeId = role === 'requester' ? Number(row.helper_id) : Number(row.requester_id);
  try {
    await pool.query(
      'INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment) VALUES (?, ?, ?, ?, ?)',
      [id, ctx.userId, revieweeId, rating, comment]
    );
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'ALREADY_REVIEWED', '이미 후기를 남겼어요.');
    throw e;
  }
  notifier.background(notifier.notifyUser(revieweeId, 'review_received', id));
  return getFeedback(ctx, id);
}

/** 내가 받은 후기 (도우미로서 받은 것만 평균에 쓰고, 본문은 본인에게만) */
async function ratingOf(userId) {
  const [[r]] = await pool.query(
    `SELECT COUNT(*) AS n, AVG(rv.rating) AS avg
       FROM reviews rv JOIN help_requests r ON r.id = rv.request_id AND r.helper_id = rv.reviewee_id
      WHERE rv.reviewee_id = ?`,
    [userId]
  );
  const n = Number(r.n);
  return { average: n > 0 ? Math.round(Number(r.avg) * 10) / 10 : null, count: n };
}

async function listReceived(userId, limit = 20) {
  const [rows] = await pool.query(
    `SELECT rv.rating, rv.comment, rv.created_at, c.name AS category_name, (r.helper_id = rv.reviewee_id) AS as_helper
       FROM reviews rv JOIN help_requests r ON r.id = rv.request_id JOIN categories c ON c.id = r.category_id
      WHERE rv.reviewee_id = ? ORDER BY rv.id DESC LIMIT ?`,
    [userId, limit]
  );
  return rows.map((r) => ({
    rating: Number(r.rating),
    comment: r.comment || null,
    createdAt: iso(r.created_at),
    category: r.category_name,
    role: Number(r.as_helper) === 1 ? 'helper' : 'requester',
  }));
}

// ---------------------------------------------------------------- 팁

async function sendTip(ctx, id, points) {
  if (!TIP_OPTIONS.includes(points)) throw new HttpError(400, 'VALIDATION', `팁은 ${TIP_OPTIONS.join(', ')} 포인트 중에서 고를 수 있어요.`);
  const { row, role } = await loadParticipantRow(ctx, id);
  if (role !== 'requester') throw new HttpError(403, 'FORBIDDEN', '요청을 올린 사람만 팁을 줄 수 있어요.');
  assertCompleted(row);
  if (!(await withinDays(row.completed_at, TIP_DAYS))) {
    throw new HttpError(409, 'TIP_CLOSED', `팁은 완료 후 ${TIP_DAYS}일 안에만 줄 수 있어요.`);
  }
  const helperId = Number(row.helper_id);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    for (const uid of [ctx.userId, helperId].sort((a, b) => a - b)) await lockUser(conn, uid); // 항상 작은 id 부터 잠가 교착 방지
    const balance = await getBalance(conn, ctx.userId);
    if (balance < points) throw new HttpError(409, 'INSUFFICIENT_POINTS', '포인트가 부족해요.', { balance });
    try {
      await conn.query("INSERT INTO point_ledger (user_id, delta, reason, ref_request_id) VALUES (?, ?, 'tip_out', ?)", [ctx.userId, -points, id]);
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'ALREADY_TIPPED', '이미 팁을 줬어요.');
      throw e;
    }
    await conn.query("INSERT INTO point_ledger (user_id, delta, reason, ref_request_id) VALUES (?, ?, 'tip_in', ?)", [helperId, points, id]);
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
  notifier.background(notifier.notifyUser(helperId, 'tip_received', id, { points }));
  return getFeedback(ctx, id);
}

// ---------------------------------------------------------------- 단골 도우미

async function addFavorite(ctx, id) {
  const { row, role } = await loadParticipantRow(ctx, id);
  if (role !== 'requester') throw new HttpError(403, 'FORBIDDEN', '요청을 올린 사람만 단골 도우미를 정할 수 있어요.');
  assertCompleted(row);
  const [[n]] = await pool.query('SELECT COUNT(*) AS n FROM favorite_helpers WHERE user_id = ?', [ctx.userId]);
  if (Number(n.n) >= MAX_FAVORITES) throw new HttpError(409, 'FAVORITE_LIMIT', `단골 도우미는 최대 ${MAX_FAVORITES}명까지예요.`);
  await pool.query('INSERT IGNORE INTO favorite_helpers (user_id, helper_id) VALUES (?, ?)', [ctx.userId, Number(row.helper_id)]);
  return getFeedback(ctx, id);
}

async function removeFavoriteByRequest(ctx, id) {
  const { row, role } = await loadParticipantRow(ctx, id);
  if (role !== 'requester' || row.helper_id === null) throw new HttpError(403, 'FORBIDDEN', '요청을 올린 사람만 바꿀 수 있어요.');
  await pool.query('DELETE FROM favorite_helpers WHERE user_id = ? AND helper_id = ?', [ctx.userId, Number(row.helper_id)]);
  return getFeedback(ctx, id);
}

/** 내 단골 도우미 목록. 지금 이 그룹에 없거나 정지/탈퇴한 사람은 active=false 로 표시 (알림 대상에서도 빠진다) */
async function listFavorites(userId, groupId, publicStatsFn, getHelperStats) {
  const [rows] = await pool.query(
    `SELECT f.id, f.helper_id, f.created_at, u.nickname, u.status,
            IF(u.premium_until IS NOT NULL AND u.premium_until > NOW(), u.emoji, NULL) AS emoji,
            EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = ? AND m.user_id = u.id) AS in_group
       FROM favorite_helpers f JOIN users u ON u.id = f.helper_id
      WHERE f.user_id = ? AND u.status IN ('active', 'suspended')
      ORDER BY f.id DESC`,
    [groupId, userId]
  );
  const items = [];
  for (const r of rows) {
    items.push({
      id: Number(r.id),
      nickname: r.nickname,
      emoji: r.emoji || null,
      since: iso(r.created_at),
      active: Number(r.in_group) === 1 && r.status === 'active',
      stats: publicStatsFn(await getHelperStats(Number(r.helper_id))),
    });
  }
  return { items, max: MAX_FAVORITES };
}

async function removeFavorite(userId, favoriteId) {
  const [r] = await pool.query('DELETE FROM favorite_helpers WHERE id = ? AND user_id = ?', [favoriteId, userId]);
  if (!r.affectedRows) throw new HttpError(404, 'NOT_FOUND', '단골 도우미를 찾을 수 없어요.');
  return { ok: true };
}

// ---------------------------------------------------------------- 한 요청의 피드백 상태 (앱의 완료 후 화면)

async function getFeedback(ctx, id) {
  const { row, role } = await loadParticipantRow(ctx, id);
  const completed = row.status === 'completed' && row.helper_id !== null;
  const out = { role, completed, reviewDays: REVIEW_DAYS, tipDays: TIP_DAYS };
  if (!completed) {
    return { ...out, review: { canReview: false, mine: null, received: null }, tip: null, favorite: null };
  }
  const [rv] = await pool.query('SELECT reviewer_id, rating, comment, created_at FROM reviews WHERE request_id = ?', [id]);
  const mine = rv.find((x) => Number(x.reviewer_id) === ctx.userId);
  const received = rv.find((x) => Number(x.reviewer_id) !== ctx.userId);
  const open = await withinDays(row.completed_at, REVIEW_DAYS);
  out.review = { canReview: open && !mine, mine: reviewDto(mine), received: reviewDto(received) };

  const [tips] = await pool.query(
    "SELECT delta FROM point_ledger WHERE ref_request_id = ? AND user_id = ? AND reason IN ('tip_out', 'tip_in') LIMIT 1",
    [id, ctx.userId]
  );
  const tipAmount = tips.length ? Math.abs(Number(tips[0].delta)) : null;
  if (role === 'requester') {
    const tipOpen = await withinDays(row.completed_at, TIP_DAYS);
    out.tip = { role, canTip: tipOpen && tipAmount === null, sent: tipAmount, options: TIP_OPTIONS, balance: await getBalance(pool, ctx.userId) };
    const [fav] = await pool.query('SELECT id FROM favorite_helpers WHERE user_id = ? AND helper_id = ?', [ctx.userId, Number(row.helper_id)]);
    out.favorite = { isFavorite: fav.length > 0 };
  } else {
    out.tip = { role, canTip: false, received: tipAmount };
    out.favorite = null;
  }
  return out;
}

module.exports = {
  REVIEW_DAYS, TIP_DAYS, TIP_OPTIONS, MAX_FAVORITES,
  submitReview, ratingOf, listReceived, sendTip, addFavorite, removeFavoriteByRequest, listFavorites, removeFavorite, getFeedback,
};
