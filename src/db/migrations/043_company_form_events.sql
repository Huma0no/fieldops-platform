-- 043: Track external Company Form open & confirmation events per visit/system.
CREATE TABLE IF NOT EXISTS company_form_events (
  id            text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  visit_id      text NOT NULL REFERENCES visits(id),
  system_number integer NOT NULL CHECK (system_number >= 1),
  event_type    text NOT NULL CHECK (event_type IN ('company_form_opened', 'company_form_confirmed')),
  actor_id      text REFERENCES technicians(id),
  app           text NOT NULL CHECK (app IN ('fieldops', 'dispatch')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_company_form_events_visit
  ON company_form_events (visit_id, system_number, created_at DESC);
