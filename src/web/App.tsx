import React, { useEffect, useState } from "react";
import { Activity, Bot, CalendarCheck, HeartPulse, Home, Moon, RefreshCw, ShieldCheck, Sun, MoonStar } from "lucide-react";
import { apiFetch } from "./lib/api";
import TodayPage from "./pages/Today";
import SleepPage from "./pages/Sleep";
import ActivityPage from "./pages/Activity";
import VitalsPage from "./pages/Vitals";
import CoachPage from "./pages/Coach";
import PlanPage from "./pages/Plan";

type Route = "/" | "/sleep" | "/activity" | "/vitals" | "/coach" | "/plan";

const NAV_ITEMS: Array<{ path: Route; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { path: "/", label: "Today", icon: Home },
  { path: "/sleep", label: "Sleep", icon: Moon },
  { path: "/activity", label: "Activity", icon: Activity },
  { path: "/vitals", label: "Vitals", icon: HeartPulse },
  { path: "/coach", label: "Coach", icon: Bot },
  { path: "/plan", label: "Plan", icon: CalendarCheck }
];

function normalizeRoute(p: string): Route {
  const found = NAV_ITEMS.find((n) => n.path === p);
  return found ? found.path : "/";
}

export default function App() {
  const [route, setRoute] = useState<Route>(() => normalizeRoute(window.location.pathname));
  const [auth, setAuth] = useState<{
    loading: boolean;
    authenticated: boolean;
    email: string | null;
    secretsConfigured: boolean;
  }>({ loading: true, authenticated: false, email: null, secretsConfigured: false });
  const [light, setLight] = useState<boolean>(() => localStorage.getItem("fh_theme") === "light");
  const [syncing, setSyncing] = useState(false);
  const [syncToast, setSyncToast] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    document.documentElement.classList.toggle("light", light);
    localStorage.setItem("fh_theme", light ? "light" : "dark");
  }, [light]);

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

  const navigate = (next: Route) => {
    if (next === route) return;
    window.history.pushState({}, "", next);
    setRoute(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  const triggerSync = async (triggerType: "manual" | "open" = "manual") => {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await apiFetch<{ status: string; rowsUpserted: number; errors: string[] }>("/api/sync/run", {
        method: "POST",
        body: JSON.stringify({ triggerType, lookbackDays: 7 })
      });
      setRefreshTick((t) => t + 1);
      if (triggerType === "manual") {
        setSyncToast(
          res.errors.length > 0
            ? `Synced ${res.rowsUpserted} rows (${res.errors.length} warnings)`
            : `Synced live (${res.rowsUpserted} rows updated)`
        );
        setTimeout(() => setSyncToast(null), 4000);
      }
    } catch (e) {
      if (triggerType === "manual") {
        setSyncToast(`Sync failed: ${e instanceof Error ? e.message : "Unknown error"}`);
        setTimeout(() => setSyncToast(null), 5000);
      }
    } finally {
      setSyncing(false);
    }
  };

  if (auth.loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg)] text-[var(--muted)] text-sm">
        Loading Fitness Hub…
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg)]">
        <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 space-y-5 text-center shadow-lg">
          <img src="/icon.svg" alt="Fitness Hub" className="w-16 h-16 mx-auto" />
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight">Fitness Hub</h1>
            <p className="text-sm text-[var(--muted)] leading-relaxed">
              Personal Fitbit-replacement Health OS powered by <strong>Google Health API v4</strong>, <strong>Cloudflare D1</strong>, Shadow Mode analytics, and your AI Coach.
            </p>
          </div>

          {!auth.secretsConfigured && (
            <div className="rounded-xl p-3.5 border border-[var(--amber)]/40 bg-[var(--card-2)] text-left text-xs space-y-1.5">
              <div className="font-bold text-[var(--amber)] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" /> First-Time Setup Needed (2 Minutes)
              </div>
              <p className="text-[var(--muted)] leading-relaxed">
                Add <code>GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_SECRET</code>, <code>ALLOWED_EMAIL</code>, and <code>GEMINI_API_KEY</code> in Cloudflare Worker Settings, and add <code>{window.location.origin}/auth/callback</code> to Google OAuth Authorized Redirect URIs.
              </p>
            </div>
          )}

          <a
            href="/auth/login"
            className="block w-full py-3 px-4 rounded-xl font-bold text-sm bg-[var(--accent)] text-[#04140e] hover:opacity-90 transition"
          >
            Connect with Google Health
          </a>
          <div className="flex items-center justify-between text-xs text-[var(--muted)] pt-1">
            <span>Single-user locked · $0/mo</span>
            <button onClick={() => setLight((v) => !v)} className="underline cursor-pointer">
              {light ? "Dark mode" : "Light mode"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)] pb-24">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 backdrop-blur bg-[var(--bg)]/90 border-b border-[var(--border)]">
        <div className="max-w-3xl mx-auto px-4 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <img src="/icon.svg" alt="" className="w-7 h-7 shrink-0" />
            <div className="truncate">
              <div className="text-sm font-bold leading-tight">Fitness Hub</div>
              <div className="text-[11px] text-[var(--muted)] truncate">{auth.email}</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => setLight((v) => !v)}
              title="Toggle Light/Dark theme"
              className="p-2 rounded-lg border border-[var(--border)] bg-[var(--card)] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
            >
              {light ? <MoonStar className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
            <button
              onClick={() => triggerSync("manual")}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)] text-xs font-semibold hover:border-[var(--accent)] cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin text-[var(--accent)]" : ""}`} />
              <span>{syncing ? "Syncing" : "Sync"}</span>
            </button>
          </div>
        </div>
        {syncToast && (
          <div className="max-w-3xl mx-auto px-4 pb-2">
            <div className="text-xs px-3 py-1.5 rounded-lg bg-[var(--card-2)] border border-[var(--border)] text-[var(--text)]">
              {syncToast}
            </div>
          </div>
        )}
      </header>

      {/* Main Routed Page */}
      <main className="max-w-3xl mx-auto px-4 py-4">
        {route === "/" && <TodayPage refreshTick={refreshTick} onSync={triggerSync} syncing={syncing} onNavigate={navigate} />}
        {route === "/sleep" && <SleepPage refreshTick={refreshTick} />}
        {route === "/activity" && <ActivityPage refreshTick={refreshTick} />}
        {route === "/vitals" && <VitalsPage refreshTick={refreshTick} />}
        {route === "/coach" && <CoachPage onLogged={() => setRefreshTick((t) => t + 1)} />}
        {route === "/plan" && <PlanPage refreshTick={refreshTick} onSaved={() => setRefreshTick((t) => t + 1)} />}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border)] bg-[var(--card)]/95 backdrop-blur">
        <div className="max-w-3xl mx-auto grid grid-cols-6">
          {NAV_ITEMS.map(({ path, label, icon: Icon }) => {
            const active = route === path;
            return (
              <button
                key={path}
                onClick={() => navigate(path)}
                className={`py-2.5 flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer transition ${
                  active ? "text-[var(--accent)]" : "text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
