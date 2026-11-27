'use strict';
const crypto = require('crypto');
const { pool } = require('../db');
const config = require('../config');
const { HttpError } = require('../errors');
const { iso } = require('../utils/time');
const { getNumber } = require('./settings');

/**
 * 프리미엄: 하루 요청 한도 해제 + 이름 옆 움직이는 이모티콘.
 *   POST /premium/checkout {plan}      → 결제 대기 주문 생성 (같은 플랜의 대기 주문이 있으면 그걸 돌려줌)
 *   POST /premium/confirm  {orderNo}   → (모의 결제) 결제 완료 처리 + 기간 연장.  실제 결제 연동 전용 자리: 영수증 검증 후 같은 처리를 호출
 * 기간은 "지금" 또는 "남은 기간 끝" 중 늦은 쪽부터 더한다 (미리 연장해도 손해 없음).
 */
const PLANS = {
  month: { days: 30, priceKey: 'premium_price_month_won', fallback: 4900 },
  year: { days: 365, priceKey: 'premium_price_year_won', fallback: 49000 },
};

// 이름 옆에 붙일 수 있는 이모티콘. 앱이 실제로 움직이는 움짤(Google Noto Animated Emoji, CC BY 4.0)로 보여 준다.
// 모두 앱에 움짤 파일(app_src/assets/emoji/<코드>.webp)이 들어 있는 것만 넣는다. 서버는 이 목록의 값만 저장한다.
// (예전 12개는 모두 포함 — 이미 고른 이모티콘이 그대로 유지된다)
const EMOJI_CATEGORIES = [
  { name: '반짝', items: ['🔥', '✨', '🌟', '💎', '👑', '🚀', '🌈', '⚡', '🎉', '💯', '🌞', '🌛'] },
  { name: '표정', items: ['😀', '😂', '🥰', '😎', '🤩', '🥳', '😇', '🤔', '😴', '🤗', '😋', '🫡'] },
  { name: '하트·손', items: ['💖', '❤️', '🫶', '👍', '👏', '🙌', '💪', '🙏', '👋', '✌️'] },
  { name: '동물', items: ['🦄', '🐕', '🐱', '🐼', '🦊', '🐧', '🐥', '🐢', '🦋', '🐝'] },
  { name: '기타', items: ['🍀', '☕', '👾', '🎶', '📚', '⚽', '🎂', '🌸'] },
];
const EMOJI_OPTIONS = EMOJI_CATEGORIES.flatMap((c) => c.items);

const ORDER_NO_RE = /^[0-9a-f]{32}$/;

async function planPrice(plan) {
  return getNumber(PLANS[plan].priceKey, PLANS[plan].fallback);
}

async function getInfo(userId) {
  const [[u]] = await pool.query(
    `SELECT premium_until, emoji, (premium_until IS NOT NULL AND premium_until > NOW()) AS active FROM users WHERE id = ?`,
    [userId]
  );
  const active = Number(u.active) === 1;
  const plans = [];
  for (const [code, p] of Object.entries(PLANS)) plans.push({ code, days: p.days, priceWon: await planPrice(code) });
  return {
    active,
    until: active ? iso(u.premium_until) : null,
    emoji: active ? u.emoji : null,
    plans,
    emojiOptions: EMOJI_OPTIONS,
    emojiCategories: EMOJI_CATEGORIES,
    mockPayment: config.payment.mock,
  };
}

const orderDto = (o) => ({
  orderNo: o.order_no, plan: o.plan, days: Number(o.days), amountWon: Number(o.amount_won),
  status: o.status, createdAt: iso(o.created_at), paidAt: iso(o.paid_at),
});

async function checkout(userId, plan) {
  if (!Object.prototype.hasOwnProperty.call(PLANS, plan)) {
    throw new HttpError(400, 'VALIDATION', `plan 은 ${Object.keys(PLANS).join('|')} 중 하나여야 합니다.`);
  }
  const ttl = await getNumber('premium_order_ttl_min', 30);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]); // 같은 사용자의 동시 주문 직렬화
    const [open] = await conn.query(
      "SELECT * FROM premium_orders WHERE user_id = ? AND plan = ? AND status = 'pending' AND created_at > NOW() - INTERVAL ? MINUTE ORDER BY id DESC LIMIT 1",
      [userId, plan, ttl]
    );
    let order = open[0];
    let created = false;
    if (!order) {
      const price = await planPrice(plan);
      const orderNo = crypto.randomBytes(16).toString('hex');
      await conn.query(
        'INSERT INTO premium_orders (order_no, user_id, plan, days, amount_won) VALUES (?, ?, ?, ?, ?)',
        [orderNo, userId, plan, PLANS[plan].days, price]
      );
      [[order]] = await conn.query('SELECT * FROM premium_orders WHERE order_no = ?', [orderNo]);
      created = true;
    }
    await conn.commit();
    return { created, order: orderDto(order) };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

async function confirm(userId, orderNo) {
  if (!config.payment.mock) {
    throw new HttpError(501, 'PAYMENT_NOT_CONFIGURED', '결제 연동이 아직 설정되지 않았습니다.');
  }
  if (typeof orderNo !== 'string' || !ORDER_NO_RE.test(orderNo)) {
    throw new HttpError(404, 'NOT_FOUND', '주문을 찾을 수 없습니다.');
  }
  const ttl = await getNumber('premium_order_ttl_min', 30);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // 사용자 행 → 주문 행 순서로 항상 잠근다 (checkout 과 같은 순서라 교착 없음)
    await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
    const [rows] = await conn.query(
      'SELECT *, (created_at > NOW() - INTERVAL ? MINUTE) AS fresh FROM premium_orders WHERE order_no = ? AND user_id = ? FOR UPDATE',
      [ttl, orderNo, userId]
    );
    if (!rows.length) throw new HttpError(404, 'NOT_FOUND', '주문을 찾을 수 없습니다.'); // 남의 주문번호도 똑같이 404
    const o = rows[0];
    if (o.status === 'paid') throw new HttpError(409, 'ORDER_ALREADY_PAID', '이미 결제 완료된 주문입니다.');
    if (o.status !== 'pending' || Number(o.fresh) !== 1) {
      throw new HttpError(409, 'ORDER_EXPIRED', '유효 시간이 지난 주문입니다. 다시 주문해 주세요.');
    }
    await conn.query("UPDATE premium_orders SET status = 'paid', paid_at = NOW() WHERE id = ? AND status = 'pending'", [o.id]);
    await conn.query(
      'UPDATE users SET premium_until = GREATEST(COALESCE(premium_until, NOW()), NOW()) + INTERVAL ? DAY WHERE id = ?',
      [Number(o.days), userId]
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
  return getInfo(userId);
}

// 이모티콘 설정 (프리미엄 활성 중에만). null 이면 해제
async function setEmoji(userId, emoji) {
  if (emoji !== null && !EMOJI_OPTIONS.includes(emoji)) {
    throw new HttpError(400, 'VALIDATION', 'emoji 는 제공된 목록(GET /premium 의 emojiOptions)에 있는 값이거나 null 이어야 합니다.');
  }
  const [[u]] = await pool.query('SELECT (premium_until IS NOT NULL AND premium_until > NOW()) AS active FROM users WHERE id = ?', [userId]);
  if (Number(u.active) !== 1) {
    throw new HttpError(403, 'PREMIUM_REQUIRED', '프리미엄 회원만 이모티콘을 설정할 수 있습니다.');
  }
  await pool.query('UPDATE users SET emoji = ? WHERE id = ?', [emoji, userId]);
  return getInfo(userId);
}

module.exports = { PLANS, EMOJI_OPTIONS, EMOJI_CATEGORIES, getInfo, checkout, confirm, setEmoji };
