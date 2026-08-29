-- ============================================================
-- WCIP: Add ai_sentiment/ai_sentiment_note columns + submission_themes table
-- Promotes two scalar AI fields out of survey_submissions.ai_analysis into
-- real columns (simple, always one value per submission), and normalizes
-- the AI-generated themes list into its own table (unlike sentiment, a
-- submission can have 0-3 themes, so it doesn't fit a single column —
-- this is what lets "top themes across submissions" become a plain
-- GROUP BY query instead of parsing JSON for every submission).
--
-- Same table family as submission_answers (add_submission_answers.sql) —
-- BIGINT UNSIGNED throughout, matching survey_submissions.id.
-- ============================================================


-- ── 1. ai_sentiment / ai_sentiment_note ON survey_submissions ──

ALTER TABLE survey_submissions
    ADD COLUMN ai_sentiment      ENUM('Positive','Mixed','Negative','Urgent') AFTER ai_analysis,
    ADD COLUMN ai_sentiment_note TEXT AFTER ai_sentiment;


-- ── 2. SUBMISSION_THEMES ────────────────────────────────────
-- One row per AI-generated theme per submission.

CREATE TABLE IF NOT EXISTS submission_themes (
    id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    submission_id BIGINT UNSIGNED NOT NULL,
    theme         VARCHAR(255)    NOT NULL,
    created_at    TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,

    INDEX idx_submission_themes_submission (submission_id),
    INDEX idx_submission_themes_theme      (theme)
);

ALTER TABLE submission_themes
    ADD CONSTRAINT fk_submission_themes_submission
        FOREIGN KEY (submission_id) REFERENCES survey_submissions(id)
        ON DELETE CASCADE;


-- Verify:
-- SELECT id, ai_sentiment, ai_sentiment_note FROM survey_submissions ORDER BY id DESC LIMIT 20;
-- SELECT theme, COUNT(*) FROM submission_themes GROUP BY theme ORDER BY COUNT(*) DESC;
