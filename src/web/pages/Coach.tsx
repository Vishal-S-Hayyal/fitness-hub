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

function formatCoachError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : fallback;
  if (raw.includes("<html") || raw.includes("ns-template-wrap") || (raw.includes("403") && raw.includes("<"))) {
    return "Blocked by network/proxy (HTTP 403). Try on mobile data or outside corporate proxy.";
  }
  return raw;
}

export default function CoachPage({ onLogged }: { onLogged: () => void }) {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [img, setImg] = useState<{ base64: string; mimeType: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const load = () => {
    apiFetch<{ messages: ChatMsg[] }>("/api/coach/messages")
      .then((res) => setMessages(res.messages))
      .catch((e) => setError(formatCoachError(e, "Failed to load chat")));
  };
  useEffect(() => { load(); }, []);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, sending]);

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

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    setInput("");
    const currentImg = img;
    setImg(null);
    const tempId = -Date.now();
    setMessages((prev) => [...prev, { id: tempId, role: "user", content: text, has_image: currentImg ? 1 : 0 }]);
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
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setError(formatCoachError(err, "Coach error"));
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
      setError(formatCoachError(err, "Could not confirm & save"));
    } finally {
      setConfirmingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-[13px] text-[var(--muted)]">
        Grounded in your live D1 history · meals, water &amp; plan edits with 1-tap confirm.
      </p>

      {error && (
        <div className="rounded-2xl border border-[var(--rose)]/40 bg-[var(--card)] p-3.5 text-[13px] text-[var(--rose)]">
          {error}
        </div>
      )}

      {/* Chat Messages */}
      <div className="space-y-3 min-h-[280px]">
        {messages.length === 0 && !sending && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 text-[14px] text-[var(--muted)] leading-relaxed">
            Ask anything about your health data, log meals or water, or tap the camera button to upload a <strong>Choix Bowl / menu photo</strong>. I'll wait for your confirmation before saving anything.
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
        {sending && (
          <div className="flex justify-start">
            <div className="rounded-2xl px-4 py-3 border border-[var(--border)] bg-[var(--card)] text-[14px] text-[var(--muted)] animate-pulse">
              Coach is thinking…
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <div className="sticky bottom-[74px] bg-[var(--bg)]/95 backdrop-blur pt-2 pb-1 space-y-1.5">
        {img && (
          <div className="text-[13px] px-3 py-1.5 rounded-xl bg-[var(--card)] border border-[var(--accent)]/40 flex items-center justify-between">
            <span className="truncate">Photo attached: {img.name}</span>
            <button onClick={() => setImg(null)} className="text-[var(--rose)] font-bold cursor-pointer shrink-0 ml-2">Remove</button>
          </div>
        )}
        <div className="flex items-center gap-2">
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onFile} />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="w-11 h-11 rounded-2xl border border-[var(--border)] bg-[var(--card)] text-[var(--muted)] hover:text-[var(--accent)] inline-flex items-center justify-center shrink-0 cursor-pointer"
            title="Attach Choix / Meal Photo"
          >
            <Camera className="w-5 h-5" />
          </button>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder="Message coach…"
            className="flex-1 h-11 px-4 rounded-2xl border border-[var(--border)] bg-[var(--card)] text-[14px]"
          />
          <button
            onClick={send}
            disabled={sending || !input.trim()}
            className="w-11 h-11 rounded-2xl bg-[var(--accent)] text-[#04140e] inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Send className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
