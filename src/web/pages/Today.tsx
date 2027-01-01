import React, { useEffect, useRef, useState } from "react";
import { apiFetch, fmtHoursMin } from "../lib/api";
import SleepHypnogram from "../components/SleepHypnogram";
import type { Route } from "../App";
import type { MetricKey } from "../components/MetricDetailView";

interface Props {
  refreshTick: number;
  onSync: (trigger?: "manual" | "open") => void;
  syncing: boolean;
  onNavigate: (r: Route, sectionId?: string) => void;
  onOpenVProfile: (sub?: "hrv" | "rhr" | "spo2" | "temp" | "resp") => void;
  onOpenMetric?: (key: MetricKey) => void;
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
  readiness?: {
    score: number | null;
    label: string;
    confidence: "high" | "medium" | "low";
    data_coverage_pct: number;
    algorithm_version: string;
    components: Array<{ key: string; label: string; weight: number; value: number | null; unit: string; status: string }>;
  };
  freshness?: { lastSyncedAt: string | null; ageMinutes: number | null; stale: boolean };
  missingness?: { activity: string; sleep: string; vitals: string; nutrition: string; hydration: string };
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

export default function TodayPage({ refreshTick, onNavigate, onOpenMetric, onToast, onLogged, hometown = false }: Props) {
  const [data, setData] = useState<TodayPayload | null>(null);
  const [sleepHistory, setSleepHistory] = useState<Array<{
    date: string;
    duration_min: number;
    deep_min: number;
    rem_min: number;
    light_min: number;
    awake_min: number;
    efficiency_pct: number;
    start_time: string;
    end_time: string;
  }>>([]);
  const [sleepOffset, setSleepOffset] = useState(0);
  const [tone, setTone] = useState<"honest" | "motivate">("honest");
  const [sleepRange, setSleepRange] = useState<"D" | "W" | "M" | "3M" | "Y">("D");
  const [planIdx, setPlanIdx] = useState(3); // Day 4 Push default
  const [tlExpanded, setTlExpanded] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideSrc, setGuideSrc] = useState<string>("/guides/push.jpg");
  const [guideZoom, setGuideZoom] = useState(false);
  const [loggingWater, setLoggingWater] = useState(false);
  const [patternData, setPatternData] = useState<{
    steps7Avg: number | null;
    insights: Array<{ id: string; tag: string; tone: "teal" | "amber" | "indigo" | "sky"; title: string; detail: string }>;
  } | null>(null);
  const sleepSwipeStartRef = useRef<number | null>(null);

  const todayIst = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const selectedDate = shiftYmd(todayIst, 0);

  useEffect(() => {
    apiFetch<TodayPayload>(`/api/today?date=${selectedDate}`)
      .then(setData)
      .catch(() => {});
    apiFetch<{
      steps7Avg: number | null;
      insights: Array<{ id: string; tag: string; tone: "teal" | "amber" | "indigo" | "sky"; title: string; detail: string }>;
    }>("/api/insights")
      .then(setPatternData)
      .catch(() => {});
  }, [selectedDate, refreshTick]);

  useEffect(() => {
    apiFetch<{ sessions: Array<{
      date: string; duration_min: number; deep_min: number; rem_min: number; light_min: number; awake_min: number; efficiency_pct: number; start_time: string; end_time: string;
    }> }>("/api/sleep?days=30")
      .then((res) => {
        const map = new Map<string, (typeof res.sessions)[number]>();
        for (const s of res.sessions || []) {
          const prev = map.get(s.date);
          const sStaged = s.deep_min + s.rem_min + s.light_min;
          const pStaged = prev ? prev.deep_min + prev.rem_min + prev.light_min : -1;
          if (!prev || sStaged > pStaged || (sStaged === pStaged && s.duration_min > prev.duration_min)) {
            map.set(s.date, s);
          }
        }
        setSleepHistory(Array.from(map.values()).sort((a, b) => (a.date < b.date ? 1 : -1)));
      })
      .catch(() => {});
  }, [refreshTick]);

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

  const readyScore = data?.readiness?.score ?? data?.score?.custom_readiness_score ?? null;
  const readyLabel = data?.readiness?.label ?? (readyScore == null ? "Insufficient data" : "Open view");
  const fiberG = data?.score?.fiber_g ?? 0;
  const metScore = Math.max(40, Math.min(96, 68 + Math.min(14, Math.round(fiberG * 0.5)) + (data?.sleep && data.sleep.efficiency_pct >= 90 ? 8 : 0) + (data?.workouts?.length ? 6 : 0)));

  const sl = sleepHistory[sleepOffset] || data?.sleep;
  const activePlan = SPLIT[planIdx];

  const orbs: Array<{ id: "steps" | "zone" | "kcal"; label: string; val: number; max: number; disp: string; sub: string; route: Route; over?: boolean; noCap?: boolean }> = [
    {
      id: "steps",
      label: hometown ? "Steps" : "Steps",
      val: steps,
      max: stepsGoal,
      disp: steps >= 1000 ? `${(steps / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(steps),
      sub: hometown ? `/ ${Math.round(stepsGoal / 1000)}k soft` : `/ ${Math.round(stepsGoal / 1000)}k`,
      route: "/activity"
    },
    {
      id: "zone",
      label: "Zone",
      val: zone,
      max: zoneGoal,
      disp: `${zone}m`,
      sub: hometown ? "optional" : `/ ${zoneGoal}m`,
      route: "/activity",
      noCap: hometown
    },
    {
      id: "kcal",
      label: "Intake",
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

  const istNow = new Date(Date.now() + 5.5 * 3600 * 1000);
  const istHour = istNow.getUTCHours();
  const isMorning = istHour >= 5 && istHour < 12;
  const isEvening = istHour >= 20 || istHour < 5;
  const phaseLabel = hometown ? "Recovery" : isMorning ? "Morning Brief" : isEvening ? "Evening Wrap" : "Midday Pace";
  const expectedStepsNow = patternData?.steps7Avg
    ? Math.round(patternData.steps7Avg * Math.min(1, Math.max(0.15, (istHour - 7) / 14)))
    : null;
  const stepPaceDelta = expectedStepsNow != null ? steps - expectedStepsNow : null;

  const mentorHeadline = hometown
    ? "Recovery mode — no strict caps"
    : overBurn
    ? "Over burn — easy recovery move"
    : isMorning
    ? (sl ? `Slept ${fmtHoursMin(sl.duration_min)} · ${readyScore ?? "—"} readiness` : "Morning check-in ready")
    : isEvening
    ? (kcalIn > 0 && kcalBurn - kcalIn >= 700 ? "Streak locked for tonight ✓" : "Evening check — close your day")
    : steps >= stepsGoal
    ? "Steps hit — lock protein & deficit"
    : stepPaceDelta != null && stepPaceDelta >= 500
    ? `Ahead of pace (+${stepPaceDelta.toLocaleString()} steps)`
    : stepPaceDelta != null && stepPaceDelta <= -800
    ? `${Math.abs(stepPaceDelta).toLocaleString()} steps behind usual pace`
    : "Steady pace — keep moving";

  const mentorBody = hometown
    ? "Rest easy. Soft 10k walk optional, zone 0m ok, eat freely and stay hydrated (2.5 L goal)."
    : tone === "honest"
    ? isMorning
      ? `${data?.vitals?.hrv_ms ? `HRV ${data.vitals.hrv_ms} ms · ` : ""}${sl ? `${sl.efficiency_pct}% sleep eff · ` : ""}${stepsGoal.toLocaleString()} steps & ${protGoal}g protein ahead.`
      : isEvening
      ? `${Math.max(0, 700 - (kcalBurn - kcalIn)).toLocaleString()} kcal deficit gap · ${Math.max(0, protGoal - prot)}g protein & ${Math.max(0, Math.round(30 - fiberG))}g fiber left.`
      : `${Math.max(0, stepsGoal - steps).toLocaleString()} steps & ${Math.max(0, protGoal - prot)}g protein left today.`
    : `${data?.streak?.current || 0}-day streak alive! Solid momentum — stay consistent.`;

  return (
    <div className="space-y-3.5">
      {/* 1. Three Solid Rising-Fill 3D Icon Orbs */}
      <div className="flex items-start justify-around pt-1">
        {orbs.map((o) => {
          const rawPct = o.noCap ? 0 : Math.round((o.val / Math.max(1, o.max)) * 100);
          const fillPct = o.noCap
            ? (o.id === "zone" ? Math.min(60, Math.max(16, Math.round((o.val / 30) * 60))) : Math.min(65, Math.max(20, Math.round((o.val / 2500) * 65))))
            : Math.max(0, Math.min(100, rawPct));
          let c1 = "#2dd4bf", c2 = "#0f766e", glow = "rgba(13,148,136,0.34)", txtCol = "var(--teal)", halo = false;
          if (o.id === "zone") {
            // Keep Zone BLUE universally even after meeting goal
            c1 = "#38bdf8"; c2 = "#0369a1"; glow = "rgba(2,132,199,0.34)"; txtCol = "var(--cyan)";
          } else if (o.id === "kcal") {
            if (o.noCap) { c1 = "#fb923c"; c2 = "#c2410c"; glow = "rgba(234,88,12,0.28)"; txtCol = "var(--orange)"; halo = false; }
            else if (o.over) { c1 = "#fb7185"; c2 = "#be123c"; glow = "rgba(225,29,72,0.38)"; txtCol = "var(--rose)"; halo = true; }
            else if (rawPct >= 90) { c1 = "#fbbf24"; c2 = "#b45309"; glow = "rgba(217,119,6,0.34)"; txtCol = "var(--amber)"; }
            else { c1 = "#fb923c"; c2 = "#c2410c"; glow = "rgba(234,88,12,0.32)"; txtCol = "var(--orange)"; }
          } else if (!o.noCap && rawPct >= 100) {
            // Only Steps transitions to green when goal is met
            c1 = "#34d399"; c2 = "#047857"; glow = "rgba(5,150,105,0.38)"; txtCol = "var(--green)";
          }
          return (
            <button
              key={o.id}
              onClick={() => {
                if (onOpenMetric) {
                  onOpenMetric(o.id === "steps" ? "steps" : o.id === "zone" ? "zone_min" : "calories_in");
                } else {
                  onNavigate(o.route, o.id === "steps" ? "steps" : o.id === "zone" ? "zone" : "calories");
                }
              }}
              className="flex flex-col items-center gap-1.5 cursor-pointer bg-transparent border-0 p-0"
            >
              <div className={`orb-shell ${halo ? "over-halo" : ""}`} style={{ boxShadow: `0 10px 22px ${glow}, var(--well-shadow)` }}>
                <div className="icon-layer"><OrbIcon id={o.id} fill="var(--empty-icon)" /></div>
                <div className="orb-fill" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: `${fillPct}%`, background: `linear-gradient(180deg,${c1} 0%,${c2} 100%)` }}>
                  {fillPct > 3 && fillPct < 98 && (
                    <>
                      <svg className="orb-wave-back" viewBox="0 0 200 12" preserveAspectRatio="none" aria-hidden="true">
                        <path d="M0 6 Q 25 0, 50 6 T 100 6 T 150 6 T 200 6 V 12 H 0 Z" fill={c1} />
                      </svg>
                      <svg className="orb-wave" viewBox="0 0 200 12" preserveAspectRatio="none" aria-hidden="true">
                        <path d="M0 6 Q 25 11, 50 6 T 100 6 T 150 6 T 200 6 V 12 H 0 Z" fill={c1} />
                        <path d="M0 6 Q 25 11, 50 6 T 100 6 T 150 6 T 200 6" fill="none" stroke="rgba(255,255,255,0.52)" strokeWidth="1.4" />
                      </svg>
                    </>
                  )}
                  <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
                    <div className="icon-layer"><OrbIcon id={o.id} fill="#ffffff" /></div>
                  </div>
                </div>
                <div className="absolute inset-0 rounded-full orb-shine" />
                <div className="absolute inset-0 rounded-full orb-rim" />
              </div>
              <div className="text-center leading-tight">
                <div className="text-[16px] font-extrabold tabular">
                  {o.disp} <span className="text-[12px] font-bold" style={{ color: txtCol }}>{o.noCap ? "open" : `${rawPct}%`}</span>
                </div>
                <div className="text-[12px] font-medium text-[var(--muted)]">{o.label} · {o.sub}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* 2. Solid Teal Mentor Check — omni-clickable to /coach */}
      <div
        onClick={() => onNavigate("/coach")}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onNavigate("/coach"); }}
        className="rounded-3xl px-4 py-3 text-white space-y-1 shadow-md cursor-pointer"
        style={{ background: "linear-gradient(135deg,#0d9488 0%,#0f766e 100%)", boxShadow: "0 8px 20px rgba(13,148,136,0.24), inset 0 1px 0 rgba(255,255,255,0.24)" }}
      >
        <div className="flex items-center justify-between text-[12.5px]">
          <span className="flex items-center gap-1.5 font-bold uppercase tracking-wider opacity-95">
            <span>✦</span><span>{phaseLabel}</span><span className="opacity-75">›</span>
          </span>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setTone((t) => (t === "honest" ? "motivate" : "honest")); }}
            className="px-2.5 py-0.5 rounded-full font-semibold cursor-pointer border-0 text-white text-[12.5px]"
            style={{ background: "rgba(255,255,255,0.18)" }}
          >
            {tone === "honest" ? "Honest" : "Motivate"} ⇄
          </button>
        </div>
        <div className="text-[16px] font-bold tracking-tight leading-snug">{mentorHeadline}</div>
        <p className="text-[12.5px] leading-snug opacity-92">{mentorBody}</p>
      </div>

      {/* 2B. Elevated Readiness & Metabolic Circle Previews */}
      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={() => onOpenMetric ? onOpenMetric("readiness") : onNavigate("/activity", "readiness")}
          className="fh-card rounded-3xl p-3.5 flex flex-col gap-2.5 text-left cursor-pointer"
          style={{
            background: "linear-gradient(145deg, rgba(139,92,246,0.16) 0%, var(--surface) 64%)",
            borderColor: "rgba(139,92,246,0.34)"
          }}
        >
          <div className="flex items-center justify-between w-full">
            <span className="text-[12.5px] font-bold tracking-tight" style={{ color: "#a78bfa" }}>Readiness</span>
            <span className="text-[12px] text-[var(--muted)] font-semibold">›</span>
          </div>
          <div className="flex items-center gap-2.5">
            <div className="relative flex items-center justify-center shrink-0">
              <MiniRing val={readyScore ?? 0} c1="#a78bfa" c2="#f472b6" gid="hb-ready" />
              <span className="absolute text-[14px] font-black tabular" style={{ color: "#a78bfa" }}>{readyScore ?? "—"}</span>
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-bold leading-tight">{data?.readiness ? readyLabel : "Open view"}</div>
              <div className="text-[11.5px] text-[var(--muted)] tabular mt-0.5 truncate">
                {data?.vitals?.hrv_ms != null ? `HRV ${data.vitals.hrv_ms} ms` : (sl ? `${sl.efficiency_pct}% eff` : "No vitals")}
              </div>
              <div className="text-[11.5px] text-[var(--muted)] tabular truncate">
                {data?.vitals?.rhr_bpm != null ? `RHR ${data.vitals.rhr_bpm} bpm` : (data?.readiness ? `${data.readiness.data_coverage_pct}% cov` : "—")}
              </div>
            </div>
          </div>
        </button>

        <button
          onClick={() => onNavigate("/diet", "metabolic")}
          className="fh-card rounded-3xl p-3.5 flex flex-col gap-2.5 text-left cursor-pointer"
          style={{
            background: "linear-gradient(145deg, rgba(245,158,11,0.16) 0%, var(--surface) 64%)",
            borderColor: "rgba(245,158,11,0.34)"
          }}
        >
          <div className="flex items-center justify-between w-full">
            <span className="text-[12.5px] font-bold tracking-tight" style={{ color: "#f59e0b" }}>Metabolic</span>
            <span className="text-[12px] text-[var(--muted)] font-semibold">›</span>
          </div>
          <div className="flex items-center gap-2.5">
            <div className="relative flex items-center justify-center shrink-0">
              <MiniRing val={metScore} c1="#fbbf24" c2="#f97316" gid="hb-met" />
              <span className="absolute text-[14px] font-black tabular" style={{ color: "#f59e0b" }}>{metScore}</span>
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-bold leading-tight">{metScore >= 75 ? "Strong" : metScore >= 50 ? "Steady" : "Building"}</div>
              <div className="text-[11.5px] text-[var(--muted)] tabular mt-0.5 truncate">
                {Math.round(fiberG)}g fiber
              </div>
              <div className="text-[11.5px] text-[var(--muted)] tabular truncate">
                {hometown ? "No deficit cap" : (net <= 0 ? `−${Math.abs(net).toLocaleString()} kcal` : `+${net.toLocaleString()} kcal`)}
              </div>
            </div>
          </div>
        </button>
      </div>

      {/* 3. Side-by-Side Cut/Balance Meter & Sip Tracker */}
      <div className="grid grid-cols-2 gap-3">
        <button onClick={() => onOpenMetric ? onOpenMetric("calories_in") : onNavigate("/diet", "calories")} className="fh-card rounded-3xl p-3.5 flex flex-col justify-between gap-2 min-h-[212px] text-left cursor-pointer">
          <div className="flex items-center justify-between text-[12px] w-full">
            <span className="font-bold">{hometown ? "Balance" : "Cut Meter"}</span>
            <span className="text-[12px] font-semibold text-[var(--muted)]">{hometown ? "open ›" : "tgt −700 ›"}</span>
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
                stroke={hometown ? "url(#cutGrad)" : (net <= 0 ? "url(#cutGrad)" : "var(--rose)")}
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={`${(hometown ? arcLen * cutFrac : (net <= 0 ? arcLen * cutFrac : arcLen)).toFixed(1)} ${arcLen.toFixed(1)}`}
              />
            </svg>
            <div className="absolute bottom-0 text-center leading-none">
              <div className="text-[19px] font-extrabold tabular" style={{ color: hometown ? "var(--teal)" : (net <= 0 ? "var(--green)" : "var(--rose)") }}>
                {net <= 0 ? `−${Math.abs(net).toLocaleString()}` : `+${net.toLocaleString()}`}
              </div>
              <div className="text-[12px] text-[var(--muted)] mt-0.5">{hometown ? "no deficit cap" : (net <= 0 ? "kcal deficit" : "kcal surplus")}</div>
            </div>
          </div>
          <div className="flex justify-between text-[12.5px] tabular pt-1.5 border-t w-full" style={{ borderColor: "var(--border)" }}>
            <span><span className="text-[var(--muted)]">In</span> <strong style={{ color: "var(--orange)" }}>{kcalIn.toLocaleString()}</strong></span>
            <span><span className="text-[var(--muted)]">Out</span> <strong style={{ color: "var(--teal)" }}>{kcalBurn.toLocaleString()}</strong></span>
          </div>
          <div className="text-[12.5px] font-semibold flex justify-between w-full">
            <span style={{ color: "var(--teal)" }}>Protein</span>
            <span className="tabular text-[var(--muted)]">{hometown ? `${prot}g · no min` : `${prot} / ${protGoal}g`}</span>
          </div>
        </button>

        <div
          onClick={() => onOpenMetric ? onOpenMetric("water") : onNavigate("/diet", "hydration")}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onOpenMetric ? onOpenMetric("water") : onNavigate("/diet", "hydration"); }}
          className="fh-card rounded-3xl p-3.5 flex flex-col justify-between gap-2 min-h-[212px] cursor-pointer"
        >
          <div className="flex items-center justify-between text-[12px] w-full">
            <span className="font-bold" style={{ color: "var(--sky)" }}>Sip Tracker ›</span>
            <span className="text-[12.5px] font-bold tabular text-[var(--muted)]">{filledGlasses}/{totalGlasses}</span>
          </div>
          <div className="flex items-baseline justify-between">
            <div className="text-[22px] font-extrabold tabular leading-none">
              {(waterMl / 1000).toFixed(2)}<span className="text-[12px] font-semibold text-[var(--muted)]"> L</span>
            </div>
            <span className="text-[11.5px] font-bold" style={{ color: "var(--sky)" }}>{wPct}%</span>
          </div>
          <div className="grid grid-cols-7 gap-1 py-0.5">
            {Array.from({ length: totalGlasses }, (_, i) => (
              <div key={i} className="h-5 rounded-md" style={{ background: i < filledGlasses ? "linear-gradient(180deg,#38bdf8,#0284c7)" : "var(--surface-2)" }} />
            ))}
          </div>
          <div className="space-y-1.5" onClick={(e) => e.stopPropagation()}>
            <div className="text-[12.5px] text-[var(--muted)] tabular text-center">
              {Math.max(0, totalGlasses - filledGlasses)} glasses left
            </div>
            <div className="grid grid-cols-3 gap-1 text-[12.5px] font-bold" style={{ color: "var(--sky)" }}>
              {[250, 500, 1000].map((ml) => (
                <button key={ml} type="button" disabled={loggingWater} onClick={() => addWater(ml)} className="py-1.5 rounded-xl fh-soft cursor-pointer border-0 disabled:opacity-50">
                  {ml === 1000 ? "+1 L" : `+${ml}`}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 4. Compact Sleep Card — omni-clickable to /sleep, swipe left/right or ‹ › */}
      <div
        onClick={() => onOpenMetric ? onOpenMetric("sleep") : onNavigate("/sleep")}
        onTouchStart={(e) => { sleepSwipeStartRef.current = e.touches[0].clientX; }}
        onTouchEnd={(e) => {
          if (sleepSwipeStartRef.current == null) return;
          const dx = e.changedTouches[0].clientX - sleepSwipeStartRef.current;
          sleepSwipeStartRef.current = null;
          if (dx > 50) setSleepOffset((v) => Math.max(0, Math.min(Math.max(0, sleepHistory.length - 1), v + 1)));
          else if (dx < -50) setSleepOffset((v) => Math.max(0, v - 1));
        }}
        className="fh-card rounded-3xl p-4 space-y-2.5 cursor-pointer"
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onNavigate("/sleep"); }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2 min-w-0">
            <div className="text-[22px] font-extrabold tabular tracking-tight leading-none">{sl ? fmtHoursMin(sl.duration_min) : "—"}</div>
            {sl && <div className="text-[12px] font-bold tabular whitespace-nowrap" style={{ color: "var(--green)" }}>{sl.efficiency_pct}% eff</div>}
          </div>
          <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setSleepOffset((d) => Math.min(Math.max(0, sleepHistory.length - 1), d + 1))}
              className="w-6 h-6 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[13px] leading-none"
              aria-label="Previous night"
            >
              ‹
            </button>
            <button
              type="button"
              onClick={() => setSleepOffset((d) => Math.max(0, d - 1))}
              disabled={sleepOffset === 0}
              className="w-6 h-6 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0 text-[13px] leading-none disabled:opacity-30"
              aria-label="Next night"
            >
              ›
            </button>
            <div className="flex gap-0.5 p-0.5 rounded-full fh-soft text-[12.5px] font-bold shrink-0">
              {(["D", "W", "M", "3M", "Y"] as const).map((r) => (
                <button
                  key={r}
                  type="button"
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
          <SleepHypnogram sleep={sl} compact showStagesToggle defaultStagesOpen={false} />
        ) : (
          <div className="text-[13px] text-[var(--muted)] py-2">No sleep data logged.</div>
        )}
      </div>

      {/* 5. Dynamic 5-Day Workout Card + Real Guide Modal */}
      <div className="fh-card rounded-3xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <span className="inline-block text-[12px] font-bold px-2 py-0.5 rounded-full mb-1" style={{ background: "var(--teal-soft)", color: "var(--teal)" }}>
              Day {activePlan.dayNum} of 5
            </span>
            <h2 className="text-base font-extrabold leading-tight">Day {activePlan.dayNum}: {activePlan.name}</h2>
            <div className="text-[12.5px] text-[var(--muted)] mt-0.5">{activePlan.focus} · ~{activePlan.estMin} min</div>
          </div>
          <button onClick={() => onNavigate("/plan")} className="px-3 py-1.5 rounded-full fh-soft text-[12.5px] font-bold cursor-pointer border-0 shrink-0">
            Plan ›
          </button>
        </div>
        <div className="grid grid-cols-5 gap-1.5 text-[12px] font-bold text-center">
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
          <button onClick={() => onNavigate("/activity")} className="flex-1 py-2.5 rounded-full text-[13px] font-bold cursor-pointer border-0" style={{ background: "var(--teal)", color: "#041514" }}>
            Open Activity ›
          </button>
          <button onClick={() => openGuide(activePlan.dayNum)} className="px-3.5 py-2.5 rounded-full fh-soft text-[13px] font-bold cursor-pointer border-0">
            Guide
          </button>
        </div>
      </div>

      {/* 6. Today's Log (Smooth Accordion) */}
      <div className="fh-card rounded-3xl p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-bold">Today&apos;s Log</span>
            <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full fh-soft text-[var(--muted)] tabular">{logItems.length} items</span>
          </div>
          <button onClick={() => setTlExpanded((v) => !v)} className="text-[12.5px] font-bold cursor-pointer bg-transparent border-0" style={{ color: "var(--teal)" }}>
            {tlExpanded ? "Collapse ▴" : "Expand ▾"}
          </button>
        </div>
        {!tlExpanded && (
          <div className="fh-soft rounded-2xl px-3 py-2 flex items-center justify-between text-[13px]">
            <span className="truncate">{logItems[0] ? `${logItems[0].icon} ${logItems[0].title}` : "No entries logged yet"}</span>
            <span className="text-[12px] text-[var(--muted)] shrink-0 ml-2">{logItems[0]?.meta || ""}</span>
          </div>
        )}
        <div className={`acc-wrap ${tlExpanded ? "open" : ""}`}>
          <div className="acc-inner">
            <div className="space-y-1.5 pt-1">
              {logItems.length === 0 ? (
                <div className="text-[13px] text-[var(--muted)] py-2 text-center">No entries for {selectedDate}.</div>
              ) : (
                logItems.map((it) => (
                  <div key={it.id} className="fh-soft rounded-2xl px-3 py-2 flex items-center justify-between text-[13px]">
                    <span className="truncate">{it.icon} <strong>{it.title}</strong></span>
                    <span className="text-[12px] text-[var(--muted)] tabular ml-2 shrink-0">{it.meta}</span>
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
              <div className="text-[13px] font-bold">Day {activePlan.dayNum}: {activePlan.name} — Visual Guide</div>
              <div className="text-[12px] opacity-75">Tap image to toggle zoom</div>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => setGuideZoom((z) => !z)} className="px-3 py-1 rounded-full text-[12.5px] font-bold cursor-pointer border-0 text-white" style={{ background: "rgba(255,255,255,0.16)" }}>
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
