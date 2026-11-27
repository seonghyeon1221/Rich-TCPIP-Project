'use strict';
/**
 * DB 초기화 스크립트
 *   npm run db:init   : DB/테이블 생성 + 기본 데이터 + 앱 전용 계정 생성 (여러 번 실행해도 안전)
 *   npm run db:reset  : DB 를 통째로 삭제 후 처음부터 다시 생성 (개발용, 데이터 전부 삭제!)
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const need = (n) => {
  if (!process.env[n]) { console.error(`환경변수 ${n} 가 없습니다. .env 를 확인하세요.`); process.exit(1); }
  return process.env[n];
};
const safeId = (n, v) => {
  if (!/^[A-Za-z0-9_]+$/.test(v)) { console.error(`${n} 에는 영문/숫자/밑줄만 사용 가능합니다: ${v}`); process.exit(1); }
  return v;
};

(async () => {
  const dbName = safeId('DB_NAME', need('DB_NAME'));
  const appUser = need('DB_USER');
  const appPass = need('DB_PASSWORD');
  const reset = process.argv.includes('--reset');

  let conn;
  try {
    conn = await mysql.createConnection({
      host: process.env.DB_HOST || '127.0.0.1',
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_ADMIN_USER || 'root',
      password: process.env.DB_ADMIN_PASSWORD || '',
      multipleStatements: true,
      charset: 'utf8mb4',
    });
  } catch (e) {
    console.error('관리자 계정으로 MySQL 접속 실패:', e.code || e.message);
    console.error('→ MySQL 실행 여부와 .env 의 DB_ADMIN_USER / DB_ADMIN_PASSWORD 를 확인하세요.');
    process.exit(1);
  }

  try {
    const [[{ v }]] = await conn.query('SELECT VERSION() AS v');
    const [major, minor, patch] = v.split('-')[0].split('.').map(Number);
    const ok = major > 8 || (major === 8 && (minor > 0 || patch >= 16));
    console.log(`MySQL ${v}`);
    if (!ok) throw new Error('MySQL 8.0.16 이상이 필요합니다 (CHECK 제약 적용).');

    if (reset) {
      console.log(`[reset] DB ${dbName} 삭제`);
      await conn.query(`DROP DATABASE IF EXISTS \`${dbName}\``);
    }

    const load = (f) => fs.readFileSync(path.join(__dirname, '..', 'db', f), 'utf8').replace(/rich_db/g, dbName);
    await conn.query(load('schema.sql'));
    console.log('[ok] 스키마 적용');
    // 이미 만들어진 DB 에 새 컬럼을 추가하는 마이그레이션 (MySQL 은 ADD COLUMN IF NOT EXISTS 가 없어서 직접 확인)
    const ensureColumn = async (table, column, ddl) => {
      const [[{ c }]] = await conn.query(
        'SELECT COUNT(*) AS c FROM information_schema.columns WHERE table_schema = ? AND table_name = ? AND column_name = ?',
        [dbName, table, column]
      );
      if (!Number(c)) {
        await conn.query(`ALTER TABLE \`${dbName}\`.\`${table}\` ADD COLUMN ${column} ${ddl}`);
        console.log(`[ok] 마이그레이션: ${table}.${column} 추가`);
      }
    };
    await ensureColumn('help_requests', 'helper_confirmed', "TINYINT(1) NOT NULL DEFAULT 0 COMMENT '요청자가 도우미를 확인(수락)했는지. 0 이면 확인 대기 중이라 채팅/시작 불가'");
    await ensureColumn('users', 'hide_from_ranking', "TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 이면 동네 랭킹에 내 닉네임을 보이지 않는다 (내 순위는 나에게만 보임)'");
    await ensureColumn('users', 'deleted_at', "DATETIME NULL COMMENT '탈퇴한 시각'");
    await ensureColumn('users', 'avatar', "VARCHAR(64) NULL COMMENT '프로필 사진 파일 이름 (uploads/avatars/<무작위32자>.jpg|png|webp)'");
    await ensureColumn('users', 'nickname_changed_at', "DATETIME NULL COMMENT '마지막 닉네임 변경 시각 (30일에 한 번만 바꿀 수 있다)'");
    // ENUM 에 값 추가 (이미 들어 있으면 건너뜀)
    const ensureEnumValue = async (table, column, value, ddl) => {
      const [[{ t }]] = await conn.query(
        'SELECT column_type AS t FROM information_schema.columns WHERE table_schema = ? AND table_name = ? AND column_name = ?',
        [dbName, table, column]
      );
      if (!String(t).includes(`'${value}'`)) {
        await conn.query(`ALTER TABLE \`${dbName}\`.\`${table}\` MODIFY COLUMN ${column} ${ddl}`);
        console.log(`[ok] 마이그레이션: ${table}.${column} 에 '${value}' 추가`);
      }
    };
    await ensureEnumValue('users', 'status', 'deleted', "ENUM('active','suspended','banned','deleted') NOT NULL DEFAULT 'active'");
    await ensureEnumValue('point_ledger', 'reason', 'tip_in', "ENUM('help_reward','ad_bonus','exchange','adjust','tip_out','tip_in') NOT NULL");
    // 채팅 평문(body) → 암호문(body_enc) 이전: 이미 평문으로 쌓인 메시지가 있으면 암호화해 옮기고 평문 열을 지운다
    {
      const colExists = async (t, c) => Number((await conn.query(
        'SELECT COUNT(*) AS c FROM information_schema.columns WHERE table_schema = ? AND table_name = ? AND column_name = ?', [dbName, t, c]))[0][0].c) > 0;
      if (await colExists('chat_messages', 'body')) {
        const cc = require('../src/utils/chatCrypto');
        const key = cc.loadKey(need('CHAT_ENCRYPTION_KEY'));
        if (!(await colExists('chat_messages', 'body_enc'))) {
          await conn.query(`ALTER TABLE \`${dbName}\`.chat_messages ADD COLUMN body_enc VARBINARY(4100) NULL`);
        }
        const [old] = await conn.query(`SELECT id, request_id, helper_id, sender_id, body FROM \`${dbName}\`.chat_messages WHERE body_enc IS NULL`);
        for (const m of old) {
          const enc = cc.encrypt(m.body, { id: m.id, requestId: m.request_id, helperId: m.helper_id, senderId: m.sender_id }, key);
          await conn.query(`UPDATE \`${dbName}\`.chat_messages SET body_enc = ? WHERE id = ?`, [enc, m.id]);
        }
        await conn.query(`ALTER TABLE \`${dbName}\`.chat_messages MODIFY body_enc VARBINARY(4100) NOT NULL, DROP COLUMN body`);
        console.log(`[ok] 마이그레이션: 채팅 평문 ${old.length}건을 암호화하고 평문 열(body) 삭제`);
      }
    }
    await ensureColumn('qr_tokens', 'requester_lat', "DECIMAL(9,6) NULL COMMENT '토큰 발급 시 요청자 GPS (완료 시 도우미와 근접 검증)'");
    await ensureColumn('qr_tokens', 'requester_lng', 'DECIMAL(9,6) NULL');
    await ensureColumn('qr_tokens', 'wrong_count', "TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '틀린 코드를 낸 횟수 (5번이면 폐기 — 6자리 대입 방지)'");
    await ensureColumn('ad_logs', 'session_id', "CHAR(32) NULL COMMENT '광고 시청 세션 id (한 번만 인정)'");
    await ensureColumn('exchanges', 'amount_won', "INT UNSIGNED NULL COMMENT '신청 시점의 환산 금액(원)'");
    await ensureColumn('exchanges', 'payout_ref', "VARCHAR(64) NULL COMMENT '기프티콘 코드/송금 번호 (모의)'");
    await ensureColumn('exchanges', 'processed_at', 'DATETIME NULL');
    const [[{ ix }]] = await conn.query(
      "SELECT COUNT(*) AS ix FROM information_schema.statistics WHERE table_schema = ? AND table_name = 'ad_logs' AND index_name = 'uq_ad_session'",
      [dbName]
    );
    if (!Number(ix)) {
      await conn.query(`ALTER TABLE \`${dbName}\`.ad_logs ADD UNIQUE KEY uq_ad_session (session_id)`);
      console.log('[ok] 마이그레이션: ad_logs.uq_ad_session 추가');
    }
    await ensureColumn('group_members', 'alias', "VARCHAR(30) NULL COMMENT '이 사용자만 보는 내가 정한 그룹 이름 (다른 멤버에게는 절대 노출 안 됨)'");
    await ensureColumn('users', 'password_hash', "VARCHAR(255) NULL COMMENT '로그인 비밀번호 해시(scrypt). NULL 이면 비밀번호 도입 전 가입자'");
    await ensureColumn('users', 'login_fail_count', "INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '비밀번호 연속 실패 횟수'");
    await ensureColumn('users', 'login_locked_until', "DATETIME NULL COMMENT '연속 실패로 로그인이 잠긴 시각까지'");
    await ensureColumn('devices', 'device_name', "VARCHAR(40) NULL COMMENT '기기 종류 표시용 (예: Android, iPhone)'");
    await ensureColumn('blocks', 'ref', "CHAR(24) NULL COMMENT '차단 해제용 무작위 번호'");
    const ensureUnique = async (table, index, cols) => {
      const [[{ n }]] = await conn.query(
        'SELECT COUNT(*) AS n FROM information_schema.statistics WHERE table_schema = ? AND table_name = ? AND index_name = ?',
        [dbName, table, index]
      );
      if (!Number(n)) {
        await conn.query(`ALTER TABLE \`${dbName}\`.\`${table}\` ADD UNIQUE KEY ${index} (${cols})`);
        console.log(`[ok] 마이그레이션: ${table}.${index} 추가`);
      }
    };
    await conn.query(`UPDATE \`${dbName}\`.blocks SET ref = SUBSTRING(SHA2(CONCAT(RAND(), UUID(), blocker_id, blocked_id), 256), 1, 24) WHERE ref IS NULL`);
    await ensureUnique('blocks', 'uq_block_ref', 'ref');
    await ensureUnique('reports', 'uq_report_once', 'reporter_id, request_id');
    await conn.query(load('seed.sql'));
    console.log('[ok] 기본 데이터 입력');

    // .env 에서 읽는 값: 남용 방지 기준값 + 성별 제한(비공개) 카테고리. 코드/시드 파일에는 값을 두지 않는다.
    // 이미 DB 에 있는 기준값은 덮어쓰지 않는다 (운영 중 조정한 값 보존, 설명만 갱신).
    const TUNING = [
      ['daily_help_accept_limit', 'DAILY_HELP_ACCEPT_LIMIT', '도우미가 하루에 수락할 수 있는 최대 횟수'],
      ['pair_daily_limit', 'PAIR_DAILY_LIMIT', '같은 두 사용자 간 하루 도움 최대 횟수(포인트 어뷰징 방지)'],
      ['qr_ttl_seconds', 'QR_TTL_SECONDS', 'QR 토큰 유효시간(초)'],
      ['arrival_radius_m', 'ARRIVAL_RADIUS_M', '완료 인증 시 양쪽 GPS 근접 거리(m)'],
      ['report_suspend_threshold', 'REPORT_SUSPEND_THRESHOLD', '서로 다른 신고자 N명이 모이면 자동 임시정지'],
      ['report_suspend_hours', 'REPORT_SUSPEND_HOURS', '자동 임시정지 기간(시간)'],
      ['report_window_days', 'REPORT_WINDOW_DAYS', '신고 누적을 세는 기간(일)'],
      ['report_daily_limit', 'REPORT_DAILY_LIMIT', '한 사람이 하루에 할 수 있는 신고 횟수'],
      ['report_trust_penalty', 'REPORT_TRUST_PENALTY', '신고 1건 접수 시 대상자 신뢰점수 차감'],
      ['block_max_per_user', 'BLOCK_MAX_PER_USER', '한 사람이 차단할 수 있는 최대 인원'],
      ['exchange_daily_limit', 'EXCHANGE_DAILY_LIMIT', '하루 환전 신청 최대 횟수'],
      ['ad_bonus_daily_limit', 'AD_BONUS_DAILY_LIMIT', '하루 광고 보너스 최대 횟수'],
    ].map(([key, env, desc]) => {
      const n = Number(need(env));
      if (!Number.isInteger(n) || n <= 0) { console.error(`${env} 는 양의 정수여야 합니다.`); process.exit(1); }
      return [key, String(n), desc];
    });
    await conn.query(
      `INSERT INTO \`${dbName}\`.app_settings (setting_key, setting_value, description) VALUES ? ON DUPLICATE KEY UPDATE description = VALUES(description)`,
      [TUNING]
    );
    const hidCode = need('HIDDEN_CATEGORY_CODE');
    const hidName = need('HIDDEN_CATEGORY_NAME');
    const hidGender = need('HIDDEN_CATEGORY_GENDER');
    if (!/^[a-z_]{2,20}$/.test(hidCode)) { console.error('HIDDEN_CATEGORY_CODE 는 영문 소문자/밑줄 2~20자여야 합니다.'); process.exit(1); }
    if (!/^[가-힣A-Za-z0-9 ]{2,20}$/.test(hidName)) { console.error('HIDDEN_CATEGORY_NAME 형식이 올바르지 않습니다 (한글/영문/숫자/공백 2~20자).'); process.exit(1); }
    if (!['M', 'F'].includes(hidGender)) { console.error('HIDDEN_CATEGORY_GENDER 는 M 또는 F 여야 합니다.'); process.exit(1); }
    await conn.query(
      `INSERT INTO \`${dbName}\`.categories (code, name, required_gender, sort_order) VALUES (?, ?, ?, 50)
       ON DUPLICATE KEY UPDATE name = VALUES(name), required_gender = VALUES(required_gender), sort_order = VALUES(sort_order)`,
      [hidCode, hidName, hidGender]
    );
    console.log('[ok] .env 기준값/비공개 카테고리 반영');

    // 등급 재계산: 등급 기준(membership_tiers.min_help_count)을 바꿨거나 예전 데이터가 있어도 누적 도움 횟수에 맞춘다
    await conn.query(
      `UPDATE \`${dbName}\`.users u
          SET u.tier_code = (SELECT t.code FROM \`${dbName}\`.membership_tiers t
                              WHERE t.min_help_count <= u.total_help_count ORDER BY t.min_help_count DESC LIMIT 1)
        WHERE u.total_help_count > 0`
    );

    // 앱 전용 계정: 데이터 읽기/쓰기만 가능 (DDL 불가) → 서버 해킹 시 피해 최소화
    for (const host of ['localhost', '127.0.0.1', '%']) {
      if (host === '%' && (process.env.DB_HOST || '127.0.0.1') !== '%') continue; // 로컬 전용이 기본
      await conn.query('CREATE USER IF NOT EXISTS ?@? IDENTIFIED BY ?', [appUser, host, appPass]);
      await conn.query('ALTER USER ?@? IDENTIFIED BY ?', [appUser, host, appPass]);
      await conn.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON \`${dbName}\`.* TO ?@?`, [appUser, host]);
    }
    await conn.query('FLUSH PRIVILEGES');
    console.log(`[ok] 앱 계정 ${appUser} 준비 (SELECT/INSERT/UPDATE/DELETE 만 허용)`);

    const [[{ n }]] = await conn.query(
      'SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ?', [dbName]);
    console.log(`완료: 테이블 ${n}개`);
  } catch (e) {
    console.error('DB 초기화 실패:', e.sqlMessage || e.message);
    process.exitCode = 1;
  } finally {
    await conn.end();
  }
})();
