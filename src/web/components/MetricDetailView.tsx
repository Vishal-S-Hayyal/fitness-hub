import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Apple,
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Coffee,
  Droplets,
  Flame,
  Footprints,
  HeartPulse,
  MessageSquare,
  MoonStar,
  RotateCcw,
  Route,
  Soup,
  Utensils,
  Zap
} from "lucide-react";
import { apiFetch, fmtHoursMin } from "../lib/api";
import {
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
  | "rhr"
  | "readiness";

interface MetricMeta {
  title: string;
  unit: string;
  goalLabel: string;
  defaultGoal: number;
  accent: string;
  accentPale: string;
  missColor: string;
  missPale: string;
  goalMode: "target" | "cap" | "info";
  chartStyle: "bar" | "line_goal" | "line_range" | "readiness_bands";
  Icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  fmt: (v: number) => string;
}

const METRIC_META: Record<MetricKey, MetricMeta> = {
  steps: {
    title: "Steps",
    unit: "steps",
    goalLabel: "daily goal",
    defaultGoal: 12000,
    accent: "#2dd4bf",
    accentPale: "rgba(45,212,191,0.32)",
    missColor: "#64a3a8",
    missPale: "rgba(100,163,168,0.30)",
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
    accentPale: "rgba(96,165,250,0.30)",
    missColor: "#7c8cb8",
    missPale: "rgba(124,140,184,0.30)",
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
    accentPale: "rgba(251,146,60,0.30)",
    missColor: "#c28e6b",
    missPale: "rgba(194,142,107,0.30)",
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
    accent: "#f472b6",
    accentPale: "rgba(244,114,182,0.28)",
    missColor: "#a87690",
    missPale: "rgba(168,118,144,0.28)",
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
    accentPale: "rgba(59,130,246,0.30)",
    missColor: "#6e8bb5",
    missPale: "rgba(110,139,181,0.30)",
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
    accent: "#a78bfa",
    accentPale: "rgba(167,139,250,0.26)",
    missColor: "#7c6fa0",
    missPale: "rgba(124,111,160,0.28)",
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
    accentPale: "rgba(245,158,11,0.30)",
    missColor: "#b8965c",
    missPale: "rgba(184,150,92,0.28)",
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
    accent: "#34d399",
    accentPale: "rgba(52,211,153,0.28)",
    missColor: "#5e9c88",
    missPale: "rgba(94,156,136,0.28)",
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
    accentPale: "rgba(56,189,248,0.30)",
    missColor: "#6593a8",
    missPale: "rgba(101,147,168,0.30)",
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
    accent: "#fb7185",
    accentPale: "rgba(251,113,133,0.28)",
    missColor: "#a86c79",
    missPale: "rgba(168,108,121,0.28)",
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
    accentPale: "rgba(74,222,128,0.24)",
    missColor: "#6d9e7f",
    missPale: "rgba(109,158,127,0.26)",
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
    accent: "#818cf8",
    accentPale: "rgba(129,140,248,0.26)",
    missColor: "#757da8",
    missPale: "rgba(117,125,168,0.26)",
    goalMode: "info",
    chartStyle: "line_range",
    Icon: Activity,
    fmt: (v) => String(Math.round(v))
  },
  readiness: {
    title: "Daily readiness",
    unit: "",
    goalLabel: "recovery",
    defaultGoal: 65,
    accent: "#c084fc",
    accentPale: "rgba(192,132,252,0.26)",
    missColor: "#8f71a8",
    missPale: "rgba(143,113,168,0.28)",
    goalMode: "info",
    chartStyle: "readiness_bands",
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

interface MealLogRow {
  id: string;
  start_time: string;
  meal_type: string;
  meal_name: string;
  calories_kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  source?: string;
}

const MEAL_SLOTS = [
  { key: "BREAKFAST", label: "Breakfast", Icon: Coffee },
  { key: "LUNCH", label: "Lunch", Icon: Utensils },
  { key: "DINNER", label: "Dinner", Icon: Soup },
  { key: "SNACK", label: "Snack", Icon: Apple }
] as const;

function FoodAndDrinkTimeline({
  meals,
  accent,
  missColor,
  onLogSlot
}: {
  meals: MealLogRow[];
  accent: string;
  missColor: string;
  onLogSlot: (slotLabel: string) => void;
}) {
  const [filter, setFilter] = useState<"ALL" | "BREAKFAST" | "LUNCH" | "DINNER" | "SNACK">("ALL");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const mealsBySlot = useMemo(() => {
    const map: Record<string, MealLogRow[]> = { BREAKFAST: [], LUNCH: [], DINNER: [], SNACK: [] };
    for (const m of meals) {
      const k = String(m.meal_type || "SNACK").toUpperCase();
      if (k === "BREAKFAST" || k === "LUNCH" || k === "DINNER" || k === "SNACK") map[k].push(m);
      else map.SNACK.push(m);
    }
    return map;
  }, [meals]);

  const timelineDots = useMemo(() => {
    return meals.map((m) => {
      const ms = Date.parse(m.start_time);
      const hr = Number.isNaN(ms)
        ? 12
        : (() => {
            const d = new Date(ms + 5.5 * 3600_000);
            return d.getUTCHours() + d.getUTCMinutes() / 60;
          })();
      const pct = Math.min(95, Math.max(4, (hr / 24) * 100));
      return { m, pct };
    });
  }, [meals]);

  const visibleSlots = filter === "ALL" ? MEAL_SLOTS : MEAL_SLOTS.filter((s) => s.key === filter);

  return (
    <div className="space-y-3.5">
      {/* Horizontal Day Meal Timeline Bar (Google Health reference) */}
      <div className="relative h-6 rounded-full flex items-center px-1" style={{ background: "var(--surface-2)" }}>
        <div className="absolute left-3 right-3 h-[2px] rounded-full opacity-25" style={{ background: missColor }} />
        {timelineDots.length === 0 ? (
          <span className="w-full text-center text-[10.5px] font-medium text-[var(--muted)]">No meals logged on timeline</span>
        ) : (
          timelineDots.map(({ m, pct }, idx) => {
            const active = expandedId === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setFilter("ALL");
                  setExpandedId((cur) => (cur === m.id ? null : m.id));
                }}
                title={`${m.meal_name} · ${fmtTimeIst(m.start_time)} · ${Math.round(m.calories_kcal)} kcal`}
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-5 h-5 rounded-full border-0 cursor-pointer transition-transform"
                style={{
                  left: `${pct}%`,
                  background: idx === 0 || active ? accent : missColor,
                  border: active ? "2px dashed #fff" : "1.5px solid rgba(15,23,42,0.7)",
                  boxShadow: idx === 0 || active ? `0 0 10px ${accent}88` : undefined
                }}
              />
            );
          })
        )}
      </div>

      {/* Horizontal Filter Chips: All · Breakfast · Lunch · Dinner · Snack */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
        {([
          { key: "ALL" as const, label: "All" },
          { key: "BREAKFAST" as const, label: "Breakfast" },
          { key: "LUNCH" as const, label: "Lunch" },
          { key: "DINNER" as const, label: "Dinner" },
          { key: "SNACK" as const, label: "Snack" }
        ]).map((chip) => {
          const isOn = filter === chip.key;
          return (
            <button
              key={chip.key}
              type="button"
              onClick={() => setFilter(chip.key)}
              className="px-3.5 py-1.5 rounded-xl text-[12.5px] font-semibold border shrink-0 cursor-pointer transition-colors"
              style={{
                background: isOn ? `${accent}26` : "transparent",
                borderColor: isOn ? accent : "var(--border)",
                color: isOn ? accent : "var(--text)"
              }}
            >
              {isOn ? "✓ " : ""}{chip.label}
            </button>
          );
        })}
      </div>

      {/* Meal Slot Cards */}
      <div className="space-y-2.5">
        {visibleSlots.map((slot) => {
          const SlotIcon = slot.Icon;
          const entries = mealsBySlot[slot.key] || [];
          return (
            <React.Fragment key={slot.key}>
              {entries.length > 0 ? (
                entries.map((m) => {
                  const isExp = expandedId === m.id;
                  return (
                    <div
                      key={m.id}
                      className="fh-card rounded-3xl overflow-hidden transition-colors"
                      style={{
                        borderColor: isExp ? `${accent}66` : "var(--border)"
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedId((cur) => (cur === m.id ? null : m.id))}
                        className="w-full px-4 py-3.5 flex items-center gap-3.5 text-left bg-transparent border-0 cursor-pointer"
                      >
                        <div
                          className="w-10 h-10 rounded-2xl inline-flex items-center justify-center shrink-0"
                          style={{ background: `${accent}1c`, color: accent }}
                        >
                          <SlotIcon className="w-5 h-5" />
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="text-[16px] font-bold text-[var(--text)] leading-tight">{slot.label}</div>
                          <div
                            className={`text-[13.5px] text-[var(--muted)] ${
                              isExp ? "whitespace-normal break-words leading-snug" : "truncate"
                            }`}
                          >
                            {m.meal_name}
                          </div>
                          <div className="text-[12px] text-[var(--muted)] tabular">
                            {fmtTimeIst(m.start_time)} · <strong className="text-[var(--text)]">{Math.round(m.calories_kcal).toLocaleString()} cal</strong>
                          </div>
                          <div className="text-[12px] text-[var(--muted)] tabular pt-0.5">
                            <span className="font-semibold text-[var(--text)]">Carbs</span> {Math.round(m.carbs_g)} g,{" "}
                            <span className="font-semibold text-[var(--text)]">Fat</span> {Math.round(m.fat_g)} g,{" "}
                            <span className="font-semibold text-[var(--text)]">Protein</span> {Math.round(m.protein_g)} g
                          </div>
                        </div>
                        <ChevronDown
                          className={`w-4 h-4 text-[var(--muted)] shrink-0 transition-transform duration-200 ${isExp ? "rotate-180" : ""}`}
                        />
                      </button>

                      {isExp && (
                        <div className="px-4 pb-3.5 pt-2 border-t border-[var(--border)] grid grid-cols-4 gap-2 text-center text-[11.5px] tabular">
                          <div className="fh-soft rounded-xl py-1.5">
                            <div className="text-[var(--muted)]">Fiber</div>
                            <strong className="text-[var(--text)]">{Math.round(m.fiber_g)}g</strong>
                          </div>
                          <div className="fh-soft rounded-xl py-1.5">
                            <div className="text-[var(--muted)]">Prot</div>
                            <strong style={{ color: accent }}>{Math.round(m.protein_g)}g</strong>
                          </div>
                          <div className="fh-soft rounded-xl py-1.5">
                            <div className="text-[var(--muted)]">Carbs</div>
                            <strong className="text-[var(--text)]">{Math.round(m.carbs_g)}g</strong>
                          </div>
                          <div className="fh-soft rounded-xl py-1.5">
                            <div className="text-[var(--muted)]">Source</div>
                            <strong className="text-[var(--text)] uppercase text-[10px]">
                              {m.source === "google_sync" ? "Sync" : m.source || "Log"}
                            </strong>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="fh-card rounded-3xl px-4 py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className="w-10 h-10 rounded-2xl inline-flex items-center justify-center shrink-0"
                      style={{ background: "var(--surface-2)", color: "var(--muted)" }}
                    >
                      <SlotIcon className="w-5 h-5" />
                    </div>
                    <span className="text-[15.5px] font-semibold text-[var(--text)]">{slot.label}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onLogSlot(slot.label)}
                    className="px-4 py-1.5 rounded-full text-[13px] font-bold border-0 cursor-pointer shrink-0"
                    style={{ background: `${accent}2c`, color: accent }}
                  >
                    Log
                  </button>
                </div>
              )}
            </React.Fragment>
          );
        })}

        {/* Extra compact Snack Log row when snacks already exist (just like Google Health reference) */}
        {(filter === "ALL" || filter === "SNACK") && (mealsBySlot.SNACK || []).length > 0 && (
          <div className="fh-card rounded-3xl px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <div
                className="w-10 h-10 rounded-2xl inline-flex items-center justify-center shrink-0"
                style={{ background: "var(--surface-2)", color: "var(--muted)" }}
              >
                <Apple className="w-5 h-5" />
              </div>
              <span className="text-[15.5px] font-semibold text-[var(--text)]">Snack</span>
            </div>
            <button
              type="button"
              onClick={() => onLogSlot("Snack")}
              className="px-4 py-1.5 rounded-full text-[13px] font-bold border-0 cursor-pointer shrink-0"
              style={{ background: `${accent}2c`, color: accent }}
            >
              Log
            </button>
          </div>
        )}
      </div>
    </div>
  );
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
  accent,
  missColor,
  formatY,
  onSelectBar
}: {
  bars: ChartBar[];
  bandLow: number;
  bandHigh: number;
  legendKind: "goal" | "range";
  accent: string;
  missColor: string;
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
            fill={accent}
            fillOpacity={0.14}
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

        {/* Connecting theme line */}
        {segments.map((d, i) => (
          <path key={i} d={d} fill="none" stroke={accent} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        ))}

        {/* Dots (metric accent if met / in range, faded metric missColor if missed / outside) */}
        {pts.map((p) => {
          if (p.y == null) return null;
          const inOk = legendKind === "goal" ? p.b.metGoal : p.b.value >= bandLow && p.b.value <= bandHigh;
          return (
            <circle
              key={p.b.key}
              cx={p.x}
              cy={p.y}
              r={p.b.isSelected ? 5 : 3.6}
              fill={inOk ? accent : missColor}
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
          <span className="w-3 h-2.5 rounded-sm" style={{ background: `${accent}2e`, border: `1px solid ${accent}88` }} />
          {legendKind === "goal" ? "Sleep goal" : "Personal range"}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: accent }} />
          {legendKind === "goal" ? "Goal met" : "In range"}
        </span>
        {legendKind === "goal" && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full" style={{ background: missColor }} />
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

/** Hourly Active Zone Minutes breakdown (12am–11pm IST) from 1-min HR samples */
function HourlyZoneChart({
  samples,
  zones
}: {
  samples: HrSample[];
  zones: { below: number; fatBurn: number; cardio: number; peak: number };
}) {
  const buckets = Array.from({ length: 24 }, () => ({ fatBurn: 0, cardio: 0, peak: 0 }));
  for (const s of samples) {
    const ms = Date.parse(s.ts);
    if (Number.isNaN(ms)) continue;
    const hr = new Date(ms + 5.5 * 3600_000).getUTCHours();
    if (hr < 0 || hr >= 24) continue;
    if (s.bpm >= 158) buckets[hr].peak += 2;
    else if (s.bpm >= 134) buckets[hr].cardio += 2;
    else if (s.bpm >= 108) buckets[hr].fatBurn += 1;
  }
  const totals = buckets.map((b) => b.fatBurn + b.cardio + b.peak);
  const maxVal = Math.max(10, ...totals);
  const ticks = [maxVal, Math.round((maxVal * 2) / 3), Math.round(maxVal / 3), 0];
  const zoneTotalMin = Math.max(1, zones.fatBurn + zones.cardio * 2 + zones.peak * 2);

  const zoneCards = [
    { label: "Fat burn", mult: "1×", mins: zones.fatBurn, pts: zones.fatBurn, color: "#38bdf8" },
    { label: "Cardio", mult: "2×", mins: zones.cardio, pts: zones.cardio * 2, color: "#fbbf24" },
    { label: "Peak", mult: "2×", mins: zones.peak, pts: zones.peak * 2, color: "#fb7185" }
  ];

  return (
    <div className="space-y-4">
      <div className="flex gap-2 items-stretch">
        <div className="flex-1 space-y-1.5">
          <div className="h-44 flex items-end gap-[3px]">
            {buckets.map((b, hr) => {
              const tot = b.fatBurn + b.cardio + b.peak;
              const hPct = tot > 0 ? Math.max(10, Math.round((tot / maxVal) * 100)) : 0;
              const dominant = b.peak > 0 ? "#fb7185" : b.cardio > 0 ? "#fbbf24" : "#38bdf8";
              return (
                <div key={hr} className="flex-1 h-full flex items-end" title={`${hr}:00 — ${tot} zone min`}>
                  {tot > 0 && (
                    <div
                      className="w-full rounded-full"
                      style={{
                        height: `${hPct}%`,
                        background: `linear-gradient(180deg, ${dominant}, #0284c7)`
                      }}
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
          {ticks.map((t, i) => <span key={i}>{t}m</span>)}
        </div>
      </div>

      {/* Colored Zone Breakdown Pills */}
      <div className="pt-2 border-t border-[var(--border)] space-y-2.5">
        <div className="text-[12.5px] font-bold">Zone breakdown (from 1-min HR)</div>
        {zoneCards.map((z) => {
          const pct = Math.min(100, Math.round((z.pts / zoneTotalMin) * 100));
          return (
            <div key={z.label} className="space-y-1">
              <div className="flex items-center justify-between text-[12.5px] tabular">
                <span className="font-semibold flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ background: z.color }} />
                  {z.label} <span className="text-[11px] text-[var(--muted)] font-normal">({z.mult})</span>
                </span>
                <span>
                  <strong style={{ color: z.color }}>{z.pts} AZM</strong>
                  <span className="text-[11px] text-[var(--muted)]"> · {z.mins}m</span>
                </span>
              </div>
              <div className="h-2 rounded-full fh-soft overflow-hidden">
                <div className="h-full rounded-full" style={{ width: `${z.pts > 0 ? Math.max(4, pct) : 0}%`, background: z.color }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Sleek Google Health-style thin capsule vertical bar chart with goal line & legend */
function CapsuleBarChart({
  bars,
  goal,
  yMax,
  accent,
  missColor,
  formatY,
  goalLabel,
  onSelectBar,
  onSwipePrev,
  onSwipeNext
}: {
  bars: ChartBar[];
  goal: number;
  yMax: number;
  accent: string;
  missColor: string;
  formatY: (v: number) => string;
  goalLabel?: string;
  onSelectBar?: (b: ChartBar) => void;
  onSwipePrev?: () => void;
  onSwipeNext?: () => void;
}) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const touchXRef = React.useRef<number | null>(null);
  const safeMax = Math.max(yMax, goal > 0 ? goal * 1.15 : 1, 1);
  const goalPct = goal > 0 ? Math.min(92, Math.max(6, Math.round((goal / safeMax) * 100))) : 0;
  const ticks = [safeMax, safeMax * 0.66, safeMax * 0.33, 0];
  const activeBar = bars.find((b) => b.key === activeKey) || bars.find((b) => b.isSelected);
  const validAvg = (() => {
    const vals = bars.filter((b) => b.value > 0).map((b) => b.value);
    return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  })();
  const trendPath = (() => {
    const pts: string[] = [];
    const n = bars.length;
    if (n < 2) return "";
    bars.forEach((b, i) => {
      if (b.value <= 0) return;
      const x = ((i + 0.5) / n) * 100;
      const y = 100 - Math.min(96, Math.max(6, (b.value / safeMax) * 100));
      pts.push(`${pts.length === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`);
    });
    return pts.join(" ");
  })();
  const activeDeltaPct = activeBar && validAvg > 0 && activeBar.value > 0
    ? Math.round(((activeBar.value - validAvg) / validAvg) * 100)
    : null;

  return (
    <div
      className="space-y-2.5 select-none"
      onTouchStart={(e) => { touchXRef.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => {
        if (touchXRef.current == null) return;
        const dx = e.changedTouches[0].clientX - touchXRef.current;
        touchXRef.current = null;
        if (Math.abs(dx) < 42) return;
        if (dx > 0) onSwipePrev?.();
        else onSwipeNext?.();
      }}
    >
      {activeBar && (
        <div
          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-2xl text-[11.5px] tabular"
          style={{ background: "var(--surface-2)" }}
        >
          <span className="font-semibold text-[var(--text)] truncate">{activeBar.label}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            {activeDeltaPct !== null && (
              <span
                className="px-2 py-0.5 rounded-full text-[10.5px] font-bold"
                style={{
                  background: activeDeltaPct >= 0 ? `${accent}26` : `${missColor}24`,
                  color: activeDeltaPct >= 0 ? accent : missColor
                }}
              >
                {activeDeltaPct >= 0 ? "+" : ""}{activeDeltaPct}% vs avg
              </span>
            )}
            {activeBar.metGoal && (
              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold" style={{ background: `${accent}26`, color: accent }}>
                Goal ✓
              </span>
            )}
          </div>
        </div>
      )}

      <div className="flex gap-2 items-stretch">
        <div className="flex-1 space-y-1.5">
          <div className="relative h-48 flex items-end justify-between gap-[5px] pt-2">
            {/* Soft ambient tinted backdrop behind goal region */}
            {goal > 0 && (
              <div
                className="absolute left-0 right-0 top-0 pointer-events-none rounded-xl"
                style={{
                  bottom: `${goalPct}%`,
                  background: `linear-gradient(180deg, ${accent}18 0%, transparent 100%)`
                }}
              />
            )}
            {/* Subtle glowing trendline connecting recorded bars */}
            {trendPath && bars.length <= 32 && (
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none"
                style={{ zIndex: 2 }}
              >
                <path
                  d={trendPath}
                  fill="none"
                  stroke={accent}
                  strokeWidth="1.3"
                  strokeOpacity="0.45"
                  vectorEffect="non-scaling-stroke"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
            {/* Dotted horizontal goal threshold */}
            {goal > 0 && (
              <div
                className="absolute left-0 right-0 border-t border-dashed pointer-events-none flex justify-end"
                style={{ bottom: `${goalPct}%`, borderColor: `${accent}88`, zIndex: 3 }}
              >
                {goalLabel && (
                  <span
                    className="-mt-4 text-[10px] font-bold px-1.5 py-0.5 rounded-full tabular"
                    style={{ background: "var(--surface)", color: accent }}
                  >
                    {goalLabel}
                  </span>
                )}
              </div>
            )}

            {bars.map((b) => {
              const hasData = b.value > 0;
              const hPct = hasData ? Math.max(8, Math.round((b.value / safeMax) * 100)) : 4;
              const isSel = b.key === activeKey || (!activeKey && b.isSelected);
              return (
                <button
                  key={b.key}
                  type="button"
                  onClick={() => {
                    setActiveKey(b.key);
                    onSelectBar?.(b);
                  }}
                  className="relative flex-1 h-full flex items-end justify-center bg-transparent border-0 p-0 cursor-pointer group"
                  style={{ zIndex: 1 }}
                  title={b.label}
                >
                  <div
                    className="w-full max-w-[16px] rounded-full transition-all duration-300"
                    style={{
                      height: `${hPct}%`,
                      background: !hasData
                        ? "var(--surface-2)"
                        : b.metGoal
                        ? `linear-gradient(180deg, ${accent}, ${accent}aa)`
                        : `linear-gradient(180deg, ${missColor}cc, ${missColor}44)`,
                      boxShadow: isSel && hasData
                        ? `0 0 0 2px ${(b.metGoal ? accent : missColor)}99, 0 4px 12px ${(b.metGoal ? accent : missColor)}33`
                        : undefined,
                      opacity: hasData ? (isSel ? 1 : 0.92) : 0.45
                    }}
                  />
                </button>
              );
            })}
          </div>

          {/* X-axis labels */}
          <div className="flex justify-between items-center text-[10.5px] text-[var(--muted)] tabular">
            {bars.map((b, i) => (
              <span
                key={`xl-${i}`}
                className="flex-1 text-center truncate"
                style={{
                  color: b.isSelected ? "var(--text)" : "var(--muted)",
                  fontWeight: b.isSelected ? 700 : 500
                }}
              >
                {b.bottomLabel || ""}
              </span>
            ))}
          </div>
        </div>

        <div className="flex flex-col justify-between pb-5 text-[10px] text-[var(--muted)] tabular text-right shrink-0">
          {ticks.map((t, i) => <span key={i}>{formatY(t)}</span>)}
        </div>
      </div>

      {/* Inline legend matching Google Health with per-metric 2-tone theme */}
      <div className="flex items-center justify-center gap-4 text-[11px] text-[var(--muted)] pt-0.5">
        {goal > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 border-t border-dashed" style={{ borderColor: accent }} />
            Goal
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: `linear-gradient(180deg, ${accent}, ${accent}aa)` }} />
          Goal met
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: `linear-gradient(180deg, ${missColor}cc, ${missColor}55)` }} />
          Under goal
        </span>
      </div>
    </div>
  );
}

/** Google Health-style 3-band readiness line chart (1–29 low, 30–64 moderate, 65–100 high) */
function ReadinessBandsChart({
  bars,
  onSelectBar
}: {
  bars: ChartBar[];
  onSelectBar?: (b: ChartBar) => void;
}) {
  const W = 320;
  const H = 180;
  const left = 8;
  const right = 278;
  const top = 12;
  const bottom = 148;
  const plotW = right - left;
  const plotH = bottom - top;
  const toX = (i: number) => (bars.length <= 1 ? left + plotW / 2 : left + (i / (bars.length - 1)) * plotW);
  const toY = (v: number) => top + (1 - Math.max(0, Math.min(100, v)) / 100) * plotH;

  const y100 = toY(100);
  const y65 = toY(65);
  const y30 = toY(30);
  const y1 = toY(1);

  const pts = bars.map((b, i) => ({ b, x: toX(i), y: b.value > 0 ? toY(b.value) : null }));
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

  const dotColor = (v: number) => (v >= 65 ? "#4ade80" : v >= 30 ? "#93c5fd" : "#fb923c");

  return (
    <div className="space-y-3">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-52 overflow-visible">
        {/* 3 Shaded Threshold Bands */}
        <rect x={left} y={y100} width={plotW} height={y65 - y100} rx={4} fill="rgba(74,222,128,0.16)" />
        <rect x={left} y={y65} width={plotW} height={y30 - y65} fill="rgba(147,197,253,0.14)" />
        <rect x={left} y={y30} width={plotW} height={y1 - y30} rx={4} fill="rgba(251,146,60,0.14)" />

        {/* Dotted boundary thresholds */}
        <line x1={left} x2={right} y1={y65} y2={y65} stroke="rgba(74,222,128,0.55)" strokeDasharray="2 4" strokeWidth="1.2" />
        <line x1={left} x2={right} y1={y30} y2={y30} stroke="rgba(147,197,253,0.55)" strokeDasharray="2 4" strokeWidth="1.2" />

        {/* Right-side ticks */}
        {([100, 65, 30, 1] as const).map((t) => (
          <text key={t} x={right + 8} y={toY(t) + 4} fontSize="10.5" fill="var(--muted)" className="tabular">
            {t}
          </text>
        ))}

        {/* Trend line */}
        {segments.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="#4ade80" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        ))}

        {/* Threshold-colored dots */}
        {pts.map((p) => {
          if (p.y == null) return null;
          return (
            <circle
              key={p.b.key}
              cx={p.x}
              cy={p.y}
              r={p.b.isSelected ? 5 : 3.6}
              fill={dotColor(p.b.value)}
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
              y={H - 6}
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
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11.5px] text-[var(--muted)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full" style={{ background: "#fb923c" }} />
          1–29 low
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full" style={{ background: "#93c5fd" }} />
          30–64 moderate
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full" style={{ background: "#4ade80" }} />
          65–100 high
        </span>
      </div>
    </div>
  );
}

export default function MetricDetailView({
  metric,
  onClose,
  onAskCoach,
  onSelectMetric
}: {
  metric: MetricKey;
  onClose: () => void;
  onAskCoach: (prompt?: string) => void;
  onSelectMetric?: (k: MetricKey) => void;
}) {
  const meta = METRIC_META[metric];
  const [range, setRange] = useState<ChartRange>(metric === "hrv" || metric === "rhr" ? "W" : "D");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [goal, setGoal] = useState(meta.defaultGoal);
  const [valueMap, setValueMap] = useState<Map<string, number>>(() => new Map());
  const [sleepByDate, setSleepByDate] = useState<Map<string, SleepRow>>(() => new Map());
  const [hydLogs, setHydLogs] = useState<HydrationLogRow[]>([]);
  const [dayMeals, setDayMeals] = useState<MealLogRow[]>([]);
  const [hrData, setHrData] = useState<HrPayload | null>(null);
  const [readyZMap, setReadyZMap] = useState<Map<string, { hrvZ: number | null; rhrZ: number | null }>>(() => new Map());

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
        } else if (metric === "readiness") {
          const vit = await apiFetch<{
            scores: Array<{ date: string; custom_readiness_score: number | null; hrv_zscore_14d: number | null; rhr_zscore_14d: number | null }>;
          }>("/api/vitals?days=365");
          const m = new Map<string, number>();
          const zm = new Map<string, { hrvZ: number | null; rhrZ: number | null }>();
          for (const s of vit.scores || []) {
            if (s.custom_readiness_score != null && s.custom_readiness_score > 0) {
              m.set(s.date, Math.round(Number(s.custom_readiness_score)));
              zm.set(s.date, { hrvZ: s.hrv_zscore_14d, rhrZ: s.rhr_zscore_14d });
            }
          }
          setValueMap(m);
          setReadyZMap(zm);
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

  // Day-specific intraday fetches for Hydration logs, Meals & Heart Rate 1-min samples
  useEffect(() => {
    if (metric === "water" && range === "D") {
      apiFetch<{ hydration?: HydrationLogRow[] }>(`/api/today?date=${selectedDate}`)
        .then((r) => setHydLogs(r.hydration || []))
        .catch(() => setHydLogs([]));
    }
    if (metric === "calories_in" && range === "D") {
      apiFetch<{ meals?: MealLogRow[] }>(`/api/today?date=${selectedDate}`)
        .then((r) => setDayMeals(r.meals || []))
        .catch(() => setDayMeals([]));
    }
    if ((metric === "heart_rate" || metric === "zone_min") && range === "D") {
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
    if (metric === "readiness") {
      if (range === "D") {
        if (heroVal >= 65) return "Solid recovery — your body is ready for a push";
        if (heroVal >= 30) return "Moderate recovery — steady training fits today";
        return heroVal > 0 ? "Low recovery — prioritize rest and light movement" : "No readiness score recorded for this day";
      }
      if (series.avgVal >= 65) return "High readiness means that you were rested, recovered and primed to work out";
      if (series.avgVal >= 30) return "Moderate readiness across this window — balance intensity with recovery";
      return "Recovery trended low in this window";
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
              ) : metric === "readiness" && range !== "D" ? (
                <span className="text-[32px] font-extrabold leading-none tracking-tight">
                  {heroVal >= 65 ? "Mostly high" : heroVal >= 30 ? "Mostly moderate" : heroVal > 0 ? "Mostly low" : "—"}
                </span>
              ) : metric === "readiness" && range === "D" ? (
                <>
                  <span className="text-[36px] font-extrabold leading-none tracking-tight">
                    {loading ? "—" : heroVal > 0 ? Math.round(heroVal) : "—"}
                  </span>
                  {heroVal > 0 && (
                    <span className="text-[15px] font-bold" style={{ color: heroVal >= 65 ? "#4ade80" : heroVal >= 30 ? "#93c5fd" : "#fb923c" }}>
                      {heroVal >= 65 ? "High" : heroVal >= 30 ? "Moderate" : "Low"}
                    </span>
                  )}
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

          {metric !== "heart_rate" && (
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
                  strokeDashoffset={
                    goal > 0
                      ? circ * (1 - (range === "D" ? pct / 100 : Math.min(1, series.goalCount / Math.max(1, series.bars.length))))
                      : circ * 0.25
                  }
                  style={{ transition: "stroke-dashoffset 0.5s ease" }}
                />
              </svg>
              {range === "D" ? (
                <Icon className="w-5 h-5 absolute" style={{ color: meta.accent }} />
              ) : (
                <div className="absolute flex flex-col items-center leading-none tabular">
                  <span className="text-[12px] font-black" style={{ color: meta.accent }}>
                    {goal > 0 ? `${series.goalCount}/${series.bars.length}` : `${series.daysWithData}d`}
                  </span>
                  <span className="text-[9px] text-[var(--muted)] mt-0.5">{goal > 0 ? "hit" : "log"}</span>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Primary Interactive Visualization */}
        {metric === "readiness" && range === "D" ? (() => {
          const z = readyZMap.get(selectedDate);
          const hrvDesc = z?.hrvZ == null ? "No baseline yet" : z.hrvZ >= 0.4 ? "Higher than usual" : z.hrvZ <= -0.4 ? "Lower than usual" : "Within usual range";
          const rhrDesc = z?.rhrZ == null ? "No baseline yet" : z.rhrZ <= -0.4 ? "Lower than usual" : z.rhrZ >= 0.4 ? "Higher than usual" : "Within usual range";
          const impacts: Array<{ key: MetricKey; title: string; desc: string; Icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }> }> = [
            { key: "hrv", title: "Heart rate variability (HRV)", desc: hrvDesc, Icon: HeartPulse },
            { key: "sleep", title: "Past week of sleep", desc: "Duration and consistency", Icon: MoonStar },
            { key: "rhr", title: "Resting heart rate (RHR)", desc: rhrDesc, Icon: Activity }
          ];
          return (
            <section className="space-y-3">
              <div className="space-y-1 px-0.5">
                <h2 className="text-[17px] font-bold tracking-tight">What had an impact on your readiness</h2>
                <p className="text-[13px] text-[var(--muted)]">Key indicators of recovery used to compute your daily score</p>
              </div>
              <div className="space-y-2">
                {impacts.map((imp) => {
                  const ImpIcon = imp.Icon;
                  return (
                    <button
                      key={imp.key}
                      type="button"
                      onClick={() => onSelectMetric?.(imp.key)}
                      className="w-full fh-card rounded-2xl p-3.5 flex items-center gap-3.5 text-left cursor-pointer border"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <span className="w-9 h-9 rounded-xl fh-soft inline-flex items-center justify-center shrink-0">
                        <ImpIcon className="w-5 h-5" style={{ color: "#a78bfa" }} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[14.5px] font-bold text-[var(--text)]">{imp.title}</div>
                        <div className="text-[12.5px] text-[var(--muted)]">{imp.desc}</div>
                      </div>
                      <span className="text-[var(--muted)] text-[14px]">›</span>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })() : meta.chartStyle === "readiness_bands" && range !== "D" ? (
          <section className="fh-card rounded-3xl p-4">
            <ReadinessBandsChart
              bars={series.bars}
              onSelectBar={(b) => {
                if (range === "W" || range === "M") {
                  const diff = Math.round((Date.parse(`${todayIstYmd()}T00:00:00Z`) - Date.parse(`${b.key}T00:00:00Z`)) / 86_400_000);
                  if (Number.isFinite(diff) && diff >= 0) { setRange("D"); setOffset(diff); }
                }
              }}
            />
          </section>
        ) : metric === "sleep" && range === "D" ? (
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
        ) : metric === "zone_min" && range === "D" ? (
          <section className="fh-card rounded-3xl p-4">
            {hrData && hrData.samples.length > 0 ? (
              <HourlyZoneChart samples={hrData.samples} zones={hrData.zones} />
            ) : (
              <div className="py-8 text-center text-[13.5px] text-[var(--muted)]">
                No intraday heart-rate data yet to split hourly zone minutes for {offset === 0 ? "today" : fmtShortDate(selectedDate)}.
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
        ) : metric === "calories_in" && range === "D" ? (
          <FoodAndDrinkTimeline
            meals={dayMeals}
            accent={meta.accent}
            missColor={meta.missColor}
            onLogSlot={(slotLabel) => onAskCoach(`Log ${slotLabel}`)}
          />
        ) : metric === "water" && range === "D" ? (
          <section className="fh-card rounded-3xl p-4">
            <HourlyHydrationChart logs={hydLogs} accent={meta.accent} />
          </section>
        ) : meta.chartStyle === "line_goal" && range !== "D" ? (
          <section
            className="fh-card rounded-3xl p-4"
            style={{ background: `linear-gradient(180deg, ${meta.accent}0f 0%, var(--surface) 58%)` }}
          >
            <RangeLineChart
              bars={series.bars}
              bandLow={goal * 0.9}
              bandHigh={Math.max(goal * 1.25, series.yMax * 0.9)}
              legendKind="goal"
              accent={meta.accent}
              missColor={meta.missColor}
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
          <section
            className="fh-card rounded-3xl p-4"
            style={{ background: `linear-gradient(180deg, ${meta.accent}0f 0%, var(--surface) 58%)` }}
          >
            <RangeLineChart
              bars={series.bars}
              bandLow={personalRange.low}
              bandHigh={personalRange.high}
              legendKind="range"
              accent={meta.accent}
              missColor={meta.missColor}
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
          <section
            className="fh-card rounded-3xl p-4 space-y-2"
            style={{ background: `linear-gradient(180deg, ${meta.accent}12 0%, var(--surface) 58%)` }}
          >
            <CapsuleBarChart
              bars={series.bars}
              goal={goal}
              yMax={series.yMax}
              accent={meta.accent}
              missColor={meta.missColor}
              formatY={(v) => meta.fmt(v)}
              goalLabel={goal > 0 ? meta.fmt(goal) : undefined}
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

        {/* Chronological Breakdown List (Google Health bottom section with inline mini-bars) */}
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
            <div className="space-y-3">
              {breakdownRows.length === 0 ? (
                <div className="fh-card rounded-3xl px-4 py-5 text-center text-[13px] text-[var(--muted)]">No historical records yet.</div>
              ) : (() => {
                const isCap = meta.goalMode === "cap";
                const vals = breakdownRows.map((x) => x[1]);
                const maxVal = Math.max(...vals);
                const minVal = Math.min(...vals);
                const avgVal = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
                const hitCount = goal > 0
                  ? vals.filter((v) => (isCap ? v > 0 && v <= goal : v >= goal)).length
                  : 0;
                const hitRate = goal > 0 ? Math.round((hitCount / Math.max(1, vals.length)) * 100) : null;
                const rowMax = Math.max(goal > 0 ? goal : 1, maxVal, 1);

                // Build last 7 calendar days spark-dot strip
                const valueMap = new Map(breakdownRows);
                const todayYmd = todayIstYmd();
                const sparkDays = Array.from({ length: 7 }, (_, idx) => {
                  const d = addDaysYmd(todayYmd, -(6 - idx));
                  const val = valueMap.get(d) ?? 0;
                  const dt = new Date(`${d}T00:00:00Z`);
                  const dayLetter = dt.toLocaleDateString("en-IN", { weekday: "narrow", timeZone: "UTC" });
                  const met = goal > 0 && val > 0 && (isCap ? val <= goal : val >= goal);
                  return { d, val, dayLetter, met };
                });

                const fmtWeekday = (ymd: string) => {
                  const dt = new Date(`${ymd}T00:00:00Z`);
                  return dt.toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });
                };

                return (
                  <>
                    {/* 3-Chip Summary Strip (Best/Lowest · Avg · Hit rate) */}
                    <div className="grid grid-cols-3 gap-2">
                      <div className="fh-card rounded-2xl px-3 py-2.5 text-center">
                        <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
                          {isCap ? "Lowest" : "Best"}
                        </div>
                        <div className="text-[16px] font-extrabold tabular mt-0.5" style={{ color: meta.accent }}>
                          {meta.fmt(isCap ? minVal : maxVal)}
                        </div>
                      </div>
                      <div className="fh-card rounded-2xl px-3 py-2.5 text-center">
                        <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">Avg</div>
                        <div className="text-[16px] font-extrabold tabular mt-0.5">
                          {meta.fmt(avgVal)}
                        </div>
                      </div>
                      <div className="fh-card rounded-2xl px-3 py-2.5 text-center">
                        <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
                          {hitRate !== null ? (isCap ? "Under cap" : "Hit rate") : "Days"}
                        </div>
                        <div className="text-[16px] font-extrabold tabular mt-0.5" style={{ color: hitRate !== null && hitRate >= 60 ? meta.accent : meta.missColor }}>
                          {hitRate !== null ? `${hitRate}%` : vals.length}
                        </div>
                      </div>
                    </div>

                    {/* 7-Day Spark-Dot Strip */}
                    <div className="fh-card rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[var(--muted)] shrink-0">Last 7d</span>
                      <div className="flex items-center gap-2.5 flex-1 justify-end">
                        {sparkDays.map((sd) => {
                          const dotBg = sd.val <= 0
                            ? "var(--surface-2)"
                            : sd.met
                            ? meta.accent
                            : meta.missColor;
                          return (
                            <button
                              key={sd.d}
                              type="button"
                              onClick={() => {
                                const diff = Math.round((Date.parse(`${todayYmd}T00:00:00Z`) - Date.parse(`${sd.d}T00:00:00Z`)) / 86_400_000);
                                if (Number.isFinite(diff) && diff >= 0) { setRange("D"); setOffset(diff); }
                              }}
                              className="flex flex-col items-center gap-1 bg-transparent border-0 p-0 cursor-pointer"
                              title={`${fmtDayLabel(sd.d)}: ${sd.val > 0 ? meta.fmt(sd.val) : "No data"}`}
                            >
                              <span
                                className="w-3.5 h-3.5 rounded-full transition-transform"
                                style={{
                                  background: dotBg,
                                  opacity: sd.val <= 0 ? 0.4 : sd.met ? 1 : 0.7,
                                  boxShadow: sd.met ? `0 0 8px ${meta.accent}66` : undefined
                                }}
                              />
                              <span className="text-[10px] font-medium text-[var(--muted)] leading-none">{sd.dayLetter}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Timeline Rows with Weekday Badge, vs-Avg Delta, Goal Badge & Gradient Bar */}
                    <div className="fh-card rounded-3xl overflow-hidden divide-y" style={{ borderColor: "var(--border)" }}>
                      {breakdownRows.map(([d, v]) => {
                        const rowPct = Math.min(100, Math.max(5, Math.round((v / rowMax) * 100)));
                        const met = goal > 0 && v > 0 && (isCap ? v <= goal : v >= goal);
                        const deltaPct = avgVal > 0 ? Math.round(((v - avgVal) / avgVal) * 100) : 0;
                        const deltaGood = isCap ? deltaPct <= 0 : deltaPct >= 0;
                        const isTop = isCap
                          ? v === minVal && breakdownRows.length > 1
                          : v === maxVal && breakdownRows.length > 1;
                        return (
                          <button
                            key={d}
                            type="button"
                            onClick={() => {
                              const diff = Math.round((Date.parse(`${todayYmd}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000);
                              if (Number.isFinite(diff) && diff >= 0) { setRange("D"); setOffset(diff); }
                            }}
                            className="w-full px-4 py-3 flex items-center gap-3 bg-transparent border-0 cursor-pointer text-left"
                            style={{ borderColor: "var(--border)" }}
                          >
                            {/* Weekday pill */}
                            <div
                              className="w-10 h-10 rounded-2xl flex flex-col items-center justify-center shrink-0 tabular"
                              style={{
                                background: met ? `${meta.accent}24` : `${meta.missColor}1c`,
                                color: met ? meta.accent : meta.missColor
                              }}
                            >
                              <span className="text-[9.5px] font-bold uppercase leading-none">{fmtWeekday(d)}</span>
                              <span className="text-[12.5px] font-extrabold leading-tight" style={{ color: "var(--text)" }}>
                                {Number(d.slice(8, 10))}
                              </span>
                            </div>

                            {/* Center label + badges + gradient bar */}
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[13.5px] font-bold text-[var(--text)]">{fmtDayLabel(d)}</span>
                                {isTop && (
                                  <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: `${meta.accent}24`, color: meta.accent }}>
                                    {isCap ? "Lowest" : "Peak"}
                                  </span>
                                )}
                                {met && (
                                  <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: `${meta.accent}26`, color: meta.accent }}>
                                    {isCap ? "Under cap ✓" : "Goal ✓"}
                                  </span>
                                )}
                                {avgVal > 0 && breakdownRows.length > 1 && (
                                  <span
                                    className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-full tabular"
                                    style={{
                                      background: deltaGood ? `${meta.accent}1f` : `${meta.missColor}1f`,
                                      color: deltaGood ? meta.accent : meta.missColor
                                    }}
                                  >
                                    {deltaPct >= 0 ? "+" : ""}{deltaPct}%
                                  </span>
                                )}
                              </div>
                              <div className="h-2 w-full rounded-full fh-soft overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all duration-300"
                                  style={{
                                    width: `${rowPct}%`,
                                    background: met
                                      ? `linear-gradient(90deg, ${meta.accent}bb, ${meta.accent})`
                                      : `linear-gradient(90deg, ${meta.missColor}55, ${meta.missColor}cc)`
                                  }}
                                />
                              </div>
                            </div>

                            {/* Right numeric readout */}
                            <span className="text-[16px] font-extrabold tabular shrink-0 text-right">
                              {meta.fmt(v)}{" "}
                              {meta.unit && meta.unit !== "g" ? (
                                <span className="text-[11px] font-medium text-[var(--muted)]">{meta.unit}</span>
                              ) : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                );
              })()}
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
