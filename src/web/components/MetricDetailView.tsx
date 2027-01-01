import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Droplets,
  Flame,
  Footprints,
  HeartPulse,
  MessageSquare,
  MoonStar,
  RotateCcw,
  Route,
  Utensils,
  Zap
} from "lucide-react";
import { apiFetch, fmtHoursMin } from "../lib/api";
import MetricBarChart, {
  type ChartRange,
  addDaysYmd,
  buildCalendarSeries,
  fmtShortDate,
  todayIstYmd
} from "./MetricBarChart";
import SleepHypnogram, { type SleepChartData } from "./SleepHypnogram";

export type MetricKey =
  | "steps"
  | "distance"
  | "active_burn"
  | "total_burn"
  | "zone_min"
  | "sleep"
  | "calories_in"
  | "protein"
  | "water"
  | "hrv"
  | "rhr";

interface MetricMeta {
  title: string;
  unit: string;
  goalLabel: string;
  defaultGoal: number;
  accent: string;
  accentPale: string;
  goalMode: "target" | "cap" | "info";
  Icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  fmt: (v: number) => string;
}

const METRIC_META: Record<MetricKey, MetricMeta> = {
  steps: {
    title: "Steps",
    unit: "steps",
    goalLabel: "daily goal",
    defaultGoal: 12000,
    accent: "#38bdf8",
    accentPale: "rgba(56,189,248,0.28)",
    goalMode: "target",
    Icon: Footprints,
    fmt: (v) => Math.round(v).toLocaleString()
  },
  distance: {
    title: "Distance",
    unit: "km",
    goalLabel: "daily target",
    defaultGoal: 8,
    accent: "#60a5fa",
    accentPale: "rgba(96,165,250,0.28)",
    goalMode: "target",
    Icon: Route,
    fmt: (v) => v.toFixed(2)
  },
  active_burn: {
    title: "Active burn",
    unit: "kcal",
    goalLabel: "daily goal",
    defaultGoal: 500,
    accent: "#fb923c",
    accentPale: "rgba(251,146,60,0.28)",
    goalMode: "target",
    Icon: Flame,
    fmt: (v) => Math.round(v).toLocaleString()
  },
  total_burn: {
    title: "Energy burned",
    unit: "cal",
    goalLabel: "daily goal",
    defaultGoal: 2900,
    accent: "#2dd4bf",
    accentPale: "rgba(45,212,191,0.28)",
    goalMode: "target",
    Icon: Flame,
    fmt: (v) => Math.round(v).toLocaleString()
  },
  zone_min: {
    title: "Active zone min",
    unit: "min",
    goalLabel: "daily goal",
    defaultGoal: 35,
    accent: "#3b82f6",
    accentPale: "rgba(59,130,246,0.28)",
    goalMode: "target",
    Icon: Zap,
    fmt: (v) => String(Math.round(v))
  },
  sleep: {
    title: "Sleep",
    unit: "",
    goalLabel: "sleep goal",
    defaultGoal: 450,
    accent: "#818cf8",
    accentPale: "rgba(129,140,248,0.28)",
    goalMode: "target",
    Icon: MoonStar,
    fmt: (v) => fmtHoursMin(Math.round(v))
  },
  calories_in: {
    title: "Calories eaten",
    unit: "kcal",
    goalLabel: "daily cap",
    defaultGoal: 2100,
    accent: "#f59e0b",
    accentPale: "rgba(245,158,11,0.28)",
    goalMode: "cap",
    Icon: Utensils,
    fmt: (v) => Math.round(v).toLocaleString()
  },
  protein: {
    title: "Protein",
    unit: "g",
    goalLabel: "daily goal",
    defaultGoal: 120,
    accent: "#2dd4bf",
    accentPale: "rgba(45,212,191,0.28)",
    goalMode: "target",
    Icon: Utensils,
    fmt: (v) => `${Math.round(v)}g`
  },
  water: {
    title: "Hydration",
    unit: "ml",
    goalLabel: "daily goal",
    defaultGoal: 3250,
    accent: "#38bdf8",
    accentPale: "rgba(56,189,248,0.28)",
    goalMode: "target",
    Icon: Droplets,
    fmt: (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)} L` : `${Math.round(v)} ml`)
  },
  hrv: {
    title: "Overnight HRV",
    unit: "ms",
    goalLabel: "baseline",
    defaultGoal: 0,
    accent: "#c084fc",
    accentPale: "rgba(192,132,252,0.28)",
    goalMode: "info",
    Icon: HeartPulse,
    fmt: (v) => v.toFixed(1)
  },
  rhr: {
    title: "Resting heart rate",
    unit: "bpm",
    goalLabel: "baseline",
    defaultGoal: 0,
    accent: "#fb7185",
    accentPale: "rgba(251,113,133,0.28)",
    goalMode: "info",
    Icon: Activity,
    fmt: (v) => String(Math.round(v))
  }
};

interface SleepRow extends SleepChartData {
  date: string;
  duration_min: number;
  efficiency_pct: number;
}

export default function MetricDetailView({
  metric,
  onClose,
  onAskCoach
}: {
  metric: MetricKey;
  onClose: () => void;
  onAskCoach: (prompt?: string) => void;
}) {
  const meta = METRIC_META[metric];
  const [range, setRange] = useState<ChartRange>("D");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [goal, setGoal] = useState(meta.defaultGoal);
  const [valueMap, setValueMap] = useState<Map<string, number>>(() => new Map());
  const [sleepByDate, setSleepByDate] = useState<Map<string, SleepRow>>(() => new Map());

  useEffect(() => {
    setRange("D");
    setOffset(0);
    setLoading(true);
    setGoal(meta.defaultGoal);

    const load = async () => {
      try {
        if (metric === "steps" || metric === "distance" || metric === "active_burn" || metric === "total_burn" || metric === "zone_min") {
          const [act, today] = await Promise.all([
            apiFetch<{
              daily: Array<{
                date: string;
                steps: number;
                distance_km: number;
                active_burn_kcal: number;
                total_calories_kcal: number;
                active_zone_minutes: number;
              }>;
            }>("/api/activity?days=365"),
            apiFetch<{
              goals?: {
                daily_steps?: number;
                daily_active_zone_min?: number;
                daily_active_burn_kcal?: number;
              };
            }>("/api/today").catch(() => ({ goals: undefined }))
          ]);
          const m = new Map<string, number>();
          for (const d of act.daily || []) {
            if (metric === "steps") m.set(d.date, Number(d.steps || 0));
            else if (metric === "distance") m.set(d.date, Number(d.distance_km || 0));
            else if (metric === "active_burn") m.set(d.date, Number(d.active_burn_kcal || 0));
            else if (metric === "total_burn") m.set(d.date, Number(d.total_calories_kcal || 0));
            else if (metric === "zone_min") m.set(d.date, Number(d.active_zone_minutes || 0));
          }
          setValueMap(m);
          if (metric === "steps" && today.goals?.daily_steps) setGoal(today.goals.daily_steps);
          if (metric === "zone_min" && today.goals?.daily_active_zone_min) setGoal(today.goals.daily_active_zone_min);
          if (metric === "active_burn" && today.goals?.daily_active_burn_kcal) setGoal(today.goals.daily_active_burn_kcal);
        } else if (metric === "sleep") {
          const [slp, today] = await Promise.all([
            apiFetch<{ sessions: SleepRow[] }>("/api/sleep?days=365"),
            apiFetch<{ goals?: { daily_sleep_hours?: number } }>("/api/today").catch(() => ({ goals: undefined }))
          ]);
          const map = new Map<string, SleepRow>();
          const vm = new Map<string, number>();
          for (const s of slp.sessions || []) {
            if (!map.has(s.date)) {
              map.set(s.date, s);
              const total = (s.deep_min || 0) + (s.rem_min || 0) + (s.light_min || 0) || s.duration_min || 0;
              vm.set(s.date, total);
            }
          }
          setSleepByDate(map);
          setValueMap(vm);
          if (today.goals?.daily_sleep_hours) setGoal(Math.round(today.goals.daily_sleep_hours * 60));
        } else if (metric === "calories_in" || metric === "protein" || metric === "water") {
          const res = await apiFetch<{
            daily: Array<{ date: string; calories_in: number; protein_g: number; water_ml: number }>;
            goals?: { daily_calories_cap?: number; daily_protein_g?: number; daily_water_ml?: number };
          }>("/api/diet/history?days=365");
          const m = new Map<string, number>();
          for (const d of res.daily || []) {
            if (metric === "calories_in") m.set(d.date, Number(d.calories_in || 0));
            else if (metric === "protein") m.set(d.date, Number(d.protein_g || 0));
            else if (metric === "water") m.set(d.date, Number(d.water_ml || 0));
          }
          setValueMap(m);
          if (metric === "calories_in" && res.goals?.daily_calories_cap) setGoal(res.goals.daily_calories_cap);
          if (metric === "protein" && res.goals?.daily_protein_g) setGoal(res.goals.daily_protein_g);
          if (metric === "water" && res.goals?.daily_water_ml) setGoal(res.goals.daily_water_ml);
        } else {
          const vit = await apiFetch<{
            vitals: Array<{ date: string; hrv_ms: number | null; rhr_bpm: number | null }>;
          }>("/api/vitals?days=365");
          const m = new Map<string, number>();
          for (const v of vit.vitals || []) {
            const val = metric === "hrv" ? v.hrv_ms : v.rhr_bpm;
            if (val != null && val > 0) m.set(v.date, Number(val));
          }
          setValueMap(m);
        }
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, [metric, meta.defaultGoal]);

  const series = useMemo(
    () => buildCalendarSeries(valueMap, range, offset, goal, meta.fmt, meta.unit),
    [valueMap, range, offset, goal, meta]
  );

  const selectedDate = addDaysYmd(todayIstYmd(), -offset);
  const selectedSleep = metric === "sleep" ? sleepByDate.get(selectedDate) : undefined;
  const heroVal = range === "D" ? series.selectedVal : series.avgVal;
  const pct = goal > 0 ? Math.min(100, Math.round((heroVal / goal) * 100)) : 0;
  const circ = 2 * Math.PI * 24;
  const remaining = goal > 0 ? goal - heroVal : 0;

  const statusLine = (() => {
    if (loading) return "Loading history…";
    if (goal <= 0 || meta.goalMode === "info") {
      return range === "D"
        ? `Recorded for ${offset === 0 ? "today" : fmtShortDate(selectedDate)}`
        : `${series.daysWithData} day${series.daysWithData === 1 ? "" : "s"} recorded in view`;
    }
    if (meta.goalMode === "cap") {
      if (remaining >= 0) return `${meta.fmt(remaining)} ${meta.unit} left under your ${meta.goalLabel}`;
      return `${meta.fmt(Math.abs(remaining))} ${meta.unit} over your ${meta.goalLabel}`;
    }
    if (remaining > 0) return `You're ${meta.fmt(remaining)} ${meta.unit} away from hitting your ${meta.goalLabel}`.replace(/\s+/g, " ").trim();
    return `Goal hit! (${pct}% of ${meta.goalLabel})`;
  })();

  const Icon = meta.Icon;
  const maxVal = useMemo(() => {
    let best = 0;
    for (const b of series.bars) if (b.value > best) best = b.value;
    return best;
  }, [series.bars]);

  return (
    <div className="fixed inset-0 z-40 overflow-y-auto" style={{ background: "var(--bg)" }}>
      <div className="max-w-md mx-auto min-h-screen px-4 pt-3 pb-24 space-y-5">
        {/* Top Push Header (Back Arrow + Title, NO Bottom Nav Bar) */}
        <header className="flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-full hover:bg-[var(--surface-2)] inline-flex items-center justify-center border-0 bg-transparent cursor-pointer shrink-0"
              style={{ color: "var(--text)" }}
              aria-label="Back"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h1 className="text-[22px] font-bold tracking-tight truncate">{meta.title}</h1>
          </div>
        </header>

        {/* Metric-Scoped D / W / M / 3M / Y Segmented Pill */}
        <div className="grid grid-cols-5 gap-1 p-1 rounded-full fh-card text-[13px] font-bold">
          {(["D", "W", "M", "3M", "Y"] as ChartRange[]).map((r) => {
            const active = range === r;
            return (
              <button
                key={r}
                type="button"
                onClick={() => { setRange(r); setOffset(0); }}
                className="py-2 rounded-full border-0 cursor-pointer transition-colors"
                style={{
                  background: active ? "#7dd3fc" : "transparent",
                  color: active ? "#082f49" : "var(--muted)"
                }}
              >
                {r}
              </button>
            );
          })}
        </div>

        {/* Date Label + < > ↺ Controls */}
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="text-[19px] font-bold tracking-tight truncate">
            {range === "D" ? (offset === 0 ? "Today" : fmtShortDate(selectedDate)) : series.rangeLabel}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setOffset((o) => o + 1)}
              className="w-9 h-9 rounded-full fh-soft inline-flex items-center justify-center border-0 cursor-pointer"
              aria-label="Previous"
            >
              <ChevronLeft className="w-4.5 h-4.5" />
            </button>
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => setOffset((o) => Math.max(0, o - 1))}
              className="w-9 h-9 rounded-full fh-soft inline-flex items-center justify-center border-0 cursor-pointer disabled:opacity-30"
              aria-label="Next"
            >
              <ChevronRight className="w-4.5 h-4.5" />
            </button>
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => setOffset(0)}
              className="w-9 h-9 rounded-full fh-soft inline-flex items-center justify-center border-0 cursor-pointer disabled:opacity-30"
              aria-label="Reset to today"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Hero Value + Goal Ring */}
        <section className="flex items-center justify-between gap-4 px-0.5">
          <div className="space-y-1 min-w-0">
            <div className="flex items-baseline gap-1.5 flex-wrap tabular">
              <span className="text-[34px] font-extrabold leading-none tracking-tight">
                {loading ? "—" : meta.fmt(heroVal)}
              </span>
              {goal > 0 ? (
                <span className="text-[14px] font-medium text-[var(--muted)]">
                  of {meta.fmt(goal)} {meta.unit}
                </span>
              ) : meta.unit ? (
                <span className="text-[14px] font-medium text-[var(--muted)]">{meta.unit}</span>
              ) : null}
            </div>
            <p className="text-[13.5px] text-[var(--muted)] leading-snug">{statusLine}</p>
          </div>

          <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
            <svg viewBox="0 0 60 60" className="w-16 h-16 -rotate-90">
              <circle cx="30" cy="30" r="24" fill="none" stroke="var(--surface-2)" strokeWidth="6" />
              <circle
                cx="30"
                cy="30"
                r="24"
                fill="none"
                stroke={meta.accent}
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={circ}
                strokeDashoffset={goal > 0 ? circ * (1 - pct / 100) : circ * 0.25}
                style={{ transition: "stroke-dashoffset 0.5s ease" }}
              />
            </svg>
            <Icon className="w-5 h-5 absolute" style={{ color: meta.accent }} />
          </div>
        </section>

        {/* Primary Interactive Visualization */}
        {metric === "sleep" && range === "D" ? (
          <section className="fh-card rounded-3xl p-4 space-y-4">
            {selectedSleep ? (
              <>
                <div className="flex items-center justify-between text-[13px]">
                  <span className="font-bold">Sleep Stages</span>
                  <span className="text-[var(--muted)] tabular">Efficiency {selectedSleep.efficiency_pct}%</span>
                </div>
                <SleepHypnogram sleep={selectedSleep} />
                <div className="grid grid-cols-4 gap-2 text-center text-[12px] tabular">
                  <div className="fh-soft rounded-xl py-2">
                    <div className="text-[var(--muted)]">Deep</div>
                    <strong style={{ color: "var(--deep)" }}>{fmtHoursMin(selectedSleep.deep_min)}</strong>
                  </div>
                  <div className="fh-soft rounded-xl py-2">
                    <div className="text-[var(--muted)]">REM</div>
                    <strong style={{ color: "var(--rem)" }}>{fmtHoursMin(selectedSleep.rem_min)}</strong>
                  </div>
                  <div className="fh-soft rounded-xl py-2">
                    <div className="text-[var(--muted)]">Light</div>
                    <strong style={{ color: "var(--light)" }}>{fmtHoursMin(selectedSleep.light_min)}</strong>
                  </div>
                  <div className="fh-soft rounded-xl py-2">
                    <div className="text-[var(--muted)]">Awake</div>
                    <strong style={{ color: "var(--awake)" }}>{fmtHoursMin(selectedSleep.awake_min)}</strong>
                  </div>
                </div>
              </>
            ) : (
              <div className="py-8 text-center text-[13.5px] text-[var(--muted)]">
                No sleep session recorded for {offset === 0 ? "today" : fmtShortDate(selectedDate)}.
              </div>
            )}
          </section>
        ) : (
          <section className="fh-card rounded-3xl p-4 space-y-2">
            <MetricBarChart
              bars={series.bars}
              goal={goal}
              yMax={series.yMax}
              accent={meta.accent}
              accentPale={meta.accentPale}
              formatY={(v) => meta.fmt(v)}
              goalLabel={goal > 0 ? meta.fmt(goal) : undefined}
              heightClass="h-52"
              onSwipePrev={() => setOffset((o) => o + 1)}
              onSwipeNext={() => setOffset((o) => Math.max(0, o - 1))}
              onSelectBar={(b) => {
                if (range === "W" || range === "M" || range === "D") {
                  const diff = Math.round((Date.parse(`${todayIstYmd()}T00:00:00Z`) - Date.parse(`${b.key}T00:00:00Z`)) / 86_400_000);
                  if (Number.isFinite(diff) && diff >= 0) {
                    setRange("D");
                    setOffset(diff);
                  }
                }
              }}
            />
            <div className="text-[11.5px] text-[var(--muted)] text-center pt-1">
              Swipe left/right to browse · tap a bar to inspect that day
            </div>
          </section>
        )}

        {/* Compact Summary Stats */}
        <section className="grid grid-cols-3 gap-2.5 text-center tabular">
          <div className="fh-card rounded-2xl p-3">
            <div className="text-[11.5px] text-[var(--muted)]">Average</div>
            <div className="text-[15px] font-extrabold mt-0.5">{series.daysWithData ? meta.fmt(series.avgVal) : "—"}</div>
          </div>
          <div className="fh-card rounded-2xl p-3">
            <div className="text-[11.5px] text-[var(--muted)]">{goal > 0 ? "Days hit" : "Logged"}</div>
            <div className="text-[15px] font-extrabold mt-0.5">
              {goal > 0 ? `${series.goalCount}/${series.bars.length}` : `${series.daysWithData}d`}
            </div>
          </div>
          <div className="fh-card rounded-2xl p-3">
            <div className="text-[11.5px] text-[var(--muted)]">Best</div>
            <div className="text-[15px] font-extrabold mt-0.5">{maxVal > 0 ? meta.fmt(maxVal) : "—"}</div>
          </div>
        </section>

        {/* Floating Ask Coach Action Button (matches Google Health bottom-right FAB) */}
        <button
          type="button"
          onClick={() => onAskCoach()}
          className="fixed bottom-6 right-5 z-50 w-14 h-14 rounded-2xl shadow-xl inline-flex items-center justify-center border-0 cursor-pointer"
          style={{ background: "#93c5fd", color: "#0f172a" }}
          aria-label={`Ask coach about ${meta.title}`}
          title={`Ask coach about ${meta.title}`}
        >
          <MessageSquare className="w-6 h-6" />
        </button>
      </div>
    </div>
  );
}
