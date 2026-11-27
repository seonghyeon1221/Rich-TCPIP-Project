'use strict';
/**
 * 15단계: 도우미 성공률(스탯), 업적 배지, 실시간 현황판, 그룹 랭킹.
 *
 * 개인정보 원칙
 *  - 성공률/배지는 "내 활동 기록"에서 계산한 숫자뿐이다 (위치/채팅/실명 없음).
 *  - 다른 사람의 성공률은 "내 요청을 수락한 도우미"에게만 보인다 (수락 확인 전에 믿을 만한 사람인지 보라고).
 *  - 현황판/랭킹은 같은 그룹 사람에게만 보이고, 요청 가시성 규칙(VISIBLE_FROM: 성별 제한 카테고리, 차단)을 그대로 쓴다.
 *  - 랭킹은 닉네임 + 횟수만. "랭킹에서 숨기기"를 켜면 다른 사람에게는 보이지 않는다 (내 순위는 나에게만).
 */
const { pool } = require('../db');
const { iso } = require('../utils/time');
const { VISIBLE_FROM, visibleParams } = require('./requests');
const feedback = require('./feedback');

// ---------------------------------------------------------------- 도우미 성공률

/**
 * 성공률 = 완료 ÷ (완료 + 못 함). 진행 중인 건(수락했고 아직 끝나지 않음)은 분모에서 뺀다.
 *  - 수락 기록: help_logs 에서 내가 수락(to_status = accepted)한 요청
 *  - 완료: 그 요청이 completed 이고 도우미가 나
 *  - 못 함: 완료되지 않고 끝난 것 (내가 포기, 요청자가 거절, 취소, 마감)
 */
async function getHelperStats(userId) {
  const [rows] = await pool.query(
    `SELECT r.id, r.status, r.helper_id, r.created_at, r.accepted_at, r.completed_at
       FROM help_requests r
      WHERE r.id IN (SELECT DISTINCT request_id FROM help_logs WHERE actor_id = ? AND to_status = 'accepted')
      ORDER BY r.id DESC`,
    [userId]
  );
  let hits = 0;
  let misses = 0;
  let pending = 0;
  let acceptSecSum = 0;
  let acceptSecN = 0;
  let doneMinSum = 0;
  let doneMinN = 0;
  let weekHits = 0;
  const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
  const recent = []; // 최근 결과 (H = 완료, M = 놓침), 최신이 앞
  for (const r of rows) {
    const mine = r.helper_id !== null && Number(r.helper_id) === userId;
    if (r.status === 'completed' && mine) {
      hits += 1;
      if (r.accepted_at && r.created_at) {
        acceptSecSum += Math.max(0, (new Date(r.accepted_at) - new Date(r.created_at)) / 1000);
        acceptSecN += 1;
      }
      if (r.accepted_at && r.completed_at) {
        doneMinSum += Math.max(0, (new Date(r.completed_at) - new Date(r.accepted_at)) / 60000);
        doneMinN += 1;
      }
      if (r.completed_at && new Date(r.completed_at).getTime() >= weekAgo) weekHits += 1;
      if (recent.length < 10) recent.push('H');
    } else if ((r.status === 'accepted' || r.status === 'in_progress') && mine) {
      pending += 1;
    } else {
      misses += 1;
      if (recent.length < 10) recent.push('M');
    }
  }
  const attempts = hits + misses;
  const [[pts]] = await pool.query(
    "SELECT COALESCE(SUM(delta), 0) AS earned FROM point_ledger WHERE user_id = ? AND reason = 'help_reward'",
    [userId]
  );
  return {
    attempts, // 수락한 건수 (진행 중 제외)
    hits, // 완료
    misses,
    pending,
    average: attempts > 0 ? Math.round((hits / attempts) * 1000) / 1000 : null, // 성공률 0 ~ 1 (앱에서 % 로 표시)
    avgAcceptSec: acceptSecN > 0 ? Math.round(acceptSecSum / acceptSecN) : null,
    avgDoneMin: doneMinN > 0 ? Math.round(doneMinSum / doneMinN) : null,
    weekHits,
    pointsEarned: Number(pts.earned),
    recent,
    rating: await feedback.ratingOf(userId), // 받은 평균 별점 (도와주고 + 도움 받고 받은 것 모두) { average: 4.8 | null, count }
  };
}

/** 다른 사람(수락한 도우미)에게 보여 주는 요약 — 평균 시간 등 세부는 빼고 숫자 몇 개만 */
function publicStats(s) {
  return { attempts: s.attempts, hits: s.hits, average: s.average, avgAcceptSec: s.avgAcceptSec, recent: s.recent.slice(0, 5), rating: s.rating };
}

// ---------------------------------------------------------------- 업적 배지

// 규칙은 전부 여기 한 곳. 배지는 저장하지 않고 기록에서 매번 계산한다 (규칙을 바꿔도 DB 정리가 필요 없다).
const BADGE_DEFS = [
  { code: 'first_help', name: '첫 도움', desc: '첫 도움을 완료했어요', icon: 'star', target: 1, value: (c) => c.hits },
  { code: 'help_10', name: '든든한 도우미', desc: '도움을 10번 완료했어요', icon: 'handshake', target: 10, value: (c) => c.hits },
  { code: 'help_50', name: '그룹의 영웅', desc: '도움을 50번 완료했어요', icon: 'trophy', target: 50, value: (c) => c.hits },
  { code: 'fast_responder', name: '번개 도우미', desc: '완료 3번 이상, 평균 5분 안에 수락해요', icon: 'bolt', target: 3, value: (c) => (c.avgAcceptSec !== null && c.avgAcceptSec <= 300 ? c.hits : 0) },
  { code: 'perfect_average', name: '100% 달성', desc: '수락 5건 이상, 성공률 100%', icon: 'target', target: 5, value: (c) => (c.average === 1 ? c.attempts : 0) },
  { code: 'night_owl', name: '올빼미', desc: '밤 10시~새벽 5시에 3번 도왔어요', icon: 'moon', target: 3, value: (c) => c.nightHits },
  { code: 'top_rated', name: '별점 만점', desc: '후기 5개 이상, 평균 별점 4.5 이상', icon: 'heart', target: 5, value: (c) => (c.rating && c.rating.average !== null && c.rating.average >= 4.5 ? c.rating.count : 0) },
  { code: 'regular', name: '꾸준함', desc: '서로 다른 3일에 도움을 완료했어요', icon: 'calendar', target: 3, value: (c) => c.days },
];

async function getBadges(userId, stats) {
  const [[x]] = await pool.query(
    `SELECT COUNT(DISTINCT DATE(completed_at)) AS days,
            COALESCE(SUM(HOUR(completed_at) >= 22 OR HOUR(completed_at) < 5), 0) AS night_hits
       FROM help_requests WHERE helper_id = ? AND status = 'completed' AND completed_at IS NOT NULL`,
    [userId]
  );
  const ctx = { ...stats, days: Number(x.days), nightHits: Number(x.night_hits) };
  return BADGE_DEFS.map((b) => {
    const v = Math.min(b.value(ctx), b.target);
    return { code: b.code, name: b.name, desc: b.desc, icon: b.icon, earned: v >= b.target, progress: v, target: b.target };
  });
}

async function getMyStats(userId) {
  const stats = await getHelperStats(userId);
  return { stats, badges: await getBadges(userId, stats) };
}

// ---------------------------------------------------------------- 실시간 현황판

const STATUS_RANK = { in_progress: 0, accepted: 1, waiting: 2, completed: 3 };

/**
 * 우리 그룹의 오늘 상황. 대기 / 진행 / 오늘 완료만 보여 준다.
 *  - 제목과 요청자 닉네임은 "누구나 보는 대기 요청" 이거나 "내가 참여한 요청" 일 때만 (진행/완료된 남의 요청은 카테고리만)
 *  - 정확한 위치는 아예 주지 않는다
 */
async function getBoard(ctx) {
  const [rows] = await pool.query(
    `SELECT r.id, r.title, r.status, r.reward_points, r.requester_id, r.helper_id, r.created_at, r.accepted_at, r.completed_at, r.expires_at,
            c.code AS category_code, c.name AS category_name, rq.nickname AS rq_nickname,
            IF(rq.premium_until IS NOT NULL AND rq.premium_until > NOW(), rq.emoji, NULL) AS rq_emoji
       ${VISIBLE_FROM}
        AND (
              (r.status = 'waiting' AND r.expires_at > NOW()
                 AND NOT (rq.status = 'banned' OR (rq.status = 'suspended' AND (rq.suspended_until IS NULL OR rq.suspended_until > NOW()))))
           OR r.status IN ('accepted', 'in_progress')
           OR (r.status = 'completed' AND r.completed_at >= CURDATE())
        )
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT 200`,
    visibleParams(ctx)
  );

  const [[todayRow]] = await pool.query(
    `SELECT COUNT(*) AS n ${VISIBLE_FROM} AND r.created_at >= CURDATE() AND r.status <> 'cancelled'`,
    visibleParams(ctx)
  );
  const [[members]] = await pool.query('SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?', [ctx.groupId]);

  let waiting = 0;
  let active = 0;
  let doneToday = 0;
  let acceptSecSum = 0;
  let acceptSecN = 0;
  for (const r of rows) {
    if (r.status === 'waiting') waiting += 1;
    else if (r.status === 'completed') doneToday += 1;
    else active += 1;
    if (r.accepted_at && r.created_at && (r.status === 'completed' || r.status === 'accepted' || r.status === 'in_progress')) {
      acceptSecSum += Math.max(0, (new Date(r.accepted_at) - new Date(r.created_at)) / 1000);
      acceptSecN += 1;
    }
  }

  const items = rows
    .map((r) => {
      const isRequester = Number(r.requester_id) === ctx.userId;
      const isHelper = r.helper_id !== null && Number(r.helper_id) === ctx.userId;
      const open = r.status === 'waiting';
      const reveal = open || isRequester || isHelper;
      return {
        id: Number(r.id),
        status: r.status,
        category: { code: r.category_code, name: r.category_name },
        rewardPoints: Number(r.reward_points),
        createdAt: iso(r.created_at),
        expiresAt: iso(r.expires_at),
        completedAt: iso(r.completed_at),
        title: reveal ? r.title : null,
        requesterNickname: reveal ? r.rq_nickname : null,
        requesterEmoji: reveal ? r.rq_emoji || null : null, // 프리미엄 이모티콘 (닉네임이 보일 때만)
        isMine: isRequester,
        isHelping: isHelper,
      };
    })
    .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, 40);

  return {
    summary: {
      waiting,
      active,
      doneToday,
      createdToday: Number(todayRow.n),
      avgAcceptMin: acceptSecN > 0 ? Math.round(acceptSecSum / acceptSecN / 60) : null,
      members: Number(members.n),
    },
    items,
    updatedAt: iso(new Date()),
  };
}

// ---------------------------------------------------------------- 그룹 랭킹

const PERIODS = {
  week: 'r.completed_at >= DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY)', // 이번 주 (월요일부터)
  month: "r.completed_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')",
  all: '1 = 1',
};

/**
 * 이 그룹에서 기간 안에 도움을 많이 완료한 순서. 동점은 같은 순위.
 * 내가 볼 수 있는 카테고리의 완료 건만 센다 (성별 제한 카테고리 존재/횟수가 새지 않게).
 * 차단 관계인 사람, 정지/영구정지 계정, "랭킹에서 숨기기"를 켠 사람은 목록에서 뺀다 (나 자신은 항상 me 에 따로 나온다).
 */
async function getRanking(ctx, period) {
  const periodSql = PERIODS[period];
  const [rows] = await pool.query(
    `SELECT u.id, u.nickname, u.tier_code, u.hide_from_ranking, u.avatar,
            IF(u.premium_until IS NOT NULL AND u.premium_until > NOW(), u.emoji, NULL) AS emoji,
            COUNT(r.id) AS n
       FROM group_members m
       JOIN users u ON u.id = m.user_id AND u.status = 'active'
       JOIN help_requests r ON r.helper_id = u.id AND r.group_id = m.group_id AND r.status = 'completed' AND ${periodSql}
       JOIN categories c ON c.id = r.category_id AND (c.required_gender IS NULL OR c.required_gender = ?)
      WHERE m.group_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM blocks b
           WHERE (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))
      GROUP BY u.id, u.nickname, u.tier_code, u.hide_from_ranking, u.avatar, emoji
      ORDER BY n DESC, u.id ASC`,
    [ctx.gender, ctx.groupId, ctx.userId, ctx.userId]
  );

  // 숨기기를 켠 사람은 목록에서 빼고 순위는 남은 사람끼리 다시 매긴다 (숨긴 사람의 존재/횟수가 순위 틈으로 새지 않게).
  // 나 자신이 숨김이면 목록에는 넣지 않고, 내 순위는 "남들 중 나보다 많은 사람 수 + 1" 로 나에게만 알려 준다.
  const [[mine]] = await pool.query('SELECT hide_from_ranking FROM users WHERE id = ?', [ctx.userId]);
  const hidden = Number(mine.hide_from_ranking) === 1;
  const meRow = rows.find((r) => Number(r.id) === ctx.userId);
  const myCount = meRow ? Number(meRow.n) : 0;

  const shown = rows.filter((r) => (Number(r.id) === ctx.userId ? !hidden : Number(r.hide_from_ranking) !== 1));
  const list = [];
  let prevCount = null;
  let prevRank = 0;
  shown.forEach((r, idx) => {
    const n = Number(r.n);
    const rank = n === prevCount ? prevRank : idx + 1;
    prevCount = n;
    prevRank = rank;
    list.push({ rank, nickname: r.nickname, emoji: r.emoji || null, avatarUrl: require('./profile').avatarUrl(r.avatar), tier: r.tier_code, count: n, isMe: Number(r.id) === ctx.userId });
  });

  let myRank = null;
  if (myCount > 0) {
    const inList = list.find((x) => x.isMe);
    myRank = inList ? inList.rank : 1 + shown.filter((r) => Number(r.n) > myCount).length;
  }
  const me = { rank: myRank, count: myCount, hidden };

  return { period, top: list.slice(0, 20), me, participants: list.length };
}

// ---------------------------------------------------------------- 멤버 간략 프로필

/**
 * 같은 그룹 멤버의 간략 프로필 (닉네임을 누르면 보이는 카드). 닉네임은 DB 에서 유일하다.
 *  - 지금 내 그룹의 멤버만 볼 수 있다. 그룹이 다르거나, 탈퇴/정지 계정이거나, 차단 관계(양방향)면 "없는 사람"과 같은 404.
 *  - 보이는 것: 닉네임, 등급 이름, (프리미엄이면) 이모티콘, 도우미 성공률(공개 요약), 받은 평균 별점, 얻은 업적 배지.
 *  - 실명·성별·user id·위치·포인트·후기 본문은 넣지 않는다.
 */
async function getMemberProfile(ctx, nickname) {
  const [rows] = await pool.query(
    `SELECT u.id, u.nickname, t.name AS tier_name, u.avatar,
            (u.premium_until IS NOT NULL AND u.premium_until > NOW()) AS premium,
            IF(u.premium_until IS NOT NULL AND u.premium_until > NOW(), u.emoji, NULL) AS emoji
       FROM users u
       JOIN group_members m ON m.user_id = u.id AND m.group_id = ?
       LEFT JOIN membership_tiers t ON t.code = u.tier_code
      WHERE u.nickname = ? AND u.status = 'active'
        AND NOT EXISTS (
          SELECT 1 FROM blocks b
           WHERE (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))`,
    [ctx.groupId, nickname, ctx.userId, ctx.userId]
  );
  const u = rows[0];
  if (!u) return null;
  const userId = Number(u.id);
  const s = await getHelperStats(userId);
  const badges = (await getBadges(userId, s)).filter((b) => b.earned).map(({ code, name, desc, icon }) => ({ code, name, desc, icon, earned: true }));
  return {
    nickname: u.nickname,
    tier: Number(u.premium) === 1 ? '프리미엄' : u.tier_name || null,
    emoji: u.emoji || null,
    avatarUrl: require('./profile').avatarUrl(u.avatar),
    isMe: userId === ctx.userId,
    stats: publicStats(s),
    badges,
  };
}

module.exports = { getHelperStats, publicStats, getBadges, getMyStats, getBoard, getRanking, getMemberProfile, BADGE_DEFS, PERIODS };
