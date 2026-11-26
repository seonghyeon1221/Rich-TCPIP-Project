'use strict';
const fs = require('fs');
const { pool } = require('../db');
const config = require('../config');

/**
 * 푸시 알림 (FCM). 앱이 꺼져 있거나 백그라운드일 때 OS 알림으로 알려 준다.
 *  - 켜는 법: .env 의 FCM_SERVICE_ACCOUNT_PATH (서비스 계정 키 JSON 파일 경로). 없으면 푸시는 조용히 꺼진다(앱 안 실시간 알림은 그대로).
 *  - 개인정보: 푸시는 Google/Apple 서버를 거치므로 "내용"을 싣지 않는다. 제목과 고정 문구, 이동에 필요한 id 만 보낸다
 *    (채팅 본문, 요청 제목/설명, 카테고리 이름은 절대 포함하지 않는다). 자세한 내용은 앱을 열면 서버에서 받는다.
 *  - 보낼 대상: 토큰이 등록된 기기 중 "로그인 상태(세션 유효)"이고 영구정지가 아닌 계정의 기기만.
 *  - 토큰은 로그에 남기지 않는다. FCM 이 "없는 토큰"이라고 알려 주면 그 토큰은 삭제한다.
 *  - 앱이 앞에 떠 있으면 OS 가 FCM 알림 메시지를 표시하지 않고 앱이 WebSocket 으로 받으므로 중복되지 않는다.
 */
const BATCH = 500; // FCM 멀티캐스트 한 번에 보낼 수 있는 최대 토큰 수
// 토큰이 확실히 죽은 경우에만 지운다. invalid-argument 는 메시지 형식 오류일 수도 있어서 지우지 않는다(멀쩡한 토큰을 잃지 않게)
const INVALID_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);
// FCM 이 data 키로 쓰지 못하게 막은 이름 (쓰면 메시지 전체가 거절된다)
const RESERVED_DATA_KEY = /^(from|notification|message_type|collapse_key|gcm.*|google.*)$/i;

let sender = null; // async (tokens, msg) => [{ ok:boolean, invalid:boolean }]  (tokens 와 같은 순서)

function firebaseSender(messaging) {
  return async (tokens, msg) => {
    const res = await messaging.sendEachForMulticast({
      tokens,
      notification: { title: msg.title, body: msg.body },
      data: msg.data,
      android: { priority: 'high', collapseKey: msg.collapseKey, notification: { tag: msg.collapseKey } },
      apns: { headers: msg.collapseKey ? { 'apns-collapse-id': msg.collapseKey.slice(0, 64) } : {}, payload: { aps: { sound: 'default' } } },
    });
    return res.responses.map((r) => ({ ok: r.success, invalid: !r.success && !!r.error && INVALID_CODES.has(r.error.code), code: r.error && r.error.code }));
  };
}

/** 서버 시작 시 한 번 호출. 키 파일이 설정됐는데 읽을 수 없으면 오류를 던진다(설정 실수를 숨기지 않는다). */
function init() {
  const p = config.push.serviceAccountPath;
  if (!p) return false;
  let cred;
  try {
    cred = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    throw new Error(`[push] FCM_SERVICE_ACCOUNT_PATH 의 파일을 읽을 수 없습니다 (${e.code || e.message}). 경로와 권한을 확인하세요.`);
  }
  if (!cred || cred.type !== 'service_account' || !cred.private_key || !cred.client_email) {
    throw new Error('[push] FCM_SERVICE_ACCOUNT_PATH 의 파일이 Firebase 서비스 계정 키 형식이 아닙니다.');
  }
  const { initializeApp, cert, getApps } = require('firebase-admin/app');
  const { getMessaging } = require('firebase-admin/messaging');
  const app = getApps().length ? getApps()[0] : initializeApp({ credential: cert(cred) }, 'rich-push');
  sender = firebaseSender(getMessaging(app));
  return true;
}

const enabled = () => sender !== null;
// 테스트에서 가짜 발송기를 끼우는 용도 (null 이면 푸시 꺼짐)
function setSender(fn) { sender = fn; }

// ---------------------------------------------------------------- 토큰 관리

async function registerToken(userId, deviceId, token, platform) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // 같은 폰에서 계정을 바꿔 로그인했다면, 이전 계정의 기기에 붙어 있던 같은 토큰은 떼어 낸다 (이전 계정 알림이 이 폰에 뜨지 않게)
    await conn.query('DELETE FROM push_tokens WHERE token = ? AND device_id <> ?', [token, deviceId]);
    await conn.query(
      `INSERT INTO push_tokens (device_id, user_id, token, platform) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), token = VALUES(token), platform = VALUES(platform), updated_at = NOW()`,
      [deviceId, userId, token, platform]
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

async function forgetDevice(deviceId) {
  await pool.query('DELETE FROM push_tokens WHERE device_id = ?', [deviceId]);
}

// ---------------------------------------------------------------- 발송

async function tokensFor(userIds) {
  if (!userIds.length) return [];
  const [rows] = await pool.query(
    `SELECT pt.token FROM push_tokens pt
       JOIN devices d ON d.id = pt.device_id AND d.refresh_token_hash IS NOT NULL
       JOIN users u ON u.id = pt.user_id AND u.status <> 'banned'
      WHERE pt.user_id IN (?)`,
    [userIds]
  );
  return rows.map((r) => r.token);
}

/**
 * userIds 의 로그인된 기기들에 보낸다. msg = { title, body, data:{문자열만}, collapseKey }
 * 실패해도 호출한 쪽 처리에는 영향이 없도록 예외를 삼키고 로그만 남긴다(토큰은 로그에 안 남김). 보낸 토큰 수를 돌려준다.
 */
async function sendToUsers(userIds, msg) {
  if (!sender) return 0;
  try {
    for (const k of Object.keys(msg.data || {})) {
      if (RESERVED_DATA_KEY.test(k)) throw new Error(`푸시 data 키 "${k}" 는 FCM 예약어라 쓸 수 없습니다`);
    }
    const tokens = await tokensFor([...new Set(userIds.map(Number))]);
    let sent = 0;
    for (let i = 0; i < tokens.length; i += BATCH) {
      const chunk = tokens.slice(i, i + BATCH);
      const results = await sender(chunk, msg);
      const dead = [];
      const failed = {};
      results.forEach((r, k) => {
        if (r.ok) sent += 1;
        else {
          if (r.invalid) dead.push(chunk[k]);
          const c = r.code || (r.invalid ? 'invalid-token' : 'unknown');
          failed[c] = (failed[c] || 0) + 1;
        }
      });
      if (Object.keys(failed).length) console.error('[push] 발송 실패:', JSON.stringify(failed));
      if (dead.length) await pool.query('DELETE FROM push_tokens WHERE token IN (?)', [dead]);
    }
    return sent;
  } catch (e) {
    console.error('[push]', e.code || e.message);
    return 0;
  }
}

// ---------------------------------------------------------------- 문구 (내용 없는 고정 문구)

const GENERIC_BODY = '자세한 내용은 앱에서 확인해 주세요.';
const str = (v) => (v === null || v === undefined ? '' : String(v));

// 알림(notifications) → 푸시. 제목은 알림 제목(고정 문구), 본문은 고정 문구
function forNotification(type, requestId, title) {
  return {
    title: str(title).slice(0, 60) || '리치',
    body: GENERIC_BODY,
    data: { kind: 'notification', type: str(type), requestId: str(requestId) },
    collapseKey: requestId ? `req-${requestId}` : `n-${type}`,
  };
}

// 채팅 → 푸시. 본문은 보내지 않는다(닉네임만)
function forChat(requestId, fromNickname) {
  return {
    title: '새 채팅 메시지',
    body: `${str(fromNickname).slice(0, 20) || '상대'}님이 메시지를 보냈어요.`,
    data: { kind: 'chat', requestId: str(requestId), sender: str(fromNickname).slice(0, 20) },
    collapseKey: `chat-${requestId}`,
  };
}

module.exports = { RESERVED_DATA_KEY, init, enabled, setSender, registerToken, forgetDevice, sendToUsers, forNotification, forChat };
