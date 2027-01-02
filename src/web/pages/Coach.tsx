import React, { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  MessageSquare,
  Mic,
  MicOff,
  Plus,
  RotateCcw,
  Sparkles,
  SquarePen,
  Trash2,
  X
} from "lucide-react";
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
  conversation_id?: string | null;
  request_id?: string | null;
  role: "user" | "assistant";
  content: string;
  has_image?: number;
  draft_json?: string | null;
  status?: string | null;
  model_used?: string | null;
  created_at?: string;
  // Client-only unsent state (when prompt never reached server)
  localOnly?: boolean;
  failed?: boolean;
  errorText?: string;
  retryImg?: PendingImg | null;
  retryModel?: string;
}

interface ActiveRequest {
  requestId: string;
  conversationId: string;
  status: "accepted" | "generating" | "completed" | "failed" | "interrupted";
  modelRequested?: string | null;
  modelUsed?: string | null;
  userMessageId?: number | null;
  assistantMessageId?: number | null;
  error?: { code: string; message: string } | null;
}

interface CoachRequestView {
  requestId: string;
  conversationId: string;
  status: "accepted" | "generating" | "completed" | "failed" | "interrupted";
  modelRequested: string | null;
  modelUsed: string | null;
  userMessage: ChatMsg | null;
  assistantMessage: ChatMsg | null;
  actions: ChatActionBadge[];
  error: { code: string; message: string } | null;
}

interface ConversationSummary {
  id: string;
  title: string;
  status: string;
  message_count: number;
  storage_bytes: number;
  created_at: string;
  updated_at: string;
}

interface StorageStats {
  conversations: number;
  messages: number;
  contentBytes: number;
  metaBytes: number;
  totalBytes: number;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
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

function makeRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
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

const CONV_STORAGE_KEY = "fh_coach_conv_id";

export default function CoachPage({
  onLogged,
  keyboardOpen = false,
  onTypingChange
}: {
  onLogged: () => void;
  keyboardOpen?: boolean;
  onTypingChange?: (open: boolean) => void;
}) {
  const [conversationId, setConversationId] = useState<string>(() => {
    try { return localStorage.getItem(CONV_STORAGE_KEY) || "default"; } catch { return "default"; }
  });
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [storage, setStorage] = useState<StorageStats | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [activeRequests, setActiveRequests] = useState<ActiveRequest[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [img, setImg] = useState<PendingImg | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>(() => {
    try { return localStorage.getItem("fh_coach_model") || ""; } catch { return ""; }
  });
  const [modelOpen, setModelOpen] = useState(false);
  const [lastModelUsed, setLastModelUsed] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [confirmClearConv, setConfirmClearConv] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  // Synchronous concurrency lock + stale-response race protection
  const sendLockRef = useRef(false);
  const loadSeqRef = useRef(0);
  const activeConvRef = useRef(conversationId);
  const pollTimerRef = useRef<number | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const cancelRecRef = useRef(false);

  useEffect(() => {
    activeConvRef.current = conversationId;
    try { localStorage.setItem(CONV_STORAGE_KEY, conversationId); } catch {}
  }, [conversationId]);

  const getDistanceFromBottom = () => {
    const doc = document.documentElement;
    return Math.max(0, doc.scrollHeight - (window.scrollY + window.innerHeight));
  };

  const isNearBottom = () => getDistanceFromBottom() < 220;

  useEffect(() => {
    const onScroll = () => {
      setShowJumpToLatest(getDistanceFromBottom() > 260);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, [messages.length, conversationId]);

  const scrollToBottom = (instant = false) => {
    window.requestAnimationFrame(() => {
      endRef.current?.scrollIntoView({ behavior: instant ? "instant" : "smooth", block: "end" });
    });
  };

  const clearPoll = () => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const refreshConversations = async () => {
    try {
      const data = await apiFetch<{ conversations: ConversationSummary[]; storage: StorageStats }>("/api/coach/conversations");
      setConversations(data.conversations || []);
      setStorage(data.storage || null);
    } catch {
      // non-fatal
    }
  };

  const loadConversation = async (convId: string, scrollMode: boolean | "ifNear" = false) => {
    const seq = ++loadSeqRef.current;
    const wasNearBottom = isNearBottom();
    try {
      const res = await apiFetch<{
        conversationId: string;
        messages: ChatMsg[];
        activeRequests: ActiveRequest[];
        storage?: StorageStats;
      }>(`/api/coach/conversations/${encodeURIComponent(convId)}/messages`);
      // Ignore stale responses if user switched conversations
      if (seq !== loadSeqRef.current || activeConvRef.current !== convId) return;

      const remote = res.messages || [];
      setMessages((prev) => {
        const unsentLocal = prev.filter((m) => m.localOnly && m.conversation_id === convId);
        return unsentLocal.length ? [...remote, ...unsentLocal] : remote;
      });
      setActiveRequests(res.activeRequests || []);
      if (res.storage) setStorage(res.storage);

      const lastAssistant = [...remote].reverse().find((m) => m.role === "assistant" && m.model_used);
      if (lastAssistant?.model_used) setLastModelUsed(lastAssistant.model_used);

      // Only scroll when user opened a chat (if content fits) or is already near the bottom.
      // Never yank the user out of reading earlier messages during a background update.
      if (scrollMode === true) {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            if (remote.length > 0 && document.documentElement.scrollHeight > window.innerHeight + 60) {
              endRef.current?.scrollIntoView({ behavior: "instant", block: "end" });
            }
            setShowJumpToLatest(getDistanceFromBottom() > 260);
          });
        });
      } else if (scrollMode === "ifNear" && wasNearBottom) {
        scrollToBottom(false);
      }
    } catch (e) {
      if (seq !== loadSeqRef.current) return;
      setError(e instanceof Error ? e.message : "Failed to load conversation");
    }
  };

  // Auto-poll any in-flight (accepted / generating) requests for the active conversation
  useEffect(() => {
    clearPoll();
    const pending = activeRequests.find((r) => r.status === "accepted" || r.status === "generating");
    if (!pending) return;

    const convSnapshot = pending.conversationId;
    pollTimerRef.current = window.setTimeout(async () => {
      if (activeConvRef.current !== convSnapshot) return;
      try {
        const state = await apiFetch<CoachRequestView>(`/api/coach/requests/${encodeURIComponent(pending.requestId)}`);
        if (activeConvRef.current !== convSnapshot) return;
        if (state.status === "completed") {
          if (state.modelUsed) setLastModelUsed(state.modelUsed);
          if (state.actions?.length) onLogged();
          await loadConversation(convSnapshot, "ifNear");
          void refreshConversations();
        } else if (state.status === "failed" || state.status === "interrupted") {
          await loadConversation(convSnapshot, "ifNear");
        } else {
          // Keep polling while generating
          setActiveRequests((prev) =>
            prev.map((r) => (r.requestId === state.requestId ? { ...r, status: state.status } : r))
          );
        }
      } catch {
        // Retry poll once on next cycle
      }
    }, 2200);

    return clearPoll;
  }, [activeRequests]);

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
    void loadConversation(conversationId, true);
    void refreshConversations();
    return () => {
      clearPoll();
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
    clearPoll();
    setError(null);
    setDrawerOpen(false);
    setModelOpen(false);
    try {
      const res = await apiFetch<{ conversation: ConversationSummary }>("/api/coach/conversations", {
        method: "POST",
        body: JSON.stringify({ title: "New chat" })
      });
      const newId = res.conversation.id;
      activeConvRef.current = newId;
      setConversationId(newId);
      setMessages([]);
      setActiveRequests([]);
      setLastModelUsed(null);
      void refreshConversations();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start new chat");
    }
  };

  const switchConversation = (convId: string) => {
    clearPoll();
    setError(null);
    setDrawerOpen(false);
    activeConvRef.current = convId;
    setConversationId(convId);
    setMessages([]);
    setActiveRequests([]);
    void loadConversation(convId, true);
  };

  const handleClearConversation = async (convId: string) => {
    if (confirmClearConv !== convId) {
      setConfirmClearConv(convId);
      return;
    }
    setConfirmClearConv(null);
    try {
      await apiFetch(`/api/coach/conversations/${encodeURIComponent(convId)}/reset`, { method: "POST" });
      if (activeConvRef.current === convId) {
        setMessages([]);
        setActiveRequests([]);
        setLastModelUsed(null);
      }
      void refreshConversations();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not clear conversation");
    }
  };

  const send = async (retryLocal?: ChatMsg) => {
    // Synchronous ref lock prevents double-tap / Enter+click race
    if (sendLockRef.current) return;
    const isLocalRetry = Boolean(retryLocal);
    const text = isLocalRetry ? retryLocal!.content : input.trim();
    const currentImg = isLocalRetry ? retryLocal!.retryImg ?? null : img;
    const modelToUse = isLocalRetry ? retryLocal!.retryModel : (selectedModel || undefined);
    if (!text && !currentImg) return;

    const convId = activeConvRef.current;
    const prompt = text || "Analyze this photo.";
    const requestId = isLocalRetry && retryLocal!.request_id ? retryLocal!.request_id : makeRequestId();
    const tempId = isLocalRetry ? retryLocal!.id : -Date.now();

    sendLockRef.current = true;
    setSending(true);
    setError(null);
    setModelOpen(false);
    if (!isLocalRetry) {
      setInput("");
      setImg(null);
      textareaRef.current?.blur();
      onTypingChange?.(false);
    }

    setMessages((prev) =>
      isLocalRetry
        ? prev.map((m) => (m.id === tempId ? { ...m, failed: false, errorText: undefined } : m))
        : [
            ...prev,
            {
              id: tempId,
              conversation_id: convId,
              request_id: requestId,
              role: "user",
              content: prompt,
              has_image: currentImg ? 1 : 0,
              localOnly: true,
              retryImg: currentImg,
              retryModel: modelToUse
            }
          ]
    );
    window.setTimeout(() => scrollToBottom(false), 30);

    try {
      const view = await apiFetch<CoachRequestView>("/api/coach/chat", {
        method: "POST",
        body: JSON.stringify({
          requestId,
          conversationId: convId,
          message: prompt,
          imageBase64: currentImg?.base64,
          imageMimeType: currentImg?.mimeType,
          model: modelToUse
        })
      });

      if (activeConvRef.current === convId) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        if (view.modelUsed) setLastModelUsed(view.modelUsed);
        if (view.actions?.length) onLogged();
        await loadConversation(convId, "ifNear");
      }
      void refreshConversations();
    } catch (err) {
      // Reconcile against durable server request state before showing Retry!
      try {
        const existing = await apiFetch<CoachRequestView>(`/api/coach/requests/${encodeURIComponent(requestId)}`);
        if (activeConvRef.current === convId) {
          setMessages((prev) => prev.filter((m) => m.id !== tempId));
          if (existing.modelUsed) setLastModelUsed(existing.modelUsed);
          if (existing.actions?.length) onLogged();
          await loadConversation(convId, "ifNear");
        }
        return;
      } catch {
        // Server truly never accepted this request — keep user prompt visible with Retry/Edit/Dismiss
      }

      if (activeConvRef.current === convId) {
        const msg = err instanceof Error ? err.message : "Network error";
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempId
              ? { ...m, failed: true, errorText: msg, retryImg: currentImg, retryModel: modelToUse, localOnly: true }
              : m
          )
        );
        window.setTimeout(() => scrollToBottom(false), 30);
      }
    } finally {
      sendLockRef.current = false;
      setSending(false);
    }
  };

  const retryServerRequest = async (requestId: string) => {
    if (sendLockRef.current) return;
    const convId = activeConvRef.current;
    sendLockRef.current = true;
    setSending(true);
    setError(null);
    setActiveRequests((prev) =>
      prev.map((r) => (r.requestId === requestId ? { ...r, status: "generating", error: null } : r))
    );
    try {
      const view = await apiFetch<CoachRequestView>(`/api/coach/requests/${encodeURIComponent(requestId)}/retry`, {
        method: "POST"
      });
      if (activeConvRef.current === convId) {
        if (view.modelUsed) setLastModelUsed(view.modelUsed);
        if (view.actions?.length) onLogged();
        await loadConversation(convId, "ifNear");
      }
    } catch {
      if (activeConvRef.current === convId) {
        await loadConversation(convId, "ifNear");
      }
    } finally {
      sendLockRef.current = false;
      setSending(false);
    }
  };

  const editLocalMessage = (m: ChatMsg) => {
    setInput(m.content);
    if (m.retryImg) setImg(m.retryImg);
    setMessages((prev) => prev.filter((x) => x.id !== m.id));
    window.setTimeout(() => textareaRef.current?.focus(), 40);
  };

  const dismissLocalMessage = (id: number) => {
    setMessages((prev) => prev.filter((x) => x.id !== id));
  };

  const copyReply = async (m: ChatMsg) => {
    try {
      await navigator.clipboard.writeText(m.content);
      setCopiedId(m.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === m.id ? null : prev)), 1500);
    } catch {
      // ignore
    }
  };

  const curModel = MODELS.find((x) => x.id === selectedModel) || MODELS[0];
  const hasGenerating = sending || activeRequests.some((r) => r.status === "accepted" || r.status === "generating");
  const reqByUserMsgId = new Map<number, ActiveRequest>();
  activeRequests.forEach((r) => {
    if (r.userMessageId) reqByUserMsgId.set(r.userMessageId, r);
  });

  return (
    <div className="min-h-[calc(100vh-140px)] flex flex-col pb-40 ios-page">
      {/* Click-away backdrop for open popovers */}
      {(drawerOpen || modelOpen) && (
        <div
          className="fixed inset-0 z-10 bg-black/10"
          onClick={() => {
            setDrawerOpen(false);
            setModelOpen(false);
          }}
        />
      )}

      {/* Minimal Gemini-style top bar: Chats drawer + New chat */}
      <div className="flex items-center justify-between gap-2 pb-2 relative z-30">
        <button
          type="button"
          onClick={() => {
            setDrawerOpen((v) => !v);
            setModelOpen(false);
            void refreshConversations();
          }}
          className="h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer border bg-[var(--surface)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--text)] transition-colors"
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>Chats</span>
          {storage && (
            <span className="text-[10.5px] opacity-70 tabular">
              · {formatBytes(storage.totalBytes)}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => void handleNewChat()}
          className="h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer border bg-[var(--surface)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--text)] transition-colors"
        >
          <SquarePen className="w-3.5 h-3.5" />
          New chat
        </button>

        {drawerOpen && (
          <div
            className="coach-drawer absolute top-10 left-0 right-0 max-h-[60vh] overflow-y-auto rounded-2xl border border-[var(--border)] shadow-2xl p-2 z-40 space-y-1 backdrop-blur-xl"
            style={{ background: "color-mix(in srgb, var(--card) 96%, transparent)" }}
          >
            <div className="flex items-center justify-between px-2 py-1 text-[11px] text-[var(--muted)] border-b border-[var(--border)]/60 mb-1">
              <span>
                {storage ? `${storage.conversations} chats · ${storage.messages} msgs · ${formatBytes(storage.totalBytes)}` : "Saved chats"}
              </span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="p-0.5 bg-transparent border-0 text-[var(--muted)] cursor-pointer"
                aria-label="Close chats"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {conversations.length === 0 ? (
              <div className="px-2 py-3 text-[12.5px] text-[var(--muted)] text-center">No saved conversations yet.</div>
            ) : (
              conversations.map((c) => {
                const active = c.id === conversationId;
                return (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl transition-colors"
                    style={{ background: active ? "var(--teal-soft)" : "transparent" }}
                  >
                    <button
                      type="button"
                      onClick={() => switchConversation(c.id)}
                      className="min-w-0 flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
                    >
                      <div
                        className="text-[13px] font-semibold truncate"
                        style={{ color: active ? "var(--teal)" : "var(--text)" }}
                      >
                        {c.title}
                      </div>
                      <div className="text-[10.5px] text-[var(--muted)] tabular">
                        {c.message_count} msgs · {formatBytes(c.storage_bytes)}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleClearConversation(c.id)}
                      onBlur={() => setConfirmClearConv(null)}
                      className={`h-7 px-2 rounded-lg text-[10.5px] font-semibold inline-flex items-center gap-1 border-0 cursor-pointer shrink-0 transition-colors ${
                        confirmClearConv === c.id
                          ? "bg-[var(--rose)] text-white"
                          : "bg-transparent text-[var(--muted)] hover:text-[var(--rose)]"
                      }`}
                      aria-label="Clear conversation"
                    >
                      <Trash2 className="w-3 h-3" />
                      {confirmClearConv === c.id ? "Clear?" : ""}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Empty Welcome Screen */}
      {messages.length === 0 && !hasGenerating && (
        <div className="flex-1 flex flex-col items-center justify-center text-center py-16 space-y-2 ios-msg">
          <div
            className="w-12 h-12 rounded-2xl inline-flex items-center justify-center mb-1 coach-spark-breath"
            style={{ background: "linear-gradient(135deg, rgba(59,130,246,0.22), rgba(45,212,191,0.22))" }}
          >
            <Sparkles className="w-6 h-6 text-[#60a5fa]" />
          </div>
          <h1 className="text-[26px] font-bold tracking-tight">Hi Vishal</h1>
          <p className="text-[15px] text-[var(--muted)]">Ask anything, log a meal, or update one.</p>
        </div>
      )}

      {/* Clean Conversation Thread */}
      <div className="space-y-6">
        {messages.map((m) => {
          if (m.role === "user") {
            const serverReq = reqByUserMsgId.get(m.id);
            const isFailed = Boolean(m.failed || (serverReq && (serverReq.status === "failed" || serverReq.status === "interrupted")));
            const errMsg = m.errorText || serverReq?.error?.message;

            return (
              <div key={`${m.id}-${m.request_id || ""}`} className="flex flex-col items-end gap-1.5 ios-msg">
                <div
                  className={`max-w-[84%] rounded-[22px] rounded-br-md px-4 py-2.5 text-[var(--text)] text-[15.5px] leading-snug transition-colors ${
                    isFailed ? "bg-[var(--surface-2)] border border-[var(--rose)]/60" : "bg-[var(--surface-2)]"
                  }`}
                >
                  {m.content}
                </div>
                {isFailed && (
                  <div className="flex flex-wrap items-center justify-end gap-1.5 max-w-[88%] pr-1">
                    <span className="text-[11.5px] text-[var(--rose)] truncate max-w-[200px]">
                      {errMsg || "Request failed"}
                    </span>
                    <button
                      type="button"
                      disabled={hasGenerating}
                      onClick={() => {
                        if (serverReq) void retryServerRequest(serverReq.requestId);
                        else void send(m);
                      }}
                      className="h-6 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer border border-[var(--rose)]/40 bg-[var(--rose)]/12 text-[var(--rose)] hover:bg-[var(--rose)]/20 disabled:opacity-40"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Retry
                    </button>
                    {m.localOnly && (
                      <>
                        <button
                          type="button"
                          onClick={() => editLocalMessage(m)}
                          className="h-6 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center cursor-pointer border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => dismissLocalMessage(m.id)}
                          className="w-6 h-6 rounded-full inline-flex items-center justify-center cursor-pointer border-0 bg-transparent text-[var(--muted)] hover:text-[var(--text)]"
                          aria-label="Dismiss failed message"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          }

          const actions = parseActions(m.draft_json);
          return (
            <div key={m.id} className="space-y-2.5 ios-msg">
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
                  <div className="flex items-center gap-2 text-[10.5px] text-[var(--muted)]">
                    <button
                      type="button"
                      onClick={() => void copyReply(m)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-transparent hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] border-0 cursor-pointer transition-colors"
                    >
                      {copiedId === m.id ? <Check className="w-3 h-3 text-[var(--teal)]" /> : <Copy className="w-3 h-3" />}
                      {copiedId === m.id ? "Copied" : "Copy"}
                    </button>
                    {m.model_used && (
                      <span className="opacity-70">{m.model_used.replace(/^gemini-/, "")}</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {hasGenerating && (
          <div className="flex items-center gap-2.5 text-[var(--muted)] ios-msg">
            <span className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 bg-[#3b82f6]/15 text-[#60a5fa] coach-spark-breath">
              <Sparkles className="w-3.5 h-3.5" />
            </span>
            <div className="inline-flex items-center gap-1 text-[#60a5fa] py-1">
              <span className="coach-dot" />
              <span className="coach-dot" />
              <span className="coach-dot" />
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-2xl border border-[var(--rose)]/40 bg-[var(--card)] px-3.5 py-2.5 text-[13px] text-[var(--rose)] ios-msg">
            {error}
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Floating Jump-to-Latest pill (only visible when user scrolled up) */}
      {showJumpToLatest && messages.length > 0 && (
        <button
          type="button"
          onClick={() => scrollToBottom(false)}
          className="coach-scroll-fab fixed left-1/2 w-9 h-9 rounded-full border border-[var(--border)] shadow-lg inline-flex items-center justify-center cursor-pointer z-20 text-[var(--text)] backdrop-blur-xl"
          style={{
            bottom: keyboardOpen
              ? "calc(126px + env(safe-area-inset-bottom, 0px))"
              : "calc(198px + env(safe-area-inset-bottom, 0px))",
            background: "color-mix(in srgb, var(--card) 92%, transparent)",
            transition: "bottom 0.26s cubic-bezier(0.22, 1, 0.36, 1)"
          }}
          aria-label="Scroll to latest message"
        >
          <ChevronDown className="w-4.5 h-4.5" />
        </button>
      )}

      {/* Gemini-Style Floating Composer */}
      <div
        className="fixed left-1/2 -translate-x-1/2 w-full max-w-md z-20 px-3 pt-2 pb-2"
        style={{
          bottom: keyboardOpen
            ? "calc(6px + env(safe-area-inset-bottom, 0px))"
            : "calc(76px + env(safe-area-inset-bottom, 0px))",
          background: "linear-gradient(180deg, transparent 0%, var(--bg) 34%)",
          transition: "bottom 0.26s cubic-bezier(0.22, 1, 0.36, 1)"
        }}
      >
        <div
          className={`rounded-[26px] border px-3.5 pt-3 pb-2.5 shadow-xl space-y-2 backdrop-blur-xl transition-all duration-200 ${
            listening ? "border-[var(--rose)] ring-2 ring-[var(--rose)]/20" : "border-[var(--border)]"
          }`}
          style={{ background: "color-mix(in srgb, var(--card) 94%, transparent)" }}
        >
          {img && (
            <div className="relative inline-block ios-msg">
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
            className="w-full resize-none bg-transparent text-[15.5px] leading-snug text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none overflow-y-auto transition-[height] duration-150"
            style={{ minHeight: 26, maxHeight: 160 }}
          />

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 relative">
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onFile} />
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => fileRef.current?.click()}
                className="w-9 h-9 rounded-full bg-transparent hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer border-0 transition-colors"
                aria-label="Attach photo"
              >
                <Plus className="w-5 h-5" />
              </button>

              <div className="relative flex items-center gap-1.5">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setModelOpen((v) => !v);
                    setDrawerOpen(false);
                  }}
                  className="h-8 px-2.5 rounded-full bg-[var(--surface-2)]/80 hover:bg-[var(--surface-2)] text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer border border-[var(--border)] text-[var(--text)] transition-colors"
                >
                  <span>{curModel.label}</span>
                  <ChevronUp className={`w-3.5 h-3.5 text-[var(--muted)] transition-transform duration-200 ${modelOpen ? "" : "rotate-180"}`} />
                </button>
                {lastModelUsed && (
                  <span className="text-[10px] text-[var(--muted)] tabular truncate max-w-[78px]">
                    {lastModelUsed.replace(/^gemini-/, "")}
                  </span>
                )}
                {modelOpen && (
                  <div
                    className="coach-pop absolute bottom-10 left-0 w-44 rounded-2xl border border-[var(--border)] shadow-2xl p-1.5 z-40 space-y-0.5 backdrop-blur-xl"
                    style={{ background: "color-mix(in srgb, var(--card) 96%, transparent)" }}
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
                          className="w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 cursor-pointer border-0 transition-colors"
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
                className={`h-9 rounded-full inline-flex items-center justify-center gap-1.5 cursor-pointer border-0 transition-all duration-200 disabled:opacity-50 ${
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
                onClick={() => void send()}
                disabled={hasGenerating || (!input.trim() && !img)}
                className={`w-9 h-9 rounded-full bg-[#3b82f6] text-white inline-flex items-center justify-center cursor-pointer border-0 transition-all duration-200 ${
                  hasGenerating || (!input.trim() && !img)
                    ? "opacity-35 scale-95"
                    : "opacity-100 scale-100 shadow-md shadow-blue-500/25"
                }`}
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
