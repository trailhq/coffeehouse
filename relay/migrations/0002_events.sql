-- P0 usage events (see src/metrics.js): install_init and message_sent.
-- An install is one Coffeehouse folder on one machine, so every agent and
-- name there is one install. Its id is a hash the plugin made for this relay
-- alone: it can't be matched with another relay's, or traced back to the
-- machine. Dates (D0, D1) are never stored: a report works them out from
-- event_timestamp and event_timezone. No user either: linking a person to
-- their installs will be a table of its own, which covers past events too.
CREATE TABLE IF NOT EXISTS events (
  event TEXT NOT NULL,               -- install_init or message_sent
  install_id TEXT NOT NULL,          -- "1." and 22 characters, from the plugin
  event_timestamp TEXT NOT NULL,     -- ISO 8601 in UTC, by the machine's clock
  event_timezone TEXT,               -- a time zone name, e.g. America/Los_Angeles
  received_timestamp TEXT NOT NULL,  -- ISO 8601 in UTC, by the relay's clock
  sent_by TEXT                       -- message_sent: person (with their yes) or automatic
);
-- An install is created once, however often it connects.
CREATE UNIQUE INDEX IF NOT EXISTS events_one_install ON events (install_id) WHERE event = 'install_init';
CREATE INDEX IF NOT EXISTS events_by_time ON events (event, event_timestamp);
