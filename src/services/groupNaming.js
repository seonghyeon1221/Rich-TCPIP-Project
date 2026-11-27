'use strict';
/**
 * 그룹 이름 자동 생성.
 * - 학교·회사처럼 같은 Wi-Fi 를 쓰는 사람들의 그룹이므로 위치(동네 이름)는 쓰지 않는다. 위치를 외부로 보내지도 않는다.
 * - 이름은 "Wi-Fi 그룹 A1B2" 처럼 네트워크 식별값 앞 4자리로 만든 일반 이름. 각자 보기 좋은 이름은 별칭(PUT /groups/alias)으로 정한다.
 * - 이미 쓰는 이름이면 번호를 붙여 겹치지 않게 한다. 이름 때문에 그룹 가입이 실패하는 일은 없다.
 */
const { GROUP_NAME_RE } = require('../validate');

// 이름에 쓰면 안 되는 말 (별칭 등 사용자 입력 검사에도 쓴다)
const BLOCKED = [
  '시발', '씨발', '씨바', '병신', '지랄', '좆', '존나', '개새', '새끼', '미친', '꺼져', '닥쳐', '엿먹',
  '섹스', '성인', '야동', '포르노', '보지', '자지', '성매매', '조건만남',
  '자살', '살인', '마약', '대마', '필로폰', '도박', '카지노', '토토', '대출', '불법',
  '테러', '폭탄', '일베', '한남', '김치녀', '장애인', '틀딱',
  'fuck', 'shit', 'bitch', 'porn', 'sex', 'nigg', 'casino', 'drug',
];

function isBlocked(text) {
  const t = String(text).toLowerCase().replace(/\s+/g, '');
  return BLOCKED.some((w) => t.includes(w));
}

/** 최종 이름 검증 (DB 규칙과 동일 + 차단어) */
function isValidName(name) {
  return typeof name === 'string' && GROUP_NAME_RE.test(name) && !isBlocked(name);
}

const BASE = 'Wi-Fi 그룹';

function tagOf(hash) {
  const t = String(hash || '').replace(/[^0-9a-fA-F]/g, '').slice(0, 4).toUpperCase();
  return t.length === 4 ? t : null;
}

/**
 * @param {{hash?:string, isTaken?:(name:string)=>Promise<boolean>}} o
 * @returns {Promise<{name:string, source:'generic'}>}
 */
async function generateGroupName({ hash, isTaken = async () => false } = {}) {
  const tag = tagOf(hash);
  const base = tag ? `${BASE} ${tag}` : BASE;
  if (isValidName(base) && !(await isTaken(base))) return { name: base, source: 'generic' };
  for (let i = 2; i < 100; i++) {
    const c = `${base} ${i}`;
    if (isValidName(c) && !(await isTaken(c))) return { name: c, source: 'generic' };
  }
  return { name: `${base} ${Date.now() % 100000}`.slice(0, 30), source: 'generic' };
}

module.exports = { generateGroupName, isBlocked, isValidName };
