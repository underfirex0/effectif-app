-- Run this in Supabase → SQL Editor

CREATE TABLE IF NOT EXISTS effectif_jobs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status      text NOT NULL DEFAULT 'pending',  -- pending / running / done / error
  total       int  NOT NULL DEFAULT 0,
  processed   int  NOT NULL DEFAULT 0,
  found       int  NOT NULL DEFAULT 0,
  errors      int  NOT NULL DEFAULT 0,
  created_at  timestamptz DEFAULT now(),
  updated_at  timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS effectif_rows (
  id              bigserial PRIMARY KEY,
  job_id          uuid NOT NULL REFERENCES effectif_jobs(id) ON DELETE CASCADE,
  row_index       int  NOT NULL,
  telecontact_id  text,
  name            text,
  url             text,
  effectif        text DEFAULT NULL   -- filled by VM worker
);

CREATE INDEX IF NOT EXISTS idx_effectif_rows_job    ON effectif_rows(job_id);
CREATE INDEX IF NOT EXISTS idx_effectif_rows_nullef ON effectif_rows(job_id) WHERE effectif IS NULL;

-- Disable RLS (internal tool, no auth needed)
ALTER TABLE effectif_jobs DISABLE ROW LEVEL SECURITY;
ALTER TABLE effectif_rows DISABLE ROW LEVEL SECURITY;
