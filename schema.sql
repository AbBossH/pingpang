-- Concurrent container cold starts apply this migration one at a time.
SELECT pg_advisory_xact_lock(821616);

CREATE TABLE IF NOT EXISTS players (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text UNIQUE NOT NULL,
  nickname text NOT NULL,
  password_hash text NOT NULL,
  admin boolean NOT NULL DEFAULT false,
  rating integer NOT NULL DEFAULT 1500
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  player_id integer NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text NOT NULL,
  venue text NOT NULL,
  starts_at timestamptz NOT NULL,
  deadline timestamptz NOT NULL CHECK (deadline <= starts_at),
  capacity integer NOT NULL CHECK (capacity >= 2)
);
CREATE TABLE IF NOT EXISTS registrations (
  event_id integer REFERENCES events(id),
  player_id integer REFERENCES players(id),
  PRIMARY KEY (event_id, player_id)
);
CREATE SEQUENCE IF NOT EXISTS confirmation_order;
CREATE TABLE IF NOT EXISTS matches (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id integer REFERENCES events(id),
  a integer NOT NULL REFERENCES players(id),
  b integer NOT NULL REFERENCES players(id),
  starts_at timestamptz NOT NULL,
  venue text NOT NULL,
  status text NOT NULL CHECK (status IN ('invited','scheduled','reported','disputed','confirmed','void')),
  games jsonb,
  reporter integer REFERENCES players(id),
  dispute text,
  confirmed_order bigint UNIQUE,
  CHECK (a <> b),
  CHECK ((confirmed_order IS NOT NULL) = (status = 'confirmed'))
);
CREATE TABLE IF NOT EXISTS rating_ledger (
  match_id integer REFERENCES matches(id),
  player_id integer REFERENCES players(id),
  before_rating integer NOT NULL,
  after_rating integer NOT NULL,
  PRIMARY KEY (match_id, player_id)
);
CREATE TABLE IF NOT EXISTS corrections (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id integer NOT NULL REFERENCES matches(id),
  admin_id integer NOT NULL REFERENCES players(id),
  old_games jsonb NOT NULL,
  new_games jsonb NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE events ADD COLUMN IF NOT EXISTS division text NOT NULL DEFAULT '公开组';

-- Legacy players complete their application before entering another event.
ALTER TABLE players ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'incomplete'
  CHECK (review_status IN ('incomplete','pending','approved','rejected'));
ALTER TABLE players ALTER COLUMN review_status SET DEFAULT 'pending';
ALTER TABLE players ADD COLUMN IF NOT EXISTS real_name text;
ALTER TABLE players ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE players ADD COLUMN IF NOT EXISTS initial_rating integer NOT NULL DEFAULT 1500
  CHECK (initial_rating IN (600,900,1200,1500,1800));
ALTER TABLE players ADD COLUMN IF NOT EXISTS review_reason text;
ALTER TABLE players ADD COLUMN IF NOT EXISTS reviewed_by integer REFERENCES players(id);
ALTER TABLE players ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

UPDATE players SET review_status='approved' WHERE admin AND review_status='incomplete';
