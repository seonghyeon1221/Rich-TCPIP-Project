'use strict';
const { pool } = require('../db');
const { HttpError } = require('../errors');
const { getNetworkState } = require('../services/groups');

// requireAuth → requireLocalNetwork 뒤에 사용.
// 현재 네트워크의 그룹 멤버인지 확인하고 req.ctx = { userId, groupId, gender } 를 만든다.
// gender 는 서버 내부 필터링에만 쓰이며 응답에는 절대 포함하지 않는다.
async function requireGroupMember(req, res, next) {
  try {
    const [rows] = await pool.query(
      `SELECT g.id AS group_id, u.gender
         FROM local_groups g
         JOIN group_members m ON m.group_id = g.id AND m.user_id = ?
         JOIN users u ON u.id = m.user_id
        WHERE g.network_hash = ?`,
      [req.auth.userId, req.network.hash]
    );
    if (!rows.length) {
      const state = await getNetworkState(pool, req.auth.userId, req.network);
      throw new HttpError(403, 'NOT_GROUP_MEMBER', '이 네트워크의 그룹에 가입해야 이용할 수 있습니다.', {
        network: state,
      });
    }
    req.ctx = { userId: req.auth.userId, groupId: Number(rows[0].group_id), gender: rows[0].gender };
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { requireGroupMember };
