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
  type ChartBar,
  type ChartRange,
  addDaysYmd,
  buildCalendarSeries,
  fmtShortDate,
  todayIstYmd
} from "./MetricBarChart";
import SleepHypnogram, { type SleepChartData } from "./SleepHypnogram";
import HeartRateZoneGraph, { type HrSample } from "./HeartRateZoneGraph";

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
  | "heart_rate"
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
  chartStyle: "bar" | "line_goal" | "line_range";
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
    chartStyle: "bar",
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
    chartStyle: "bar",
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
    chartStyle: "bar",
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
    chartStyle: "bar",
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
    chartStyle: "bar",
    Icon: Zap,
    fmt: (v) => String(Math.round(v))
  },
  sleep: {
    title: "Sleep",
    unit: "",
    goalLabel: "sleep goal",
    defaultGoal: 450,
    accent: "#4ade80",
    accentPale: "rgba(74,222,128,0.22)",
    goalMode: "target",
    chartStyle: "line_goal",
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
    chartStyle: "bar",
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
    chartStyle: "bar",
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
    chartStyle: "bar",
    Icon: Droplets,
    fmt: (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)} L` : `${Math.round(v)} ml`)
  },
  heart_rate: {
    title: "Heart rate",
    unit: "bpm",
    goalLabel: "zone",
    defaultGoal: 0,
    accent: "#38bdf8",
    accentPale: "rgba(56,189,248,0.28)",
    goalMode: "info",
    chartStyle: "line_range",
    Icon: HeartPulse,
    fmt: (v) => String(Math.round(v))
  },
  hrv: {
    title: "Heart rate variability",
    unit: "ms",
    goalLabel: "personal range",
    defaultGoal: 0,
    accent: "#4ade80",
    accentPale: "rgba(74,222,128,0.20)",
    goalMode: "info",
    chartStyle: "line_range",
    Icon: HeartPulse,
    fmt: (v) => String(Math.round(v))
  },
  rhr: {
    title: "Resting heart rate",
    unit: "bpm",
    goalLabel: "personal range",
    defaultGoal: 0,
    accent: "#4ade80",
    accentPale: "rgba(74,222,128,0.20)",
    goalMode: "info",
    chartStyle: "line_range",
    Icon: Activity,
    fmt: (v) => String(Math.round(v))
  }
};

interface SleepRow extends SleepChartData {
  date: string;
  duration_min: number;
  efficiency_pct: number;
}

interface HydrationLogRow {
  id: string;
  start_time: string;
  volume_ml: number;
  drink_type?: string;
}

interface HrPayload {
  date: string;
  samples: HrSample[];
  min: number;
  max: number;
  avg: number;
  zones: { below: number; fatBurn: number; cardio: number; peak: number };
}

function fmtTimeIst(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  return new Date(ms)
    .toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true })
    .toLowerCase();
}

function fmtDayLabel(ymd: string): string {
  const today = todayIstYmd();
  if (ymd === today) return "Today";
  if (ymd === addDaysYmd(today, -1)) return "Yesterday";
  return `${fmtShortDate(ymd)} ${ymd.slice(0, 4)}`;
}

/** Google Health-style line + dot chart with shaded green goal / personal-range band */
function RangeLineChart({
  bars,
  bandLow,
  bandHigh,
  legendKind,
  formatY,
  onSelectBar
}: {
  bars: ChartBar[];
  bandLow: number;
  bandHigh: number;
  legendKind: "goal" | "range";
  formatY: (v: number) => string;
  onSelectBar?: (b: ChartBar) => void;
}) {
  const validVals = bars.map((b) => b.value).filter((v) => v > 0);
  const allMin = Math.min(...validVals, bandLow > 0 ? bandLow : Infinity);
  const allMax = Math.max(...validVals, bandHigh > 0 ? bandHigh : 0);
  const pad = Math.max(2, (allMax - (Number.isFinite(allMin) ? allMin : 0)) * 0.25);
  const yMin = Number.isFinite(allMin) ? Math.max(0, allMin - pad) : 0;
  const yMax = Math.max(yMin + 1, allMax + pad);
  const W = 320;
  const H = 170;
  const left = 8;
  const right = 278;
  const top = 16;
  const bottom = 142;
  const plotW = right - left;
  const plotH = bottom - top;

  const toX = (i: number) => (bars.length <= 1 ? left + plotW / 2 : left + (i / (bars.length - 1)) * plotW);
  const toY = (v: number) => top + (1 - (v - yMin) / Math.max(1e-6, yMax - yMin)) * plotH;

  const bandY1 = toY(Math.min(yMax, bandHigh));
  const bandY2 = toY(Math.max(yMin, bandLow));
  const pts = bars.map((b, i) => ({ b, x: toX(i), y: b.value > 0 ? toY(b.value) : null }));

  // Build line segments skipping missing days cleanly
  const segments: string[] = [];
  let cur = "";
  for (const p of pts) {
    if (p.y == null) {
      if (cur) { segments.push(cur); cur = ""; }
      continue;
    }
    cur += cur ? ` L ${p.x.toFixed(1)} ${p.y.toFixed(1)}` : `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
  }
  if (cur) segments.push(cur);

  const ticks = [yMax, yMin + (yMax - yMin) * 0.66, yMin + (yMax - yMin) * 0.33, yMin];

  return (
    <div className="space-y-2.5">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-48 overflow-visible">
        {/* Shaded personal-range / goal band */}
        {bandHigh > bandLow && (
          <rect
            x={left}
            y={Math.min(bandY1, bandY2)}
            width={plotW}
            height={Math.max(4, Math.abs(bandY2 - bandY1))}
            rx={6}
            fill="rgba(74,222,128,0.16)"
          />
        )}

        {/* Right-side Y-axis labels */}
        {ticks.map((tv, i) => (
          <text
            key={i}
            x={right + 8}
            y={toY(tv) + 4}
            fontSize="10.5"
            fill="var(--muted)"
            className="tabular"
          >
            {formatY(tv)}
          </text>
        ))}

        {/* Connecting green line */}
        {segments.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="#4ade80" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        ))}

        {/* Dots (green if met / in range, amber if missed / outside) */}
        {pts.map((p, i) => {
          if (p.y == null) return null;
          const inOk = legendKind === "goal" ? p.b.metGoal : p.b.value >= bandLow && p.b.value <= bandHigh;
          return (
            <circle
              key={p.b.key}
              cx={p.x}
              cy={p.y}
              r={p.b.isSelected ? 5 : 3.6}
              fill={inOk ? "#4ade80" : "#fbbf24"}
              stroke="#0f172a"
              strokeWidth="1.4"
              className={onSelectBar ? "cursor-pointer" : ""}
              onClick={() => onSelectBar?.(p.b)}
            >
              <title>{p.b.label}</title>
            </circle>
          );
        })}

        {/* Bottom X-axis labels */}
        {pts.map((p, i) => {
          if (!p.b.bottomLabel) return null;
          return (
            <text
              key={`xl-${i}`}
              x={p.x}
              y={H - 4}
              fontSize="10.5"
              textAnchor="middle"
              fill={p.b.isSelected ? "var(--text)" : "var(--muted)"}
              fontWeight={p.b.isSelected ? "700" : "500"}
            >
              {p.b.bottomLabel}
            </text>
          );
        })}
      </svg>

      {/* Legend */}
      <div className="flex items-center justify-center gap-4 text-[11.5px] text-[var(--muted)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-2.5 rounded-sm" style={{ background: "rgba(74,222,128,0.28)", border: "1px solid rgba(74,222,128,0.6)" }} />
          {legendKind === "goal" ? "Sleep goal" : "Personal range"}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: "#4ade80" }} />
          {legendKind === "goal" ? "Goal met" : "In range"}
        </span>
        {legendKind === "goal" && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full" style={{ background: "#fbbf24" }} />
            Goal missed
          </span>
        )}
      </div>
    </div>
  );
}

/** Hourly bar chart (12am–11pm IST) for Hydration D view */
function HourlyHydrationChart({ logs, accent }: { logs: HydrationLogRow[]; accent: string }) {
  const buckets = Array.from({ length: 24 }, () => 0);
  for (const l of logs) {
    const ms = Date.parse(l.start_time);
    if (Number.isNaN(ms)) continue;
    const istHour = new Date(ms + 5.5 * 3600_000).getUTCHours();
    if (istHour >= 0 && istHour < 24) buckets[istHour] += Number(l.volume_ml || 0);
  }
  const maxVal = Math.max(500, ...buckets);
  const ticks = [maxVal, Math.round((maxVal * 2) / 3), Math.round(maxVal / 3), 0];

  return (
    <div className="flex gap-2 items-stretch">
      <div className="flex-1 space-y-1.5">
        <div className="h-44 flex items-end gap-[3px]">
          {buckets.map((v, hr) => {
            const hPct = v > 0 ? Math.max(8, Math.round((v / maxVal) * 100)) : 0;
            return (
              <div key={hr} className="flex-1 h-full flex items-end" title={`${hr}:00 — ${v} ml`}>
                {v > 0 && (
                  <div
                    className="w-full rounded-full"
                    style={{ height: `${hPct}%`, background: accent }}
                  />
                )}
              </div>
            );
          })}
        </div>
        <div className="flex justify-between text-[10.5px] text-[var(--muted)] tabular px-0.5">
          <span>12am</span>
          <span>4am</span>
          <span>8am</span>
          <span>12pm</span>
          <span>4pm</span>
          <span>8pm</span>
          <span>11pm</span>
        </div>
      </div>
      <div className="flex flex-col justify-between pb-5 text-[10.5px] text-[var(--muted)] tabular text-right shrink-0">
        {ticks.map((t, i) => <span key={i}>{t.toLocaleString()}</span>)}
      </div>
    </div>
  );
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
  const [range, setRange] = useState<ChartRange>(metric === "hrv" || metric === "rhr" ? "W" : "D");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [goal, setGoal] = useState(meta.defaultGoal);
  const [valueMap, setValueMap] = useState<Map<string, number>>(() => new Map());
  const [sleepByDate, setSleepByDate] = useState<Map<string, SleepRow>>(() => new Map());
  const [hydLogs, setHydLogs] = useState<HydrationLogRow[]>([]);
  const [hrData, setHrData] = useState<HrPayload | null>(null);

  const selectedDate = addDaysYmd(todayIstYmd(), -offset);

  useEffect(() => {
    setRange(metric === "hrv" || metric === "rhr" ? "W" : "D");
    setOffset(0);
    setLoading(true);
    setGoal(meta.defaultGoal);

    const load = async () => {
      try {
        if (metric === "steps" || metric === "distance" || metric === "active_burn" || metric === "total_burn" || metric === "zone_min") {
          const [act, today] = await Promise.all([
            apiFetch<{
              daily: Array<{
                date: string; steps: number; distance_km: number;
                active_burn_kcal: number; total_calories_kcal: number; active_zone_minutes: number;
              }>;
            }>("/api/activity?days=365"),
            apiFetch<{ goals?: { daily_steps?: number; daily_active_zone_min?: number; daily_active_burn_kcal?: number } }>("/api/today").catch(() => ({ goals: undefined }))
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
        } else if (metric === "heart_rate") {
          const vit = await apiFetch<{ vitals: Array<{ date: string; rhr_bpm: number | null }> }>("/api/vitals?days=365");
          const m = new Map<string, number>();
          for (const v of vit.vitals || []) if (v.rhr_bpm != null && v.rhr_bpm > 0) m.set(v.date, Number(v.rhr_bpm));
          setValueMap(m);
        } else {
          const vit = await apiFetch<{ vitals: Array<{ date: string; hrv_ms: number | null; rhr_bpm: number | null }> }>("/api/vitals?days=365");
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

  // Day-specific intraday fetches for Hydration logs & Heart Rate 1-min samples
  useEffect(() => {
    if (metric === "water" && range === "D") {
      apiFetch<{ hydration?: HydrationLogRow[] }>(`/api/today?date=${selectedDate}`)
        .then((r) => setHydLogs(r.hydration || []))
        .catch(() => setHydLogs([]));
    }
    if (metric === "heart_rate" && range === "D") {
      apiFetch<HrPayload>(`/api/heart-rate?date=${selectedDate}`)
        .then(setHrData)
        .catch(() => setHrData(null));
    }
  }, [metric, range, selectedDate]);

  const series = useMemo(
    () => buildCalendarSeries(valueMap, range, offset, goal, meta.fmt, meta.unit),
    [valueMap, range, offset, goal, meta]
  );

  // Compute personal range (mean ± 1 std) for HRV / RHR line band
  const personalRange = useMemo(() => {
    const vals = Array.from(valueMap.values()).filter((v) => v > 0);
    if (vals.length < 3) {
      const m = vals[0] || 0;
      return { low: Math.max(0, m - 5), high: m + 5 };
    }
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const std = Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length);
    return { low: Math.max(0, mean - Math.max(2, std)), high: mean + Math.max(2, std) };
  }, [valueMap]);

  const selectedSleep = metric === "sleep" ? sleepByDate.get(selectedDate) : undefined;
  const heroVal = range === "D" ? series.selectedVal : series.avgVal;
  const pct = goal > 0 ? Math.min(100, Math.round((heroVal / goal) * 100)) : 0;
  const circ = 2 * Math.PI * 24;
  const remaining = goal > 0 ? goal - heroVal : 0;

  const hrHighZone = hrData
    ? hrData.max >= 158
      ? "peak"
      : hrData.max >= 134
      ? "vigorous"
      : hrData.max >= 108
      ? "moderate"
      : "light"
    : "";

  const statusLine = (() => {
    if (loading) return "Loading history…";
    if (metric === "heart_rate" && range === "D") {
      return hrData && hrData.samples.length
        ? `High of ${hrData.max} BPM in ${hrHighZone} zone`
        : "No intraday samples recorded for this day";
    }
    if (metric === "sleep" && range !== "D") {
      return `You met your sleep goal on ${series.goalCount} day${series.goalCount === 1 ? "" : "s"}.`;
    }
    if (meta.chartStyle === "line_range" && range !== "D") {
      const inRange = series.bars.filter((b) => b.value > 0 && b.value >= personalRange.low && b.value <= personalRange.high).length;
      if (series.daysWithData > 0 && inRange === series.daysWithData) return "All in personal range";
      return `${inRange} of ${series.daysWithData} days in personal range`;
    }
    if (goal <= 0 || meta.goalMode === "info") {
      return range === "D"
        ? `Recorded for ${offset === 0 ? "today" : fmtShortDate(selectedDate)}`
        : `${series.daysWithData} day${series.daysWithData === 1 ? "" : "s"} recorded in view`;
    }
    if (meta.goalMode === "cap") {
      return remaining >= 0
        ? `${meta.fmt(remaining)} ${meta.unit} left under your ${meta.goalLabel}`
        : `${meta.fmt(Math.abs(remaining))} ${meta.unit} over your ${meta.goalLabel}`;
    }
    if (remaining > 0) return `You're ${meta.fmt(remaining)} ${meta.unit} away from hitting your ${meta.goalLabel}`.replace(/\s+/g, " ").trim();
    return `Goal hit! (${pct}% of ${meta.goalLabel})`;
  })();

  const Icon = meta.Icon;

  // Build descending daily breakdown rows from current series/map
  const breakdownRows = useMemo(() => {
    return [...valueMap.entries()]
      .filter(([d, v]) => v > 0 && d <= todayIstYmd())
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .slice(0, 14);
  }, [valueMap]);

  return (
    <div className="fixed inset-0 z-40 overflow-y-auto" style={{ background: "var(--bg)" }}>
      <div className="max-w-md mx-auto min-h-screen px-4 pt-3 pb-24 space-y-5">
        {/* Top Push Header (Back Arrow + Title, NO Bottom Nav Bar) */}
        <header className="flex items-center gap-2 pt-1">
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
              {metric === "heart_rate" && range === "D" ? (
                <>
                  <span className="text-[34px] font-extrabold leading-none tracking-tight">
                    {hrData && hrData.samples.length ? `${hrData.min}–${hrData.max}` : "—"}
                  </span>
                  <span className="text-[14px] font-medium text-[var(--muted)]">bpm</span>
                </>
              ) : (
                <>
                  <span className="text-[34px] font-extrabold leading-none tracking-tight">
                    {loading ? "—" : meta.fmt(heroVal)}
                  </span>
                  {goal > 0 && range === "D" ? (
                    <span className="text-[14px] font-medium text-[var(--muted)]">
                      of {meta.fmt(goal)} {meta.unit}
                    </span>
                  ) : (
                    <span className="text-[14px] font-medium text-[var(--muted)]">
                      {meta.unit} {range !== "D" ? "(avg)" : ""}
                    </span>
                  )}
                </>
              )}
            </div>
            <p className="text-[13.5px] text-[var(--muted)] leading-snug">{statusLine}</p>
          </div>

          {range === "D" && metric !== "heart_rate" && (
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
          )}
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
                  <div className="fh-soft rounded-xl py-2"><div className="text-[var(--muted)]">Deep</div><strong style={{ color: "var(--deep)" }}>{fmtHoursMin(selectedSleep.deep_min)}</strong></div>
                  <div className="fh-soft rounded-xl py-2"><div className="text-[var(--muted)]">REM</div><strong style={{ color: "var(--rem)" }}>{fmtHoursMin(selectedSleep.rem_min)}</strong></div>
                  <div className="fh-soft rounded-xl py-2"><div className="text-[var(--muted)]">Light</div><strong style={{ color: "var(--light)" }}>{fmtHoursMin(selectedSleep.light_min)}</strong></div>
                  <div className="fh-soft rounded-xl py-2"><div className="text-[var(--muted)]">Awake</div><strong style={{ color: "var(--awake)" }}>{fmtHoursMin(selectedSleep.awake_min)}</strong></div>
                </div>
              </>
            ) : (
              <div className="py-8 text-center text-[13.5px] text-[var(--muted)]">
                No sleep session recorded for {offset === 0 ? "today" : fmtShortDate(selectedDate)}.
              </div>
            )}
          </section>
        ) : metric === "heart_rate" && range === "D" ? (
          <section className="fh-card rounded-3xl p-4 space-y-3">
            {hrData && hrData.samples.length > 0 ? (
              <>
                <HeartRateZoneGraph samples={hrData.samples} avgBpm={hrData.avg} />
                <div className="pt-2 border-t border-[var(--border)] space-y-2">
                  <div className="text-[13px] font-bold">Time in heart-rate zones</div>
                  <div className="grid grid-cols-4 gap-1.5 text-center text-[11.5px] tabular">
                    <div className="fh-soft rounded-xl py-2"><div style={{ color: "#38bdf8" }}>Light</div><strong>{hrData.zones.below}m</strong></div>
                    <div className="fh-soft rounded-xl py-2"><div style={{ color: "#4ade80" }}>Mod</div><strong>{hrData.zones.fatBurn}m</strong></div>
                    <div className="fh-soft rounded-xl py-2"><div style={{ color: "#fbbf24" }}>Vig</div><strong>{hrData.zones.cardio}m</strong></div>
                    <div className="fh-soft rounded-xl py-2"><div style={{ color: "#fb7185" }}>Peak</div><strong>{hrData.zones.peak}m</strong></div>
                  </div>
                </div>
              </>
            ) : (
              <div className="py-8 text-center text-[13.5px] text-[var(--muted)]">No 1-min heart rate samples for this day.</div>
            )}
          </section>
        ) : metric === "water" && range === "D" ? (
          <section className="fh-card rounded-3xl p-4">
            <HourlyHydrationChart logs={hydLogs} accent={meta.accent} />
          </section>
        ) : meta.chartStyle === "line_goal" && range !== "D" ? (
          <section className="fh-card rounded-3xl p-4">
            <RangeLineChart
              bars={series.bars}
              bandLow={goal * 0.9}
              bandHigh={Math.max(goal * 1.25, series.yMax * 0.9)}
              legendKind="goal"
              formatY={(v) => `${Math.round(v / 60)} h`}
              onSelectBar={(b) => {
                if (range === "W" || range === "M") {
                  const diff = Math.round((Date.parse(`${todayIstYmd()}T00:00:00Z`) - Date.parse(`${b.key}T00:00:00Z`)) / 86_400_000);
                  if (Number.isFinite(diff) && diff >= 0) { setRange("D"); setOffset(diff); }
                }
              }}
            />
          </section>
        ) : meta.chartStyle === "line_range" && range !== "D" ? (
          <section className="fh-card rounded-3xl p-4">
            <RangeLineChart
              bars={series.bars}
              bandLow={personalRange.low}
              bandHigh={personalRange.high}
              legendKind="range"
              formatY={(v) => meta.fmt(v)}
              onSelectBar={(b) => {
                if (range === "W" || range === "M") {
                  const diff = Math.round((Date.parse(`${todayIstYmd()}T00:00:00Z`) - Date.parse(`${b.key}T00:00:00Z`)) / 86_400_000);
                  if (Number.isFinite(diff) && diff >= 0) { setRange("D"); setOffset(diff); }
                }
              }}
            />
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
                  if (Number.isFinite(diff) && diff >= 0) { setRange("D"); setOffset(diff); }
                }
              }}
            />
          </section>
        )}

        {/* Chronological Breakdown List (Google Health bottom section) */}
        <section className="space-y-2">
          <div className="flex items-center justify-between px-1 text-[13.5px] font-bold">
            <span>{metric === "water" && range === "D" ? (offset === 0 ? "Today" : fmtShortDate(selectedDate)) : "Recent history"}</span>
            <span className="text-[12px] font-medium text-[var(--muted)]">
              {metric === "water" && range === "D" ? `${hydLogs.length} entries` : `${meta.title} (${meta.unit || "dur"})`}
            </span>
          </div>

          {metric === "water" && range === "D" ? (
            <div className="fh-card rounded-3xl overflow-hidden divide-y" style={{ borderColor: "var(--border)" }}>
              {hydLogs.length === 0 ? (
                <div className="px-4 py-5 text-center text-[13px] text-[var(--muted)]">No water logged on this day.</div>
              ) : (
                hydLogs.map((h) => (
                  <div key={h.id} className="px-4 py-3.5 flex items-center justify-between" style={{ borderColor: "var(--border)" }}>
                    <span className="text-[14px] text-[var(--muted)]">{fmtTimeIst(h.start_time)}</span>
                    <span className="text-[18px] font-extrabold tabular">{h.volume_ml.toLocaleString()} ml</span>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="fh-card rounded-3xl overflow-hidden divide-y" style={{ borderColor: "var(--border)" }}>
              {breakdownRows.length === 0 ? (
                <div className="px-4 py-5 text-center text-[13px] text-[var(--muted)]">No historical records yet.</div>
              ) : (
                breakdownRows.map(([d, v]) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      const diff = Math.round((Date.parse(`${todayIstYmd()}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000);
                      if (Number.isFinite(diff) && diff >= 0) { setRange("D"); setOffset(diff); }
                    }}
                    className="w-full px-4 py-3.5 flex items-center justify-between bg-transparent border-0 cursor-pointer text-left"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <div>
                      <div className="text-[14px] font-medium text-[var(--text)]">{fmtDayLabel(d)}</div>
                      {goal > 0 && v >= goal && (
                        <div className="text-[11.5px]" style={{ color: "#4ade80" }}>Goal met</div>
                      )}
                    </div>
                    <span className="text-[18px] font-extrabold tabular">
                      {meta.fmt(v)} {meta.unit && meta.unit !== "g" ? <span className="text-[12.5px] font-medium text-[var(--muted)]">{meta.unit}</span> : null}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </section>

        {/* Floating Ask Coach Action Button */}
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
