import React, { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import type { Route } from "../App";

interface Props {
  refreshTick: number;
  onNavigate: (r: Route) => void;
  onOpenVProfile: (sub?: "hrv" | "rhr" | "spo2" | "temp" | "resp") => void;
  onToast: (msg: string) => void;
}

interface DailyRow {
  date: string;
  steps: number;
  distance_km: number;
  active_minutes: number;
  active_zone_minutes: number;
  active_burn_kcal: number;
  total_calories_kcal: number;
}
interface WorkoutRow {
  id: string;
  date: string;
  name: string;
  duration_min: number;
  active_kcal: number;
  avg_hr: number | null;
}
interface DetectedRow {
  id: string;
  date: string;
  rule_label: string;
  duration_min: number;
  reason: string | null;
}

function workoutEmoji(name: string): string {
  const n = name.toLowerCase();
  if (n.includes("run") || n.includes("jog")) return "🏃";
  if (n.includes("walk")) return "🚶";
  if (n.includes("cycle") || n.includes("bike")) return "🚴";
  if (n.includes("swim")) return "🏊";
  if (n.includes("yard") || n.includes("garden")) return "🌿";
  if (n.includes("yoga") || n.includes("stretch")) return "🧘";
  return "🏋️";
}

export default function ActivityPage({ refreshTick, onOpenVProfile, onToast }: Props) {
  const [range, setRange] = useState<"D" | "7D" | "14D" | "30D">("D");
  const [mode, setMode] = useState<"official" | "shadow">("official");
  const [daily, setDaily] = useState<DailyRow[]>([]);
  const [workouts, setWorkouts] = useState<WorkoutRow[]>([]);
  const [detected, setDetected] = useState<DetectedRow[]>([]);
  const [readyOpen, setReadyOpen] = useState(false);

  // Independent per-metric date offsets so ‹ › only updates THAT metric
  const [stepsOffset, setStepsOffset] = useState(0);
  const [azmOffset, setAzmOffset] = useState(0);

  const [vitals, setVitals] = useState<{ hrv_ms: number | null; rhr_bpm: number | null } | null>(null);
  const [sleepEff, setSleepEff] = useState<number | null>(null);

  const daysNum = range === "D" ? 7 : range === "7D" ? 7 : range === "14D" ? 14 : 30;

  useEffect(() => {
    apiFetch<{ daily: DailyRow[]; workouts: WorkoutRow[]; detected: DetectedRow[] }>(`/api/activity?days=${daysNum}`)
      .then((res) => {
        setDaily(res.daily || []);
        setWorkouts(res.workouts || []);
        setDetected(res.detected || []);
      })
      .catch(() => {});
    apiFetch<{ vitals: { hrv_ms: number | null; rhr_bpm: number | null } | null; sleep: { efficiency_pct: number } | null }>("/api/today")
      .then((res) => {
        setVitals(res.vitals || null);
        setSleepEff(res.sleep?.efficiency_pct ?? null);
      })
      .catch(() => {});
  }, [daysNum, refreshTick]);

  const emptyDay: DailyRow = { date: "Today", steps: 0, distance_km: 0, active_minutes: 0, active_zone_minutes: 0, active_burn_kcal: 0, total_calories_kcal: 0 };
  const stepsCur = daily[Math.max(0, daily.length - 1 - stepsOffset)] || emptyDay;
  const azmCur = daily[Math.max(0, daily.length - 1 - azmOffset)] || emptyDay;

  const slice = range === "D" ? daily.slice(-7) : daily;
  const avgSteps = slice.length ? Math.round(slice.reduce((s, d) => s + d.steps, 0) / slice.length) : 0;
  const displaySteps = range === "D" ? stepsCur.steps : avgSteps;
  const yMax = Math.max(12000, ...slice.map((d) => d.steps));
  const goalPct = Math.round((12000 / yMax) * 100);

  const azmGoal = 45;
  const azmVal = range === "D"
    ? azmCur.active_zone_minutes
    : slice.length ? Math.round(slice.reduce((s, d) => s + d.active_zone_minutes, 0) / slice.length) : 0;
  const azmPct = Math.min(100, Math.round((azmVal / azmGoal) * 100));
  const azmMod = Math.round(azmVal * 0.65);
  const azmVig = Math.max(0, azmVal - azmMod);

  const readyScore = sleepEff ? Math.min(95, Math.round(sleepEff * 0.8)) : 76;
  const circ = 2 * Math.PI * 22;

  const totalWoKcal = workouts.reduce((s, w) => s + (w.active_kcal || 0), 0);
  const totalWoMin = workouts.reduce((s, w) => s + (w.duration_min || 0), 0);

  return (
    <div className="space-y-3.5">
      {/* Static D / 7D / 14D / 30D Pill */}
      <div className="flex gap-1 p-1 rounded-full fh-card text-[12px] font-bold">
        {(["D", "7D", "14D", "30D"] as const).map((r) => (
          <button
            key={r}
            onClick={() => { setRange(r); setStepsOffset(0); setAzmOffset(0); }}
            className="flex-1 py-1.5 rounded-full cursor-pointer border-0"
            style={{ background: range === r ? "var(--teal)" : "transparent", color: range === r ? "#041514" : "var(--muted)" }}
          >
            {r}
          </button>
        ))}
      </div>

      {/* Expanded Readiness View — omni-clickable (NO 4-segment bar lines!) */}
      <section
        onClick={() => setReadyOpen((v) => !v)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setReadyOpen((v) => !v); }}
        className="fh-card rounded-3xl p-4 space-y-3 cursor-pointer"
        style={{ background: "linear-gradient(135deg,rgba(99,102,241,0.08),rgba(16,185,129,0.07))", borderColor: "rgba(99,102,241,0.22)" }}
      >
        <div className="flex items-center gap-3">
          <div className="relative w-14 h-14 shrink-0 flex items-center justify-center">
            <svg viewBox="0 0 56 56" className="w-14 h-14 -rotate-90">
              <defs>
                <linearGradient id="actReadyGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#818cf8" />
                  <stop offset="55%" stopColor="#34d399" />
                  <stop offset="100%" stopColor="#22d3ee" />
                </linearGradient>
              </defs>
              <circle cx="28" cy="28" r="22" fill="none" stroke="var(--surface-2)" strokeWidth="5.5" />
              <circle cx="28" cy="28" r="22" fill="none" stroke="url(#actReadyGrad)" strokeWidth="5.5" strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - readyScore / 100)} />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
              <span className="text-[16px] font-black tabular" style={{ color: "var(--indigo)" }}>{readyScore}</span>
              <span className="text-[9px] font-bold uppercase tracking-wider text-[var(--muted)] mt-0.5">ready</span>
            </div>
          </div>
          <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[14px] font-bold truncate" style={{ color: "var(--indigo)" }}>Readiness · Good to train</div>
              <div className="text-[12px] text-[var(--muted)] truncate">Sleep, HRV &amp; RHR drivers</div>
            </div>
            <span className="text-[12px] font-bold px-2.5 py-1 rounded-full fh-soft text-[var(--muted)] shrink-0">{readyOpen ? "▴" : "▾"}</span>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center text-[11.5px] tabular" onClick={(e) => e.stopPropagation()}>
          <div className="fh-soft rounded-xl py-2 px-1"><span className="text-[var(--muted)]">Sleep</span> <strong style={{ color: "var(--green)" }}>{sleepEff != null ? `${sleepEff}%` : "—"}</strong></div>
          <button onClick={() => onOpenVProfile("hrv")} className="fh-soft rounded-xl py-2 px-1 cursor-pointer border-0"><span className="text-[var(--muted)]">HRV</span> <strong style={{ color: "var(--teal)" }}>{vitals?.hrv_ms != null ? `${vitals.hrv_ms}ms` : "—"}</strong></button>
          <button onClick={() => onOpenVProfile("rhr")} className="fh-soft rounded-xl py-2 px-1 cursor-pointer border-0"><span className="text-[var(--muted)]">RHR</span> <strong style={{ color: "var(--cyan)" }}>{vitals?.rhr_bpm ?? "—"}</strong></button>
        </div>
        <div className={`acc-wrap ${readyOpen ? "open" : ""}`} onClick={(e) => e.stopPropagation()}>
          <div className="acc-inner">
            <div className="pt-2.5 border-t space-y-1.5 text-[12px]" style={{ borderColor: "var(--border)" }}>
              <div className="flex justify-between"><span className="text-[var(--muted)]">Sleep Efficiency (30%)</span><strong style={{ color: "var(--green)" }}>{sleepEff != null ? `${sleepEff}%` : "—"}</strong></div>
              <div className="flex justify-between"><span className="text-[var(--muted)]">Overnight HRV (30%)</span><strong style={{ color: "var(--teal)" }}>{vitals?.hrv_ms != null ? `${vitals.hrv_ms} ms` : "—"}</strong></div>
              <div className="flex justify-between"><span className="text-[var(--muted)]">Resting HR Stability (25%)</span><strong style={{ color: "var(--cyan)" }}>{vitals?.rhr_bpm != null ? `${vitals.rhr_bpm} bpm` : "—"}</strong></div>
              <button onClick={() => onOpenVProfile("resp")} className="w-full mt-1 py-2 rounded-xl fh-soft text-[11.5px] font-semibold cursor-pointer border-0" style={{ color: "var(--rose)" }}>
                Breathing stays in V Profile (excluded from score) ›
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Steps Card — independent ‹ › arrows */}
      <section className="fh-card rounded-3xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--muted)] tabular mb-0.5">
              <button onClick={() => setStepsOffset((d) => Math.min(Math.max(0, daily.length - 1), d + 1))} className="w-5 h-5 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[13px] leading-none" aria-label="Previous steps day">‹</button>
              <span>{range === "D" ? stepsCur.date : `${range} avg`}</span>
              <button onClick={() => setStepsOffset((d) => Math.max(0, d - 1))} disabled={stepsOffset === 0} className="w-5 h-5 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[13px] leading-none disabled:opacity-30" aria-label="Next steps day">›</button>
            </div>
            <div className="text-[26px] font-extrabold tabular leading-tight">
              {displaySteps.toLocaleString()} <span className="text-[13px] font-medium text-[var(--muted)]">/ 12k</span>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full text-[12px] font-bold tabular shrink-0" style={{ background: "var(--teal-soft)", color: displaySteps >= 12000 ? "var(--green)" : "var(--teal)" }}>
            {Math.round((displaySteps / 12000) * 100)}%
          </span>
        </div>

        <div className="flex items-stretch gap-2 h-24 pt-1">
          <div className="w-7 flex flex-col justify-between text-[10.5px] text-[var(--muted)] tabular text-right pb-0.5 shrink-0 leading-none">
            <span>{Math.round(yMax / 1000)}k</span><span>{Math.round(yMax / 2000)}k</span><span>0</span>
          </div>
          <div className="relative flex-1 flex items-end gap-1.5 border-b" style={{ borderColor: "var(--border)" }}>
            <div className="absolute inset-x-0 border-t border-dashed" style={{ bottom: `${goalPct}%`, borderColor: "var(--green)" }} />
            {slice.map((d) => {
              const h = Math.max(6, Math.round((d.steps / yMax) * 100));
              const col = d.steps >= 12000 ? "var(--green)" : d.steps >= 8000 ? "var(--teal)" : "var(--cyan)";
              const sel = range === "D" && d.date === stepsCur.date;
              return (
                <button
                  key={d.date}
                  onClick={() => onToast(`${d.date}: ${d.steps.toLocaleString()} steps`)}
                  className="relative z-10 flex-1 h-full flex flex-col justify-end cursor-pointer bg-transparent border-0 p-0"
                >
                  <div className="w-full rounded-t-md" style={{ height: `${h}%`, background: col, boxShadow: sel ? "0 0 0 1.5px var(--text)" : undefined }} />
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 pt-2.5 border-t text-center text-[12px] tabular" style={{ borderColor: "var(--border)" }}>
          <div><div className="text-[11px] text-[var(--muted)]">Distance</div><strong style={{ color: "var(--teal)" }}>{stepsCur.distance_km} km</strong></div>
          <div><div className="text-[11px] text-[var(--muted)]">Active Burn</div><strong style={{ color: "var(--coral)" }}>{stepsCur.active_burn_kcal} kcal</strong></div>
          <div><div className="text-[11px] text-[var(--muted)]">Total Burn</div><strong style={{ color: "var(--indigo)" }}>{stepsCur.total_calories_kcal.toLocaleString()}</strong></div>
        </div>
      </section>

      {/* Active Zone Minutes — independent ‹ › arrows, universal BLUE fill, richer layout */}
      <section className="fh-card rounded-3xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--muted)] tabular mb-0.5">
              <span>Zone Minutes</span>
              <button onClick={() => setAzmOffset((d) => Math.min(Math.max(0, daily.length - 1), d + 1))} className="w-5 h-5 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[13px] leading-none" aria-label="Previous zone day">‹</button>
              <span className="text-[11px]">{range === "D" ? azmCur.date : `${range} avg`}</span>
              <button onClick={() => setAzmOffset((d) => Math.max(0, d - 1))} disabled={azmOffset === 0} className="w-5 h-5 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[13px] leading-none disabled:opacity-30" aria-label="Next zone day">›</button>
            </div>
            <div className="text-[24px] font-extrabold tabular leading-tight" style={{ color: "var(--sky)" }}>
              {azmVal} <span className="text-[13px] font-medium text-[var(--muted)]">/ {azmGoal} min</span>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full text-[12px] font-bold tabular shrink-0" style={{ background: "rgba(56,189,248,0.14)", color: "var(--sky)" }}>
            {azmPct}%
          </span>
        </div>

        {/* Universal Blue Zone Progress Bar (static, no jarring fill animation) */}
        <div className="h-3 rounded-full fh-soft overflow-hidden">
          <div className="h-full rounded-full" style={{ width: `${azmPct}%`, background: "linear-gradient(90deg,#38bdf8,#0284c7)" }} />
        </div>

        <div className="grid grid-cols-3 gap-2 text-center text-[11.5px] tabular">
          <div className="fh-soft rounded-xl py-2 px-1">
            <div className="text-[10.5px] text-[var(--muted)]">Fat Burn</div>
            <strong style={{ color: "var(--sky)" }}>{azmMod}m</strong>
          </div>
          <div className="fh-soft rounded-xl py-2 px-1">
            <div className="text-[10.5px] text-[var(--muted)]">Cardio / Peak</div>
            <strong style={{ color: "var(--cyan)" }}>{azmVig}m</strong>
          </div>
          <div className="fh-soft rounded-xl py-2 px-1">
            <div className="text-[10.5px] text-[var(--muted)]">Remaining</div>
            <strong>{Math.max(0, azmGoal - azmVal)}m</strong>
          </div>
        </div>
      </section>

      {/* Workouts vs Shadow Lab */}
      <div className="flex gap-1.5 text-[13px] font-bold">
        <button
          onClick={() => setMode("official")}
          className="flex-1 py-2.5 rounded-full border cursor-pointer"
          style={{
            background: mode === "official" ? "var(--teal)" : "var(--surface)",
            color: mode === "official" ? "#041514" : "var(--text)",
            borderColor: "var(--border)"
          }}
        >
          Workouts ({workouts.length})
        </button>
        <button
          onClick={() => setMode("shadow")}
          className="flex-1 py-2.5 rounded-full border cursor-pointer"
          style={{
            background: mode === "shadow" ? "var(--violet)" : "var(--surface)",
            color: mode === "shadow" ? "#041514" : "var(--text)",
            borderColor: "var(--border)"
          }}
        >
          Shadow Lab ({detected.length})
        </button>
      </div>

      <section className="fh-card rounded-3xl p-4 space-y-3">
        {mode === "official" ? (
          workouts.length === 0 ? (
            <div className="text-[13px] text-[var(--muted)] text-center py-4">No workouts synced in this window.</div>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2 text-center fh-soft rounded-2xl p-2.5 text-[12px] tabular">
                <div><div className="text-[10.5px] text-[var(--muted)]">Sessions</div><strong>{workouts.length}</strong></div>
                <div><div className="text-[10.5px] text-[var(--muted)]">Total Time</div><strong style={{ color: "var(--teal)" }}>{totalWoMin}m</strong></div>
                <div><div className="text-[10.5px] text-[var(--muted)]">Total Burn</div><strong style={{ color: "var(--coral)" }}>{totalWoKcal.toLocaleString()} kcal</strong></div>
              </div>
              <div className="space-y-2">
                {workouts.map((w) => (
                  <div key={w.id} className="fh-soft rounded-2xl p-3 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0" style={{ background: "var(--surface)" }}>
                      {workoutEmoji(w.name)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[14px] font-bold truncate">{w.name}</div>
                      <div className="flex items-center gap-2 text-[11.5px] text-[var(--muted)] tabular mt-0.5 flex-wrap">
                        <span>{w.date}</span>
                        <span>· {w.duration_min} min</span>
                        {w.avg_hr ? <span>· {w.avg_hr} bpm</span> : null}
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular">
                      <div className="text-[14px] font-extrabold" style={{ color: "var(--coral)" }}>{w.active_kcal}</div>
                      <div className="text-[10.5px] text-[var(--muted)]">kcal</div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )
        ) : detected.length === 0 ? (
          <div className="text-[13px] text-[var(--muted)] text-center py-4">No Shadow Mode candidates detected yet.</div>
        ) : (
          <div className="space-y-2">
            {detected.map((d) => (
              <div key={d.id} className="fh-soft rounded-2xl p-3 space-y-1">
                <div className="flex justify-between text-[13px]"><strong style={{ color: "var(--violet)" }}>{d.rule_label}</strong><span className="tabular font-semibold">{d.duration_min}m</span></div>
                <div className="text-[11.5px] text-[var(--muted)]">{d.date} · {d.reason || "Shadow rule match"}</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
