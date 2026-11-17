'use strict';
/**
 * 개발용: 모든 그룹을 삭제해 다음 가입 때 새 이름 규칙(위치 기반 자동 이름)으로 다시 만들어지게 한다.
 * 주의: 그룹에 속한 도움 요청/알림 등도 함께 삭제된다(ON DELETE CASCADE). 사용자 계정/포인트는 그대로다.
 * 사용: npm run groups:reset            (목록만 보여 줌)
 *       npm run groups:reset -- --yes   (실제 삭제)
 */
const { pool, closePool } = require('../src/db');

(async () => {
  try {
    if ((process.env.NODE_ENV || 'development') === 'production') {
      console.log('운영(NODE_ENV=production)에서는 실행할 수 없습니다.');
      process.exitCode = 1;
      return;
    }
    const [gs] = await pool.query(
      `SELECT g.id, g.name, (SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) AS members,
              (SELECT COUNT(*) FROM help_requests r WHERE r.group_id = g.id) AS requests
         FROM local_groups g ORDER BY g.id`
    );
    if (!gs.length) { console.log('그룹이 없습니다.'); return; }
    console.table(gs.map((g) => ({ id: Number(g.id), 이름: g.name, 멤버: Number(g.members), 요청: Number(g.requests) })));
    if (!process.argv.includes('--yes')) {
      console.log('삭제하려면: npm run groups:reset -- --yes');
      return;
    }
    await pool.query('DELETE FROM local_groups');
    console.log(`그룹 ${gs.length}개 삭제 완료. 다음에 앱에서 가입하면 새 이름으로 만들어집니다.`);
  } catch (e) {
    console.error('실패:', e.message);
    process.exitCode = 1;
  } finally {
    await closePool();
  }
})();
