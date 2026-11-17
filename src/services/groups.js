'use strict';
const { pool } = require('../db');
const { generateGroupName } = require('./groupNaming');
const { HttpError } = require('../errors');

// 내가 보는 그룹 이름: 내가 정한 이름(alias)이 있으면 그것, 없으면 AI 가 지은 기본 이름.
// alias 는 본인 응답에만 들어가고 다른 멤버에게는 어떤 경로로도 나가지 않는다.
const groupDto = (id, defaultName, alias, memberCount) => ({
  ...(id === undefined ? {} : { id: Number(id) }),
  name: alias || defaultName,
  defaultName,
  customName: alias || null,
  memberCount: Number(memberCount),
});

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
  if (Number(g.is_member) === 1) {
    return { state: 'member', group: groupDto(g.id, g.name, g.my_alias, g.member_count) };
  }
  // 아직 가입 전이므로 기본 이름만 보여 준다 (그룹 id 도 노출하지 않음)
  return { state: 'join_available', group: groupDto(undefined, g.name, null, g.member_count), prompt: PROMPT_JOIN };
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

module.exports = { getNetworkState, joinGroup, setAlias };
