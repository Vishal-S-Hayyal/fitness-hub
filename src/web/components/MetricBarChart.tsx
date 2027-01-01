import React from "react";

export type ChartRange = "D" | "W" | "M" | "3M" | "Y";

export interface ChartBar {
  key: string;
  value: number;
  label: string;       // tooltip / tap readout
  bottomLabel?: string; // horizontal X-axis label (day / date / month)
  metGoal: boolean;
  isSelected?: boolean;
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function parseYmd(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y || 2027, (m || 1) - 1, d || 1));
}

export function formatYmd(dt: Date): string {
  return dt.toISOString().slice(0, 10);
}

export function addDaysYmd(ymd: string, delta: number): string {
  const dt = parseYmd(ymd);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return formatYmd(dt);
}

export function todayIstYmd(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

export function fmtShortDate(ymd: string): string {
  const dt = parseYmd(ymd);
  return `${dt.getUTCDate()} ${MONTHS_SHORT[dt.getUTCMonth()]}`;
}

export function fmtRangeHeader(startYmd: string, endYmd: string, isMonths = false): string {
  const a = parseYmd(startYmd);
  const b = parseYmd(endYmd);
  if (isMonths) {
    if (a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth()) {
      return `${MONTHS_SHORT[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
    }
    return `${MONTHS_SHORT[a.getUTCMonth()]} ${a.getUTCFullYear()}–${MONTHS_SHORT[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
  }
  if (a.getUTCFullYear() === b.getUTCFullYear()) {
    if (a.getUTCMonth() === b.getUTCMonth()) {
      return `${a.getUTCDate()}–${b.getUTCDate()} ${MONTHS_SHORT[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
    }
    return `${a.getUTCDate()} ${MONTHS_SHORT[a.getUTCMonth()]}–${b.getUTCDate()} ${MONTHS_SHORT[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
  }
  return `${a.getUTCDate()} ${MONTHS_SHORT[a.getUTCMonth()]} ${a.getUTCFullYear()}–${b.getUTCDate()} ${MONTHS_SHORT[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
}

export function stepDaysForRange(range: ChartRange): number {
  if (range === "D") return 1;
  if (range === "W") return 7;
  if (range === "M") return 30;
  if (range === "3M") return 90;
  return 365;
}

export function buildCalendarSeries(
  valueByDate: Map<string, number>,
  range: ChartRange,
  periodOffset: number,
  goal: number,
  formatVal: (v: number) => string,
  unit: string
): {
  bars: ChartBar[];
  rangeLabel: string;
  avgVal: number;
  totalVal: number;
  goalCount: number;
  daysWithData: number;
  yMax: number;
  selectedVal: number;
} {
  const today = todayIstYmd();
  const step = stepDaysForRange(range);
  const endYmd = addDaysYmd(today, -periodOffset * step);

  if (range === "D") {
    const startYmd = addDaysYmd(endYmd, -6);
    const dates: string[] = [];
    for (let i = 0; i < 7; i++) dates.push(addDaysYmd(startYmd, i));
    const vals = dates.map((d) => valueByDate.get(d) ?? 0);
    const yMax = Math.max(goal * 1.15, ...vals, 1);
    const bars: ChartBar[] = dates.map((d, i) => {
      const dt = parseYmd(d);
      const v = vals[i];
      return {
        key: d,
        value: v,
        label: `${fmtShortDate(d)}: ${formatVal(v)} ${unit}`,
        bottomLabel: DAYS_SHORT[dt.getUTCDay()],
        metGoal: goal > 0 && v >= goal,
        isSelected: d === endYmd
      };
    });
    const nonZero = vals.filter((v) => v > 0);
    return {
      bars,
      rangeLabel: `${fmtShortDate(endYmd)} ${parseYmd(endYmd).getUTCFullYear()}`,
      avgVal: nonZero.length ? nonZero.reduce((a, b) => a + b, 0) / nonZero.length : 0,
      totalVal: vals.reduce((a, b) => a + b, 0),
      goalCount: vals.filter((v) => goal > 0 && v >= goal).length,
      daysWithData: nonZero.length,
      yMax,
      selectedVal: valueByDate.get(endYmd) ?? 0
    };
  }

  if (range === "W") {
    const startYmd = addDaysYmd(endYmd, -6);
    const dates: string[] = [];
    for (let i = 0; i < 7; i++) dates.push(addDaysYmd(startYmd, i));
    const vals = dates.map((d) => valueByDate.get(d) ?? 0);
    const nonZero = vals.filter((v) => v > 0);
    const yMax = Math.max(goal * 1.15, ...vals, 1);
    const bars: ChartBar[] = dates.map((d, i) => {
      const dt = parseYmd(d);
      const v = vals[i];
      return {
        key: d,
        value: v,
        label: `${fmtShortDate(d)}: ${formatVal(v)} ${unit}`,
        bottomLabel: DAYS_SHORT[dt.getUTCDay()],
        metGoal: goal > 0 && v >= goal
      };
    });
    return {
      bars,
      rangeLabel: fmtRangeHeader(startYmd, endYmd),
      avgVal: nonZero.length ? nonZero.reduce((a, b) => a + b, 0) / nonZero.length : 0,
      totalVal: vals.reduce((a, b) => a + b, 0),
      goalCount: vals.filter((v) => goal > 0 && v >= goal).length,
      daysWithData: nonZero.length,
      yMax,
      selectedVal: nonZero.length ? nonZero.reduce((a, b) => a + b, 0) / nonZero.length : 0
    };
  }

  if (range === "M") {
    const startYmd = addDaysYmd(endYmd, -29);
    const dates: string[] = [];
    for (let i = 0; i < 30; i++) dates.push(addDaysYmd(startYmd, i));
    const vals = dates.map((d) => valueByDate.get(d) ?? 0);
    const nonZero = vals.filter((v) => v > 0);
    const yMax = Math.max(goal * 1.15, ...vals, 1);
    let lastM = -1;
    const bars: ChartBar[] = dates.map((d, i) => {
      const dt = parseYmd(d);
      const m = dt.getUTCMonth();
      const dayNum = dt.getUTCDate();
      let bottomLabel: string | undefined;
      if (i === 0 || m !== lastM) {
        bottomLabel = MONTHS_SHORT[m];
        lastM = m;
      } else if (dayNum === 10 || dayNum === 20) {
        bottomLabel = String(dayNum);
      }
      const v = vals[i];
      return {
        key: d,
        value: v,
        label: `${fmtShortDate(d)}: ${formatVal(v)} ${unit}`,
        bottomLabel,
        metGoal: goal > 0 && v >= goal
      };
    });
    return {
      bars,
      rangeLabel: fmtRangeHeader(startYmd, endYmd),
      avgVal: nonZero.length ? nonZero.reduce((a, b) => a + b, 0) / nonZero.length : 0,
      totalVal: vals.reduce((a, b) => a + b, 0),
      goalCount: vals.filter((v) => goal > 0 && v >= goal).length,
      daysWithData: nonZero.length,
      yMax,
      selectedVal: nonZero.length ? nonZero.reduce((a, b) => a + b, 0) / nonZero.length : 0
    };
  }

  if (range === "3M") {
    // 13 weekly buckets (~91 days) with month labels horizontally across bottom
    const startYmd = addDaysYmd(endYmd, -90);
    const weeks: Array<{ start: string; end: string; vals: number[] }> = [];
    for (let w = 0; w < 13; w++) {
      const ws = addDaysYmd(startYmd, w * 7);
      const we = addDaysYmd(ws, 6);
      const vals: number[] = [];
      for (let d = 0; d < 7; d++) {
        const y = addDaysYmd(ws, d);
        const v = valueByDate.get(y);
        if (v !== undefined && v > 0) vals.push(v);
      }
      weeks.push({ start: ws, end: we, vals });
    }
    const wkAvgs = weeks.map((w) => (w.vals.length ? w.vals.reduce((a, b) => a + b, 0) / w.vals.length : 0));
    const nonZeroAvgs = wkAvgs.filter((v) => v > 0);
    const allDaysVals = weeks.flatMap((w) => w.vals);
    const yMax = Math.max(goal * 1.15, ...wkAvgs, 1);
    let lastM = -1;
    const bars: ChartBar[] = weeks.map((w, i) => {
      const m = parseYmd(w.start).getUTCMonth();
      const show = m !== lastM;
      lastM = m;
      const v = wkAvgs[i];
      return {
        key: w.start,
        value: v,
        label: `${fmtRangeHeader(w.start, w.end)}: ${formatVal(v)} ${unit}`,
        bottomLabel: show ? MONTHS_SHORT[m] : undefined,
        metGoal: goal > 0 && v >= goal
      };
    });
    return {
      bars,
      rangeLabel: fmtRangeHeader(startYmd, endYmd, true),
      avgVal: allDaysVals.length ? allDaysVals.reduce((a, b) => a + b, 0) / allDaysVals.length : (nonZeroAvgs[0] ?? 0),
      totalVal: allDaysVals.reduce((a, b) => a + b, 0),
      goalCount: allDaysVals.filter((v) => goal > 0 && v >= goal).length,
      daysWithData: allDaysVals.length,
      yMax,
      selectedVal: allDaysVals.length ? allDaysVals.reduce((a, b) => a + b, 0) / allDaysVals.length : 0
    };
  }

  // Y: 12 monthly buckets
  const endDt = parseYmd(endYmd);
  const months: Array<{ label: string; key: string; vals: number[] }> = [];
  for (let i = 11; i >= 0; i--) {
    const dt = new Date(Date.UTC(endDt.getUTCFullYear(), endDt.getUTCMonth() - i, 1));
    const yr = dt.getUTCFullYear();
    const mo = dt.getUTCMonth();
    const prefix = `${yr}-${String(mo + 1).padStart(2, "0")}`;
    const vals: number[] = [];
    for (const [k, v] of valueByDate.entries()) {
      if (k.startsWith(prefix) && v > 0) vals.push(v);
    }
    months.push({ label: MONTHS_SHORT[mo], key: prefix, vals });
  }
  const moAvgs = months.map((m) => (m.vals.length ? m.vals.reduce((a, b) => a + b, 0) / m.vals.length : 0));
  const allVals = months.flatMap((m) => m.vals);
  const yMax = Math.max(goal * 1.15, ...moAvgs, 1);
  const bars: ChartBar[] = months.map((m, i) => ({
    key: m.key,
    value: moAvgs[i],
    label: `${m.label}: ${formatVal(moAvgs[i])} ${unit} avg`,
    bottomLabel: i % 2 === 0 || i === 11 ? m.label : undefined,
    metGoal: goal > 0 && moAvgs[i] >= goal
  }));
  const startYmd = `${months[0].key}-01`;
  return {
    bars,
    rangeLabel: fmtRangeHeader(startYmd, endYmd, true),
    avgVal: allVals.length ? allVals.reduce((a, b) => a + b, 0) / allVals.length : 0,
    totalVal: allVals.reduce((a, b) => a + b, 0),
    goalCount: allVals.filter((v) => goal > 0 && v >= goal).length,
    daysWithData: allVals.length,
    yMax,
    selectedVal: allVals.length ? allVals.reduce((a, b) => a + b, 0) / allVals.length : 0
  };
}

export default function MetricBarChart({
  bars,
  goal,
  yMax,
  accent,
  accentPale,
  formatY,
  goalLabel,
  heightClass = "h-40",
  compact = false,
  onSelectBar,
  onSwipePrev,
  onSwipeNext
}: {
  bars: ChartBar[];
  goal: number;
  yMax: number;
  accent: string;
  accentPale: string;
  formatY: (v: number) => string;
  goalLabel?: string;
  heightClass?: string;
  compact?: boolean;
  onSelectBar?: (b: ChartBar) => void;
  onSwipePrev?: () => void;
  onSwipeNext?: () => void;
}) {
  const safeMax = Math.max(1, yMax);
  const goalPct = goal > 0 ? Math.min(90, Math.max(8, Math.round((goal / safeMax) * 100))) : 0;
  const dense = bars.length > 16;
  const touchStartX = React.useRef<number | null>(null);

  return (
    <div
      className="w-full select-none"
      onTouchStart={(e) => { touchStartX.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => {
        if (touchStartX.current == null) return;
        const dx = e.changedTouches[0].clientX - touchStartX.current;
        touchStartX.current = null;
        if (dx > 48 && onSwipePrev) onSwipePrev();
        else if (dx < -48 && onSwipeNext) onSwipeNext();
      }}
    >
      <div className={`flex items-stretch gap-2.5 ${heightClass}`}>
        <div className={`relative flex-1 flex items-end ${dense ? "gap-[3px]" : "gap-1.5"} pb-0.5`}>
          {goal > 0 && (
            <div
              className="absolute inset-x-0 border-t"
              style={{ bottom: `${goalPct}%`, borderColor: accent, opacity: 0.4 }}
            />
          )}
          {bars.map((b) => {
            const hasData = b.value > 0;
            const hPct = hasData ? Math.max(10, Math.round((b.value / safeMax) * 100)) : 5;
            const fill = !hasData
              ? "var(--surface-2)"
              : b.metGoal
              ? accent
              : accentPale;
            const showTick = !dense && b.metGoal && hasData;
            return (
              <button
                key={b.key}
                type="button"
                onClick={() => onSelectBar?.(b)}
                aria-label={b.label}
                className="relative z-10 flex-1 h-full flex flex-col justify-end items-center cursor-pointer bg-transparent border-0 p-0"
              >
                <div
                  className={`w-full ${dense ? "max-w-[10px]" : compact ? "max-w-[20px]" : "max-w-[28px]"} rounded-full relative flex justify-center`}
                  style={{
                    height: `${hPct}%`,
                    background: fill,
                    boxShadow: b.isSelected ? "0 0 0 2px var(--text)" : undefined
                  }}
                >
                  {showTick && (
                    <span
                      className="w-4 h-4 rounded-full inline-flex items-center justify-center text-[12px] font-black leading-none mt-1 shrink-0"
                      style={{ background: "#4ade80", color: "#052e16" }}
                    >
                      ✓
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Right-aligned Y-axis */}
        <div className="w-12 relative text-[11.5px] font-medium text-[var(--muted)] tabular text-left shrink-0 leading-none">
          <span className="absolute top-0">{formatY(safeMax)}</span>
          {goal > 0 && (
            <span
              className="absolute font-bold"
              style={{ bottom: `${goalPct}%`, transform: "translateY(50%)", color: accent }}
            >
              {goalLabel || formatY(goal)}
            </span>
          )}
          <span className="absolute bottom-0">0</span>
        </div>
      </div>

      {/* Bottom horizontal date / month axis */}
      <div className="flex pr-14 pt-2">
        {bars.map((b) => (
          <div
            key={b.key}
            className="flex-1 text-center text-[11.5px] font-semibold text-[var(--muted)] tabular leading-none whitespace-nowrap"
          >
            {b.bottomLabel || ""}
          </div>
        ))}
      </div>
    </div>
  );
}
