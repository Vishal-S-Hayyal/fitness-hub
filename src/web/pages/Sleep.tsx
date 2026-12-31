import React, { useEffect, useState } from "react";
import { apiFetch, fmtHoursMin } from "../lib/api";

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

export default function SleepPage({ refreshTick, onOpenVProfile }: Props) {
  const [range, setRange] = useState<"D" | "W" | "M" | "3M" | "Y">("D");
  const [offset, setOffset] = useState(0);
  const [stageTab, setStageTab] = useState<"timeline" | "benchmark" | "avg30">("benchmark");
  const [sessions, setSessions] = useState<SleepRow[]>([]);
  const [vitals, setVitals] = useState<VitalRow | null>(null);

  useEffect(() => {
    const days = range === "D" ? 14 : range === "W" ? 7 : range === "M" ? 30 : 90;
    apiFetch<{ sessions: SleepRow[] }>(`/api/sleep?days=${days}`)
      .then((res) => {
        // Deduplicate per date picking highest staged duration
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
  }, [range, refreshTick]);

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

  return (
    <div className="space-y-3.5">
      {/* Static D / W / M / 3M / Y Pill */}
      <div className="flex gap-1 p-1 rounded-full fh-card text-[11px] font-bold">
        {(["D", "W", "M", "3M", "Y"] as const).map((r) => (
          <button
            key={r}
            onClick={() => { setRange(r); setOffset(0); }}
            className="flex-1 py-1 rounded-full cursor-pointer border-0"
            style={{ background: range === r ? "var(--teal)" : "transparent", color: range === r ? "#041514" : "var(--muted)" }}
          >
            {r}
          </button>
        ))}
      </div>

      {/* Hero Sleep Tile with inline ‹ › */}
      <section className="fh-card rounded-3xl p-4 space-y-2.5">
        <div className="flex items-center justify-between text-[10.5px] font-bold tabular text-[var(--muted)] -mb-1">
          <button onClick={() => setOffset((o) => Math.min(Math.max(0, sessions.length - 1), o + 1))} className="w-6 h-6 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-sm" aria-label="Previous night">‹</button>
          <span>{range === "D" ? (cur?.date || "Last night") : `${range} (${sessions.length} nights)`}</span>
          <button onClick={() => setOffset((o) => Math.max(0, o - 1))} disabled={offset === 0} className="w-6 h-6 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-sm disabled:opacity-30" aria-label="Next night">›</button>
        </div>

        {range === "D" ? (
          cur ? (
            <>
              <div className="flex items-end justify-between gap-2">
                <div>
                  <div className="text-2xl font-extrabold tabular leading-tight">{fmtHoursMin(cur.duration_min)}</div>
                  <div className="text-[10px] text-[var(--muted)]">{cur.awake_min}m awake</div>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[10px] font-bold tabular" style={{ background: "var(--teal-soft)", color: "var(--green)" }}>
                  {cur.efficiency_pct}% eff
                </span>
              </div>
              <div className="space-y-1.5 pt-1">
                {stageMeta.map((st) => (
                  <div key={st.k} className="flex items-center gap-2">
                    <span className="w-10 text-[10px] font-semibold text-[var(--muted)]">{st.label}</span>
                    <div className="flex-1 h-3 rounded-[4px] fh-soft overflow-hidden">
                      <div className="h-full rounded-[4px]" style={{ width: `${st.pct}%`, background: st.css }} />
                    </div>
                    <span className="w-11 text-right text-[10px] tabular font-bold">{fmtHoursMin(st.min)}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="text-xs text-[var(--muted)] py-4 text-center">No sleep sessions synced yet.</div>
          )
        ) : (
          <div className="flex items-end gap-1.5 h-28 pt-2">
            {sessions.slice(0, 14).reverse().map((s) => {
              const h = Math.max(12, Math.round((s.duration_min / 540) * 100));
              return (
                <div key={s.id} className="flex-1 h-full flex flex-col justify-end" title={`${s.date}: ${fmtHoursMin(s.duration_min)}`}>
                  <div className="w-full rounded-t-md" style={{ height: `${h}%`, background: s.duration_min >= 450 ? "var(--green)" : "var(--teal)" }} />
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Breakdown / Benchmark / 30-day avg */}
      {cur && (
        <section className="fh-card rounded-3xl p-4 space-y-3">
          <div className="grid grid-cols-3 gap-1.5 text-[10.5px] font-bold">
            {([["timeline", "Breakdown"], ["benchmark", "Benchmark"], ["avg30", "Avg"]] as const).map(([k, l]) => (
              <button key={k} onClick={() => setStageTab(k)} className="py-1.5 rounded-full cursor-pointer border-0" style={{ background: stageTab === k ? "var(--teal)" : "var(--surface-2)", color: stageTab === k ? "#041514" : "var(--muted)" }}>
                {l}
              </button>
            ))}
          </div>
          <div className="space-y-2.5 text-xs">
            {stageMeta.map((st) => {
              const [lo, hi] = st.bench;
              const ok = st.pct >= lo && st.pct <= hi;
              const avg = st.k === "deep" ? avgOf((s) => s.deep_min) : st.k === "rem" ? avgOf((s) => s.rem_min) : st.k === "light" ? avgOf((s) => s.light_min) : avgOf((s) => s.awake_min);
              const diff = st.min - avg;
              if (stageTab === "avg30") {
                return (
                  <div key={st.k} className="flex justify-between items-center border-b last:border-0 pb-1.5 last:pb-0" style={{ borderColor: "var(--border)" }}>
                    <span className="flex items-center gap-1.5 font-semibold"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: st.css }} />{st.label}</span>
                    <span className="tabular"><strong>{fmtHoursMin(st.min)}</strong> <span className="text-[var(--muted)]">vs {fmtHoursMin(avg)}</span> <strong style={{ color: diff >= 0 ? "var(--teal)" : "var(--muted)" }}>{diff >= 0 ? "+" : ""}{diff}m</strong></span>
                  </div>
                );
              }
              return (
                <div key={st.k} className="space-y-1">
                  <div className="flex justify-between tabular">
                    <span className="font-semibold">{st.label}{stageTab === "benchmark" ? <span className="text-[var(--muted)] font-normal"> · {lo}–{hi}%</span> : null}</span>
                    <strong style={{ color: stageTab === "benchmark" ? (ok ? "var(--teal)" : "var(--awake)") : undefined }}>{st.pct}%</strong>
                  </div>
                  <div className="h-2 rounded-sm fh-soft overflow-hidden">
                    <div className="h-full rounded-sm" style={{ width: `${st.pct}%`, background: st.css }} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Overnight Vitals → V Profile popover */}
      <section className="fh-card rounded-3xl p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-bold">Overnight Vitals</div>
          <span className="text-[10px] text-[var(--muted)]">Tap to inspect in V</span>
        </div>
        <div className="grid grid-cols-2 gap-2 text-xs tabular">
          <button onClick={() => onOpenVProfile("hrv")} className="fh-soft rounded-2xl p-3 text-left cursor-pointer border-0">
            <div className="text-[10px] text-[var(--muted)]">HRV (RMSSD)</div>
            <strong className="text-base" style={{ color: "var(--teal)" }}>{vitals?.hrv_ms != null ? `${vitals.hrv_ms} ms` : "—"}</strong>
          </button>
          <button onClick={() => onOpenVProfile("rhr")} className="fh-soft rounded-2xl p-3 text-left cursor-pointer border-0">
            <div className="text-[10px] text-[var(--muted)]">Resting HR</div>
            <strong className="text-base" style={{ color: "var(--cyan)" }}>{vitals?.rhr_bpm != null ? `${vitals.rhr_bpm} bpm` : "—"}</strong>
          </button>
          <button onClick={() => onOpenVProfile("spo2")} className="fh-soft rounded-2xl p-3 text-left cursor-pointer border-0">
            <div className="text-[10px] text-[var(--muted)]">SpO2</div>
            <strong className="text-base" style={{ color: "var(--green)" }}>{vitals?.spo2_pct != null ? `${vitals.spo2_pct}%` : "—"}</strong>
          </button>
          <button onClick={() => onOpenVProfile("resp")} className="fh-soft rounded-2xl p-3 text-left cursor-pointer border-0">
            <div className="text-[10px] text-[var(--muted)]">Breathing</div>
            <strong className="text-base" style={{ color: "var(--rose)" }}>{vitals?.resp_rate != null ? `${vitals.resp_rate} brpm` : "—"}</strong>
          </button>
        </div>
        <button onClick={() => onOpenVProfile("temp")} className="w-full fh-soft rounded-2xl px-3 py-2 flex items-center justify-between text-[11px] tabular cursor-pointer border-0">
          <span className="text-[var(--muted)]">Skin Temp Δ</span>
          <strong style={{ color: "var(--amber)" }}>{vitals?.skin_temp_delta != null ? `${vitals.skin_temp_delta > 0 ? "+" : ""}${vitals.skin_temp_delta}°C ›` : "—"}</strong>
        </button>
      </section>
    </div>
  );
}
