import React, { useEffect, useState } from "react";
import { apiFetch, fmtTimeAgo } from "../lib/api";

interface PlanResp {
  goals: Record<string, number | string>;
  plans: Array<{ id: number; day_of_week: string; split_focus: string; target_duration_min: string; exercises_json: string }>;
  rules: Array<{ id: number; category: string; title: string; rule_text: string; is_active: number }>;
}

interface SyncRun {
  id: number;
  started_at: string;
  trigger_type: string;
  status: string;
  rows_upserted: number;
  error_summary: string | null;
}

export default function PlanPage({ refreshTick, onSaved }: { refreshTick: number; onSaved: () => void }) {
  const [sub, setSub] = useState<"split" | "goals" | "rules" | "sync">("split");
  const [data, setData] = useState<PlanResp | null>(null);
  const [runs, setRuns] = useState<SyncRun[]>([]);
  const [goalsForm, setGoalsForm] = useState<Record<string, string>>({});
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    Promise.all([
      apiFetch<PlanResp>("/api/plan"),
      apiFetch<{ runs: SyncRun[] }>("/api/sync/runs")
    ])
      .then(([p, r]) => {
        setData(p);
        setRuns(r.runs);
        setGoalsForm({
          daily_calories_cap_min: String(p.goals.daily_calories_cap_min),
          daily_calories_cap: String(p.goals.daily_calories_cap),
          daily_protein_g: String(p.goals.daily_protein_g),
          daily_fiber_min_g: String(p.goals.daily_fiber_min_g),
          daily_fiber_goal_g: String(p.goals.daily_fiber_goal_g),
          daily_water_ml: String(p.goals.daily_water_ml),
          daily_steps: String(p.goals.daily_steps),
          daily_active_zone_min: String(p.goals.daily_active_zone_min),
          target_weight_kg: String(p.goals.target_weight_kg)
        });
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load plan"));
  };
  useEffect(() => { load(); }, [refreshTick]);

  const saveGoals = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = Object.fromEntries(Object.entries(goalsForm).map(([k, v]) => [k, Number(v)]));
      await apiFetch("/api/goals", { method: "PUT", body: JSON.stringify(payload) });
      setSavedMsg("Goals updated!");
      onSaved();
      setTimeout(() => setSavedMsg(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save goals");
    }
  };

  const toggleRule = async (id: number, active: boolean) => {
    await apiFetch(`/api/rules/${id}`, { method: "PATCH", body: JSON.stringify({ is_active: active }) });
    load();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">Plan, Goals &amp; Audit</h1>
        <a href="/auth/logout" className="text-[13px] text-[var(--muted)] underline">Sign out</a>
      </div>

      <div className="flex gap-2 overflow-x-auto no-scrollbar">
        {[
          { k: "split", l: "5-Day Split" },
          { k: "goals", l: "Goals" },
          { k: "rules", l: "Coach Rules" },
          { k: "sync", l: "Sync Runs" }
        ].map((t) => (
          <button
            key={t.k}
            onClick={() => setSub(t.k as typeof sub)}
            className={`whitespace-nowrap px-3 py-1.5 rounded-lg text-[13px] font-semibold border cursor-pointer ${
              sub === t.k ? "bg-[var(--accent)] text-[#04140e] border-[var(--accent)]" : "bg-[var(--card)] border-[var(--border)] text-[var(--muted)]"
            }`}
          >
            {t.l}
          </button>
        ))}
      </div>

      {error && <div className="rounded-xl border border-[var(--rose)]/50 bg-[var(--card)] p-3 text-[13px] text-[var(--rose)]">{error}</div>}
      {savedMsg && <div className="rounded-xl border border-[var(--accent)]/50 bg-[var(--card)] p-3 text-[13px] text-[var(--accent)]">{savedMsg}</div>}

      {sub === "split" && (
        <div className="space-y-3">
          {(data?.plans || []).map((p) => {
            let exs: Array<{ name: string; weightNote: string; status: string }> = [];
            try { exs = JSON.parse(p.exercises_json); } catch { exs = []; }
            return (
              <div key={p.id} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-sm">{p.day_of_week} · {p.split_focus}</div>
                  <span className="text-[12.5px] text-[var(--muted)]">{p.target_duration_min}</span>
                </div>
                <div className="space-y-1.5 text-[13px]">
                  {exs.map((e, i) => (
                    <div key={i} className={`flex items-center justify-between gap-2 py-1 border-t border-[var(--border)]/60 ${e.status === "stop" ? "opacity-55 line-through" : ""}`}>
                      <span>{e.name}</span>
                      <span className={`px-2 py-0.5 rounded text-[12px] font-semibold shrink-0 ${
                        e.status === "add" ? "bg-[var(--sky)]/20 text-[var(--sky)]"
                          : e.status === "stop" ? "bg-[var(--rose)]/20 text-[var(--rose)]"
                            : "bg-[var(--card-2)] text-[var(--muted)]"
                      }`}>
                        {e.weightNote}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {sub === "goals" && (
        <form onSubmit={saveGoals} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-3 text-[13px]">
          {[
            { k: "daily_steps", label: "Daily Steps Target" },
            { k: "daily_protein_g", label: "Daily Protein (g)" },
            { k: "daily_calories_cap_min", label: "Cut Calories Min (kcal)" },
            { k: "daily_calories_cap", label: "Cut Calories Cap (kcal)" },
            { k: "daily_fiber_min_g", label: "Fiber Minimum (g)" },
            { k: "daily_fiber_goal_g", label: "Fiber Target (g)" },
            { k: "daily_water_ml", label: "Daily Water (ml)" },
            { k: "daily_active_zone_min", label: "Active Zone Min" },
            { k: "target_weight_kg", label: "Target Weight (kg)" }
          ].map((f) => (
            <label key={f.k} className="flex items-center justify-between gap-3">
              <span className="font-medium text-[var(--muted)]">{f.label}</span>
              <input
                type="number"
                value={goalsForm[f.k] || ""}
                onChange={(e) => setGoalsForm((prev) => ({ ...prev, [f.k]: e.target.value }))}
                className="w-28 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--card-2)] text-right font-bold tabular-nums"
              />
            </label>
          ))}
          <button className="w-full py-2.5 rounded-xl bg-[var(--accent)] text-[#04140e] font-bold cursor-pointer">
            Save Goals
          </button>
        </form>
      )}

      {sub === "rules" && (
        <div className="space-y-2.5">
          {(data?.rules || []).map((r) => (
            <div key={r.id} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-[13px] sm:text-sm">{r.title}</div>
                <button
                  onClick={() => toggleRule(r.id, r.is_active !== 1)}
                  className={`px-2.5 py-0.5 rounded-full text-[12.5px] font-bold cursor-pointer ${
                    r.is_active === 1 ? "bg-[var(--accent)]/20 text-[var(--accent)]" : "bg-[var(--card-2)] text-[var(--muted)]"
                  }`}
                >
                  {r.is_active === 1 ? "ON" : "OFF"}
                </button>
              </div>
              <p className="text-[13px] text-[var(--muted)] leading-relaxed">{r.rule_text}</p>
            </div>
          ))}
        </div>
      )}

      {sub === "sync" && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] divide-y divide-[var(--border)]">
          {runs.length === 0 ? (
            <div className="p-4 text-[13px] text-[var(--muted)]">No sync runs logged yet. Tap Sync in the header to trigger your first run!</div>
          ) : (
            runs.map((r) => (
              <div key={r.id} className="p-3.5 text-[13px] space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold uppercase">{r.trigger_type} · <span className={r.status === "ok" ? "text-[var(--accent)]" : r.status === "partial" ? "text-[var(--amber)]" : "text-[var(--rose)]"}>{r.status}</span></span>
                  <span className="text-[var(--muted)]">{fmtTimeAgo(r.started_at)}</span>
                </div>
                <div className="text-[var(--muted)]">Upserted: {r.rows_upserted} rows</div>
                {r.error_summary && <div className="text-[var(--rose)] font-mono text-[12.5px] break-all">{r.error_summary}</div>}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
