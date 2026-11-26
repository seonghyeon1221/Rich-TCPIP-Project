'use strict';
const mysql = require('mysql2/promise');
const config = require('./config');

// 1단계 스키마에 반드시 있어야 하는 테이블 (헬스체크에서 누락 검사)
const EXPECTED_TABLES = [
  'membership_tiers', 'app_settings', 'users', 'local_groups', 'group_members',
  'devices', 'categories', 'user_category_settings', 'help_requests', 'help_logs',
  'qr_tokens', 'point_ledger', 'ad_logs', 'exchanges', 'reports', 'blocks', 'reviews', 'premium_orders', 'favorite_helpers',
];

const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  waitForConnections: true,
  connectionLimit: config.db.poolSize,
  queueLimit: 0,
  charset: 'utf8mb4',
  timezone: config.db.timezone,
  dateStrings: true,
  enableKeepAlive: true,
});

// 모든 커넥션의 세션 시간대를 통일 (CURRENT_TIMESTAMP 와 앱 시간 불일치 방지)
pool.pool.on('connection', (conn) => {
  conn.query(`SET time_zone = '${config.db.timezone}'`);
});

async function checkDb() {
  const started = Date.now();
  try {
    const [[v]] = await pool.query('SELECT VERSION() AS version, @@time_zone AS tz');
    const [rows] = await pool.query(
      'SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()'
    );
    const existing = new Set(rows.map((r) => String(r.name || r.NAME || r.TABLE_NAME).toLowerCase()));
    const missing = EXPECTED_TABLES.filter((t) => !existing.has(t));
    return {
      ok: missing.length === 0,
      connected: true,
      version: v.version,
      timeZone: v.tz,
      latencyMs: Date.now() - started,
      tableCount: existing.size,
      missingTables: missing,
    };
  } catch (err) {
    return { ok: false, connected: false, error: err.code || err.message, latencyMs: Date.now() - started };
  }
}

async function closePool() {
  await pool.end();
}

module.exports = { pool, checkDb, closePool, EXPECTED_TABLES };
