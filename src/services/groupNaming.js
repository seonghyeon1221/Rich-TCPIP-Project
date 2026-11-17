'use strict';
/**
 * 그룹 이름 자동 생성.
 * - 첫 사용자가 이름을 정하지 않는다. 서버가 위치의 '동네 단위' 정보만 보고 안전한 이름을 만든다.
 * - 흐름: 좌표(소수 3자리, 약 100m) → 역지오코딩(동네/구 이름만 사용) → (선택) LLM 다듬기 → 검증/차단어 필터 → 중복 회피
 * - 위치 정보가 없거나 실패하면 "포근한 이웃" 같은 일반 이름으로 대체한다. 이름 때문에 그룹 가입이 실패하는 일은 없다.
 * - 상세 주소/건물명/가게명은 절대 쓰지 않는다. (동네 이름 필드만 사용)
 */
const config = require('../config');
const { GROUP_NAME_RE } = require('../validate');

const SUFFIXES = ['이웃', '마을', '모임', '동네', '이웃사촌', '도우미'];
const ADJECTIVES = ['포근한', '따뜻한', '든든한', '반가운', '정다운', '푸근한', '다정한', '환한'];
const NOUNS = ['이웃', '마을', '모임', '동네', '이웃사촌', '도우미'];

// 이름에 쓰면 안 되는 말 (욕설/성적/폭력/불법/차별 등). 동네 이름에는 나올 일이 거의 없지만 LLM/지오코더 출력까지 모두 거른다.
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

/** 허용 문자(한글/영문/숫자/공백)만 남기고 정리. 불가하면 null. */
function cleanLabel(raw, maxLen = 14) {
  if (typeof raw !== 'string') return null;
  let s = raw.replace(/[^가-힣A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length > maxLen) s = s.slice(0, maxLen).trim();
  if (s.length < 2) return null;
  if (/\d{4,}/.test(s)) return null; // 긴 숫자열(우편번호/전화번호 등) 제외
  if (isBlocked(s)) return null;
  return s;
}

/** 최종 이름 검증 (DB 규칙과 동일 + 차단어) */
function isValidName(name) {
  return typeof name === 'string' && GROUP_NAME_RE.test(name) && !isBlocked(name);
}

// ---- 역지오코딩 (Nominatim) -------------------------------------------------
const cache = new Map(); // key "lat,lng"(3자리) → { label, ctx } | null
let lastCall = 0;
let chain = Promise.resolve();

function round3(v) {
  return Math.round(Number(v) * 1000) / 1000;
}

function pickPlace(addr) {
  if (!addr || typeof addr !== 'object') return null;
  // 동네 단위 → 구/시 단위 순. 도로명/건물/우편번호 같은 상세 필드는 읽지 않는다.
  const order = ['neighbourhood', 'suburb', 'quarter', 'village', 'town', 'city_district', 'borough', 'city'];
  for (const k of order) {
    const label = cleanLabel(addr[k]);
    if (label) {
      const ctxRaw = [addr.city_district, addr.city, addr.county].find((x) => typeof x === 'string' && x !== addr[k]);
      return { label, ctx: cleanLabel(ctxRaw || '', 20) };
    }
  }
  return null;
}

async function reverseGeocode(lat, lng, fetchImpl = fetch) {
  const key = `${round3(lat)},${round3(lng)}`;
  if (cache.has(key)) return cache.get(key);

  // Nominatim 이용 정책: 초당 1회 이하. 호출을 순서대로 줄 세운다.
  const run = async () => {
    const wait = lastCall + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    const url = new URL(config.groupNaming.nominatimUrl);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('lat', String(round3(lat)));
    url.searchParams.set('lon', String(round3(lng)));
    url.searchParams.set('zoom', '16'); // 동네 단위
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('accept-language', 'ko');
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': `RichApp/1.0 (${config.groupNaming.contact})`, Accept: 'application/json' },
      signal: AbortSignal.timeout(config.groupNaming.timeoutMs),
    });
    if (!res.ok) throw new Error(`geocode http ${res.status}`);
    const data = await res.json();
    return pickPlace(data && data.address);
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  let out = null;
  try {
    out = await p;
  } catch (_) {
    return null; // 실패는 캐시하지 않는다 (다음 기회에 재시도)
  }
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  cache.set(key, out);
  return out;
}

// ---- (선택) LLM 다듬기 -----------------------------------------------------
async function polishWithLlm(place, fetchImpl = fetch) {
  const prompt =
    `동네 이름: ${place.label}${place.ctx ? ` (${place.ctx})` : ''}\n` +
    '이 동네 주민들의 이웃 도움 앱 그룹 이름을 하나만 지어줘. 규칙: 한글 2~14자, 동네 이름이 드러나게, ' +
    '친근하고 건전하게, 광고/브랜드/특수문자/숫자/이모지 금지. 이름만 출력.';
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': config.groupNaming.llmKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: config.groupNaming.llmModel,
      max_tokens: 40,
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(config.groupNaming.timeoutMs + 2000),
  });
  if (!res.ok) throw new Error(`llm http ${res.status}`);
  const data = await res.json();
  const text = data && Array.isArray(data.content) && data.content[0] && data.content[0].text;
  return cleanLabel(typeof text === 'string' ? text.split('\n')[0] : '', 20);
}

// ---- 이름 조합 --------------------------------------------------------------
function seedOf(hash) {
  const n = parseInt(String(hash || '0').slice(0, 6), 16);
  return Number.isFinite(n) ? n : 0;
}

async function uniqueName(candidates, isTaken) {
  for (const c of candidates) {
    if (isValidName(c) && !(await isTaken(c))) return c;
  }
  const base = candidates.find(isValidName) || '이웃 모임';
  for (let i = 2; i < 50; i++) {
    const c = `${base} ${i}`;
    if (isValidName(c) && !(await isTaken(c))) return c;
  }
  return `${base} ${Date.now() % 100000}`.slice(0, 30);
}

/**
 * @param {{lat?:number, lng?:number, hash?:string, isTaken?:(name:string)=>Promise<boolean>, fetchImpl?:Function}} o
 * @returns {Promise<{name:string, source:'geocode'|'llm'|'fallback'}>}
 */
async function generateGroupName({ lat, lng, hash, isTaken = async () => false, fetchImpl } = {}) {
  const seed = seedOf(hash);
  let place = null;
  if (config.groupNaming.geocode && Number.isFinite(lat) && Number.isFinite(lng)) {
    try {
      place = await reverseGeocode(lat, lng, fetchImpl);
    } catch (_) {
      place = null;
    }
  }

  if (place) {
    let polished = null;
    if (config.groupNaming.llm) {
      try {
        polished = await polishWithLlm(place, fetchImpl);
      } catch (_) {
        polished = null;
      }
    }
    const cands = [];
    if (polished && isValidName(polished)) {
      cands.push(polished);
    }
    for (let i = 0; i < SUFFIXES.length; i++) {
      cands.push(`${place.label} ${SUFFIXES[(seed + i) % SUFFIXES.length]}`);
    }
    if (place.ctx) cands.push(`${place.ctx} ${place.label}`.slice(0, 30));
    const name = await uniqueName(cands, isTaken);
    return { name, source: polished && name === polished ? 'llm' : 'geocode' };
  }

  const cands = [];
  for (let i = 0; i < ADJECTIVES.length; i++) {
    cands.push(`${ADJECTIVES[(seed + i) % ADJECTIVES.length]} ${NOUNS[(seed >> 3) % NOUNS.length]}`);
  }
  return { name: await uniqueName(cands, isTaken), source: 'fallback' };
}

module.exports = { generateGroupName, reverseGeocode, cleanLabel, isBlocked, isValidName, _cache: cache };
