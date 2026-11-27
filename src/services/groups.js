'use strict';
const { pool } = require('../db');
const { generateGroupName } = require('./groupNaming');
const { HttpError } = require('../errors');
const { iso } = require('../utils/time');

// 내가 보는 그룹 이름: 내가 정한 이름(alias)이 있으면 그것, 없으면 AI 가 지은 기본 이름.
// alias 는 본인 응답에만 들어가고 다른 멤버에게는 어떤 경로로도 나가지 않는다.
const groupDto = (id, defaultName, alias, memberCount) => ({
  ...(id === undefined ? {} : { id: Number(id) }),
  name: alias || defaultName,
  defaultName,
  customName: alias || null,
  memberCount: Number(memberCount),
});

// "지금 이 Wi-Fi 에 접속 중" 으로 칠 시간 (분). 앱이 켜져 있는 동안 주기적으로 /groups/check 를 부르며 갱신된다.
const ONLINE_WINDOW_MIN = 10;

/** 이 기기가 지금 이 네트워크에 있다고 기록 (접속 중 인원 계산용). 네트워크 해시만 저장하고 IP 는 남기지 않는다. */
async function touchPresence(db, deviceId, net) {
  if (!deviceId) return;
  await db.query('UPDATE devices SET last_seen_at = NOW(), last_network_hash = ? WHERE id = ?', [net.hash, deviceId]);
}

/** 이 그룹 멤버 중 지금 이 Wi-Fi 에 접속해 있는 사람 수 (로그아웃된 기기 제외) */
async function onlineCount(db, groupId, net) {
  const [[r]] = await db.query(
    `SELECT COUNT(DISTINCT d.user_id) AS n
       FROM devices d JOIN group_members m ON m.user_id = d.user_id AND m.group_id = ?
      WHERE d.last_network_hash = ? AND d.refresh_token_hash IS NOT NULL
        AND d.last_seen_at >= NOW() - INTERVAL ? MINUTE`,
    [groupId, net.hash, ONLINE_WINDOW_MIN]
  );
  return Number(r.n);
}

const PROMPT_NO_GROUP = '이 네트워크에는 아직 그룹이 없습니다. 새 그룹을 만들고 가입하시겠습니까?';
const PROMPT_JOIN = '이 네트워크의 그룹에 가입하시겠습니까?';

/**
 * 현재 네트워크에서 이 사용자의 그룹 상태
 *  - member         : 이미 가입됨 → 바로 사용 (자동 로그인 완료 상태)
 *  - join_available : 그룹은 있으나 미가입 → "그룹에 가입하시겠습니까?" 표시
 *  - no_group       : 이 네트워크 최초 → "새 그룹을 만들고 가입하시겠습니까?" 표시
 */
async function getNetworkState(db, userId, net) {
  const [rows] = await db.query(
    `SELECT g.id, g.name,
            (SELECT COUNT(*) FROM group_members WHERE group_id = g.id) AS member_count,
            EXISTS(SELECT 1 FROM group_members m WHERE m.group_id = g.id AND m.user_id = ?) AS is_member,
            (SELECT m2.alias FROM group_members m2 WHERE m2.group_id = g.id AND m2.user_id = ?) AS my_alias
       FROM local_groups g
      WHERE g.network_hash = ?`,
    [userId, userId, net.hash]
  );
  if (!rows.length) return { state: 'no_group', prompt: PROMPT_NO_GROUP };

  const g = rows[0];
  const online = await onlineCount(db, g.id, net);
  if (Number(g.is_member) === 1) {
    return { state: 'member', group: { ...groupDto(g.id, g.name, g.my_alias, g.member_count), onlineCount: online } };
  }
  // 아직 가입 전이므로 기본 이름만 보여 준다 (그룹 id 도 노출하지 않음)
  return {
    state: 'join_available',
    group: { ...groupDto(undefined, g.name, null, g.member_count), onlineCount: online },
    prompt: PROMPT_JOIN,
  };
}

/**
 * 그룹 가입 (없으면 생성). 여러 번/동시에 호출해도 안전하다.
 * @returns {{ created: boolean, joined: boolean, group: {id, name, memberCount} }}
 */
async function joinGroup(userId, net, loc) {
  // 그룹 이름은 사용자가 정하지 않는다. 이 네트워크에 그룹이 아직 없을 때만, 위치(동네 단위) 기반으로 서버가 만든다.
  // 네트워크 호출(역지오코딩)이 있을 수 있으므로 트랜잭션 밖에서 미리 계산한다.
  let autoName = null;
  const [exist] = await pool.query('SELECT 1 FROM local_groups WHERE network_hash = ?', [net.hash]);
  if (!exist.length) {
    const isTaken = async (n) => {
      const [r] = await pool.query('SELECT 1 FROM local_groups WHERE name = ? LIMIT 1', [n]);
      return r.length > 0;
    };
    try {
      autoName = (await generateGroupName({ lat: loc && loc.lat, lng: loc && loc.lng, hash: net.hash, isTaken })).name;
    } catch (_) {
      autoName = null;
    }
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    let created = false;
    let [rows] = await conn.query('SELECT id, name FROM local_groups WHERE network_hash = ?', [net.hash]);
    if (!rows.length) {
      const name = autoName || `이웃 모임 ${net.hash.slice(0, 4).toUpperCase()}`;
      try {
        await conn.query(
          'INSERT INTO local_groups (name, gateway_bssid, subnet_cidr, network_hash, created_by) VALUES (?, ?, ?, ?, ?)',
          [name, net.bssid, net.subnet, net.hash, userId]
        );
        created = true;
      } catch (e) {
        if (e.code !== 'ER_DUP_ENTRY') throw e; // 동시에 다른 사용자가 먼저 만든 경우
      }
      [rows] = await conn.query('SELECT id, name FROM local_groups WHERE network_hash = ?', [net.hash]);
    }
    const group = rows[0];

    const [ins] = await conn.query('INSERT IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)', [
      group.id,
      userId,
    ]);
    const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?', [group.id]);
    const [[mine]] = await conn.query('SELECT alias FROM group_members WHERE group_id = ? AND user_id = ?', [group.id, userId]);

    await conn.commit();
    return {
      created,
      joined: ins.affectedRows === 1,
      group: groupDto(group.id, group.name, mine && mine.alias, n),
    };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

/**
 * 내가 보는 그룹 이름 바꾸기. name 이 null/빈 문자열이면 기본 이름으로 되돌린다.
 * 현재 네트워크의 내 그룹에만 적용되고, 다른 멤버가 보는 이름(기본 이름)은 바뀌지 않는다.
 */
async function setAlias(userId, net, name) {
  const [r] = await pool.query(
    `UPDATE group_members m JOIN local_groups g ON g.id = m.group_id
        SET m.alias = ?
      WHERE m.user_id = ? AND g.network_hash = ?`,
    [name, userId, net.hash]
  );
  if (!r.affectedRows) {
    // 값이 같아 변경이 없는 경우(affectedRows 0)와 가입 안 한 경우를 구분
    const state = await getNetworkState(pool, userId, net);
    if (state.state !== 'member') {
      throw new HttpError(403, 'NOT_GROUP_MEMBER', '이 네트워크의 그룹에 가입해야 이름을 바꿀 수 있습니다.', { network: state });
    }
    return state.group;
  }
  return (await getNetworkState(pool, userId, net)).group;
}

/**
 * 내가 가입한 Wi-Fi 그룹 전체. 리치의 그룹은 Wi-Fi(네트워크) 하나에 하나씩 생기고,
 * 그 Wi-Fi 에 실제로 연결돼 있을 때만 열린다 → 지금 연결된 그룹(isCurrent)만 들어갈 수 있다.
 * 네트워크 정보(해시/주소)는 내려보내지 않는다.
 */
async function listMyGroups(userId, net) {
  const [rows] = await pool.query(
    `SELECT g.id, g.name, m.alias, m.joined_at, (g.network_hash = ?) AS is_current,
            (SELECT COUNT(*) FROM group_members x WHERE x.group_id = g.id) AS member_count,
            (SELECT MAX(d.last_seen_at) FROM devices d WHERE d.user_id = ? AND d.last_network_hash = g.network_hash) AS my_last_seen
       FROM group_members m JOIN local_groups g ON g.id = m.group_id
      WHERE m.user_id = ?
      ORDER BY is_current DESC, my_last_seen DESC, m.joined_at DESC`,
    [net.hash, userId, userId]
  );
  const out = [];
  for (const r of rows) {
    const current = Number(r.is_current) === 1;
    out.push({
      ...groupDto(r.id, r.name, r.alias, r.member_count),
      isCurrent: current,
      onlineCount: current ? await onlineCount(pool, r.id, net) : null,
      joinedAt: iso(r.joined_at),
      lastVisitedAt: iso(r.my_last_seen),
    });
  }
  return out;
}

/**
 * 지금 Wi-Fi 의 그룹에서 나가기. 계정(닉네임·포인트·등급·기프티콘)은 그대로이고, 이 그룹의 멤버십만 지운다.
 *  - 이 그룹에서 진행 중(수락됨/진행 중)인 도움이 있으면 나갈 수 없다 (상대방이 기다리고 있으므로)
 *  - 내가 올린 대기 중 요청은 자동으로 취소한다
 *  - 다시 이 Wi-Fi 에 연결하면 언제든 다시 가입할 수 있다 (그룹은 남는다)
 */
async function leaveGroup(userId, net) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[g]] = await conn.query(
      `SELECT g.id, g.name FROM local_groups g JOIN group_members m ON m.group_id = g.id AND m.user_id = ?
        WHERE g.network_hash = ? FOR UPDATE`,
      [userId, net.hash]
    );
    if (!g) throw new HttpError(409, 'NOT_GROUP_MEMBER', '이 Wi-Fi 그룹에 가입되어 있지 않습니다.');

    const [[active]] = await conn.query(
      `SELECT COUNT(*) AS n FROM help_requests
        WHERE group_id = ? AND (requester_id = ? OR helper_id = ?) AND status IN ('accepted', 'in_progress')`,
      [g.id, userId, userId]
    );
    if (Number(active.n) > 0) {
      throw new HttpError(409, 'ACTIVE_HELP_IN_GROUP', `이 그룹에서 진행 중인 도움이 ${active.n}건 있어요. 완료하거나 취소한 뒤에 나갈 수 있어요.`, { count: Number(active.n) });
    }
    const [waiting] = await conn.query(
      "SELECT id FROM help_requests WHERE group_id = ? AND requester_id = ? AND status = 'waiting' FOR UPDATE",
      [g.id, userId]
    );
    if (waiting.length) {
      const ids = waiting.map((w) => w.id);
      await conn.query("UPDATE help_requests SET status = 'cancelled' WHERE id IN (?)", [ids]);
      await conn.query('INSERT INTO help_logs (request_id, actor_id, from_status, to_status, note) VALUES ?',
        [ids.map((id) => [id, userId, 'waiting', 'cancelled', '그룹 나가기로 취소'])]);
    }
    await conn.query('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', [g.id, userId]);
    await conn.commit();
    return { left: true, group: { name: g.name }, cancelledRequests: waiting.length };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

module.exports = { getNetworkState, joinGroup, setAlias, touchPresence, listMyGroups, leaveGroup, ONLINE_WINDOW_MIN };
