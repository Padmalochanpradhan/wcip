-- Demo account registration + trial management.
--
-- Adds:
--   * staff_roster.is_demo      — the "Demo User" flag on the login account
--   * roles 'Demo User'         — role demo logins get (page access: DEMO HOME only)
--   * PAGES 'DEMO HOME', 'DEMO USERS' + ROLE_PAGE_ACCESS rows
--   * demo_settings             — admin-configurable trial days, demo survey, blocked email domains
--   * demo_accounts             — one row per company (unique email_domain), registration → activation → expiry
--   * demo_audit_log            — registration / verification / activation / expiry / admin-change history
--
-- Idempotent: safe to run more than once.

-- MySQL has no ADD COLUMN IF NOT EXISTS, so guard it via information_schema.
SET @has_is_demo := (SELECT COUNT(*) FROM information_schema.columns
                      WHERE table_schema = DATABASE() AND table_name = 'staff_roster' AND column_name = 'is_demo');
SET @sql := IF(@has_is_demo = 0,
  'ALTER TABLE staff_roster ADD COLUMN is_demo TINYINT(1) NOT NULL DEFAULT 0',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

INSERT INTO roles (name)
SELECT 'Demo User' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = 'Demo User');

INSERT INTO PAGES (page_name, status)
SELECT 'DEMO HOME', 0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM PAGES WHERE page_name = 'DEMO HOME');
INSERT INTO PAGES (page_name, status)
SELECT 'DEMO USERS', 0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM PAGES WHERE page_name = 'DEMO USERS');

-- Demo User role → DEMO HOME
INSERT INTO ROLE_PAGE_ACCESS (role_id, page_id, status, added_by)
SELECT r.id, p.id, 0, 0
  FROM roles r JOIN PAGES p ON p.page_name = 'DEMO HOME'
 WHERE r.name = 'Demo User'
   AND NOT EXISTS (SELECT 1 FROM ROLE_PAGE_ACCESS x WHERE x.role_id = r.id AND x.page_id = p.id);

-- Admin role → DEMO USERS
INSERT INTO ROLE_PAGE_ACCESS (role_id, page_id, status, added_by)
SELECT r.id, p.id, 0, 0
  FROM roles r JOIN PAGES p ON p.page_name = 'DEMO USERS'
 WHERE r.name = 'Admin'
   AND NOT EXISTS (SELECT 1 FROM ROLE_PAGE_ACCESS x WHERE x.role_id = r.id AND x.page_id = p.id);

CREATE TABLE IF NOT EXISTS demo_settings (
  setting_key   VARCHAR(64)  NOT NULL PRIMARY KEY,
  setting_value TEXT         NOT NULL,
  updated_by    INT          NULL,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

INSERT IGNORE INTO demo_settings (setting_key, setting_value) VALUES
  ('trial_days',            '30'),
  ('demo_survey_id',        ''),
  ('pending_expiry_hours',  '24'),
  ('blocked_email_domains', '["gmail.com","googlemail.com","yahoo.com","yahoo.co.in","yahoo.co.uk","ymail.com","rocketmail.com","outlook.com","hotmail.com","hotmail.co.uk","live.com","msn.com","rediffmail.com","rediff.com","aol.com","icloud.com","me.com","mac.com","protonmail.com","proton.me","pm.me","zoho.com","zohomail.com","gmx.com","gmx.net","mail.com","yandex.com","yandex.ru","tutanota.com","tuta.io","fastmail.com","hey.com","qq.com","163.com","126.com","sina.com","inbox.com","mailinator.com","guerrillamail.com","10minutemail.com","temp-mail.org","yopmail.com"]');

CREATE TABLE IF NOT EXISTS demo_accounts (
  id               INT              NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_name        VARCHAR(100)     NOT NULL,
  phone            VARCHAR(30)      NOT NULL,
  email            VARCHAR(150)     NOT NULL,
  email_domain     VARCHAR(150)     NOT NULL,
  company_name     VARCHAR(200)     NOT NULL,
  company_address  VARCHAR(500)     NOT NULL,
  password_hash    VARCHAR(255)     NULL COMMENT 'scrypt hash held only until activation, then moved to staff_roster and cleared',
  email_verified   TINYINT(1)       NOT NULL DEFAULT 0,
  status           ENUM('pending','active','disabled','expired') NOT NULL DEFAULT 'pending',
  staff_roster_id  INT              NULL,
  demo_survey_id   BIGINT UNSIGNED  NULL,
  registered_at    DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verified_at      DATETIME         NULL,
  activated_at     DATETIME         NULL,
  trial_start      DATETIME         NULL,
  trial_expires_at DATETIME         NULL,
  updated_at       DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_demo_accounts_domain (email_domain),
  UNIQUE KEY uq_demo_accounts_email  (email),
  KEY idx_demo_accounts_staff (staff_roster_id),
  KEY idx_demo_accounts_status (status)
);

CREATE TABLE IF NOT EXISTS demo_audit_log (
  id               BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT PRIMARY KEY,
  demo_account_id  INT              NULL,
  email            VARCHAR(150)     NULL,
  action           VARCHAR(50)      NOT NULL,
  details          VARCHAR(1000)    NULL,
  actor_type       ENUM('user','admin','system') NOT NULL DEFAULT 'user',
  actor_id         INT              NULL,
  ip_address       VARCHAR(64)      NULL,
  created_at       DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_demo_audit_account (demo_account_id, created_at)
);
