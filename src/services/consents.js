'use strict';
/**
 * 약관 재동의: 약관 버전(legal.VERSION)이 올라가면, 이미 가입한 사람도 새 버전에 다시 동의해야 계속 쓸 수 있다.
 * 서버는 "필요 여부"만 알려 주고(GET /me 의 consentNeeded, GET /legal/status), 앱이 동의 화면을 띄운다.
 * 동의 기록은 user_consents(사용자, 문서, 버전)에 남는다 — 이전 버전 기록도 그대로 보존.
 */
const { pool } = require('../db');
const { HttpError } = require('../errors');
const legal = require('../legal/documents');

// 현재 버전에 아직 동의하지 않은 필수 문서 id 목록 (비어 있으면 재동의 불필요)
async function missingRequired(db, userId) {
  const [rows] = await db.query(
    'SELECT doc_id FROM user_consents WHERE user_id = ? AND version = ? AND agreed = 1 AND doc_id IN (?)',
    [userId, legal.VERSION, legal.REQUIRED_IDS]
  );
  const have = new Set(rows.map((r) => r.doc_id));
  return legal.REQUIRED_IDS.filter((id) => !have.has(id));
}

async function status(userId) {
  const missing = await missingRequired(pool, userId);
  const [[m]] = await pool.query(
    "SELECT agreed FROM user_consents WHERE user_id = ? AND doc_id = 'marketing' ORDER BY agreed_at DESC, version DESC LIMIT 1",
    [userId]
  );
  return { version: legal.VERSION, needed: missing.length > 0, missing, marketing: m ? Number(m.agreed) === 1 : false };
}

/** consents: { terms, privacy, location: <현재 버전>, marketing?: boolean } — 필수 문서는 모두 현재 버전이어야 한다 */
async function agree(userId, raw) {
  const c = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  for (const id of legal.REQUIRED_IDS) {
    if (c[id] !== legal.VERSION) {
      throw new HttpError(400, 'CONSENT_REQUIRED', '이용약관, 개인정보 수집·이용, 위치정보 이용약관에 모두 동의해야 계속 이용할 수 있어요.');
    }
  }
  const rows = legal.REQUIRED_IDS.map((id) => [userId, id, legal.VERSION, 1]);
  rows.push([userId, 'marketing', legal.VERSION, c.marketing === true ? 1 : 0]);
  await pool.query(
    'INSERT INTO user_consents (user_id, doc_id, version, agreed) VALUES ? ON DUPLICATE KEY UPDATE agreed = VALUES(agreed), agreed_at = NOW()',
    [rows]
  );
  return status(userId);
}

module.exports = { missingRequired, status, agree };
