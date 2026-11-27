'use strict';
const { pool } = require('../db');
const { HttpError } = require('../errors');
const { iso } = require('../utils/time');
const hub = require('../realtime/hub');
const { newId } = require('../utils/ids');
const push = require('./push');

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// 새 요청 알림에는 올린 사람(닉네임 + 프리미엄 이모티콘)을 붙여, 앱 배너/알림함에서 "누가" 올렸는지 움짤과 함께 보여 준다.
// 같은 그룹의 요청 목록에서 이미 보이는 정보라 새로 드러나는 것은 없다.
const ACTOR_TYPES = ['request_created', 'request_favorite'];
const toDto = (r) => ({
  id: Number(r.id),
  type: r.type,
  title: r.title,
  body: r.body,
  requestId: r.request_id === null ? null : Number(r.request_id),
  createdAt: iso(r.created_at),
  read: r.read_at !== null,
  actor: ACTOR_TYPES.includes(r.type) && r.actor_nickname ? { nickname: r.actor_nickname, emoji: r.actor_emoji || null } : null,
});
// 알림 행 + 올린 사람 (요청 → 요청자). 프리미엄이 끝났으면 이모티콘은 null
const NOTIF_SELECT = `SELECT n.id, n.user_id, n.type, n.request_id, n.title, n.body, n.created_at, n.read_at,
       rq.nickname AS actor_nickname,
       IF(rq.premium_until IS NOT NULL AND rq.premium_until > NOW(), rq.emoji, NULL) AS actor_emoji
  FROM notifications n
  LEFT JOIN help_requests hr ON hr.id = n.request_id
  LEFT JOIN users rq ON rq.id = hr.requester_id`;

// 저장 + (접속 중이면) 실시간 전달. 응답/알림에는 좌표·성별 같은 민감 정보를 넣지 않는다
// 알림 id 는 연속 번호가 아니라 시간순 무작위 id (utils/ids.js) — 번호 공백으로 남의 알림(히든 카테고리 등)을 짐작하지 못하게
async function deliver(groupId, requestId, type, title, body, userIds) {
  if (!userIds.length) return 0;
  const rowsToInsert = userIds.map((uid) => [newId(), uid, type, requestId, title, body]);
  await pool.query('INSERT INTO notifications (id, user_id, type, request_id, title, body) VALUES ?', [rowsToInsert]);
  const [rows] = await pool.query(`${NOTIF_SELECT} WHERE n.id IN (?)`, [rowsToInsert.map((r) => r[0])]);
  let live = 0;
  for (const r of rows) live += hub.sendToUser(Number(r.user_id), groupId, { type: 'notification', notification: toDto(r) });
  // 앱이 꺼져 있거나 백그라운드인 기기에는 OS 푸시로도 알린다 (내용 없는 고정 문구만. 기다리지 않고 보냄)
  push.sendToUsers(userIds, push.forNotification(type, requestId, title));
  return live;
}

async function loadRequest(requestId) {
  const [rows] = await pool.query(
    `SELECT r.id, r.group_id, r.title, r.requester_id, r.helper_id, c.name AS category_name,
            hp.nickname AS helper_nickname
       FROM help_requests r JOIN categories c ON c.id = r.category_id LEFT JOIN users hp ON hp.id = r.helper_id
      WHERE r.id = ?`,
    [requestId]
  );
  return rows[0] || null;
}

/**
 * 새 요청 → 같은 그룹의 "받을 자격이 있는" 사용자에게만.
 *  - 내 요청 제외
 *  - 카테고리가 성별 전용이면 그 성별만 (히든 카테고리 알림이 남성에게 가지 않는다)
 *  - 사용자가 그 카테고리 알림을 껐으면 제외 (설정이 없으면 켜짐)
 *  - 정지/영구정지 계정, 차단 관계(양방향) 제외
 */
async function notifyRequestCreated(requestId, { callFavorites = false } = {}) {
  const r = await loadRequest(requestId);
  if (!r) return 0;
  const [rec] = await pool.query(
    `SELECT u.id
       FROM help_requests r
       JOIN categories c ON c.id = r.category_id
       JOIN group_members m ON m.group_id = r.group_id
       JOIN users u ON u.id = m.user_id
       LEFT JOIN user_category_settings s ON s.user_id = u.id AND s.category_id = r.category_id
      WHERE r.id = ?
        AND u.id <> r.requester_id
        AND (c.required_gender IS NULL OR c.required_gender = u.gender)
        AND COALESCE(s.notify, 1) = 1
        AND u.status <> 'banned'
        AND NOT (u.status = 'suspended' AND (u.suspended_until IS NULL OR u.suspended_until > NOW()))
        AND NOT EXISTS (
          SELECT 1 FROM blocks b
           WHERE (b.blocker_id = u.id AND b.blocked_id = r.requester_id)
              OR (b.blocker_id = r.requester_id AND b.blocked_id = u.id))`,
    [requestId]
  );
  let ids = rec.map((x) => Number(x.id));
  let sent = 0;
  if (callFavorites && ids.length) {
    // 단골 도우미에게는 "단골 요청" 알림을 따로 보내고, 일반 새 요청 알림은 그 사람들을 뺀 나머지에게
    const [favs] = await pool.query(
      'SELECT helper_id FROM favorite_helpers WHERE user_id = ? AND helper_id IN (?)',
      [Number(r.requester_id), ids]
    );
    const favIds = favs.map((f) => Number(f.helper_id));
    if (favIds.length) {
      sent += await deliver(
        Number(r.group_id), requestId, 'request_favorite', '단골 요청이 도착했어요',
        clip(`[${r.category_name}] ${r.title}`, 255), favIds
      );
      ids = ids.filter((id) => !favIds.includes(id));
    }
  }
  return sent + (await deliver(
    Number(r.group_id), requestId, 'request_created', '새 도움 요청',
    clip(`[${r.category_name}] ${r.title}`, 255), ids
  ));
}

const MESSAGES = {
  request_accepted: (r) => ['도우미가 수락했어요', `${r.helper_nickname || '누군가'}님이 "${r.title}" 요청을 수락했습니다. 수락할까요?`],
  request_confirmed: (r) => ['요청자가 수락을 확인했어요', `"${r.title}" 요청의 채팅이 열렸어요. 대화를 나눈 뒤 도움을 시작해 주세요.`],
  request_declined: (r) => ['요청자가 수락하지 않았어요', `"${r.title}" 요청은 다른 도우미를 찾게 됩니다.`],
  request_confirm_timeout: (r) => ['수락 확인 시간이 지났어요', `"${r.title}" 요청은 확인이 없어 다시 대기 상태로 돌아갔어요.`],
  request_confirm_timeout_helper: (r) => ['요청자의 확인이 없었어요', `"${r.title}" 요청은 확인 시간이 지나 다시 대기 상태로 돌아갔어요.`],
  request_started: (r) => ['도움이 시작됐어요', `"${r.title}" 도움이 시작되었습니다.`],
  request_withdrawn: (r) => ['도우미가 포기했어요', `"${r.title}" 요청이 다시 대기 상태로 돌아갑니다.`],
  request_cancelled: (r) => ['요청이 취소됐어요', `"${r.title}" 요청이 취소되었습니다.`],
  request_completed: (r) => ['도움이 완료됐어요', `"${r.title}" 도움이 완료되었습니다. 수고하셨어요!`],
  request_expired: (r) => ['요청이 마감됐어요', `"${r.title}" 요청이 아무도 수락하지 않아 마감되었습니다.`],
  review_received: (r) => ['후기가 도착했어요', `"${r.title}" 도움에 대한 후기가 도착했어요. 내 정보에서 확인해 보세요.`],
  tip_received: (r, extra) => ['팁을 받았어요', `"${r.title}" 도움에 ${Number(extra && extra.points) || 0}포인트 팁이 도착했어요. 감사 인사를 받았네요!`],
};

// 내 요청/내가 돕는 요청의 상태 변화 → 상대 한 사람에게 (카테고리 알림 설정과 무관)
async function notifyUser(userId, type, requestId, extra) {
  const make = MESSAGES[type];
  if (!make || !userId) return 0;
  const r = await loadRequest(requestId);
  if (!r) return 0;
  const [title, body] = make(r, extra);
  return deliver(Number(r.group_id), requestId, type, title, clip(body, 255), [Number(userId)]);
}

// 등급이 올랐을 때 (요청과 무관한 알림)
async function notifyTierUp(userId, groupId, tierName) {
  return deliver(
    Number(groupId), null, 'tier_up', '등급이 올랐어요',
    clip(`축하합니다! ${tierName} 등급이 되었습니다. 하루 요청 한도가 늘어납니다.`, 255), [Number(userId)]
  );
}

// API 응답을 기다리게 하지 않고 백그라운드로 보낸다. 실패해도 요청 처리 결과에는 영향 없음
const background = (promise) => { promise.catch((e) => console.error('[notify]', e.message)); };

// ---------------------------------------------------------------- 인박스

async function listNotifications(userId, { unreadOnly, limit, before }) {
  const [rows] = await pool.query(
    `${NOTIF_SELECT}
      WHERE n.user_id = ?${unreadOnly ? ' AND n.read_at IS NULL' : ''}${before ? ' AND n.id < ?' : ''}
      ORDER BY n.id DESC LIMIT ?`,
    before ? [userId, before, limit] : [userId, limit]
  );
  const [[c]] = await pool.query('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [userId]);
  return {
    items: rows.map(toDto),
    unreadCount: Number(c.n),
    nextBefore: rows.length === limit ? Number(rows[rows.length - 1].id) : null,
  };
}

// 내 알림만 읽음 처리 (남의 id 를 보내도 영향 없음)
async function markRead(userId, ids) {
  const [r] = ids
    ? await pool.query('UPDATE notifications SET read_at = NOW() WHERE user_id = ? AND read_at IS NULL AND id IN (?)', [userId, ids])
    : await pool.query('UPDATE notifications SET read_at = NOW() WHERE user_id = ? AND read_at IS NULL', [userId]);
  const [[c]] = await pool.query('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [userId]);
  return { updated: r.affectedRows, unreadCount: Number(c.n) };
}

async function purgeOld(days = 14) {
  const [r] = await pool.query('DELETE FROM notifications WHERE created_at < NOW() - INTERVAL ? DAY', [days]);
  return r.affectedRows;
}

// ---------------------------------------------------------------- 카테고리별 알림 설정

// 내가 볼 수 있는 카테고리만 (히든은 해당 성별에게만). 설정 행이 없으면 켜짐
async function getSettings(userId, gender) {
  const [rows] = await pool.query(
    `SELECT c.code, c.name, COALESCE(s.notify, 1) AS notify
       FROM categories c LEFT JOIN user_category_settings s ON s.category_id = c.id AND s.user_id = ?
      WHERE c.is_active = 1 AND (c.required_gender IS NULL OR c.required_gender = ?)
      ORDER BY c.sort_order, c.id`,
    [userId, gender]
  );
  return rows.map((r) => ({ code: r.code, name: r.name, notify: Number(r.notify) === 1 }));
}

/**
 * changes: { code: boolean, ... } 부분 변경 / all: boolean 전체 변경
 * 모르는 코드와 "내게 안 보이는(히든) 코드"는 똑같은 400 — 하나라도 있으면 전부 반영하지 않는다
 */
async function updateSettings(userId, gender, { changes, all }) {
  const [vis] = await pool.query(
    'SELECT id, code FROM categories WHERE is_active = 1 AND (required_gender IS NULL OR required_gender = ?)',
    [gender]
  );
  const byCode = new Map(vis.map((c) => [c.code, Number(c.id)]));
  let pairs;
  if (all !== undefined) {
    pairs = vis.map((c) => [userId, Number(c.id), all ? 1 : 0]);
  } else {
    pairs = Object.entries(changes).map(([code, on]) => {
      if (!byCode.has(code)) throw new HttpError(400, 'UNKNOWN_CATEGORY', `알 수 없는 카테고리입니다: ${code}`);
      return [userId, byCode.get(code), on ? 1 : 0];
    });
  }
  if (pairs.length) {
    await pool.query(
      'INSERT INTO user_category_settings (user_id, category_id, notify) VALUES ? ON DUPLICATE KEY UPDATE notify = VALUES(notify)',
      [pairs]
    );
  }
  return getSettings(userId, gender);
}

module.exports = {
  notifyRequestCreated, notifyUser, notifyTierUp, background, listNotifications, markRead, purgeOld, getSettings, updateSettings,
};
