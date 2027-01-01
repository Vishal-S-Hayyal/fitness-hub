import React, { useEffect, useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import { apiFetch, fmtHoursMin } from "../lib/api";
import SleepHypnogram from "../components/SleepHypnogram";
import MetricBarChart, {
  buildCalendarSeries,
  fmtShortDate,
  parseYmd,
  type ChartRange
} from "../components/MetricBarChart";

import type { MetricKey } from "../components/MetricDetailView";

interface Props {
  refreshTick: number;
  onOpenVProfile: (sub?: "hrv" | "rhr" | "spo2" | "temp" | "resp") => void;
  onOpenMetric?: (key: MetricKey) => void;
}

interface SleepRow {
  id: string;
  date: string;
  start_time: string;
  end_time: string;
  duration_min: number;
  deep_min: number;
  rem_min: number;
  light_min: number;
  awake_min: number;
  efficiency_pct: number;
}

interface VitalRow {
  rhr_bpm: number | null;
  hrv_ms: number | null;
  spo2_pct: number | null;
  resp_rate: number | null;
  skin_temp_delta: number | null;
}

const SLEEP_GOAL_MIN = 420; // 7h

export default function SleepPage({ refreshTick, onOpenVProfile, onOpenMetric }: Props) {
  const [range, setRange] = useState<ChartRange>("D");
  const [offset, setOffset] = useState(0);
  const [stageTab, setStageTab] = useState<"timeline" | "benchmark" | "avg30">("benchmark");
  const [sessions, setSessions] = useState<SleepRow[]>([]);
  const [vitals, setVitals] = useState<VitalRow | null>(null);

  useEffect(() => {
    apiFetch<{ sessions: SleepRow[] }>("/api/sleep?days=90")
      .then((res) => {
        const map = new Map<string, SleepRow>();
        for (const s of res.sessions || []) {
          const prev = map.get(s.date);
          const sStaged = s.deep_min + s.rem_min + s.light_min;
          const pStaged = prev ? prev.deep_min + prev.rem_min + prev.light_min : -1;
          if (!prev || sStaged > pStaged || (sStaged === pStaged && s.duration_min > prev.duration_min)) {
            map.set(s.date, s);
          }
        }
        setSessions(Array.from(map.values()).sort((a, b) => (a.date < b.date ? 1 : -1)));
      })
      .catch(() => {});
    apiFetch<{ vitals: VitalRow | null }>("/api/today")
      .then((res) => setVitals(res.vitals || null))
      .catch(() => {});
  }, [refreshTick]);

  const sleepMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of sessions) m.set(s.date, s.duration_min);
    return m;
  }, [sessions]);

  const series = useMemo(
    () => buildCalendarSeries(sleepMap, range, offset, SLEEP_GOAL_MIN, (v) => fmtHoursMin(Math.round(v)), "sleep"),
    [sleepMap, range, offset]
  );

  const cur = sessions[Math.min(offset, Math.max(0, sessions.length - 1))] || sessions[0];
  const tot = cur ? Math.max(1, cur.deep_min + cur.rem_min + cur.light_min + cur.awake_min) : 1;
  const pct = (m: number) => Math.round((m / tot) * 100);

  const stageMeta = cur
    ? [
        { k: "awake", label: "Awake", min: cur.awake_min, pct: pct(cur.awake_min), css: "var(--awake)", bench: [5, 15] },
        { k: "rem",   label: "REM",   min: cur.rem_min,   pct: pct(cur.rem_min),   css: "var(--rem)",   bench: [20, 25] },
        { k: "light", label: "Light", min: cur.light_min, pct: pct(cur.light_min), css: "var(--light)", bench: [50, 60] },
        { k: "deep",  label: "Deep",  min: cur.deep_min,  pct: pct(cur.deep_min),  css: "var(--deep)",  bench: [13, 23] }
      ]
    : [];

  const avgOf = (fn: (s: SleepRow) => number) =>
    sessions.length ? Math.round(sessions.reduce((a, b) => a + fn(b), 0) / sessions.length) : 0;

  return (
    <div className="space-y-4">
      {/* Static D / W / M / 3M / Y Pill */}
      <div className="flex gap-1 p-1 rounded-full fh-card text-[14px] font-bold">
        {(["D", "W", "M", "3M", "Y"] as const).map((r) => (
          <button
            key={r}
            onClick={() => { setRange(r); setOffset(0); }}
            className="flex-1 py-2.5 rounded-full cursor-pointer border-0"
            style={{ background: range === r ? "var(--sky)" : "transparent", color: range === r ? "#041514" : "var(--muted)" }}
          >
            {r}
          </button>
        ))}
      </div>

      {/* Hero Sleep Card — Hypnogram on D, Google Health Avg Bar Chart on W/M/3M/Y */}
      <section
        className="fh-card rounded-3xl p-4 space-y-4"
        onTouchStart={(e) => {
          const x = e.touches[0].clientX;
          (e.currentTarget as HTMLElement).dataset.sx = String(x);
        }}
        onTouchEnd={(e) => {
          if (range !== "D") return;
          const sx = Number((e.currentTarget as HTMLElement).dataset.sx || NaN);
          if (Number.isNaN(sx)) return;
          const dx = e.changedTouches[0].clientX - sx;
          if (dx > 48) setOffset((o) => Math.min(Math.max(0, sessions.length - 1), o + 1));
          else if (dx < -48) setOffset((o) => Math.max(0, o - 1));
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[12.5px] font-bold uppercase tracking-wider" style={{ color: "var(--sky)" }}>Sleep</div>
            <div className="text-[19px] font-bold tracking-tight leading-snug truncate">
              {range === "D"
                ? cur ? `${fmtShortDate(cur.date)} ${parseYmd(cur.date).getUTCFullYear()}` : "Last night"
                : series.rangeLabel}
            </div>
            <button
              type="button"
              onClick={() => onOpenMetric?.("sleep")}
              className="px-2.5 py-1 rounded-full fh-soft text-[11.5px] font-bold border-0 cursor-pointer shrink-0"
              style={{ color: "#818cf8" }}
            >
              Full view ›
            </button>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setOffset((o) => o + 1)}
              className="w-9 h-9 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[22px] leading-none font-medium"
              aria-label="Previous period"
            >
              ‹
            </button>
            <button
              type="button"
              onClick={() => setOffset((o) => Math.max(0, o - 1))}
              disabled={offset === 0}
              className="w-9 h-9 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[22px] leading-none font-medium disabled:opacity-30"
              aria-label="Next period"
            >
              ›
            </button>
            <button
              type="button"
              onClick={() => setOffset(0)}
              disabled={offset === 0}
              className="w-9 h-9 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 disabled:opacity-30"
              aria-label="Back to latest"
              title="Back to latest"
            >
              <RotateCcw className="w-4 h-4 text-[var(--muted)]" />
            </button>
          </div>
        </div>

        {range === "D" ? (
          cur ? (
            <>
              <div className="flex items-end justify-between gap-2">
                <div>
                  <div className="text-[38px] font-extrabold tabular leading-none">{fmtHoursMin(cur.duration_min)}</div>
                  <div className="text-[14px] text-[var(--muted)] mt-1">{cur.awake_min}m awake · {fmtHoursMin(cur.deep_min + cur.rem_min)} restorative</div>
                </div>
                <span className="px-3 py-1.5 rounded-full text-[13.5px] font-bold tabular" style={{ background: "var(--teal-soft)", color: "var(--green)" }}>
                  {cur.efficiency_pct}% eff
                </span>
              </div>
              <SleepHypnogram sleep={cur} showStagesToggle={false} />
            </>
          ) : (
            <div className="text-[15px] text-[var(--muted)] py-4 text-center">No sleep sessions synced yet.</div>
          )
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <div className="flex items-baseline gap-2.5 flex-wrap">
                <span className="text-[38px] font-extrabold tabular leading-none">{fmtHoursMin(Math.round(series.avgVal))}</span>
                <span className="text-[15px] font-semibold text-[var(--muted)]">per night (avg)</span>
              </div>
              <p className="text-[14px] text-[var(--muted)]">
                {series.daysWithData > 0
                  ? <>Hit 7h+ goal on <strong className="text-[var(--text)]">{series.goalCount}</strong> of {series.daysWithData} nights</>
                  : "No sleep data in this window — tap ↻ above to sync more history."}
              </p>
            </div>

            <MetricBarChart
              bars={series.bars}
              goal={SLEEP_GOAL_MIN}
              yMax={series.yMax}
              accent="#0284c7"
              accentPale="rgba(56,189,248,0.42)"
              formatY={(v) => `${Math.round(v / 60)}h`}
              goalLabel="7h"
              heightClass="h-44"
              onSwipePrev={() => setOffset((o) => o + 1)}
              onSwipeNext={() => setOffset((o) => Math.max(0, o - 1))}
              onSelectBar={(b) => {
                if (range === "W" || range === "M") {
                  const idx = sessions.findIndex((s) => s.date === b.key);
                  if (idx >= 0) { setRange("D"); setOffset(idx); }
                }
              }}
            />
          </div>
        )}
      </section>

      {/* Breakdown / Benchmark / 30-day avg */}
      {cur && (
        <section className="fh-card rounded-3xl p-4 space-y-3.5">
          <div className="grid grid-cols-3 gap-1.5 text-[14px] font-bold">
            {([["timeline", "Breakdown"], ["benchmark", "Benchmark"], ["avg30", "30d Avg"]] as const).map(([k, l]) => (
              <button key={k} onClick={() => setStageTab(k)} className="py-2 rounded-full cursor-pointer border-0" style={{ background: stageTab === k ? "var(--teal)" : "var(--surface-2)", color: stageTab === k ? "#041514" : "var(--muted)" }}>
                {l}
              </button>
            ))}
          </div>
          <div className="space-y-3 text-[14.5px]">
            {stageMeta.map((st) => {
              const [lo, hi] = st.bench;
              const ok = st.pct >= lo && st.pct <= hi;
              const avg = st.k === "deep" ? avgOf((s) => s.deep_min) : st.k === "rem" ? avgOf((s) => s.rem_min) : st.k === "light" ? avgOf((s) => s.light_min) : avgOf((s) => s.awake_min);
              const diff = st.min - avg;
              if (stageTab === "avg30") {
                return (
                  <div key={st.k} className="flex justify-between items-center border-b last:border-0 pb-2.5 last:pb-0" style={{ borderColor: "var(--border)" }}>
                    <span className="flex items-center gap-2 font-semibold"><span className="w-3 h-3 rounded-sm" style={{ background: st.css }} />{st.label}</span>
                    <span className="tabular text-[14px]"><strong>{fmtHoursMin(st.min)}</strong> <span className="text-[var(--muted)]">vs {fmtHoursMin(avg)}</span> <strong style={{ color: diff >= 0 ? "var(--teal)" : "var(--muted)" }}>{diff >= 0 ? "+" : ""}{diff}m</strong></span>
                  </div>
                );
              }
              return (
                <div key={st.k} className="space-y-1.5">
                  <div className="flex justify-between tabular text-[14.5px]">
                    <span className="font-semibold">{st.label}{stageTab === "benchmark" ? <span className="text-[var(--muted)] font-normal text-[13px]"> · {lo}–{hi}%</span> : null}</span>
                    <strong style={{ color: stageTab === "benchmark" ? (ok ? "var(--teal)" : "var(--awake)") : undefined }}>{st.pct}% · {fmtHoursMin(st.min)}</strong>
                  </div>
                  <div className="h-2.5 rounded-sm fh-soft overflow-hidden">
                    <div className="h-full rounded-sm" style={{ width: `${st.pct}%`, background: st.css }} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Overnight Vitals → V Profile popover */}
      <section className="fh-card rounded-3xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-[18px] font-bold">Overnight Vitals</div>
          <span className="text-[13px] text-[var(--muted)]">Tap to inspect in V</span>
        </div>
        <div className="grid grid-cols-2 gap-2.5 tabular">
          <button onClick={() => onOpenVProfile("hrv")} className="fh-soft rounded-2xl p-3.5 text-left cursor-pointer border-0">
            <div className="text-[13px] text-[var(--muted)]">HRV (RMSSD)</div>
            <strong className="text-[22px]" style={{ color: "var(--teal)" }}>{vitals?.hrv_ms != null ? `${vitals.hrv_ms} ms` : "—"}</strong>
          </button>
          <button onClick={() => onOpenVProfile("rhr")} className="fh-soft rounded-2xl p-3.5 text-left cursor-pointer border-0">
            <div className="text-[13px] text-[var(--muted)]">Resting HR</div>
            <strong className="text-[22px]" style={{ color: "var(--cyan)" }}>{vitals?.rhr_bpm != null ? `${vitals.rhr_bpm} bpm` : "—"}</strong>
          </button>
          <button onClick={() => onOpenVProfile("spo2")} className="fh-soft rounded-2xl p-3.5 text-left cursor-pointer border-0">
            <div className="text-[13px] text-[var(--muted)]">SpO2</div>
            <strong className="text-[22px]" style={{ color: "var(--green)" }}>{vitals?.spo2_pct != null ? `${vitals.spo2_pct}%` : "—"}</strong>
          </button>
          <button onClick={() => onOpenVProfile("resp")} className="fh-soft rounded-2xl p-3.5 text-left cursor-pointer border-0">
            <div className="text-[13px] text-[var(--muted)]">Breathing</div>
            <strong className="text-[22px]" style={{ color: "var(--rose)" }}>{vitals?.resp_rate != null ? `${vitals.resp_rate} brpm` : "—"}</strong>
          </button>
        </div>
        <button onClick={() => onOpenVProfile("temp")} className="w-full fh-soft rounded-2xl px-4 py-3 flex items-center justify-between text-[15px] tabular cursor-pointer border-0">
          <span className="text-[var(--muted)]">Skin Temp Δ</span>
          <strong style={{ color: "var(--amber)" }}>{vitals?.skin_temp_delta != null ? `${vitals.skin_temp_delta > 0 ? "+" : ""}${vitals.skin_temp_delta}°C ›` : "—"}</strong>
        </button>
      </section>
    </div>
  );
}
