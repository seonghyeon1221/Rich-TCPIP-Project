'use strict';
const { pool } = require('../db');

/**
 * 읽지 않은 채팅 개수.
 *  - 내가 읽은 마지막 메시지 id(chat_reads.last_read_id)보다 새롭고, 내가 보낸 것이 아닌 메시지만 센다.
 *  - 현재 도우미와의 대화만 센다 (도우미가 바뀌기 전 대화, 확인 전 대화는 세지 않음). 차단 관계의 대화는 세지 않는다.
 *  - requests.js 와 chat.js 가 함께 쓰므로 db 만 의존하는 별도 파일로 둔다 (서로 import 하면 순환).
 */
const BASE = `
  FROM help_requests r
  JOIN chat_messages m ON m.request_id = r.id AND m.helper_id = r.helper_id
  LEFT JOIN chat_reads cr ON cr.request_id = r.id AND cr.user_id = ?
 WHERE r.helper_confirmed = 1 AND r.helper_id IS NOT NULL
   AND r.status IN ('accepted','in_progress','completed','cancelled')
   AND (r.requester_id = ? OR r.helper_id = ?)
   AND m.sender_id <> ?
   AND m.id > COALESCE(cr.last_read_id, 0)
   AND NOT EXISTS (
     SELECT 1 FROM blocks b
      WHERE (b.blocker_id = ? AND b.blocked_id = IF(r.requester_id = ?, r.helper_id, r.requester_id))
         OR (b.blocked_id = ? AND b.blocker_id = IF(r.requester_id = ?, r.helper_id, r.requester_id)))`;
const p = (u) => [u, u, u, u, u, u, u, u];

// 여러 요청의 읽지 않은 개수 → Map(requestId → n)
async function countsFor(userId, requestIds) {
  const out = new Map();
  if (!requestIds.length) return out;
  const [rows] = await pool.query(`SELECT r.id AS rid, COUNT(*) AS n ${BASE} AND r.id IN (?) GROUP BY r.id`, [...p(userId), requestIds]);
  for (const r of rows) out.set(String(r.rid), Number(r.n));
  return out;
}

// 내 전체 읽지 않은 개수 (탭 배지용)
async function summary(userId) {
  const [rows] = await pool.query(`SELECT r.id AS rid, COUNT(*) AS n ${BASE} GROUP BY r.id ORDER BY MAX(m.id) DESC LIMIT 100`, p(userId));
  const rooms = rows.map((r) => ({ requestId: Number(r.rid), unread: Number(r.n) }));
  return { total: rooms.reduce((a, r) => a + r.unread, 0), rooms };
}

// 읽은 위치를 앞으로만 옮긴다 (뒤로 돌아가지 않음)
async function markRead(userId, requestId, uptoId) {
  if (!uptoId) return;
  await pool.query(
    `INSERT INTO chat_reads (request_id, user_id, last_read_id) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE last_read_id = GREATEST(last_read_id, VALUES(last_read_id))`,
    [requestId, userId, uptoId]
  );
}

module.exports = { countsFor, summary, markRead };
