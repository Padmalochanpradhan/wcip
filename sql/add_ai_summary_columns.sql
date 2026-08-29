-- ============================================================
-- WCIP: Add ai_summary/ai_summary_original columns to survey_submissions
-- Same pattern as ai_sentiment/ai_sentiment_note (add_ai_sentiment_and_themes.sql):
-- promotes two scalar AI fields out of ai_analysis JSON into real columns.
-- ai_summary is the current/edited summary shown everywhere in the UI.
-- ai_summary_original is the untouched AI-generated text, populated only
-- when a staffer actually edited the summary before final submit.
-- ============================================================

ALTER TABLE survey_submissions
    ADD COLUMN ai_summary          TEXT AFTER ai_sentiment_note,
    ADD COLUMN ai_summary_original TEXT AFTER ai_summary;


-- Verify:
-- SELECT id, ai_summary, ai_summary_original FROM survey_submissions ORDER BY id DESC LIMIT 20;
