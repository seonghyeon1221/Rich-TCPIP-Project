-- =====================================================================
-- 리치(Rich) DB 스키마 v1  |  MySQL 8.0.16+  |  InnoDB, utf8mb4
-- 주의: `groups` 는 MySQL 8.0.2+ 예약어이므로 테이블명을 local_groups 로 사용
-- =====================================================================
CREATE DATABASE IF NOT EXISTS `rich_db`
  DEFAULT CHARACTER SET utf8mb4 DEFAULT COLLATE utf8mb4_0900_ai_ci;
USE `rich_db`;

-- ---------- 멤버십 등급 ----------
CREATE TABLE IF NOT EXISTS membership_tiers (
  code                VARCHAR(20)  NOT NULL,
  name                VARCHAR(30)  NOT NULL,
  min_help_count      INT UNSIGNED NOT NULL DEFAULT 0,
  daily_request_limit INT UNSIGNED NOT NULL,
  PRIMARY KEY (code)
) ENGINE=InnoDB;

-- ---------- 앱 설정값 (일일 제한 등 운영 중 변경 가능) ----------
CREATE TABLE IF NOT EXISTS app_settings (
  setting_key   VARCHAR(50)  NOT NULL,
  setting_value VARCHAR(255) NOT NULL,
  description   VARCHAR(255) NULL,
  PRIMARY KEY (setting_key)
) ENGINE=InnoDB;

-- ---------- 사용자 ----------
CREATE TABLE IF NOT EXISTS users (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  nickname          VARCHAR(30)  NOT NULL,
  real_name         VARCHAR(50)  NOT NULL,
  gender            ENUM('M','F') NOT NULL COMMENT '최초 본인인증으로 확정, 이후 변경 불가(트리거로 보호)',
  identity_hash     CHAR(64)     NOT NULL COMMENT '본인인증 고유값(CI) 해시 - 1인 1계정',
  verified_at       DATETIME     NOT NULL,
  tier_code         VARCHAR(20)  NOT NULL DEFAULT 'bronze',
  premium_until     DATETIME     NULL COMMENT 'NULL 또는 과거면 무료 회원',
  emoji             VARCHAR(16)  NULL COMMENT '프리미엄 전용 이름 옆 이모티콘',
  total_help_count  INT UNSIGNED NOT NULL DEFAULT 0,
  trust_score       INT          NOT NULL DEFAULT 100,
  status            ENUM('active','suspended','banned') NOT NULL DEFAULT 'active',
  suspended_until   DATETIME     NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_nickname (nickname),
  UNIQUE KEY uq_users_identity (identity_hash),
  KEY idx_users_tier (tier_code),
  CONSTRAINT fk_users_tier FOREIGN KEY (tier_code) REFERENCES membership_tiers (code),
  CONSTRAINT chk_users_trust CHECK (trust_score BETWEEN 0 AND 200)
) ENGINE=InnoDB;

-- 성별 변경 차단: UPDATE 시 gender 는 항상 기존 값 유지 (단일문 트리거, DELIMITER 불필요)
DROP TRIGGER IF EXISTS trg_users_gender_immutable;
CREATE TRIGGER trg_users_gender_immutable BEFORE UPDATE ON users
  FOR EACH ROW SET NEW.gender = OLD.gender;

-- ---------- 로컬 그룹 (같은 공유기 = 같은 그룹) ----------
CREATE TABLE IF NOT EXISTS local_groups (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name          VARCHAR(50)  NOT NULL,
  gateway_bssid VARCHAR(17)  NOT NULL COMMENT '공유기 MAC (AA:BB:CC:DD:EE:FF)',
  subnet_cidr   VARCHAR(18)  NOT NULL COMMENT '예: 192.168.0.0/24',
  network_hash  CHAR(64)     NOT NULL COMMENT 'SHA-256(bssid|subnet) - 그룹 식별키',
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_group_network (network_hash),
  CONSTRAINT fk_group_creator FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS group_members (
  group_id  BIGINT UNSIGNED NOT NULL,
  user_id   BIGINT UNSIGNED NOT NULL,
  joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  alias     VARCHAR(30) NULL COMMENT '이 사용자만 보는 내가 정한 그룹 이름 (다른 멤버에게는 절대 노출 안 됨)',
  PRIMARY KEY (group_id, user_id),
  KEY idx_gm_user (user_id),
  CONSTRAINT fk_gm_group FOREIGN KEY (group_id) REFERENCES local_groups (id) ON DELETE CASCADE,
  CONSTRAINT fk_gm_user  FOREIGN KEY (user_id)  REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------- 기기 / 자동 로그인 ----------
CREATE TABLE IF NOT EXISTS devices (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id            BIGINT UNSIGNED NOT NULL,
  device_uuid        VARCHAR(64)  NOT NULL,
  refresh_token_hash CHAR(64)     NULL,
  last_network_hash  CHAR(64)     NULL,
  last_seen_at       DATETIME     NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_device_user (user_id, device_uuid),
  CONSTRAINT fk_device_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------- 카테고리 ----------
CREATE TABLE IF NOT EXISTS categories (
  id              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code            VARCHAR(30)  NOT NULL,
  name            VARCHAR(30)  NOT NULL,
  required_gender ENUM('M','F') NULL COMMENT 'NULL=전체 공개, 값이 있으면 그 성별에게만 노출(히든)',
  sort_order      INT          NOT NULL DEFAULT 0,
  is_active       TINYINT(1)   NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_category_code (code)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_category_settings (
  user_id     BIGINT UNSIGNED NOT NULL,
  category_id INT UNSIGNED    NOT NULL,
  notify      TINYINT(1)      NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, category_id),
  CONSTRAINT fk_ucs_user     FOREIGN KEY (user_id)     REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_ucs_category FOREIGN KEY (category_id) REFERENCES categories (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------- 도움 요청 ----------
CREATE TABLE IF NOT EXISTS help_requests (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  group_id        BIGINT UNSIGNED NOT NULL,
  requester_id    BIGINT UNSIGNED NOT NULL,
  helper_id       BIGINT UNSIGNED NULL,
  category_id     INT UNSIGNED    NOT NULL,
  title           VARCHAR(100)    NOT NULL,
  description     TEXT            NULL,
  latitude        DECIMAL(9,6)    NULL,
  longitude       DECIMAL(9,6)    NULL,
  reward_points   INT UNSIGNED    NOT NULL DEFAULT 100,
  status          ENUM('waiting','accepted','in_progress','completed','cancelled','expired')
                  NOT NULL DEFAULT 'waiting',
  accepted_at     DATETIME NULL,
  min_complete_at DATETIME NULL COMMENT '이 시각 이전에는 완료 불가(거리 기반 최소시간)',
  completed_at    DATETIME NULL,
  expires_at      DATETIME NOT NULL,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_req_group_status (group_id, status, created_at),
  KEY idx_req_category (category_id, status),
  KEY idx_req_requester (requester_id, created_at),
  KEY idx_req_helper (helper_id, status),
  CONSTRAINT fk_req_group     FOREIGN KEY (group_id)     REFERENCES local_groups (id) ON DELETE CASCADE,
  CONSTRAINT fk_req_requester FOREIGN KEY (requester_id) REFERENCES users (id),
  CONSTRAINT fk_req_helper    FOREIGN KEY (helper_id)    REFERENCES users (id),
  CONSTRAINT fk_req_category  FOREIGN KEY (category_id)  REFERENCES categories (id),
  CONSTRAINT chk_req_not_self CHECK (helper_id IS NULL OR helper_id <> requester_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS help_logs (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  request_id  BIGINT UNSIGNED NOT NULL,
  actor_id    BIGINT UNSIGNED NULL,
  from_status VARCHAR(20) NULL,
  to_status   VARCHAR(20) NOT NULL,
  note        VARCHAR(255) NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_log_request (request_id, created_at),
  CONSTRAINT fk_log_request FOREIGN KEY (request_id) REFERENCES help_requests (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------- 완료용 1회용 QR/NFC 토큰 ----------
CREATE TABLE IF NOT EXISTS qr_tokens (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  request_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL COMMENT '토큰 원문은 저장하지 않고 SHA-256 해시만 저장',
  expires_at DATETIME NOT NULL,
  used_at    DATETIME NULL COMMENT 'NOT NULL 이면 사용 완료(재사용 불가)',
  requester_lat DECIMAL(9,6) NULL COMMENT '토큰 발급 시 요청자 GPS (완료 시 도우미와 근접 검증)',
  requester_lng DECIMAL(9,6) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_qr_hash (token_hash),
  KEY idx_qr_request (request_id),
  CONSTRAINT fk_qr_request FOREIGN KEY (request_id) REFERENCES help_requests (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------- 포인트 원장 / 환전 / 광고 ----------
CREATE TABLE IF NOT EXISTS point_ledger (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id        BIGINT UNSIGNED NOT NULL,
  delta          INT NOT NULL COMMENT '적립(+) / 차감(-)',
  reason         ENUM('help_reward','ad_bonus','exchange','adjust') NOT NULL,
  ref_request_id BIGINT UNSIGNED NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ledger_once (user_id, reason, ref_request_id),
  KEY idx_ledger_user (user_id, created_at),
  CONSTRAINT fk_ledger_user FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS ad_logs (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  placement   ENUM('reward_bonus','exchange_gate','banner') NOT NULL,
  revenue_won DECIMAL(10,2) NOT NULL DEFAULT 0,
  session_id  CHAR(32) NULL COMMENT '광고 시청 세션 id (한 번만 인정)',
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ad_session (session_id),
  KEY idx_ad_user (user_id, created_at),
  CONSTRAINT fk_ad_user FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS exchanges (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED NOT NULL,
  type       ENUM('cash','gifticon') NOT NULL,
  points     INT UNSIGNED NOT NULL,
  ad_log_id  BIGINT UNSIGNED NULL COMMENT '환전 전 시청한 광고',
  status     ENUM('pending','approved','rejected','paid') NOT NULL DEFAULT 'pending',
  amount_won INT UNSIGNED NULL COMMENT '신청 시점의 환산 금액(원)',
  payout_ref VARCHAR(64) NULL COMMENT '기프티콘 코드/송금 번호 (모의)',
  processed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ex_user (user_id, created_at),
  CONSTRAINT fk_ex_user FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_ex_ad   FOREIGN KEY (ad_log_id) REFERENCES ad_logs (id)
) ENGINE=InnoDB;

-- ---------- 신고 / 차단 / 후기 ----------
CREATE TABLE IF NOT EXISTS reports (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  reporter_id    BIGINT UNSIGNED NOT NULL,
  target_user_id BIGINT UNSIGNED NOT NULL,
  request_id     BIGINT UNSIGNED NULL,
  reason         ENUM('prank','abuse','spam','fraud','unsafe','other') NOT NULL,
  detail         VARCHAR(500) NULL,
  status         ENUM('pending','dismissed','actioned') NOT NULL DEFAULT 'pending',
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_report_once (reporter_id, request_id),
  KEY idx_report_target (target_user_id, status),
  CONSTRAINT fk_report_reporter FOREIGN KEY (reporter_id)    REFERENCES users (id),
  CONSTRAINT fk_report_target   FOREIGN KEY (target_user_id) REFERENCES users (id),
  CONSTRAINT fk_report_request  FOREIGN KEY (request_id)     REFERENCES help_requests (id) ON DELETE SET NULL,
  CONSTRAINT chk_report_self CHECK (reporter_id <> target_user_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS blocks (
  blocker_id BIGINT UNSIGNED NOT NULL,
  blocked_id BIGINT UNSIGNED NOT NULL,
  ref        CHAR(24) NULL COMMENT '차단 해제용 무작위 번호 (상대 사용자 id 를 API 에 노출하지 않기 위함)',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (blocker_id, blocked_id),
  UNIQUE KEY uq_block_ref (ref),
  KEY idx_block_blocked (blocked_id),
  CONSTRAINT fk_block_blocker FOREIGN KEY (blocker_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_block_blocked FOREIGN KEY (blocked_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT chk_block_self CHECK (blocker_id <> blocked_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS reviews (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  request_id  BIGINT UNSIGNED NOT NULL,
  reviewer_id BIGINT UNSIGNED NOT NULL,
  reviewee_id BIGINT UNSIGNED NOT NULL,
  rating      TINYINT UNSIGNED NOT NULL,
  comment     VARCHAR(300) NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_review_once (request_id, reviewer_id),
  KEY idx_review_reviewee (reviewee_id),
  CONSTRAINT fk_review_request  FOREIGN KEY (request_id)  REFERENCES help_requests (id) ON DELETE CASCADE,
  CONSTRAINT fk_review_reviewer FOREIGN KEY (reviewer_id) REFERENCES users (id),
  CONSTRAINT fk_review_reviewee FOREIGN KEY (reviewee_id) REFERENCES users (id),
  CONSTRAINT chk_review_rating CHECK (rating BETWEEN 1 AND 5)
) ENGINE=InnoDB;

-- ---------- 알림 (4단계): 접속 중이면 WebSocket 으로 즉시, 오프라인이면 여기서 나중에 확인 ----------
CREATE TABLE IF NOT EXISTS notifications (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  type        VARCHAR(30)  NOT NULL,
  request_id  BIGINT UNSIGNED NULL,
  title       VARCHAR(100) NOT NULL,
  body        VARCHAR(255) NOT NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at     DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_notif_user (user_id, id),
  KEY idx_notif_created (created_at),
  CONSTRAINT fk_notif_user    FOREIGN KEY (user_id)    REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_notif_request FOREIGN KEY (request_id) REFERENCES help_requests (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------- 7단계: 프리미엄 주문 (결제 연동 전에는 모의 결제) ----------
CREATE TABLE IF NOT EXISTS premium_orders (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_no    CHAR(32)        NOT NULL COMMENT '무작위 주문번호 (사용자에게 보이는 값)',
  user_id     BIGINT UNSIGNED NOT NULL,
  plan        VARCHAR(10)     NOT NULL,
  days        INT UNSIGNED    NOT NULL,
  amount_won  INT UNSIGNED    NOT NULL,
  status      ENUM('pending','paid','cancelled') NOT NULL DEFAULT 'pending',
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at     DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_order_no (order_no),
  KEY idx_order_user (user_id, status, created_at),
  CONSTRAINT fk_order_user FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB;

-- ---------- 7단계: 히든(성별 전용) 카테고리를 DB 수준에서도 보장 ----------
-- 앱이 실수해도(또는 직접 SQL 로 넣어도) 성별이 맞지 않는 사람이 성별 전용 요청의 요청자/도우미가 될 수 없다
DROP TRIGGER IF EXISTS trg_req_gender_ins;
CREATE TRIGGER trg_req_gender_ins BEFORE INSERT ON help_requests FOR EACH ROW
BEGIN
  DECLARE need CHAR(1);
  SELECT required_gender INTO need FROM categories WHERE id = NEW.category_id;
  IF need IS NOT NULL AND need <> (SELECT gender FROM users WHERE id = NEW.requester_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'category gender mismatch (requester)';
  END IF;
  IF need IS NOT NULL AND NEW.helper_id IS NOT NULL AND need <> (SELECT gender FROM users WHERE id = NEW.helper_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'category gender mismatch (helper)';
  END IF;
END;

DROP TRIGGER IF EXISTS trg_req_gender_upd;
CREATE TRIGGER trg_req_gender_upd BEFORE UPDATE ON help_requests FOR EACH ROW
BEGIN
  DECLARE need CHAR(1);
  IF NEW.category_id <> OLD.category_id OR NEW.requester_id <> OLD.requester_id OR NOT (NEW.helper_id <=> OLD.helper_id) THEN
    SELECT required_gender INTO need FROM categories WHERE id = NEW.category_id;
    IF need IS NOT NULL AND need <> (SELECT gender FROM users WHERE id = NEW.requester_id) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'category gender mismatch (requester)';
    END IF;
    IF need IS NOT NULL AND NEW.helper_id IS NOT NULL AND need <> (SELECT gender FROM users WHERE id = NEW.helper_id) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'category gender mismatch (helper)';
    END IF;
  END IF;
END;

-- 카테고리별 알림 설정도 마찬가지: 남성은 성별 전용 카테고리의 설정 행 자체를 만들 수 없다 (행이 있다는 것이 곧 단서)
DROP TRIGGER IF EXISTS trg_ucs_gender_ins;
CREATE TRIGGER trg_ucs_gender_ins BEFORE INSERT ON user_category_settings FOR EACH ROW
BEGIN
  DECLARE need CHAR(1);
  SELECT required_gender INTO need FROM categories WHERE id = NEW.category_id;
  IF need IS NOT NULL AND need <> (SELECT gender FROM users WHERE id = NEW.user_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'category gender mismatch (settings)';
  END IF;
END;

DROP TRIGGER IF EXISTS trg_ucs_gender_upd;
CREATE TRIGGER trg_ucs_gender_upd BEFORE UPDATE ON user_category_settings FOR EACH ROW
BEGIN
  DECLARE need CHAR(1);
  SELECT required_gender INTO need FROM categories WHERE id = NEW.category_id;
  IF need IS NOT NULL AND need <> (SELECT gender FROM users WHERE id = NEW.user_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'category gender mismatch (settings)';
  END IF;
END;
