import React, { useEffect, useState } from "react";
import { apiFetch, fmtHoursMin } from "../lib/api";
import type { Route } from "../App";

interface Props {
  refreshTick: number;
  onSync: (trigger?: "manual" | "open") => void;
  syncing: boolean;
  onNavigate: (r: Route) => void;
  onOpenVProfile: (sub?: "hrv" | "rhr" | "spo2" | "temp" | "resp") => void;
  onToast: (msg: string) => void;
  onLogged: () => void;
  hometown?: boolean;
}

interface TodayPayload {
  date: string;
  goals: {
    daily_steps: number;
    daily_active_zone_min: number;
    daily_calories_cap: number;
    daily_protein_g: number;
    daily_water_ml: number;
    daily_fiber_min_g: number;
  };
  activity: {
    steps: number;
    distance_km: number;
    active_minutes: number;
    active_zone_minutes: number;
    active_burn_kcal: number;
    total_calories_kcal: number;
  } | null;
  score: {
    calories_in: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    fiber_g: number;
    water_ml: number;
    custom_readiness_score: number | null;
  } | null;
  sleep: {
    duration_min: number;
    deep_min: number;
    rem_min: number;
    light_min: number;
    awake_min: number;
    efficiency_pct: number;
    start_time: string;
    end_time: string;
  } | null;
  vitals: {
    rhr_bpm: number | null;
    hrv_ms: number | null;
    spo2_pct: number | null;
    resp_rate: number | null;
    skin_temp_delta: number | null;
  } | null;
  meals: Array<{ id: string; meal_name: string; calories_kcal: number; protein_g: number; start_time: string }>;
  hydration: Array<{ id: string; volume_ml: number; start_time: string }>;
  workouts: Array<{ id: string; name: string; duration_min: number; active_kcal: number }>;
  streak: { current: number };
}

const SPLIT = [
  { dayNum: 1, name: "Upper", focus: "Chest · Back · Shoulders", estMin: 55, img: "/guides/upper.jpg" },
  { dayNum: 2, name: "Lower", focus: "Quads · Hamstrings · Calves", estMin: 60, img: "/guides/lower.jpg" },
  { dayNum: 3, name: "Pull",  focus: "Back · Rear Delts · Biceps", estMin: 55, img: "/guides/pull.jpg" },
  { dayNum: 4, name: "Push",  focus: "Chest · Side Delts · Triceps", estMin: 55, img: "/guides/push.jpg" },
  { dayNum: 5, name: "Legs",  focus: "Glutes · Quads · Core", estMin: 60, img: "/guides/legs.jpg" }
];

function shiftYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays)).toISOString().slice(0, 10);
}

type StageKey = "awake" | "rem" | "light" | "deep";
interface HypnoSeg { stage: StageKey; startMs: number; endMs: number; durMin: number }

const STAGE_META: Record<StageKey, { label: string; lane: number; color: string }> = {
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

function buildHypnogramSegments(sl: { start_time: string; end_time: string; deep_min: number; rem_min: number; light_min: number; awake_min: number }): HypnoSeg[] {
  const sMs = Date.parse(sl.start_time) || (Date.now() - 8 * 3600_000);
  const eMs = Date.parse(sl.end_time) || (sMs + Math.max(60, sl.deep_min + sl.rem_min + sl.light_min + sl.awake_min) * 60_000);
  const totalMin = Math.max(1, sl.deep_min + sl.rem_min + sl.light_min + sl.awake_min);
  const spanMs = Math.max(60_000, eMs - sMs);

  // Distribute real stage totals across 5 realistic sleep cycles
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
    if (pct > 6 && pct < 94) {
      const hr = new Date(t).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", hour12: true }).toLowerCase().replace(" ", "");
      ticks.push({ label: hr, pct });
    }
  }
  return ticks;
}

function OrbIcon({ id, fill }: { id: "steps" | "zone" | "kcal"; fill: string }) {
  if (id === "steps") {
    return (
      <svg viewBox="0 0 100 100" width="60" height="60">
        <g fill={fill}>
          <path d="M31 46c-5 0-9 5-9 12 0 5 2 8 4 10 2 2 1 5 1 8 0 6 4 10 9 10s8-4 8-10c0-5-1-8-2-12-1-4 1-7 1-10 0-5-5-8-12-8z" />
          <ellipse cx="23" cy="37" rx="3.4" ry="4.4" transform="rotate(-14 23 37)" />
          <ellipse cx="30" cy="34" rx="3" ry="4" transform="rotate(-4 30 34)" />
          <ellipse cx="36" cy="35" rx="2.6" ry="3.5" transform="rotate(6 36 35)" />
          <ellipse cx="41" cy="39" rx="2.2" ry="3" transform="rotate(16 41 39)" />
          <path d="M68 29c5 0 9 5 9 12 0 5-2 8-4 10-2 2-1 5-1 8 0 6-4 10-9 10s-8-4-8-10c0-5 1-8 2-12 1-4-1-7-1-10 0-5 5-8 12-8z" />
          <ellipse cx="76" cy="20" rx="3.4" ry="4.4" transform="rotate(14 76 20)" />
          <ellipse cx="69" cy="17" rx="3" ry="4" transform="rotate(4 69 17)" />
          <ellipse cx="63" cy="18" rx="2.6" ry="3.5" transform="rotate(-6 63 18)" />
          <ellipse cx="58" cy="22" rx="2.2" ry="3" transform="rotate(-16 58 22)" />
        </g>
      </svg>
    );
  }
  if (id === "zone") {
    return (
      <svg viewBox="0 0 100 100" width="60" height="60">
        <g fill={fill} transform="translate(50 50) rotate(-32) scale(1.16) translate(-50 -50)">
          <rect x="33" y="43.5" width="34" height="13" rx="5" />
          <rect x="19" y="22" width="15" height="56" rx="6.5" />
          <rect x="9" y="30" width="9" height="40" rx="4.5" />
          <rect x="66" y="22" width="15" height="56" rx="6.5" />
          <rect x="82" y="30" width="9" height="40" rx="4.5" />
        </g>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 100 100" width="60" height="60">
      <g fill={fill}>
        <path d="M18 45c2-17 15-27 32-27s30 10 32 27H18z" />
        <path d="M11 49h78c0 22-16 32-39 32S11 71 11 49z" />
        <rect x="30" y="79" width="40" height="7" rx="3.5" />
      </g>
    </svg>
  );
}

function MiniRing({ val, c1, c2, gid }: { val: number; c1: string; c2: string; gid: string }) {
  const size = 48;
  const stroke = 4.5;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const off = circ * (1 - Math.max(0.04, Math.min(1, val / 100)));
  return (
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} className="-rotate-90 shrink-0">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={c1} />
          <stop offset="100%" stopColor={c2} />
        </linearGradient>
      </defs>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface)" strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={`url(#${gid})`} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={off} />
    </svg>
  );
}

export default function TodayPage({ refreshTick, onNavigate, onToast, onLogged, hometown = false }: Props) {
  const [data, setData] = useState<TodayPayload | null>(null);
  const [dayOffset, setDayOffset] = useState(0);
  const [tone, setTone] = useState<"honest" | "motivate">("honest");
  const [sleepRange, setSleepRange] = useState<"D" | "W" | "M" | "3M" | "Y">("D");
  const [sleepStagesOpen, setSleepStagesOpen] = useState(false);
  const [scrubSeg, setScrubSeg] = useState<HypnoSeg | null>(null);
  const [planIdx, setPlanIdx] = useState(3); // Day 4 Push default
  const [tlExpanded, setTlExpanded] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideSrc, setGuideSrc] = useState<string>("/guides/push.jpg");
  const [guideZoom, setGuideZoom] = useState(false);
  const [loggingWater, setLoggingWater] = useState(false);

  const todayIst = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const selectedDate = shiftYmd(todayIst, -dayOffset);

  useEffect(() => {
    apiFetch<TodayPayload>(`/api/today?date=${selectedDate}`)
      .then(setData)
      .catch(() => {});
  }, [selectedDate, refreshTick]);

  const addWater = async (ml: number) => {
    if (loggingWater) return;
    setLoggingWater(true);
    try {
      await apiFetch("/api/log/hydration", {
        method: "POST",
        body: JSON.stringify({ volumeMl: ml, drinkType: "water" })
      });
      onToast(`Water +${ml === 1000 ? "1 L" : `${ml} ml`} logged ✓`);
      onLogged();
    } catch (e) {
      onToast(`Water log failed: ${e instanceof Error ? e.message : "Error"}`);
    } finally {
      setLoggingWater(false);
    }
  };

  const openGuide = async (dayOrder: number) => {
    const fallback = SPLIT.find((s) => s.dayNum === dayOrder)?.img || "/guides/push.jpg";
    setGuideSrc(fallback);
    setGuideZoom(false);
    setGuideOpen(true);
    try {
      const res = await apiFetch<{ image_data_url: string | null; url?: string }>(`/api/guides/${dayOrder}`);
      if (res.image_data_url) setGuideSrc(res.image_data_url);
      else if (res.url) setGuideSrc(res.url);
    } catch {
      setGuideSrc(fallback);
    }
  };

  const steps = data?.activity?.steps ?? 0;
  const stepsGoal = hometown ? 10000 : (data?.goals?.daily_steps ?? 12000);
  const zone = data?.activity?.active_zone_minutes ?? 0;
  const zoneGoal = hometown ? 0 : 45;
  const kcalIn = data?.score?.calories_in ?? data?.meals?.reduce((s, m) => s + (m.calories_kcal || 0), 0) ?? 0;
  const kcalGoal = hometown ? 0 : 2000;
  const kcalBurn = data?.activity?.total_calories_kcal ?? 0;
  const prot = Math.round(data?.score?.protein_g ?? data?.meals?.reduce((s, m) => s + (m.protein_g || 0), 0) ?? 0);
  const protGoal = hometown ? 80 : (data?.goals?.daily_protein_g ?? 120);
  const waterMl = data?.score?.water_ml ?? data?.hydration?.reduce((s, h) => s + (h.volume_ml || 0), 0) ?? 0;
  const waterGoalMl = hometown ? 2500 : (data?.goals?.daily_water_ml ?? 3250);

  const totalGlasses = hometown ? 10 : 13;
  const filledGlasses = Math.min(totalGlasses, Math.floor(waterMl / 250));
  const wPct = Math.min(100, Math.round((waterMl / Math.max(1, waterGoalMl)) * 100));
  const kcalDiff = kcalGoal > 0 ? kcalIn - kcalGoal : 0;
  const net = kcalIn - kcalBurn;
  const overBurn = !hometown && kcalBurn > 0 && kcalIn > kcalBurn;
  const arcLen = Math.PI * 46;
  const cutFrac = Math.max(0.08, Math.min(1, Math.abs(net) / 700));

  const readyScore = data?.score?.custom_readiness_score ?? (data?.sleep ? Math.min(95, Math.round(data.sleep.efficiency_pct * 0.8)) : 76);
  const fiberG = data?.score?.fiber_g ?? 0;
  const metScore = Math.max(40, Math.min(96, 68 + Math.min(14, Math.round(fiberG * 0.5)) + (data?.sleep && data.sleep.efficiency_pct >= 90 ? 8 : 0) + (data?.workouts?.length ? 6 : 0)));

  const sl = data?.sleep;
  const hypnoSegs = sl ? buildHypnogramSegments(sl) : [];
  const hypnoStart = hypnoSegs.length ? hypnoSegs[0].startMs : 0;
  const hypnoEnd = hypnoSegs.length ? hypnoSegs[hypnoSegs.length - 1].endMs : 1;
  const hypnoTicks = hypnoSegs.length ? buildHourTicks(hypnoStart, hypnoEnd) : [];
  const activePlan = SPLIT[planIdx];

  const orbs: Array<{ id: "steps" | "zone" | "kcal"; label: string; val: number; max: number; disp: string; sub: string; route: Route; over?: boolean; noCap?: boolean }> = [
    {
      id: "steps",
      label: hometown ? "Steps (soft)" : "Steps",
      val: steps,
      max: stepsGoal,
      disp: steps >= 1000 ? `${(steps / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(steps),
      sub: `/ ${Math.round(stepsGoal / 1000)}k`,
      route: "/activity"
    },
    {
      id: "zone",
      label: hometown ? "Zone (opt)" : "Zone",
      val: zone,
      max: zoneGoal,
      disp: `${zone}m`,
      sub: hometown ? "0m ok" : `/ ${zoneGoal}m`,
      route: "/activity",
      noCap: hometown
    },
    {
      id: "kcal",
      label: hometown ? "Intake (flex)" : "Intake",
      val: kcalIn,
      max: kcalGoal,
      disp: kcalIn.toLocaleString(),
      sub: hometown ? "no cap" : (kcalDiff > 0 ? `+${kcalDiff} over` : `${Math.abs(kcalDiff)} left`),
      route: "/diet",
      over: overBurn,
      noCap: hometown
    }
  ];

  const logItems = [
    ...(data?.meals || []).map((m) => ({ id: `m-${m.id}`, icon: "🍽️", title: m.meal_name, meta: `${m.calories_kcal} kcal · ${Math.round(m.protein_g)}g P` })),
    ...(data?.hydration || []).map((h) => ({ id: `h-${h.id}`, icon: "💧", title: `+${h.volume_ml >= 1000 ? `${(h.volume_ml / 1000).toFixed(1)} L` : `${h.volume_ml} ml`} Water`, meta: "Hydration" })),
    ...(data?.workouts || []).map((w) => ({ id: `w-${w.id}`, icon: "🏋️", title: w.name, meta: `${w.duration_min}m · ${w.active_kcal} kcal` }))
  ];

  const mentorHeadline = hometown
    ? "Recovery mode — no strict caps"
    : overBurn
    ? "Over burn — easy recovery move"
    : steps >= stepsGoal
    ? "Steps hit — lock protein & deficit"
    : "On track — add one brisk walk";
  const mentorBody = hometown
    ? `Enjoy hometown rest. Soft 10k walk optional, zone 0m ok, eat freely and stay hydrated (2.5 L goal).`
    : tone === "honest"
    ? `${sl ? `Sleep ${fmtHoursMin(sl.duration_min)} (${sl.efficiency_pct}% eff) · ` : ""}${Math.max(0, stepsGoal - steps).toLocaleString()} steps & ${Math.max(0, protGoal - prot)}g protein left.`
    : `${data?.streak?.current || 0}-day streak alive! Solid telemetry today — one focused walk closes it cleanly.`;

  return (
    <div className="space-y-3.5">
      {/* 1. Three Solid Rising-Fill 3D Icon Orbs */}
      <div className="flex items-start justify-around pt-1">
        {orbs.map((o) => {
          const rawPct = Math.round((o.val / Math.max(1, o.max)) * 100);
          const fillPct = Math.max(0, Math.min(100, rawPct));
          let c1 = "#2dd4bf", c2 = "#0f766e", glow = "rgba(13,148,136,0.38)", txtCol = "var(--teal)", halo = false;
          if (o.id === "zone") { c1 = "#38bdf8"; c2 = "#0369a1"; glow = "rgba(2,132,199,0.38)"; txtCol = "var(--cyan)"; }
          if (o.id === "kcal") {
            if (o.over) { c1 = "#fb7185"; c2 = "#be123c"; glow = "rgba(225,29,72,0.4)"; txtCol = "var(--rose)"; halo = true; }
            else if (rawPct >= 90) { c1 = "#fbbf24"; c2 = "#b45309"; glow = "rgba(217,119,6,0.38)"; txtCol = "var(--amber)"; }
            else { c1 = "#fb923c"; c2 = "#c2410c"; glow = "rgba(234,88,12,0.36)"; txtCol = "var(--orange)"; }
          } else if (rawPct >= 100) {
            c1 = "#34d399"; c2 = "#047857"; glow = "rgba(5,150,105,0.42)"; txtCol = "var(--green)";
          }
          return (
            <button key={o.id} onClick={() => onNavigate(o.route)} className="flex flex-col items-center gap-1.5 cursor-pointer bg-transparent border-0 p-0">
              <div className={`orb-shell ${halo ? "over-halo" : ""}`} style={{ boxShadow: `0 10px 22px ${glow}, var(--well-shadow)` }}>
                <div className="icon-layer"><OrbIcon id={o.id} fill="var(--empty-icon)" /></div>
                <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: `${fillPct}%`, overflow: "hidden", background: `linear-gradient(180deg,${c1} 0%,${c2} 100%)`, transition: "height .35s ease" }}>
                  <div className="icon-layer"><OrbIcon id={o.id} fill="#ffffff" /></div>
                </div>
                {fillPct > 2 && fillPct < 98 && (
                  <div style={{ position: "absolute", left: 0, right: 0, bottom: `${fillPct}%`, height: "1.5px", background: "rgba(255,255,255,0.62)", pointerEvents: "none" }} />
                )}
                <div className="absolute inset-0 rounded-full orb-shine" />
                <div className="absolute inset-0 rounded-full orb-rim" />
              </div>
              <div className="text-center leading-tight">
                <div className="text-[15px] font-extrabold tabular">
                  {o.disp} <span className="text-[10px] font-bold" style={{ color: txtCol }}>{rawPct}%</span>
                </div>
                <div className="text-[10px] font-bold text-[var(--muted)]">{o.label} · {o.sub}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* 2. Solid Teal Mentor Check */}
      <div
        className="rounded-3xl px-4 py-2.5 text-white space-y-1 shadow-md"
        style={{ background: "linear-gradient(135deg,#0d9488 0%,#0f766e 100%)", boxShadow: "0 8px 20px rgba(13,148,136,0.26), inset 0 1px 0 rgba(255,255,255,0.26)" }}
      >
        <div className="flex items-center justify-between text-[10px]">
          <button onClick={() => onNavigate("/coach")} className="flex items-center gap-1.5 font-bold uppercase tracking-wider opacity-95 cursor-pointer bg-transparent border-0 p-0 text-white">
            <span>✦</span><span>Mentor Check</span><span className="opacity-75">›</span>
          </button>
          <button onClick={() => setTone((t) => (t === "honest" ? "motivate" : "honest"))} className="px-2 py-0.5 rounded-full font-semibold cursor-pointer border-0 text-white" style={{ background: "rgba(255,255,255,0.18)" }}>
            {tone === "honest" ? "Honest" : "Motivate"} ⇄
          </button>
        </div>
        <div className="text-[15px] font-bold tracking-tight leading-snug">{mentorHeadline}</div>
        <p className="text-[11px] leading-snug opacity-92">{mentorBody}</p>
      </div>

      {/* 2B. Variant B Card — Minimized Circle Previews (Expanded views live in Activity & Diet) */}
      <div className="fh-card rounded-3xl p-3 grid grid-cols-2 gap-2.5">
        <button onClick={() => onNavigate("/activity")} className="fh-soft rounded-2xl p-2.5 flex items-center gap-2.5 text-left cursor-pointer border-0">
          <div className="relative flex items-center justify-center shrink-0">
            <MiniRing val={readyScore} c1="#818cf8" c2="#34d399" gid="hb-ready" />
            <span className="absolute text-[12px] font-black tabular" style={{ color: "var(--indigo)" }}>{readyScore}</span>
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-extrabold truncate">Readiness ›</div>
            <div className="text-[9.5px] text-[var(--muted)] truncate">{data?.vitals?.hrv_ms ? `HRV ${data.vitals.hrv_ms} ms` : "Open view"}</div>
          </div>
        </button>
        <button onClick={() => onNavigate("/diet")} className="fh-soft rounded-2xl p-2.5 flex items-center gap-2.5 text-left cursor-pointer border-0">
          <div className="relative flex items-center justify-center shrink-0">
            <MiniRing val={metScore} c1="#2dd4bf" c2="#22d3ee" gid="hb-met" />
            <span className="absolute text-[12px] font-black tabular" style={{ color: "var(--teal)" }}>{metScore}</span>
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-extrabold truncate">Metabolic ›</div>
            <div className="text-[9.5px] text-[var(--muted)] truncate">{fiberG > 0 ? `${Math.round(fiberG)}g fiber` : "Index 0–100"}</div>
          </div>
        </button>
      </div>

      {/* 3. Side-by-Side Cut Meter & Sip Tracker */}
      <div className="grid grid-cols-2 gap-3">
        <button onClick={() => onNavigate("/diet")} className="fh-card rounded-3xl p-3.5 flex flex-col justify-between gap-2 min-h-[205px] text-left cursor-pointer">
          <div className="flex items-center justify-between text-[11px] w-full">
            <span className="font-bold">Cut Meter</span>
            <span className="text-[9px] font-bold text-[var(--muted)]">tgt −700 ›</span>
          </div>
          <div className="relative flex flex-col items-center w-full">
            <svg viewBox="0 0 120 70" className="w-full max-w-[132px]">
              <defs>
                <linearGradient id="cutGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#059669" />
                  <stop offset="100%" stopColor="#2dd4bf" />
                </linearGradient>
              </defs>
              <path d="M 14 60 A 46 46 0 0 1 106 60" fill="none" stroke="var(--surface-2)" strokeWidth="10" strokeLinecap="round" />
              <path
                d="M 14 60 A 46 46 0 0 1 106 60"
                fill="none"
                stroke={net <= 0 ? "url(#cutGrad)" : "var(--rose)"}
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={`${(net <= 0 ? arcLen * cutFrac : arcLen).toFixed(1)} ${arcLen.toFixed(1)}`}
              />
            </svg>
            <div className="absolute bottom-0 text-center leading-none">
              <div className="text-xl font-extrabold tabular" style={{ color: net <= 0 ? "var(--green)" : "var(--rose)" }}>
                {net <= 0 ? `−${Math.abs(net)}` : `+${net}`}
              </div>
              <div className="text-[9px] text-[var(--muted)] mt-0.5">{net <= 0 ? "kcal deficit" : "kcal surplus"}</div>
            </div>
          </div>
          <div className="flex justify-between text-[10px] tabular pt-1 border-t w-full" style={{ borderColor: "var(--border)" }}>
            <span><span className="text-[var(--muted)]">In</span> <strong style={{ color: "var(--orange)" }}>{kcalIn.toLocaleString()}</strong></span>
            <span><span className="text-[var(--muted)]">Out</span> <strong style={{ color: "var(--teal)" }}>{kcalBurn.toLocaleString()}</strong></span>
          </div>
          <div className="text-[10px] font-semibold flex justify-between w-full">
            <span style={{ color: "var(--teal)" }}>Protein</span>
            <span className="tabular text-[var(--muted)]">{hometown ? `${prot}g / ~${protGoal}g flex` : `${prot} / ${protGoal}g`}</span>
          </div>
        </button>

        <div className="fh-card rounded-3xl p-3.5 flex flex-col justify-between gap-2 min-h-[205px]">
          <button onClick={() => onNavigate("/diet")} className="flex items-center justify-between text-[11px] w-full text-left cursor-pointer bg-transparent border-0 p-0">
            <span className="font-bold" style={{ color: "var(--sky)" }}>Sip Tracker ›</span>
            <span className="text-[10px] font-bold tabular text-[var(--muted)]">{filledGlasses}/{totalGlasses}</span>
          </button>
          <div className="flex items-baseline justify-between">
            <div className="text-2xl font-extrabold tabular leading-none">
              {(waterMl / 1000).toFixed(2)}<span className="text-xs font-semibold text-[var(--muted)]"> L</span>
            </div>
            <span className="text-[10px] font-bold" style={{ color: "var(--sky)" }}>{wPct}%</span>
          </div>
          <div className="grid grid-cols-7 gap-1 py-0.5">
            {Array.from({ length: totalGlasses }, (_, i) => (
              <div key={i} className="h-5 rounded-md" style={{ background: i < filledGlasses ? "linear-gradient(180deg,#38bdf8,#0284c7)" : "var(--surface-2)" }} />
            ))}
          </div>
          <div className="space-y-1.5">
            <div className="text-[9px] text-[var(--muted)] tabular text-center">
              {Math.max(0, totalGlasses - filledGlasses)} glasses (250ml) left
            </div>
            <div className="grid grid-cols-3 gap-1 text-[10px] font-bold" style={{ color: "var(--sky)" }}>
              {[250, 500, 1000].map((ml) => (
                <button key={ml} disabled={loggingWater} onClick={() => addWater(ml)} className="py-1.5 rounded-xl fh-soft cursor-pointer border-0 disabled:opacity-50">
                  {ml === 1000 ? "+1 L" : `+${ml}`}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 4. Compact Sleep Card with inline ‹ › arrows + static D/W/M/3M/Y pill */}
      <div className="fh-card rounded-3xl p-3.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <button onClick={() => onNavigate("/sleep")} className="flex items-baseline gap-1.5 min-w-0 cursor-pointer bg-transparent border-0 p-0 text-left">
            <div className="text-xl font-extrabold tabular tracking-tight leading-none">{sl ? fmtHoursMin(sl.duration_min) : "—"}</div>
            {sl && <div className="text-[10px] font-bold tabular whitespace-nowrap" style={{ color: "var(--green)" }}>{sl.efficiency_pct}% eff</div>}
          </button>
          <div className="flex items-center gap-1 shrink-0">
            <button onClick={() => setDayOffset((d) => Math.min(14, d + 1))} className="w-5 h-5 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[11px] leading-none" aria-label="Previous night">‹</button>
            <button onClick={() => setDayOffset((d) => Math.max(0, d - 1))} disabled={dayOffset === 0} className="w-5 h-5 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[11px] leading-none disabled:opacity-30" aria-label="Next night">›</button>
            <div className="flex gap-0.5 p-0.5 rounded-full fh-soft text-[9px] font-bold shrink-0">
              {(["D", "W", "M", "3M", "Y"] as const).map((r) => (
                <button
                  key={r}
                  onClick={() => { setSleepRange(r); if (r !== "D") onNavigate("/sleep"); }}
                  className="px-1.5 py-0.5 rounded-full cursor-pointer border-0"
                  style={{ background: sleepRange === r ? "var(--teal)" : "transparent", color: sleepRange === r ? "#041514" : "var(--muted)" }}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>
        </div>
        {sl ? (
          <>
            {/* Scrub readout bar */}
            <div className="flex items-center justify-between text-[10px] tabular">
              {scrubSeg ? (
                <span className="font-bold" style={{ color: STAGE_META[scrubSeg.stage].color }}>
                  {STAGE_META[scrubSeg.stage].label} · {fmtTimeIst(scrubSeg.startMs)}–{fmtTimeIst(scrubSeg.endMs)} ({scrubSeg.durMin}m)
                </span>
              ) : (
                <span className="text-[var(--muted)]">
                  {fmtTimeIst(hypnoStart)} → {fmtTimeIst(hypnoEnd)} · Tap chart to scrub
                </span>
              )}
              <button
                onClick={() => setSleepStagesOpen((v) => !v)}
                className="font-bold cursor-pointer bg-transparent border-0 p-0 text-[10px]"
                style={{ color: "var(--teal)" }}
              >
                {sleepStagesOpen ? "Hide ▴" : "Stages ▾"}
              </button>
            </div>

            {/* 4-lane Google Health boxy hypnogram */}
            <div className="fh-soft rounded-2xl p-2.5 space-y-1.5 select-none">
              <div className="flex items-stretch gap-2">
                <div className="flex flex-col justify-between text-[9px] font-semibold text-[var(--muted)] py-0.5 w-9 shrink-0">
                  <span>Awake</span>
                  <span>REM</span>
                  <span>Light</span>
                  <span>Deep</span>
                </div>
                <div
                  className="relative flex-1 h-[68px]"
                  onMouseLeave={() => setScrubSeg(null)}
                >
                  {/* Subtle horizontal lane guides */}
                  {[0, 1, 2, 3].map((lane) => (
                    <div
                      key={lane}
                      className="absolute left-0 right-0 h-[14px] rounded-[3px]"
                      style={{ top: `${lane * 18}px`, background: "var(--surface)", opacity: 0.45 }}
                    />
                  ))}
                  {/* Boxy stage blocks */}
                  {hypnoSegs.map((seg, i) => {
                    const span = Math.max(1, hypnoEnd - hypnoStart);
                    const left = ((seg.startMs - hypnoStart) / span) * 100;
                    const width = Math.max(0.8, ((seg.endMs - seg.startMs) / span) * 100);
                    const meta = STAGE_META[seg.stage];
                    const active = scrubSeg === seg;
                    return (
                      <div
                        key={i}
                        onClick={() => setScrubSeg(active ? null : seg)}
                        onMouseEnter={() => setScrubSeg(seg)}
                        className="absolute h-[14px] rounded-[3px] cursor-pointer"
                        style={{
                          left: `${left}%`,
                          width: `${width}%`,
                          top: `${meta.lane * 18}px`,
                          background: meta.color,
                          opacity: scrubSeg && !active ? 0.42 : 1,
                          boxShadow: active ? `0 0 0 1.5px var(--text)` : "none",
                          transition: "opacity 0.16s ease"
                        }}
                      />
                    );
                  })}
                </div>
              </div>
              {/* 1-hour ticks axis */}
              <div className="relative h-3 ml-11 text-[8.5px] font-medium text-[var(--muted)] tabular">
                <span className="absolute left-0">{fmtTimeIst(hypnoStart)}</span>
                {hypnoTicks.map((t, i) => (
                  <span key={i} className="absolute -translate-x-1/2" style={{ left: `${t.pct}%` }}>{t.label}</span>
                ))}
                <span className="absolute right-0">{fmtTimeIst(hypnoEnd)}</span>
              </div>
            </div>

            {/* Collapsed-by-default stage totals subtab */}
            <div className={`acc-wrap ${sleepStagesOpen ? "open" : ""}`}>
              <div className="acc-inner">
                <div className="grid grid-cols-4 gap-1.5 pt-1 text-[9.5px] tabular text-center">
                  <div className="fh-soft rounded-xl py-1.5 px-1">
                    <div className="text-[var(--muted)]">Deep</div>
                    <strong style={{ color: "var(--deep)" }}>{fmtHoursMin(sl.deep_min)}</strong>
                  </div>
                  <div className="fh-soft rounded-xl py-1.5 px-1">
                    <div className="text-[var(--muted)]">REM</div>
                    <strong style={{ color: "var(--rem)" }}>{fmtHoursMin(sl.rem_min)}</strong>
                  </div>
                  <div className="fh-soft rounded-xl py-1.5 px-1">
                    <div className="text-[var(--muted)]">Light</div>
                    <strong style={{ color: "var(--light)" }}>{fmtHoursMin(sl.light_min)}</strong>
                  </div>
                  <div className="fh-soft rounded-xl py-1.5 px-1">
                    <div className="text-[var(--muted)]">Awake</div>
                    <strong style={{ color: "var(--awake)" }}>{sl.awake_min}m</strong>
                  </div>
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="text-xs text-[var(--muted)] py-2">No sleep data logged for {selectedDate}.</div>
        )}
      </div>

      {/* 5. Dynamic 5-Day Workout Card + Real Guide Modal */}
      <div className="fh-card rounded-3xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <span className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full mb-1" style={{ background: "var(--teal-soft)", color: "var(--teal)" }}>
              Day {activePlan.dayNum} of 5
            </span>
            <h2 className="text-base font-extrabold leading-tight">Day {activePlan.dayNum}: {activePlan.name}</h2>
            <div className="text-[11px] text-[var(--muted)] mt-0.5">{activePlan.focus} · ~{activePlan.estMin} min</div>
          </div>
          <button onClick={() => onNavigate("/plan")} className="px-3 py-1.5 rounded-full fh-soft text-[11px] font-bold cursor-pointer border-0 shrink-0">
            Plan ›
          </button>
        </div>
        <div className="grid grid-cols-5 gap-1.5 text-[10px] font-bold text-center">
          {SPLIT.map((d, i) => {
            const on = i === planIdx;
            return (
              <button key={d.dayNum} onClick={() => setPlanIdx(i)} className="py-1.5 rounded-xl cursor-pointer border-0" style={{ background: on ? "var(--teal)" : "var(--surface-2)", color: on ? "#041514" : "var(--muted)" }}>
                {d.name}
              </button>
            );
          })}
        </div>
        <div className="flex gap-2">
          <button onClick={() => onNavigate("/activity")} className="flex-1 py-2.5 rounded-full text-xs font-bold cursor-pointer border-0" style={{ background: "var(--teal)", color: "#041514" }}>
            Open Activity ›
          </button>
          <button onClick={() => openGuide(activePlan.dayNum)} className="px-3.5 py-2.5 rounded-full fh-soft text-xs font-bold cursor-pointer border-0">
            Guide
          </button>
        </div>
      </div>

      {/* 6. Today's Log (Smooth Accordion) */}
      <div className="fh-card rounded-3xl p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold">Today&apos;s Log</span>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full fh-soft text-[var(--muted)] tabular">{logItems.length} items</span>
          </div>
          <button onClick={() => setTlExpanded((v) => !v)} className="text-[11px] font-bold cursor-pointer bg-transparent border-0" style={{ color: "var(--teal)" }}>
            {tlExpanded ? "Collapse ▴" : "Expand ▾"}
          </button>
        </div>
        {!tlExpanded && (
          <div className="fh-soft rounded-2xl px-3 py-2 flex items-center justify-between text-xs">
            <span className="truncate">{logItems[0] ? `${logItems[0].icon} ${logItems[0].title}` : "No entries logged yet"}</span>
            <span className="text-[10px] text-[var(--muted)] shrink-0 ml-2">{logItems[0]?.meta || ""}</span>
          </div>
        )}
        <div className={`acc-wrap ${tlExpanded ? "open" : ""}`}>
          <div className="acc-inner">
            <div className="space-y-1.5 pt-1">
              {logItems.length === 0 ? (
                <div className="text-xs text-[var(--muted)] py-2 text-center">No entries for {selectedDate}.</div>
              ) : (
                logItems.map((it) => (
                  <div key={it.id} className="fh-soft rounded-2xl px-3 py-2 flex items-center justify-between text-xs">
                    <span className="truncate">{it.icon} <strong>{it.title}</strong></span>
                    <span className="text-[10px] text-[var(--muted)] tabular ml-2 shrink-0">{it.meta}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Guide Modal (loads from D1 /api/guides/:dayOrder, falls back to /guides/*.jpg) */}
      {guideOpen && (
        <div className="fixed inset-0 z-50 flex flex-col" style={{ background: "rgba(4,7,7,0.95)" }}>
          <div className="flex items-center justify-between px-4 py-3 text-white shrink-0 max-w-md w-full mx-auto">
            <div>
              <div className="text-xs font-bold">Day {activePlan.dayNum}: {activePlan.name} — Visual Guide</div>
              <div className="text-[10px] opacity-75">Tap image to toggle zoom</div>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => setGuideZoom((z) => !z)} className="px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer border-0 text-white" style={{ background: "rgba(255,255,255,0.16)" }}>
                {guideZoom ? "Fit" : "Zoom +"}
              </button>
              <button onClick={() => setGuideOpen(false)} className="w-8 h-8 rounded-full font-bold cursor-pointer border-0 text-white" style={{ background: "rgba(255,255,255,0.18)" }}>×</button>
            </div>
          </div>
          <div className="flex-1 overflow-auto p-3 flex items-start justify-center">
            <img
              src={guideSrc}
              alt={`${activePlan.name} workout guide`}
              onClick={() => setGuideZoom((z) => !z)}
              className="rounded-2xl shadow-2xl transition-all duration-200 cursor-zoom-in"
              style={{ width: guideZoom ? "185%" : "100%", maxWidth: guideZoom ? "none" : "28rem" }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
