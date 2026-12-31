import React, { useEffect, useState } from "react";
import { AlertCircle, Droplets, Flame, Footprints, Moon, Plus, Sparkles, Zap } from "lucide-react";
import { apiFetch, fmtHoursMin, fmtTimeAgo } from "../lib/api";

interface TodayData {
  date: string;
  ist: { greeting: string; displayDate: string; hour: number };
  goals: {
    daily_calories_cap_min: number;
    daily_calories_cap: number;
    daily_protein_g: number;
    daily_fiber_min_g: number;
    daily_fiber_goal_g: number;
    daily_water_ml: number;
    daily_steps: number;
    daily_active_zone_min: number;
    daily_active_burn_kcal: number;
    daily_sleep_hours: number;
    deficit_streak_min: number;
    target_weight_kg: number;
  };
  activity: { steps: number; distance_km: number; active_zone_minutes: number; active_burn_kcal: number; total_calories_kcal: number } | null;
  score: {
    calories_in: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number; water_ml: number;
    net_deficit_kcal: number; protein_gap_g: number; fiber_gap_g: number; chia_reminder_flag: number;
    custom_readiness_score: number | null;
  } | null;
  sleep: { duration_min: number; efficiency_pct: number } | null;
  vitals: { rhr_bpm: number | null; hrv_ms: number | null; spo2_pct: number | null } | null;
  meals: Array<{ id: string; meal_name: string; meal_type: string; calories_kcal: number; protein_g: number; fiber_g: number }>;
  bodyLatest: { weight_kg: number | null; body_fat_pct: number | null; date: string } | null;
  syncState: { last_success_at: string | null; notes: string | null } | null;
  streak: { streak: number; evaluatedEndingDate: string; missedLast30: number };
}

function Ring({ label, value, goal, display, color }: { label: string; value: number; goal: number; display: string; color: string }) {
  const pct = Math.min(1, goal > 0 ? value / goal : 0);
  const r = 34;
  const c = 2 * Math.PI * r;
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="relative w-20 h-20 flex items-center justify-center">
        <svg className="w-20 h-20 -rotate-90" viewBox="0 0 80 80">
          <circle cx="40" cy="40" r={r} fill="none" stroke="var(--card-2)" strokeWidth="7" />
          <circle
            cx="40" cy="40" r={r} fill="none" stroke={color} strokeWidth="7"
            strokeLinecap="round" strokeDasharray={`${pct * c} ${c}`}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-xs font-bold tabular-nums leading-tight">{display}</span>
          <span className="text-[10px] text-[var(--muted)]">{Math.round(pct * 100)}%</span>
        </div>
      </div>
      <span className="text-[11px] font-medium text-[var(--muted)]">{label}</span>
    </div>
  );
}

export default function TodayPage({
  refreshTick,
  onSync,
  syncing,
  onNavigate
}: {
  refreshTick: number;
  onSync: (mode: "manual" | "open") => void;
  syncing: boolean;
  onNavigate: (r: "/" | "/sleep" | "/activity" | "/vitals" | "/coach" | "/plan") => void;
}) {
  const [data, setData] = useState<TodayData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyWater, setBusyWater] = useState<number | null>(null);
  const [autoSynced, setAutoSynced] = useState(false);

  const load = () => {
    apiFetch<TodayData>("/api/today")
      .then((res) => {
        setData(res);
        setError(null);
        // Stale-while-revalidate on first app open if older than 2 min
        if (!autoSynced) {
          setAutoSynced(true);
          const last = res.syncState?.last_success_at;
          if (!last || Date.now() - Date.parse(last) > 120_000) {
            onSync("open");
          }
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load today's data"));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  const addWater = async (ml: number, drinkType: "water" | "chia_water" = "water") => {
    setBusyWater(ml);
    try {
      await apiFetch("/api/log/hydration", {
        method: "POST",
        body: JSON.stringify({ volumeMl: ml, drinkType })
      });
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not log water");
    } finally {
      setBusyWater(null);
    }
  };

  if (error && !data) {
    return (
      <div className="rounded-2xl border border-[var(--rose)]/50 bg-[var(--card)] p-4 flex items-start gap-3 text-sm">
        <AlertCircle className="w-5 h-5 text-[var(--rose)] shrink-0 mt-0.5" />
        <div>
          <div className="font-bold">Could not load dashboard</div>
          <div className="text-xs text-[var(--muted)] mt-0.5">{error}</div>
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="py-12 text-center text-sm text-[var(--muted)]">Loading today's stats from D1…</div>;
  }

  const g = data.goals;
  const act = data.activity;
  const sc = data.score;
  const steps = act?.steps || 0;
  const zone = act?.active_zone_minutes || 0;
  const calIn = sc?.calories_in || 0;
  const protein = sc?.protein_g || 0;
  const fiber = sc?.fiber_g || 0;
  const waterMl = sc?.water_ml || 0;
  const deficit = sc?.net_deficit_kcal || 0;

  return (
    <div className="space-y-4">
      {/* Greeting & Streak */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs text-[var(--muted)]">{data.ist.greeting} · {data.ist.displayDate}</div>
          <h1 className="text-xl font-bold tracking-tight">Today</h1>
        </div>
        <div className="text-right">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[var(--accent)]/40 bg-[var(--card)] text-xs font-bold text-[var(--accent)]">
            <Flame className="w-3.5 h-3.5" /> {data.streak.streak}d Streak
          </div>
          <div className="text-[11px] text-[var(--muted)] mt-0.5">
            {syncing ? "Syncing live…" : `Synced ${fmtTimeAgo(data.syncState?.last_success_at)}`}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-[var(--rose)]/50 bg-[var(--card)] px-3 py-2 text-xs text-[var(--rose)]">
          {error}
        </div>
      )}

      {/* Evening Chia Reminder */}
      {sc?.chia_reminder_flag === 1 && (
        <div className="rounded-2xl border border-[var(--amber)]/50 bg-[var(--card)] p-3.5 flex items-center justify-between gap-3">
          <div className="text-xs space-y-0.5">
            <div className="font-bold text-[var(--amber)]">Evening Chia Reminder</div>
            <div className="text-[var(--muted)]">
              Fiber ({fiber}/{g.daily_fiber_min_g}g) or water ({(waterMl / 1000).toFixed(1)}/3.0L) is lagging — take 10–15g soaked chia seeds with plain water!
            </div>
          </div>
          <button
            onClick={() => addWater(400, "chia_water")}
            className="shrink-0 px-3 py-1.5 rounded-lg bg-[var(--amber)] text-[#1a1100] text-xs font-bold cursor-pointer"
          >
            +400ml Chia
          </button>
        </div>
      )}

      {/* Hero Rings */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4">
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-3 justify-items-center">
          <Ring label="Steps" value={steps} goal={g.daily_steps} display={steps >= 1000 ? `${(steps / 1000).toFixed(1)}k` : String(steps)} color="var(--accent)" />
          <Ring label="Zone Min" value={zone} goal={g.daily_active_zone_min} display={`${zone}m`} color="var(--sky)" />
          <Ring label="Protein" value={protein} goal={g.daily_protein_g} display={`${Math.round(protein)}g`} color="var(--purple)" />
          <Ring label="Fiber" value={fiber} goal={g.daily_fiber_goal_g} display={`${Math.round(fiber)}g`} color="var(--amber)" />
          <Ring label="Water" value={waterMl} goal={g.daily_water_ml} display={`${(waterMl / 1000).toFixed(1)}L`} color="#2dd4bf" />
        </div>
      </section>

      {/* Net Deficit & Calories */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Energy Balance (Cut Cap {g.daily_calories_cap_min}–{g.daily_calories_cap})</span>
          <span className={`text-xs font-bold ${calIn > 0 && deficit >= g.deficit_streak_min ? "text-[var(--accent)]" : "text-[var(--amber)]"}`}>
            {calIn > 0 ? `${deficit >= 0 ? "-" : "+"}${Math.abs(deficit)} kcal` : "No meals logged"}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-[var(--card-2)] p-2.5">
            <div className="text-[11px] text-[var(--muted)]">Burned</div>
            <div className="text-sm font-bold tabular-nums">{act?.total_calories_kcal || 0}</div>
          </div>
          <div className="rounded-xl bg-[var(--card-2)] p-2.5">
            <div className="text-[11px] text-[var(--muted)]">Eaten</div>
            <div className="text-sm font-bold tabular-nums">{calIn}</div>
          </div>
          <div className="rounded-xl bg-[var(--card-2)] p-2.5">
            <div className="text-[11px] text-[var(--muted)]">Deficit Goal</div>
            <div className="text-sm font-bold tabular-nums">≥{g.deficit_streak_min}</div>
          </div>
        </div>
      </section>

      {/* Quick Glance Cards (Tap to navigate!) */}
      <section className="grid grid-cols-2 gap-3">
        <button onClick={() => onNavigate("/sleep")} className="text-left rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 hover:border-[var(--sky)] transition cursor-pointer space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--sky)] font-semibold"><Moon className="w-4 h-4" /> Sleep</div>
          <div className="text-lg font-bold tabular-nums">{data.sleep ? fmtHoursMin(data.sleep.duration_min) : "—"}</div>
          <div className="text-[11px] text-[var(--muted)]">{data.sleep ? `${data.sleep.efficiency_pct}% efficiency` : "Tap to view history"}</div>
        </button>

        <button onClick={() => onNavigate("/vitals")} className="text-left rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 hover:border-[var(--rose)] transition cursor-pointer space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--rose)] font-semibold"><Zap className="w-4 h-4" /> Readiness &amp; HRV</div>
          <div className="text-lg font-bold tabular-nums">{sc?.custom_readiness_score ?? "—"} <span className="text-xs font-normal text-[var(--muted)]">(custom)</span></div>
          <div className="text-[11px] text-[var(--muted)]">RHR {data.vitals?.rhr_bpm ?? "—"} · HRV {data.vitals?.hrv_ms ?? "—"} ms</div>
        </button>

        <button onClick={() => onNavigate("/activity")} className="text-left rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 hover:border-[var(--accent)] transition cursor-pointer space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--accent)] font-semibold"><Footprints className="w-4 h-4" /> Distance &amp; Burn</div>
          <div className="text-lg font-bold tabular-nums">{act?.distance_km ?? 0} km</div>
          <div className="text-[11px] text-[var(--muted)]">Active burn {act?.active_burn_kcal ?? 0} kcal</div>
        </button>

        <button onClick={() => onNavigate("/coach")} className="text-left rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 hover:border-[var(--purple)] transition cursor-pointer space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--purple)] font-semibold"><Sparkles className="w-4 h-4" /> AI Coach Log</div>
          <div className="text-lg font-bold">Chat / Photo</div>
          <div className="text-[11px] text-[var(--muted)]">Choix bowl, meals, plan edits</div>
        </button>
      </section>

      {/* Quick Hydration Bar */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-2.5">
        <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
          <Droplets className="w-3.5 h-3.5 text-[#2dd4bf]" /> Quick Water Log (Zero-sugar soda excluded)
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[250, 500, 750].map((ml) => (
            <button
              key={ml}
              disabled={busyWater !== null}
              onClick={() => addWater(ml)}
              className="py-2 rounded-xl border border-[var(--border)] bg-[var(--card-2)] hover:border-[var(--accent)] text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" /> {busyWater === ml ? "…" : `${ml} ml`}
            </button>
          ))}
        </div>
      </section>

      {/* Today's Meals */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Today's Meals ({data.meals.length})</span>
          <button onClick={() => onNavigate("/coach")} className="text-xs font-semibold text-[var(--accent)] cursor-pointer">+ Log via Coach</button>
        </div>
        {data.meals.length === 0 ? (
          <div className="text-xs text-[var(--muted)] py-2">No meals logged yet today. Open Coach to log by chat or photo!</div>
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {data.meals.map((m) => (
              <div key={m.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold truncate">{m.meal_name}</div>
                  <div className="text-[11px] text-[var(--muted)]">{m.meal_type}</div>
                </div>
                <div className="text-right tabular-nums shrink-0">
                  <div className="font-bold">{m.calories_kcal} kcal</div>
                  <div className="text-[11px] text-[var(--muted)]">{m.protein_g}g P · {m.fiber_g}g Fib</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
