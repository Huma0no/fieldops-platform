-- Day 3 (2026-11-29): Call Intake resumes or discards an unreleased batch. A PDF
-- batch's extracted calls live only in server memory, a manual batch's calls in
-- the database, so the batch records where it came from. Earlier batches are PDF
-- uploads unless they were manual; an unreleased manual batch before this
-- migration is labelled PDF and can still be discarded.
ALTER TABLE pdf_batches ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'pdf'
  CHECK (origin IN ('pdf', 'manual'));
