'use strict';
/**
 * 내 프로필 꾸미기: 닉네임 바꾸기(30일에 한 번), 프로필 사진.
 *
 * 프로필 사진
 *  - 앱이 512px 정도로 줄여서 올린다. 서버는 파일 앞부분(매직 바이트)으로 JPEG/PNG/WebP 만 받는다
 *    → 이름만 .jpg 인 SVG·HTML·스크립트는 거부 (브라우저에서 실행될 수 있는 파일을 내주지 않게).
 *  - 저장 이름은 무작위 32자(추측 불가)라서, 사진 주소는 응답으로 받은 사람(같은 그룹 등)만 안다.
 *    새로 올리면 예전 파일은 지운다. 탈퇴하면 바로 지운다(account.js).
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pool } = require('../db');
const { HttpError } = require('../errors');
const { iso } = require('../utils/time');
const { NICKNAME_RE } = require('../validate');

const AVATAR_DIR = process.env.AVATAR_DIR || path.join(__dirname, '..', '..', 'uploads', 'avatars');
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const AVATAR_FILE_RE = /^[0-9a-f]{32}\.(jpg|png|webp)$/;
const NICKNAME_CHANGE_DAYS = 30;

const avatarUrl = (file) => (file && AVATAR_FILE_RE.test(file) ? `/avatars/${file}` : null);

/** 파일 앞부분으로 형식 판별 (확장자·Content-Type 은 믿지 않는다) */
function sniffImage(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

function removeFile(file) {
  if (!file || !AVATAR_FILE_RE.test(file)) return;
  fs.promises.unlink(path.join(AVATAR_DIR, file)).catch(() => {});
}

/**
 * 닉네임 변경 가능 여부를 DB 시각으로 계산하는 SQL 조각 (users 를 별칭 없이 쓸 때).
 * 날짜 계산을 DB 에서 해야 서버 PC 의 시간대와 상관없이 iso() 가 올바른 "2026-12-27T15:57:52+09:00" 형식을 만든다.
 */
const NICK_COLS = `DATE_ADD(nickname_changed_at, INTERVAL ${NICKNAME_CHANGE_DAYS} DAY) AS nick_next,
  (nickname_changed_at IS NULL OR DATE_ADD(nickname_changed_at, INTERVAL ${NICKNAME_CHANGE_DAYS} DAY) <= NOW()) AS nick_can`;

/** 닉네임 변경 가능 여부: { canChange, nextAvailableAt } — row 는 NICK_COLS 로 읽은 행 */
function nicknameStatus(row) {
  const can = !row || Number(row.nick_can) === 1;
  return can ? { canChange: true, nextAvailableAt: null } : { canChange: false, nextAvailableAt: iso(row.nick_next) };
}

async function changeNickname(userId, raw) {
  if (typeof raw !== 'string') throw new HttpError(400, 'VALIDATION', '닉네임을 입력해 주세요.');
  const nickname = raw.trim();
  if (!NICKNAME_RE.test(nickname)) throw new HttpError(400, 'VALIDATION', '닉네임은 한글/영문/숫자/_ 2~12자로 정해 주세요.');
  if (nickname.startsWith('탈퇴회원')) throw new HttpError(400, 'VALIDATION', '쓸 수 없는 닉네임이에요.');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[u]] = await conn.query(`SELECT nickname, ${NICK_COLS} FROM users WHERE id = ? FOR UPDATE`, [userId]);
    if (!u) throw new HttpError(404, 'NOT_FOUND', '사용자를 찾을 수 없습니다.');
    if (u.nickname === nickname) throw new HttpError(400, 'SAME_NICKNAME', '지금 쓰는 닉네임과 같아요.');
    const st = nicknameStatus(u);
    if (!st.canChange) {
      throw new HttpError(409, 'NICKNAME_CHANGE_LIMIT', `닉네임은 ${NICKNAME_CHANGE_DAYS}일에 한 번 바꿀 수 있어요.`, { nextAvailableAt: st.nextAvailableAt });
    }
    try {
      await conn.query('UPDATE users SET nickname = ?, nickname_changed_at = NOW() WHERE id = ?', [nickname, userId]);
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'NICKNAME_TAKEN', '이미 쓰고 있는 닉네임이에요.');
      throw e;
    }
    const [[after]] = await conn.query(`SELECT ${NICK_COLS} FROM users WHERE id = ?`, [userId]);
    await conn.commit();
    return { nickname, nicknameChange: nicknameStatus(after) };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

async function setAvatar(userId, buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new HttpError(400, 'VALIDATION', '사진 파일이 비어 있어요.');
  if (buf.length > AVATAR_MAX_BYTES) throw new HttpError(413, 'TOO_LARGE', '사진은 2MB 이하만 올릴 수 있어요.');
  const ext = sniffImage(buf);
  if (!ext) throw new HttpError(400, 'BAD_IMAGE', 'JPG, PNG, WebP 사진만 올릴 수 있어요.');

  await fs.promises.mkdir(AVATAR_DIR, { recursive: true });
  const file = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
  await fs.promises.writeFile(path.join(AVATAR_DIR, file), buf, { mode: 0o644 });
  let old = null;
  try {
    const [[u]] = await pool.query('SELECT avatar FROM users WHERE id = ?', [userId]);
    old = u ? u.avatar : null;
    await pool.query('UPDATE users SET avatar = ? WHERE id = ?', [file, userId]);
  } catch (e) {
    removeFile(file);
    throw e;
  }
  removeFile(old);
  return { avatarUrl: avatarUrl(file) };
}

async function removeAvatar(userId) {
  const [[u]] = await pool.query('SELECT avatar FROM users WHERE id = ?', [userId]);
  await pool.query('UPDATE users SET avatar = NULL WHERE id = ?', [userId]);
  removeFile(u && u.avatar);
  return { avatarUrl: null };
}

module.exports = {
  AVATAR_DIR, AVATAR_FILE_RE, AVATAR_MAX_BYTES, NICKNAME_CHANGE_DAYS, NICK_COLS,
  avatarUrl, sniffImage, nicknameStatus, changeNickname, setAvatar, removeAvatar, removeFile,
};
