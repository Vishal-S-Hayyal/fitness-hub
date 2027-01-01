import React, { useEffect, useRef, useState } from "react";
import { Camera, Check, Send, Sparkles } from "lucide-react";
import { apiFetch } from "../lib/api";

interface ChatMsg {
  id: number;
  role: "user" | "assistant";
  content: string;
  has_image?: number;
  draft_json?: string | null;
  confirmed?: number;
}

function renderInline(text: string): React.ReactNode[] {
  // Parse **bold**, *italic*, and `code` cleanly without HTML injection
  const tokens = text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`)/g);
  return tokens.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={i} className="font-semibold text-[var(--text)]">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={i} className="italic text-[var(--muted)]">{part.slice(1, -1)}</em>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={i} className="px-1.5 py-0.5 rounded bg-[var(--surface-2)] text-[12.5px] font-mono">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

function renderSimpleMarkdown(md: string) {
  const lines = md.split("\n");
  const blocks: React.ReactNode[] = [];
  let tableBuf: string[] = [];

  const flushTable = (key: number) => {
    if (tableBuf.length < 2) {
      tableBuf.forEach((l, i) =>
        blocks.push(<p key={`p-${key}-${i}`} className="text-[15px] leading-relaxed">{renderInline(l)}</p>)
      );
      tableBuf = [];
      return;
    }
    const rows = tableBuf
      .filter((l) => !/^\|?\s*[-:| ]+\|?\s*$/.test(l))
      .map((l) => l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
    const [head, ...body] = rows;
    blocks.push(
      <div key={`t-${key}`} className="overflow-x-auto -mx-1 px-1">
        <table>
          <thead>
            <tr>{head.map((h, i) => <th key={i}>{renderInline(h)}</th>)}</tr>
          </thead>
          <tbody>
            {body.map((r, ri) => {
              const isTotal = r[0]?.replace(/\*/g, "").toUpperCase().includes("TOTAL");
              return (
                <tr key={ri} className={isTotal ? "font-bold text-[var(--teal)] bg-[var(--teal-tint)]/60" : ""}>
                  {r.map((c, ci) => <td key={ci}>{renderInline(c)}</td>)}
                </tr>
              );
            })}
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
      return;
    }
    if (tableBuf.length) flushTable(idx);
    if (!trimmed) return;

    const headingMatch = trimmed.match(/^#{1,4}\s+(.*)$/);
    if (headingMatch) {
      blocks.push(
        <div key={`h-${idx}`} className="text-[14.5px] font-bold tracking-tight pt-2 text-[var(--text)]">
          {renderInline(headingMatch[1])}
        </div>
      );
      return;
    }

    const bulletMatch = trimmed.match(/^[-•*]\s+(.*)$/);
    if (bulletMatch) {
      blocks.push(
        <div key={`b-${idx}`} className="flex items-start gap-2 pl-1 text-[15px] leading-relaxed">
          <span className="mt-2 w-1.5 h-1.5 rounded-full bg-[var(--teal)] shrink-0 opacity-80" />
          <div className="min-w-0 flex-1">{renderInline(bulletMatch[1])}</div>
        </div>
      );
      return;
    }

    blocks.push(
      <p key={`l-${idx}`} className="text-[15px] leading-relaxed">
        {renderInline(trimmed)}
      </p>
    );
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
    <div className="space-y-4 pb-24">
      {error && (
        <div className="rounded-2xl border border-[var(--rose)]/40 bg-[var(--card)] p-3.5 text-[13px] text-[var(--rose)]">
          {error}
        </div>
      )}

      {/* Gemini-style Conversation Thread */}
      <div className="space-y-6 min-h-[240px]">
        {messages.length === 0 && !sending && (
          <div className="pt-12 text-center space-y-2">
            <div className="w-11 h-11 mx-auto rounded-full inline-flex items-center justify-center" style={{ background: "var(--teal-soft)", color: "var(--teal)" }}>
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="text-[18px] font-bold tracking-tight">Ask your coach</div>
            <p className="text-[14px] text-[var(--muted)] max-w-[260px] mx-auto">
              Chat naturally about your data, or send a meal log or photo.
            </p>
          </div>
        )}
        {messages.map((m) => {
          let draft: Record<string, unknown> | null = null;
          if (m.draft_json) {
            try { draft = JSON.parse(m.draft_json) as Record<string, unknown>; } catch { draft = null; }
          }

          if (m.role === "user") {
            return (
              <div key={m.id} className="ios-msg flex justify-end">
                <div className="max-w-[82%] rounded-3xl rounded-br-md px-4 py-2.5 bg-[var(--card-2)] text-[15px] leading-relaxed text-[var(--text)]">
                  {m.content}
                </div>
              </div>
            );
          }

          return (
            <div key={m.id} className="ios-msg flex items-start gap-2.5">
              <div
                className="w-6 h-6 mt-0.5 rounded-full inline-flex items-center justify-center shrink-0"
                style={{ background: "var(--teal-soft)", color: "var(--teal)" }}
                aria-hidden="true"
              >
                <Sparkles className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0 flex-1 space-y-3">
                {renderSimpleMarkdown(m.content)}
                {draft && (
                  <div className="rounded-2xl p-3.5 border border-[var(--teal)]/40 bg-[var(--surface)] space-y-2.5">
                    <div className="text-[13px] font-bold text-[var(--teal)]">
                      {m.confirmed === 1 ? "Confirmed & Saved ✓" : "Ready to log — confirm?"}
                    </div>
                    {m.confirmed !== 1 && (
                      <button
                        disabled={confirmingId === m.id}
                        onClick={() => confirmDraft(m.id)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[var(--teal)] text-[#04140e] text-[13px] font-bold cursor-pointer disabled:opacity-50 border-0"
                      >
                        <Check className="w-4 h-4" />
                        {confirmingId === m.id ? "Saving…" : "Confirm & Save"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {sending && (
          <div className="ios-msg flex items-center gap-2.5">
            <div
              className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 animate-pulse"
              style={{ background: "var(--teal-soft)", color: "var(--teal)" }}
            >
              <Sparkles className="w-3.5 h-3.5" />
            </div>
            <span className="text-[14.5px] text-[var(--muted)] animate-pulse">Thinking…</span>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Fixed Opaque Composer docked cleanly above Bottom Tab Bar (zero overlap!) */}
      <div
        className="fixed left-1/2 -translate-x-1/2 w-full max-w-md z-20 px-3 py-2.5 border-t border-[var(--border)] space-y-1.5"
        style={{
          bottom: "calc(62px + env(safe-area-inset-bottom, 0px))",
          background: "var(--bg)"
        }}
      >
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
            className="w-11 h-11 rounded-full border border-[var(--border)] bg-[var(--card)] text-[var(--muted)] hover:text-[var(--accent)] inline-flex items-center justify-center shrink-0 cursor-pointer"
            title="Attach Photo"
          >
            <Camera className="w-5 h-5" />
          </button>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder="Message coach…"
            className="flex-1 h-11 px-4 rounded-full border border-[var(--border)] bg-[var(--card)] text-[14px] focus:outline-none focus:border-[var(--accent)]"
          />
          <button
            onClick={send}
            disabled={sending || !input.trim()}
            className="w-11 h-11 rounded-full bg-[var(--accent)] text-[#04140e] inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Send className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
