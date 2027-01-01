import React, { useEffect, useMemo, useState } from "react";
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

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function parseYmd(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
}

function fmtShortDate(ymd: string): string {
  const dt = parseYmd(ymd);
  return `${dt.getUTCDate()} ${MONTHS_SHORT[dt.getUTCMonth()]}`;
}

function fmtRangeHeader(startYmd: string, endYmd: string, isMonths = false): string {
  if (!startYmd || !endYmd) return "Today";
  const a = parseYmd(startYmd);
  const b = parseYmd(endYmd);
  if (isMonths) {
    return `${MONTHS_SHORT[a.getUTCMonth()]} ${a.getUTCFullYear()}–${MONTHS_SHORT[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
  }
  if (a.getUTCFullYear() === b.getUTCFullYear()) {
    if (a.getUTCMonth() === b.getUTCMonth()) {
      return `${a.getUTCDate()}–${b.getUTCDate()} ${MONTHS_SHORT[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
    }
    return `${a.getUTCDate()} ${MONTHS_SHORT[a.getUTCMonth()]}–${b.getUTCDate()} ${MONTHS_SHORT[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
  }
  return `${a.getUTCDate()} ${MONTHS_SHORT[a.getUTCMonth()]} ${a.getUTCFullYear()}–${b.getUTCDate()} ${MONTHS_SHORT[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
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

function GoalBadge() {
  return (
    <span
      className="inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-black leading-none shrink-0"
      style={{ background: "#4ade80", color: "#052e16" }}
      aria-label="Goal met"
    >
      ✓
    </span>
  );
}

export default function ActivityPage({ refreshTick, onOpenVProfile, onToast }: Props) {
  const [range, setRange] = useState<"D" | "W" | "M" | "3M">("M");
  const [mode, setMode] = useState<"official" | "shadow">("official");
  const [daily, setDaily] = useState<DailyRow[]>([]);
  const [workouts, setWorkouts] = useState<WorkoutRow[]>([]);
  const [detected, setDetected] = useState<DetectedRow[]>([]);
  const [readyOpen, setReadyOpen] = useState(false);

  // Always allow browsing at least 30 days back independently per metric
  const [stepsOffset, setStepsOffset] = useState(0);
  const [azmOffset, setAzmOffset] = useState(0);

  const [vitals, setVitals] = useState<{ hrv_ms: number | null; rhr_bpm: number | null } | null>(null);
  const [sleepEff, setSleepEff] = useState<number | null>(null);

  const fetchDays = range === "3M" ? 90 : 30;

  useEffect(() => {
    apiFetch<{ daily: DailyRow[]; workouts: WorkoutRow[]; detected: DetectedRow[] }>(`/api/activity?days=${fetchDays}`)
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
  }, [fetchDays, refreshTick]);

  const emptyDay: DailyRow = { date: "Today", steps: 0, distance_km: 0, active_minutes: 0, active_zone_minutes: 0, active_burn_kcal: 0, total_calories_kcal: 0 };
  const stepsCur = daily[Math.max(0, daily.length - 1 - stepsOffset)] || emptyDay;
  const azmCur = daily[Math.max(0, daily.length - 1 - azmOffset)] || emptyDay;

  const STEP_GOAL = 12000;
  const AZM_GOAL = 45;

  // Build chart slice depending on D / W / M / 3M
  const stepsChart = useMemo(() => {
    if (!daily.length) {
      return {
        bars: [] as Array<{ key: string; label: string; value: number; subLabel?: string; met: boolean; selected?: boolean }>,
        rangeLabel: "No data yet",
        heroVal: 0,
        heroUnit: "steps",
        goalDays: 0,
        totalSteps: 0,
        yMax: STEP_GOAL,
        midVal: Math.round(STEP_GOAL / 2)
      };
    }

    if (range === "D") {
      // Show 15-day bar context centered up to today, highlighting selected day
      const slice = daily.slice(-15);
      const yMax = Math.max(STEP_GOAL * 1.15, ...slice.map((d) => d.steps));
      const bars = slice.map((d, i) => {
        const dt = parseYmd(d.date);
        const showLabel = i === 0 || i === slice.length - 1 || i % 3 === 0;
        return {
          key: d.date,
          label: `${fmtShortDate(d.date)}: ${d.steps.toLocaleString()} steps`,
          value: d.steps,
          subLabel: showLabel ? `${dt.getUTCDate()}` : undefined,
          met: d.steps >= STEP_GOAL,
          selected: d.date === stepsCur.date
        };
      });
      return {
        bars,
        rangeLabel: stepsCur.date !== "Today" ? `${fmtShortDate(stepsCur.date)} ${parseYmd(stepsCur.date).getUTCFullYear()}` : "Today",
        heroVal: stepsCur.steps,
        heroUnit: "/ 12,000 steps",
        goalDays: slice.filter((d) => d.steps >= STEP_GOAL).length,
        totalSteps: slice.reduce((s, d) => s + d.steps, 0),
        yMax,
        midVal: Math.round(yMax / 2)
      };
    }

    if (range === "W" || range === "M") {
      const winSize = range === "W" ? 7 : 30;
      const slice = daily.slice(-winSize);
      const avg = Math.round(slice.reduce((s, d) => s + d.steps, 0) / Math.max(1, slice.length));
      const yMax = Math.max(STEP_GOAL * 1.15, ...slice.map((d) => d.steps));
      const bars = slice.map((d, i) => {
        const dt = parseYmd(d.date);
        const showLabel =
          range === "W"
            ? true
            : i === 0 || i === slice.length - 1 || dt.getUTCDate() === 1 || dt.getUTCDate() === 10 || dt.getUTCDate() === 20;
        return {
          key: d.date,
          label: `${fmtShortDate(d.date)}: ${d.steps.toLocaleString()} steps`,
          value: d.steps,
          subLabel: showLabel ? (range === "W" ? DAYS_SHORT[dt.getUTCDay()] : `${dt.getUTCDate()}`) : undefined,
          met: d.steps >= STEP_GOAL
        };
      });
      return {
        bars,
        rangeLabel: fmtRangeHeader(slice[0].date, slice[slice.length - 1].date),
        heroVal: avg,
        heroUnit: "steps per day (avg)",
        goalDays: slice.filter((d) => d.steps >= STEP_GOAL).length,
        totalSteps: slice.reduce((s, d) => s + d.steps, 0),
        yMax,
        midVal: Math.round(yMax / 2)
      };
    }

    // 3M: group into weekly average pill bars with month labels at bottom + goal badges
    const weeks: Array<{ start: string; end: string; days: DailyRow[] }> = [];
    for (let i = 0; i < daily.length; i += 7) {
      const chunk = daily.slice(i, i + 7);
      if (chunk.length) weeks.push({ start: chunk[0].date, end: chunk[chunk.length - 1].date, days: chunk });
    }
    const wkAvgs = weeks.map((w) => Math.round(w.days.reduce((s, d) => s + d.steps, 0) / w.days.length));
    const yMax = Math.max(STEP_GOAL * 1.15, ...wkAvgs);
    let lastMonth = -1;
    const bars = weeks.map((w, i) => {
      const dt = parseYmd(w.start);
      const m = dt.getUTCMonth();
      const showLabel = m !== lastMonth;
      lastMonth = m;
      return {
        key: w.start,
        label: `${fmtRangeHeader(w.start, w.end)}: ${wkAvgs[i].toLocaleString()} avg`,
        value: wkAvgs[i],
        subLabel: showLabel ? MONTHS_LONG[m].slice(0, 3) : undefined,
        met: wkAvgs[i] >= STEP_GOAL
      };
    });
    const avgAll = Math.round(daily.reduce((s, d) => s + d.steps, 0) / Math.max(1, daily.length));
    return {
      bars,
      rangeLabel: fmtRangeHeader(daily[0].date, daily[daily.length - 1].date, true),
      heroVal: avgAll,
      heroUnit: "steps per day (avg)",
      goalDays: daily.filter((d) => d.steps >= STEP_GOAL).length,
      totalSteps: daily.reduce((s, d) => s + d.steps, 0),
      yMax,
      midVal: Math.round(yMax / 2)
    };
  }, [daily, range, stepsCur.date, stepsCur.steps]);

  // Weekly Daily Average breakdown rows (like Google Health screenshots)
  const weeklyRows = useMemo(() => {
    if (!daily.length) return [];
    const rev = [...daily].reverse();
    const groups: Array<{ title: string; avg: number; met: boolean }> = [];
    for (let i = 0; i < Math.min(28, rev.length); i += 7) {
      const chunk = rev.slice(i, i + 7);
      const avg = Math.round(chunk.reduce((s, d) => s + d.steps, 0) / chunk.length);
      const start = chunk[chunk.length - 1].date;
      const end = chunk[0].date;
      groups.push({
        title: i === 0 ? "This week" : fmtRangeHeader(start, end),
        avg,
        met: avg >= STEP_GOAL
      });
    }
    return groups;
  }, [daily]);

  const goalLinePct = Math.min(92, Math.max(8, Math.round((STEP_GOAL / Math.max(1, stepsChart.yMax)) * 100)));

  const azmSlice = range === "W" ? daily.slice(-7) : range === "M" ? daily.slice(-30) : daily;
  const azmVal = range === "D"
    ? azmCur.active_zone_minutes
    : azmSlice.length ? Math.round(azmSlice.reduce((s, d) => s + d.active_zone_minutes, 0) / azmSlice.length) : 0;
  const azmPct = Math.min(100, Math.round((azmVal / AZM_GOAL) * 100));
  const azmMod = Math.round(azmVal * 0.65);
  const azmVig = Math.max(0, azmVal - azmMod);

  const readyScore = sleepEff ? Math.min(95, Math.round(sleepEff * 0.8)) : 76;
  const circ = 2 * Math.PI * 22;

  const totalWoKcal = workouts.reduce((s, w) => s + (w.active_kcal || 0), 0);
  const totalWoMin = workouts.reduce((s, w) => s + (w.duration_min || 0), 0);

  return (
    <div className="space-y-4">
      {/* Static D / W / M / 3M Pill */}
      <div className="flex gap-1 p-1 rounded-full fh-card text-[13px] font-bold">
        {(["D", "W", "M", "3M"] as const).map((r) => (
          <button
            key={r}
            onClick={() => { setRange(r); setStepsOffset(0); setAzmOffset(0); }}
            className="flex-1 py-2 rounded-full cursor-pointer border-0"
            style={{ background: range === r ? "var(--sky)" : "transparent", color: range === r ? "#041514" : "var(--muted)" }}
          >
            {r}
          </button>
        ))}
      </div>

      {/* Expanded Readiness View — omni-clickable */}
      <section
        onClick={() => setReadyOpen((v) => !v)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setReadyOpen((v) => !v); }}
        className="fh-card rounded-3xl p-4 space-y-3 cursor-pointer"
        style={{ background: "linear-gradient(135deg,rgba(99,102,241,0.08),rgba(16,185,129,0.07))", borderColor: "rgba(99,102,241,0.22)" }}
      >
        <div className="flex items-center gap-3.5">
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
              <span className="text-[17px] font-black tabular" style={{ color: "var(--indigo)" }}>{readyScore}</span>
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)] mt-0.5">ready</span>
            </div>
          </div>
          <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[16px] font-bold truncate" style={{ color: "var(--indigo)" }}>Readiness · Good to train</div>
              <div className="text-[13px] text-[var(--muted)] truncate">Sleep, HRV &amp; RHR drivers</div>
            </div>
            <span className="text-[13px] font-bold px-2.5 py-1 rounded-full fh-soft text-[var(--muted)] shrink-0">{readyOpen ? "▴" : "▾"}</span>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center text-[13px] tabular" onClick={(e) => e.stopPropagation()}>
          <div className="fh-soft rounded-xl py-2.5 px-1"><span className="text-[var(--muted)]">Sleep</span> <strong style={{ color: "var(--green)" }}>{sleepEff != null ? `${sleepEff}%` : "—"}</strong></div>
          <button onClick={() => onOpenVProfile("hrv")} className="fh-soft rounded-xl py-2.5 px-1 cursor-pointer border-0"><span className="text-[var(--muted)]">HRV</span> <strong style={{ color: "var(--teal)" }}>{vitals?.hrv_ms != null ? `${vitals.hrv_ms}ms` : "—"}</strong></button>
          <button onClick={() => onOpenVProfile("rhr")} className="fh-soft rounded-xl py-2.5 px-1 cursor-pointer border-0"><span className="text-[var(--muted)]">RHR</span> <strong style={{ color: "var(--cyan)" }}>{vitals?.rhr_bpm ?? "—"}</strong></button>
        </div>
        <div className={`acc-wrap ${readyOpen ? "open" : ""}`} onClick={(e) => e.stopPropagation()}>
          <div className="acc-inner">
            <div className="pt-3 border-t space-y-2 text-[13px]" style={{ borderColor: "var(--border)" }}>
              <div className="flex justify-between"><span className="text-[var(--muted)]">Sleep Efficiency (30%)</span><strong style={{ color: "var(--green)" }}>{sleepEff != null ? `${sleepEff}%` : "—"}</strong></div>
              <div className="flex justify-between"><span className="text-[var(--muted)]">Overnight HRV (30%)</span><strong style={{ color: "var(--teal)" }}>{vitals?.hrv_ms != null ? `${vitals.hrv_ms} ms` : "—"}</strong></div>
              <div className="flex justify-between"><span className="text-[var(--muted)]">Resting HR Stability (25%)</span><strong style={{ color: "var(--cyan)" }}>{vitals?.rhr_bpm != null ? `${vitals.rhr_bpm} bpm` : "—"}</strong></div>
              <button onClick={() => onOpenVProfile("resp")} className="w-full mt-1 py-2.5 rounded-xl fh-soft text-[12.5px] font-semibold cursor-pointer border-0" style={{ color: "var(--rose)" }}>
                Breathing stays in V Profile (excluded from score) ›
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Google Health–style Steps Card with Date/Month Axis + Right Y-Axis + Averages */}
      <section className="fh-card rounded-3xl p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[17px] font-bold tracking-tight leading-tight min-w-0">
            {stepsChart.rangeLabel}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => setStepsOffset((d) => Math.min(Math.max(0, daily.length - 1), d + 1))}
              className="w-8 h-8 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[18px] leading-none"
              aria-label="Previous steps day"
            >
              ‹
            </button>
            <button
              onClick={() => setStepsOffset((d) => Math.max(0, d - 1))}
              disabled={stepsOffset === 0}
              className="w-8 h-8 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[18px] leading-none disabled:opacity-30"
              aria-label="Next steps day"
            >
              ›
            </button>
          </div>
        </div>

        {/* Hero Avg Numeral + Friendly Summary */}
        <div className="space-y-1">
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="text-[34px] font-extrabold tabular leading-none tracking-tight">
              {stepsChart.heroVal.toLocaleString()}
            </span>
            <span className="text-[14px] font-semibold text-[var(--text)]">
              {stepsChart.heroUnit}
            </span>
          </div>
          <p className="text-[13px] text-[var(--muted)] leading-snug">
            Hit your 12k goal on <strong className="text-[var(--text)]">{stepsChart.goalDays}</strong> day{stepsChart.goalDays === 1 ? "" : "s"}, total <strong className="text-[var(--text)]">{stepsChart.totalSteps.toLocaleString()}</strong> steps
          </p>
        </div>

        {/* Pill-Rounded Bars + Right-Aligned Y-Axis + Bottom Date/Month Labels */}
        <div className="pt-1">
          <div className="flex items-stretch gap-2 h-36">
            <div className="relative flex-1 flex items-end gap-1 pb-0.5">
              {/* Goal line */}
              <div
                className="absolute inset-x-0 border-t"
                style={{ bottom: `${goalLinePct}%`, borderColor: "rgba(45,212,191,0.45)" }}
              />
              {stepsChart.bars.map((b) => {
                const h = Math.max(8, Math.round((b.value / Math.max(1, stepsChart.yMax)) * 100));
                const col = b.met ? "#0f766e" : "#2dd4bf";
                return (
                  <button
                    key={b.key}
                    onClick={() => onToast(b.label)}
                    className="relative z-10 flex-1 h-full flex flex-col justify-end items-center cursor-pointer bg-transparent border-0 p-0"
                    aria-label={b.label}
                  >
                    <div
                      className="w-full max-w-[22px] rounded-full relative flex justify-center"
                      style={{
                        height: `${h}%`,
                        background: col,
                        boxShadow: "selected" in b && b.selected ? "0 0 0 2px var(--text)" : undefined
                      }}
                    >
                      {range === "3M" && b.met && (
                        <span className="mt-1"><GoalBadge /></span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
            {/* Right-aligned Y-axis */}
            <div className="w-12 relative text-[11px] text-[var(--muted)] tabular text-left shrink-0 leading-none">
              <span className="absolute top-0">{Math.round(stepsChart.yMax).toLocaleString()}</span>
              <span className="absolute font-bold" style={{ bottom: `${goalLinePct}%`, transform: "translateY(50%)", color: "var(--teal)" }}>12,000</span>
              <span className="absolute bottom-0">0</span>
            </div>
          </div>
          {/* Bottom horizontal date / month range labels */}
          <div className="flex gap-1 pr-14 pt-1.5">
            {stepsChart.bars.map((b) => (
              <div key={b.key} className="flex-1 text-center text-[11px] font-medium text-[var(--muted)] tabular leading-none">
                {b.subLabel || ""}
              </div>
            ))}
          </div>
        </div>

        {/* Google Health Daily Average Breakdown */}
        {weeklyRows.length > 0 && (
          <div className="pt-2 space-y-2 border-t" style={{ borderColor: "var(--border)" }}>
            <div className="flex items-center justify-between text-[13.5px] font-semibold">
              <span className="text-[var(--muted)]">Weekly breakdown</span>
              <span>Daily average</span>
            </div>
            <div className="space-y-1.5">
              {weeklyRows.map((w) => (
                <div key={w.title} className="fh-soft rounded-2xl px-3.5 py-2.5 flex items-center justify-between">
                  <span className="text-[14px] font-medium">{w.title}</span>
                  <div className="flex items-center gap-2 tabular">
                    {w.met && <GoalBadge />}
                    <strong className="text-[18px] font-bold">{w.avg.toLocaleString()}</strong>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-3 gap-2 pt-2.5 border-t text-center tabular" style={{ borderColor: "var(--border)" }}>
          <div><div className="text-[11.5px] text-[var(--muted)]">Distance</div><strong className="text-[14px]" style={{ color: "var(--teal)" }}>{stepsCur.distance_km} km</strong></div>
          <div><div className="text-[11.5px] text-[var(--muted)]">Active Burn</div><strong className="text-[14px]" style={{ color: "var(--coral)" }}>{stepsCur.active_burn_kcal} kcal</strong></div>
          <div><div className="text-[11.5px] text-[var(--muted)]">Total Burn</div><strong className="text-[14px]" style={{ color: "var(--indigo)" }}>{stepsCur.total_calories_kcal.toLocaleString()}</strong></div>
        </div>
      </section>

      {/* Active Zone Minutes — independent ‹ › arrows (30 days!), universal BLUE fill */}
      <section className="fh-card rounded-3xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--muted)] tabular mb-1">
              <span>Zone Minutes</span>
              <button onClick={() => setAzmOffset((d) => Math.min(Math.max(0, daily.length - 1), d + 1))} className="w-6 h-6 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[15px] leading-none" aria-label="Previous zone day">‹</button>
              <span className="text-[12px]">{range === "D" ? fmtShortDate(azmCur.date) : `${range} avg`}</span>
              <button onClick={() => setAzmOffset((d) => Math.max(0, d - 1))} disabled={azmOffset === 0} className="w-6 h-6 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[15px] leading-none disabled:opacity-30" aria-label="Next zone day">›</button>
            </div>
            <div className="text-[28px] font-extrabold tabular leading-tight" style={{ color: "var(--sky)" }}>
              {azmVal} <span className="text-[14px] font-medium text-[var(--muted)]">/ {AZM_GOAL} min</span>
            </div>
          </div>
          <span className="px-3 py-1 rounded-full text-[13px] font-bold tabular shrink-0" style={{ background: "rgba(56,189,248,0.14)", color: "var(--sky)" }}>
            {azmPct}%
          </span>
        </div>

        <div className="h-3 rounded-full fh-soft overflow-hidden">
          <div className="h-full rounded-full" style={{ width: `${azmPct}%`, background: "linear-gradient(90deg,#38bdf8,#0284c7)" }} />
        </div>

        <div className="grid grid-cols-3 gap-2 text-center text-[13px] tabular">
          <div className="fh-soft rounded-xl py-2.5 px-1">
            <div className="text-[11.5px] text-[var(--muted)]">Fat Burn</div>
            <strong style={{ color: "var(--sky)" }}>{azmMod}m</strong>
          </div>
          <div className="fh-soft rounded-xl py-2.5 px-1">
            <div className="text-[11.5px] text-[var(--muted)]">Cardio / Peak</div>
            <strong style={{ color: "var(--cyan)" }}>{azmVig}m</strong>
          </div>
          <div className="fh-soft rounded-xl py-2.5 px-1">
            <div className="text-[11.5px] text-[var(--muted)]">Remaining</div>
            <strong>{Math.max(0, AZM_GOAL - azmVal)}m</strong>
          </div>
        </div>
      </section>

      {/* Workouts vs Shadow Lab */}
      <div className="flex gap-2 text-[14px] font-bold">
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
            <div className="text-[14px] text-[var(--muted)] text-center py-4">No workouts synced in this window.</div>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2 text-center fh-soft rounded-2xl p-3 text-[13.5px] tabular">
                <div><div className="text-[11.5px] text-[var(--muted)]">Sessions</div><strong>{workouts.length}</strong></div>
                <div><div className="text-[11.5px] text-[var(--muted)]">Total Time</div><strong style={{ color: "var(--teal)" }}>{totalWoMin}m</strong></div>
                <div><div className="text-[11.5px] text-[var(--muted)]">Total Burn</div><strong style={{ color: "var(--coral)" }}>{totalWoKcal.toLocaleString()} kcal</strong></div>
              </div>
              <div className="space-y-2.5">
                {workouts.map((w) => (
                  <div key={w.id} className="fh-soft rounded-2xl p-3.5 flex items-center gap-3">
                    <div className="w-11 h-11 rounded-2xl flex items-center justify-center text-xl shrink-0" style={{ background: "var(--surface)" }}>
                      {workoutEmoji(w.name)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[15px] font-bold truncate">{w.name}</div>
                      <div className="flex items-center gap-2 text-[12.5px] text-[var(--muted)] tabular mt-0.5 flex-wrap">
                        <span>{fmtShortDate(w.date)}</span>
                        <span>· {w.duration_min} min</span>
                        {w.avg_hr ? <span>· {w.avg_hr} bpm</span> : null}
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular">
                      <div className="text-[16px] font-extrabold" style={{ color: "var(--coral)" }}>{w.active_kcal}</div>
                      <div className="text-[11.5px] text-[var(--muted)]">kcal</div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )
        ) : detected.length === 0 ? (
          <div className="text-[14px] text-[var(--muted)] text-center py-4">No Shadow Mode candidates detected yet.</div>
        ) : (
          <div className="space-y-2.5">
            {detected.map((d) => (
              <div key={d.id} className="fh-soft rounded-2xl p-3.5 space-y-1">
                <div className="flex justify-between text-[14px]"><strong style={{ color: "var(--violet)" }}>{d.rule_label}</strong><span className="tabular font-semibold">{d.duration_min}m</span></div>
                <div className="text-[12.5px] text-[var(--muted)]">{fmtShortDate(d.date)} · {d.reason || "Shadow rule match"}</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
