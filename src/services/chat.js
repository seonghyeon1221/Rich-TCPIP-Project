'use strict';
const { pool } = require('../db');
const { HttpError } = require('../errors');
const { iso } = require('../utils/time');
const { newId } = require('../utils/ids');
const hub = require('../realtime/hub');
const { getVisibleRow } = require('./requests');
const crypto_ = require('../utils/chatCrypto');
const unread = require('./chatUnread');
const push = require('./push');

const KEY = crypto_.loadKey(); // 키가 없거나 형식이 틀리면 서버가 시작 단계에서 바로 알려 준다
const UNREADABLE = '[읽을 수 없는 메시지]';

/**
 * 1:1 채팅 — 요청 하나마다 "요청자 ↔ 그 요청의 도우미" 두 사람만.
 *  - 요청자가 도우미를 확인(helper_confirmed)한 뒤에만 열린다.
 *  - 읽기: 요청이 수락/진행/완료/취소 상태이고 도우미가 정해져 있을 때 (도우미가 바뀌면 이전 대화는 새 도우미에게 안 보인다)
 *  - 쓰기: 수락/진행 중일 때만. 완료·취소 뒤에는 읽기 전용. 차단 관계가 되면 쓰기 불가.
 *  - 가시성은 요청 조회와 같은 규칙(getVisibleRow)을 거친다. 참여자가 아니면 403.
 *  - 메시지는 글자만(HTML 로 해석하지 않음). 제어문자는 제거하고 1~1000자.
 *  - 본문은 DB 에 암호문(AES-256-GCM, 키는 .env)으로만 저장한다 (utils/chatCrypto.js). 평문은 저장하지 않는다.
 *  - 읽지 않은 개수는 chat_reads(읽은 위치)로 센다 (chatUnread.js).
 */
const MAX_LEN = 1000;
const READABLE = ['accepted', 'in_progress', 'completed', 'cancelled'];
const WRITABLE = ['accepted', 'in_progress'];

// 암호문을 풀어서 응답으로 만든다. 변조되었거나 키가 달라 풀 수 없으면 그 한 건만 안내 문구로 대신한다.
const toDto = (m, viewerId) => ({
  id: Number(m.id),
  requestId: Number(m.request_id),
  senderId: Number(m.sender_id),
  mine: Number(m.sender_id) === viewerId,
  body: crypto_.decrypt(m.body_enc, { id: m.id, requestId: m.request_id, helperId: m.helper_id, senderId: m.sender_id }, KEY) ?? UNREADABLE,
  createdAt: iso(m.created_at),
});
const COLS = 'id, request_id, helper_id, sender_id, body_enc, created_at';

async function openRoom(ctx, requestId) {
  const row = await getVisibleRow(ctx, requestId);
  if (!row) throw new HttpError(404, 'NOT_FOUND', '요청을 찾을 수 없습니다.');
  const isRequester = Number(row.requester_id) === ctx.userId;
  const isHelper = row.helper_id !== null && Number(row.helper_id) === ctx.userId;
  if (!isRequester && !isHelper) throw new HttpError(403, 'FORBIDDEN', '이 요청의 요청자와 도우미만 채팅할 수 있습니다.');
  if (row.helper_id === null || Number(row.helper_confirmed) !== 1 || !READABLE.includes(row.status)) {
    throw new HttpError(409, 'CHAT_NOT_AVAILABLE', '요청자가 수락을 확인하면 채팅이 열려요.');
  }
  const peerId = isRequester ? Number(row.helper_id) : Number(row.requester_id);
  return {
    requestId: Number(row.id),
    helperId: Number(row.helper_id),
    peerId,
    peerNickname: isRequester ? row.hp_nickname : row.rq_nickname,
    selfNickname: isRequester ? row.rq_nickname : row.hp_nickname,
    // 프리미엄 이모티콘 (프리미엄이 끝났으면 null) — 채팅 상단과 말풍선 옆에 움짤로 보여 준다
    peerEmoji: (isRequester ? row.hp_emoji : row.rq_emoji) || null,
    peerAvatar: isRequester ? row.hp_avatar : row.rq_avatar,
    selfEmoji: (isRequester ? row.rq_emoji : row.hp_emoji) || null,
    status: row.status,
    canWrite: WRITABLE.includes(row.status),
  };
}

/**
 * 메시지 목록 (오래된 순). after 가 있으면 그보다 새 것만(새로고침/재연결용), before 가 있으면 그보다 오래된 것(더 보기).
 * 둘 다 없으면 가장 최근 limit 개.
 */
async function listMessages(ctx, requestId, { after, before, limit }) {
  const room = await openRoom(ctx, requestId);
  let rows;
  if (after) {
    [rows] = await pool.query(
      `SELECT ${COLS} FROM chat_messages WHERE request_id = ? AND helper_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
      [room.requestId, room.helperId, after, limit]
    );
  } else {
    [rows] = await pool.query(
      `SELECT ${COLS} FROM chat_messages
        WHERE request_id = ? AND helper_id = ?${before ? ' AND id < ?' : ''} ORDER BY id DESC LIMIT ?`,
      before ? [room.requestId, room.helperId, before, limit] : [room.requestId, room.helperId, limit]
    );
    rows.reverse();
  }
  // 최신 쪽을 읽었으면 읽음 처리 ("이전 대화 더 보기"(before)는 읽음에 영향 없음)
  if (!before && rows.length) await unread.markRead(ctx.userId, room.requestId, Number(rows[rows.length - 1].id));
  return {
    peer: { id: room.peerId, nickname: room.peerNickname, emoji: room.peerEmoji, avatarUrl: room.peerAvatar && /^[0-9a-f]{32}\.(jpg|png|webp)$/.test(room.peerAvatar) ? `/avatars/${room.peerAvatar}` : null },
    me: { emoji: room.selfEmoji },
    canWrite: room.canWrite,
    status: room.status,
    messages: rows.map((m) => toDto(m, ctx.userId)),
    hasMore: !after && rows.length === limit,
  };
}

function cleanBody(raw) {
  if (typeof raw !== 'string') throw new HttpError(400, 'VALIDATION', '메시지 내용(body)은 문자열이어야 합니다.');
  // 줄바꿈/탭은 남기고 나머지 제어문자와 양끝 공백은 제거
  const text = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (!text) throw new HttpError(400, 'VALIDATION', '메시지를 입력해 주세요.');
  if ([...text].length > MAX_LEN) throw new HttpError(400, 'VALIDATION', `메시지는 ${MAX_LEN}자 이하여야 합니다.`);
  return text;
}

async function sendMessage(ctx, requestId, rawBody) {
  const text = cleanBody(rawBody);
  const room = await openRoom(ctx, requestId);
  if (!room.canWrite) throw new HttpError(409, 'CHAT_CLOSED', '끝난 요청의 채팅은 읽기만 할 수 있어요.');
  const [blocked] = await pool.query(
    'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1',
    [ctx.userId, room.peerId, room.peerId, ctx.userId]
  );
  if (blocked.length) throw new HttpError(403, 'FORBIDDEN', '차단 관계에서는 메시지를 보낼 수 없습니다.');

  // 보내는 순간에도 도우미가 그대로인지 확인 (그 사이 포기/거절로 바뀌었다면 저장하지 않는다)
  const id = newId();
  const enc = crypto_.encrypt(text, { id, requestId: room.requestId, helperId: room.helperId, senderId: ctx.userId }, KEY);
  const [ins] = await pool.query(
    `INSERT INTO chat_messages (id, request_id, helper_id, sender_id, body_enc)
     SELECT ?, r.id, r.helper_id, ?, ? FROM help_requests r
      WHERE r.id = ? AND r.helper_id = ? AND r.helper_confirmed = 1 AND r.status IN ('accepted','in_progress')`,
    [id, ctx.userId, enc, room.requestId, room.helperId]
  );
  if (ins.affectedRows !== 1) throw new HttpError(409, 'CHAT_CLOSED', '이 채팅은 더 이상 보낼 수 없어요.');
  const [[m]] = await pool.query(`SELECT ${COLS} FROM chat_messages WHERE id = ?`, [id]);
  await unread.markRead(ctx.userId, room.requestId, id); // 보낸 사람은 그 시점까지의 대화를 본 것

  // 상대에게 실시간 전달 (접속 중일 때). 앱을 꺼 둔 상대는 채팅방을 열 때 목록으로 받는다.
  hub.sendToUser(room.peerId, ctx.groupId, { type: 'chat', requestId: room.requestId, from: room.selfNickname, fromEmoji: room.selfEmoji, message: { ...toDto(m, room.peerId) } });
  push.sendToUsers([room.peerId], push.forChat(room.requestId, room.selfNickname)); // 앱이 꺼진 상대에게 OS 푸시 (본문은 싣지 않음)
  return toDto(m, ctx.userId);
}

// 채팅방을 보고 있는 동안 도착한 메시지까지 읽음으로 표시 (앱이 호출)
async function markRoomRead(ctx, requestId) {
  const room = await openRoom(ctx, requestId);
  const [[mx]] = await pool.query('SELECT MAX(id) AS id FROM chat_messages WHERE request_id = ? AND helper_id = ?', [room.requestId, room.helperId]);
  if (mx.id !== null) await unread.markRead(ctx.userId, room.requestId, Number(mx.id));
  return unread.summary(ctx.userId);
}

async function purgeOld(days) {
  const [r] = await pool.query('DELETE FROM chat_messages WHERE created_at < NOW() - INTERVAL ? DAY', [days]);
  return r.affectedRows;
}

module.exports = { listMessages, sendMessage, markRoomRead, purgeOld, MAX_LEN };
