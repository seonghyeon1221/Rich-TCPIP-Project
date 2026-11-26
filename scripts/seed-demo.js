'use strict';
/**
 * 데모 데이터 넣기 (개발용) — 앱의 모든 기능을 바로 둘러볼 수 있게 예시 데이터를 채운다.
 *   npm run demo:seed                    기본: 닉네임 '디자인검수' 계정 기준
 *   npm run demo:seed -- --user <닉네임>  다른 계정 기준
 *   npm run demo:seed -- --clean         데모 데이터만 지우기
 *
 * 기준 계정이 "지금 들어가 있는 Wi-Fi 그룹(가장 최근에 접속한 그룹)" 에 넣는다:
 *  - 데모 이웃 5명 (그중 3명은 '지금 접속 중')
 *  - 요청: 대기 4건 / 내 요청(대기·수락 확인 대기·진행 중+채팅) / 내가 돕는 중(+채팅) / 완료(+후기, 포인트)
 *  - 이번 주 랭킹, 성공률, 받은 후기, 단골 도우미, 알림
 *  - 포인트 30,000P + 기프티콘 2장(사용 가능 / 사용 완료)
 *  - 연결되지 않은 다른 Wi-Fi 그룹 2개 (내 Wi-Fi 그룹 화면용)
 * 여러 번 실행해도 안전하다: 실행할 때마다 이전 데모 데이터를 지우고 다시 넣는다.
 */
const crypto = require('crypto');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { pool, closePool } = require('../src/db');
const { newId } = require('../src/utils/ids');
const chatCrypto = require('../src/utils/chatCrypto');

const TAG = 'demo-seed';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const argv = process.argv.slice(2);
const argOf = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const viewerNick = argOf('--user') || '디자인검수';
const cleanOnly = argv.includes('--clean');

const NEIGHBORS = [
  { nick: '민지', gender: 'F', online: true, tier: 'silver', emoji: '🌷', premium: true },
  { nick: '도윤', gender: 'M', online: true, tier: 'gold' },
  { nick: '서연', gender: 'F', online: true, tier: 'bronze' },
  { nick: '하준', gender: 'M', online: false, tier: 'silver' },
  { nick: '지우', gender: 'F', online: false, tier: 'bronze' },
];
const OTHER_GROUPS = ['해오름 기숙사 3층', '스터디카페 2호점'];

async function clean(conn) {
  const [reqs] = await conn.query('SELECT DISTINCT request_id AS id FROM help_logs WHERE note = ?', [TAG]);
  const ids = reqs.map((r) => r.id);
  if (ids.length) {
    await conn.query('DELETE FROM chat_messages WHERE request_id IN (?)', [ids]);
    await conn.query('DELETE FROM point_ledger WHERE ref_request_id IN (?)', [ids]);
    await conn.query('DELETE FROM help_requests WHERE id IN (?)', [ids]); // logs/reviews/notifications/reads 는 CASCADE
  }
  const [demoUsers] = await conn.query('SELECT id FROM users WHERE identity_hash IN (?)', [NEIGHBORS.map((n) => sha(`${TAG}:${n.nick}`))]);
  const uids = demoUsers.map((u) => u.id);
  if (uids.length) {
    await conn.query('DELETE FROM favorite_helpers WHERE helper_id IN (?) OR user_id IN (?)', [uids, uids]);
    await conn.query('DELETE FROM point_ledger WHERE user_id IN (?)', [uids]);
    await conn.query('DELETE FROM devices WHERE user_id IN (?)', [uids]);
    await conn.query('DELETE FROM group_members WHERE user_id IN (?)', [uids]);
  }
  // 기준 계정에 넣었던 데모 포인트/기프티콘/알림/다른 그룹
  const [gifts] = await conn.query("SELECT g.id, g.exchange_id FROM gifticons g WHERE g.provider_ref = ?", [TAG]);
  if (gifts.length) {
    await conn.query('DELETE FROM gifticons WHERE id IN (?)', [gifts.map((g) => g.id)]);
    await conn.query('DELETE FROM exchanges WHERE id IN (?)', [gifts.map((g) => g.exchange_id)]);
  }
  await conn.query("DELETE FROM notifications WHERE type = 'demo'");
  const [og] = await conn.query('SELECT id FROM local_groups WHERE network_hash IN (?)', [OTHER_GROUPS.map((n) => sha(`${TAG}:net:${n}`))]);
  if (og.length) await conn.query('DELETE FROM local_groups WHERE id IN (?)', [og.map((g) => g.id)]);
  return { requests: ids.length, users: uids.length };
}

async function main() {
  const conn = await pool.getConnection();
  try {
    const [[viewer]] = await conn.query('SELECT id, nickname FROM users WHERE nickname = ?', [viewerNick]);
    if (!viewer) throw new Error(`기준 계정 '${viewerNick}' 이 없습니다. 앱에서 먼저 가입하세요. (--user 로 다른 닉네임 지정 가능)`);

    await conn.beginTransaction();
    const removed = await clean(conn);
    // 빼 두었던 기준 계정의 데모 포인트도 정리 (adjust + 표식은 없으므로 데모 전용 금액으로 식별)
    await conn.query("DELETE FROM point_ledger WHERE user_id = ? AND reason = 'adjust' AND delta = 30000", [viewer.id]);
    if (cleanOnly) {
      await conn.commit();
      console.log(`데모 데이터 삭제: 요청 ${removed.requests}건, 데모 이웃 ${removed.users}명의 기록`);
      return;
    }

    // 기준 계정이 지금 있는 그룹 = 가장 최근에 접속한 네트워크의 그룹 (없으면 가장 최근 가입 그룹)
    const [[grp]] = await conn.query(
      `SELECT g.id, g.name, g.network_hash FROM group_members m JOIN local_groups g ON g.id = m.group_id
        WHERE m.user_id = ?
        ORDER BY (g.network_hash = (SELECT d.last_network_hash FROM devices d WHERE d.user_id = ? ORDER BY d.last_seen_at DESC LIMIT 1)) DESC,
                 m.joined_at DESC LIMIT 1`,
      [viewer.id, viewer.id]
    );
    if (!grp) throw new Error(`'${viewerNick}' 이 가입한 그룹이 없습니다. 앱에서 그룹에 먼저 가입하세요.`);

    // ---- 데모 이웃
    const users = {};
    for (const n of NEIGHBORS) {
      const ih = sha(`${TAG}:${n.nick}`);
      let [[u]] = await conn.query('SELECT id FROM users WHERE identity_hash = ?', [ih]);
      if (!u) {
        let nick = n.nick;
        const [[taken]] = await conn.query('SELECT 1 AS t FROM users WHERE nickname = ?', [nick]);
        if (taken) nick = `${n.nick}_${crypto.randomInt(10, 99)}`;
        const [ins] = await conn.query(
          'INSERT INTO users (nickname, real_name, gender, identity_hash, verified_at) VALUES (?, ?, ?, ?, NOW())',
          [nick, `데모${n.nick}`, n.gender, ih]
        );
        u = { id: ins.insertId };
      }
      await conn.query('UPDATE users SET tier_code = ?, emoji = ?, premium_until = ? WHERE id = ?',
        [n.tier, n.emoji || null, n.premium ? new Date(Date.now() + 20 * 864e5) : null, u.id]);
      await conn.query('INSERT IGNORE INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, NOW() - INTERVAL ? DAY)',
        [grp.id, u.id, crypto.randomInt(3, 40)]);
      await conn.query(
        `INSERT INTO devices (user_id, device_uuid, refresh_token_hash, device_name, last_seen_at, last_network_hash)
         VALUES (?, ?, ?, 'iPhone', ${n.online ? 'NOW()' : 'NOW() - INTERVAL 2 DAY'}, ?)`,
        [u.id, `demo-device-${sha(n.nick).slice(0, 24)}`, sha(crypto.randomBytes(16).toString('hex')), grp.network_hash]
      );
      users[n.nick] = u.id;
    }
    // 기준 계정도 지금 이 Wi-Fi 에 접속한 것으로
    await conn.query('UPDATE devices SET last_seen_at = NOW(), last_network_hash = ? WHERE user_id = ? AND refresh_token_hash IS NOT NULL', [grp.network_hash, viewer.id]);

    const [cats] = await conn.query('SELECT id, code FROM categories WHERE required_gender IS NULL');
    const cat = (code) => (cats.find((c) => c.code === code) || cats[0]).id;
    const V = viewer.id;

    const log = (rid, actor, from, to, ago) => conn.query(
      'INSERT INTO help_logs (request_id, actor_id, from_status, to_status, note, created_at) VALUES (?, ?, ?, ?, ?, NOW() - INTERVAL ? MINUTE)',
      [rid, actor, from, to, TAG, ago]
    );
    const key = chatCrypto.loadKey(process.env.CHAT_ENCRYPTION_KEY);
    const chat = async (rid, helperId, lines) => {
      let ago = lines.length * 3;
      for (const [sender, text] of lines) {
        const id = newId();
        const enc = chatCrypto.encrypt(text, { id, requestId: rid, helperId, senderId: sender }, key);
        await conn.query('INSERT INTO chat_messages (id, request_id, helper_id, sender_id, body_enc, created_at) VALUES (?, ?, ?, ?, ?, NOW() - INTERVAL ? MINUTE)',
          [id, rid, helperId, sender, enc, ago]);
        ago -= 3;
      }
    };

    /** 요청 하나 만들기. o: { by, helper, cat, title, desc, status, ago(분 전 등록), confirmed, doneAgo, reward } */
    const make = async (o) => {
      const id = newId();
      const ago = o.ago || 10;
      await conn.query(
        `INSERT INTO help_requests (id, group_id, requester_id, helper_id, category_id, title, description, latitude, longitude, reward_points,
                                    status, accepted_at, min_complete_at, helper_confirmed, completed_at, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 37.5326, 126.9653, ?, ?, ?, ?, ?, ?, NOW() + INTERVAL ? MINUTE, NOW() - INTERVAL ? MINUTE)`,
        [id, grp.id, o.by, o.helper || null, cat(o.cat), o.title, o.desc || null, o.reward || 100, o.status,
          // 확인 대기(confirmed: false)는 방금 수락한 것으로 (서버의 확인 제한 시간 CONFIRM_TIMEOUT_MIN 안이어야 팝업이 뜬다)
          o.helper ? new Date(Date.now() - (o.confirmed === false ? 0 : (ago - 5) * 60e3)) : null,
          o.helper ? new Date(Date.now() - 60e3) : null,
          o.confirmed ? 1 : 0,
          o.status === 'completed' ? new Date(Date.now() - (o.doneAgo ?? ago - 30) * 60e3) : null,
          o.status === 'waiting' ? 240 - Math.min(ago, 200) : 60, ago]
      );
      await log(id, o.by, null, 'waiting', ago);
      if (o.helper) await log(id, o.helper, 'waiting', 'accepted', o.confirmed === false ? 0 : ago - 5);
      if (o.status === 'in_progress' || o.status === 'completed') await log(id, o.helper, 'accepted', 'in_progress', ago - 10);
      if (o.status === 'completed') {
        await log(id, o.helper, 'in_progress', 'completed', o.doneAgo ?? ago - 30);
        await conn.query("INSERT INTO point_ledger (user_id, delta, reason, ref_request_id, created_at) VALUES (?, ?, 'help_reward', ?, NOW() - INTERVAL ? MINUTE)",
          [o.helper, o.reward || 100, id, o.doneAgo ?? ago - 30]);
      }
      return id;
    };

    const { 민지, 도윤, 서연, 하준, 지우 } = users;
    // 1) 이웃들이 올린 대기 요청 (요청 탭 / 홈 '기다리는 중')
    await make({ by: 민지, cat: 'carry', status: 'waiting', ago: 6, title: '택배 상자 3층까지 같이 들어 주실 분', desc: '무거운 생수 박스 2개예요. 5분이면 끝나요!' });
    await make({ by: 도윤, cat: 'tech', status: 'waiting', ago: 18, title: '프린터 Wi-Fi 연결 좀 도와주세요', desc: '공유기 바꾼 뒤로 프린터가 안 잡혀요.' });
    await make({ by: 서연, cat: 'lend', status: 'waiting', ago: 34, title: '우산 하나만 빌려주실 수 있나요', desc: '저녁에 바로 돌려드릴게요.' });
    await make({ by: 지우, cat: 'study', status: 'waiting', ago: 52, title: '엑셀 VLOOKUP 10분만 알려주세요', desc: '과제 마감이 오늘이에요 ㅠㅠ' });

    // 2) 내 요청: 대기 / 도우미가 수락해서 내 확인 대기 / 진행 중(채팅)
    await make({ by: V, cat: 'errand', status: 'waiting', ago: 12, title: '편의점에서 건전지 AA 4개 부탁해요', desc: '비용은 만나서 바로 드릴게요.' });
    await make({ by: V, helper: 하준, cat: 'carry', status: 'accepted', confirmed: false, ago: 25, title: '분리수거 같이 내려가 주실 분', desc: '박스가 많아서 한 번에 못 들어요.' });
    const myProg = await make({ by: V, helper: 민지, cat: 'lend', status: 'in_progress', confirmed: true, ago: 40, title: '드라이버 세트 잠깐 빌려주세요', desc: '선반 나사 조이는 데만 쓸게요.' });
    await chat(myProg, 민지, [
      [민지, '안녕하세요! 드라이버 세트 가지고 있어요 🙂'],
      [V, '감사합니다! 몇 호로 가면 될까요?'],
      [민지, '1층 로비에서 만나요. 5분 뒤 괜찮으세요?'],
      [V, '네 바로 내려갈게요!'],
      [민지, '도착했어요. 파란 가방 들고 있어요'],
    ]);

    // 3) 내가 돕는 중 (채팅, 완료 QR 스캔 대기)
    const helping = await make({ by: 도윤, helper: V, cat: 'tech', status: 'in_progress', confirmed: true, ago: 30, title: '모니터 케이블 연결 봐 주실 분', desc: 'HDMI 를 꽂아도 화면이 안 나와요.' });
    await chat(helping, V, [
      [도윤, '와주셔서 감사해요! 302호예요'],
      [V, '지금 올라가고 있어요'],
      [도윤, '문 열어 둘게요 🙏'],
    ]);

    // 4) 완료된 도움 (오늘 완료 / 성공률 / 받은 후기 / 랭킹)
    const done1 = await make({ by: 서연, helper: V, cat: 'errand', status: 'completed', ago: 300, doneAgo: 240, title: '약국에서 소화제 사다 주실 분' });
    const done2 = await make({ by: 지우, helper: V, cat: 'carry', status: 'completed', ago: 200, doneAgo: 150, title: '자전거 바람 넣는 것 도와주세요' });
    const done3 = await make({ by: V, helper: 민지, cat: 'study', status: 'completed', ago: 1500, doneAgo: 1440, title: '발표 자료 맞춤법 봐 주세요' });
    // 이번 주 다른 이웃들 기록 (랭킹)
    for (const [helper, by, d] of [[도윤, 서연, 2], [도윤, 지우, 3], [도윤, 하준, 4], [민지, 도윤, 2], [서연, 하준, 1], [하준, 서연, 5]]) {
      await make({ by, helper, cat: 'errand', status: 'completed', ago: d * 1440 + 60, doneAgo: d * 1440, title: '장 본 짐 같이 옮겨 주세요' });
    }
    const review = (rid, from, to, rating, comment) => conn.query(
      'INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment) VALUES (?, ?, ?, ?, ?)', [rid, from, to, rating, comment]);
    await review(done1, 서연, V, 5, '정말 빨리 와 주셨어요. 감사합니다!');
    await review(done2, 지우, V, 5, '친절하게 알려 주셔서 금방 끝났어요 👍');
    await review(done3, V, 민지, 5, '꼼꼼하게 봐 주셨어요');
    await conn.query(
      `UPDATE users u SET total_help_count = (SELECT COUNT(*) FROM help_requests r WHERE r.helper_id = u.id AND r.status = 'completed')
        WHERE u.id IN (?)`, [[V, ...Object.values(users)]]);

    // 5) 단골 도우미, 알림
    await conn.query('INSERT IGNORE INTO favorite_helpers (user_id, helper_id) VALUES (?, ?)', [V, 민지]);
    const notify = (title, body, ago, read = false) => conn.query(
      `INSERT INTO notifications (user_id, type, title, body, created_at, read_at) VALUES (?, 'demo', ?, ?, NOW() - INTERVAL ? MINUTE, ${read ? 'NOW()' : 'NULL'})`,
      [V, title, body, ago]);
    await notify('새 도움 요청', "민지님이 '택배 상자 3층까지 같이 들어 주실 분' 을 올렸어요", 6);
    await notify('도우미가 수락했어요', "하준님이 '분리수거 같이 내려가 주실 분' 을 돕겠대요. 수락할까요?", 20);
    await notify('새 후기', "지우님이 '친절하게 알려 주셔서 금방 끝났어요 👍' 후기를 남겼어요", 140);

    // 6) 포인트 + 기프티콘 2장 (교환 기록은 어제 날짜라 오늘 교환 횟수에는 안 잡힌다)
    await conn.query("INSERT INTO point_ledger (user_id, delta, reason) VALUES (?, 30000, 'adjust')", [V]);
    const [prods] = await conn.query("SELECT * FROM shop_products WHERE code IN ('cafe-americano', 'cvs-5000') ORDER BY sort_order");
    for (const [i, p] of prods.entries()) {
      const used = i === 1;
      const code = (p.category === 'cafe' ? '11' : '22') + String(crypto.randomInt(0, 1e10)).padStart(10, '0');
      const [ex] = await conn.query(
        `INSERT INTO exchanges (user_id, type, points, status, amount_won, payout_ref, processed_at, created_at)
         VALUES (?, 'gifticon', ?, 'paid', ?, ?, NOW() - INTERVAL ? DAY, NOW() - INTERVAL ? DAY)`,
        [V, p.price_points, p.face_value_won, code, i + 1, i + 1]);
      await conn.query(
        `INSERT INTO gifticons (user_id, product_id, exchange_id, product_name, vendor, category, face_value_won, code, provider_ref,
                                status, expires_at, used_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW() + INTERVAL ? DAY, ?, NOW() - INTERVAL ? DAY)`,
        [V, p.id, ex.insertId, p.name, p.vendor, p.category, p.face_value_won, code, TAG,
          used ? 'used' : 'active', used ? 170 : 5, used ? new Date() : null, i + 1]);
    }

    // 7) 지금은 연결되지 않은 다른 Wi-Fi 그룹 (내 Wi-Fi 그룹 화면)
    for (const [i, name] of OTHER_GROUPS.entries()) {
      const [g] = await conn.query(
        'INSERT INTO local_groups (name, gateway_bssid, subnet_cidr, network_hash, created_by) VALUES (?, ?, ?, ?, ?)',
        [name, `02:00:00:00:00:0${i + 1}`, `192.168.${50 + i}.0/24`, sha(`${TAG}:net:${name}`), 하준]);
      await conn.query('INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, NOW() - INTERVAL ? DAY), (?, ?, NOW())',
        [g.insertId, V, 10 + i * 5, g.insertId, 하준]);
    }

    await conn.commit();
    console.log(`데모 데이터 완료 → '${viewer.nickname}' 의 그룹 '${grp.name}'`);
    console.log(`  이웃 ${NEIGHBORS.length}명(접속 중 ${NEIGHBORS.filter((n) => n.online).length}명), 요청 ${4 + 3 + 1 + 3 + 6}건, 후기 3개, 기프티콘 2장, 포인트 +30,000P, 다른 Wi-Fi 그룹 ${OTHER_GROUPS.length}개`);
    if (removed.requests) console.log(`  (이전 데모 요청 ${removed.requests}건은 지우고 다시 넣었어요)`);
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
    await closePool();
  }
}

main().catch((e) => {
  console.error('실패:', e.message);
  process.exitCode = 1;
});
