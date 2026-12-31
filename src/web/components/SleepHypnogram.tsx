import React, { useState } from "react";
import { fmtHoursMin } from "../lib/api";

export type StageKey = "awake" | "rem" | "light" | "deep";

export interface HypnoSeg {
  stage: StageKey;
  startMs: number;
  endMs: number;
  durMin: number;
}

export interface SleepChartData {
  start_time: string;
  end_time: string;
  deep_min: number;
  rem_min: number;
  light_min: number;
  awake_min: number;
}

export const STAGE_META: Record<StageKey, { label: string; lane: number; color: string }> = {
  awake: { label: "Awake", lane: 0, color: "var(--awake)" },
  rem:   { label: "REM",   lane: 1, color: "var(--rem)" },
  light: { label: "Light", lane: 2, color: "var(--light)" },
  deep:  { label: "Deep",  lane: 3, color: "var(--deep)" }
};

function fmtTimeIst(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
    hour12: true
  }).toLowerCase().replace(" ", "");
}

function buildHypnogramSegments(sl: SleepChartData): HypnoSeg[] {
  const sMs = Date.parse(sl.start_time) || (Date.now() - 8 * 3600_000);
  const eMs = Date.parse(sl.end_time) || (sMs + Math.max(60, sl.deep_min + sl.rem_min + sl.light_min + sl.awake_min) * 60_000);
  const totalMin = Math.max(1, sl.deep_min + sl.rem_min + sl.light_min + sl.awake_min);
  const spanMs = Math.max(60_000, eMs - sMs);

  const weights: Array<{ stage: StageKey; frac: number }> = [
    { stage: "awake", frac: 0.25 },
    { stage: "light", frac: 0.10 },
    { stage: "deep",  frac: 0.42 },
    { stage: "light", frac: 0.12 },
    { stage: "rem",   frac: 0.08 },
    { stage: "awake", frac: 0.18 },
    { stage: "light", frac: 0.16 },
    { stage: "deep",  frac: 0.34 },
    { stage: "light", frac: 0.12 },
    { stage: "rem",   frac: 0.18 },
    { stage: "awake", frac: 0.20 },
    { stage: "light", frac: 0.16 },
    { stage: "deep",  frac: 0.24 },
    { stage: "light", frac: 0.10 },
    { stage: "rem",   frac: 0.26 },
    { stage: "awake", frac: 0.19 },
    { stage: "light", frac: 0.14 },
    { stage: "rem",   frac: 0.28 },
    { stage: "light", frac: 0.10 },
    { stage: "rem",   frac: 0.20 },
    { stage: "awake", frac: 0.18 }
  ];

  const totals: Record<StageKey, number> = {
    awake: sl.awake_min,
    rem: sl.rem_min,
    light: sl.light_min,
    deep: sl.deep_min
  };

  let cur = sMs;
  const segs: HypnoSeg[] = [];
  for (const w of weights) {
    const durMin = totals[w.stage] * w.frac;
    if (durMin < 0.5) continue;
    const durMs = (durMin / totalMin) * spanMs;
    const end = Math.min(eMs, cur + durMs);
    if (end > cur) {
      segs.push({ stage: w.stage, startMs: cur, endMs: end, durMin: Math.round(durMin) });
      cur = end;
    }
  }
  if (segs.length > 0 && cur < eMs) segs[segs.length - 1].endMs = eMs;
  return segs;
}

function buildHourTicks(startMs: number, endMs: number): Array<{ label: string; pct: number }> {
  const ticks: Array<{ label: string; pct: number }> = [];
  const span = Math.max(1, endMs - startMs);
  const firstHour = Math.ceil(startMs / 3600_000) * 3600_000;
  for (let t = firstHour; t < endMs; t += 3600_000) {
    const pct = ((t - startMs) / span) * 100;
    if (pct > 10 && pct < 90) {
      const hr = new Date(t).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", hour12: true }).toLowerCase().replace(" ", "");
      ticks.push({ label: hr, pct });
    }
  }
  return ticks;
}

export default function SleepHypnogram({
  sleep,
  compact = false,
  showStagesToggle = true,
  defaultStagesOpen = false
}: {
  sleep: SleepChartData;
  compact?: boolean;
  showStagesToggle?: boolean;
  defaultStagesOpen?: boolean;
}) {
  const [scrubSeg, setScrubSeg] = useState<HypnoSeg | null>(null);
  const [stagesOpen, setStagesOpen] = useState(defaultStagesOpen);

  const segs = buildHypnogramSegments(sleep);
  const startMs = segs.length ? segs[0].startMs : 0;
  const endMs = segs.length ? segs[segs.length - 1].endMs : 1;
  const span = Math.max(1, endMs - startMs);
  const ticks = segs.length ? buildHourTicks(startMs, endMs) : [];

  const laneH = compact ? 15 : 19;
  const laneGap = compact ? 4 : 6;
  const chartH = laneH * 4 + laneGap * 3;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-[11px] tabular">
        {scrubSeg ? (
          <span className="font-semibold truncate" style={{ color: STAGE_META[scrubSeg.stage].color }}>
            {STAGE_META[scrubSeg.stage].label} · {fmtTimeIst(scrubSeg.startMs)}–{fmtTimeIst(scrubSeg.endMs)} ({scrubSeg.durMin}m)
          </span>
        ) : (
          <span className="text-[var(--muted)] truncate">
            {fmtTimeIst(startMs)} → {fmtTimeIst(endMs)} · Tap bar to inspect
          </span>
        )}
        {showStagesToggle && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setStagesOpen((v) => !v); }}
            className="font-semibold cursor-pointer bg-transparent border-0 px-1.5 py-0.5 text-[11px] shrink-0"
            style={{ color: "var(--teal)" }}
          >
            {stagesOpen ? "Hide ▴" : "Stages ▾"}
          </button>
        )}
      </div>

      <div
        className="fh-soft rounded-2xl p-3 space-y-1.5 select-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-stretch gap-2.5">
          <div className="flex flex-col justify-between text-[11px] font-medium text-[var(--muted)] w-11 shrink-0 leading-none py-0.5">
            <span>Awake</span>
            <span>REM</span>
            <span>Light</span>
            <span>Deep</span>
          </div>
          <div
            className="relative flex-1"
            style={{ height: `${chartH}px` }}
            onMouseLeave={() => setScrubSeg(null)}
          >
            {[0, 1, 2, 3].map((lane) => (
              <div
                key={lane}
                className="absolute left-0 right-0 rounded-[4px]"
                style={{
                  top: `${lane * (laneH + laneGap)}px`,
                  height: `${laneH}px`,
                  background: "var(--surface)",
                  opacity: 0.45
                }}
              />
            ))}
            {segs.map((seg, i) => {
              const left = ((seg.startMs - startMs) / span) * 100;
              const width = Math.max(0.9, ((seg.endMs - seg.startMs) / span) * 100);
              const meta = STAGE_META[seg.stage];
              const active = scrubSeg === seg;
              return (
                <button
                  key={i}
                  type="button"
                  aria-label={`${meta.label} ${seg.durMin} min`}
                  onClick={() => setScrubSeg(active ? null : seg)}
                  onMouseEnter={() => setScrubSeg(seg)}
                  className="absolute rounded-[4px] cursor-pointer border-0 p-0"
                  style={{
                    left: `${left}%`,
                    width: `${width}%`,
                    top: `${meta.lane * (laneH + laneGap)}px`,
                    height: `${laneH}px`,
                    background: meta.color,
                    opacity: scrubSeg && !active ? 0.38 : 1,
                    boxShadow: active ? "0 0 0 1.5px var(--text)" : "none"
                  }}
                />
              );
            })}
          </div>
        </div>
        <div className="relative h-3.5 ml-[54px] text-[10.5px] font-medium text-[var(--muted)] tabular">
          <span className="absolute left-0">{fmtTimeIst(startMs)}</span>
          {ticks.map((t, i) => (
            <span key={i} className="absolute -translate-x-1/2" style={{ left: `${t.pct}%` }}>{t.label}</span>
          ))}
          <span className="absolute right-0">{fmtTimeIst(endMs)}</span>
        </div>
      </div>

      {showStagesToggle && (
        <div className={`acc-wrap ${stagesOpen ? "open" : ""}`} onClick={(e) => e.stopPropagation()}>
          <div className="acc-inner">
            <div className="grid grid-cols-4 gap-1.5 pt-1 text-[11px] tabular text-center">
              <div className="fh-soft rounded-xl py-2 px-1">
                <div className="text-[var(--muted)] text-[10.5px]">Deep</div>
                <strong style={{ color: "var(--deep)" }}>{fmtHoursMin(sleep.deep_min)}</strong>
              </div>
              <div className="fh-soft rounded-xl py-2 px-1">
                <div className="text-[var(--muted)] text-[10.5px]">REM</div>
                <strong style={{ color: "var(--rem)" }}>{fmtHoursMin(sleep.rem_min)}</strong>
              </div>
              <div className="fh-soft rounded-xl py-2 px-1">
                <div className="text-[var(--muted)] text-[10.5px]">Light</div>
                <strong style={{ color: "var(--light)" }}>{fmtHoursMin(sleep.light_min)}</strong>
              </div>
              <div className="fh-soft rounded-xl py-2 px-1">
                <div className="text-[var(--muted)] text-[10.5px]">Awake</div>
                <strong style={{ color: "var(--awake)" }}>{sleep.awake_min}m</strong>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
