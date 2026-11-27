'use strict';
const { WebSocketServer } = require('ws');
const { pool } = require('../db');
const { verifyAccess } = require('../utils/tokens');
const { resolveNetwork } = require('../utils/network');
const { SUSPENDED_SQL } = require('../middleware/auth');

/**
 * 실시간 알림 허브 (WebSocket, 경로 /ws)
 *
 * 프로토콜 (모두 JSON 한 줄)
 *   클라이언트 → 서버  {type:'auth', token:<액세스 토큰>}   연결 직후 5초 안에 보내야 함. 토큰 갱신 때도 같은 메시지를 다시 보낸다
 *                      {type:'ping'}                         25초마다 권장. 서버가 세션/계정 상태를 다시 확인한다
 *   서버 → 클라이언트  {type:'ready', serverTime}            인증 완료
 *                      {type:'notification', notification:{...}}
 *                      {type:'pong'}
 *                      {type:'error', code, message}          직후 연결을 닫는다 (닫기 코드 4401 인증 / 4403 권한 / 4400 형식 / 4409 다른 연결로 교체)
 *
 * 보안
 *  - 토큰을 URL(쿼리스트링)에 싣지 않는다 (로그/히스토리에 남기 때문) → 첫 메시지로 인증
 *  - REST 와 똑같이: 세션 유효 + 계정 정지 아님 + 서버와 같은 로컬 네트워크 + 그 네트워크 그룹의 멤버
 *  - 알림은 "그 연결이 인증된 그룹"의 것만 전달한다
 *  - 액세스 토큰 만료 시각에 연결을 끊는다 (갱신하려면 auth 메시지를 다시 보냄)
 *  - 한 기기당 연결 1개 (새로 연결하면 이전 연결은 교체됨)
 */
const AUTH_TIMEOUT_MS = Number(process.env.WS_AUTH_TIMEOUT_MS) || 5000;
const HEARTBEAT_MS = 30_000;
const REVALIDATE_MS = 60_000;
const MAX_PAYLOAD = 4096;

const byUser = new Map(); // userId -> Set<conn>
const byDevice = new Map(); // deviceId -> conn
let wss = null;
let timers = [];

const sendJson = (ws, obj) => {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
};
function closeWith(ws, code, errCode, message) {
  if (errCode) sendJson(ws, { type: 'error', code: errCode, message });
  try { ws.close(code, errCode || ''); } catch { /* 이미 닫힘 */ }
}

function register(conn) {
  const old = byDevice.get(conn.deviceId);
  if (old && old !== conn) closeWith(old.ws, 4409, 'REPLACED', '같은 기기의 새 연결로 교체되었습니다.');
  byDevice.set(conn.deviceId, conn);
  if (!byUser.has(conn.userId)) byUser.set(conn.userId, new Set());
  byUser.get(conn.userId).add(conn);
}
function unregister(conn) {
  if (byDevice.get(conn.deviceId) === conn) byDevice.delete(conn.deviceId);
  const set = byUser.get(conn.userId);
  if (set) {
    set.delete(conn);
    if (!set.size) byUser.delete(conn.userId);
  }
}

// REST 의 requireAuth + requireLocalNetwork + requireGroupMember 와 같은 검사를 한 번에
async function authenticate(token, remoteAddress) {
  let claims;
  try {
    claims = verifyAccess(token);
  } catch (e) {
    return e.name === 'TokenExpiredError'
      ? { err: ['TOKEN_EXPIRED', '액세스 토큰이 만료되었습니다.'] }
      : { err: ['UNAUTHORIZED', '유효하지 않은 토큰입니다.'] };
  }
  const userId = Number(claims.sub);
  const [rows] = await pool.query(
    `SELECT u.id, u.gender, u.status, ${SUSPENDED_SQL}, (d.refresh_token_hash IS NOT NULL) AS session_active
       FROM devices d JOIN users u ON u.id = d.user_id
      WHERE d.id = ? AND d.user_id = ?`,
    [claims.did, userId]
  );
  if (!rows.length || Number(rows[0].session_active) !== 1) {
    return { err: ['SESSION_REVOKED', '로그아웃되었거나 만료된 세션입니다.'] };
  }
  if (rows[0].status === 'banned') return { err: ['ACCOUNT_BANNED', '이용이 영구 정지된 계정입니다.'] };
  if (Number(rows[0].is_suspended) === 1) return { err: ['ACCOUNT_SUSPENDED', '이용이 일시 정지된 계정입니다.'] };

  const net = resolveNetwork(remoteAddress);
  if (!net) return { err: ['NETWORK_UNKNOWN', '서버와 같은 로컬 네트워크에 연결되어 있지 않습니다.'], forbid: true };
  const [g] = await pool.query(
    `SELECT g.id FROM local_groups g JOIN group_members m ON m.group_id = g.id AND m.user_id = ? WHERE g.network_hash = ?`,
    [userId, net.hash]
  );
  if (!g.length) return { err: ['NOT_GROUP_MEMBER', '이 네트워크의 그룹에 가입해야 알림을 받을 수 있습니다.'], forbid: true };

  return { userId, deviceId: Number(claims.did), groupId: Number(g[0].id), exp: claims.exp * 1000 };
}

// 세션/계정 상태만 다시 확인 (ping 이나 주기 점검에서 사용)
async function stillValid(conn) {
  const [rows] = await pool.query(
    `SELECT u.status, ${SUSPENDED_SQL}, (d.refresh_token_hash IS NOT NULL) AS session_active
       FROM devices d JOIN users u ON u.id = d.user_id WHERE d.id = ? AND d.user_id = ?`,
    [conn.deviceId, conn.userId]
  );
  if (!rows.length || Number(rows[0].session_active) !== 1) return ['SESSION_REVOKED', '로그아웃되었거나 만료된 세션입니다.'];
  if (rows[0].status === 'banned') return ['ACCOUNT_BANNED', '이용이 영구 정지된 계정입니다.'];
  if (Number(rows[0].is_suspended) === 1) return ['ACCOUNT_SUSPENDED', '이용이 일시 정지된 계정입니다.'];
  return null;
}

function armExpiry(conn) {
  clearTimeout(conn.expTimer);
  const ms = Math.max(0, conn.exp - Date.now());
  conn.expTimer = setTimeout(() => closeWith(conn.ws, 4401, 'TOKEN_EXPIRED', '액세스 토큰이 만료되었습니다. 새 토큰으로 다시 연결하세요.'), ms);
  conn.expTimer.unref();
}

function handleConnection(ws, req) {
  const remoteAddress = req.socket.remoteAddress;
  const conn = { ws, userId: null, deviceId: null, groupId: null, exp: 0, busy: false, lastPing: 0, expTimer: null };

  const authTimer = setTimeout(() => {
    if (!conn.userId) closeWith(ws, 4401, 'AUTH_TIMEOUT', '연결 후 5초 안에 auth 메시지를 보내야 합니다.');
  }, AUTH_TIMEOUT_MS);
  authTimer.unref();

  ws.on('message', async (raw, isBinary) => {
    if (isBinary) return closeWith(ws, 4400, 'BAD_MESSAGE', '텍스트(JSON) 메시지만 지원합니다.');
    let msg;
    try {
      msg = JSON.parse(raw.toString('utf8'));
    } catch {
      return closeWith(ws, 4400, 'BAD_MESSAGE', '잘못된 JSON 형식입니다.');
    }
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
      return closeWith(ws, 4400, 'BAD_MESSAGE', 'type 필드가 필요합니다.');
    }
    if (conn.busy) return; // 인증/점검 처리 중에 온 중복 메시지는 무시
    conn.busy = true;
    try {
      if (msg.type === 'auth') {
        if (typeof msg.token !== 'string' || msg.token.length > 2048) {
          return closeWith(ws, 4401, 'UNAUTHORIZED', '유효하지 않은 토큰입니다.');
        }
        const r = await authenticate(msg.token, remoteAddress);
        if (r.err) return closeWith(ws, r.forbid ? 4403 : 4401, r.err[0], r.err[1]);
        if (conn.userId && conn.userId !== r.userId) {
          return closeWith(ws, 4401, 'UNAUTHORIZED', '다른 사용자의 토큰으로 갱신할 수 없습니다.');
        }
        const first = !conn.userId;
        if (!first) unregister(conn);
        Object.assign(conn, { userId: r.userId, deviceId: r.deviceId, groupId: r.groupId, exp: r.exp });
        clearTimeout(authTimer);
        register(conn);
        armExpiry(conn);
        if (ws.readyState === 1) sendJson(ws, { type: 'ready', serverTime: new Date().toISOString() });
      } else if (!conn.userId) {
        closeWith(ws, 4401, 'UNAUTHORIZED', '먼저 auth 메시지로 인증하세요.');
      } else if (msg.type === 'ping') {
        const now = Date.now();
        if (now - conn.lastPing < 1000) return; // 과도한 ping 무시
        conn.lastPing = now;
        const bad = await stillValid(conn);
        if (bad) return closeWith(ws, 4401, bad[0], bad[1]);
        sendJson(ws, { type: 'pong' });
      } else {
        closeWith(ws, 4400, 'BAD_MESSAGE', `알 수 없는 메시지 type: ${msg.type.slice(0, 20)}`);
      }
    } catch (e) {
      console.error('[ws]', e.message);
      closeWith(ws, 1011, 'INTERNAL', '서버 오류가 발생했습니다.');
    } finally {
      conn.busy = false;
    }
  });

  ws.on('close', () => {
    clearTimeout(authTimer);
    clearTimeout(conn.expTimer);
    if (conn.userId) unregister(conn);
  });
  ws.on('error', () => { /* close 에서 정리 */ });
}

// http 와 https 서버 양쪽에 붙일 수 있다. 연결 관리(wss·타이머)는 한 벌만 둔다.
function attach(server) {
  const first = !wss;
  if (first) {
    wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD, perMessageDeflate: false });
    wss.on('connection', handleConnection);
  }

  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try { pathname = new URL(req.url, 'http://x').pathname; } catch { /* 이상한 URL */ }
    if (pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });
  if (!first) return;

  // 끊긴 연결 정리 (30초마다 ping, 응답 없으면 종료)
  timers.push(setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.once('pong', () => { ws.isAlive = true; });
      try { ws.ping(); } catch { /* 닫히는 중 */ }
    }
  }, HEARTBEAT_MS));

  // 로그아웃/정지된 계정 연결을 주기적으로 끊는다
  timers.push(setInterval(async () => {
    for (const conn of [...byDevice.values()]) {
      try {
        const bad = await stillValid(conn);
        if (bad) closeWith(conn.ws, 4401, bad[0], bad[1]);
      } catch (e) { console.error('[ws revalidate]', e.message); }
    }
  }, REVALIDATE_MS));
  timers.forEach((t) => t.unref());
}

// 이 사용자의 연결 중 groupId 가 맞는 것에만 전달. 보낸 연결 수를 반환
function sendToUser(userId, groupId, message) {
  const set = byUser.get(userId);
  let n = 0;
  if (!set) return 0;
  for (const conn of set) {
    if (conn.groupId === groupId) { sendJson(conn.ws, message); n += 1; }
  }
  return n;
}

// 로그아웃 즉시 그 기기의 연결을 끊는다
function closeDevice(deviceId) {
  const conn = byDevice.get(Number(deviceId));
  if (conn) closeWith(conn.ws, 4401, 'SESSION_REVOKED', '로그아웃되었습니다.');
}

function shutdown() {
  timers.forEach(clearInterval);
  timers = [];
  if (wss) {
    for (const ws of wss.clients) { try { ws.close(1001, 'SERVER_SHUTDOWN'); } catch { /* 무시 */ } }
    wss.close();
  }
}

const stats = () => ({ users: byUser.size, devices: byDevice.size });

module.exports = { attach, sendToUser, closeDevice, shutdown, stats };
