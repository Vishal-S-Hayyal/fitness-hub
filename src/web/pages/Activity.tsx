import React, { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { apiFetch } from "../lib/api";

interface ActivityResp {
  daily: Array<{ date: string; steps: number; distance_km: number; active_zone_minutes: number; active_burn_kcal: number }>;
  workouts: Array<{ id: string; date: string; name: string; exercise_type: string; duration_min: number; active_kcal: number; avg_hr: number | null; has_gps: number }>;
  detected: Array<{ id: string; date: string; rule_label: string; duration_min: number; avg_spm: number | null; hr_lift_bpm: number | null; reason: string | null }>;
}

export default function ActivityPage({ refreshTick }: { refreshTick: number }) {
  const [data, setData] = useState<ActivityResp | null>(null);
  const [days, setDays] = useState<7 | 30>(7);
  const [tab, setTab] = useState<"fitbit" | "shadow">("fitbit");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<ActivityResp>(`/api/activity?days=${days}`)
      .then((res) => { setData(res); setError(null); })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load activity"));
  }, [days, refreshTick]);

  const chart = (data?.daily || []).map((d) => ({
    date: d.date.slice(5),
    Steps: d.steps,
    Zone: d.active_zone_minutes
  }));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">Activity &amp; Workouts</h1>
        <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--card)] p-0.5 text-xs">
          {[7, 30].map((d) => (
            <button
              key={d}
              onClick={() => setDays(d as 7 | 30)}
              className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${days === d ? "bg-[var(--accent)] text-[#04140e]" : "text-[var(--muted)]"}`}
            >
              {d}d
            </button>
          ))}
        </div>
      </div>

      {error && <div className="rounded-xl border border-[var(--rose)]/40 bg-[var(--card)] p-3 text-xs text-[var(--rose)]">{error}</div>}

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-2">
        <div className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Daily Steps (Goal: 12,000)</div>
        {chart.length === 0 ? (
          <div className="py-10 text-center text-xs text-[var(--muted)]">No activity synced yet.</div>
        ) : (
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="date" tick={{ fill: "var(--muted)", fontSize: 11 }} />
                <YAxis tick={{ fill: "var(--muted)", fontSize: 11 }} />
                <Tooltip contentStyle={{ backgroundColor: "var(--card)", borderColor: "var(--border)", borderRadius: 10, fontSize: 12 }} />
                <ReferenceLine y={12000} stroke="var(--amber)" strokeDasharray="4 4" />
                <Bar dataKey="Steps" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Shadow Mode Toggle */}
      <section className="space-y-2.5">
        <div className="flex gap-2">
          <button
            onClick={() => setTab("fitbit")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${tab === "fitbit" ? "bg-[var(--accent)] text-[#04140e] border-[var(--accent)]" : "bg-[var(--card)] border-[var(--border)] text-[var(--muted)]"}`}
          >
            Official Fitbit Workouts ({data?.workouts.length || 0})
          </button>
          <button
            onClick={() => setTab("shadow")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${tab === "shadow" ? "bg-[var(--purple)] text-[#1a0f2e] border-[var(--purple)]" : "bg-[var(--card)] border-[var(--border)] text-[var(--muted)]"}`}
          >
            Shadow Mode Lab ({data?.detected.length || 0})
          </button>
        </div>

        {tab === "fitbit" ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] divide-y divide-[var(--border)]">
            {(data?.workouts || []).length === 0 ? (
              <div className="p-4 text-xs text-[var(--muted)]">No workouts recorded in this window.</div>
            ) : (
              data!.workouts.map((w) => (
                <div key={w.id} className="p-3.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-bold text-sm">{w.name}</div>
                    <div className="text-[var(--muted)]">{w.date} · {w.exercise_type} {w.has_gps ? "· GPS" : ""}</div>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="font-bold">{w.duration_min} min</div>
                    <div className="text-[var(--muted)]">{w.active_kcal} kcal {w.avg_hr ? `· ${w.avg_hr} bpm` : ""}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-[var(--purple)]/40 bg-[var(--card)] p-4 space-y-2 text-xs">
            <div className="font-bold text-[var(--purple)]">Experimental Side-by-Side Activity Classifier</div>
            <p className="text-[var(--muted)]">
              Detections generated from rolling step cadence + HR lift windows are stored here separately so official Fitbit workouts are never altered. Connect intraday heart-rate/steps backfill in Sprint 3 to populate live candidates!
            </p>
            {(data?.detected || []).map((d) => (
              <div key={d.id} className="p-2.5 rounded-lg bg-[var(--card-2)] flex justify-between">
                <div>
                  <div className="font-bold">{d.rule_label}</div>
                  <div className="text-[var(--muted)]">{d.date} · {d.reason}</div>
                </div>
                <span className="font-bold">{d.duration_min}m</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
