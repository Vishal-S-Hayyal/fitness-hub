import React, { useEffect, useRef, useState } from "react";
import { Camera, Check, Send } from "lucide-react";
import { apiFetch } from "../lib/api";

interface ChatMsg {
  id: number;
  role: "user" | "assistant";
  content: string;
  has_image?: number;
  draft_json?: string | null;
  confirmed?: number;
}

function renderSimpleMarkdown(md: string) {
  // Minimal safe table + bold + newline renderer (no raw HTML injection!)
  const lines = md.split("\n");
  const blocks: React.ReactNode[] = [];
  let tableBuf: string[] = [];

  const flushTable = (key: number) => {
    if (tableBuf.length < 2) {
      tableBuf.forEach((l, i) => blocks.push(<p key={`p-${key}-${i}`} className="text-[14px] leading-relaxed">{l}</p>));
      tableBuf = [];
      return;
    }
    const rows = tableBuf
      .filter((l) => !/^\|?\s*[-:| ]+\|?\s*$/.test(l))
      .map((l) => l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
    const [head, ...body] = rows;
    blocks.push(
      <div key={`t-${key}`} className="overflow-x-auto">
        <table className="text-[13px]">
          <thead>
            <tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {body.map((r, ri) => (
              <tr key={ri} className={r[0]?.toUpperCase().includes("TOTAL") ? "font-bold text-[var(--accent)]" : ""}>
                {r.map((c, ci) => <td key={ci}>{c}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
    tableBuf = [];
  };

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      tableBuf.push(trimmed);
    } else {
      if (tableBuf.length) flushTable(idx);
      if (trimmed) {
        const formatted = trimmed.split(/(\*\*[^*]+\*\*)/g).map((part, pi) =>
          part.startsWith("**") && part.endsWith("**")
            ? <strong key={pi}>{part.slice(2, -2)}</strong>
            : <span key={pi}>{part}</span>
        );
        blocks.push(<p key={`l-${idx}`} className="text-[14px] leading-relaxed">{formatted}</p>);
      }
    }
  });
  if (tableBuf.length) flushTable(lines.length);
  return <div className="coach-md space-y-2">{blocks}</div>;
}

export default function CoachPage({ onLogged }: { onLogged: () => void }) {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [img, setImg] = useState<{ base64: string; mimeType: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => {
    apiFetch<{ messages: ChatMsg[] }>("/api/coach/messages")
      .then((res) => setMessages(res.messages))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load chat"));
  };
  useEffect(() => { load(); }, []);

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const [meta, base64] = dataUrl.split(",");
      const mimeType = meta?.match(/data:([^;]+);/)?.[1] || "image/jpeg";
      setImg({ base64, mimeType, name: file.name });
    };
    reader.readAsDataURL(file);
  };

  const send = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    setInput("");
    const currentImg = img;
    setImg(null);
    try {
      await apiFetch("/api/coach/chat", {
        method: "POST",
        body: JSON.stringify({
          message: text,
          imageBase64: currentImg?.base64,
          imageMimeType: currentImg?.mimeType
        })
      });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Coach error");
    } finally {
      setSending(false);
    }
  };

  const confirmDraft = async (msgId: number) => {
    setConfirmingId(msgId);
    setError(null);
    try {
      await apiFetch(`/api/coach/confirm/${msgId}`, { method: "POST" });
      load();
      onLogged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not confirm & save");
    } finally {
      setConfirmingId(null);
    }
  };

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">AI Health Coach</h1>
        <p className="text-[13px] text-[var(--muted)]">Grounded in your live D1 history · meals, water &amp; plan edits with 1-tap confirm.</p>
      </div>

      {error && <div className="rounded-xl border border-[var(--rose)]/50 bg-[var(--card)] p-3 text-[13px] text-[var(--rose)]">{error}</div>}

      {/* Quick Prompts */}
      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
        {[
          "Compare my sleep & HRV vs 14-day average",
          "How am I tracking across steps, protein & water?",
          "Summarize my recent workouts",
          "Log 500ml water",
          "Do I need soaked chia seeds tonight?"
        ].map((q) => (
          <button
            key={q}
            onClick={() => send(q)}
            className="whitespace-nowrap px-3.5 py-2 rounded-full border border-[var(--border)] bg-[var(--card)] text-[13px] hover:border-[var(--accent)] cursor-pointer"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Chat Messages */}
      <div className="space-y-3 min-h-[260px]">
        {messages.length === 0 && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 text-[14px] text-[var(--muted)] leading-relaxed">
            Try asking <em>"Compare my sleep &amp; HRV vs 14-day average"</em>, typing <em>"Had 2 boiled eggs, 1 bowl dal, and 500ml water"</em>, or tapping the camera button to upload a <strong>Choix Bowl / menu board photo</strong>. I'll wait for your 1-tap confirmation before writing anything!
          </div>
        )}
        {messages.map((m) => {
          let draft: Record<string, unknown> | null = null;
          if (m.draft_json) {
            try { draft = JSON.parse(m.draft_json) as Record<string, unknown>; } catch { draft = null; }
          }
          return (
            <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[92%] rounded-2xl p-4 border space-y-2.5 ${
                m.role === "user"
                  ? "bg-[var(--card-2)] border-[var(--accent)]/40"
                  : "bg-[var(--card)] border-[var(--border)]"
              }`}>
                {renderSimpleMarkdown(m.content)}
                {draft && (
                  <div className="rounded-xl p-3 border border-[var(--accent)]/50 bg-[var(--card-2)] space-y-2">
                    <div className="text-[13px] font-bold text-[var(--accent)]">
                      {m.confirmed === 1 ? "Confirmed & Saved ✓" : "Draft Ready — Review & Confirm"}
                    </div>
                    {m.confirmed !== 1 && (
                      <button
                        disabled={confirmingId === m.id}
                        onClick={() => confirmDraft(m.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--accent)] text-[#04140e] text-[13px] font-bold cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-4 h-4" />
                        {confirmingId === m.id ? "Saving…" : "Confirm & Save to Google Health + D1"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Composer */}
      <div className="sticky bottom-16 bg-[var(--bg)]/95 backdrop-blur pt-2 space-y-1.5">
        {img && (
          <div className="text-[13px] px-3 py-1 rounded-lg bg-[var(--card)] border border-[var(--accent)]/40 flex items-center justify-between">
            <span>Photo attached: {img.name}</span>
            <button onClick={() => setImg(null)} className="text-[var(--rose)] font-bold cursor-pointer">Remove</button>
          </div>
        )}
        <div className="flex items-center gap-2">
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onFile} />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="p-2.5 rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--muted)] hover:text-[var(--accent)] cursor-pointer"
            title="Attach Choix / Meal Photo"
          >
            <Camera className="w-5 h-5" />
          </button>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder="Describe meal, water, workout, or swap plan…"
            className="flex-1 px-3.5 py-2.5 rounded-xl border border-[var(--border)] bg-[var(--card)] text-sm"
          />
          <button
            onClick={() => send()}
            disabled={sending || !input.trim()}
            className="p-2.5 rounded-xl bg-[var(--accent)] text-[#04140e] cursor-pointer disabled:opacity-50"
          >
            <Send className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
