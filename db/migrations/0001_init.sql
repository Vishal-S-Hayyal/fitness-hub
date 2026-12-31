-- 0001_init.sql: Fitness Hub Personal Health Data Platform (Cloudflare D1 / SQLite)
-- Clean separation: Exact Fitbit/Google Health v4 Silver tables + Shadow Mode Lab + AI Coach Memory + Sync Audit

-- 1. Silver Layer: Exact Fitbit / Google Health API v4 Truth (Never Altered)
CREATE TABLE IF NOT EXISTS daily_activity (
  date TEXT PRIMARY KEY, -- YYYY-MM-DD (IST)
  steps INTEGER NOT NULL DEFAULT 0,
  distance_km REAL NOT NULL DEFAULT 0,
  floors INTEGER NOT NULL DEFAULT 0,
  active_minutes INTEGER NOT NULL DEFAULT 0,
  active_zone_minutes INTEGER NOT NULL DEFAULT 0,
  active_burn_kcal INTEGER NOT NULL DEFAULT 0,
  total_calories_kcal INTEGER NOT NULL DEFAULT 0,
  raw_json TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sleep_sessions (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL, -- Wake date (IST)
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 0,
  deep_min INTEGER NOT NULL DEFAULT 0,
  rem_min INTEGER NOT NULL DEFAULT 0,
  light_min INTEGER NOT NULL DEFAULT 0,
  awake_min INTEGER NOT NULL DEFAULT 0,
  efficiency_pct REAL NOT NULL DEFAULT 0,
  is_main_sleep INTEGER NOT NULL DEFAULT 1,
  raw_json TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sleep_date ON sleep_sessions(date DESC);

CREATE TABLE IF NOT EXISTS workouts (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  name TEXT NOT NULL,
  exercise_type TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 0,
  active_kcal INTEGER NOT NULL DEFAULT 0,
  avg_hr INTEGER,
  has_gps INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  raw_json TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_workouts_date ON workouts(date DESC);

CREATE TABLE IF NOT EXISTS vitals_daily (
  date TEXT PRIMARY KEY,
  rhr_bpm INTEGER,
  hrv_ms REAL,
  spo2_pct REAL,
  resp_rate REAL,
  vo2_max REAL,
  skin_temp_delta REAL,
  raw_json TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS nutrition_logs (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  meal_type TEXT NOT NULL DEFAULT 'SNACK',
  meal_name TEXT NOT NULL,
  calories_kcal INTEGER NOT NULL DEFAULT 0,
  protein_g REAL NOT NULL DEFAULT 0,
  carbs_g REAL NOT NULL DEFAULT 0,
  fat_g REAL NOT NULL DEFAULT 0,
  fiber_g REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'manual', -- manual | chat | photo | google_sync
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_nutrition_date ON nutrition_logs(date DESC);

CREATE TABLE IF NOT EXISTS hydration_logs (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  volume_ml INTEGER NOT NULL,
  drink_type TEXT NOT NULL DEFAULT 'water', -- water | chia_water
  source TEXT NOT NULL DEFAULT 'manual',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hydration_date ON hydration_logs(date DESC);

CREATE TABLE IF NOT EXISTS body_metrics (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  sample_time TEXT NOT NULL,
  weight_kg REAL,
  body_fat_pct REAL,
  source TEXT NOT NULL DEFAULT 'google_sync',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_body_date ON body_metrics(date DESC);

-- 2. Shadow Mode Algorithm Lab (Side-by-Side Comparison with Official Fitbit)
CREATE TABLE IF NOT EXISTS detected_activities (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  rule_label TEXT NOT NULL, -- e.g. Strength Candidate | Walk / Treadmill Candidate
  algo_version TEXT NOT NULL DEFAULT 'v1-shadow',
  avg_spm REAL,
  hr_lift_bpm REAL,
  has_gps INTEGER NOT NULL DEFAULT 0,
  matched_fitbit_workout_id TEXT,
  reason TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_detected_date ON detected_activities(date DESC);

CREATE TABLE IF NOT EXISTS daily_custom_scores (
  date TEXT PRIMARY KEY,
  calories_in INTEGER NOT NULL DEFAULT 0,
  protein_g REAL NOT NULL DEFAULT 0,
  carbs_g REAL NOT NULL DEFAULT 0,
  fat_g REAL NOT NULL DEFAULT 0,
  fiber_g REAL NOT NULL DEFAULT 0,
  water_ml INTEGER NOT NULL DEFAULT 0,
  net_deficit_kcal INTEGER NOT NULL DEFAULT 0,
  protein_gap_g REAL NOT NULL DEFAULT 0,
  fiber_gap_g REAL NOT NULL DEFAULT 0,
  chia_reminder_flag INTEGER NOT NULL DEFAULT 0,
  is_unworn INTEGER NOT NULL DEFAULT 0,
  streak_qualified INTEGER NOT NULL DEFAULT 0,
  hrv_zscore_14d REAL,
  rhr_zscore_14d REAL,
  custom_readiness_score INTEGER,
  updated_at TEXT NOT NULL
);

-- 3. AI Coach Memory, Personal Rules, Goals & 5-Day Workout Split
CREATE TABLE IF NOT EXISTS goals (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  daily_calories_cap_min INTEGER NOT NULL DEFAULT 1900,
  daily_calories_cap INTEGER NOT NULL DEFAULT 2100,
  daily_protein_g INTEGER NOT NULL DEFAULT 120,
  daily_fiber_min_g INTEGER NOT NULL DEFAULT 25,
  daily_fiber_goal_g INTEGER NOT NULL DEFAULT 30,
  daily_water_ml INTEGER NOT NULL DEFAULT 3250,
  daily_steps INTEGER NOT NULL DEFAULT 12000,
  daily_active_zone_min INTEGER NOT NULL DEFAULT 35,
  daily_active_burn_kcal INTEGER NOT NULL DEFAULT 500,
  daily_sleep_hours REAL NOT NULL DEFAULT 7.5,
  deficit_streak_min INTEGER NOT NULL DEFAULT 700,
  day0_date TEXT NOT NULL DEFAULT '2026-01-01',
  day0_weight_kg REAL NOT NULL DEFAULT 75.0,
  target_weight_kg REAL NOT NULL DEFAULT 70.0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coach_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL, -- meal | choix | output | streak | tone
  title TEXT NOT NULL,
  rule_text TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workout_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day_of_week TEXT NOT NULL, -- Mon..Sun
  day_order INTEGER NOT NULL,
  split_focus TEXT NOT NULL,
  target_duration_min TEXT NOT NULL,
  exercises_json TEXT NOT NULL, -- JSON array of { name, weightNote, status: keep|add|stop }
  updated_by TEXT NOT NULL DEFAULT 'seed',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  role TEXT NOT NULL, -- user | assistant
  content TEXT NOT NULL,
  has_image INTEGER NOT NULL DEFAULT 0,
  draft_json TEXT,
  confirmed INTEGER NOT NULL DEFAULT 0
);

-- 4. Pipeline Observability (ADF Run History Equivalent)
CREATE TABLE IF NOT EXISTS sync_state (
  metric_name TEXT PRIMARY KEY,
  last_synced_date TEXT,
  last_success_at TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  trigger_type TEXT NOT NULL, -- cron | open | manual | backfill
  status TEXT NOT NULL, -- ok | partial | error
  rows_upserted INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_runs_started ON sync_runs(started_at DESC);

-- Seed Default User Goals (Confirmed: 120g protein, 12,000 steps, 1900-2100 kcal, 25-30g fiber, 3.0-3.5L water)
INSERT OR IGNORE INTO goals (
  id, daily_calories_cap_min, daily_calories_cap, daily_protein_g,
  daily_fiber_min_g, daily_fiber_goal_g, daily_water_ml, daily_steps,
  daily_active_zone_min, daily_active_burn_kcal, daily_sleep_hours,
  deficit_streak_min, day0_date, day0_weight_kg, target_weight_kg, updated_at
) VALUES (
  1, 1900, 2100, 120,
  25, 30, 3250, 12000,
  35, 500, 7.5,
  700, '2026-01-01', 75.0, 70.0, '2026-12-31T00:00:00Z'
);

-- Seed Personal Coach Rules from User's Handoff PDF (individual statements for D1 compatibility)
INSERT INTO coach_rules (category, title, rule_text, is_active, updated_at)
  SELECT 'meal', 'Calculate First, Batch Log Once', 'Show itemized macros + dietary fiber and updated running daily totals first. Wait for user confirmation before logging, and batch multiple items (e.g., dinner + chia water) into one confirmation card.', 1, '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM coach_rules WHERE title = 'Calculate First, Batch Log Once');
INSERT INTO coach_rules (category, title, rule_text, is_active, updated_at)
  SELECT 'meal', 'Default Cooking & Hydration Rules', 'Boiled/poached eggs and plain black espresso/green tea unless oil, butter, or ghee is mentioned. Zero-sugar sodas DO NOT count toward daily water intake (3.0–3.5 L target).', 1, '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM coach_rules WHERE title = 'Default Cooking & Hydration Rules');
INSERT INTO coach_rules (category, title, rule_text, is_active, updated_at)
  SELECT 'meal', 'Evening Chia Reminder', 'If fiber (<25g) or hydration (<3.0L) lags in the evening, remind to take 10–15 g soaked chia seeds with plain water at night.', 1, '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM coach_rules WHERE title = 'Evening Chia Reminder');
INSERT INTO coach_rules (category, title, rule_text, is_active, updated_at)
  SELECT 'choix', 'Choix Bowl & Photo Parsing Rules', 'Read exact per-serving calories from Choix Menu board photo first; never omit listed bases (e.g. Sauteed Veg with Millets). Exclude veg mains/curries (paneer, soya chunks manchurian, Goan curry) unless stated. Default exotic/cooked veg sides to 0.5 serving; rice/millet bases, sauces/fondues, raw salad to 1 serving. Steel katori is usually chicken curry or egg bhurji — always include ~1–2 tsp gravy/oil. Note optional curd/buttermilk.', 1, '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM coach_rules WHERE title = 'Choix Bowl & Photo Parsing Rules');
INSERT INTO coach_rules (category, title, rule_text, is_active, updated_at)
  SELECT 'choix', 'Clarify Before Logging', 'If any item in a photo or description is unclear, ask 2–4 short Yes/No or quick-choice questions instead of guessing.', 1, '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM coach_rules WHERE title = 'Clarify Before Logging');
INSERT INTO coach_rules (category, title, rule_text, is_active, updated_at)
  SELECT 'output', 'Meal Output Format (Hinglish + 6 Columns)', 'Always present meals with a 6-column table: Item | Kcal | Prot | Carb | Fat | Fib plus a bold TOTAL row, followed by 3 crisp sections: (1) Is Meal Ke Macros, (2) Aaj Ka Running Total, (3) Aaj Ke Remaining Macros.', 1, '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM coach_rules WHERE title = 'Meal Output Format (Hinglish + 6 Columns)');
INSERT INTO coach_rules (category, title, rule_text, is_active, updated_at)
  SELECT 'streak', '12 AM IST Streak & Burn Variance', 'Evaluate completed days ending yesterday (12:00 AM IST cutoff). Pass = (Steps >= 75% OR Active Zone Min >= 100%) AND (Calories In > 0 AND Total Burn - Calories In >= 700 kcal). Account for ~10–15% wearable burn variance (~0.75–1.0 kg/wk fat-loss target). Avoid generic Take Rest spam on active lifting weeks.', 1, '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM coach_rules WHERE title = '12 AM IST Streak & Burn Variance');
INSERT INTO coach_rules (category, title, rule_text, is_active, updated_at)
  SELECT 'tone', 'Direct, Practical Coach Tone', 'Be sharp, encouraging, and grounded in exact telemetry without preachy disclaimers or unnecessary refusals.', 1, '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM coach_rules WHERE title = 'Direct, Practical Coach Tone');

-- Seed 5-Day Upper / Lower / PPL Split from User's PDF
INSERT INTO workout_plans (day_of_week, day_order, split_focus, target_duration_min, exercises_json, updated_by, updated_at)
  SELECT 'Mon', 1, 'Upper Body', '55–70 min', '[{"name":"Flat Machine Chest Press","weightNote":"35–40 kg","status":"keep"},{"name":"Pec Fly","weightNote":"40–45 kg","status":"keep"},{"name":"Lat Pulldown","weightNote":"40–45 kg","status":"keep"},{"name":"Seated Cable Row","weightNote":"50 kg","status":"keep"},{"name":"DB Lateral Raises","weightNote":"10 kg","status":"keep"},{"name":"Cable Pushdown","weightNote":"30 kg","status":"keep"},{"name":"Incline DB Curl","weightNote":"10 kg","status":"keep"},{"name":"Weighted Abs (Cable Crunch / Leg Raises)","weightNote":"Progressive","status":"add"}]', 'seed', '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM workout_plans WHERE day_of_week = 'Mon');
INSERT INTO workout_plans (day_of_week, day_order, split_focus, target_duration_min, exercises_json, updated_by, updated_at)
  SELECT 'Tue', 2, 'Lower Body', '55–70 min', '[{"name":"Leg Press","weightNote":"90–110 kg","status":"keep"},{"name":"DB Romanian Deadlift (RDL)","weightNote":"Add compound hinge","status":"add"},{"name":"Seated Leg Curl","weightNote":"45–50 kg","status":"keep"},{"name":"Leg Extension","weightNote":"Working weight","status":"keep"},{"name":"DB Lunges","weightNote":"8 kg each","status":"keep"},{"name":"Standing / Leg-Press Calf Raises","weightNote":"Add heavy stretch","status":"add"},{"name":"Seated Calf Raise","weightNote":"25 kg","status":"keep"},{"name":"Incline Treadmill Walk","weightNote":"10–15 min","status":"keep"}]', 'seed', '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM workout_plans WHERE day_of_week = 'Tue');
INSERT INTO workout_plans (day_of_week, day_order, split_focus, target_duration_min, exercises_json, updated_by, updated_at)
  SELECT 'Wed', 3, 'Rest / Active Walk', '30–45 min', '[{"name":"Hit daily step target","weightNote":"12,000+ steps","status":"keep"},{"name":"Light mobility & hydration check","weightNote":"3.0–3.5 L water","status":"keep"}]', 'seed', '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM workout_plans WHERE day_of_week = 'Wed');
INSERT INTO workout_plans (day_of_week, day_order, split_focus, target_duration_min, exercises_json, updated_by, updated_at)
  SELECT 'Thu', 4, 'Push (Chest / Shoulders / Triceps)', '55–70 min', '[{"name":"Incline Machine Chest Press","weightNote":"35–40 kg","status":"keep"},{"name":"High-to-Low Fly / Assisted Dips","weightNote":"Replaces Head-Height Press","status":"add"},{"name":"Pec Fly","weightNote":"40–45 kg","status":"keep"},{"name":"DB Lateral Raises","weightNote":"10 kg","status":"keep"},{"name":"Cable Pushdown","weightNote":"30 kg","status":"keep"},{"name":"Overhead Rope Extension","weightNote":"15 kg","status":"keep"},{"name":"Incline Treadmill Walk","weightNote":"10–15 min","status":"keep"},{"name":"Front Raises (7.5 kg) — Removed","weightNote":"Stop","status":"stop"},{"name":"Cable Head-Height Chest Press — Removed","weightNote":"Stop","status":"stop"}]', 'seed', '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM workout_plans WHERE day_of_week = 'Thu');
INSERT INTO workout_plans (day_of_week, day_order, split_focus, target_duration_min, exercises_json, updated_by, updated_at)
  SELECT 'Fri', 5, 'Pull (Back / Rear Delts / Biceps)', '55–70 min', '[{"name":"Assisted Pull-ups","weightNote":"20–25 kg assist","status":"keep"},{"name":"Converging Pulldown","weightNote":"20 kg/side","status":"keep"},{"name":"Chest-Supported Row","weightNote":"15–20 kg/side","status":"keep"},{"name":"Face Pulls","weightNote":"30 kg","status":"keep"},{"name":"EZ Curl Bar","weightNote":"5 kg/side","status":"keep"},{"name":"Hammer Curl","weightNote":"7.5–10 kg","status":"keep"},{"name":"Weighted Abs","weightNote":"Cable Crunch / Leg Raises","status":"add"},{"name":"Bicep-stance tricep pulldown & random tricep curls — Removed","weightNote":"Stop","status":"stop"}]', 'seed', '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM workout_plans WHERE day_of_week = 'Fri');
INSERT INTO workout_plans (day_of_week, day_order, split_focus, target_duration_min, exercises_json, updated_by, updated_at)
  SELECT 'Sat', 6, 'Legs & Core', '55–70 min', '[{"name":"Leg Press","weightNote":"90–110 kg","status":"keep"},{"name":"DB Romanian Deadlift (RDL)","weightNote":"Controlled eccentric","status":"add"},{"name":"Seated Leg Curl","weightNote":"45–50 kg","status":"keep"},{"name":"Leg Extension","weightNote":"Working weight","status":"keep"},{"name":"Standing / Leg-Press Calf Raises","weightNote":"Full ROM","status":"add"},{"name":"Seated Calf Raise","weightNote":"25 kg","status":"keep"},{"name":"Weighted Abs","weightNote":"3 sets","status":"add"},{"name":"Incline Treadmill Walk","weightNote":"10–15 min","status":"keep"}]', 'seed', '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM workout_plans WHERE day_of_week = 'Sat');
INSERT INTO workout_plans (day_of_week, day_order, split_focus, target_duration_min, exercises_json, updated_by, updated_at)
  SELECT 'Sun', 7, 'Rest / Recovery Walk', '30–45 min', '[{"name":"Easy outdoor walk","weightNote":"12,000+ steps","status":"keep"},{"name":"Weekly weigh-in & meal prep check","weightNote":"Track vs goal","status":"keep"}]', 'seed', '2026-12-31T00:00:00Z'
  WHERE NOT EXISTS (SELECT 1 FROM workout_plans WHERE day_of_week = 'Sun');
