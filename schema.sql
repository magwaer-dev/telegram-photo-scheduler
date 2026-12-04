CREATE TABLE IF NOT EXISTS progress (
  id INTEGER PRIMARY KEY CHECK(id=1),
  next_message INTEGER NOT NULL,
  last_message INTEGER NOT NULL,
  slot TEXT NOT NULL DEFAULT '',
  sent_in_slot INTEGER NOT NULL DEFAULT 0 CHECK(sent_in_slot BETWEEN 0 AND 2),
  state TEXT NOT NULL DEFAULT 'ready' CHECK(state IN ('ready','sending','uncertain','rejected')),
  last_copy INTEGER
);
CREATE TABLE IF NOT EXISTS binding (id INTEGER PRIMARY KEY CHECK(id=1), source TEXT NOT NULL, chat TEXT NOT NULL, topic INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS extra_photos (
  message INTEGER PRIMARY KEY,
  sent INTEGER NOT NULL DEFAULT 0 CHECK(sent IN (0,1))
);
CREATE INDEX IF NOT EXISTS pending_extra_photos ON extra_photos(message) WHERE sent=0;
-- Confirm the queued photo atomically with the scheduler cursor.
CREATE TRIGGER IF NOT EXISTS confirm_extra_photo AFTER UPDATE OF state ON progress
WHEN OLD.state='sending' AND NEW.state='ready' AND OLD.next_message>OLD.last_message
BEGIN
  UPDATE extra_photos SET sent=1 WHERE message=OLD.next_message;
END;
