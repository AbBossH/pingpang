-- Concurrent container cold starts apply this migration one at a time.
SELECT pg_advisory_xact_lock(821616);

CREATE TABLE IF NOT EXISTS seasons (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text UNIQUE NOT NULL,
  name text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  best_n integer NOT NULL DEFAULT 8,
  is_active boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS clubs (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text UNIQUE NOT NULL,
  org_type text NOT NULL DEFAULT 'club' CHECK (org_type IN ('venue','club','partner')),
  province text NOT NULL DEFAULT '江苏省',
  city text NOT NULL DEFAULT '徐州市',
  district text NOT NULL DEFAULT '睢宁县',
  address text,
  table_count integer NOT NULL DEFAULT 0,
  team_elo integer NOT NULL DEFAULT 1500,
  base_star integer NOT NULL DEFAULT 1 CHECK (base_star BETWEEN 1 AND 5),
  star_level integer NOT NULL DEFAULT 1 CHECK (star_level BETWEEN 1 AND 5),
  penalty_points integer NOT NULL DEFAULT 0,
  star_deduction integer NOT NULL DEFAULT 0,
  suspended_until timestamptz,
  verified boolean NOT NULL DEFAULT true,
  owner_id integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS players (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text UNIQUE,
  nickname text NOT NULL,
  password_hash text,
  wechat_openid text UNIQUE,
  wechat_unionid text,
  admin boolean NOT NULL DEFAULT false,
  role text NOT NULL DEFAULT 'player' CHECK (role IN ('player','club_admin','city_partner','platform_admin')),
  rating integer NOT NULL DEFAULT 1100,
  rd integer NOT NULL DEFAULT 220,
  peak_rating_12m integer NOT NULL DEFAULT 1100,
  rating_floor integer NOT NULL DEFAULT 400,
  gender text NOT NULL DEFAULT 'M' CHECK (gender IN ('M','F')),
  city text NOT NULL DEFAULT '徐州市',
  club_id integer REFERENCES clubs(id),
  club_bound_at timestamptz,
  last_match_at timestamptz,
  review_status text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('incomplete','pending','approved','rejected')),
  real_name text,
  phone text,
  initial_rating integer NOT NULL DEFAULT 1100,
  review_reason text,
  reviewed_by integer REFERENCES players(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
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
  capacity integer NOT NULL CHECK (capacity >= 2),
  division text NOT NULL DEFAULT '精英公开组 Open',
  tier text NOT NULL DEFAULT 'T1' CHECK (tier IN ('T0','T1','T2','T3','T4','T5')),
  format text NOT NULL DEFAULT 'singles' CHECK (format IN ('singles','team')),
  best_of integer NOT NULL DEFAULT 3 CHECK (best_of IN (3,5)),
  season_id integer REFERENCES seasons(id),
  club_id integer REFERENCES clubs(id),
  city text NOT NULL DEFAULT '徐州市',
  fee_yuan integer NOT NULL DEFAULT 0 CHECK (fee_yuan >= 0),
  insurance_yuan integer NOT NULL DEFAULT 3 CHECK (insurance_yuan >= 0),
  reward_type text NOT NULL DEFAULT 'supplies' CHECK (reward_type IN ('honor','supplies','tickets','sponsored_cash')),
  sponsor_name text,
  cash_pool_yuan integer NOT NULL DEFAULT 0 CHECK (cash_pool_yuan >= 0),
  team_rating_cap integer
);

CREATE TABLE IF NOT EXISTS registrations (
  event_id integer REFERENCES events(id) ON DELETE CASCADE,
  player_id integer REFERENCES players(id) ON DELETE CASCADE,
  club_id integer REFERENCES clubs(id),
  insurance_agreed boolean NOT NULL DEFAULT false,
  waiver_agreed boolean NOT NULL DEFAULT false,
  entry_rating integer NOT NULL DEFAULT 1100,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, player_id)
);

CREATE TABLE IF NOT EXISTS team_matches (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id integer NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  club_a_id integer NOT NULL REFERENCES clubs(id),
  club_b_id integer NOT NULL REFERENCES clubs(id),
  total_rubbers integer NOT NULL DEFAULT 3 CHECK (total_rubbers IN (3,5)),
  club_a_wins integer NOT NULL DEFAULT 0,
  club_b_wins integer NOT NULL DEFAULT 0,
  winner_club_id integer REFERENCES clubs(id),
  club_a_elo_before integer,
  club_a_elo_after integer,
  club_b_elo_before integer,
  club_b_elo_after integer,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','confirmed')),
  confirmed_at timestamptz,
  CHECK (club_a_id <> club_b_id)
);

CREATE SEQUENCE IF NOT EXISTS confirmation_order;

CREATE TABLE IF NOT EXISTS matches (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id integer REFERENCES events(id),
  team_match_id integer REFERENCES team_matches(id) ON DELETE SET NULL,
  rubber_no integer,
  a integer NOT NULL REFERENCES players(id),
  b integer NOT NULL REFERENCES players(id),
  starts_at timestamptz NOT NULL,
  venue text NOT NULL,
  status text NOT NULL CHECK (status IN ('invited','scheduled','reported','disputed','confirmed','void')),
  games jsonb,
  reporter integer REFERENCES players(id),
  dispute text,
  confirmed_order bigint UNIQUE,
  confirmed_at timestamptz,
  CHECK (a <> b),
  CHECK ((confirmed_order IS NOT NULL) = (status = 'confirmed'))
);

CREATE TABLE IF NOT EXISTS rating_ledger (
  match_id integer REFERENCES matches(id) ON DELETE CASCADE,
  player_id integer REFERENCES players(id) ON DELETE CASCADE,
  before_rating integer NOT NULL,
  after_rating integer NOT NULL,
  before_rd integer NOT NULL DEFAULT 220,
  after_rd integer NOT NULL DEFAULT 200,
  qr_weight numeric(5,2) NOT NULL DEFAULT 1.00,
  repeat_factor numeric(5,2) NOT NULL DEFAULT 1.00,
  PRIMARY KEY (match_id, player_id)
);

CREATE TABLE IF NOT EXISTS qp_awards (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  season_id integer NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  event_id integer NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  player_id integer NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  track text NOT NULL,
  placement text NOT NULL CHECK (placement IN ('champion','runner_up','semifinal','quarterfinal','top16','participant')),
  points integer NOT NULL CHECK (points >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, player_id)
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

CREATE TABLE IF NOT EXISTS club_penalties (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  club_id integer NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  admin_id integer NOT NULL REFERENCES players(id),
  reason text NOT NULL,
  penalty_points integer NOT NULL DEFAULT 50,
  star_deduction integer NOT NULL DEFAULT 1,
  suspend_days integer NOT NULL DEFAULT 30,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Backward-compatible migrations for existing V1 installations
ALTER TABLE players DROP CONSTRAINT IF EXISTS players_initial_rating_check;
ALTER TABLE players ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'player';
ALTER TABLE players ADD COLUMN IF NOT EXISTS rd integer NOT NULL DEFAULT 220;
ALTER TABLE players ADD COLUMN IF NOT EXISTS peak_rating_12m integer NOT NULL DEFAULT 1100;
ALTER TABLE players ADD COLUMN IF NOT EXISTS rating_floor integer NOT NULL DEFAULT 400;
ALTER TABLE players ADD COLUMN IF NOT EXISTS gender text NOT NULL DEFAULT 'M';
ALTER TABLE players ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT '徐州市';
ALTER TABLE players ADD COLUMN IF NOT EXISTS club_id integer REFERENCES clubs(id);
ALTER TABLE players ADD COLUMN IF NOT EXISTS club_bound_at timestamptz;
ALTER TABLE players ADD COLUMN IF NOT EXISTS last_match_at timestamptz;
ALTER TABLE players ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'incomplete';
ALTER TABLE players ALTER COLUMN review_status SET DEFAULT 'pending';
ALTER TABLE players ADD COLUMN IF NOT EXISTS real_name text;
ALTER TABLE players ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE players ADD COLUMN IF NOT EXISTS initial_rating integer NOT NULL DEFAULT 1100;
ALTER TABLE players ADD COLUMN IF NOT EXISTS review_reason text;
ALTER TABLE players ADD COLUMN IF NOT EXISTS reviewed_by integer REFERENCES players(id);
ALTER TABLE players ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE players ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE players ALTER COLUMN email DROP NOT NULL;
ALTER TABLE players ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE players ADD COLUMN IF NOT EXISTS wechat_openid text;
ALTER TABLE players ADD COLUMN IF NOT EXISTS wechat_unionid text;
CREATE UNIQUE INDEX IF NOT EXISTS players_wechat_openid_idx ON players (wechat_openid) WHERE wechat_openid IS NOT NULL;
CREATE INDEX IF NOT EXISTS players_phone_idx ON players (phone) WHERE phone IS NOT NULL;

ALTER TABLE events ADD COLUMN IF NOT EXISTS division text NOT NULL DEFAULT '精英公开组 Open';
ALTER TABLE events ADD COLUMN IF NOT EXISTS tier text NOT NULL DEFAULT 'T1';
ALTER TABLE events ADD COLUMN IF NOT EXISTS format text NOT NULL DEFAULT 'singles';
ALTER TABLE events ADD COLUMN IF NOT EXISTS best_of integer NOT NULL DEFAULT 3;
ALTER TABLE events ADD COLUMN IF NOT EXISTS season_id integer REFERENCES seasons(id);
ALTER TABLE events ADD COLUMN IF NOT EXISTS club_id integer REFERENCES clubs(id);
ALTER TABLE events ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT '徐州市';
ALTER TABLE events ADD COLUMN IF NOT EXISTS fee_yuan integer NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN IF NOT EXISTS insurance_yuan integer NOT NULL DEFAULT 3;
ALTER TABLE events ADD COLUMN IF NOT EXISTS reward_type text NOT NULL DEFAULT 'supplies';
ALTER TABLE events ADD COLUMN IF NOT EXISTS sponsor_name text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS cash_pool_yuan integer NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN IF NOT EXISTS team_rating_cap integer;

ALTER TABLE registrations ADD COLUMN IF NOT EXISTS club_id integer REFERENCES clubs(id);
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS insurance_agreed boolean NOT NULL DEFAULT false;
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS waiver_agreed boolean NOT NULL DEFAULT false;
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS entry_rating integer NOT NULL DEFAULT 1100;
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE matches ADD COLUMN IF NOT EXISTS team_match_id integer REFERENCES team_matches(id) ON DELETE SET NULL;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS rubber_no integer;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;

ALTER TABLE rating_ledger ADD COLUMN IF NOT EXISTS before_rd integer NOT NULL DEFAULT 220;
ALTER TABLE rating_ledger ADD COLUMN IF NOT EXISTS after_rd integer NOT NULL DEFAULT 200;
ALTER TABLE rating_ledger ADD COLUMN IF NOT EXISTS qr_weight numeric(5,2) NOT NULL DEFAULT 1.00;
ALTER TABLE rating_ledger ADD COLUMN IF NOT EXISTS repeat_factor numeric(5,2) NOT NULL DEFAULT 1.00;

UPDATE players SET peak_rating_12m = GREATEST(peak_rating_12m, rating) WHERE peak_rating_12m < rating;
UPDATE players SET review_status='approved', role='platform_admin' WHERE admin AND review_status='incomplete';

-- Idempotent default season & flagship venue seed
INSERT INTO seasons (code, name, starts_at, ends_at, best_n, is_active)
VALUES ('2026-S1', '2026 春夏全国赛季', '2026-01-01T00:00:00Z', '2026-12-31T23:59:59Z', 8, true)
ON CONFLICT (code) DO NOTHING;

INSERT INTO clubs (name, org_type, province, city, district, address, table_count, team_elo, base_star, star_level, verified)
SELECT '广盛家具城 · 卡派球台旗舰馆', 'venue', '江苏省', '徐州市', '睢宁县', '广盛家具城乒乓球中心', 12, 1500, 3, 3, true
WHERE NOT EXISTS (SELECT 1 FROM clubs);
