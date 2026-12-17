ALTER TABLE hg_events DROP CONSTRAINT hg_events_source_check;
ALTER TABLE hg_events
  ADD CONSTRAINT hg_events_source_check
  CHECK (source IN ('LIVE', 'REPLAY', 'SIMULATED', 'MANUAL'));
