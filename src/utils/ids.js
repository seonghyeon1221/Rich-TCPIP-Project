'use strict';
const crypto = require('crypto');

/**
 * 외부에 보이는 id(요청/알림) 생성기 — "연속된 번호"를 쓰지 않는다.
 *
 * AUTO_INCREMENT 번호는 빈 번호(예: 5, 7 → 6번은?)로 "내게 안 보이는 글(성별 제한 요청 등)이 있다"는 사실을
 * 새어 나가게 한다. 그래서 id = (2026-01-01 이후 경과 ms) × 4096 + 무작위 12비트 로 만든다.
 *   - 시간순 정렬 가능 (ORDER BY id DESC = 최신순, 페이지 이동용 before 값으로 그대로 사용)
 *   - JS 안전 정수(2^53) 범위 안 (약 2095년까지)
 *   - 이 프로세스 안에서는 항상 직전보다 커진다 (같은 ms 에 여러 개 만들어도 중복/역전 없음).
 *     같은 ms 안에서 올릴 때도 1~4096 무작위로 올려서 "사이에 몇 개가 있었는지" 단서가 되지 않게 한다.
 */
const EPOCH_MS = Date.UTC(2026, 0, 1);
let last = 0;

function newId() {
  let id = (Date.now() - EPOCH_MS) * 4096 + crypto.randomInt(0, 4096);
  if (id <= last) id = last + 1 + crypto.randomInt(0, 4096);
  last = id;
  return id;
}

module.exports = { newId };
