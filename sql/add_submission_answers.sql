-- ============================================================
-- WCIP: Add submission_answers table
-- Stores each user's raw, immutable question/answer pairs — separate
-- from survey_submissions.ai_analysis, which holds Claude's derived
-- summary/scores/themes and can be regenerated later without touching
-- the original answers below.
--
-- ASSUMPTIONS — verify against the live schema before running:
--   - question_id references a "questions_bank" table (id BIGINT UNSIGNED).
--     If the bank table has a different name or id type, fix below.
--   - question_option_id references a "question_options" table
--     (id BIGINT UNSIGNED). Same caveat.
--   - survey_submissions.id is confirmed BIGINT UNSIGNED (bigint UN AI PK),
--     so submission_id here matches that. The ER diagram shows bigint for
--     every table in this family (surveys, survey_sections,
--     survey_question_map, questions_bank, question_options,
--     survey_submissions) — this file follows that convention throughout,
--     NOT the INT convention used by wards/clients/locations
--     (see add_clients_locations.sql, a different table family).
-- ============================================================


-- ── 1. SUBMISSION_ANSWERS ──────────────────────────────────
-- One row per question answered. question_label/question_type are a
-- snapshot taken at submission time, so historical answers stay
-- readable even if the bank question is later renamed or removed.
-- answer_text holds free-text/number/date/boolean/rating values;
-- chip and dropdown selections go in submission_answer_options instead
-- (answer_text stays NULL for those question types).

CREATE TABLE IF NOT EXISTS submission_answers (
    id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    submission_id  BIGINT UNSIGNED NOT NULL,
    question_id    BIGINT UNSIGNED NOT NULL,
    question_label VARCHAR(255)    NOT NULL,
    question_type  VARCHAR(30)     NOT NULL,
    answer_text    TEXT,
    created_at     TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,

    INDEX idx_submission_answers_submission (submission_id),
    INDEX idx_submission_answers_question   (question_id)
);


-- ── 2. SUBMISSION_ANSWER_OPTIONS ───────────────────────────
-- Child rows for single_chip/multi_chip/dropdown answers — one row per
-- selected option, so single-select questions get exactly one row and
-- multi-select questions get one row per chip picked. option_label is
-- likewise a snapshot for historical fidelity.

CREATE TABLE IF NOT EXISTS submission_answer_options (
    id                    BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    submission_answer_id  BIGINT UNSIGNED NOT NULL,
    question_option_id    BIGINT UNSIGNED NOT NULL,
    option_label          VARCHAR(255)    NOT NULL,

    INDEX idx_submission_answer_options_answer (submission_answer_id)
);


-- ── 3. FOREIGN KEYS ─────────────────────────────────────────

ALTER TABLE submission_answers
    ADD CONSTRAINT fk_submission_answers_submission
        FOREIGN KEY (submission_id) REFERENCES survey_submissions(id)
        ON DELETE CASCADE,
    ADD CONSTRAINT fk_submission_answers_question
        FOREIGN KEY (question_id) REFERENCES questions_bank(id);

ALTER TABLE submission_answer_options
    ADD CONSTRAINT fk_submission_answer_options_answer
        FOREIGN KEY (submission_answer_id) REFERENCES submission_answers(id)
        ON DELETE CASCADE,
    ADD CONSTRAINT fk_submission_answer_options_option
        FOREIGN KEY (question_option_id) REFERENCES question_options(id);


-- Verify:
-- SELECT * FROM submission_answers ORDER BY id DESC LIMIT 20;
-- SELECT * FROM submission_answer_options ORDER BY id DESC LIMIT 20;
