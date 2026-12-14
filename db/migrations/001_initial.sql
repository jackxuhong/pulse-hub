-- Pulse Hub schema, version 1.
-- Values are stored in metric. Where a person entered something in another unit (a 25 lb dumbbell),
-- the value as entered and its unit are kept beside the metric value, so it shows back exactly as entered.

CREATE TABLE settings (
  key        text PRIMARY KEY,
  value      text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- People. Managed on the hub; devices download and cache them.
-- status 'pending' = sent from a device with "promote to hub", waiting for an admin to approve it.
CREATE TABLE profiles (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  email         text,
  birth_year    integer CHECK (birth_year BETWEEN 1900 AND 2100),
  sex           text CHECK (sex IN ('male', 'female', 'other')),
  weight_kg     numeric(6, 2) CHECK (weight_kg BETWEEN 10 AND 400),
  weight_unit   text NOT NULL DEFAULT 'kg' CHECK (weight_unit IN ('kg', 'lb')),
  height_cm     numeric(5, 1) CHECK (height_cm BETWEEN 50 AND 250),
  max_hr        integer CHECK (max_hr BETWEEN 100 AND 230),
  units         text NOT NULL DEFAULT 'metric' CHECK (units IN ('metric', 'imperial')),
  -- Per-device presets and settings, keyed by device kind, e.g. {"treadmill": {...}, "bike": {...}}.
  settings      jsonb NOT NULL DEFAULT '{}'::jsonb,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending')),
  source_device text,
  source_ref    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

CREATE TABLE exercises (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  body_part     text NOT NULL,
  kind          text NOT NULL DEFAULT 'strength' CHECK (kind IN ('strength', 'cardio', 'other')),
  -- Unit this exercise is usually loaded in, e.g. 'lb' for dumbbells bought in pounds. NULL = body weight / none.
  default_unit  text CHECK (default_unit IN ('kg', 'lb')),
  notes         text,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending')),
  source_device text,
  source_ref    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

CREATE UNIQUE INDEX exercises_name_live ON exercises (lower(name)) WHERE deleted_at IS NULL;

-- One finished workout. The shared core is in columns; the full record as sent is kept in raw.
CREATE TABLE workouts (
  id                   text PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 200),
  format               text NOT NULL,
  kind                 text NOT NULL CHECK (kind IN ('cardio', 'strength', 'other')),
  activity             text NOT NULL,
  profile_id           bigint REFERENCES profiles (id) ON DELETE RESTRICT,
  person_name          text,
  app                  text,
  app_version          text,
  device               text,
  simulated            boolean NOT NULL DEFAULT false,
  program              jsonb,
  started_at           timestamptz NOT NULL,
  started_at_device    timestamptz NOT NULL,
  clock_offset_ms      bigint NOT NULL DEFAULT 0,
  duration_s           integer NOT NULL CHECK (duration_s >= 0),
  moving_s             integer,
  ended                text,
  distance_m           numeric(10, 1),
  calories_kcal        numeric(7, 1),
  climb_m              numeric(8, 1),
  hr_avg               integer,
  hr_max               integer,
  hr_zone_s            integer[],
  units                text NOT NULL DEFAULT 'metric' CHECK (units IN ('metric', 'imperial')),
  -- Summary block of the kind, e.g. the "treadmill" or "bike" object of the record.
  details              jsonb,
  notes                text,
  raw                  jsonb NOT NULL,
  source               text NOT NULL DEFAULT 'device' CHECK (source IN ('device', 'import', 'web')),
  received_at          timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  deleted_at           timestamptz,
  deleted_with_profile boolean NOT NULL DEFAULT false
);

CREATE INDEX workouts_profile_started ON workouts (profile_id, started_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX workouts_started ON workouts (started_at DESC) WHERE deleted_at IS NULL;

-- Cardio time series: one row per data point, each with its own time.
CREATE TABLE workout_samples (
  workout_id   text NOT NULL REFERENCES workouts (id) ON DELETE CASCADE,
  t_ms         integer NOT NULL,
  at           timestamptz NOT NULL,
  phase        text,
  hr           smallint,
  speed_kmh    numeric(5, 2),
  incline_pct  numeric(4, 1),
  power_w      smallint,
  cadence_rpm  smallint,
  resistance   smallint,
  distance_m   numeric(10, 1),
  elevation_m  numeric(7, 1),
  extra        jsonb,
  PRIMARY KEY (workout_id, t_ms)
);

-- Strength sets.
CREATE TABLE workout_sets (
  workout_id    text NOT NULL REFERENCES workouts (id) ON DELETE CASCADE,
  position      integer NOT NULL,
  exercise_id   bigint REFERENCES exercises (id) ON DELETE SET NULL,
  exercise_name text NOT NULL,
  reps          integer CHECK (reps >= 0),
  weight_kg     numeric(7, 3),
  weight_value  numeric(7, 2),
  weight_unit   text CHECK (weight_unit IN ('kg', 'lb')),
  duration_s    integer,
  rest_s        integer,
  hr_avg        integer,
  extra         jsonb,
  PRIMARY KEY (workout_id, position)
);
