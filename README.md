# Fitness Hub — Personal Health OS

A personal, \$0/month Fitbit-replacement Progressive Web App (PWA) built on **Cloudflare Workers + D1 + KV + Workers Static Assets**, syncing exact telemetry from **Google Health API v4** with a Shadow Mode analytics layer and a grounded **Gemini AI Coach**.

## Architecture

- **Frontend (`src/web/`)**: React 19 + TypeScript + Vite + Tailwind CSS v4 + Recharts + Lucide icons. Real client-side routing (`Today`, `Sleep`, `Activity`, `Vitals`, `Coach`, `Plan`) with dark/light mode toggle and installable Android PWA manifest/service worker.
- **Backend (`src/api/`)**: Hono REST API Worker with Zod validation, Google OAuth 2.0 (`googlehealth.*` scopes, CSRF state, HttpOnly 30-day session cookie), automatic token refresh, and structured JSON logging + traces.
- **Data Warehouse (`db/migrations/0001_init.sql`)**: Cloudflare D1 (SQLite) separating:
  1. **Exact Silver Tables** (`daily_activity`, `sleep_sessions`, `workouts`, `vitals_daily`, `nutrition_logs`, `hydration_logs`, `body_metrics`)
  2. **Shadow Mode Lab** (`detected_activities`, `daily_custom_scores` — 14-day rolling HRV/RHR z-scores, custom readiness, 12 AM IST streak rule w/ unworn protection, evening chia reminder)
  3. **AI Coach Memory** (`goals`, `coach_rules`, `workout_plans` 5-day Upper/Lower/PPL split, `chat_messages`)
  4. **Sync Observability** (`sync_state`, `sync_runs`)
- **Sync Strategy**: 15-minute Cron Trigger + stale-while-revalidate on app open + live manual `Sync Now` button (chunking high-density rollups at `<= 14 days`, enforcing `endTime > startTime` and `+19800s` IST offset).

## First-Time Secret Setup (Cloudflare Worker Settings)

1. Set these **encrypted secrets** on the `fitness-hub` Worker:
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `ALLOWED_EMAIL` (your Google email)
   - `GEMINI_API_KEY` (Google AI Studio free-tier key)
2. In **Google Cloud Console → OAuth Client**, add Authorized Redirect URI:
   - `https://fitness-hub.health-bridge.workers.dev/auth/callback`
3. Verify your OAuth Consent Screen is **In production** (Testing mode expires refresh tokens every 7 days).

## Safety

- Completely isolated from `my-health-mcp` and the legacy `fitness-app` Worker.
- Separate D1 database (`fitness-hub-db`) and KV namespace (`fitness-hub-kv`).
