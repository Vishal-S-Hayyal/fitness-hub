import React, { useEffect, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { apiFetch } from "../lib/api";

interface VitalsResp {
  vitals: Array<{ date: string; rhr_bpm: number | null; hrv_ms: number | null; spo2_pct: number | null; resp_rate: number | null; vo2_max: number | null; skin_temp_delta: number | null }>;
  scores: Array<{ date: string; hrv_zscore_14d: number | null; rhr_zscore_14d: number | null; custom_readiness_score: number | null }>;
  body: Array<{ id: string; date: string; weight_kg: number | null; body_fat_pct: number | null }>;
}

export default function VitalsPage({ refreshTick }: { refreshTick: number }) {
  const [data, setData] = useState<VitalsResp | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [weightKg, setWeightKg] = useState("");
  const [bfPct, setBfPct] = useState("");
  const [saving, setSaving] = useState(false);

  const load = () => {
    apiFetch<VitalsResp>("/api/vitals?days=30")
      .then((res) => { setData(res); setError(null); })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load vitals"));
  };

  useEffect(() => { load(); }, [refreshTick]);

  const latest = data?.vitals[data.vitals.length - 1];
  const latestScore = data?.scores[data.scores.length - 1];
  const latestWt = data?.body.find((b) => b.weight_kg != null);

  const saveBody = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!weightKg && !bfPct) return;
    setSaving(true);
    try {
      await apiFetch("/api/log/body", {
        method: "POST",
        body: JSON.stringify({
          weightKg: weightKg ? Number(weightKg) : undefined,
          bodyFatPct: bfPct ? Number(bfPct) : undefined
        })
      });
      setWeightKg("");
      setBfPct("");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save body metrics");
    } finally {
      setSaving(false);
    }
  };

  const chartData = (data?.vitals || []).map((v) => ({
    date: v.date.slice(5),
    HRV: v.hrv_ms,
    RHR: v.rhr_bpm
  }));

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">Vitals &amp; Body</h1>
      {error && <div className="rounded-xl border border-[var(--rose)]/40 bg-[var(--card)] p-3 text-[13px] text-[var(--rose)]">{error}</div>}

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-[13px]">
        {[
          { label: "Resting HR", val: latest?.rhr_bpm ? `${latest.rhr_bpm} bpm` : "—", sub: latestScore?.rhr_zscore_14d != null ? `z: ${latestScore.rhr_zscore_14d}` : "14d baseline" },
          { label: "HRV (RMSSD)", val: latest?.hrv_ms ? `${latest.hrv_ms} ms` : "—", sub: latestScore?.hrv_zscore_14d != null ? `z: ${latestScore.hrv_zscore_14d}` : "14d baseline" },
          { label: "SpO2", val: latest?.spo2_pct ? `${latest.spo2_pct}%` : "—", sub: "Overnight avg" },
          { label: "Resp Rate", val: latest?.resp_rate ? `${latest.resp_rate} br/m` : "—", sub: "Sleep avg" },
          { label: "VO2 Max", val: latest?.vo2_max ? `${latest.vo2_max}` : "—", sub: "Cardio fitness" },
          { label: "Weight", val: latestWt?.weight_kg ? `${latestWt.weight_kg} kg` : "—", sub: "Latest logged" }
        ].map((c) => (
          <div key={c.label} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3.5 space-y-0.5">
            <div className="text-[var(--muted)]">{c.label}</div>
            <div className="text-lg font-bold tabular-nums">{c.val}</div>
            <div className="text-[12.5px] text-[var(--muted)]">{c.sub}</div>
          </div>
        ))}
      </div>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-2">
        <div className="text-[13px] font-bold uppercase tracking-wider text-[var(--muted)]">30-Day HRV &amp; Resting HR Trend</div>
        {chartData.length === 0 ? (
          <div className="py-10 text-center text-[13px] text-[var(--muted)]">No vitals synced yet.</div>
        ) : (
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="date" tick={{ fill: "var(--muted)", fontSize: 11 }} />
                <YAxis tick={{ fill: "var(--muted)", fontSize: 11 }} />
                <Tooltip contentStyle={{ backgroundColor: "var(--card)", borderColor: "var(--border)", borderRadius: 10, fontSize: 12 }} />
                <Line type="monotone" dataKey="HRV" stroke="#10b981" strokeWidth={2} dot={false} connectNulls />
                <Line type="monotone" dataKey="RHR" stroke="#fb7185" strokeWidth={2} dot={false} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      <form onSubmit={saveBody} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-3">
        <div className="text-[13px] font-bold uppercase tracking-wider text-[var(--muted)]">Log Weight / Body Fat (Writes to Google Health v4)</div>
        <div className="grid grid-cols-2 gap-2">
          <input
            type="number" step="0.1" placeholder="Weight (kg)" value={weightKg} onChange={(e) => setWeightKg(e.target.value)}
            className="px-3 py-2 rounded-xl border border-[var(--border)] bg-[var(--card-2)] text-sm"
          />
          <input
            type="number" step="0.1" placeholder="Body Fat (%)" value={bfPct} onChange={(e) => setBfPct(e.target.value)}
            className="px-3 py-2 rounded-xl border border-[var(--border)] bg-[var(--card-2)] text-sm"
          />
        </div>
        <button disabled={saving} className="w-full py-2.5 rounded-xl bg-[var(--accent)] text-[#04140e] text-[13px] font-bold cursor-pointer disabled:opacity-50">
          {saving ? "Saving…" : "Save Body Metrics"}
        </button>
      </form>
    </div>
  );
}
