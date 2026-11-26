'use strict';
const crypto = require('crypto');

/**
 * 기프티콘 발급 공급사 어댑터.
 *
 * 지금은 모의(mock) 발급만 한다: 12자리 바코드 번호를 만들어 돌려준다.
 * 실제 서비스에서는 기프티콘 공급사(B2B 기프티콘 발송 API)와 계약한 뒤 이 파일의 issue() 만
 * 공급사 API 호출로 바꾸면 된다. 상점/보관함/포인트 차감 로직은 그대로 둔다.
 *
 * 반환값: { code: '1234 5678 9012' 처럼 화면에 보여 줄 바코드 번호(공백 없이), providerRef: 공급사 주문 번호 | null }
 */
const MODE = (process.env.GIFTICON_PROVIDER || 'mock').toLowerCase();

async function issue({ product }) {
  if (MODE !== 'mock') {
    throw new Error(`GIFTICON_PROVIDER=${MODE} 는 아직 연결되지 않았습니다. (지금은 mock 만 지원)`);
  }
  // 앞 2자리 = 카테고리 구분용(모의), 나머지 10자리 = 무작위 숫자
  const prefix = { cafe: '11', convenience: '22', bakery: '33', dessert: '44', food: '55', culture: '66' }[product.category] || '99';
  let digits = '';
  while (digits.length < 10) digits += crypto.randomInt(0, 10);
  return { code: prefix + digits, providerRef: null };
}

module.exports = { issue, MODE };
