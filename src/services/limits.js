'use strict';
const { HttpError } = require('../errors');
const config = require('../config');
const { getNumber } = require('./settings');

/**
 * 일일 제한 (하루 = 한국 시간 0시~24시. DB 세션 시간대가 DB_TIMEZONE(+09:00)이라 CURDATE() 가 그 기준)
 *  1) 요청 등록: 등급별 하루 한도 (프리미엄은 무제한). 마감(expired)된 요청은 세지 않고, 취소된 요청은 센다(등록 후 취소 반복 방지)
 *  2) 도움 수락: 하루 daily_help_accept_limit 번 (수락 후 포기해도 센다)
 *  3) 같은 두 사람: 하루 pair_daily_limit 번 (A→B, B→A 합산. 서로 번갈아 돕는 포인트 어뷰징 방지)
 * 호출하는 쪽이 사용자 행을 FOR UPDATE 로 잠근 트랜잭션 안에서 부르면 동시 요청에도 한도를 넘지 않는다.
 */
async function resetAt(db) {
  const [[r]] = await db.query('SELECT DATE_ADD(CURDATE(), INTERVAL 1 DAY) AS r');
  return `${String(r.r).slice(0, 10)}T00:00:00${config.db.timezone}`;
}

async function requestsToday(db, userId) {
  const [[r]] = await db.query(
    "SELECT COUNT(*) AS n FROM help_requests WHERE requester_id = ? AND created_at >= CURDATE() AND status <> 'expired'",
    [userId]
  );
  return Number(r.n);
}

async function acceptsToday(db, userId) {
  const [[r]] = await db.query(
    "SELECT COUNT(*) AS n FROM help_logs WHERE actor_id = ? AND to_status = 'accepted' AND created_at >= CURDATE()",
    [userId]
  );
  return Number(r.n);
}

async function pairAcceptsToday(db, a, b) {
  const [[r]] = await db.query(
    `SELECT COUNT(*) AS n FROM help_logs l JOIN help_requests r ON r.id = l.request_id
      WHERE l.to_status = 'accepted' AND l.created_at >= CURDATE()
        AND ((l.actor_id = ? AND r.requester_id = ?) OR (l.actor_id = ? AND r.requester_id = ?))`,
    [a, b, b, a]
  );
  return Number(r.n);
}

// 이 사용자의 하루 요청 한도: null 이면 무제한(프리미엄)
async function requestLimitFor(db, userId, lock = false) {
  const [rows] = await db.query(
    `SELECT t.daily_request_limit AS lim, (u.premium_until IS NOT NULL AND u.premium_until > NOW()) AS premium
       FROM users u JOIN membership_tiers t ON t.code = u.tier_code WHERE u.id = ?${lock ? ' FOR UPDATE' : ''}`,
    [userId]
  );
  if (!rows.length) throw new HttpError(404, 'NOT_FOUND', '사용자를 찾을 수 없습니다.');
  return Number(rows[0].premium) === 1 ? null : Number(rows[0].lim);
}

// 요청 등록 직전 검사 (사용자 행을 잠근다 → 같은 사용자의 동시 등록이 직렬화됨)
async function assertCanCreateRequest(conn, userId) {
  const limit = await requestLimitFor(conn, userId, true);
  if (limit === null) return;
  const used = await requestsToday(conn, userId);
  if (used >= limit) {
    throw new HttpError(403, 'DAILY_REQUEST_LIMIT', `오늘 등록할 수 있는 요청(${limit}건)을 모두 사용했습니다. 내일 0시에 초기화됩니다.`, {
      limit, used, resetAt: await resetAt(conn),
    });
  }
}

// 수락 직전 검사: 도우미와 요청자 사용자 행을 id 순서로 잠근다 (데드락 방지)
async function assertCanAccept(conn, helperId, requesterId) {
  await conn.query('SELECT id FROM users WHERE id IN (?, ?) ORDER BY id FOR UPDATE', [helperId, requesterId]);
  const maxHelp = await getNumber('daily_help_accept_limit', undefined, conn);
  const usedHelp = await acceptsToday(conn, helperId);
  if (usedHelp >= maxHelp) {
    throw new HttpError(403, 'DAILY_HELP_LIMIT', `오늘 수락할 수 있는 도움(${maxHelp}번)을 모두 사용했습니다. 내일 0시에 초기화됩니다.`, {
      limit: maxHelp, used: usedHelp, resetAt: await resetAt(conn),
    });
  }
  const maxPair = await getNumber('pair_daily_limit', undefined, conn);
  const usedPair = await pairAcceptsToday(conn, helperId, requesterId);
  if (usedPair >= maxPair) {
    throw new HttpError(403, 'PAIR_DAILY_LIMIT', `같은 사용자와는 하루에 ${maxPair}번까지만 도울 수 있습니다.`, {
      limit: maxPair, used: usedPair, resetAt: await resetAt(conn),
    });
  }
}

// GET /me 에서 보여줄 오늘 사용량
async function getUsage(db, userId) {
  const reqLimit = await requestLimitFor(db, userId);
  const reqUsed = await requestsToday(db, userId);
  const helpLimit = await getNumber('daily_help_accept_limit');
  const helpUsed = await acceptsToday(db, userId);
  return {
    request: { limit: reqLimit, used: reqUsed, remaining: reqLimit === null ? null : Math.max(0, reqLimit - reqUsed) },
    helpAccept: { limit: helpLimit, used: helpUsed, remaining: Math.max(0, helpLimit - helpUsed) },
    resetAt: await resetAt(db),
  };
}

module.exports = { assertCanCreateRequest, assertCanAccept, getUsage };
