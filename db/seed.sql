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
  ('ad_bonus_points',          '30',   '보상형 광고 1회 시청 보너스 포인트'),
  ('ad_revenue_won_per_view',  '15',   '광고 1회 시청당 예상 수익(원) — 광고가 포인트 지급 비용을 충당하는지 확인용')
-- 이미 있는 값은 덮어쓰지 않는다 (운영 중 조정한 값 보존, 설명만 갱신)
ON DUPLICATE KEY UPDATE description = VALUES(description);

-- 성별 제한(비공개) 카테고리와 남용 방지 기준값은 .env 에서 읽어 scripts/db-init.js 가 넣는다 (이 파일에는 두지 않음)
-- 학교·회사 안에서 주고받는 가벼운 부탁용 (충전기 빌리기, 자리 잠깐 봐주기 등). 장보기·배달 같은 심부름은 다루지 않는다.
-- carry(짐 옮기기)는 예전 카테고리라 숨김(is_active=0) — 지난 요청 기록이 참조하므로 지우지 않는다.
-- errand 는 코드는 그대로 두고 '잠깐 부탁'으로 바꿨다 (기존 요청·알림 설정이 이어지도록).
INSERT INTO categories (code, name, required_gender, sort_order, is_active) VALUES
  ('lend',   '물건 빌리기', NULL, 1,  1),
  ('errand', '잠깐 부탁',   NULL, 2,  1),
  ('study',  '학업/업무',   NULL, 3,  1),
  ('tech',   'IT/기기',     NULL, 4,  1),
  ('carry',  '짐 옮기기',   NULL, 90, 0),
  ('etc',    '기타',        NULL, 99, 1)
ON DUPLICATE KEY UPDATE name = VALUES(name), required_gender = VALUES(required_gender),
                        sort_order = VALUES(sort_order), is_active = VALUES(is_active);

-- 포인트 상점 상품 (일반 상품명. 공급사 계약 후 실제 상품 코드/이름으로 교체)
-- 이미 있는 상품은 이름/가격/정렬만 갱신하고 active(판매 여부)는 운영 중 값을 보존한다
INSERT INTO shop_products (code, category, name, vendor, description, price_points, face_value_won, valid_days, badge, sort_order) VALUES
  ('cafe-americano',     'cafe',        '아메리카노',               '카페',       '따뜻한 음료 또는 아이스 음료 중 선택할 수 있어요.', 4500,  4500,  90,  'best', 10),
  ('cafe-latte',         'cafe',        '카페라떼',                 '카페',       '우유 변경 시 추가 금액이 생길 수 있어요.',          5000,  5000,  90,  NULL,   11),
  ('cafe-cake-set',      'cafe',        '조각 케이크 + 음료 세트',   '카페',       '케이크 1조각과 아메리카노 1잔 세트예요.',            9900,  9900,  90,  'new',  12),
  ('cvs-3000',           'convenience', '편의점 금액권 3천원',       '편의점',     '금액만큼 자유롭게 쓰고, 남은 금액은 다음에 써요.',   3000,  3000,  180, 'best', 20),
  ('cvs-5000',           'convenience', '편의점 금액권 5천원',       '편의점',     '금액만큼 자유롭게 쓰고, 남은 금액은 다음에 써요.',   5000,  5000,  180, NULL,   21),
  ('cvs-10000',          'convenience', '편의점 금액권 1만원',       '편의점',     '금액만큼 자유롭게 쓰고, 남은 금액은 다음에 써요.',   10000, 10000, 180, NULL,   22),
  ('cvs-banana-milk',    'convenience', '바나나맛 우유',             '편의점',     '가까운 편의점에서 바로 바꿔 마실 수 있어요.',        1700,  1700,  90,  NULL,   23),
  ('bakery-5000',        'bakery',      '베이커리 금액권 5천원',     '베이커리',   '빵, 케이크, 음료 모두 쓸 수 있어요.',                 5000,  5000,  180, NULL,   30),
  ('bakery-donut-set',   'bakery',      '도넛 6개 세트',             '베이커리',   '매장 진열 상품 중 6개를 골라요.',                     8400,  8400,  90,  'new',  31),
  ('dessert-icecream',   'dessert',     '아이스크림 파인트',         '아이스크림', '맛 3가지를 골라 담을 수 있어요.',                     9800,  9800,  90,  'best', 40),
  ('dessert-bingsu',     'dessert',     '1인 빙수',                 '디저트',     '계절 메뉴는 매장 상황에 따라 달라요.',                7900,  7900,  90,  NULL,   41),
  ('food-burger-set',    'food',        '버거 세트',                 '버거',       '버거 + 감자튀김 + 음료 세트예요.',                    7500,  7500,  90,  NULL,   50),
  ('food-chicken-10000', 'food',        '치킨 금액권 1만원',         '치킨',       '배달·포장 모두 쓸 수 있어요. (배달비 별도)',         10000, 10000, 180, NULL,   51),
  ('culture-5000',       'culture',     '문화 상품권 5천원',         '문화',       '온라인 서점, 공연, 게임 등에서 쓸 수 있어요.',        5000,  5000,  365, NULL,   60),
  ('culture-movie',      'culture',     '영화 관람권',               '영화',       '2D 일반 상영 1인 관람권이에요.',                      13000, 13000, 180, NULL,   61)
ON DUPLICATE KEY UPDATE category = VALUES(category), name = VALUES(name), vendor = VALUES(vendor), description = VALUES(description),
                        price_points = VALUES(price_points), face_value_won = VALUES(face_value_won), valid_days = VALUES(valid_days),
                        badge = VALUES(badge), sort_order = VALUES(sort_order);
