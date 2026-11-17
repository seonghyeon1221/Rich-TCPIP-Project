-- 기본 데이터 (여러 번 실행해도 안전: ON DUPLICATE KEY UPDATE)
USE `rich_db`;

INSERT INTO membership_tiers (code, name, min_help_count, daily_request_limit) VALUES
  ('bronze',   '브론즈',   0,   3),
  ('silver',   '실버',     10,  4),
  ('gold',     '골드',     30,  5),
  ('platinum', '플래티넘', 100, 7)
ON DUPLICATE KEY UPDATE name = VALUES(name), min_help_count = VALUES(min_help_count),
                        daily_request_limit = VALUES(daily_request_limit);

INSERT INTO app_settings (setting_key, setting_value, description) VALUES
  ('walking_speed_kmh',        '4',    '최소 완료 시간 계산용 보행 속도'),
  ('min_complete_buffer_min',  '3',    '최소 완료 시간 여유(분)'),
  ('premium_price_month_won',  '4900', '프리미엄 30일 가격(원)'),
  ('premium_price_year_won',   '49000','프리미엄 365일 가격(원)'),
  ('premium_order_ttl_min',    '30',   '결제 대기 주문 유효시간(분)'),
  ('exchange_min_points',      '1000', '환전 최소 포인트'),
  ('exchange_unit_points',     '100',  '환전은 이 단위(포인트)의 배수로만'),
  ('exchange_ad_window_min',   '15',   '환전 전에 본 광고가 인정되는 시간(분)'),
  ('point_value_won',          '1',    '1포인트의 환산 금액(원)'),
  ('ad_min_watch_seconds',     '5',    '광고 시청 인정 최소 시간(초) — 모의 광고용. 실제 광고 SDK 는 보상형 광고 완료 콜백으로 대체'),
  ('ad_bonus_points',          '10',   '보상형 광고 1회 시청 보너스 포인트'),
  ('ad_revenue_won_per_view',  '15',   '광고 1회 시청당 예상 수익(원) — 광고가 포인트 지급 비용을 충당하는지 확인용')
-- 이미 있는 값은 덮어쓰지 않는다 (운영 중 조정한 값 보존, 설명만 갱신)
ON DUPLICATE KEY UPDATE description = VALUES(description);

-- 성별 제한(비공개) 카테고리와 남용 방지 기준값은 .env 에서 읽어 scripts/db-init.js 가 넣는다 (이 파일에는 두지 않음)
INSERT INTO categories (code, name, required_gender, sort_order) VALUES
  ('errand', '심부름',     NULL, 1),
  ('study',  '학업/과제',  NULL, 2),
  ('carry',  '짐 옮기기',  NULL, 3),
  ('tech',   'IT/기기',    NULL, 4),
  ('lend',   '물건 빌리기', NULL, 5),
  ('etc',    '기타',       NULL, 99)
ON DUPLICATE KEY UPDATE name = VALUES(name), required_gender = VALUES(required_gender),
                        sort_order = VALUES(sort_order);
