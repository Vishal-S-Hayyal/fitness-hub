import React, { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, ChevronUp, Mic, MicOff, Plus, RotateCcw, Sparkles, SquarePen, X } from "lucide-react";
import { apiFetch } from "../lib/api";

interface ChatActionBadge {
  kind: "added_meal" | "updated_meal" | "deleted_meal" | "added_water" | "error";
  label: string;
}

interface PendingImg {
  base64: string;
  mimeType: string;
  name: string;
  dataUrl: string;
}

interface ChatMsg {
  id: number;
  role: "user" | "assistant";
  content: string;
  has_image?: number;
  draft_json?: string | null;
  failed?: boolean;
  errorText?: string;
  retryImg?: PendingImg | null;
  retryModel?: string;
  clientMessageId?: string;
}

function parseActions(draftJson?: string | null): ChatActionBadge[] {
  if (!draftJson) return [];
  try {
    const parsed = JSON.parse(draftJson) as { actions?: ChatActionBadge[] };
    return Array.isArray(parsed.actions) ? parsed.actions : [];
  } catch {
    return [];
  }
}

function renderInline(text: string): React.ReactNode[] {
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

function renderMarkdown(md: string) {
  const lines = md.split("\n");
  const blocks: React.ReactNode[] = [];
  let tableBuf: string[] = [];

  const parseNum = (s?: string) => {
    if (!s) return 0;
    const m = s.replace(/\*/g, "").replace(/,/g, "").match(/-?\d+(\.\d+)?/);
    return m ? Number(m[0]) : 0;
  };

  const flushTable = (key: number) => {
    if (tableBuf.length < 2) {
      tableBuf.forEach((l, i) =>
        blocks.push(<p key={`p-${key}-${i}`} className="text-[15.5px] leading-relaxed">{renderInline(l)}</p>)
      );
      tableBuf = [];
      return;
    }
    const rows = tableBuf
      .filter((l) => !/^\|?\s*[-:| ]+\|?\s*$/.test(l))
      .map((l) => l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
    const [head, ...body] = rows;
    const lowerHead = head.map((h) => h.replace(/\*/g, "").toLowerCase());
    const idxKcal = lowerHead.findIndex((h) => h.includes("kcal") || h.includes("cal"));
    const idxP = lowerHead.findIndex((h) => h.includes("prot"));
    const idxC = lowerHead.findIndex((h) => h.includes("carb"));
    const idxF = lowerHead.findIndex((h) => h.startsWith("fat") || h.includes(" fat"));
    const idxFib = lowerHead.findIndex((h) => h.includes("fib"));

    if (idxKcal >= 0 && idxP >= 0 && idxC >= 0 && idxF >= 0 && body.length > 0) {
      const items = body
        .filter((r) => !r[0]?.replace(/\*/g, "").toUpperCase().includes("TOTAL"))
        .map((r) => {
          const rawName = r[0].replace(/\*/g, "").trim();
          const parenMatch = rawName.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
          return {
            title: parenMatch ? parenMatch[1].trim() : rawName,
            note: parenMatch ? `(${parenMatch[2].trim()})` : "",
            kcal: parseNum(r[idxKcal]),
            p: parseNum(r[idxP]),
            c: parseNum(r[idxC]),
            f: parseNum(r[idxF]),
            fib: idxFib >= 0 ? parseNum(r[idxFib]) : 0
          };
        });
      const totalRow = body.find((r) => r[0]?.replace(/\*/g, "").toUpperCase().includes("TOTAL"));
      const totKcal = totalRow ? parseNum(totalRow[idxKcal]) : items.reduce((s, x) => s + x.kcal, 0);
      const totP = totalRow ? parseNum(totalRow[idxP]) : items.reduce((s, x) => s + x.p, 0);
      const totC = totalRow ? parseNum(totalRow[idxC]) : items.reduce((s, x) => s + x.c, 0);
      const totF = totalRow ? parseNum(totalRow[idxF]) : items.reduce((s, x) => s + x.f, 0);
      const totFib = totalRow && idxFib >= 0 ? parseNum(totalRow[idxFib]) : items.reduce((s, x) => s + x.fib, 0);

      const tableStartIdx = Math.max(0, key - tableBuf.length);
      const preamble = lines.slice(0, tableStartIdx).join(" ").toLowerCase();
      const istNow = new Date(Date.now() + 5.5 * 3600 * 1000);
      const shortDate = istNow.toLocaleDateString("en-IN", { month: "short", day: "numeric", timeZone: "UTC" });
      const explicitFullDay =
        preamble.includes("full day") ||
        preamble.includes("all meals") ||
        preamble.includes("day breakdown") ||
        preamble.includes("day summary");
      const isFullDay = explicitFullDay || items.length >= 5;
      const heading = isFullDay
        ? `Full Day Breakdown · ${shortDate}`
        : items.length === 1 && items[0]?.title
        ? `${items[0].title} · ${shortDate}`
        : `Macro Breakdown · ${shortDate}`;
      const fmtG = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}g`;

      blocks.push(
        <div
          key={`mc-${key}`}
          className="rounded-3xl p-4 space-y-3 border border-white/10 shadow-lg"
          style={{ background: "linear-gradient(180deg, #16181a 0%, #101214 100%)" }}
        >
          <div className="space-y-0.5 px-0.5">
            <div className="text-[10.5px] font-bold uppercase tracking-[0.08em]" style={{ color: "#2dd4bf" }}>
              {isFullDay ? "FULL DAY SUMMARY" : "MACRO BREAKDOWN"}
            </div>
            <div className="text-[18px] font-extrabold tracking-tight text-white leading-tight">
              {heading}
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 overflow-hidden bg-white/[0.025]">
            <div
              className="grid items-center px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-white/50 border-b border-white/10"
              style={{ gridTemplateColumns: "1.9fr 0.72fr 0.72fr 0.75fr 0.72fr 0.72fr" }}
            >
              <span>Item</span>
              <span className="text-right">Kcal</span>
              <span className="text-right">Prot</span>
              <span className="text-right">Carb</span>
              <span className="text-right">Fat</span>
              <span className="text-right">Fib</span>
            </div>
            {items.map((it, idx) => (
              <div
                key={idx}
                className="grid items-center px-3 py-2.5 text-[12px] tabular border-b border-white/[0.07] last:border-0"
                style={{ gridTemplateColumns: "1.9fr 0.72fr 0.72fr 0.75fr 0.72fr 0.72fr" }}
              >
                <div className="min-w-0 pr-2">
                  <div className="font-semibold text-white/95 leading-snug">{it.title}</div>
                  {it.note && <div className="text-[10.5px] text-white/45 leading-tight mt-0.5">{it.note}</div>}
                </div>
                <span className="text-right text-white/90 font-medium">{Math.round(it.kcal)}</span>
                <span className="text-right text-white/85">{fmtG(it.p)}</span>
                <span className="text-right text-white/85">{fmtG(it.c)}</span>
                <span className="text-right text-white/85">{fmtG(it.f)}</span>
                <span className="text-right text-white/80">{fmtG(it.fib)}</span>
              </div>
            ))}
          </div>

          <div className="rounded-2xl p-[1.5px]" style={{ background: "linear-gradient(90deg, #f59e0b 0%, #2dd4bf 100%)" }}>
            <div
              className="rounded-[14.5px] grid items-center px-3 py-2.5 text-[12px] font-extrabold tabular"
              style={{
                gridTemplateColumns: "1.9fr 0.72fr 0.72fr 0.75fr 0.72fr 0.72fr",
                background: "linear-gradient(90deg, #272014 0%, #112625 100%)"
              }}
            >
              <span className="uppercase tracking-wide text-white">Total</span>
              <span className="text-right" style={{ color: "#fbbf24" }}>{Math.round(totKcal)}</span>
              <span className="text-right" style={{ color: "#2dd4bf" }}>{fmtG(totP)}</span>
              <span className="text-right text-white">{fmtG(totC)}</span>
              <span className="text-right text-white">{fmtG(totF)}</span>
              <span className="text-right text-white">{fmtG(totFib)}</span>
            </div>
          </div>
        </div>
      );
      tableBuf = [];
      return;
    }

    blocks.push(
      <div key={`t-${key}`} className="overflow-x-auto">
        <table className="w-full text-[13px] border-collapse">
          <thead>
            <tr>{head.map((h, i) => <th key={i} className="text-left py-1.5 pr-3 border-b border-[var(--border)]">{renderInline(h)}</th>)}</tr>
          </thead>
          <tbody>
            {body.map((r, ri) => (
              <tr key={ri}>
                {r.map((c, ci) => <td key={ci} className="py-1.5 pr-3 border-b border-[var(--border)]/50">{renderInline(c)}</td>)}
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
      return;
    }
    if (tableBuf.length) flushTable(idx);
    if (!trimmed) return;

    const hMatch = trimmed.match(/^#{1,4}\s+(.*)$/);
    if (hMatch) {
      blocks.push(<div key={`h-${idx}`} className="text-[15.5px] font-bold tracking-tight pt-1.5">{renderInline(hMatch[1])}</div>);
      return;
    }
    const bMatch = trimmed.match(/^[-•*]\s+(.*)$/);
    if (bMatch) {
      blocks.push(
        <div key={`b-${idx}`} className="flex items-start gap-2.5 pl-0.5 text-[15.5px] leading-relaxed">
          <span className="mt-2.5 w-1.5 h-1.5 rounded-full bg-[var(--muted)] shrink-0" />
          <div className="min-w-0 flex-1">{renderInline(bMatch[1])}</div>
        </div>
      );
      return;
    }
    blocks.push(<p key={`l-${idx}`} className="text-[15.5px] leading-relaxed">{renderInline(trimmed)}</p>);
  });
  if (tableBuf.length) flushTable(lines.length);
  return <div className="space-y-2.5">{blocks}</div>;
}

const MODELS = [
  { id: "", label: "Auto", desc: "3.8 Flash + fallback" },
  { id: "gemini-3.8-flash", label: "3.8 Flash", desc: "Fast & smart" },
  { id: "gemini-helium", label: "Helium", desc: "Deepest reasoning" },
  { id: "gemini-3.5-flash-lite", label: "3.5 Lite", desc: "Fastest" }
];

export default function CoachPage({
  onLogged,
  keyboardOpen = false,
  onTypingChange
}: {
  onLogged: () => void;
  keyboardOpen?: boolean;
  onTypingChange?: (open: boolean) => void;
}) {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [img, setImg] = useState<PendingImg | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>(() => {
    try { return localStorage.getItem("fh_coach_model") || ""; } catch { return ""; }
  });
  const [modelOpen, setModelOpen] = useState(false);
  const [lastModelUsed, setLastModelUsed] = useState<string | null>(null);
  const [confirmNewChat, setConfirmNewChat] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);

  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const cancelRecRef = useRef(false);

  const scrollToBottom = (instant = false) => {
    window.requestAnimationFrame(() => {
      endRef.current?.scrollIntoView({ behavior: instant ? "instant" : "smooth", block: "end" });
    });
  };

  const load = (instant = false) => {
    apiFetch<{ messages: ChatMsg[] }>("/api/coach/messages")
      .then((res) => {
        const remote = res.messages || [];
        setMessages((prev) => {
          const failedLocal = prev.filter((m) => m.failed);
          return failedLocal.length ? [...remote, ...failedLocal] : remote;
        });
        window.setTimeout(() => scrollToBottom(instant), 40);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load messages"));
  };

  const clearRecTimer = () => {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
  };

  const releaseMicStream = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  };

  const stopMic = (cancel = false) => {
    cancelRecRef.current = cancel;
    clearRecTimer();
    const rec = mediaRecRef.current;
    if (rec && rec.state !== "inactive") {
      try { rec.stop(); } catch { /* ignore */ }
    } else {
      releaseMicStream();
    }
    mediaRecRef.current = null;
    setListening(false);
    setRecSeconds(0);
  };

  useEffect(() => {
    load(true);
    return () => {
      stopMic(true);
      onTypingChange?.(false);
    };
  }, []);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(160, Math.max(26, el.scrollHeight))}px`;
  }, [input]);

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Audio recording isn't supported in this browser.");
      return;
    }
    setError(null);
    cancelRecRef.current = false;
    audioChunksRef.current = [];
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((m) =>
        MediaRecorder.isTypeSupported(m)
      ) || "";
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        const wasCancelled = cancelRecRef.current;
        const mimeType = rec.mimeType || mime || "audio/webm";
        const chunks = [...audioChunksRef.current];
        audioChunksRef.current = [];
        releaseMicStream();
        if (wasCancelled || chunks.length === 0) return;
        const blob = new Blob(chunks, { type: mimeType });
        if (blob.size < 400) return;
        setTranscribing(true);
        try {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("Could not read audio."));
            reader.readAsDataURL(blob);
          });
          const audioBase64 = dataUrl.split(",")[1] || "";
          const out = await apiFetch<{ text: string }>("/api/coach/transcribe", {
            method: "POST",
            body: JSON.stringify({ audioBase64, mimeType })
          });
          if (out.text?.trim()) {
            setInput((prev) => (prev.trim() ? `${prev.trim()} ${out.text.trim()}` : out.text.trim()));
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : "Transcription failed");
        } finally {
          setTranscribing(false);
        }
      };
      mediaRecRef.current = rec;
      rec.start(250);
      setListening(true);
      setRecSeconds(0);
      recTimerRef.current = window.setInterval(() => setRecSeconds((s) => s + 1), 1000);
    } catch {
      releaseMicStream();
      setError("Microphone permission denied.");
    }
  };

  const toggleMic = () => {
    if (transcribing) return;
    if (listening) stopMic(false);
    else void startRecording();
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const [meta, base64] = dataUrl.split(",");
      const mimeType = meta?.match(/data:([^;]+);/)?.[1] || "image/jpeg";
      setImg({ base64, mimeType, name: file.name, dataUrl });
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleNewChat = async () => {
    if (!confirmNewChat) {
      setConfirmNewChat(true);
      return;
    }
    setConfirmNewChat(false);
    try {
      await apiFetch("/api/coach/reset", { method: "POST" });
      setMessages([]);
      setLastModelUsed(null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not clear chat");
    }
  };

  const makeClientId = () =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `cm_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const reconcileAfterDrop = async (tempId: number, prompt: string, prevMaxId: number): Promise<boolean> => {
    for (let attempt = 0; attempt < 12; attempt++) {
      try {
        const res = await apiFetch<{ messages: ChatMsg[] }>("/api/coach/messages");
        const remote = res.messages || [];
        const newer = remote.filter((m) => m.id > prevMaxId);
        const sawUser = newer.some((m) => m.role === "user" && m.content.trim() === prompt.trim());
        if (sawUser) {
          setMessages(remote);
          window.setTimeout(() => scrollToBottom(false), 30);
          const last = newer[newer.length - 1];
          if (last && last.role === "assistant") {
            return true;
          }
        } else if (attempt === 0) {
          // Prompt didn't reach the server — let user retry immediately
          return false;
        }
      } catch {
        // Still offline — if first check fails, stop waiting and show Retry
        if (attempt === 0) return false;
      }
      await new Promise((r) => window.setTimeout(r, 2500));
    }
    return false;
  };

  const send = async (retryMsg?: ChatMsg) => {
    if (sending) return;
    const isRetry = Boolean(retryMsg);
    const text = isRetry ? retryMsg!.content : input.trim();
    const currentImg = isRetry ? retryMsg!.retryImg ?? null : img;
    const modelToUse = isRetry ? retryMsg!.retryModel : (selectedModel || undefined);
    if (!text && !currentImg) return;
    const prompt = text || "Analyze this photo.";
    const tempId = isRetry ? retryMsg!.id : -Date.now();
    const clientMessageId = isRetry && retryMsg!.clientMessageId ? retryMsg!.clientMessageId : makeClientId();
    const prevMaxId = messages.reduce((max, m) => (m.id > max ? m.id : max), 0);

    if (!isRetry) {
      setInput("");
      setImg(null);
    }
    setError(null);
    setSending(true);
    setModelOpen(false);
    setMessages((prev) =>
      isRetry
        ? prev.map((m) => (m.id === tempId ? { ...m, failed: false, errorText: undefined, clientMessageId } : m))
        : [...prev, { id: tempId, role: "user", content: prompt, has_image: currentImg ? 1 : 0, retryImg: currentImg, retryModel: modelToUse, clientMessageId }]
    );
    window.setTimeout(() => scrollToBottom(false), 30);

    try {
      const out = await apiFetch<{
        reply: string;
        actions?: ChatActionBadge[];
        modelUsed?: string;
      }>("/api/coach/chat", {
        method: "POST",
        body: JSON.stringify({
          message: prompt,
          imageBase64: currentImg?.base64,
          imageMimeType: currentImg?.mimeType,
          model: modelToUse,
          clientMessageId
        })
      });
      if (out.modelUsed) setLastModelUsed(out.modelUsed);
      if (out.actions?.length) onLogged();
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      load(false);
    } catch (err) {
      const recovered = await reconcileAfterDrop(tempId, prompt, prevMaxId);
      if (recovered) {
        onLogged();
        return;
      }
      const msg = err instanceof Error ? err.message : "Failed to fetch";
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempId
            ? { ...m, failed: true, errorText: msg, retryImg: currentImg, retryModel: modelToUse, clientMessageId }
            : m
        )
      );
      window.setTimeout(() => scrollToBottom(false), 30);
    } finally {
      setSending(false);
    }
  };

  const editFailedMessage = (m: ChatMsg) => {
    setInput(m.content);
    if (m.retryImg) setImg(m.retryImg);
    setMessages((prev) => prev.filter((x) => x.id !== m.id));
    window.setTimeout(() => textareaRef.current?.focus(), 40);
  };

  const dismissFailedMessage = (id: number) => {
    setMessages((prev) => prev.filter((x) => x.id !== id));
  };

  const curModel = MODELS.find((x) => x.id === selectedModel) || MODELS[0];

  return (
    <div className="min-h-[calc(100vh-140px)] flex flex-col pb-40">
      {/* Minimal Gemini-style top action row */}
      <div className="flex items-center justify-end pb-2">
        <button
          type="button"
          onClick={handleNewChat}
          onBlur={() => setConfirmNewChat(false)}
          className={`h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer border transition-colors ${
            confirmNewChat
              ? "bg-[var(--rose)] text-white border-transparent"
              : "bg-[var(--surface)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--text)]"
          }`}
        >
          <SquarePen className="w-3.5 h-3.5" />
          {confirmNewChat ? "Tap to clear" : "New chat"}
        </button>
      </div>

      {/* Empty Welcome Screen (clean Gemini canvas) */}
      {messages.length === 0 && !sending && (
        <div className="flex-1 flex flex-col items-center justify-center text-center py-16 space-y-2">
          <div
            className="w-12 h-12 rounded-2xl inline-flex items-center justify-center mb-1"
            style={{ background: "linear-gradient(135deg, rgba(59,130,246,0.22), rgba(45,212,191,0.22))" }}
          >
            <Sparkles className="w-6 h-6 text-[#60a5fa]" />
          </div>
          <h1 className="text-[26px] font-bold tracking-tight">Hi Vishal</h1>
          <p className="text-[15px] text-[var(--muted)]">Ask anything, log a meal, or update one.</p>
        </div>
      )}

      {/* Clean Gemini Conversation Thread */}
      <div className="space-y-6">
        {messages.map((m) => {
          if (m.role === "user") {
            return (
              <div key={m.id} className="flex flex-col items-end gap-1.5">
                <div
                  className={`max-w-[84%] rounded-[22px] rounded-br-md px-4 py-2.5 text-[var(--text)] text-[15.5px] leading-snug ${
                    m.failed
                      ? "bg-[var(--surface-2)] border border-[var(--rose)]/60"
                      : "bg-[var(--surface-2)]"
                  }`}
                >
                  {m.content}
                </div>
                {m.failed && (
                  <div className="flex flex-wrap items-center justify-end gap-1.5 max-w-[88%] pr-1">
                    <span className="text-[11.5px] text-[var(--rose)] truncate max-w-[180px]">
                      {m.errorText || "Failed to send"}
                    </span>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void send(m)}
                      className="h-6 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer border border-[var(--rose)]/40 bg-[var(--rose)]/12 text-[var(--rose)] hover:bg-[var(--rose)]/20 disabled:opacity-40"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={() => editFailedMessage(m)}
                      className="h-6 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center cursor-pointer border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)]"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => dismissFailedMessage(m.id)}
                      className="w-6 h-6 rounded-full inline-flex items-center justify-center cursor-pointer border-0 bg-transparent text-[var(--muted)] hover:text-[var(--text)]"
                      aria-label="Dismiss failed message"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          }
          const actions = parseActions(m.draft_json);
          return (
            <div key={m.id} className="space-y-2.5">
              <div className="flex items-start gap-2.5">
                <span className="mt-1 w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 bg-[#3b82f6]/15 text-[#60a5fa]">
                  <Sparkles className="w-3.5 h-3.5" />
                </span>
                <div className="min-w-0 flex-1 space-y-2.5">
                  {renderMarkdown(m.content)}
                  {actions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {actions.map((a, idx) => {
                        const isErr = a.kind === "error" || a.kind === "deleted_meal";
                        return (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px] font-semibold"
                            style={{
                              background: isErr ? "rgba(251,113,133,0.14)" : "rgba(45,212,191,0.14)",
                              color: isErr ? "var(--rose)" : "var(--teal)"
                            }}
                          >
                            {a.kind === "error" ? <X className="w-3 h-3" /> : <Check className="w-3 h-3" />}
                            {a.label}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {sending && (
          <div className="flex items-center gap-2.5 text-[var(--muted)] animate-pulse">
            <span className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 bg-[#3b82f6]/15 text-[#60a5fa]">
              <Sparkles className="w-3.5 h-3.5" />
            </span>
            <span className="text-[14.5px]">Thinking…</span>
          </div>
        )}

        {error && (
          <div className="rounded-2xl border border-[var(--rose)]/40 bg-[var(--card)] px-3.5 py-2.5 text-[13px] text-[var(--rose)]">
            {error}
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Gemini-Style Floating Composer */}
      <div
        className="fixed left-1/2 -translate-x-1/2 w-full max-w-md z-20 px-3 pt-2 pb-2"
        style={{
          bottom: keyboardOpen
            ? "calc(6px + env(safe-area-inset-bottom, 0px))"
            : "calc(76px + env(safe-area-inset-bottom, 0px))",
          background: "linear-gradient(180deg, transparent 0%, var(--bg) 32%)"
        }}
      >
        <div
          className={`rounded-[26px] bg-[var(--card)] border px-3.5 pt-3 pb-2.5 shadow-xl space-y-2 ${
            listening ? "border-[var(--rose)] ring-2 ring-[var(--rose)]/20" : "border-[var(--border)]"
          }`}
        >
          {img && (
            <div className="relative inline-block">
              <img src={img.dataUrl} alt={img.name} className="w-14 h-14 object-cover rounded-xl border border-[var(--border)]" />
              <button
                type="button"
                onClick={() => setImg(null)}
                className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[var(--text)] text-[var(--surface)] inline-flex items-center justify-center cursor-pointer border-0"
                aria-label="Remove image"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onFocus={() => onTypingChange?.(true)}
            onBlur={() => window.setTimeout(() => onTypingChange?.(false), 140)}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder={
              transcribing
                ? "Transcribing…"
                : listening
                ? `Recording ${Math.floor(recSeconds / 60)}:${String(recSeconds % 60).padStart(2, "0")}…`
                : "Ask Gemini…"
            }
            className="w-full resize-none bg-transparent text-[15.5px] leading-snug text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none overflow-y-auto"
            style={{ minHeight: 26, maxHeight: 160 }}
          />

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 relative">
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onFile} />
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => fileRef.current?.click()}
                className="w-9 h-9 rounded-full bg-transparent hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer border-0"
                aria-label="Attach photo"
              >
                <Plus className="w-5 h-5" />
              </button>

              <div className="relative flex items-center gap-1.5">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setModelOpen((v) => !v)}
                  className="h-8 px-2.5 rounded-full bg-[var(--surface-2)]/80 hover:bg-[var(--surface-2)] text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer border border-[var(--border)] text-[var(--text)]"
                >
                  <span>{curModel.label}</span>
                  <ChevronUp className={`w-3.5 h-3.5 text-[var(--muted)] transition-transform ${modelOpen ? "" : "rotate-180"}`} />
                </button>
                {lastModelUsed && (
                  <span className="text-[10px] text-[var(--muted)] tabular truncate max-w-[78px]">
                    {lastModelUsed.replace(/^gemini-/, "")}
                  </span>
                )}
                {modelOpen && (
                  <div
                    className="absolute bottom-10 left-0 w-44 rounded-2xl border border-[var(--border)] shadow-2xl p-1.5 z-40 space-y-0.5"
                    style={{ background: "var(--card)" }}
                  >
                    {MODELS.map((opt) => {
                      const active = opt.id === selectedModel;
                      return (
                        <button
                          key={opt.id || "auto"}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setSelectedModel(opt.id);
                            try { localStorage.setItem("fh_coach_model", opt.id); } catch {}
                            setModelOpen(false);
                          }}
                          className="w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 cursor-pointer border-0"
                          style={{
                            background: active ? "var(--teal-soft)" : "transparent",
                            color: active ? "var(--teal)" : "var(--text)"
                          }}
                        >
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-bold leading-tight">{opt.label}</div>
                            <div className="text-[10.5px] text-[var(--muted)] truncate">{opt.desc}</div>
                          </div>
                          {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={transcribing}
                onMouseDown={(e) => e.preventDefault()}
                onClick={toggleMic}
                className={`h-9 rounded-full inline-flex items-center justify-center gap-1.5 cursor-pointer border-0 transition-all disabled:opacity-50 ${
                  listening
                    ? "px-3 bg-[var(--rose)] text-white animate-pulse text-[12px] font-bold tabular"
                    : transcribing
                    ? "px-3 bg-[var(--surface-2)] text-[var(--teal)] text-[11.5px] font-bold"
                    : "w-9 bg-transparent hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]"
                }`}
                aria-label="Voice input"
              >
                {transcribing ? "…" : listening ? <><MicOff className="w-4 h-4" />{Math.floor(recSeconds / 60)}:{String(recSeconds % 60).padStart(2, "0")}</> : <Mic className="w-4.5 h-4.5" />}
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void send()}
                disabled={sending || (!input.trim() && !img)}
                className="w-9 h-9 rounded-full bg-[#3b82f6] text-white inline-flex items-center justify-center cursor-pointer border-0 disabled:opacity-35 transition-opacity"
                aria-label="Send"
              >
                <ArrowUp className="w-4.5 h-4.5 stroke-[2.5]" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
