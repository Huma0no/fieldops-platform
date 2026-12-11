-- Call location (2026-12-10, PHOTOS-GPS-INTEGRATIONS.md, Call location): the
-- phone captures one location per visit (Start Report or Mark location); photos
-- use it, and the server embeds it in a SCALE/FAN photo uploaded without one.
ALTER TABLE visits
  ADD COLUMN IF NOT EXISTS location_lat double precision,
  ADD COLUMN IF NOT EXISTS location_lon double precision,
  ADD COLUMN IF NOT EXISTS location_captured_at text;
ALTER TABLE visits ADD CONSTRAINT visit_location_complete
  CHECK ((location_lat IS NULL) = (location_lon IS NULL) AND (location_lat IS NULL) = (location_captured_at IS NULL));
