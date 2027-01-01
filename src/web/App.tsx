import React, { useEffect, useRef, useState } from "react";
import { Activity, Home, Moon, MoonStar, RefreshCw, ShieldCheck, Sparkles, Sun, Utensils } from "lucide-react";
import { apiFetch } from "./lib/api";
import TodayPage from "./pages/Today";
import SleepPage from "./pages/Sleep";
import ActivityPage from "./pages/Activity";
import DietPage from "./pages/Diet";
import VitalsPage from "./pages/Vitals";
import CoachPage from "./pages/Coach";
import PlanPage from "./pages/Plan";
import HeartRateZoneGraph from "./components/HeartRateZoneGraph";
import MetricDetailView, { type MetricKey } from "./components/MetricDetailView";

export type Route = "/" | "/activity" | "/diet" | "/sleep" | "/vitals" | "/coach" | "/plan";

const ROUTE_TITLES: Record<Route, string> = {
  "/": "Today",
  "/activity": "Activity",
  "/diet": "Diet",
  "/sleep": "Sleep",
  "/vitals": "Vitals",
  "/coach": "Coach",
  "/plan": "Plan"
};

function normalizeRoute(p: string): Route {
  if (p === "/activity" || p === "/diet" || p === "/sleep" || p === "/vitals" || p === "/coach" || p === "/plan") return p;
  return "/";
}

function nowISTHeader(): string {
  return new Date().toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).replace(",", " ·");
}

interface VitalRow {
  date: string;
  rhr_bpm: number | null;
  hrv_ms: number | null;
  spo2_pct: number | null;
  resp_rate: number | null;
  skin_temp_delta: number | null;
}

export default function App() {
  const [route, setRoute] = useState<Route>(() => normalizeRoute(window.location.pathname));
  const [auth, setAuth] = useState<{
    loading: boolean;
    authenticated: boolean;
    email: string | null;
    secretsConfigured: boolean;
  }>({ loading: true, authenticated: false, email: null, secretsConfigured: false });

  const [dark, setDark] = useState<boolean>(() => localStorage.getItem("fh_theme") !== "light");
  const [hometown, setHometown] = useState<boolean>(() => localStorage.getItem("fh_hometown") === "1");
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [routeTick, setRouteTick] = useState(0);

  // V Profile popover state (shrinks & minimizes into V badge)
  const [vOpen, setVOpen] = useState(false);
  const [detailStack, setDetailStack] = useState<MetricKey[]>([]);
  const detailMetric = detailStack[detailStack.length - 1] ?? null;
  const [vSel, setVSel] = useState<"hrv" | "rhr" | "spo2" | "temp" | "resp">("hrv");
  const [vitalsList, setVitalsList] = useState<VitalRow[]>([]);
  const [latestWeight, setLatestWeight] = useState<number | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [hrData, setHrData] = useState<{
    date: string;
    samples: Array<{ ts: string; bpm: number }>;
    min: number;
    max: number;
    avg: number;
    zones: { below: number; fatBurn: number; cardio: number; peak: number };
  } | null>(null);
  const vOpenYRef = useRef(0);
  const vOpenedAtRef = useRef(0);

  // Direction-locked floating bottom nav + iOS slim sticky header + pull-to-refresh
  const [navHidden, setNavHidden] = useState(false);
  const [coachTyping, setCoachTyping] = useState(false);
  const [slimHeader, setSlimHeader] = useState(false);
  const [showExactSync, setShowExactSync] = useState(false);
  const [pullPx, setPullPx] = useState(0);
  const pullStartYRef = useRef<number | null>(null);
  const navLastYRef = useRef(0);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2400);
  };

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.classList.toggle("light", !dark);
    localStorage.setItem("fh_theme", dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    localStorage.setItem("fh_hometown", hometown ? "1" : "0");
  }, [hometown]);

  useEffect(() => {
    const onPop = () => setRoute(normalizeRoute(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    apiFetch<{ authenticated: boolean; email: string | null; secretsConfigured: boolean }>("/api/me")
      .then((res) => setAuth({ loading: false, ...res }))
      .catch(() => setAuth({ loading: false, authenticated: false, email: null, secretsConfigured: false }));
  }, []);

  useEffect(() => {
    if (!auth.authenticated) return;
    apiFetch<{ vitals: VitalRow[]; body: Array<{ weight_kg: number | null }> }>("/api/vitals?days=14")
      .then((res) => {
        setVitalsList(res.vitals || []);
        const w = (res.body || []).find((b) => b.weight_kg != null)?.weight_kg ?? null;
        setLatestWeight(w);
      })
      .catch(() => {});
    apiFetch<{
      date: string;
      samples: Array<{ ts: string; bpm: number }>;
      min: number;
      max: number;
      avg: number;
      zones: { below: number; fatBurn: number; cardio: number; peak: number };
    }>("/api/heart-rate")
      .then(setHrData)
      .catch(() => {});
    apiFetch<{ runs: Array<{ finished_at: string; status: string }> }>("/api/sync/runs")
      .then((res) => {
        const lastOk = (res.runs || []).find((r) => r.status === "ok" || r.status === "partial");
        if (lastOk?.finished_at) setLastSyncedAt(lastOk.finished_at);
      })
      .catch(() => {});
  }, [auth.authenticated, refreshTick]);

  // Native sheet behavior: lock body scroll, handle Escape, and close on browser/hardware Back
  useEffect(() => {
    if (!vOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeVProfile();
    };
    const onPop = () => {
      setVOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("popstate", onPop);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("popstate", onPop);
    };
  }, [vOpen]);

  // Direction-locked floating nav + iOS slim header on scroll
  useEffect(() => {
    let raf = false;
    const onScroll = () => {
      if (raf) return;
      raf = true;
      requestAnimationFrame(() => {
        raf = false;
        const y = Math.max(0, window.scrollY);
        setSlimHeader(y > 56);
        const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        const dy = y - navLastYRef.current;
        const atBottom = maxY > 40 && y >= maxY - 36;
        if (y < 40 || atBottom) {
          setNavHidden(false);
          navLastYRef.current = y;
          return;
        }
        if (dy > 14) { setNavHidden(true); navLastYRef.current = y; }
        else if (dy < -8) { setNavHidden(false); navLastYRef.current = y; }
        else if (Math.abs(dy) > 10) { navLastYRef.current = y; }
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const navigate = (next: Route, sectionId?: string) => {
    if (vOpen) setVOpen(false);
    const url = sectionId ? `${next}#${sectionId}` : next;
    if (next === route && !sectionId) {
      setRouteTick((t) => t + 1);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    window.history.pushState({}, "", url);
    setRoute(next);
    setRouteTick((t) => t + 1);
    if (sectionId) {
      window.setTimeout(() => {
        const el = document.getElementById(sectionId);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.classList.add("ring-2", "ring-[var(--teal)]");
          window.setTimeout(() => el.classList.remove("ring-2", "ring-[var(--teal)]"), 1200);
        }
      }, 120);
    } else {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  };

  const openVProfile = (sub: "hrv" | "rhr" | "spo2" | "temp" | "resp" = "hrv") => {
    setVSel(sub);
    vOpenYRef.current = Math.max(0, window.scrollY);
    vOpenedAtRef.current = Date.now();
    if (!vOpen) {
      window.history.pushState({ ...(window.history.state || {}), fhVSheet: true }, "");
      setVOpen(true);
    }
  };

  const closeVProfile = () => {
    if (!vOpen) return;
    setVOpen(false);
    if (window.history.state?.fhVSheet) {
      window.history.back();
    }
  };

  const toggleVProfile = () => {
    if (vOpen) closeVProfile();
    else openVProfile("hrv");
  };

  useEffect(() => {
    if (!detailMetric) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMetricDetail();
    };
    const onPop = () => {
      setDetailStack((prev) => prev.slice(0, -1));
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("popstate", onPop);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("popstate", onPop);
    };
  }, [detailMetric]);

  const openMetricDetail = (key: MetricKey) => {
    if (vOpen) setVOpen(false);
    setDetailStack((prev) => {
      if (prev[prev.length - 1] === key) return prev;
      window.history.pushState({ ...(window.history.state || {}), fhMetric: key }, "");
      return [...prev, key];
    });
  };

  const closeMetricDetail = () => {
    if (detailStack.length === 0) return;
    if (window.history.state?.fhMetric) {
      window.history.back();
    } else {
      setDetailStack((prev) => prev.slice(0, -1));
    }
  };

  const triggerSync = async (triggerType: "manual" | "open" = "manual") => {
    if (syncing) return;
    setSyncing(true);
    try {
      const lookbackDays = 2;
      const res = await apiFetch<{ status: string; rowsUpserted: number; errors: string[] }>("/api/sync/run", {
        method: "POST",
        body: JSON.stringify({ triggerType, lookbackDays })
      });
      setRefreshTick((t) => t + 1);
      if (triggerType === "manual") {
        showToast(res.errors.length > 0 ? `Synced ${res.rowsUpserted} rows (${res.errors.length} warn)` : `Synced live (${res.rowsUpserted} rows) ✓`);
      }
    } catch (e) {
      if (triggerType === "manual") {
        const raw = e instanceof Error ? e.message : "Error";
        const isHtmlBlock = raw.includes("<html") || raw.includes("ns-template-wrap") || (raw.includes("403") && raw.includes("<"));
        showToast(isHtmlBlock ? "Sync blocked by network/proxy (403) — 5m auto-sync still runs" : `Sync failed: ${raw.slice(0, 80)}`);
      }
    } finally {
      setSyncing(false);
    }
  };

  // Instant focus/resume auto-refresh (Android Recent Apps & tab reopen)
  // 1. Immediately bumps refreshTick (<50ms D1 read) so latest cron data shows instantly.
  // 2. If last sync is >3 min old, quietly triggers a fast 2-day hot sync in the background.
  const lastFocusRefreshRef = useRef(0);
  useEffect(() => {
    if (!auth.authenticated) return;
    const onResume = () => {
      if (document.visibilityState && document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 1500) return;
      lastFocusRefreshRef.current = now;
      setRefreshTick((t) => t + 1);
      const ageMs = lastSyncedAt ? now - Date.parse(lastSyncedAt) : Infinity;
      if (ageMs > 3 * 60_000 && !syncing) {
        void triggerSync("open");
      }
    };
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("focus", onResume);
    return () => {
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("focus", onResume);
    };
  }, [auth.authenticated, lastSyncedAt, syncing]);

  if (auth.loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--page-bg)] text-[var(--muted)] text-sm">
        Loading Fitness Hub…
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--page-bg)]">
        <div className="w-full max-w-md rounded-3xl fh-card p-6 space-y-5 text-center">
          <img src="/icon.svg" alt="Fitness Hub" className="w-16 h-16 mx-auto" />
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight">Fitness Hub</h1>
            <p className="text-sm text-[var(--muted)] leading-relaxed">
              Personal Health OS powered by <strong>Google Health API v4</strong>, <strong>Cloudflare D1</strong>, and AI Coach.
            </p>
          </div>
          {!auth.secretsConfigured && (
            <div className="rounded-2xl p-3.5 fh-soft text-left text-xs space-y-1.5">
              <div className="font-bold text-[var(--amber)] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" /> First-Time Setup Needed
              </div>
              <p className="text-[var(--muted)] leading-relaxed">
                Add <code>GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_SECRET</code>, and <code>ALLOWED_EMAILS</code> in Cloudflare Worker Settings.
              </p>
            </div>
          )}
          <a
            href="/auth/login"
            className="block w-full py-3 px-4 rounded-full font-bold text-sm bg-[var(--teal)] text-[#041514] hover:opacity-90 transition"
          >
            Connect with Google Health
          </a>
          <div className="flex items-center justify-between text-xs text-[var(--muted)] pt-1">
            <span>Single-user locked · $0/mo</span>
            <button onClick={() => setDark((v) => !v)} className="underline cursor-pointer bg-transparent border-0 text-[var(--muted)]">
              {dark ? "Light mode" : "Dark mode"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Build V popover metrics from live D1 vitals
  const latestV = vitalsList[vitalsList.length - 1];
  const ptsFor = (fn: (r: VitalRow) => number | null) =>
    vitalsList.slice(-7).map(fn).filter((x): x is number => x != null);

  const vitalMap = {
    hrv: {
      name: "HRV (RMSSD)",
      val: latestV?.hrv_ms != null ? `${latestV.hrv_ms} ms` : "—",
      range: "38–54 ms",
      ok: latestV?.hrv_ms == null || (latestV.hrv_ms >= 35 && latestV.hrv_ms <= 60),
      c: "var(--teal)",
      note: "Overnight main-sleep median",
      pts: ptsFor((r) => r.hrv_ms)
    },
    rhr: {
      name: "Resting HR",
      val: latestV?.rhr_bpm != null ? `${latestV.rhr_bpm} bpm` : "—",
      range: "70–76 bpm",
      ok: latestV?.rhr_bpm == null || (latestV.rhr_bpm >= 55 && latestV.rhr_bpm <= 80),
      c: "var(--cyan)",
      note: "Daily resting heart rate",
      pts: ptsFor((r) => r.rhr_bpm)
    },
    spo2: {
      name: "SpO2",
      val: latestV?.spo2_pct != null ? `${latestV.spo2_pct}%` : "—",
      range: "95–99%",
      ok: latestV?.spo2_pct == null || latestV.spo2_pct >= 94,
      c: "var(--green)",
      note: "Overnight blood oxygen avg",
      pts: ptsFor((r) => r.spo2_pct)
    },
    temp: {
      name: "Skin Temp Δ",
      val: latestV?.skin_temp_delta != null ? `${latestV.skin_temp_delta > 0 ? "+" : ""}${latestV.skin_temp_delta}°C` : "—",
      range: "−0.4 to +0.4°C",
      ok: latestV?.skin_temp_delta == null || Math.abs(latestV.skin_temp_delta) <= 0.6,
      c: "var(--amber)",
      note: "Delta vs baseline (nightly − base)",
      pts: ptsFor((r) => r.skin_temp_delta)
    },
    resp: {
      name: "Breathing",
      val: latestV?.resp_rate != null ? `${latestV.resp_rate} brpm` : "—",
      range: "16–21 brpm",
      ok: latestV?.resp_rate == null || (latestV.resp_rate >= 12 && latestV.resp_rate <= 21),
      c: "var(--rose)",
      note: "Overnight respiratory rate",
      pts: ptsFor((r) => r.resp_rate)
    }
  };
  const outOfRangeCount = Object.values(vitalMap).filter((v) => !v.ok).length;
  const activeVital = vitalMap[vSel];

  const syncAgeMin = lastSyncedAt ? Math.max(0, Math.round((Date.now() - Date.parse(lastSyncedAt)) / 60_000)) : null;
  const syncAgeLabel =
    syncAgeMin == null ? "Not synced" : syncAgeMin < 1 ? "Just now" : syncAgeMin < 60 ? `${syncAgeMin}m ago` : `${Math.round(syncAgeMin / 60)}h ago`;
  const exactSyncLabel = lastSyncedAt
    ? `${new Date(lastSyncedAt).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit"
      })} IST`
    : `${nowISTHeader()} IST`;
  const dotColor = syncAgeMin == null || syncAgeMin > 90 ? "var(--amber)" : "var(--green)";

  const onPullStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (window.scrollY <= 0 && !syncing && !vOpen) {
      pullStartYRef.current = e.touches[0].clientY;
    } else {
      pullStartYRef.current = null;
    }
  };
  const onPullMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (pullStartYRef.current == null || window.scrollY > 0) return;
    const dy = e.touches[0].clientY - pullStartYRef.current;
    if (dy > 0) {
      setPullPx(Math.min(72, dy * 0.55));
    }
  };
  const onPullEnd = () => {
    if (pullPx >= 52 && !syncing) {
      triggerSync("manual");
    }
    pullStartYRef.current = null;
    setPullPx(0);
  };

  return (
    <div
      className="max-w-md mx-auto min-h-screen shell sm:border-x flex flex-col"
      onTouchStart={onPullStart}
      onTouchMove={onPullMove}
      onTouchEnd={onPullEnd}
    >
      {/* Pull-to-refresh elastic pill */}
      {(pullPx > 8 || syncing) && (
        <div
          className="fixed top-2 left-1/2 -translate-x-1/2 z-40 px-3 py-1.5 rounded-full fh-card inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--teal)] pointer-events-none"
          style={{
            transform: `translate3d(-50%, ${syncing ? 8 : Math.min(28, pullPx * 0.4)}px, 0)`,
            opacity: syncing ? 1 : Math.min(1, pullPx / 44)
          }}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
          <span>{syncing ? "Syncing…" : pullPx >= 52 ? "Release to sync" : "Pull to sync"}</span>
        </div>
      )}

      {/* iOS Large-Title -> Slim Sticky Header on Scroll */}
      <div className={`fh-slim-header px-4 h-12 flex items-center justify-between gap-2 ${slimHeader ? "show" : ""}`}>
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[16px] font-bold tracking-tight truncate">{ROUTE_TITLES[route]}</span>
          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: dotColor }} />
          <span className="text-[12px] text-[var(--muted)] tabular shrink-0">{syncAgeLabel}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => triggerSync("manual")}
            disabled={syncing}
            className="w-8 h-8 rounded-full fh-soft inline-flex items-center justify-center cursor-pointer border-0"
            aria-label="Sync"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? "animate-spin text-[var(--teal)]" : "text-[var(--muted)]"}`} />
          </button>
          <button
            onClick={toggleVProfile}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[13px] font-bold cursor-pointer border-0 relative"
            style={{ background: "var(--teal)", color: dark ? "#041514" : "#ffffff" }}
            aria-label="Vitals Profile"
          >
            V
          </button>
        </div>
      </div>

      {/* Large Title Header */}
      <header className="px-4 pt-5 pb-3 flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => setShowExactSync((v) => !v)}
            className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--muted)] leading-none mb-1.5 bg-transparent border-0 p-0 cursor-pointer max-w-full"
            title="Tap for exact IST sync time"
          >
            <span className="w-2 h-2 rounded-full shrink-0" style={{ background: dotColor }} />
            <span className="truncate tabular">{showExactSync ? exactSyncLabel : syncAgeLabel}</span>
          </button>
          <h1 className="text-[30px] font-extrabold tracking-tight leading-none">{ROUTE_TITLES[route]}</h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => triggerSync("manual")}
            disabled={syncing}
            className="w-10 h-10 rounded-full fh-card inline-flex items-center justify-center cursor-pointer disabled:opacity-60"
            title="Sync Google Health"
            aria-label="Sync"
          >
            <RefreshCw className={`w-5 h-5 ${syncing ? "animate-spin text-[var(--teal)]" : "text-[var(--muted)]"}`} />
          </button>
          <button
            onClick={() => setDark((v) => !v)}
            className="w-10 h-10 rounded-full fh-card inline-flex items-center justify-center cursor-pointer text-[var(--muted)]"
            title="Toggle Dark/Light"
            aria-label="Theme"
          >
            {dark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>
          <button
            onClick={() => {
              setHometown((v) => {
                const next = !v;
                showToast(next ? "Hometown recovery mode ON — caps relaxed" : "Standard cut mode ON");
                return next;
              });
            }}
            className="w-10 h-10 rounded-full inline-flex items-center justify-center leading-none shrink-0 cursor-pointer border"
            style={{
              background: hometown ? "var(--teal-soft)" : "var(--surface)",
              borderColor: hometown ? "var(--teal)" : "var(--border)",
              color: hometown ? "var(--teal)" : "var(--muted)"
            }}
            title="Hometown Recovery Mode"
            aria-label="Hometown Recovery Mode"
            aria-pressed={hometown}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" />
              <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" />
            </svg>
          </button>
          <button
            onClick={toggleVProfile}
            className="w-10 h-10 rounded-full inline-flex items-center justify-center text-[15px] font-bold leading-none shrink-0 cursor-pointer border-0 relative"
            style={{ background: "var(--teal)", color: dark ? "#041514" : "#ffffff" }}
            title="Profile & Vitals"
          >
            V
            {outOfRangeCount > 0 && (
              <span
                className="w-3 h-3 rounded-full absolute -top-0.5 -right-0.5 border-2"
                style={{ background: "var(--rose)", borderColor: "var(--bg)" }}
              />
            )}
          </button>
        </div>
      </header>

      {/* Native Modal Bottom Sheet for V Profile & Vitals */}
      <div
        className={`fh-v-backdrop ${vOpen ? "" : "v-closed"}`}
        onClick={closeVProfile}
        aria-hidden={!vOpen}
      >
        <div
          className="fh-v-sheet space-y-3.5"
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label="V Profile Vitals and Body"
        >
          {/* Sheet Drag Handle */}
          <div className="flex justify-center pt-1 pb-0.5">
            <div className="w-10 h-1 rounded-full" style={{ background: "var(--border)" }} />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <div className="font-bold text-[17px] tracking-tight">Vitals &amp; Body</div>
              <div className="text-[12.5px] font-semibold" style={{ color: outOfRangeCount > 0 ? "var(--rose)" : "var(--teal)" }}>
                {outOfRangeCount > 0 ? `${outOfRangeCount} of 5 out of range` : "All 5 vitals in range ✓"}
              </div>
            </div>
            <button
              onClick={closeVProfile}
              className="px-3.5 py-1.5 rounded-full fh-soft text-[13px] text-[var(--muted)] font-semibold cursor-pointer border-0"
            >
              Done
            </button>
          </div>
          <div className="grid grid-cols-5 gap-1.5 text-center text-[12px]">
            {(Object.entries(vitalMap) as Array<[keyof typeof vitalMap, typeof activeVital]>).map(([k, item]) => (
              <button
                key={k}
                onClick={() => setVSel(k)}
                className="p-2 rounded-2xl cursor-pointer border"
                style={{
                  background: vSel === k ? "var(--teal-tint)" : "var(--surface-2)",
                  borderColor: vSel === k ? item.c : "transparent"
                }}
              >
                <div className="text-[11px] font-semibold text-[var(--muted)] truncate">{k.toUpperCase()}</div>
                <strong className="tabular text-[13px]" style={{ color: item.ok ? item.c : "var(--rose)" }}>
                  {item.val.split(" ")[0]}
                </strong>
              </button>
            ))}
          </div>
          <div className="fh-soft rounded-2xl p-3.5 space-y-2 text-[13px]">
            <div className="flex items-center justify-between gap-2">
              <strong>{activeVital.name}</strong>
              <div className="flex items-center gap-1.5">
                {(vSel === "hrv" || vSel === "rhr") && (
                  <button
                    type="button"
                    onClick={() => openMetricDetail(vSel)}
                    className="text-[11.5px] font-bold px-2.5 py-0.5 rounded-full border-0 cursor-pointer"
                    style={{ background: "var(--surface)", color: activeVital.c }}
                  >
                    Full view ›
                  </button>
                )}
                <span
                  className="text-[12px] font-bold px-2.5 py-0.5 rounded-full"
                  style={{
                    background: activeVital.ok ? "var(--teal-soft)" : "rgba(225,29,72,0.14)",
                    color: activeVital.ok ? "var(--teal)" : "var(--rose)"
                  }}
                >
                  {activeVital.ok ? "In range" : "Out of range"}
                </span>
              </div>
            </div>
            <div className="flex items-baseline justify-between tabular">
              <strong className="text-xl" style={{ color: activeVital.c }}>{activeVital.val}</strong>
              <span className="text-[12px] text-[var(--muted)]">range: {activeVital.range}</span>
            </div>
            {activeVital.pts.length > 0 && (
              <div className="flex items-end gap-1.5 h-11 pt-1">
                {activeVital.pts.map((p, i) => {
                  const mn = Math.min(...activeVital.pts);
                  const mx = Math.max(...activeVital.pts);
                  const h = mx === mn ? 60 : Math.max(25, Math.round(((p - mn) / (mx - mn)) * 85 + 15));
                  return (
                    <div
                      key={i}
                      className="flex-1 rounded-t-sm"
                      style={{ height: `${h}%`, background: i === activeVital.pts.length - 1 ? activeVital.c : "var(--border)" }}
                    />
                  );
                })}
              </div>
            )}
            <div className="text-[12px] text-[var(--muted)]">{activeVital.note} · Resp excluded from readiness</div>
          </div>
          {/* Intraday Heart Rate Graph (Google Health dotted-zone style) */}
          <button
            type="button"
            onClick={() => openMetricDetail("heart_rate")}
            className="w-full fh-soft rounded-2xl p-3.5 space-y-2 text-left border-0 cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <div className="text-[13px] font-bold text-[var(--text)]">Heart Rate Today</div>
              <span className="text-[11.5px] font-bold" style={{ color: "#38bdf8" }}>Full view ›</span>
            </div>
            <HeartRateZoneGraph samples={hrData?.samples || []} avgBpm={hrData?.avg || undefined} compact />
          </button>

          <div className="fh-soft rounded-2xl p-3.5 flex items-center justify-between text-[13px]">
            <div>
              <div className="text-[12px] text-[var(--muted)]">Latest Weight</div>
              <strong className="text-[15px] tabular">{latestWeight != null ? `${latestWeight} kg` : "—"}</strong>
            </div>
            <button
              onClick={() => { setVOpen(false); navigate("/vitals"); }}
              className="px-4 py-2 rounded-full text-[13px] font-bold cursor-pointer border-0"
              style={{ background: "var(--teal)", color: dark ? "#041514" : "#ffffff" }}
            >
              Details ›
            </button>
          </div>
        </div>
      </div>

      {/* Main Routed Content — fresh remount on every route switch */}
      <main key={`${route}-${routeTick}`} className="ios-page flex-1 px-4 pt-2 pb-28 space-y-5">
        {route === "/" && (
          <TodayPage
            refreshTick={refreshTick}
            onSync={triggerSync}
            syncing={syncing}
            onNavigate={navigate}
            onOpenVProfile={openVProfile}
            onOpenMetric={openMetricDetail}
            onToast={showToast}
            onLogged={() => setRefreshTick((t) => t + 1)}
            hometown={hometown}
          />
        )}
        {route === "/activity" && (
          <ActivityPage
            refreshTick={refreshTick}
            onNavigate={navigate}
            onOpenVProfile={openVProfile}
            onOpenMetric={openMetricDetail}
            onToast={showToast}
          />
        )}
        {route === "/diet" && (
          <DietPage
            refreshTick={refreshTick}
            onOpenVProfile={openVProfile}
            onOpenMetric={openMetricDetail}
            onToast={showToast}
            onLogged={() => setRefreshTick((t) => t + 1)}
          />
        )}
        {route === "/sleep" && (
          <SleepPage
            refreshTick={refreshTick}
            onOpenVProfile={openVProfile}
            onOpenMetric={openMetricDetail}
          />
        )}
        {route === "/vitals" && <VitalsPage refreshTick={refreshTick} />}
        {route === "/coach" && (
          <CoachPage
            onLogged={() => setRefreshTick((t) => t + 1)}
            keyboardOpen={coachTyping}
            onTypingChange={setCoachTyping}
          />
        )}
        {route === "/plan" && <PlanPage refreshTick={refreshTick} onSaved={() => setRefreshTick((t) => t + 1)} />}
      </main>

      {/* Google Health-style Full-Screen Metric Drill-Down Detail View */}
      {detailMetric && (
        <MetricDetailView
          metric={detailMetric}
          onClose={closeMetricDetail}
          onSelectMetric={(k) => openMetricDetail(k)}
          onAskCoach={() => {
            setDetailStack([]);
            navigate("/coach");
          }}
        />
      )}

      {/* Frosted Floating Pill Bottom Tab Bar with Fluid Scroll Auto-Hide (hidden while typing in Coach) */}
      <nav className={`fh-bottom-nav ${(navHidden && route !== "/coach") || (route === "/coach" && coachTyping) ? "nav-hide" : ""}`} aria-label="Main navigation">
        <div className="nav-pill rounded-full px-2 py-1.5 grid grid-cols-5 items-center pointer-events-auto">
          {([
            { r: "/", label: "Today", Icon: Home },
            { r: "/activity", label: "Activity", Icon: Activity },
            { r: "/coach", label: "Coach", Icon: Sparkles },
            { r: "/diet", label: "Diet", Icon: Utensils },
            { r: "/sleep", label: "Sleep", Icon: MoonStar }
          ] as Array<{ r: Route; label: string; Icon: React.ComponentType<{ className?: string }> }>).map(({ r, label, Icon }) => {
            const active = route === r;
            const isCoach = r === "/coach";
            return (
              <button
                key={r}
                onClick={() => navigate(r)}
                className="flex flex-col items-center justify-center gap-0.5 py-1 rounded-full cursor-pointer border-0 bg-transparent transition-all"
                style={{
                  color: active ? "var(--teal)" : "var(--muted)",
                  background: active && !isCoach ? "var(--teal-tint)" : "transparent"
                }}
                aria-current={active ? "page" : undefined}
              >
                {isCoach ? (
                  <span
                    className="w-9 h-9 rounded-full inline-flex items-center justify-center shadow-md"
                    style={{
                      background: active ? "var(--teal)" : "linear-gradient(135deg,#0d9488,#0891b2)",
                      color: "#fff"
                    }}
                  >
                    <Icon className="w-[18px] h-[18px]" />
                  </span>
                ) : (
                  <Icon className="w-[20px] h-[20px]" />
                )}
                {!isCoach && <span className={`text-[11px] leading-none mt-0.5 ${active ? "font-bold" : "font-medium"}`}>{label}</span>}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Global Toast */}
      {toast && (
        <div
          className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full text-center text-[13px] font-bold shadow-lg whitespace-nowrap"
          style={{ background: "var(--text)", color: "var(--surface)" }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
