import React, { useEffect, useMemo, useState } from "react";
import { apiFetch, fmtHoursMin } from "../lib/api";
import SleepHypnogram from "../components/SleepHypnogram";

interface Props {
  refreshTick: number;
  onOpenVProfile: (sub?: "hrv" | "rhr" | "spo2" | "temp" | "resp") => void;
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

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SLEEP_GOAL_MIN = 420; // 7h

function parseYmd(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
}

function fmtShortDate(ymd: string): string {
  const dt = parseYmd(ymd);
  return `${dt.getUTCDate()} ${MONTHS_SHORT[dt.getUTCMonth()]}`;
}

function fmtRangeHeader(startYmd: string, endYmd: string, isMonths = false): string {
  if (!startYmd || !endYmd) return "Recent";
  const a = parseYmd(startYmd);
  const b = parseYmd(endYmd);
  if (isMonths) return `${MONTHS_SHORT[a.getUTCMonth()]} ${a.getUTCFullYear()}–${MONTHS_SHORT[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
  if (a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth()) {
    return `${a.getUTCDate()}–${b.getUTCDate()} ${MONTHS_SHORT[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
  }
  return `${a.getUTCDate()} ${MONTHS_SHORT[a.getUTCMonth()]}–${b.getUTCDate()} ${MONTHS_SHORT[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
}

export default function SleepPage({ refreshTick, onOpenVProfile }: Props) {
  const [range, setRange] = useState<"D" | "W" | "M" | "3M" | "Y">("D");
  const [offset, setOffset] = useState(0);
  const [stageTab, setStageTab] = useState<"timeline" | "benchmark" | "avg30">("benchmark");
  const [sessions, setSessions] = useState<SleepRow[]>([]);
  const [vitals, setVitals] = useState<VitalRow | null>(null);

  const fetchDays = range === "3M" || range === "Y" ? 90 : 30;

  useEffect(() => {
    apiFetch<{ sessions: SleepRow[] }>(`/api/sleep?days=${fetchDays}`)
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
  }, [fetchDays, refreshTick]);

  const cur = sessions[offset] || sessions[0];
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

  // Trend chart data for W / M / 3M / Y with bottom date/month labels & right Y-axis
  const trend = useMemo(() => {
    const asc = [...sessions].reverse();
    if (!asc.length) return { bars: [], rangeLabel: "No data", avgMin: 0, goalNights: 0, totalNights: 0, yMax: 540 };
    const win = range === "W" ? asc.slice(-7) : range === "M" ? asc.slice(-30) : asc;
    const avgMin = Math.round(win.reduce((s, r) => s + r.duration_min, 0) / win.length);
    const goalNights = win.filter((r) => r.duration_min >= SLEEP_GOAL_MIN).length;

    if (range === "3M" || range === "Y") {
      const weeks: Array<{ start: string; end: string; rows: SleepRow[] }> = [];
      for (let i = 0; i < win.length; i += 7) {
        const chunk = win.slice(i, i + 7);
        if (chunk.length) weeks.push({ start: chunk[0].date, end: chunk[chunk.length - 1].date, rows: chunk });
      }
      const wkAvgs = weeks.map((w) => Math.round(w.rows.reduce((s, r) => s + r.duration_min, 0) / w.rows.length));
      const yMax = Math.max(540, ...wkAvgs);
      let lastM = -1;
      const bars = weeks.map((w, i) => {
        const m = parseYmd(w.start).getUTCMonth();
        const show = m !== lastM;
        lastM = m;
        return { key: w.start, value: wkAvgs[i], subLabel: show ? MONTHS_SHORT[m] : undefined, met: wkAvgs[i] >= SLEEP_GOAL_MIN, title: `${fmtRangeHeader(w.start, w.end)}: ${fmtHoursMin(wkAvgs[i])}` };
      });
      return { bars, rangeLabel: fmtRangeHeader(win[0].date, win[win.length - 1].date, true), avgMin, goalNights, totalNights: win.length, yMax };
    }

    const yMax = Math.max(540, ...win.map((r) => r.duration_min));
    const bars = win.map((r, i) => {
      const dt = parseYmd(r.date);
      const show = range === "W" || i === 0 || i === win.length - 1 || dt.getUTCDate() === 1 || dt.getUTCDate() === 10 || dt.getUTCDate() === 20;
      return {
        key: r.date,
        value: r.duration_min,
        subLabel: show ? (range === "W" ? DAYS_SHORT[dt.getUTCDay()] : `${dt.getUTCDate()}`) : undefined,
        met: r.duration_min >= SLEEP_GOAL_MIN,
        title: `${fmtShortDate(r.date)}: ${fmtHoursMin(r.duration_min)}`
      };
    });
    return { bars, rangeLabel: fmtRangeHeader(win[0].date, win[win.length - 1].date), avgMin, goalNights, totalNights: win.length, yMax };
  }, [sessions, range]);

  const weeklyRows = useMemo(() => {
    if (!sessions.length) return [];
    const out: Array<{ title: string; avgMin: number; met: boolean }> = [];
    for (let i = 0; i < Math.min(28, sessions.length); i += 7) {
      const chunk = sessions.slice(i, i + 7);
      const avgMin = Math.round(chunk.reduce((s, r) => s + r.duration_min, 0) / chunk.length);
      out.push({
        title: i === 0 ? "This week" : fmtRangeHeader(chunk[chunk.length - 1].date, chunk[0].date),
        avgMin,
        met: avgMin >= SLEEP_GOAL_MIN
      });
    }
    return out;
  }, [sessions]);

  const goalLinePct = Math.min(90, Math.max(10, Math.round((SLEEP_GOAL_MIN / Math.max(1, trend.yMax)) * 100)));

  return (
    <div className="space-y-4">
      {/* Static D / W / M / 3M / Y Pill */}
      <div className="flex gap-1 p-1 rounded-full fh-card text-[13px] font-bold">
        {(["D", "W", "M", "3M", "Y"] as const).map((r) => (
          <button
            key={r}
            onClick={() => { setRange(r); setOffset(0); }}
            className="flex-1 py-2 rounded-full cursor-pointer border-0"
            style={{ background: range === r ? "var(--sky)" : "transparent", color: range === r ? "#041514" : "var(--muted)" }}
          >
            {r}
          </button>
        ))}
      </div>

      {/* Hero Sleep Tile — Hypnogram for D, Google Health Avg Bar Chart for W/M/3M/Y */}
      <section className="fh-card rounded-3xl p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[17px] font-bold tracking-tight leading-tight min-w-0">
            {range === "D" ? (cur ? `${fmtShortDate(cur.date)} ${parseYmd(cur.date).getUTCFullYear()}` : "Last night") : trend.rangeLabel}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button onClick={() => setOffset((o) => Math.min(Math.max(0, sessions.length - 1), o + 1))} className="w-8 h-8 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[18px] leading-none" aria-label="Previous night">‹</button>
            <button onClick={() => setOffset((o) => Math.max(0, o - 1))} disabled={offset === 0} className="w-8 h-8 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[18px] leading-none disabled:opacity-30" aria-label="Next night">›</button>
          </div>
        </div>

        {range === "D" ? (
          cur ? (
            <>
              <div className="flex items-end justify-between gap-2">
                <div>
                  <div className="text-[32px] font-extrabold tabular leading-tight">{fmtHoursMin(cur.duration_min)}</div>
                  <div className="text-[13px] text-[var(--muted)]">{cur.awake_min}m awake · {fmtHoursMin(cur.deep_min + cur.rem_min)} restorative</div>
                </div>
                <span className="px-3 py-1 rounded-full text-[13px] font-bold tabular" style={{ background: "var(--teal-soft)", color: "var(--green)" }}>
                  {cur.efficiency_pct}% eff
                </span>
              </div>
              <SleepHypnogram sleep={cur} showStagesToggle={false} />
            </>
          ) : (
            <div className="text-[14px] text-[var(--muted)] py-4 text-center">No sleep sessions synced yet.</div>
          )
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="text-[32px] font-extrabold tabular leading-none">{fmtHoursMin(trend.avgMin)}</span>
                <span className="text-[14px] font-semibold">per night (avg)</span>
              </div>
              <p className="text-[13px] text-[var(--muted)]">
                Hit 7h+ goal on <strong className="text-[var(--text)]">{trend.goalNights}</strong> of <strong className="text-[var(--text)]">{trend.totalNights}</strong> nights
              </p>
            </div>

            <div>
              <div className="flex items-stretch gap-2 h-36">
                <div className="relative flex-1 flex items-end gap-1 pb-0.5">
                  <div className="absolute inset-x-0 border-t" style={{ bottom: `${goalLinePct}%`, borderColor: "rgba(56,189,248,0.45)" }} />
                  {trend.bars.map((b) => {
                    const h = Math.max(8, Math.round((b.value / Math.max(1, trend.yMax)) * 100));
                    return (
                      <div key={b.key} className="relative z-10 flex-1 h-full flex flex-col justify-end items-center" title={b.title}>
                        <div className="w-full max-w-[22px] rounded-full" style={{ height: `${h}%`, background: b.met ? "#0284c7" : "#38bdf8" }} />
                      </div>
                    );
                  })}
                </div>
                <div className="w-9 relative text-[11px] text-[var(--muted)] tabular shrink-0 leading-none">
                  <span className="absolute top-0">{Math.round(trend.yMax / 60)}h</span>
                  <span className="absolute font-bold" style={{ bottom: `${goalLinePct}%`, transform: "translateY(50%)", color: "var(--sky)" }}>7h</span>
                  <span className="absolute bottom-0">0h</span>
                </div>
              </div>
              <div className="flex gap-1 pr-11 pt-1.5">
                {trend.bars.map((b) => (
                  <div key={b.key} className="flex-1 text-center text-[11px] font-medium text-[var(--muted)] tabular leading-none">{b.subLabel || ""}</div>
                ))}
              </div>
            </div>

            {weeklyRows.length > 0 && (
              <div className="pt-2 space-y-2 border-t" style={{ borderColor: "var(--border)" }}>
                <div className="flex items-center justify-between text-[13.5px] font-semibold">
                  <span className="text-[var(--muted)]">Weekly breakdown</span>
                  <span>Nightly average</span>
                </div>
                <div className="space-y-1.5">
                  {weeklyRows.map((w) => (
                    <div key={w.title} className="fh-soft rounded-2xl px-3.5 py-2.5 flex items-center justify-between">
                      <span className="text-[14px] font-medium">{w.title}</span>
                      <strong className="text-[17px] tabular font-bold" style={{ color: w.met ? "var(--sky)" : "var(--text)" }}>{fmtHoursMin(w.avgMin)}</strong>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Breakdown / Benchmark / 30-day avg */}
      {cur && (
        <section className="fh-card rounded-3xl p-4 space-y-3">
          <div className="grid grid-cols-3 gap-1.5 text-[13px] font-bold">
            {([["timeline", "Breakdown"], ["benchmark", "Benchmark"], ["avg30", "30d Avg"]] as const).map(([k, l]) => (
              <button key={k} onClick={() => setStageTab(k)} className="py-2 rounded-full cursor-pointer border-0" style={{ background: stageTab === k ? "var(--teal)" : "var(--surface-2)", color: stageTab === k ? "#041514" : "var(--muted)" }}>
                {l}
              </button>
            ))}
          </div>
          <div className="space-y-3 text-[13.5px]">
            {stageMeta.map((st) => {
              const [lo, hi] = st.bench;
              const ok = st.pct >= lo && st.pct <= hi;
              const avg = st.k === "deep" ? avgOf((s) => s.deep_min) : st.k === "rem" ? avgOf((s) => s.rem_min) : st.k === "light" ? avgOf((s) => s.light_min) : avgOf((s) => s.awake_min);
              const diff = st.min - avg;
              if (stageTab === "avg30") {
                return (
                  <div key={st.k} className="flex justify-between items-center border-b last:border-0 pb-2.5 last:pb-0" style={{ borderColor: "var(--border)" }}>
                    <span className="flex items-center gap-2 font-semibold"><span className="w-3 h-3 rounded-sm" style={{ background: st.css }} />{st.label}</span>
                    <span className="tabular text-[13px]"><strong>{fmtHoursMin(st.min)}</strong> <span className="text-[var(--muted)]">vs {fmtHoursMin(avg)}</span> <strong style={{ color: diff >= 0 ? "var(--teal)" : "var(--muted)" }}>{diff >= 0 ? "+" : ""}{diff}m</strong></span>
                  </div>
                );
              }
              return (
                <div key={st.k} className="space-y-1.5">
                  <div className="flex justify-between tabular text-[13.5px]">
                    <span className="font-semibold">{st.label}{stageTab === "benchmark" ? <span className="text-[var(--muted)] font-normal text-[12px]"> · {lo}–{hi}%</span> : null}</span>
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
          <div className="text-[16px] font-bold">Overnight Vitals</div>
          <span className="text-[12px] text-[var(--muted)]">Tap to inspect in V</span>
        </div>
        <div className="grid grid-cols-2 gap-2.5 tabular">
          <button onClick={() => onOpenVProfile("hrv")} className="fh-soft rounded-2xl p-3.5 text-left cursor-pointer border-0">
            <div className="text-[12px] text-[var(--muted)]">HRV (RMSSD)</div>
            <strong className="text-[20px]" style={{ color: "var(--teal)" }}>{vitals?.hrv_ms != null ? `${vitals.hrv_ms} ms` : "—"}</strong>
          </button>
          <button onClick={() => onOpenVProfile("rhr")} className="fh-soft rounded-2xl p-3.5 text-left cursor-pointer border-0">
            <div className="text-[12px] text-[var(--muted)]">Resting HR</div>
            <strong className="text-[20px]" style={{ color: "var(--cyan)" }}>{vitals?.rhr_bpm != null ? `${vitals.rhr_bpm} bpm` : "—"}</strong>
          </button>
          <button onClick={() => onOpenVProfile("spo2")} className="fh-soft rounded-2xl p-3.5 text-left cursor-pointer border-0">
            <div className="text-[12px] text-[var(--muted)]">SpO2</div>
            <strong className="text-[20px]" style={{ color: "var(--green)" }}>{vitals?.spo2_pct != null ? `${vitals.spo2_pct}%` : "—"}</strong>
          </button>
          <button onClick={() => onOpenVProfile("resp")} className="fh-soft rounded-2xl p-3.5 text-left cursor-pointer border-0">
            <div className="text-[12px] text-[var(--muted)]">Breathing</div>
            <strong className="text-[20px]" style={{ color: "var(--rose)" }}>{vitals?.resp_rate != null ? `${vitals.resp_rate} brpm` : "—"}</strong>
          </button>
        </div>
        <button onClick={() => onOpenVProfile("temp")} className="w-full fh-soft rounded-2xl px-4 py-3 flex items-center justify-between text-[14px] tabular cursor-pointer border-0">
          <span className="text-[var(--muted)]">Skin Temp Δ</span>
          <strong style={{ color: "var(--amber)" }}>{vitals?.skin_temp_delta != null ? `${vitals.skin_temp_delta > 0 ? "+" : ""}${vitals.skin_temp_delta}°C ›` : "—"}</strong>
        </button>
      </section>
    </div>
  );
}
