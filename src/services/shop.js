'use strict';
const { pool } = require('../db');
const { HttpError } = require('../errors');
const { iso } = require('../utils/time');
const { getNumber } = require('./settings');
const points = require('./points');
const provider = require('./gifticonProvider');

const CATEGORIES = [
  { code: 'cafe', name: '카페' },
  { code: 'convenience', name: '편의점' },
  { code: 'bakery', name: '베이커리' },
  { code: 'dessert', name: '디저트' },
  { code: 'food', name: '외식' },
  { code: 'culture', name: '문화' },
];

const productDto = (r) => ({
  id: Number(r.id), code: r.code, category: r.category, name: r.name, vendor: r.vendor,
  description: r.description, pricePoints: Number(r.price_points), faceValueWon: Number(r.face_value_won),
  validDays: Number(r.valid_days), badge: r.badge || null,
});

const gifticonDto = (r) => {
  const expired = r.status === 'active' && r.expired === 1;
  return {
    id: Number(r.id), productId: Number(r.product_id), name: r.product_name, vendor: r.vendor, category: r.category,
    faceValueWon: Number(r.face_value_won), code: r.code,
    status: expired ? 'expired' : r.status, // active | used | expired
    expiresAt: iso(r.expires_at), usedAt: iso(r.used_at), createdAt: iso(r.created_at),
  };
};

/** 상점 첫 화면: 카테고리 + 판매 중인 상품 + 내 잔액/오늘 교환 가능 횟수 */
async function getShop(userId) {
  const [rows] = await pool.query('SELECT * FROM shop_products WHERE active = 1 ORDER BY sort_order, id');
  const products = rows.map(productDto);
  const balance = await points.getBalance(pool, userId);
  const dailyLimit = await getNumber('exchange_daily_limit');
  const usedToday = await points.exchangesToday(pool, userId);
  const [[g]] = await pool.query(
    "SELECT COUNT(*) AS n FROM gifticons WHERE user_id = ? AND status = 'active' AND expires_at > NOW()", [userId]
  );
  return {
    balance,
    dailyLimit, usedToday,
    activeGifticons: Number(g.n),
    categories: CATEGORIES.filter((c) => products.some((p) => p.category === c.code)),
    products,
  };
}

/**
 * 기프티콘 교환: 포인트 차감 + 교환 기록(exchanges, 바로 paid) + 기프티콘 발급을 한 트랜잭션으로.
 * 조건은 기존 환전과 같다: 직전(N분 안) 시청한 exchange_gate 광고 1회(프리미엄은 면제), 하루 교환 횟수, 잔액.
 * 동시에 여러 번 눌러도 사용자 행 잠금(lockUser)으로 한 번씩만 처리된다.
 */
async function purchase(userId, { productId, adLogId }) {
  const windowMin = await getNumber('exchange_ad_window_min', 15);
  const limit = await getNumber('exchange_daily_limit');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await points.lockUser(conn, userId);

    const [[product]] = await conn.query('SELECT * FROM shop_products WHERE id = ? AND active = 1', [productId]);
    if (!product) throw new HttpError(404, 'PRODUCT_NOT_FOUND', '판매가 끝났거나 없는 상품이에요.');

    const used = await points.exchangesToday(conn, userId);
    if (used >= limit) {
      throw new HttpError(403, 'DAILY_EXCHANGE_LIMIT', `기프티콘 교환은 하루 ${limit}번까지 할 수 있어요.`, { limit, used });
    }
    // 프리미엄은 광고 없이 교환 (보낸 adLogId 는 쓰지 않아 그 광고가 소모되지 않는다)
    const premium = await points.isPremium(conn, userId);
    let usedAdId = null;
    if (!premium) {
      const [ad] = adLogId == null ? [[]] : await conn.query(
        `SELECT a.id FROM ad_logs a
          WHERE a.id = ? AND a.user_id = ? AND a.placement = 'exchange_gate'
            AND a.created_at >= NOW() - INTERVAL ? MINUTE
            AND NOT EXISTS (SELECT 1 FROM exchanges e WHERE e.ad_log_id = a.id)`,
        [adLogId, userId, windowMin]
      );
      if (!ad.length) throw new HttpError(403, 'AD_REQUIRED', '교환하려면 먼저 광고를 시청해야 해요.');
      usedAdId = adLogId;
    }

    const price = Number(product.price_points);
    const balance = await points.getBalance(conn, userId);
    if (balance < price) throw new HttpError(409, 'INSUFFICIENT_POINTS', '포인트가 부족해요.', { balance, price });

    const issued = await provider.issue({ product, userId });

    const [ex] = await conn.query(
      `INSERT INTO exchanges (user_id, type, points, ad_log_id, status, amount_won, payout_ref, processed_at)
       VALUES (?, 'gifticon', ?, ?, 'paid', ?, ?, NOW())`,
      [userId, price, usedAdId, product.face_value_won, issued.code]
    );
    await conn.query("INSERT INTO point_ledger (user_id, delta, reason) VALUES (?, ?, 'exchange')", [userId, -price]);
    const [gi] = await conn.query(
      `INSERT INTO gifticons (user_id, product_id, exchange_id, product_name, vendor, category, face_value_won, code, provider_ref, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(CURDATE(), INTERVAL ? DAY) + INTERVAL 1 DAY - INTERVAL 1 SECOND)`,
      [userId, product.id, ex.insertId, product.name, product.vendor, product.category, product.face_value_won,
        issued.code, issued.providerRef, product.valid_days]
    );
    const [[row]] = await conn.query('SELECT *, (expires_at <= NOW()) AS expired FROM gifticons WHERE id = ?', [gi.insertId]);
    await conn.commit();
    return { gifticon: gifticonDto(row), balance: balance - price };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

/** 내 기프티콘 보관함 (최근 발급 순) */
async function listGifticons(userId) {
  const [rows] = await pool.query(
    'SELECT *, (expires_at <= NOW()) AS expired FROM gifticons WHERE user_id = ? ORDER BY id DESC LIMIT 100', [userId]
  );
  return rows.map((r) => gifticonDto({ ...r, expired: Number(r.expired) }));
}

/** 매장에서 쓴 뒤 "사용 완료"로 표시 (사용자가 직접). 되돌리기도 지원(잘못 눌렀을 때) */
async function setUsed(userId, id, usedFlag) {
  const [r] = usedFlag
    ? await pool.query("UPDATE gifticons SET status = 'used', used_at = NOW() WHERE id = ? AND user_id = ? AND status = 'active'", [id, userId])
    : await pool.query("UPDATE gifticons SET status = 'active', used_at = NULL WHERE id = ? AND user_id = ? AND status = 'used'", [id, userId]);
  const [[row]] = await pool.query('SELECT *, (expires_at <= NOW()) AS expired FROM gifticons WHERE id = ? AND user_id = ?', [id, userId]);
  if (!row) throw new HttpError(404, 'GIFTICON_NOT_FOUND', '기프티콘을 찾을 수 없어요.');
  if (!r.affectedRows) {
    throw new HttpError(409, 'GIFTICON_STATE', usedFlag ? '이미 사용 완료된 기프티콘이에요.' : '사용 완료 상태가 아니에요.');
  }
  return gifticonDto({ ...row, expired: Number(row.expired) });
}

module.exports = { CATEGORIES, getShop, purchase, listGifticons, setUsed };
