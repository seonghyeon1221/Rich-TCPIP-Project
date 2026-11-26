'use strict';
require('dotenv').config();

function required(name) {
  const v = process.env[name];
  if (v === undefined || v === '') {
    throw new Error(`[config] 필수 환경변수 ${name} 가 없습니다. .env 파일을 확인하세요. (.env.example 참고)`);
  }
  return v;
}

function secret(name, minLen) {
  const v = required(name);
  if (v.startsWith('change_me')) {
    throw new Error(`[config] ${name} 가 예시 값 그대로입니다. 무작위 문자열로 바꾸세요. (.env.example 참고)`);
  }
  if (v.length < minLen) {
    throw new Error(`[config] ${name} 는 ${minLen}자 이상이어야 합니다. (현재 ${v.length}자)`);
  }
  return v;
}

function int(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`[config] ${name} 는 양의 정수여야 합니다. 현재 값: "${raw}"`);
  }
  return n;
}

// 보안/남용 방지 관련 값은 코드에 기본값을 두지 않고 .env 에서만 받는다 (양의 정수 필수)
function reqInt(name) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') {
    throw new Error(`[config] 필수 환경변수 ${name} 가 없습니다. .env 에 값을 추가하세요. (.env.example 참고)`);
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`[config] ${name} 는 양의 정수여야 합니다. 현재 값: "${raw}"`);
  }
  return n;
}

function identifier(name, value) {
  // DB/계정 이름은 SQL 식별자로 쓰이므로 안전한 문자만 허용 (SQL 인젝션 방지)
  if (!/^[A-Za-z0-9_]+$/.test(value)) {
    throw new Error(`[config] ${name} 는 영문/숫자/밑줄만 사용할 수 있습니다. 현재 값: "${value}"`);
  }
  return value;
}

const config = {
  env: process.env.NODE_ENV || 'development',
  // 개발용 CORS (크롬 웹으로 테스트). 운영에서는 DEV_CORS=1 을 명시해야만 켜진다.
  devCors: process.env.DEV_CORS === '1' || (process.env.DEV_CORS !== '0' && (process.env.NODE_ENV || 'development') !== 'production'),
  port: int('PORT', 3000),
  host: process.env.HOST || '0.0.0.0',
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: int('DB_PORT', 3306),
    user: identifier('DB_USER', required('DB_USER')),
    password: required('DB_PASSWORD'),
    database: identifier('DB_NAME', required('DB_NAME')),
    poolSize: int('DB_POOL_SIZE', 10),
    timezone: process.env.DB_TIMEZONE || '+09:00', // 일일 제한을 한국 시간 기준으로 계산
  },
  auth: {
    jwtSecret: secret('JWT_SECRET', 32),
    identityPepper: secret('IDENTITY_PEPPER', 16),
    chatKey: secret('CHAT_ENCRYPTION_KEY', 64), // 채팅 메시지 암호화 키(16진수 64자). 바꾸거나 잃어버리면 기존 대화를 읽을 수 없다
    passwordPepper: secret('PASSWORD_PEPPER', 16), // 비밀번호 해시에 섞는 서버 비밀값 (바꾸면 기존 비밀번호가 모두 무효)
    loginMaxFails: reqInt('LOGIN_MAX_FAILS'),       // 비밀번호 연속 실패 허용 횟수
    loginLockMinutes: reqInt('LOGIN_LOCK_MINUTES'),  // 초과 시 잠금 시간(분)
    maxDevices: reqInt('MAX_DEVICES_PER_USER'),      // 한 계정이 동시에 로그인할 수 있는 기기 수
    minAge: reqInt('MIN_SIGNUP_AGE'),                // 가입 가능한 최소 만 나이
    accessTtlSec: reqInt('ACCESS_TOKEN_TTL_SEC'),
    identityTtlSec: reqInt('IDENTITY_TOKEN_TTL_SEC'), // 본인인증 후 가입까지
    refreshTtlDays: reqInt('REFRESH_TOKEN_TTL_DAYS'), // 마지막 접속 후 (슬라이딩)
    adSessionTtlSec: reqInt('AD_SESSION_TTL_SEC'),
    rateLimitPerMin: reqInt('AUTH_RATE_LIMIT_PER_MIN'),
  },
  // 약관에 표시되는 운영자 정보 (개인정보이므로 소스에 두지 않고 .env 에서 읽음)
  match: {
    confirmTimeoutMin: reqInt('CONFIRM_TIMEOUT_MIN'), // 요청자가 도우미 수락을 이 시간(분) 안에 확인하지 않으면 요청이 다시 대기로 돌아감
    chatRetentionDays: reqInt('CHAT_RETENTION_DAYS'), // 채팅 메시지 보관 기간(일). 지나면 자동 삭제
  },
  // 푸시 알림(FCM). 서비스 계정 키(JSON) 파일의 경로만 .env 에 둔다 (파일 자체는 저장소 밖에 보관). 비워 두면 푸시는 꺼지고 앱 안 실시간 알림만 동작
  push: {
    serviceAccountPath: (process.env.FCM_SERVICE_ACCOUNT_PATH || '').trim(),
  },
  legal: {
    operatorName: (process.env.LEGAL_OPERATOR_NAME || '').trim(),
    contact: (process.env.LEGAL_CONTACT || '').trim(),
  },
  // 라우트별 호출 제한 (분당, IP 기준)
  rate: {
    strict: reqInt('RATE_LIMIT_STRICT_PER_MIN'), // 결제/신고/환전 등 민감한 호출
    normal: reqInt('RATE_LIMIT_NORMAL_PER_MIN'),
    recover: reqInt('RECOVER_RATE_LIMIT_PER_MIN'), // 로그인(계정 복구) 시도 — 비밀번호 대입 공격 방어
    chat: reqInt('CHAT_RATE_LIMIT_PER_MIN'), // 채팅 메시지 전송 (스팸 방지)
  },
  // 남용/부정 방지 기준값. db:init 이 DB(app_settings)에 처음 한 번 넣고, 이후엔 DB 값이 우선(운영 중 조정 가능). 값 자체는 .env 에만 둔다.
  tuning: {
    daily_help_accept_limit: reqInt('DAILY_HELP_ACCEPT_LIMIT'),
    pair_daily_limit: reqInt('PAIR_DAILY_LIMIT'),
    qr_ttl_seconds: reqInt('QR_TTL_SECONDS'),
    arrival_radius_m: reqInt('ARRIVAL_RADIUS_M'),
    report_suspend_threshold: reqInt('REPORT_SUSPEND_THRESHOLD'),
    report_suspend_hours: reqInt('REPORT_SUSPEND_HOURS'),
    report_window_days: reqInt('REPORT_WINDOW_DAYS'),
    report_daily_limit: reqInt('REPORT_DAILY_LIMIT'),
    report_trust_penalty: reqInt('REPORT_TRUST_PENALTY'),
    block_max_per_user: reqInt('BLOCK_MAX_PER_USER'),
    exchange_daily_limit: reqInt('EXCHANGE_DAILY_LIMIT'),
    ad_bonus_daily_limit: reqInt('AD_BONUS_DAILY_LIMIT'),
  },
  payment: {
    // 모의 결제(실제 돈 없이 프리미엄 활성화). 운영(NODE_ENV=production)에서는 MOCK_PAYMENT=1 을 명시하지 않으면 꺼진다.
    // 실제 서비스에서는 앱스토어/구글 결제 영수증 검증으로 대체해야 한다.
    mock: process.env.MOCK_PAYMENT === '1' || (process.env.MOCK_PAYMENT !== '0' && (process.env.NODE_ENV || 'development') !== 'production'),
  },
  groupNaming: {
    // 그룹 이름 자동 생성: 좌표(소수 3자리로 뭉갠 값)를 역지오코딩해 '동네 이름'만 얻어 쓴다. 0 이면 항상 일반 이름(폴백) 사용.
    geocode: process.env.GROUP_NAMING_GEOCODE !== '0',
    nominatimUrl: process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org/reverse',
    contact: process.env.GROUP_NAMING_CONTACT || 'dev',
    timeoutMs: 3000,
    // 선택: LLM 으로 동네 이름을 다듬기. 기본 꺼짐. 켜도 좌표는 보내지 않고 동네 이름만 보낸다.
    llm: process.env.GROUP_NAMING_LLM === '1' && !!process.env.ANTHROPIC_API_KEY,
    llmKey: process.env.ANTHROPIC_API_KEY || '',
    llmModel: process.env.GROUP_NAMING_LLM_MODEL || 'claude-haiku-5-5',
  },
  limits: {
    requestCreatePerMin: reqInt('REQUEST_CREATE_LIMIT_PER_MIN'), // IP 당 도움 요청 등록 (도배 방지)
  },
};

module.exports = config;
