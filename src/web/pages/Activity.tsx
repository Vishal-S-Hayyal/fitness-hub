import React, { useEffect, useMemo, useState } from "react";
import { Activity as ActivityIcon, ArrowLeft, Bike, Dumbbell, Flame, Footprints, RotateCcw, Trees, Waves, X } from "lucide-react";
import { apiFetch } from "../lib/api";
import MetricBarChart, {
  buildCalendarSeries,
  fmtShortDate,
  type ChartRange
} from "../components/MetricBarChart";
import HeartRateZoneGraph, { type HrSample } from "../components/HeartRateZoneGraph";
import type { Route } from "../App";
import type { MetricKey } from "../components/MetricDetailView";

interface Props {
  refreshTick: number;
  onNavigate: (r: Route, sectionId?: string) => void;
  onOpenVProfile: (sub?: "hrv" | "rhr" | "spo2" | "temp" | "resp") => void;
  onOpenMetric?: (key: MetricKey) => void;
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

function WorkoutIcon({ name }: { name: string }) {
  const n = name.toLowerCase();
  const cls = "w-5 h-5";
  if (n.includes("walk") || n.includes("run") || n.includes("jog")) return <Footprints className={cls} />;
  if (n.includes("cycle") || n.includes("bike")) return <Bike className={cls} />;
  if (n.includes("swim")) return <Waves className={cls} />;
  if (n.includes("yard") || n.includes("garden") || n.includes("hike")) return <Trees className={cls} />;
  if (n.includes("cardio") || n.includes("hiit")) return <Flame className={cls} />;
  if (n.includes("weight") || n.includes("strength") || n.includes("lift")) return <Dumbbell className={cls} />;
  return <ActivityIcon className={cls} />;
}

function PeriodNav({
  offset,
  onPrev,
  onNext,
  onReset,
  size = "md"
}: {
  offset: number;
  onPrev: () => void;
  onNext: () => void;
  onReset: () => void;
  size?: "sm" | "md";
}) {
  const btn = size === "md" ? "w-9 h-9 text-[22px]" : "w-8 h-8 text-[18px]";
  return (
    <div className="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        onClick={onPrev}
        className={`${btn} rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 leading-none font-medium`}
        aria-label="Previous period"
      >
        ‹
      </button>
      <button
        type="button"
        onClick={onNext}
        disabled={offset === 0}
        className={`${btn} rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 leading-none font-medium disabled:opacity-30`}
        aria-label="Next period"
      >
        ›
      </button>
      <button
        type="button"
        onClick={onReset}
        disabled={offset === 0}
        className={`${size === "md" ? "w-9 h-9" : "w-8 h-8"} rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 disabled:opacity-30`}
        aria-label="Back to today"
        title="Back to today"
      >
        <RotateCcw className="w-4 h-4 text-[var(--muted)]" />
      </button>
    </div>
  );
}

export default function ActivityPage({ refreshTick, onOpenVProfile, onOpenMetric, onToast }: Props) {
  const [range, setRange] = useState<ChartRange>("D");
  const [mode, setMode] = useState<"official" | "shadow">("official");
  const [showAllWorkouts, setShowAllWorkouts] = useState(false);

  const [daily, setDaily] = useState<DailyRow[]>([]);
  const [workouts, setWorkouts] = useState<WorkoutRow[]>([]);
  const [detected, setDetected] = useState<DetectedRow[]>([]);
  const [readyOpen, setReadyOpen] = useState(false);
  const [selectedMetric, setSelectedMetric] = useState<"dist" | "active" | "total">("dist");
  const [selectedWorkout, setSelectedWorkout] = useState<WorkoutRow | null>(null);
  const [workoutHr, setWorkoutHr] = useState<HrSample[]>([]);

  // Independent period offsets per metric so each card browses freely
  const [stepsOffset, setStepsOffset] = useState(0);
  const [distOffset, setDistOffset] = useState(0);
  const [activeOffset, setActiveOffset] = useState(0);
  const [totalOffset, setTotalOffset] = useState(0);
  const [azmOffset, setAzmOffset] = useState(0);

  const [vitals, setVitals] = useState<{ hrv_ms: number | null; rhr_bpm: number | null } | null>(null);
  const [sleepEff, setSleepEff] = useState<number | null>(null);
  const [readiness, setReadiness] = useState<{
    score: number | null;
    label: string;
    confidence: "high" | "medium" | "low";
    data_coverage_pct: number;
    algorithm_version: string;
    components: Array<{ key: string; label: string; weight: number; value: number | null; unit: string; status: string }>;
  } | null>(null);

  // Always fetch up to 90 days so D/W/M/3M history is ready immediately
  useEffect(() => {
    apiFetch<{ daily: DailyRow[]; workouts: WorkoutRow[]; detected: DetectedRow[] }>("/api/activity?days=90")
      .then((res) => {
        setDaily(res.daily || []);
        setWorkouts(res.workouts || []);
        setDetected(res.detected || []);
      })
      .catch(() => {});
    apiFetch<{
      vitals: { hrv_ms: number | null; rhr_bpm: number | null } | null;
      sleep: { efficiency_pct: number } | null;
      readiness?: {
        score: number | null;
        label: string;
        confidence: "high" | "medium" | "low";
        data_coverage_pct: number;
        algorithm_version: string;
        components: Array<{ key: string; label: string; weight: number; value: number | null; unit: string; status: string }>;
      };
    }>("/api/today")
      .then((res) => {
        setVitals(res.vitals || null);
        setSleepEff(res.sleep?.efficiency_pct ?? null);
        setReadiness(res.readiness || null);
      })
      .catch(() => {});
  }, [refreshTick]);

  const maps = useMemo(() => {
    const steps = new Map<string, number>();
    const dist = new Map<string, number>();
    const active = new Map<string, number>();
    const total = new Map<string, number>();
    const azm = new Map<string, number>();
    for (const d of daily) {
      steps.set(d.date, d.steps || 0);
      dist.set(d.date, d.distance_km || 0);
      active.set(d.date, d.active_burn_kcal || 0);
      total.set(d.date, d.total_calories_kcal || 0);
      azm.set(d.date, d.active_zone_minutes || 0);
    }
    return { steps, dist, active, total, azm };
  }, [daily]);

  const STEP_GOAL = 12000;
  const DIST_GOAL = 8;
  const ACTIVE_GOAL = 600;
  const TOTAL_GOAL = 2700;
  const AZM_GOAL = 45;

  const stepsSeries = useMemo(
    () => buildCalendarSeries(maps.steps, range, stepsOffset, STEP_GOAL, (v) => Math.round(v).toLocaleString(), "steps"),
    [maps.steps, range, stepsOffset]
  );
  const distSeries = useMemo(
    () => buildCalendarSeries(maps.dist, range, distOffset, DIST_GOAL, (v) => v.toFixed(1), "km"),
    [maps.dist, range, distOffset]
  );
  const activeSeries = useMemo(
    () => buildCalendarSeries(maps.active, range, activeOffset, ACTIVE_GOAL, (v) => Math.round(v).toLocaleString(), "kcal"),
    [maps.active, range, activeOffset]
  );
  const totalSeries = useMemo(
    () => buildCalendarSeries(maps.total, range, totalOffset, TOTAL_GOAL, (v) => Math.round(v).toLocaleString(), "kcal"),
    [maps.total, range, totalOffset]
  );
  const azmSeries = useMemo(
    () => buildCalendarSeries(maps.azm, range, azmOffset, AZM_GOAL, (v) => String(Math.round(v)), "min"),
    [maps.azm, range, azmOffset]
  );

  const readyScore = readiness?.score ?? null;
  const readyLabel = readiness?.label ?? (readyScore == null ? "Insufficient data" : "Good to train");
  const readyCoverage = readiness?.data_coverage_pct ?? 0;
  const circ = 2 * Math.PI * 22;

  const visibleWorkouts = showAllWorkouts ? workouts : workouts.slice(0, 3);
  const resetAllOffsets = () => {
    setStepsOffset(0);
    setDistOffset(0);
    setActiveOffset(0);
    setTotalOffset(0);
    setAzmOffset(0);
  };

  return (
    <div className="space-y-4">
      {/* Static D / W / M / 3M Pill */}
      <div className="flex gap-1 p-1 rounded-full fh-card text-[14px] font-bold">
        {(["D", "W", "M", "3M"] as const).map((r) => (
          <button
            key={r}
            onClick={() => { setRange(r); resetAllOffsets(); }}
            className="flex-1 py-2.5 rounded-full cursor-pointer border-0"
            style={{ background: range === r ? "var(--sky)" : "transparent", color: range === r ? "#041514" : "var(--muted)" }}
          >
            {r}
          </button>
        ))}
      </div>

      {/* 1. STEPS CARD — Shifted to the VERY TOP */}
      <section id="steps" className="fh-card rounded-3xl p-4 space-y-4 transition-shadow">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onOpenMetric?.("steps")}
            className="min-w-0 text-left bg-transparent border-0 p-0 cursor-pointer"
          >
            <div className="text-[12.5px] font-bold uppercase tracking-wider" style={{ color: "var(--teal)" }}>Steps ›</div>
            <div className="text-[19px] font-bold tracking-tight leading-snug truncate" style={{ color: "var(--text)" }}>{stepsSeries.rangeLabel}</div>
          </button>
          <PeriodNav
            offset={stepsOffset}
            onPrev={() => setStepsOffset((o) => o + 1)}
            onNext={() => setStepsOffset((o) => Math.max(0, o - 1))}
            onReset={() => setStepsOffset(0)}
          />
        </div>

        <div className="space-y-1">
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <span className="text-[40px] font-extrabold tabular leading-none tracking-tight">
              {Math.round(range === "D" ? stepsSeries.selectedVal : stepsSeries.avgVal).toLocaleString()}
            </span>
            <span className="text-[15px] font-semibold text-[var(--muted)]">
              {range === "D" ? "/ 12,000 steps" : "steps / day (avg)"}
            </span>
          </div>
          <p className="text-[14px] text-[var(--muted)] leading-snug">
            {stepsSeries.daysWithData > 0 ? (
              <>
                Hit 12k goal on <strong className="text-[var(--text)]">{stepsSeries.goalCount}</strong> of {stepsSeries.daysWithData} day{stepsSeries.daysWithData === 1 ? "" : "s"} ·{" "}
                <strong className="text-[var(--text)]">{Math.round(stepsSeries.totalVal).toLocaleString()}</strong> total
              </>
            ) : (
              "No synced data in this window — tap ↻ above to pull 30 days."
            )}
          </p>
        </div>

        <MetricBarChart
          bars={stepsSeries.bars}
          goal={STEP_GOAL}
          yMax={stepsSeries.yMax}
          accent="#0d9488"
          accentPale="rgba(45,212,191,0.42)"
          formatY={(v) => Math.round(v).toLocaleString()}
          goalLabel="12,000"
          heightClass="h-44"
          onSwipePrev={() => setStepsOffset((o) => o + 1)}
          onSwipeNext={() => setStepsOffset((o) => Math.max(0, o - 1))}
          onSelectBar={(b) => {
            if (/^\d{4}-\d{2}-\d{2}$/.test(b.key)) {
              const todayIst = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
              const diffDays = Math.round((Date.parse(`${todayIst}T00:00:00Z`) - Date.parse(`${b.key}T00:00:00Z`)) / 86_400_000);
              if (diffDays >= 0) { setRange("D"); setStepsOffset(diffDays); return; }
            }
            onToast(b.label);
          }}
        />
      </section>

      {/* 2. Single-row 3 separate cards: Distance | Active Burn | Total Burn */}
      {(() => {
        const metrics = [
          {
            key: "dist" as const,
            title: "Distance",
            series: distSeries,
            offset: distOffset,
            setOffset: setDistOffset,
            goal: DIST_GOAL,
            unit: "km",
            goalText: "8 km",
            accent: "#0d9488",
            accentPale: "rgba(45,212,191,0.40)",
            fmt: (v: number) => v.toFixed(1)
          },
          {
            key: "active" as const,
            title: "Active Burn",
            series: activeSeries,
            offset: activeOffset,
            setOffset: setActiveOffset,
            goal: ACTIVE_GOAL,
            unit: "kcal",
            goalText: "600",
            accent: "#e05d2f",
            accentPale: "rgba(251,146,60,0.42)",
            fmt: (v: number) => Math.round(v).toLocaleString()
          },
          {
            key: "total" as const,
            title: "Total Burn",
            series: totalSeries,
            offset: totalOffset,
            setOffset: setTotalOffset,
            goal: TOTAL_GOAL,
            unit: "kcal",
            goalText: "2,700",
            accent: "#6366f1",
            accentPale: "rgba(129,140,248,0.42)",
            fmt: (v: number) => Math.round(v).toLocaleString()
          }
        ];
        const sel = metrics.find((x) => x.key === selectedMetric) || metrics[0];
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2.5">
              {metrics.map((m) => {
                const active = m.key === selectedMetric;
                const val = range === "D" ? m.series.selectedVal : m.series.avgVal;
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => {
                      setSelectedMetric(m.key);
                      if (onOpenMetric) {
                        onOpenMetric(m.key === "active" ? "active_burn" : m.key === "total" ? "total_burn" : "distance");
                      }
                    }}
                    className="fh-card rounded-3xl p-3.5 text-left cursor-pointer space-y-1.5"
                    style={{
                      borderColor: active ? m.accent : "var(--border)",
                      boxShadow: active ? `0 0 0 1px ${m.accent}` : undefined
                    }}
                  >
                    <div className="text-[11.5px] font-bold uppercase tracking-wide truncate" style={{ color: m.accent }}>
                      {m.title}
                    </div>
                    <div className="text-[22px] font-extrabold tabular leading-none tracking-tight">
                      {m.fmt(val)}
                    </div>
                    <div className="text-[11.5px] font-medium text-[var(--muted)] truncate">
                      {range === "D" ? m.unit : `${m.unit} avg`}
                    </div>
                  </button>
                );
              })}
            </div>

            <section className="fh-card rounded-3xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-bold uppercase tracking-wider" style={{ color: sel.accent }}>{sel.title}</div>
                  <div className="text-[17px] font-bold truncate">{sel.series.rangeLabel}</div>
                </div>
                <PeriodNav
                  size="sm"
                  offset={sel.offset}
                  onPrev={() => sel.setOffset((o) => o + 1)}
                  onNext={() => sel.setOffset((o) => Math.max(0, o - 1))}
                  onReset={() => sel.setOffset(0)}
                />
              </div>
              {range !== "D" ? (
                <MetricBarChart
                  bars={sel.series.bars}
                  goal={sel.goal}
                  yMax={sel.series.yMax}
                  accent={sel.accent}
                  accentPale={sel.accentPale}
                  formatY={sel.fmt}
                  goalLabel={sel.goalText}
                  heightClass="h-36"
                  compact
                  onSwipePrev={() => sel.setOffset((o) => o + 1)}
                  onSwipeNext={() => sel.setOffset((o) => Math.max(0, o - 1))}
                  onSelectBar={(b) => {
                    if (/^\d{4}-\d{2}-\d{2}$/.test(b.key)) {
                      const todayIst = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
                      const diffDays = Math.round((Date.parse(`${todayIst}T00:00:00Z`) - Date.parse(`${b.key}T00:00:00Z`)) / 86_400_000);
                      if (diffDays >= 0) { setRange("D"); sel.setOffset(diffDays); return; }
                    }
                    onToast(b.label);
                  }}
                />
              ) : (
                <div className="flex items-baseline gap-2">
                  <span className="text-[32px] font-extrabold tabular leading-none">{sel.fmt(sel.series.selectedVal)}</span>
                  <span className="text-[15px] font-semibold text-[var(--muted)]">{sel.unit} · goal {sel.goalText}</span>
                </div>
              )}
            </section>
          </div>
        );
      })()}

      {/* 3. Readiness Card — moved BELOW Steps & Distance/Active/Total Burn */}
      <section
        id="readiness"
        onClick={() => setReadyOpen((v) => !v)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setReadyOpen((v) => !v); }}
        className="fh-card rounded-3xl p-4 space-y-3 cursor-pointer transition-shadow"
        style={{ background: "linear-gradient(135deg,rgba(139,92,246,0.14),rgba(236,72,153,0.08))", borderColor: "rgba(139,92,246,0.34)" }}
      >
        <div className="flex items-center gap-3.5">
          <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
            <svg viewBox="0 0 56 56" className="w-16 h-16 -rotate-90">
              <defs>
                <linearGradient id="actReadyGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#a78bfa" />
                  <stop offset="55%" stopColor="#c084fc" />
                  <stop offset="100%" stopColor="#f472b6" />
                </linearGradient>
              </defs>
              <circle cx="28" cy="28" r="22" fill="none" stroke="var(--surface-2)" strokeWidth="5.5" />
              <circle cx="28" cy="28" r="22" fill="none" stroke="url(#actReadyGrad)" strokeWidth="5.5" strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - (readyScore ?? 0) / 100)} />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
              <span className="text-[19px] font-black tabular" style={{ color: "#a78bfa" }}>{readyScore ?? "—"}</span>
              <span className="text-[12px] font-bold uppercase tracking-wider text-[var(--muted)] mt-0.5">ready</span>
            </div>
          </div>
          <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onOpenMetric?.("readiness"); }}
              className="min-w-0 text-left bg-transparent border-0 p-0 cursor-pointer"
            >
              <div className="text-[18px] font-bold truncate" style={{ color: "#a78bfa" }}>Readiness · {readyLabel} ›</div>
              <div className="text-[13px] text-[var(--muted)] truncate">
                {readiness ? `${readyCoverage}% data coverage · ${readiness.confidence} confidence` : "Sleep, HRV & RHR drivers"}
              </div>
            </button>
            <span className="text-[14px] font-bold px-3 py-1 rounded-full fh-soft text-[var(--muted)] shrink-0">{readyOpen ? "▴" : "▾"}</span>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center text-[14px] tabular" onClick={(e) => e.stopPropagation()}>
          <div className="fh-soft rounded-xl py-2.5 px-1"><span className="text-[var(--muted)] text-[12.5px] block">Sleep</span><strong style={{ color: "#a78bfa" }}>{sleepEff != null ? `${sleepEff}%` : "—"}</strong></div>
          <button onClick={() => onOpenVProfile("hrv")} className="fh-soft rounded-xl py-2.5 px-1 cursor-pointer border-0"><span className="text-[var(--muted)] text-[12.5px] block">HRV</span><strong style={{ color: "#c084fc" }}>{vitals?.hrv_ms != null ? `${vitals.hrv_ms}ms` : "—"}</strong></button>
          <button onClick={() => onOpenVProfile("rhr")} className="fh-soft rounded-xl py-2.5 px-1 cursor-pointer border-0"><span className="text-[var(--muted)] text-[12.5px] block">RHR</span><strong style={{ color: "#f472b6" }}>{vitals?.rhr_bpm ?? "—"}</strong></button>
        </div>
        <div className={`acc-wrap ${readyOpen ? "open" : ""}`} onClick={(e) => e.stopPropagation()}>
          <div className="acc-inner">
            <div className="pt-3 border-t space-y-2 text-[14px]" style={{ borderColor: "var(--border)" }}>
              <div className="flex justify-between"><span className="text-[var(--muted)]">Sleep Efficiency (35%)</span><strong style={{ color: "#a78bfa" }}>{sleepEff != null ? `${sleepEff}%` : "—"}</strong></div>
              <div className="flex justify-between"><span className="text-[var(--muted)]">Overnight HRV (35%)</span><strong style={{ color: "#c084fc" }}>{vitals?.hrv_ms != null ? `${vitals.hrv_ms} ms` : "—"}</strong></div>
              <div className="flex justify-between"><span className="text-[var(--muted)]">Resting HR (20%)</span><strong style={{ color: "#f472b6" }}>{vitals?.rhr_bpm != null ? `${vitals.rhr_bpm} bpm` : "—"}</strong></div>
              <div className="text-[11.5px] text-[var(--muted)] pt-1">
                Model: <code>{readiness?.algorithm_version ?? "readiness-v2"}</code> · Wellness indicator only, not medical advice.
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Zone Minutes — universal BLUE, circular arc ring on D, omni-clickable to drill-down */}
      <section
        id="zone"
        onClick={() => onOpenMetric?.("zone_min")}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onOpenMetric?.("zone_min"); }}
        className="fh-card rounded-3xl p-4 space-y-3 cursor-pointer transition-shadow"
        style={{
          background: "linear-gradient(145deg, rgba(56,189,248,0.12) 0%, var(--surface) 64%)",
          borderColor: "rgba(56,189,248,0.28)"
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[12.5px] font-bold uppercase tracking-wider" style={{ color: "var(--sky)" }}>Active Zone Min ›</div>
            <div className="text-[14px] font-semibold text-[var(--muted)] truncate">{azmSeries.rangeLabel}</div>
          </div>
          <div onClick={(e) => e.stopPropagation()}>
            <PeriodNav
              size="sm"
              offset={azmOffset}
              onPrev={() => setAzmOffset((o) => o + 1)}
              onNext={() => setAzmOffset((o) => Math.max(0, o - 1))}
              onReset={() => setAzmOffset(0)}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="text-[34px] font-extrabold tabular leading-none" style={{ color: "var(--sky)" }}>
                {Math.round(range === "D" ? azmSeries.selectedVal : azmSeries.avgVal)}
              </span>
              <span className="text-[14px] font-semibold text-[var(--muted)]">
                {range === "D" ? `/ ${AZM_GOAL} min` : "min / day (avg)"}
              </span>
            </div>
            <div className="text-[12.5px] text-[var(--muted)]">
              {range === "D"
                ? azmSeries.selectedVal >= AZM_GOAL
                  ? "Daily zone goal hit — tap for breakdown"
                  : `${Math.max(0, Math.round(AZM_GOAL - azmSeries.selectedVal))} min to daily goal`
                : `Goal met on ${azmSeries.goalCount} of ${azmSeries.bars.length} days`}
            </div>
          </div>

          <div className="relative w-14 h-14 shrink-0 flex items-center justify-center">
            <svg viewBox="0 0 56 56" className="w-14 h-14 -rotate-90">
              <circle cx="28" cy="28" r="22" fill="none" stroke="var(--surface-2)" strokeWidth="5.5" />
              <circle
                cx="28"
                cy="28"
                r="22"
                fill="none"
                stroke="#38bdf8"
                strokeWidth="5.5"
                strokeLinecap="round"
                strokeDasharray={2 * Math.PI * 22}
                strokeDashoffset={2 * Math.PI * 22 * (1 - Math.min(1, (range === "D" ? azmSeries.selectedVal : azmSeries.avgVal) / Math.max(1, AZM_GOAL)))}
                style={{ transition: "stroke-dashoffset 0.5s ease" }}
              />
            </svg>
            <span className="absolute text-[11px] font-black tabular" style={{ color: "#38bdf8" }}>
              {Math.min(100, Math.round(((range === "D" ? azmSeries.selectedVal : azmSeries.avgVal) / Math.max(1, AZM_GOAL)) * 100))}%
            </span>
          </div>
        </div>

        {range === "D" ? (
          <div className="h-2.5 rounded-full fh-soft overflow-hidden">
            <div
              className="h-full rounded-full"
              style={{
                width: `${Math.min(100, Math.round((azmSeries.selectedVal / AZM_GOAL) * 100))}%`,
                background: "linear-gradient(90deg,#38bdf8,#0284c7)"
              }}
            />
          </div>
        ) : (
          <div onClick={(e) => e.stopPropagation()}>
            <MetricBarChart
              bars={azmSeries.bars}
              goal={AZM_GOAL}
              yMax={azmSeries.yMax}
              accent="#0284c7"
              accentPale="rgba(56,189,248,0.42)"
              formatY={(v) => String(Math.round(v))}
              goalLabel={`${AZM_GOAL}m`}
              heightClass="h-32"
              compact
              onSwipePrev={() => setAzmOffset((o) => o + 1)}
              onSwipeNext={() => setAzmOffset((o) => Math.max(0, o - 1))}
              onSelectBar={(b) => {
                if (/^\d{4}-\d{2}-\d{2}$/.test(b.key)) {
                  const todayIst = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
                  const diffDays = Math.round((Date.parse(`${todayIst}T00:00:00Z`) - Date.parse(`${b.key}T00:00:00Z`)) / 86_400_000);
                  if (diffDays >= 0) { setRange("D"); setAzmOffset(diffDays); return; }
                }
                onToast(b.label);
              }}
            />
          </div>
        )}
      </section>

      {/* 5. Compact Modern Workouts / Shadow Lab (clean vector icons, no emoji bloat) */}
      <div className="flex gap-2 text-[14.5px] font-bold">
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
          Shadow ({detected.length})
        </button>
      </div>

      <section className="fh-card rounded-3xl p-4 space-y-2.5">
        {mode === "official" ? (
          workouts.length === 0 ? (
            <div className="text-[14.5px] text-[var(--muted)] text-center py-4">No workouts synced yet.</div>
          ) : (
            <>
              <div className="divide-y" style={{ borderColor: "var(--border)" }}>
                {visibleWorkouts.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => {
                      setSelectedWorkout(w);
                      setWorkoutHr([]);
                      apiFetch<{ samples: HrSample[] }>(`/api/heart-rate?date=${w.date}`)
                        .then((r) => setWorkoutHr(r.samples || []))
                        .catch(() => {});
                    }}
                    className="w-full py-3 first:pt-0 last:pb-0 flex items-center gap-3.5 text-left cursor-pointer bg-transparent border-0"
                  >
                    <div
                      className="w-11 h-11 rounded-full flex items-center justify-center shrink-0"
                      style={{ background: "var(--teal-soft)", color: "var(--teal)" }}
                    >
                      <WorkoutIcon name={w.name} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[16px] font-bold truncate">{w.name}</div>
                      <div className="text-[13.5px] text-[var(--muted)] tabular">
                        {fmtShortDate(w.date)} · {w.duration_min} min{w.avg_hr ? ` · ${w.avg_hr} bpm` : ""}
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular">
                      <div className="text-[16px] font-extrabold" style={{ color: "var(--coral)" }}>{w.active_kcal} kcal</div>
                      <div className="text-[12.5px] text-[var(--muted)]">Details ›</div>
                    </div>
                  </button>
                ))}
              </div>
              {workouts.length > 3 && (
                <button
                  onClick={() => setShowAllWorkouts((v) => !v)}
                  className="w-full py-2.5 rounded-2xl fh-soft text-[14px] font-semibold cursor-pointer border-0"
                  style={{ color: "var(--teal)" }}
                >
                  {showAllWorkouts ? "Show less" : `Show all ${workouts.length} workouts`}
                </button>
              )}
            </>
          )
        ) : detected.length === 0 ? (
          <div className="text-[14.5px] text-[var(--muted)] text-center py-4">No Shadow Mode candidates detected yet.</div>
        ) : (
          <div className="space-y-2.5">
            {detected.map((d) => (
              <div key={d.id} className="fh-soft rounded-2xl p-3.5 space-y-1">
                <div className="flex justify-between text-[15px]"><strong style={{ color: "var(--violet)" }}>{d.rule_label}</strong><span className="tabular font-semibold">{d.duration_min}m</span></div>
                <div className="text-[13.5px] text-[var(--muted)]">{fmtShortDate(d.date)} · {d.reason || "Shadow rule match"}</div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Google Health–style Clickable Workout Detail Sheet */}
      {selectedWorkout && (
        <div
          className="fixed inset-0 z-50 flex flex-col overflow-y-auto"
          style={{ background: "var(--bg)" }}
          role="dialog"
          aria-label={selectedWorkout.name}
        >
          <div className="max-w-md w-full mx-auto px-4 pt-4 pb-10 space-y-5">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setSelectedWorkout(null)}
                className="w-10 h-10 rounded-full fh-card inline-flex items-center justify-center cursor-pointer"
                aria-label="Back"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => setSelectedWorkout(null)}
                className="w-10 h-10 rounded-full fh-card inline-flex items-center justify-center cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-3">
                <div
                  className="w-12 h-12 rounded-full flex items-center justify-center shrink-0"
                  style={{ background: "var(--teal-soft)", color: "var(--teal)" }}
                >
                  <WorkoutIcon name={selectedWorkout.name} />
                </div>
                <div>
                  <h2 className="text-[28px] font-bold tracking-tight leading-tight">{selectedWorkout.name}</h2>
                  <div className="text-[14px] text-[var(--muted)]">{fmtShortDate(selectedWorkout.date)} · Synced from Google Health</div>
                </div>
              </div>
            </div>

            <div className="fh-card rounded-3xl p-4 divide-y" style={{ borderColor: "var(--border)" }}>
              <div className="py-3 first:pt-0 flex items-center justify-between">
                <span className="text-[15px] text-[var(--muted)]">Duration</span>
                <strong className="text-[22px] tabular">{selectedWorkout.duration_min}m</strong>
              </div>
              <div className="py-3 flex items-center justify-between">
                <span className="text-[15px] text-[var(--muted)]">Energy burned</span>
                <strong className="text-[22px] tabular" style={{ color: "var(--coral)" }}>{selectedWorkout.active_kcal} kcal</strong>
              </div>
              <div className="py-3 flex items-center justify-between">
                <span className="text-[15px] text-[var(--muted)]">Heart rate (avg)</span>
                <strong className="text-[22px] tabular">{selectedWorkout.avg_hr ? `${selectedWorkout.avg_hr} BPM` : "—"}</strong>
              </div>
              <div className="py-3 last:pb-0 flex items-center justify-between">
                <span className="text-[15px] text-[var(--muted)]">Heart rate (max)</span>
                <strong className="text-[22px] tabular">
                  {workoutHr.length > 0 ? `${Math.max(...workoutHr.map((h) => h.bpm))} BPM` : "—"}
                </strong>
              </div>
            </div>

            <div className="fh-card rounded-3xl p-4 space-y-3">
              <div className="text-[20px] font-bold">Heart-rate zones</div>
              <HeartRateZoneGraph samples={workoutHr} avgBpm={selectedWorkout.avg_hr || undefined} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
