import React, { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { apiFetch, fmtHoursMin } from "../lib/api";

interface SleepRow {
  id: string;
  date: string;
  start_time: string;
  end_time: string;
  duration_min: number;
  deep_min: number;
  rem_min: number;
  light_min: number;
  awake_min: number;
  efficiency_pct: number;
}

export default function SleepPage({ refreshTick }: { refreshTick: number }) {
  const [days, setDays] = useState<7 | 30>(7);
  const [sessions, setSessions] = useState<SleepRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ sessions: SleepRow[] }>(`/api/sleep?days=${days}`)
      .then((res) => { setSessions(res.sessions); setError(null); })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load sleep"));
  }, [days, refreshTick]);

  const latest = sessions[0];
  const chartData = [...sessions].reverse().map((s) => ({
    date: s.date.slice(5),
    Deep: Number((s.deep_min / 60).toFixed(2)),
    REM: Number((s.rem_min / 60).toFixed(2)),
    Light: Number((s.light_min / 60).toFixed(2))
  }));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">Sleep</h1>
        <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--card)] p-0.5 text-xs">
          {([7, 30] as const).map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${days === d ? "bg-[var(--sky)] text-[#041421]" : "text-[var(--muted)]"}`}
            >
              {d}d
            </button>
          ))}
        </div>
      </div>

      {error && <div className="rounded-xl border border-[var(--rose)]/40 bg-[var(--card)] p-3 text-xs text-[var(--rose)]">{error}</div>}

      {latest && (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-3">
          <div className="flex items-baseline justify-between">
            <div>
              <div className="text-xs text-[var(--muted)]">Last Night ({latest.date})</div>
              <div className="text-2xl font-bold">{fmtHoursMin(latest.duration_min)}</div>
            </div>
            <span className="text-xs px-2.5 py-1 rounded-full bg-[var(--card-2)] font-semibold text-[var(--sky)]">
              {latest.efficiency_pct}% efficiency
            </span>
          </div>
          <div className="grid grid-cols-4 gap-2 text-center text-xs">
            <div className="rounded-xl bg-[var(--card-2)] p-2">
              <div className="text-[var(--muted)]">Deep</div>
              <div className="font-bold text-[#6366f1]">{fmtHoursMin(latest.deep_min)}</div>
            </div>
            <div className="rounded-xl bg-[var(--card-2)] p-2">
              <div className="text-[var(--muted)]">REM</div>
              <div className="font-bold text-[var(--sky)]">{fmtHoursMin(latest.rem_min)}</div>
            </div>
            <div className="rounded-xl bg-[var(--card-2)] p-2">
              <div className="text-[var(--muted)]">Light</div>
              <div className="font-bold text-[var(--accent)]">{fmtHoursMin(latest.light_min)}</div>
            </div>
            <div className="rounded-xl bg-[var(--card-2)] p-2">
              <div className="text-[var(--muted)]">Awake</div>
              <div className="font-bold text-[var(--amber)]">{fmtHoursMin(latest.awake_min)}</div>
            </div>
          </div>
        </section>
      )}

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-2">
        <div className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Sleep Stages (Hours)</div>
        {chartData.length === 0 ? (
          <div className="py-10 text-center text-xs text-[var(--muted)]">No synced sleep sessions yet. Tap Sync once connected to Google Health.</div>
        ) : (
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="date" tick={{ fill: "var(--muted)", fontSize: 11 }} />
                <YAxis tick={{ fill: "var(--muted)", fontSize: 11 }} unit="h" />
                <Tooltip contentStyle={{ backgroundColor: "var(--card)", borderColor: "var(--border)", borderRadius: 10, fontSize: 12 }} />
                <Bar dataKey="Deep" stackId="a" fill="#6366f1" />
                <Bar dataKey="REM" stackId="a" fill="#38bdf8" />
                <Bar dataKey="Light" stackId="a" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {sessions.length > 0 && (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] divide-y divide-[var(--border)]">
          {sessions.slice(0, 14).map((s) => (
            <div key={s.id} className="p-3.5 flex items-center justify-between text-xs">
              <div>
                <div className="font-bold">{s.date}</div>
                <div className="text-[var(--muted)]">Deep {fmtHoursMin(s.deep_min)} · REM {fmtHoursMin(s.rem_min)} · Awake {fmtHoursMin(s.awake_min)}</div>
              </div>
              <div className="text-right tabular-nums">
                <div className="font-bold text-sm">{fmtHoursMin(s.duration_min)}</div>
                <div className="text-[var(--muted)]">{s.efficiency_pct}%</div>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
