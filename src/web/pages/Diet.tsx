import React, { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { apiFetch } from "../lib/api";
import type { MetricKey } from "../components/MetricDetailView";

interface Props {
  refreshTick: number;
  onOpenVProfile: (sub?: "hrv" | "rhr" | "spo2" | "temp" | "resp") => void;
  onOpenMetric?: (key: MetricKey) => void;
  onToast: (msg: string) => void;
  onLogged: () => void;
}

interface MealRow {
  id: string;
  meal_name: string;
  meal_type: string;
  calories_kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  start_time: string;
}

interface TodayDietPayload {
  date: string;
  goals: {
    daily_calories_cap_min: number;
    daily_calories_cap: number;
    daily_protein_g: number;
    daily_fiber_min_g: number;
    daily_fiber_goal_g: number;
    daily_water_ml: number;
  };
  activity: { total_calories_kcal: number } | null;
  score: {
    calories_in: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    fiber_g: number;
    water_ml: number;
  } | null;
  sleep: { efficiency_pct: number; duration_min: number } | null;
  meals: MealRow[];
  workouts: Array<{ id: string }>;
}

function shiftYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays)).toISOString().slice(0, 10);
}

function BarRow({ label, cur, goal, color, note }: { label: string; cur: number; goal: number; color: string; note?: string }) {
  const pct = Math.min(100, Math.round((cur / Math.max(1, goal)) * 100));
  const left = Math.max(0, Math.round(goal - cur));
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[12.5px] tabular">
        <span className="font-semibold">{label}{note ? <span className="text-[var(--muted)] font-normal text-[11.5px]"> · {note}</span> : null}</span>
        <span><strong style={{ color }}>{Math.round(cur)}g</strong> <span className="text-[var(--muted)] text-[11.5px]">/ {goal}g · {left > 0 ? `${left}g left` : "Hit ✓"}</span></span>
      </div>
      <div className="h-2.5 rounded-full fh-soft overflow-hidden">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  );
}

export default function DietPage({ refreshTick, onOpenMetric, onToast, onLogged }: Props) {
  const [dayOffset, setDayOffset] = useState(0);
  const [data, setData] = useState<TodayDietPayload | null>(null);
  const [metOpen, setMetOpen] = useState(false);
  const [loggingWater, setLoggingWater] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const todayIst = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const selectedDate = shiftYmd(todayIst, -dayOffset);

  useEffect(() => {
    apiFetch<TodayDietPayload>(`/api/today?date=${selectedDate}`)
      .then(setData)
      .catch(() => {});
  }, [selectedDate, refreshTick]);

  const deleteMeal = async (m: MealRow) => {
    if (confirmDeleteId !== m.id) {
      setConfirmDeleteId(m.id);
      return;
    }
    if (deletingId) return;
    setDeletingId(m.id);
    try {
      const res = await apiFetch<{ deleted: boolean; googleDeleted: boolean }>("/api/log/meal/delete", {
        method: "POST",
        body: JSON.stringify({ id: m.id })
      });
      setConfirmDeleteId(null);
      onToast(
        res.googleDeleted
          ? `Deleted ${m.meal_name} ✓`
          : `Removed ${m.meal_name} locally (3rd-party entry won't re-sync)`
      );
      onLogged();
    } catch (e) {
      onToast(`Delete failed: ${e instanceof Error ? e.message : "Error"}`);
    } finally {
      setDeletingId(null);
    }
  };

  const addWater = async (ml: number) => {
    if (loggingWater) return;
    setLoggingWater(true);
    try {
      await apiFetch("/api/log/hydration", { method: "POST", body: JSON.stringify({ volumeMl: ml, drinkType: "water" }) });
      onToast(`Water +${ml === 1000 ? "1 L" : `${ml} ml`} logged ✓`);
      onLogged();
    } catch (e) {
      onToast(`Water log failed: ${e instanceof Error ? e.message : "Error"}`);
    } finally {
      setLoggingWater(false);
    }
  };

  const kcalIn = data?.score?.calories_in ?? data?.meals?.reduce((s, m) => s + (m.calories_kcal || 0), 0) ?? 0;
  const kcalCapMin = data?.goals?.daily_calories_cap_min ?? 1900;
  const kcalCap = data?.goals?.daily_calories_cap ?? 2100;
  const watchBurn = data?.activity?.total_calories_kcal ?? 0;
  const hasDeficit = watchBurn > 0 && kcalIn > 0;
  const deficit = watchBurn - kcalIn;
  const prot = data?.score?.protein_g ?? 0;
  const carbs = data?.score?.carbs_g ?? 0;
  const fat = data?.score?.fat_g ?? 0;
  const fiber = data?.score?.fiber_g ?? 0;
  const waterMl = data?.score?.water_ml ?? 0;
  const waterGoal = data?.goals?.daily_water_ml ?? 3250;
  const totalGlasses = Math.max(1, Math.round(waterGoal / 250));
  const filledGlasses = Math.min(totalGlasses, Math.floor(waterMl / 250));
  const chiaWaterGoal = Math.min(3000, waterGoal);
  const needChia = fiber < (data?.goals?.daily_fiber_min_g ?? 25) || waterMl < chiaWaterGoal;

  // Deterministic Metabolic Load / Insulin-Sensitivity Index (0–100)
  const glTiming = Math.max(0, Math.min(40, 32 + Math.min(8, Math.round(fiber * 0.35)) - (carbs > 220 ? 8 : 0)));
  const postMeal = Math.min(25, (data?.workouts?.length ? 16 : 8) + 4);
  const sleepPts = data?.sleep ? Math.min(20, Math.round((data.sleep.efficiency_pct / 100) * 19)) : 16;
  const rhrPts = 13;
  const metScore = glTiming + postMeal + sleepPts + rhrPts;

  return (
    <div className="space-y-3.5">
      {/* Calorie Cap Card with inline ‹ › (30-day browse) */}
      <section id="calories" className="fh-card rounded-3xl p-4 space-y-3 transition-shadow">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[13px] text-[var(--muted)] font-medium flex items-center gap-2 mb-1">
              <span>Calorie Cap</span>
              <span className="inline-flex items-center gap-1.5 tabular">
                <button onClick={() => setDayOffset((d) => Math.min(30, d + 1))} className="w-8 h-8 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[18px] leading-none" aria-label="Previous day">‹</button>
                <span className="text-[13px] font-semibold">{dayOffset === 0 ? "Today" : selectedDate}</span>
                <button onClick={() => setDayOffset((d) => Math.max(0, d - 1))} disabled={dayOffset === 0} className="w-8 h-8 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[18px] leading-none disabled:opacity-30" aria-label="Next day">›</button>
                <button onClick={() => setDayOffset(0)} disabled={dayOffset === 0} className="w-8 h-8 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[13px] leading-none disabled:opacity-30" aria-label="Back to today">↺</button>
              </span>
            </div>
            <button
              type="button"
              onClick={() => onOpenMetric?.("calories_in")}
              className="text-[28px] font-extrabold tabular leading-tight bg-transparent border-0 p-0 cursor-pointer text-left"
              style={{ color: "var(--text)" }}
            >
              {kcalIn.toLocaleString()} <span className="text-[14px] font-medium text-[var(--muted)]">/ {kcalCap.toLocaleString()} kcal ›</span>
            </button>
          </div>
          <span className="px-3 py-1 rounded-full text-[12px] font-bold tabular shrink-0" style={{ background: kcalIn > kcalCap ? "rgba(225,29,72,0.14)" : "var(--teal-soft)", color: kcalIn > kcalCap ? "var(--rose)" : "var(--teal)" }}>
            {kcalIn > kcalCap ? `+${kcalIn - kcalCap} over` : `${kcalCap - kcalIn} left`}
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="h-3 rounded-full fh-soft overflow-hidden">
            <div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.round((kcalIn / Math.max(1, kcalCap)) * 100))}%`, background: kcalIn > kcalCap ? "var(--rose)" : "linear-gradient(90deg,#fb923c,#e05d2f)" }} />
          </div>
          <div className="flex justify-between text-[11.5px] text-[var(--muted)] tabular">
            <span>Target band: {kcalCapMin.toLocaleString()}–{kcalCap.toLocaleString()} kcal</span>
            <span>
              Deficit:{" "}
              {hasDeficit ? (
                <strong style={{ color: deficit >= 700 ? "var(--green)" : "var(--teal)" }}>
                  {deficit >= 0 ? `−${deficit}` : `+${Math.abs(deficit)}`} kcal
                </strong>
              ) : (
                <strong>—</strong>
              )}
            </span>
          </div>
        </div>

        {/* Horizontal Macro Bars (NO macro circles) */}
        <div className="pt-2 border-t space-y-2.5" style={{ borderColor: "var(--border)" }}>
          <button type="button" onClick={() => onOpenMetric?.("protein")} className="w-full text-left bg-transparent border-0 p-0 cursor-pointer">
            <BarRow label="Protein" cur={prot} goal={data?.goals?.daily_protein_g ?? 120} color="var(--teal)" note="Locked cap" />
          </button>
          <BarRow label="Dietary Fiber" cur={fiber} goal={data?.goals?.daily_fiber_goal_g ?? 30} color="var(--green)" note={`${data?.goals?.daily_fiber_min_g ?? 25}–${data?.goals?.daily_fiber_goal_g ?? 30}g`} />
          <BarRow label="Carbs" cur={carbs} goal={185} color="var(--cyan)" note={`Net ${Math.max(0, Math.round(carbs - fiber))}g`} />
          <BarRow label="Fat" cur={fat} goal={65} color="var(--amber)" />
        </div>
      </section>

      {/* Hydration (dynamic glasses from goals) */}
      <section id="hydration" className="fh-card rounded-3xl p-4 space-y-2.5 transition-shadow">
        <button type="button" onClick={() => onOpenMetric?.("water")} className="w-full flex items-center justify-between text-left bg-transparent border-0 p-0 cursor-pointer">
          <div>
            <div className="text-[13px] font-bold" style={{ color: "var(--sky)" }}>Hydration · Plain Water ›</div>
            <div className="text-[12px] text-[var(--muted)]">Zero-sugar sodas excluded · {totalGlasses} glasses</div>
          </div>
          <div className="text-right tabular">
            <div className="text-lg font-extrabold">{(waterMl / 1000).toFixed(2)}<span className="text-[13px] font-semibold text-[var(--muted)]"> / {(waterGoal / 1000).toFixed(2)} L</span></div>
            <div className="text-[12px] font-bold" style={{ color: "var(--sky)" }}>{filledGlasses}/{totalGlasses} · {Math.min(100, Math.round((waterMl / Math.max(1, waterGoal)) * 100))}%</div>
          </div>
        </button>
        <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${totalGlasses},1fr)` }}>
          {Array.from({ length: totalGlasses }, (_, i) => (
            <div key={i} className="h-6 rounded-md" style={{ background: i < filledGlasses ? "linear-gradient(180deg,#38bdf8,#0284c7)" : "var(--surface-2)" }} />
          ))}
        </div>
        {dayOffset === 0 ? (
          <div className="grid grid-cols-3 gap-1.5 text-[12.5px] font-bold" style={{ color: "var(--sky)" }}>
            {[250, 500, 1000].map((ml) => (
              <button key={ml} disabled={loggingWater} onClick={() => addWater(ml)} className="py-2 rounded-xl fh-soft cursor-pointer border-0 disabled:opacity-50">
                {ml === 1000 ? "+1 L" : `+${ml} ml`}
              </button>
            ))}
          </div>
        ) : (
          <div className="text-[12px] text-[var(--muted)] text-center py-1">
            Viewing {selectedDate} · tap ↺ on Calorie Cap to log today&apos;s water
          </div>
        )}
      </section>

      {/* Expanded Metabolic Load / Insulin-Sensitivity Index */}
      <section id="metabolic" className="fh-card rounded-3xl p-4 space-y-2.5 transition-shadow" style={{ background: "linear-gradient(135deg,rgba(245,158,11,0.14),rgba(249,115,22,0.09))", borderColor: "rgba(245,158,11,0.34)" }}>
        <button onClick={() => setMetOpen((v) => !v)} className="w-full flex items-center justify-between text-left cursor-pointer bg-transparent border-0 p-0">
          <div>
            <div className="text-[12px] font-bold uppercase tracking-wider" style={{ color: "#f59e0b" }}>Metabolic Load Index · Deterministic</div>
            <div className="text-base font-extrabold tabular">Insulin Sensitivity <span style={{ color: "#fb923c" }}>{metScore}</span><span className="text-[13px] font-medium text-[var(--muted)]"> / 100</span></div>
          </div>
          <span className="text-[12px] font-bold px-2.5 py-1 rounded-full fh-soft text-[var(--muted)]">{metOpen ? "▴" : "▾"}</span>
        </button>
        <div className="grid grid-cols-4 gap-1.5 text-center text-[12px] tabular">
          <div className="fh-soft rounded-xl py-1.5"><div className="text-[var(--muted)] text-[12px]">GL/Timing</div><strong style={{ color: "#f59e0b" }}>{glTiming}/40</strong></div>
          <div className="fh-soft rounded-xl py-1.5"><div className="text-[var(--muted)] text-[12px]">Post-Meal</div><strong style={{ color: "#fb923c" }}>{postMeal}/25</strong></div>
          <div className="fh-soft rounded-xl py-1.5"><div className="text-[var(--muted)] text-[12px]">Sleep</div><strong style={{ color: "#a78bfa" }}>{sleepPts}/20</strong></div>
          <div className="fh-soft rounded-xl py-1.5"><div className="text-[var(--muted)] text-[12px]">RHR/Body</div><strong style={{ color: "#f472b6" }}>{rhrPts}/15</strong></div>
        </div>
        <div className={`acc-wrap ${metOpen ? "open" : ""}`}>
          <div className="acc-inner">
            <div className="pt-2 border-t text-[12px] text-[var(--muted)] leading-snug" style={{ borderColor: "var(--border)" }}>
              Wearable proxy only — never diagnoses insulin resistance. For fasting blood work, track METS-IR under V → Labs.
            </div>
          </div>
        </div>
      </section>

      {needChia && (
        <div className="rounded-2xl px-3.5 py-2.5 border text-[13px]" style={{ background: "rgba(217,119,6,0.10)", borderColor: "rgba(217,119,6,0.32)" }}>
          <div className="font-bold text-[12.5px]" style={{ color: "var(--amber)" }}>Evening Chia Reminder</div>
          <div className="text-[12px] text-[var(--muted)]">
            {fiber < 25 ? `Fiber ${Math.round(fiber)}g (<25g)` : ""}{fiber < 25 && waterMl < 3000 ? " · " : ""}{waterMl < 3000 ? `Water ${(waterMl / 1000).toFixed(2)}L (<3.0L)` : ""} — soak 10–15g chia seeds tonight.
          </div>
        </div>
      )}

      {/* Meal Timeline */}
      <section className="fh-card rounded-3xl p-4 space-y-2.5">
        <div className="text-[13px] font-bold">Meals ({data?.meals?.length || 0})</div>
        {(data?.meals || []).length === 0 ? (
          <div className="text-[13.5px] text-[var(--muted)] py-3 text-center space-y-2.5">
            <div>No meals logged for {selectedDate} yet.</div>
            {dayOffset === 0 && (
              <button
                type="button"
                onClick={() => setDayOffset(1)}
                className="px-4 py-2 rounded-full fh-soft text-[13px] font-bold cursor-pointer border-0"
                style={{ color: "var(--teal)" }}
              >
                ‹ View yesterday&apos;s meals
              </button>
            )}
          </div>
        ) : (
          (data?.meals || []).map((m) => {
            const isConfirm = confirmDeleteId === m.id;
            const isDel = deletingId === m.id;
            return (
              <div key={m.id} className="flex justify-between items-center gap-2 border-b last:border-0 pb-2 last:pb-0 text-[13px]" style={{ borderColor: "var(--border)" }}>
                <div className="min-w-0 flex-1">
                  <div className="font-bold truncate">{m.meal_name}</div>
                  <div className="text-[12px] text-[var(--muted)]">{m.meal_type}</div>
                </div>
                <div className="text-right tabular shrink-0">
                  <div className="font-extrabold" style={{ color: "var(--orange)" }}>{m.calories_kcal} kcal</div>
                  <div className="text-[11px]" style={{ color: "var(--teal)" }}>{Math.round(m.protein_g)}g P · {Math.round(m.fiber_g)}g Fib</div>
                </div>
                <button
                  type="button"
                  disabled={isDel}
                  onClick={() => deleteMeal(m)}
                  onBlur={() => { if (confirmDeleteId === m.id) setConfirmDeleteId(null); }}
                  className={`shrink-0 rounded-full border-0 cursor-pointer transition-colors disabled:opacity-50 inline-flex items-center justify-center ${
                    isConfirm
                      ? "px-2.5 h-8 bg-[var(--rose)] text-white text-[11.5px] font-bold"
                      : "w-8 h-8 fh-soft text-[var(--muted)] hover:text-[var(--rose)]"
                  }`}
                  aria-label={isConfirm ? `Confirm delete ${m.meal_name}` : `Delete ${m.meal_name}`}
                  title={isConfirm ? "Tap again to delete" : "Delete meal"}
                >
                  {isConfirm ? (isDel ? "…" : "Delete?") : <Trash2 className="w-4 h-4" />}
                </button>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
