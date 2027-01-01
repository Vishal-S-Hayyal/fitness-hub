import React, { useEffect, useRef, useState } from "react";
import { Moon, RefreshCw, ShieldCheck, Sun } from "lucide-react";
import { apiFetch } from "./lib/api";
import TodayPage from "./pages/Today";
import SleepPage from "./pages/Sleep";
import ActivityPage from "./pages/Activity";
import DietPage from "./pages/Diet";
import VitalsPage from "./pages/Vitals";
import CoachPage from "./pages/Coach";
import PlanPage from "./pages/Plan";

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

  // V Profile popover state (shrinks & minimizes into V badge)
  const [vOpen, setVOpen] = useState(false);
  const [vSel, setVSel] = useState<"hrv" | "rhr" | "spo2" | "temp" | "resp">("hrv");
  const [vitalsList, setVitalsList] = useState<VitalRow[]>([]);
  const [latestWeight, setLatestWeight] = useState<number | null>(null);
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

  // Direction-locked floating bottom nav
  const [navHidden, setNavHidden] = useState(false);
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
  }, [auth.authenticated, refreshTick]);

  // Direction-locked floating nav + V popover auto-minimize on scroll
  useEffect(() => {
    let raf = false;
    const onScroll = () => {
      if (raf) return;
      raf = true;
      requestAnimationFrame(() => {
        raf = false;
        const y = Math.max(0, window.scrollY);
        if (vOpen && Date.now() - vOpenedAtRef.current > 180 && Math.abs(y - vOpenYRef.current) > 48) {
          setVOpen(false);
        }
        const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        const dy = y - navLastYRef.current;
        const atBottom = maxY > 40 && y >= maxY - 36;
        if (y < 40 || atBottom) {
          setNavHidden(false);
          navLastYRef.current = y;
          return;
        }
        if (dy > 16) { setNavHidden(true); navLastYRef.current = y; }
        else if (dy < -10) { setNavHidden(false); navLastYRef.current = y; }
        else if (Math.abs(dy) > 12) { navLastYRef.current = y; }
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [vOpen]);

  const navigate = (next: Route) => {
    if (vOpen) setVOpen(false);
    if (next === route) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    window.history.pushState({}, "", next);
    setRoute(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  const openVProfile = (sub: "hrv" | "rhr" | "spo2" | "temp" | "resp" = "hrv") => {
    setVSel(sub);
    vOpenYRef.current = Math.max(0, window.scrollY);
    vOpenedAtRef.current = Date.now();
    setVOpen(true);
  };

  const toggleVProfile = () => {
    if (vOpen) setVOpen(false);
    else openVProfile("hrv");
  };

  const triggerSync = async (triggerType: "manual" | "open" = "manual") => {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await apiFetch<{ status: string; rowsUpserted: number; errors: string[] }>("/api/sync/run", {
        method: "POST",
        body: JSON.stringify({ triggerType, lookbackDays: 30 })
      });
      setRefreshTick((t) => t + 1);
      if (triggerType === "manual") {
        showToast(res.errors.length > 0 ? `Synced ${res.rowsUpserted} rows (${res.errors.length} warn)` : `Synced live (${res.rowsUpserted} rows) ✓`);
      }
    } catch (e) {
      if (triggerType === "manual") {
        const raw = e instanceof Error ? e.message : "Error";
        const isHtmlBlock = raw.includes("<html") || raw.includes("ns-template-wrap") || (raw.includes("403") && raw.includes("<"));
        showToast(isHtmlBlock ? "Sync blocked by network/proxy (403) — 30m auto-sync still runs" : `Sync failed: ${raw.slice(0, 80)}`);
      }
    } finally {
      setSyncing(false);
    }
  };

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

  return (
    <div className="max-w-md mx-auto min-h-screen shell sm:border-x flex flex-col">
      {/* Locked Top Toolbar */}
      <header className="px-4 pt-4 pb-2 flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-[var(--muted)] leading-none mb-1.5 truncate">
            {nowISTHeader()} IST
          </div>
          <h1 className="text-[28px] font-bold tracking-tight leading-none">{ROUTE_TITLES[route]}</h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => triggerSync("manual")}
            disabled={syncing}
            className="w-9 h-9 rounded-full fh-card inline-flex items-center justify-center cursor-pointer disabled:opacity-60"
            title="Sync Google Health"
            aria-label="Sync"
          >
            <RefreshCw className={`w-[18px] h-[18px] ${syncing ? "animate-spin text-[var(--teal)]" : "text-[var(--muted)]"}`} />
          </button>
          <button
            onClick={() => setDark((v) => !v)}
            className="w-9 h-9 rounded-full fh-card inline-flex items-center justify-center cursor-pointer text-[var(--muted)]"
            title="Toggle Dark/Light"
            aria-label="Theme"
          >
            {dark ? <Sun className="w-[18px] h-[18px]" /> : <Moon className="w-[18px] h-[18px]" />}
          </button>
          <button
            onClick={() => {
              setHometown((v) => {
                const next = !v;
                showToast(next ? "Hometown recovery mode ON — caps relaxed" : "Standard cut mode ON");
                return next;
              });
            }}
            className="w-9 h-9 rounded-full inline-flex items-center justify-center leading-none shrink-0 cursor-pointer border"
            style={{
              background: hometown ? "var(--teal-soft)" : "var(--surface)",
              borderColor: hometown ? "var(--teal)" : "var(--border)",
              color: hometown ? "var(--teal)" : "var(--muted)"
            }}
            title="Hometown Recovery Mode"
            aria-label="Hometown Recovery Mode"
            aria-pressed={hometown}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" />
              <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" />
            </svg>
          </button>
          <button
            onClick={toggleVProfile}
            className="w-9 h-9 rounded-full inline-flex items-center justify-center text-[14px] font-bold leading-none shrink-0 cursor-pointer border-0 relative"
            style={{ background: "var(--teal)", color: dark ? "#041514" : "#ffffff" }}
            title="Profile & Vitals"
          >
            V
            {outOfRangeCount > 0 && (
              <span
                className="w-2.5 h-2.5 rounded-full absolute -top-0.5 -right-0.5 border-2"
                style={{ background: "var(--rose)", borderColor: "var(--bg)" }}
              />
            )}
          </button>
        </div>
      </header>

      {/* Non-blocking V Profile & Vitals Popover (shrinks into V badge) */}
      <div className={`fh-v-popover fixed left-1/2 top-14 w-full max-w-md px-3.5 z-40 pointer-events-none ${vOpen ? "" : "v-closed"}`}>
        <div className="fh-v-popover-inner fh-card rounded-3xl p-4 space-y-2.5 shadow-2xl pointer-events-auto">
          <div className="flex items-center justify-between">
            <div>
              <div className="font-bold text-sm">V Profile · Vitals &amp; Body</div>
              <div className="text-[10px] font-bold" style={{ color: outOfRangeCount > 0 ? "var(--rose)" : "var(--teal)" }}>
                {outOfRangeCount > 0 ? `${outOfRangeCount} of 5 out of range` : "All 5 vitals in range ✓"}
              </div>
            </div>
            <button onClick={() => setVOpen(false)} className="text-xs text-[var(--muted)] font-bold cursor-pointer bg-transparent border-0">
              Close
            </button>
          </div>
          <div className="grid grid-cols-5 gap-1.5 text-center text-[10px]">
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
                <div className="text-[var(--muted)] truncate">{k.toUpperCase()}</div>
                <strong className="tabular text-[11px]" style={{ color: item.ok ? item.c : "var(--rose)" }}>
                  {item.val.split(" ")[0]}
                </strong>
              </button>
            ))}
          </div>
          <div className="fh-soft rounded-2xl p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <strong>{activeVital.name}</strong>
              <span
                className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                style={{
                  background: activeVital.ok ? "var(--teal-soft)" : "rgba(225,29,72,0.14)",
                  color: activeVital.ok ? "var(--teal)" : "var(--rose)"
                }}
              >
                {activeVital.ok ? "In range" : "Out of range"}
              </span>
            </div>
            <div className="flex items-baseline justify-between tabular">
              <strong className="text-lg" style={{ color: activeVital.c }}>{activeVital.val}</strong>
              <span className="text-[10px] text-[var(--muted)]">range: {activeVital.range}</span>
            </div>
            {activeVital.pts.length > 0 && (
              <div className="flex items-end gap-1.5 h-10 pt-1">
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
            <div className="text-[10px] text-[var(--muted)]">{activeVital.note} · Resp excluded from readiness</div>
          </div>
          {/* Intraday Heart Rate Graph with Vertical HR Zone Bands */}
          <div className="fh-soft rounded-2xl p-3 space-y-2">
            <div className="flex items-center justify-between text-[12px]">
              <strong className="text-[var(--text)]">Heart Rate Today</strong>
              {hrData && hrData.samples.length > 0 ? (
                <span className="tabular text-[var(--muted)]">
                  <strong style={{ color: "var(--rose)" }}>{hrData.min}–{hrData.max}</strong> bpm · avg {hrData.avg}
                </span>
              ) : (
                <span className="text-[var(--muted)]">5-min stream</span>
              )}
            </div>
            {hrData && hrData.samples.length > 1 ? (() => {
              const pts = hrData.samples;
              const minY = Math.max(40, Math.min(hrData.min, 55));
              const maxY = Math.min(200, Math.max(hrData.max, 165));
              const spanY = Math.max(20, maxY - minY);
              const W = 280;
              const H = 84;
              const xAt = (i: number) => (i / Math.max(1, pts.length - 1)) * W;
              const yAt = (bpm: number) => H - ((bpm - minY) / spanY) * (H - 8) - 4;
              const dPath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(p.bpm).toFixed(1)}`).join(" ");
              const zoneBands = [
                { label: "Peak", lo: 158, hi: maxY, color: "rgba(244,63,94,0.16)" },
                { label: "Cardio", lo: 134, hi: 158, color: "rgba(251,146,60,0.16)" },
                { label: "Fat Burn", lo: 108, hi: 134, color: "rgba(250,204,21,0.14)" },
                { label: "Below", lo: minY, hi: 108, color: "rgba(56,189,248,0.10)" }
              ];
              return (
                <div className="space-y-1.5">
                  <div className="flex items-stretch gap-1.5">
                    <div className="w-8 flex flex-col justify-between text-[9.5px] font-semibold text-[var(--muted)] tabular text-right py-0.5 leading-none shrink-0">
                      <span>{maxY}</span>
                      <span>134</span>
                      <span>108</span>
                      <span>{minY}</span>
                    </div>
                    <svg viewBox={`0 0 ${W} ${H}`} className="flex-1 h-[84px] rounded-xl overflow-hidden">
                      {zoneBands.map((z) => {
                        const top = Math.max(0, yAt(Math.min(maxY, z.hi)));
                        const bot = Math.min(H, yAt(Math.max(minY, z.lo)));
                        if (bot <= top) return null;
                        return <rect key={z.label} x="0" y={top} width={W} height={bot - top} fill={z.color} />;
                      })}
                      <path d={dPath} fill="none" stroke="var(--rose)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </div>
                  <div className="grid grid-cols-4 gap-1 text-center text-[10px] font-semibold tabular">
                    <span style={{ color: "var(--sky)" }}>Below {hrData.zones.below * 5}m</span>
                    <span style={{ color: "var(--amber)" }}>Fat {hrData.zones.fatBurn * 5}m</span>
                    <span style={{ color: "var(--orange)" }}>Cardio {hrData.zones.cardio * 5}m</span>
                    <span style={{ color: "var(--rose)" }}>Peak {hrData.zones.peak * 5}m</span>
                  </div>
                </div>
              );
            })() : (
              <div className="text-[11.5px] text-[var(--muted)] py-2 text-center">
                No intraday HR samples stored yet — next 30m sync will populate it.
              </div>
            )}
          </div>

          <div className="fh-soft rounded-2xl p-3 flex items-center justify-between text-xs">
            <div>
              <div className="text-[10.5px] text-[var(--muted)]">Latest Weight</div>
              <strong className="text-sm tabular">{latestWeight != null ? `${latestWeight} kg` : "—"}</strong>
            </div>
            <button
              onClick={() => { setVOpen(false); navigate("/vitals"); }}
              className="px-3 py-1.5 rounded-full text-[11px] font-bold cursor-pointer border-0"
              style={{ background: "var(--teal)", color: dark ? "#041514" : "#ffffff" }}
            >
              Details ›
            </button>
          </div>
        </div>
      </div>

      {/* Main Routed Content */}
      <main key={route} className="ios-page flex-1 px-4 pt-2 pb-28 space-y-3.5">
        {route === "/" && (
          <TodayPage
            refreshTick={refreshTick}
            onSync={triggerSync}
            syncing={syncing}
            onNavigate={navigate}
            onOpenVProfile={openVProfile}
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
            onToast={showToast}
          />
        )}
        {route === "/diet" && (
          <DietPage
            refreshTick={refreshTick}
            onOpenVProfile={openVProfile}
            onToast={showToast}
            onLogged={() => setRefreshTick((t) => t + 1)}
          />
        )}
        {route === "/sleep" && (
          <SleepPage
            refreshTick={refreshTick}
            onOpenVProfile={openVProfile}
          />
        )}
        {route === "/vitals" && <VitalsPage refreshTick={refreshTick} />}
        {route === "/coach" && <CoachPage onLogged={() => setRefreshTick((t) => t + 1)} />}
        {route === "/plan" && <PlanPage refreshTick={refreshTick} onSaved={() => setRefreshTick((t) => t + 1)} />}
      </main>

      {/* Frosted Floating Bottom Nav (Centered Circular ✦ Mentor Button) */}
      <nav className={`fh-bottom-nav ${navHidden ? "nav-hide" : ""}`} aria-label="Main navigation">
        <div className="nav-pill rounded-full p-1.5 flex items-center justify-between gap-1 pointer-events-auto">
          {(["/", "/activity"] as Route[]).map((r) => (
            <button
              key={r}
              onClick={() => navigate(r)}
              className="flex-1 h-9 rounded-full text-xs font-bold flex items-center justify-center whitespace-nowrap cursor-pointer border-0"
              style={{
                background: route === r ? "var(--teal-soft)" : "transparent",
                color: route === r ? "var(--teal)" : "var(--muted)"
              }}
            >
              {ROUTE_TITLES[r]}
            </button>
          ))}
          <button
            onClick={() => navigate("/coach")}
            className="w-10 h-10 rounded-full text-sm font-bold inline-flex items-center justify-center shrink-0 shadow-md cursor-pointer leading-none border-0 mx-0.5"
            style={{ background: "linear-gradient(135deg,#0d9488,#0891b2)", color: "#fff" }}
            title="AI Mentor"
            aria-label="AI Mentor"
          >
            ✦
          </button>
          {(["/diet", "/sleep"] as Route[]).map((r) => (
            <button
              key={r}
              onClick={() => navigate(r)}
              className="flex-1 h-9 rounded-full text-xs font-bold flex items-center justify-center whitespace-nowrap cursor-pointer border-0"
              style={{
                background: route === r ? "var(--teal-soft)" : "transparent",
                color: route === r ? "var(--teal)" : "var(--muted)"
              }}
            >
              {ROUTE_TITLES[r]}
            </button>
          ))}
        </div>
      </nav>

      {/* Global Toast */}
      {toast && (
        <div
          className="fixed top-14 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full text-center text-xs font-bold shadow-lg whitespace-nowrap"
          style={{ background: "var(--text)", color: "var(--surface)" }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
