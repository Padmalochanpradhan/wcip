-- ============================================================
-- WCIP: Add short_title to surveys
--
-- Admin-facing views (Overview stat cards, Ward Breakdown chips,
-- Submissions filters/list) are dense and don't have room for long
-- survey titles like "Narrative Field Input" or "Environmental Scan".
-- short_title lets an admin set a compact label for those surfaces
-- while the field-facing app (survey dashboard, my submissions,
-- submission detail) keeps showing the full title.
-- ============================================================

ALTER TABLE surveys
  ADD COLUMN short_title VARCHAR(60) NULL AFTER title;
