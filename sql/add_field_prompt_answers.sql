-- ============================================================
-- WCIP: Add field_prompt_answers table
-- Stores answers to "Today's field prompt" on Field Home.
--
-- This is a DEDICATED table, not a reuse of survey_submissions — on
-- purpose. Prompt answers aren't full survey submissions (no AI analysis,
-- no ward/urgent/trust-signal scoring), and inserting them into
-- survey_submissions would silently skew every dashboard that aggregates
-- over that table today (Ward Breakdown, Staff Activity, Overview stats,
-- CM/Client Brief) with rows that were never real survey activity.
--
-- Multiple answers per user per day are allowed (client confirmed) — no
-- unique constraint on (user_id, date); each submission is its own row.
--
-- Not linked to surveys — prompt_text snapshots the actual prompt shown at
-- answer time, so the row stands on its own regardless of which survey
-- (if any) the prompt originally came from.
--
-- Types match the confirmed live survey_submissions schema: ward_id is
-- BIGINT UNSIGNED, user_id is plain INT (not bigint — verified against the
-- real table, not just the ER-diagram doc).
-- ============================================================

CREATE TABLE IF NOT EXISTS field_prompt_answers (
    id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id       INT             NOT NULL,
    ward_id       BIGINT UNSIGNED NOT NULL,
    location_text VARCHAR(255)    NOT NULL,
    prompt_text   TEXT            NOT NULL,
    answer_text   TEXT            NOT NULL,
    submitted_at  TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at    TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,

    INDEX idx_field_prompt_answers_user (user_id),
    INDEX idx_field_prompt_answers_ward (ward_id)
);

ALTER TABLE field_prompt_answers
    ADD CONSTRAINT fk_field_prompt_answers_user
        FOREIGN KEY (user_id) REFERENCES staff_roster(id),
    ADD CONSTRAINT fk_field_prompt_answers_ward
        FOREIGN KEY (ward_id) REFERENCES wards(id);


-- Verify:
-- SELECT * FROM field_prompt_answers ORDER BY id DESC LIMIT 20;
