'use strict';
/**
 * 환전 운영자 도구 (이 컴퓨터에서만 실행) — 실제 송금/기프티콘 발송 서비스 연동 전까지의 모의 처리
 *   npm run exchanges -- list [pending|approved|paid|rejected]   환전 신청 목록
 *   npm run exchanges -- approve <id>                            pending → approved
 *   npm run exchanges -- pay <id> [코드]                         approved → paid (기프티콘은 코드 자동 생성, 모의)
 *   npm run exchanges -- reject <id>                             pending/approved → rejected + 포인트 환불
 *   npm run exchanges -- report                                  광고 수익 vs 포인트 지급/환전 현황
 */
const crypto = require('crypto');
const { pool, closePool } = require('../src/db');
const { newId } = require('../src/utils/ids');

const [cmd, arg1, arg2] = process.argv.slice(2);
const die = (m) => { console.error(m); process.exitCode = 1; };

async function notify(conn, userId, type, title, body) {
  await conn.query('INSERT INTO notifications (id, user_id, type, title, body) VALUES (?, ?, ?, ?, ?)', [newId(), userId, type, title, body]);
}

async function transition(id, from, to, apply) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT * FROM exchanges WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) throw new Error(`환전 #${id} 가 없습니다.`);
    const ex = rows[0];
    if (!from.includes(ex.status)) throw new Error(`환전 #${id} 는 ${ex.status} 상태라서 ${to} 로 바꿀 수 없습니다 (가능: ${from.join('/')}).`);
    await apply(conn, ex);
    await conn.commit();
    console.log(`환전 #${id}: ${ex.status} → ${to}`);
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

async function main() {
  const id = Number(arg1);
  if (['approve', 'pay', 'reject'].includes(cmd) && !(Number.isInteger(id) && id > 0)) return die('환전 id(양의 정수)가 필요합니다.');

  if (cmd === 'list') {
    const st = arg1 && ['pending', 'approved', 'paid', 'rejected'].includes(arg1) ? arg1 : null;
    const [rows] = await pool.query(
      `SELECT e.id, e.type, e.points, e.amount_won, e.status, e.created_at, u.nickname
         FROM exchanges e JOIN users u ON u.id = e.user_id ${st ? 'WHERE e.status = ?' : ''} ORDER BY e.id DESC LIMIT 50`,
      st ? [st] : []
    );
    if (!rows.length) console.log('(없음)');
    for (const r of rows) console.log(`#${r.id}  ${r.status.padEnd(8)} ${r.type.padEnd(8)} ${String(r.points).padStart(7)}P  ${String(r.amount_won).padStart(7)}원  ${r.nickname}  ${r.created_at}`);
  } else if (cmd === 'approve') {
    await transition(id, ['pending'], 'approved', async (conn, ex) => {
      await conn.query("UPDATE exchanges SET status = 'approved', processed_at = NOW() WHERE id = ?", [id]);
      await notify(conn, ex.user_id, 'exchange_approved', '환전이 승인됐어요', `${ex.points}포인트 환전 신청이 승인되었습니다. 곧 지급됩니다.`);
    });
  } else if (cmd === 'pay') {
    await transition(id, ['approved'], 'paid', async (conn, ex) => {
      const ref = arg2 || (ex.type === 'gifticon' ? `MOCK-${crypto.randomBytes(6).toString('hex').toUpperCase()}` : `MOCK-TRANSFER-${id}`);
      await conn.query("UPDATE exchanges SET status = 'paid', payout_ref = ?, processed_at = NOW() WHERE id = ?", [ref.slice(0, 64), id]);
      await notify(conn, ex.user_id, 'exchange_paid', '환전이 완료됐어요', ex.type === 'gifticon' ? `기프티콘이 지급되었습니다. (모의 코드 ${ref})` : `${ex.amount_won}원이 지급되었습니다. (모의)`);
    });
  } else if (cmd === 'reject') {
    await transition(id, ['pending', 'approved'], 'rejected', async (conn, ex) => {
      await conn.query("UPDATE exchanges SET status = 'rejected', processed_at = NOW() WHERE id = ?", [id]);
      await conn.query("INSERT INTO point_ledger (user_id, delta, reason) VALUES (?, ?, 'adjust')", [ex.user_id, ex.points]); // 환불
      await notify(conn, ex.user_id, 'exchange_rejected', '환전이 거절됐어요', `${ex.points}포인트가 환불되었습니다.`);
    });
  } else if (cmd === 'report') {
    const [[ad]] = await pool.query('SELECT COUNT(*) AS views, COALESCE(SUM(revenue_won), 0) AS won FROM ad_logs');
    const [[paid]] = await pool.query("SELECT COALESCE(SUM(delta), 0) AS p FROM point_ledger WHERE reason IN ('help_reward', 'ad_bonus')");
    const [[bal]] = await pool.query('SELECT COALESCE(SUM(delta), 0) AS p FROM point_ledger');
    const [[ex]] = await pool.query("SELECT COALESCE(SUM(amount_won), 0) AS won FROM exchanges WHERE status IN ('pending', 'approved', 'paid')");
    const [[v]] = await pool.query("SELECT setting_value AS v FROM app_settings WHERE setting_key = 'point_value_won'");
    const val = Number(v ? v.v : 1);
    console.log(`광고 시청 ${ad.views}회, 광고 수익(예상) ${Number(ad.won)}원`);
    console.log(`지급한 포인트(도움 보상+광고 보너스) ${Number(paid.p)}P ≈ ${Number(paid.p) * val}원`);
    console.log(`환전 신청 금액(대기/승인/지급) ${Number(ex.won)}원`);
    console.log(`사용자들이 보유 중인 포인트 ${Number(bal.p)}P ≈ ${Number(bal.p) * val}원 (미래에 환전될 수 있는 부채)`);
    const exposure = Number(ex.won) + Number(bal.p) * val;
    console.log(`광고 수익 - (환전 신청 + 보유 포인트) = ${Number(ad.won) - exposure}원 ${Number(ad.won) >= exposure ? '(광고가 비용을 충당 중)' : '(⚠ 광고 수익이 부족 — 포인트 지급 단가/광고 횟수 조정 필요)'}`);
  } else {
    die('사용법: npm run exchanges -- list|approve <id>|pay <id> [코드]|reject <id>|report');
  }
}

main().catch((e) => die(e.message)).finally(() => closePool().catch(() => {}));
