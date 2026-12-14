-- Rebuilds the tables kept from events (migrations/0003_state.sql), to fix
-- a mistake in them or fill a column added later: empties them, then stores
-- every event again in its first order, so the triggers run over each once.
-- The events themselves come out as they were. Run against a copy first
-- (D1 keeps a point-in-time history to go back to):
--   npx wrangler d1 execute <database> --remote --file scripts/rebuild-state.sql
CREATE TABLE events_replay AS SELECT rowid AS seq, * FROM events;
DELETE FROM events;
DELETE FROM installs;
DELETE FROM houses;
DELETE FROM rooms;
DELETE FROM house_members;
INSERT INTO events (event, install_id, event_timestamp, event_timezone, received_timestamp, arrived_as, sent_by, agent, from_version, to_version, house_id, house_visibility, room_id, room_visibility)
SELECT event, install_id, event_timestamp, event_timezone, received_timestamp, arrived_as, sent_by, agent, from_version, to_version, house_id, house_visibility, room_id, room_visibility
FROM events_replay ORDER BY seq;
DROP TABLE events_replay;
