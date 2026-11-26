'use strict';
const crypto = require('crypto');

/**
 * 채팅 메시지 저장용 암호화 (서버 측 저장 시 암호화, AES-256-GCM)
 *
 *  - 키는 .env 의 CHAT_ENCRYPTION_KEY (16진수 64자 = 32바이트). 소스 코드/DB 에는 없다.
 *    → DB 파일이나 백업이 유출돼도 키가 없으면 대화 내용을 읽을 수 없다.
 *  - 저장 형식: [버전 1바이트][IV 12바이트][인증 태그 16바이트][암호문]
 *    메시지마다 IV 를 새로 뽑으므로 같은 문장도 매번 다른 값이 된다.
 *  - AAD(함께 인증하는 값)에 메시지/요청/도우미/보낸 사람 id 를 넣어서, 암호문을 다른 행으로 옮겨 붙이거나 변조하면 복호화가 실패한다.
 *  - 종단간 암호화(E2EE)가 아니다: 서버는 키를 가지고 있어서 복호화할 수 있다 (신고 처리 등을 위해 필요한 범위에서만 열람한다는 방침).
 *  - 키를 바꾸거나 잃어버리면 기존 메시지는 읽을 수 없다. 키 교체가 필요하면 먼저 옛 키로 복호화해 새 키로 다시 암호화해야 한다.
 */
const VERSION = 1;
const IV_LEN = 12;
const TAG_LEN = 16;

function loadKey(hex = process.env.CHAT_ENCRYPTION_KEY) {
  if (typeof hex !== 'string' || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('[chat] CHAT_ENCRYPTION_KEY 는 16진수 64자(32바이트)여야 합니다. 예: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  }
  return Buffer.from(hex, 'hex');
}

const aad = ({ id, requestId, helperId, senderId }) => Buffer.from(`chat|${id}|${requestId}|${helperId}|${senderId}`);

function encrypt(plain, ctx, key = loadKey()) {
  const iv = crypto.randomBytes(IV_LEN);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(aad(ctx));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, c.getAuthTag(), ct]);
}

// 복호화 실패(변조/키 불일치/형식 오류)는 예외 대신 null 로 돌려준다 — 한 건이 깨져도 나머지 대화는 보이게 한다
function decrypt(buf, ctx, key = loadKey()) {
  try {
    if (!Buffer.isBuffer(buf) || buf.length < 1 + IV_LEN + TAG_LEN || buf[0] !== VERSION) return null;
    const iv = buf.subarray(1, 1 + IV_LEN);
    const tag = buf.subarray(1 + IV_LEN, 1 + IV_LEN + TAG_LEN);
    const ct = buf.subarray(1 + IV_LEN + TAG_LEN);
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAAD(aad(ctx));
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

module.exports = { encrypt, decrypt, loadKey, VERSION };
