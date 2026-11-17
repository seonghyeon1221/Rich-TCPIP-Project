'use strict';

/**
 * 도움 요청 상태머신 — 허용되는 전이는 여기 한 곳에만 정의한다 (서버가 모든 전이를 이 표로 검사)
 *
 *   waiting ──수락──▶ accepted ──시작──▶ in_progress ──완료(5단계: QR/NFC)──▶ completed
 *      │                │  ▲                │
 *      │                │  └────포기(도우미)──┤   (포기하면 다시 waiting)
 *      ├─취소────────────┴────────취소────────┴──▶ cancelled
 *      └─시간 초과──▶ expired
 */
const TRANSITIONS = Object.freeze({
  waiting: ['accepted', 'cancelled', 'expired'],
  accepted: ['in_progress', 'waiting', 'cancelled'],
  in_progress: ['completed', 'waiting', 'cancelled'],
  completed: [],
  cancelled: [],
  expired: [],
});

const STATES = Object.keys(TRANSITIONS);
const canTransition = (from, to) => (TRANSITIONS[from] || []).includes(to);

module.exports = { TRANSITIONS, STATES, canTransition };
