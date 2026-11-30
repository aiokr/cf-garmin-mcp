-- Garmin activity purpose (race, training, etc.); existing records remain unknown
-- until their activity summaries are synchronized again.
ALTER TABLE activities ADD COLUMN eventType TEXT;
