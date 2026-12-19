-- Demo accounts: more than one demo survey.
--
-- Adds:
--   * demo_settings 'demo_survey_ids'  — JSON array of survey ids the admin picked (Demo settings).
--   * demo_accounts.demo_survey_ids    — JSON array copied from the setting when the account is
--                                        activated, so each demo user keeps the surveys that were
--                                        configured at their registration.
--
-- demo_settings 'demo_survey_id' and demo_accounts.demo_survey_id stay, holding the first survey
-- of the list, for anything that still reads the single value.
--
-- Run after add_demo_accounts.sql. Idempotent: safe to run more than once.

SET @has_col := (SELECT COUNT(*) FROM information_schema.columns
                  WHERE table_schema = DATABASE() AND table_name = 'demo_accounts' AND column_name = 'demo_survey_ids');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE demo_accounts ADD COLUMN demo_survey_ids TEXT NULL COMMENT ''JSON array of survey ids, copied from demo_settings at activation'' AFTER demo_survey_id',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Setting: start from the current single demo survey.
INSERT IGNORE INTO demo_settings (setting_key, setting_value)
SELECT 'demo_survey_ids',
       CASE WHEN COALESCE(setting_value, '') = '' THEN '[]' ELSE CONCAT('[', setting_value, ']') END
  FROM demo_settings WHERE setting_key = 'demo_survey_id';
INSERT IGNORE INTO demo_settings (setting_key, setting_value) VALUES ('demo_survey_ids', '[]');

-- Existing accounts keep the survey they already have.
UPDATE demo_accounts
   SET demo_survey_ids = CONCAT('[', demo_survey_id, ']')
 WHERE demo_survey_ids IS NULL AND demo_survey_id IS NOT NULL;
