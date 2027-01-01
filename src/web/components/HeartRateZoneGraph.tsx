import React from "react";

export interface HrSample {
  ts: string;
  bpm: number;
}

const ZONES = {
  lightMax: 122,
  modMax: 147,
  vigMax: 178
};

function zoneColor(bpm: number): string {
  if (bpm >= ZONES.vigMax) return "#fb7185"; // Peak
  if (bpm >= ZONES.modMax) return "#fbbf24"; // Vigorous
  if (bpm >= ZONES.lightMax) return "#4ade80"; // Moderate
  return "#38bdf8"; // Light
}

function fmtShortTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  return new Date(ms).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
    hour12: true
  }).toLowerCase().replace(" ", "");
}

export default function HeartRateZoneGraph({
  samples,
  avgBpm,
  compact = false
}: {
  samples: HrSample[];
  avgBpm?: number;
  compact?: boolean;
}) {
  if (!samples || samples.length < 2) {
    return (
      <div className="text-[13px] text-[var(--muted)] py-3 text-center">
        No intraday heart-rate samples stored yet — next 30m sync will populate it.
      </div>
    );
  }

  const computedAvg = avgBpm ?? Math.round(samples.reduce((s, p) => s + p.bpm, 0) / samples.length);
  const minSample = Math.min(...samples.map((p) => p.bpm));
  const maxSample = Math.max(...samples.map((p) => p.bpm));
  const minY = Math.max(30, Math.min(minSample - 8, 55));
  const maxY = Math.max(ZONES.vigMax + 6, maxSample + 8);
  const spanY = Math.max(20, maxY - minY);

  const W = 300;
  const H = compact ? 92 : 128;
  const padY = 6;
  const xAt = (i: number) => (i / Math.max(1, samples.length - 1)) * W;
  const yAt = (bpm: number) => H - padY - ((bpm - minY) / spanY) * (H - padY * 2);

  // Build color-segmented line paths so the stroke shifts cleanly across HR zones
  const segments: Array<{ d: string; color: string }> = [];
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const col = zoneColor((a.bpm + b.bpm) / 2);
    const segD = `M${xAt(i).toFixed(1)},${yAt(a.bpm).toFixed(1)} L${xAt(i + 1).toFixed(1)},${yAt(b.bpm).toFixed(1)}`;
    const prev = segments[segments.length - 1];
    if (prev && prev.color === col) prev.d += ` L${xAt(i + 1).toFixed(1)},${yAt(b.bpm).toFixed(1)}`;
    else segments.push({ d: segD, color: col });
  }

  // Zone time breakdown (each bucket = ~5m for daily stream)
  let lightCnt = 0, modCnt = 0, vigCnt = 0, peakCnt = 0;
  for (const s of samples) {
    if (s.bpm >= ZONES.vigMax) peakCnt++;
    else if (s.bpm >= ZONES.modMax) vigCnt++;
    else if (s.bpm >= ZONES.lightMax) modCnt++;
    else lightCnt++;
  }

  const thresholds = [
    { val: ZONES.vigMax, color: "#fb7185", dash: "2 4" },
    { val: ZONES.modMax, color: "#fbbf24", dash: "2 6" },
    { val: ZONES.lightMax, color: "#4ade80", dash: "2 8" },
    { val: Math.max(30, minY), color: "#38bdf8", dash: "2 12" }
  ];

  const startLbl = fmtShortTime(samples[0].ts);
  const endLbl = fmtShortTime(samples[samples.length - 1].ts);

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-1.5">
          <span className={compact ? "text-[22px] font-extrabold tabular leading-none" : "text-[34px] font-extrabold tabular leading-none"}>
            {computedAvg}
          </span>
          <span className="text-[12.5px] font-semibold text-[var(--muted)]">bpm (avg)</span>
        </div>
        <span className="text-[11.5px] font-semibold tabular text-[var(--muted)]">
          {minSample}–{maxSample} bpm
        </span>
      </div>

      <div className="flex items-stretch gap-2">
        <svg viewBox={`0 0 ${W} ${H}`} className="flex-1 overflow-visible" style={{ height: `${H}px` }}>
          {thresholds.map((t) => {
            const y = yAt(t.val);
            if (y < 0 || y > H) return null;
            return (
              <line
                key={t.val}
                x1="0"
                y1={y}
                x2={W}
                y2={y}
                stroke={t.color}
                strokeWidth="1.5"
                strokeDasharray={t.dash}
                strokeLinecap="round"
                opacity="0.7"
              />
            );
          })}
          {segments.map((s, idx) => (
            <path
              key={idx}
              d={s.d}
              fill="none"
              stroke={s.color}
              strokeWidth={compact ? "2" : "2.4"}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
        </svg>
        <div className="w-8 relative text-[10.5px] font-semibold text-[var(--muted)] tabular shrink-0 leading-none">
          <span className="absolute right-0" style={{ top: `${Math.max(0, yAt(ZONES.vigMax) - 5)}px` }}>{ZONES.vigMax}</span>
          <span className="absolute right-0" style={{ top: `${Math.max(12, yAt(ZONES.modMax) - 5)}px` }}>{ZONES.modMax}</span>
          <span className="absolute right-0" style={{ top: `${Math.max(24, yAt(ZONES.lightMax) - 5)}px` }}>{ZONES.lightMax}</span>
          <span className="absolute right-0 bottom-0">{minY}</span>
        </div>
      </div>

      <div className="flex items-center justify-between pr-10 text-[11px] font-medium text-[var(--muted)] tabular">
        <span>{startLbl}</span>
        <span>{endLbl}</span>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1 text-[11px] font-semibold tabular pt-0.5">
        <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full" style={{ background: "#38bdf8" }} />Light{lightCnt > 0 ? ` · ${lightCnt * 5}m` : ""}</span>
        <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full" style={{ background: "#4ade80" }} />Moderate{modCnt > 0 ? ` · ${modCnt * 5}m` : ""}</span>
        <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full" style={{ background: "#fbbf24" }} />Vigorous{vigCnt > 0 ? ` · ${vigCnt * 5}m` : ""}</span>
        <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full" style={{ background: "#fb7185" }} />Peak{peakCnt > 0 ? ` · ${peakCnt * 5}m` : ""}</span>
      </div>
    </div>
  );
}
