'use strict';

/** 만 나이 (한국 시간 기준 오늘 날짜로 계산). birth: 'YYYYMMDD' */
function koreanAge(birth, now = new Date()) {
  const kst = new Date(now.getTime() + 9 * 3600 * 1000); // UTC → KST
  const y = kst.getUTCFullYear();
  const m = kst.getUTCMonth() + 1;
  const d = kst.getUTCDate();
  const by = Number(birth.slice(0, 4));
  const bm = Number(birth.slice(4, 6));
  const bd = Number(birth.slice(6, 8));
  let age = y - by;
  if (m < bm || (m === bm && d < bd)) age -= 1;
  return age;
}

module.exports = { koreanAge };
