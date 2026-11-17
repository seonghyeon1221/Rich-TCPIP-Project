'use strict';
/**
 * 신고/제재 운영자 도구 (이 컴퓨터에서만 실행) — 사용자는 닉네임으로 지정한다
 *   npm run moderate -- reports [pending|dismissed|actioned|all]   신고 목록 (기본 pending)
 *   npm run moderate -- user <닉네임>                              사용자 상태/신뢰점수/신고 이력
 *   npm run moderate -- dismiss <신고번호>                         허위/무혐의 처리 (신뢰점수 복구)
 *   npm run moderate -- action <신고번호>                          신고 인정(조치됨)
 *   npm run moderate -- suspend <닉네임> <시간>                    임시정지 (시간 단위, 1~8760)
 *   npm run moderate -- ban <닉네임>                               영구정지
 *   npm run moderate -- unban <닉네임>                             정지/영구정지 해제
 */
const { pool, closePool } = require('../src/db');
const { getNumber } = require('../src/services/settings');

const [cmd, a1, a2] = process.argv.slice(2);
const fail = (m) => { console.error(m); process.exitCode = 1; };

async function userByNick(nick) {
  if (!nick) throw new Error('닉네임이 필요합니다.');
  const [rows] = await pool.query('SELECT id, nickname, status, suspended_until, trust_score, tier_code, total_help_count FROM users WHERE nickname = ?', [nick]);
  if (!rows.length) throw new Error(`닉네임 "${nick}" 사용자가 없습니다.`);
  return rows[0];
}

async function main() {
  if (cmd === 'reports') {
    const status = a1 || 'pending';
    if (!['pending', 'dismissed', 'actioned', 'all'].includes(status)) throw new Error('상태는 pending|dismissed|actioned|all');
    const [rows] = await pool.query(
      `SELECT r.id, r.status, r.reason, r.detail, r.created_at, rp.nickname AS reporter, tg.nickname AS target, r.request_id
         FROM reports r JOIN users rp ON rp.id = r.reporter_id JOIN users tg ON tg.id = r.target_user_id
        ${status === 'all' ? '' : 'WHERE r.status = ?'} ORDER BY r.id DESC LIMIT 100`,
      status === 'all' ? [] : [status]
    );
    if (!rows.length) return console.log('(신고 없음)');
    for (const r of rows) {
      console.log(`#${r.id} [${r.status}] ${r.reason} | 신고자 ${r.reporter} → 대상 ${r.target} | 요청 ${r.request_id ?? '-'} | ${r.created_at}${r.detail ? ` | ${r.detail}` : ''}`);
    }
  } else if (cmd === 'user') {
    const u = await userByNick(a1);
    const [[c]] = await pool.query(
      "SELECT SUM(status='pending') AS pending, SUM(status='actioned') AS actioned, SUM(status='dismissed') AS dismissed, COUNT(*) AS total FROM reports WHERE target_user_id = ?",
      [u.id]
    );
    console.log(`${u.nickname}: 상태 ${u.status}${u.suspended_until ? ` (until ${u.suspended_until})` : ''}, 신뢰점수 ${u.trust_score}, 등급 ${u.tier_code}, 누적 도움 ${u.total_help_count}`);
    console.log(`  받은 신고: 총 ${c.total} (대기 ${c.pending || 0} / 조치됨 ${c.actioned || 0} / 무혐의 ${c.dismissed || 0})`);
  } else if (cmd === 'dismiss' || cmd === 'action') {
    const id = Number(a1);
    if (!Number.isSafeInteger(id) || id < 1) throw new Error('신고번호가 올바르지 않습니다.');
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query('SELECT * FROM reports WHERE id = ? FOR UPDATE', [id]);
      if (!rows.length) throw new Error(`신고 #${id} 가 없습니다.`);
      const r = rows[0];
      if (cmd === 'dismiss') {
        if (r.status === 'dismissed') throw new Error(`신고 #${id} 는 이미 무혐의 처리됨`);
        await conn.query("UPDATE reports SET status = 'dismissed' WHERE id = ?", [id]);
        // 접수 때 깎은 신뢰점수를 되돌린다 (이미 '조치됨'이던 건도 무혐의로 바뀌면 복구)
        const penalty = await getNumber('report_trust_penalty', 5);
        await conn.query('UPDATE users SET trust_score = LEAST(200, trust_score + ?) WHERE id = ?', [penalty, r.target_user_id]);
      } else {
        if (r.status !== 'pending') throw new Error(`신고 #${id} 는 ${r.status} 상태라서 조치할 수 없습니다 (pending 만 가능).`);
        await conn.query("UPDATE reports SET status = 'actioned' WHERE id = ?", [id]);
      }
      await conn.commit();
      console.log(`신고 #${id}: ${r.status} → ${cmd === 'dismiss' ? 'dismissed' : 'actioned'}`);
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    } finally {
      conn.release();
    }
  } else if (cmd === 'suspend') {
    const hours = Number(a2);
    if (!Number.isInteger(hours) || hours < 1 || hours > 8760) throw new Error('시간은 1~8760 사이 정수여야 합니다.');
    const u = await userByNick(a1);
    if (u.status === 'banned') throw new Error('영구정지된 사용자입니다. 먼저 unban 하세요.');
    await pool.query("UPDATE users SET status = 'suspended', suspended_until = NOW() + INTERVAL ? HOUR WHERE id = ?", [hours, u.id]);
    console.log(`${u.nickname}: ${hours}시간 임시정지`);
  } else if (cmd === 'ban') {
    const u = await userByNick(a1);
    await pool.query("UPDATE users SET status = 'banned', suspended_until = NULL WHERE id = ?", [u.id]);
    console.log(`${u.nickname}: 영구정지`);
  } else if (cmd === 'unban') {
    const u = await userByNick(a1);
    await pool.query("UPDATE users SET status = 'active', suspended_until = NULL WHERE id = ?", [u.id]);
    console.log(`${u.nickname}: 정지 해제`);
  } else {
    console.log('사용법: npm run moderate -- reports|user|dismiss|action|suspend|ban|unban ... (파일 상단 주석 참고)');
    process.exitCode = 1;
  }
}

main().catch((e) => fail(e.message)).finally(() => closePool());
