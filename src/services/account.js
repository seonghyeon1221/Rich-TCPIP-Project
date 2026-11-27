'use strict';
/**
 * 계정: 비밀번호 변경 / 앱 안 탈퇴.
 *
 * 탈퇴(개인정보 보호법의 "지체 없이 파기" + 다른 사람의 기록 보존의 균형)
 *  - 바로 지우는 것: 이름, 본인인증 값(해시), 비밀번호, 기기/푸시 토큰, 알림, 그룹 가입, 차단 목록, 단골 목록, 내가 보낸 채팅, 이모티콘, 프리미엄 표시,
 *    내가 올린 요청의 위치 좌표/상세 설명/완료 인증 토큰
 *  - 익명으로 남기는 것: 도움 요청/완료 기록, 포인트 원장, 후기, 신고 (상대방과 운영 기록 보존용). 닉네임은 "탈퇴회원<번호>" 로 바뀐다.
 *  - 진행 중인 도움(수락/진행 중)이 있거나 환전 대기 건이 있으면 먼저 정리해야 한다. 내가 올린 대기 중 요청은 자동 취소.
 *  - 본인인증 값은 무작위 값으로 바뀌므로, 같은 사람이 나중에 새로 가입할 수 있다 (예전 기록과는 이어지지 않음).
 */
const crypto = require('crypto');
const { pool } = require('../db');
const config = require('../config');
const { HttpError } = require('../errors');
const { hashPassword, verifyPassword } = require('../utils/password');
const hub = require('../realtime/hub');
const push = require('./push');

const wrongPassword = () => new HttpError(401, 'WRONG_PASSWORD', '비밀번호가 올바르지 않습니다.');

// 비밀번호 확인 (연속 실패 시 로그인과 같은 잠금 규칙 적용)
async function checkPassword(userId, pw) {
  const [rows] = await pool.query(
    `SELECT password_hash, login_fail_count, (login_locked_until IS NOT NULL AND login_locked_until > NOW()) AS locked
       FROM users WHERE id = ?`,
    [userId]
  );
  if (!rows.length) throw new HttpError(404, 'NOT_FOUND', '사용자를 찾을 수 없습니다.');
  const u = rows[0];
  if (Number(u.locked) === 1) {
    throw new HttpError(429, 'LOGIN_LOCKED', `비밀번호를 여러 번 틀려서 잠시 쓸 수 없어요. ${config.auth.loginLockMinutes}분 뒤에 다시 시도해 주세요.`);
  }
  if (!u.password_hash) return u; // 비밀번호 도입 전 가입자: 확인할 값이 없다
  if (typeof pw !== 'string' || !(await verifyPassword(pw, u.password_hash))) {
    await pool.query(
      `UPDATE users
          SET login_locked_until = IF(login_fail_count + 1 >= ?, NOW() + INTERVAL ? MINUTE, login_locked_until),
              login_fail_count   = IF(login_fail_count + 1 >= ?, 0, login_fail_count + 1)
        WHERE id = ?`,
      [config.auth.loginMaxFails, config.auth.loginLockMinutes, config.auth.loginMaxFails, userId]
    );
    throw wrongPassword();
  }
  if (Number(u.login_fail_count) > 0) await pool.query('UPDATE users SET login_fail_count = 0 WHERE id = ?', [userId]);
  return u;
}

async function changePassword(auth, currentPassword, newPassword) {
  const u = await checkPassword(auth.userId, currentPassword);
  if (u.password_hash && currentPassword === newPassword) {
    throw new HttpError(400, 'VALIDATION', '지금 비밀번호와 다른 비밀번호를 정해 주세요.');
  }
  await pool.query('UPDATE users SET password_hash = ?, login_fail_count = 0 WHERE id = ?', [await hashPassword(newPassword), auth.userId]);
  // 다른 기기는 모두 로그아웃 (이 기기만 유지). 비밀번호가 새어 나갔을 때를 대비
  const [others] = await pool.query(
    'SELECT id FROM devices WHERE user_id = ? AND id <> ? AND refresh_token_hash IS NOT NULL',
    [auth.userId, auth.deviceId]
  );
  if (others.length) {
    await pool.query('UPDATE devices SET refresh_token_hash = NULL WHERE user_id = ? AND id <> ?', [auth.userId, auth.deviceId]);
    for (const d of others) { hub.closeDevice(Number(d.id)); await push.forgetDevice(Number(d.id)); }
  }
  return { ok: true, loggedOutDevices: others.length };
}

async function deleteAccount(auth, password) {
  const userId = auth.userId;
  await checkPassword(userId, password);

  const conn = await pool.getConnection();
  let deviceIds = [];
  let avatarFile = null;
  try {
    await conn.beginTransaction();
    await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);

    const [[act]] = await conn.query(
      "SELECT COUNT(*) AS n FROM help_requests WHERE (requester_id = ? OR helper_id = ?) AND status IN ('accepted', 'in_progress')",
      [userId, userId]
    );
    if (Number(act.n) > 0) {
      throw new HttpError(409, 'ACTIVE_REQUESTS', '진행 중인 도움이 있어요. 완료하거나 취소한 뒤에 탈퇴할 수 있어요.', { count: Number(act.n) });
    }
    const [[ex]] = await conn.query("SELECT COUNT(*) AS n FROM exchanges WHERE user_id = ? AND status IN ('pending', 'approved')", [userId]);
    if (Number(ex.n) > 0) {
      throw new HttpError(409, 'PENDING_EXCHANGE', '처리 중인 환전 신청이 있어요. 처리가 끝난 뒤에 탈퇴할 수 있어요.', { count: Number(ex.n) });
    }

    // 내가 올린 대기 중 요청은 취소로 정리
    const [waiting] = await conn.query("SELECT id FROM help_requests WHERE requester_id = ? AND status = 'waiting' FOR UPDATE", [userId]);
    if (waiting.length) {
      const ids = waiting.map((w) => w.id);
      await conn.query("UPDATE help_requests SET status = 'cancelled' WHERE id IN (?)", [ids]);
      await conn.query(
        'INSERT INTO help_logs (request_id, actor_id, from_status, to_status, note) VALUES ?',
        [ids.map((id) => [id, userId, 'waiting', 'cancelled', '탈퇴로 취소'])]
      );
    }

    const [devs] = await conn.query('SELECT id FROM devices WHERE user_id = ?', [userId]);
    deviceIds = devs.map((d) => Number(d.id));

    await conn.query('DELETE FROM devices WHERE user_id = ?', [userId]); // 푸시 토큰도 함께 삭제(ON DELETE CASCADE)
    await conn.query('DELETE FROM group_members WHERE user_id = ?', [userId]);
    await conn.query('DELETE FROM notifications WHERE user_id = ?', [userId]);
    await conn.query('DELETE FROM user_category_settings WHERE user_id = ?', [userId]);
    await conn.query('DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?', [userId, userId]);
    await conn.query('DELETE FROM favorite_helpers WHERE user_id = ? OR helper_id = ?', [userId, userId]);
    await conn.query('DELETE FROM chat_messages WHERE sender_id = ?', [userId]);
    await conn.query('DELETE FROM chat_reads WHERE user_id = ?', [userId]);

    // 내가 올린 요청의 위치 좌표와 상세 설명은 지운다 (제목/카테고리/완료 기록만 상대방 기록으로 남는다)
    await conn.query('DELETE FROM qr_tokens WHERE request_id IN (SELECT id FROM help_requests WHERE requester_id = ?)', [userId]);
    await conn.query('UPDATE help_requests SET latitude = NULL, longitude = NULL, description = NULL WHERE requester_id = ?', [userId]);

    const anonHash = crypto.createHash('sha256').update(crypto.randomBytes(32)).digest('hex');
    const [[av]] = await conn.query('SELECT avatar FROM users WHERE id = ?', [userId]);
    avatarFile = av ? av.avatar : null; // 프로필 사진 파일은 커밋 뒤에 지운다
    await conn.query(
      `UPDATE users
          SET nickname = CONCAT('탈퇴회원', id), real_name = '', identity_hash = ?, password_hash = NULL,
              emoji = NULL, avatar = NULL, premium_until = NULL, hide_from_ranking = 1,
              login_fail_count = 0, login_locked_until = NULL, status = 'deleted', deleted_at = NOW()
        WHERE id = ?`,
      [anonHash, userId]
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
  for (const id of deviceIds) hub.closeDevice(id);
  require('./profile').removeFile(avatarFile); // 프로필 사진 즉시 삭제
  return { ok: true };
}

module.exports = { changePassword, deleteAccount };
