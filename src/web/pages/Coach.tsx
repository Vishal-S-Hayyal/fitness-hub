import React, { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, ChevronDown, ChevronUp, Mic, MicOff, Plus, RotateCcw, Sparkles, Trash2, X } from "lucide-react";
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

  const parseNum = (s?: string) => {
    if (!s) return 0;
    const m = s.replace(/\*/g, "").replace(/,/g, "").match(/-?\d+(\.\d+)?/);
    return m ? Number(m[0]) : 0;
  };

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

      // Smart context detection: Full Day vs Single Meal / Snack Breakdown
      // Only inspect the text BEFORE the table (never the "Aaj Ka Running Total" footer below it)
      const tableStartIdx = Math.max(0, key - tableBuf.length);
      const preamble = lines.slice(0, tableStartIdx).join(" ").toLowerCase();
      const istNow = new Date(Date.now() + 5.5 * 3600 * 1000);
      const weekday = istNow.toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" }).toUpperCase();
      const shortDate = istNow.toLocaleDateString("en-IN", { month: "short", day: "numeric", timeZone: "UTC" });
      const explicitFullDay =
        preamble.includes("full day") ||
        preamble.includes("all meals") ||
        preamble.includes("day breakdown") ||
        preamble.includes("day summary") ||
        preamble.includes("whole day");
      const explicitSingleMeal =
        preamble.includes("breakfast") ||
        preamble.includes("lunch") ||
        preamble.includes("dinner") ||
        preamble.includes("snack") ||
        preamble.includes("pre-workout") ||
        preamble.includes("post-workout");
      const isFullDay = explicitFullDay || (!explicitSingleMeal && items.length >= 5);

      const firstTitle = items[0]?.title?.trim() || "";
      const firstTitleLower = firstTitle.toLowerCase();
      const looksLikeSnack =
        preamble.includes("snack") ||
        /(pakora|pakoda|bhajiya|samosa|chaat|biscuit|cookie|namkeen|chips|chai|coffee|shake|fruit|bar|nuts|makhana)/.test(firstTitleLower);
      const mealSlot = preamble.includes("breakfast")
        ? "Breakfast"
        : preamble.includes("lunch")
        ? "Lunch"
        : preamble.includes("dinner")
        ? "Dinner"
        : looksLikeSnack
        ? "Snack"
        : "Meal";
      const eyebrow = isFullDay
        ? `FULL DAY SUMMARY · ${weekday}`
        : `${mealSlot.toUpperCase()} BREAKDOWN · ${weekday}`;
      const heading = isFullDay
        ? `Full Day Breakdown · ${shortDate}`
        : items.length === 1 && firstTitle
        ? `${firstTitle} · ${shortDate}`
        : `${mealSlot} Macros · ${shortDate}`;
      const subline = isFullDay
        ? `${items.length} ${items.length === 1 ? "item" : "items"} logged · ${shortDate}`
        : `${items.length} ${items.length === 1 ? "item" : "ingredients"} · ${mealSlot} estimate`;

      const fmtG = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}g`;

      blocks.push(
        <div
          key={`mc-${key}`}
          className="rounded-3xl p-4 space-y-3 border border-white/10 shadow-xl"
          style={{ background: "linear-gradient(180deg, #16181a 0%, #101214 100%)" }}
        >
          {/* Header */}
          <div className="space-y-0.5 px-0.5">
            <div className="text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: "#2dd4bf" }}>
              {eyebrow}
            </div>
            <div className="text-[20px] font-extrabold tracking-tight text-white leading-tight">
              {heading}
            </div>
            <div className="text-[12.5px] text-white/55">{subline}</div>
          </div>

          {/* 6-Column Reference Table */}
          <div className="rounded-2xl border border-white/10 overflow-hidden bg-white/[0.025]">
            <div className="grid items-center px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-white/50 border-b border-white/10" style={{ gridTemplateColumns: "1.9fr 0.72fr 0.72fr 0.75fr 0.72fr 0.72fr" }}>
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

          {/* Signature Amber -> Teal Gradient TOTAL Bar */}
          <div
            className="rounded-2xl p-[1.5px]"
            style={{ background: "linear-gradient(90deg, #f59e0b 0%, #2dd4bf 100%)" }}
          >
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

          <div className="text-center text-[11px] text-white/45 pt-0.5">
            ⚡ Fitness Hub Logged · 🌿 Daily Cut Tracker
          </div>
        </div>
      );
      tableBuf = [];
      return;
    }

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

interface DraftIngredient {
  name: string;
  caloriesKcal: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  fiberGrams: number;
}
interface DraftMeal {
  mealName: string;
  mealType: "BREAKFAST" | "LUNCH" | "DINNER" | "SNACK";
  caloriesKcal: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  fiberGrams: number;
  ingredients?: DraftIngredient[];
}
interface DraftHydration {
  volumeMl: number;
  drinkType: "water" | "chia_water";
}
interface DraftWorkout {
  name: string;
  exerciseType: string;
  durationMin: number;
  notes?: string;
}
interface CoachDraft {
  type: "logs" | "plan_update" | "delete_meals";
  meals?: DraftMeal[];
  hydration?: DraftHydration[];
  workouts?: DraftWorkout[];
  deleteMeals?: Array<{
    id: string;
    mealName: string;
    caloriesKcal?: number;
  }>;
  planUpdate?: {
    dayOfWeek: string;
    splitFocus?: string;
    addExercise?: { name: string; weightNote: string; status: "keep" | "add" | "stop" };
    removeExerciseName?: string;
  };
}

function EditableDraftCard({
  draft,
  confirmed,
  saving,
  duplicateWarning,
  onConfirm,
  onConfirmForce
}: {
  draft: CoachDraft;
  confirmed: boolean;
  saving: boolean;
  duplicateWarning?: string;
  onConfirm: (edited: CoachDraft) => void;
  onConfirmForce?: (edited: CoachDraft) => void;
}) {
  const [edited, setEdited] = useState<CoachDraft>(() => JSON.parse(JSON.stringify(draft)) as CoachDraft);

  const updateMeal = (idx: number, patch: Partial<DraftMeal>) => {
    setEdited((prev) => ({
      ...prev,
      meals: (prev.meals || []).map((m, i) => (i === idx ? { ...m, ...patch } : m))
    }));
  };
  const updateHydration = (idx: number, volumeMl: number) => {
    setEdited((prev) => ({
      ...prev,
      hydration: (prev.hydration || []).map((h, i) => (i === idx ? { ...h, volumeMl } : h))
    }));
  };
  const updateWorkout = (idx: number, patch: Partial<DraftWorkout>) => {
    setEdited((prev) => ({
      ...prev,
      workouts: (prev.workouts || []).map((w, i) => (i === idx ? { ...w, ...patch } : w))
    }));
  };

  const mealsList = edited.meals || [];
  const totalKcal = mealsList.reduce((s, m) => s + (Number(m.caloriesKcal) || 0), 0);
  const totalP = mealsList.reduce((s, m) => s + (Number(m.proteinGrams) || 0), 0);
  const totalC = mealsList.reduce((s, m) => s + (Number(m.carbsGrams) || 0), 0);
  const totalF = mealsList.reduce((s, m) => s + (Number(m.fatGrams) || 0), 0);
  const totalFib = mealsList.reduce((s, m) => s + (Number(m.fiberGrams) || 0), 0);
  const macroKcal = Math.max(1, totalP * 4 + totalC * 4 + totalF * 9);
  const pPct = Math.round(((totalP * 4) / macroKcal) * 100);
  const cPct = Math.round(((totalC * 4) / macroKcal) * 100);
  const fPct = Math.max(0, 100 - pPct - cPct);

  return (
    <div className="rounded-2xl p-3.5 border border-[var(--teal)]/40 bg-[var(--surface)] space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-[12.5px] font-bold text-[var(--teal)]">
          {confirmed ? "Confirmed & Saved ✓" : "Review & Edit Before Saving"}
        </span>
        {!confirmed && <span className="text-[11.5px] text-[var(--muted)]">Tap values to adjust</span>}
      </div>

      {mealsList.length > 0 && (
        <div className="rounded-2xl p-3 border border-[var(--border)] bg-[var(--bg)] space-y-2.5">
          <div className="flex items-baseline justify-between">
            <div className="tabular">
              <span className="text-[22px] font-extrabold leading-none">{Math.round(totalKcal).toLocaleString()}</span>
              <span className="text-[12px] font-semibold text-[var(--muted)] ml-1">kcal total</span>
            </div>
            <span
              className="text-[11.5px] font-bold px-2.5 py-0.5 rounded-full tabular"
              style={{ background: "var(--teal-soft)", color: "var(--teal)" }}
            >
              {Math.round(totalFib)}g fiber
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-[var(--surface-2)]">
            {totalP > 0 && <div style={{ width: `${pPct}%`, background: "var(--teal)" }} />}
            {totalC > 0 && <div style={{ width: `${cPct}%`, background: "var(--sky)" }} />}
            {totalF > 0 && <div style={{ width: `${fPct}%`, background: "var(--orange)" }} />}
          </div>
          <div className="grid grid-cols-3 gap-2 text-center tabular">
            <div className="fh-soft rounded-xl py-1.5 px-1">
              <div className="text-[11px] font-bold" style={{ color: "var(--teal)" }}>Protein · {pPct}%</div>
              <div className="text-[14px] font-extrabold">{Math.round(totalP)}g</div>
            </div>
            <div className="fh-soft rounded-xl py-1.5 px-1">
              <div className="text-[11px] font-bold" style={{ color: "var(--sky)" }}>Carbs · {cPct}%</div>
              <div className="text-[14px] font-extrabold">{Math.round(totalC)}g</div>
            </div>
            <div className="fh-soft rounded-xl py-1.5 px-1">
              <div className="text-[11px] font-bold" style={{ color: "var(--orange)" }}>Fat · {fPct}%</div>
              <div className="text-[14px] font-extrabold">{Math.round(totalF)}g</div>
            </div>
          </div>
        </div>
      )}

      {mealsList.map((m, idx) => (
        <div key={`m-${idx}`} className="fh-soft rounded-xl p-2.5 space-y-2">
          <div className="flex items-center gap-2">
            <input
              disabled={confirmed}
              value={m.mealName}
              onChange={(e) => updateMeal(idx, { mealName: e.target.value })}
              className="flex-1 min-w-0 bg-transparent text-[13.5px] font-semibold focus:outline-none border-b border-[var(--border)] pb-0.5"
            />
            <select
              disabled={confirmed}
              value={m.mealType}
              onChange={(e) => updateMeal(idx, { mealType: e.target.value as DraftMeal["mealType"] })}
              className="px-2 py-0.5 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[11px] font-bold text-[var(--teal)] shrink-0 cursor-pointer focus:outline-none focus:border-[var(--teal)]"
              aria-label="Meal slot"
            >
              <option value="BREAKFAST">BREAKFAST</option>
              <option value="LUNCH">LUNCH</option>
              <option value="DINNER">DINNER</option>
              <option value="SNACK">SNACK</option>
            </select>
          </div>
          <div className="grid grid-cols-5 gap-1.5 text-center">
            {([
              ["kcal", "caloriesKcal"],
              ["P(g)", "proteinGrams"],
              ["C(g)", "carbsGrams"],
              ["F(g)", "fatGrams"],
              ["Fib", "fiberGrams"]
            ] as Array<[string, "caloriesKcal" | "proteinGrams" | "carbsGrams" | "fatGrams" | "fiberGrams"]>).map(([lbl, key]) => (
              <label key={key} className="block space-y-0.5">
                <span className="text-[11px] text-[var(--muted)] block">{lbl}</span>
                <input
                  type="number"
                  disabled={confirmed}
                  value={Number(m[key] ?? 0)}
                  onChange={(e) => updateMeal(idx, { [key]: Number(e.target.value) || 0 })}
                  className="w-full px-1 py-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[12.5px] font-bold tabular text-center focus:outline-none focus:border-[var(--teal)]"
                />
              </label>
            ))}
          </div>
          {m.ingredients && m.ingredients.length > 0 && (
            <div className="pt-2 border-t border-[var(--border)] space-y-1.5">
              {m.ingredients.map((ing, ii) => {
                const mk = Math.max(1, ing.proteinGrams * 4 + ing.carbsGrams * 4 + ing.fatGrams * 9);
                const pp = Math.round(((ing.proteinGrams * 4) / mk) * 100);
                const cp = Math.round(((ing.carbsGrams * 4) / mk) * 100);
                const fp = Math.max(0, 100 - pp - cp);
                const share = Math.round((ing.caloriesKcal / Math.max(1, m.caloriesKcal)) * 100);
                return (
                  <div key={ii} className="space-y-0.5">
                    <div className="flex items-center justify-between text-[11.5px] gap-2">
                      <span className="truncate font-medium">{ing.name}</span>
                      <span className="tabular shrink-0 text-[var(--muted)]">{Math.round(ing.caloriesKcal)} kcal · {share}%</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-[var(--surface)]">
                      {ing.proteinGrams > 0 && <div style={{ width: `${pp}%`, background: "var(--teal)" }} />}
                      {ing.carbsGrams > 0 && <div style={{ width: `${cp}%`, background: "var(--sky)" }} />}
                      {ing.fatGrams > 0 && <div style={{ width: `${fp}%`, background: "var(--orange)" }} />}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ))}

      {(edited.hydration || []).map((h, idx) => (
        <div key={`h-${idx}`} className="fh-soft rounded-xl p-2.5 flex items-center justify-between gap-2">
          <span className="text-[13px] font-semibold">{h.drinkType === "chia_water" ? "Chia Water" : "Water"}</span>
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              disabled={confirmed}
              value={h.volumeMl}
              onChange={(e) => updateHydration(idx, Number(e.target.value) || 0)}
              className="w-20 px-2 py-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[13px] font-bold tabular text-right focus:outline-none focus:border-[var(--teal)]"
            />
            <span className="text-[12.5px] text-[var(--muted)]">ml</span>
          </div>
        </div>
      ))}

      {(edited.workouts || []).map((w, idx) => (
        <div key={`w-${idx}`} className="fh-soft rounded-xl p-2.5 flex items-center justify-between gap-2">
          <input
            disabled={confirmed}
            value={w.name}
            onChange={(e) => updateWorkout(idx, { name: e.target.value })}
            className="flex-1 min-w-0 bg-transparent text-[13px] font-semibold focus:outline-none"
          />
          <div className="flex items-center gap-1 shrink-0">
            <input
              type="number"
              disabled={confirmed}
              value={w.durationMin}
              onChange={(e) => updateWorkout(idx, { durationMin: Number(e.target.value) || 0 })}
              className="w-16 px-2 py-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[13px] font-bold tabular text-right focus:outline-none"
            />
            <span className="text-[12px] text-[var(--muted)]">min</span>
          </div>
        </div>
      ))}

      {edited.type === "plan_update" && edited.planUpdate && (
        <div className="fh-soft rounded-xl p-2.5 text-[13px] space-y-1">
          <div className="font-semibold">Plan Edit · {edited.planUpdate.dayOfWeek}</div>
          {edited.planUpdate.removeExerciseName && (
            <div className="text-[var(--rose)]">− Remove: {edited.planUpdate.removeExerciseName}</div>
          )}
          {edited.planUpdate.addExercise && (
            <div className="text-[var(--teal)]">+ Add: {edited.planUpdate.addExercise.name} ({edited.planUpdate.addExercise.weightNote})</div>
          )}
        </div>
      )}

      {edited.type === "delete_meals" && (edited.deleteMeals || []).length > 0 && (
        <div className="space-y-1.5">
          {(edited.deleteMeals || []).map((dm) => (
            <div key={dm.id} className="fh-soft rounded-xl p-2.5 flex items-center justify-between gap-2 text-[13px]">
              <span className="font-semibold text-[var(--rose)] truncate">− {dm.mealName}</span>
              {dm.caloriesKcal != null && (
                <span className="text-[12px] font-bold text-[var(--muted)] tabular shrink-0">{dm.caloriesKcal} kcal</span>
              )}
            </div>
          ))}
        </div>
      )}

      {!confirmed && duplicateWarning && (
        <div className="rounded-xl px-3 py-2.5 border border-[var(--amber)]/50 bg-[var(--amber)]/10 text-[12px] leading-snug space-y-2">
          <div className="font-semibold text-[var(--amber)]">{duplicateWarning}</div>
          <button
            type="button"
            disabled={saving}
            onClick={() => (onConfirmForce ? onConfirmForce(edited) : onConfirm(edited))}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full text-[13px] font-bold cursor-pointer disabled:opacity-50 border border-[var(--amber)]/50 bg-[var(--amber)]/20 text-[var(--text)]"
          >
            {saving ? "Saving…" : "Log as 2nd serving anyway"}
          </button>
        </div>
      )}

      {!confirmed && !duplicateWarning && (
        <button
          disabled={saving}
          onClick={() => onConfirm(edited)}
          className={`w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full text-[13.5px] font-bold cursor-pointer disabled:opacity-50 border-0 ${
            edited.type === "delete_meals" ? "bg-[var(--rose)] text-white" : "bg-[var(--teal)] text-[#04140e]"
          }`}
        >
          <Check className="w-4 h-4" />
          {saving ? (edited.type === "delete_meals" ? "Deleting…" : "Saving…") : edited.type === "delete_meals" ? "Confirm Delete" : "Confirm & Save"}
        </button>
      )}
    </div>
  );
}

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
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [dupWarnById, setDupWarnById] = useState<Record<number, string>>({});
  const [selectedModel, setSelectedModel] = useState<string>(() => {
    try { return localStorage.getItem("fh_coach_model") || ""; } catch { return ""; }
  });
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [lastModelUsed, setLastModelUsed] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [img, setImg] = useState<{ base64: string; mimeType: string; name: string; dataUrl: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [liveMeals, setLiveMeals] = useState<Array<{
    id: string; date: string; start_time: string; end_time: string;
    meal_type: string; meal_name: string; calories_kcal: number;
    protein_g: number; carbs_g: number; fat_g: number; fiber_g: number; source: string;
  }>>([]);
  const [liveOpen, setLiveOpen] = useState(false);
  const [confirmDelMealId, setConfirmDelMealId] = useState<string | null>(null);
  const [deletingMealId, setDeletingMealId] = useState<string | null>(null);
  const [undoSnapshots, setUndoSnapshots] = useState<Array<{
    id: string; date: string; start_time: string; end_time: string;
    meal_type: string; meal_name: string; calories_kcal: number;
    protein_g: number; carbs_g: number; fat_g: number; fiber_g: number; source: string;
  }>>([]);
  const undoTimerRef = useRef<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const initialScrolledRef = useRef(false);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const cancelRecRef = useRef(false);
  const pollRef = useRef<number | null>(null);

  const PENDING_KEY = "fh_coach_pending_at";

  const loadLiveMeals = () => {
    apiFetch<{ meals: typeof liveMeals }>("/api/today")
      .then((r) => setLiveMeals(r.meals || []))
      .catch(() => {});
  };

  const showUndo = (snaps: typeof undoSnapshots) => {
    if (!snaps.length) return;
    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    setUndoSnapshots(snaps);
    undoTimerRef.current = window.setTimeout(() => {
      setUndoSnapshots([]);
      undoTimerRef.current = null;
    }, 8500);
  };

  const handleUndoRestore = async () => {
    const snaps = [...undoSnapshots];
    if (!snaps.length) return;
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setUndoSnapshots([]);
    try {
      for (const s of snaps) {
        await apiFetch("/api/log/meal/restore", {
          method: "POST",
          body: JSON.stringify({ snapshot: s })
        });
      }
      loadLiveMeals();
      onLogged();
    } catch (e) {
      setError(formatCoachError(e, "Could not restore meal"));
    }
  };

  const deleteLiveMeal = async (id: string) => {
    if (confirmDelMealId !== id) {
      setConfirmDelMealId(id);
      return;
    }
    if (deletingMealId) return;
    setDeletingMealId(id);
    try {
      const res = await apiFetch<{ deleted: boolean; snapshot?: (typeof undoSnapshots)[number] }>("/api/log/meal/delete", {
        method: "POST",
        body: JSON.stringify({ id })
      });
      setConfirmDelMealId(null);
      if (res.snapshot) showUndo([res.snapshot]);
      loadLiveMeals();
      onLogged();
    } catch (e) {
      setError(formatCoachError(e, "Delete failed"));
    } finally {
      setDeletingMealId(null);
    }
  };

  const stopPolling = () => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const scrollToBottom = (instant: boolean) => {
    window.requestAnimationFrame(() => {
      endRef.current?.scrollIntoView({ behavior: instant ? "instant" : "smooth", block: "end" });
      if (instant) {
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      }
    });
  };

  const resizeTextarea = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(144, Math.max(24, el.scrollHeight))}px`;
  };

  useEffect(() => {
    resizeTextarea();
  }, [input]);

  const startPendingPoll = () => {
    if (pollRef.current !== null) return;
    pollRef.current = window.setInterval(async () => {
      const startedAt = Number(localStorage.getItem(PENDING_KEY) || 0);
      if (startedAt && Date.now() - startedAt > 65_000) {
        localStorage.removeItem(PENDING_KEY);
        setSending(false);
        stopPolling();
        return;
      }
      try {
        const res = await apiFetch<{ messages: ChatMsg[] }>("/api/coach/messages");
        setMessages(res.messages);
        const last = res.messages[res.messages.length - 1];
        if (last && last.role === "assistant") {
          localStorage.removeItem(PENDING_KEY);
          setSending(false);
          stopPolling();
          window.setTimeout(() => scrollToBottom(false), 40);
        }
      } catch {
        // Ignore transient offline errors while waiting for background reply
      }
    }, 1800);
  };

  const load = (isInitial = false) => {
    loadLiveMeals();
    apiFetch<{ messages: ChatMsg[] }>("/api/coach/messages")
      .then((res) => {
        setMessages(res.messages);
        const last = res.messages[res.messages.length - 1];
        const pendingAt = Number(localStorage.getItem(PENDING_KEY) || 0);
        const isFreshPending = pendingAt > 0 && Date.now() - pendingAt < 65_000;
        if (isFreshPending && (!last || last.role === "user")) {
          setSending(true);
          startPendingPoll();
        } else if (last && last.role === "assistant") {
          localStorage.removeItem(PENDING_KEY);
          setSending(false);
          stopPolling();
        }
        if (isInitial || !initialScrolledRef.current) {
          initialScrolledRef.current = true;
          window.setTimeout(() => scrollToBottom(true), 40);
        } else {
          window.setTimeout(() => scrollToBottom(false), 40);
        }
      })
      .catch((e) => setError(formatCoachError(e, "Failed to load chat")));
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
    initialScrolledRef.current = false;
    load(true);
    const onResume = () => {
      if (document.visibilityState && document.visibilityState !== "visible") {
        stopMic(true);
        return;
      }
      load(false);
    };
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("focus", onResume);
    return () => {
      stopPolling();
      stopMic(true);
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
      onTypingChange?.(false);
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("focus", onResume);
    };
  }, []);
  useEffect(() => {
    if (sending) scrollToBottom(false);
  }, [sending]);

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
      const mimeCandidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
      const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";
      const rec = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      rec.onstop = async () => {
        const wasCancelled = cancelRecRef.current;
        const mimeType = rec.mimeType || chosenMime || "audio/webm";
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
            reader.onerror = () => reject(new Error("Could not read audio clip."));
            reader.readAsDataURL(blob);
          });
          const audioBase64 = dataUrl.split(",")[1] || "";
          if (!audioBase64) throw new Error("Empty audio recording.");
          const res = await apiFetch<{ text: string; modelUsed?: string }>("/api/coach/transcribe", {
            method: "POST",
            body: JSON.stringify({ audioBase64, mimeType })
          });
          const transcript = (res.text || "").trim();
          if (transcript) {
            setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
          } else {
            setError("Didn't catch any speech — try speaking a bit closer to the mic.");
          }
        } catch (err) {
          setError(formatCoachError(err, "Transcription failed"));
        } finally {
          setTranscribing(false);
        }
      };

      mediaRecRef.current = rec;
      rec.start(250);
      setListening(true);
      setRecSeconds(0);
      recTimerRef.current = window.setInterval(() => {
        setRecSeconds((s) => s + 1);
      }, 1000);
    } catch {
      releaseMicStream();
      setListening(false);
      setError("Microphone permission denied. Allow mic access in browser settings.");
    }
  };

  const toggleMic = () => {
    if (transcribing) return;
    if (listening) {
      stopMic(false);
      return;
    }
    void startRecording();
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

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    stopMic();
    onTypingChange?.(false);
    textareaRef.current?.blur();
    setSending(true);
    setError(null);
    setInput("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    const currentImg = img;
    setImg(null);
    const tempId = -Date.now();
    localStorage.setItem(PENDING_KEY, String(Date.now()));
    setMessages((prev) => [...prev, { id: tempId, role: "user", content: text, has_image: currentImg ? 1 : 0 }]);
    try {
      const out = await apiFetch<{ modelUsed?: string }>("/api/coach/chat", {
        method: "POST",
        body: JSON.stringify({
          message: text,
          imageBase64: currentImg?.base64,
          imageMimeType: currentImg?.mimeType,
          model: selectedModel || undefined
        })
      });
      if (out?.modelUsed) setLastModelUsed(out.modelUsed);
      localStorage.removeItem(PENDING_KEY);
      stopPolling();
      setSending(false);
      load(false);
    } catch (err) {
      const raw = err instanceof Error ? err.message : "";
      const isBackgroundAbort =
        !raw ||
        /failed to fetch|load failed|network|abort|timeout/i.test(raw);
      if (isBackgroundAbort) {
        // Server keeps running via waitUntil — poll seamlessly until the reply lands in D1
        startPendingPoll();
      } else {
        localStorage.removeItem(PENDING_KEY);
        stopPolling();
        setSending(false);
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        setError(formatCoachError(err, "Coach error"));
      }
    }
  };

  const confirmDraft = async (msgId: number, editedDraft: CoachDraft, forceDuplicate = false) => {
    if (confirmingId === msgId) return;
    setConfirmingId(msgId);
    setError(null);
    try {
      const res = await apiFetch<{ confirmed: boolean; saved: string[]; deletedSnapshots?: typeof undoSnapshots }>(
        `/api/coach/confirm/${msgId}`,
        {
          method: "POST",
          body: JSON.stringify({ draft: editedDraft, forceDuplicate })
        }
      );
      setDupWarnById((prev) => {
        if (!(msgId in prev)) return prev;
        const next = { ...prev };
        delete next[msgId];
        return next;
      });
      setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, confirmed: 1 } : m)));
      if (res.deletedSnapshots?.length) showUndo(res.deletedSnapshots);
      load(false);
      onLogged();
    } catch (err) {
      const msg = formatCoachError(err, "Could not confirm & save");
      if (msg.toLowerCase().includes("duplicate meal blocked")) {
        setDupWarnById((prev) => ({ ...prev, [msgId]: msg }));
        return;
      }
      if (msg.toLowerCase().includes("expired")) {
        setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, confirmed: 2 } : m)));
      } else if (msg.toLowerCase().includes("already confirmed") || msg.includes("409")) {
        setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, confirmed: 1 } : m)));
      }
      setError(msg);
    } finally {
      setConfirmingId(null);
    }
  };

  const handleResetChat = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    if (resetting) return;
    setResetting(true);
    setError(null);
    try {
      await apiFetch("/api/coach/reset", { method: "POST" });
      setMessages([]);
      setDupWarnById({});
      setLastModelUsed(null);
      setConfirmReset(false);
      setLiveOpen(false);
      localStorage.removeItem(PENDING_KEY);
    } catch (e) {
      setError(formatCoachError(e, "Could not reset chat"));
    } finally {
      setResetting(false);
    }
  };

  const liveKcal = liveMeals.reduce((s, m) => s + (Number(m.calories_kcal) || 0), 0);
  const liveProt = liveMeals.reduce((s, m) => s + (Number(m.protein_g) || 0), 0);

  return (
    <div className="space-y-4 pb-44">
      {/* Pinned Live Status Strip — always shows exact D1 meals without scrolling up */}
      <div className="sticky top-[56px] z-10 -mx-1 px-1">
        <div
          className="rounded-2xl border border-[var(--border)] shadow-md overflow-hidden"
          style={{ background: "var(--card)" }}
        >
          <div className="w-full px-3.5 py-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => { setLiveOpen((v) => !v); if (!liveOpen) loadLiveMeals(); }}
              className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left bg-transparent border-0 p-0 cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0 text-[12.5px] tabular">
                <span className="w-2 h-2 rounded-full bg-[var(--teal)] shrink-0" />
                <span className="font-bold text-[var(--text)] truncate">
                  Today: {Math.round(liveKcal).toLocaleString()} kcal
                </span>
                <span className="text-[var(--muted)] truncate">
                  · {liveMeals.length} {liveMeals.length === 1 ? "meal" : "meals"} · {Math.round(liveProt)}g P
                </span>
              </div>
              <span className="text-[var(--muted)] shrink-0">
                {liveOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </span>
            </button>

            <button
              type="button"
              disabled={resetting}
              onClick={(e) => {
                e.stopPropagation();
                void handleResetChat();
              }}
              onBlur={() => setConfirmReset(false)}
              className={`shrink-0 rounded-full border-0 cursor-pointer inline-flex items-center justify-center gap-1 disabled:opacity-50 transition-colors ${
                confirmReset
                  ? "px-2.5 h-7 bg-[var(--rose)] text-white text-[11px] font-bold"
                  : "w-7 h-7 fh-soft text-[var(--muted)] hover:text-[var(--rose)]"
              }`}
              title="Clear chat & start fresh"
              aria-label="Clear chat and start fresh"
            >
              {resetting ? "…" : confirmReset ? "Reset?" : <Trash2 className="w-3.5 h-3.5" />}
            </button>
          </div>

          {liveOpen && (
            <div className="px-3.5 pb-3 pt-1.5 border-t border-[var(--border)] space-y-2 max-h-56 overflow-y-auto">
              {liveMeals.length === 0 ? (
                <div className="text-[12.5px] text-[var(--muted)] py-1">No meals logged today.</div>
              ) : (
                liveMeals.map((m) => {
                  const isConfirm = confirmDelMealId === m.id;
                  const isDel = deletingMealId === m.id;
                  return (
                    <div key={m.id} className="flex items-center justify-between gap-2 text-[12.5px] border-b last:border-0 pb-1.5 last:pb-0" style={{ borderColor: "var(--border)" }}>
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold truncate">{m.meal_name}</div>
                        <div className="text-[11px] text-[var(--muted)] tabular">
                          {m.calories_kcal} kcal · {Math.round(m.protein_g)}g P · {Math.round(m.fiber_g)}g Fib
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isDel}
                        onClick={() => deleteLiveMeal(m.id)}
                        onBlur={() => { if (confirmDelMealId === m.id) setConfirmDelMealId(null); }}
                        className={`shrink-0 rounded-full border-0 cursor-pointer inline-flex items-center justify-center disabled:opacity-50 ${
                          isConfirm
                            ? "px-2.5 h-7 bg-[var(--rose)] text-white text-[11px] font-bold"
                            : "w-7 h-7 fh-soft text-[var(--muted)] hover:text-[var(--rose)]"
                        }`}
                        aria-label={isConfirm ? `Confirm delete ${m.meal_name}` : `Delete ${m.meal_name}`}
                      >
                        {isConfirm ? (isDel ? "…" : "Delete?") : <Trash2 className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  );
                })
              )}
              <div className="pt-2 border-t border-[var(--border)] flex justify-end">
                <button
                  type="button"
                  disabled={resetting}
                  onClick={handleResetChat}
                  onBlur={() => setConfirmReset(false)}
                  className={`px-3 py-1 rounded-full text-[11.5px] font-semibold cursor-pointer border-0 disabled:opacity-50 ${
                    confirmReset
                      ? "bg-[var(--rose)] text-white"
                      : "fh-soft text-[var(--muted)] hover:text-[var(--rose)]"
                  }`}
                >
                  {resetting ? "Clearing…" : confirmReset ? "Tap again to clear chat & memory" : "Clear chat & start fresh"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-[var(--rose)]/40 bg-[var(--card)] p-3.5 text-[13px] text-[var(--rose)]">
          {error}
        </div>
      )}

      {/* Gemini-style Full-Width Conversation Thread */}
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
          let draft: CoachDraft | null = null;
          if (m.draft_json) {
            try { draft = JSON.parse(m.draft_json) as CoachDraft; } catch { draft = null; }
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
            <div key={m.id} className="ios-msg space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--teal)]">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Coach</span>
              </div>
              <div className="space-y-3">
                {renderSimpleMarkdown(m.content)}
                {draft && m.confirmed === 2 ? (
                  <div className="rounded-xl px-3 py-2 border border-[var(--border)] bg-[var(--surface-2)]/50 text-[12px] text-[var(--muted)]">
                    Draft expired — replaced by a newer draft
                  </div>
                ) : draft ? (
                  <EditableDraftCard
                    draft={draft}
                    confirmed={m.confirmed === 1}
                    saving={confirmingId === m.id}
                    duplicateWarning={dupWarnById[m.id]}
                    onConfirm={(edited) => confirmDraft(m.id, edited, false)}
                    onConfirmForce={(edited) => confirmDraft(m.id, edited, true)}
                  />
                ) : null}
              </div>
            </div>
          );
        })}
        {sending && (
          <div className="ios-msg flex items-center gap-1.5 text-[var(--teal)] animate-pulse">
            <Sparkles className="w-3.5 h-3.5" />
            <span className="text-[14px] text-[var(--muted)]">Thinking…</span>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Antigravity-Style Spacious Composer (docks flush above keyboard when typing) */}
      <div
        className="fixed left-1/2 -translate-x-1/2 w-full max-w-md z-20 px-3 pt-2 pb-2 transition-all duration-200 space-y-2"
        style={{
          bottom: keyboardOpen ? "calc(6px + env(safe-area-inset-bottom, 0px))" : "calc(76px + env(safe-area-inset-bottom, 0px))",
          background: "linear-gradient(180deg, transparent 0%, var(--bg) 28%)"
        }}
      >
        {undoSnapshots.length > 0 && (
          <div className="rounded-2xl px-3.5 py-2 border border-[var(--amber)]/40 bg-[var(--card)] shadow-md flex items-center justify-between gap-2 text-[12.5px]">
            <span className="truncate font-medium">
              Deleted {undoSnapshots.length === 1 ? undoSnapshots[0].meal_name : `${undoSnapshots.length} meals`}
            </span>
            <button
              type="button"
              onClick={handleUndoRestore}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[var(--teal)] text-[#04140e] text-[12px] font-bold shrink-0 cursor-pointer border-0"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Undo
            </button>
          </div>
        )}
        <div
          className={`rounded-[24px] bg-[var(--card)] border px-3.5 pt-3 pb-2.5 shadow-lg transition-colors space-y-2.5 ${
            listening ? "border-[var(--rose)] ring-2 ring-[var(--rose)]/20" : "border-[var(--border)] focus-within:border-[var(--muted)]/60"
          }`}
        >
          {img && (
            <div className="relative inline-block">
              <img
                src={img.dataUrl}
                alt={img.name}
                className="w-14 h-14 object-cover rounded-xl border border-[var(--border)]"
              />
              <button
                type="button"
                onClick={() => setImg(null)}
                className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[var(--text)] text-[var(--surface)] inline-flex items-center justify-center cursor-pointer border-0 shadow"
                aria-label="Remove attached photo"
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
                send();
              }
            }}
            placeholder={
              transcribing
                ? "Transcribing with Gemini…"
                : listening
                ? `Recording ${Math.floor(recSeconds / 60)}:${String(recSeconds % 60).padStart(2, "0")}… tap Stop when done`
                : "Ask coach, log a meal, or delete one…"
            }
            className="w-full resize-none bg-transparent text-[15px] leading-snug text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none overflow-y-auto"
            style={{ minHeight: 28, maxHeight: 168 }}
          />

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-1.5 relative">
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onFile} />
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => fileRef.current?.click()}
                className="w-9 h-9 rounded-full bg-transparent hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)] inline-flex items-center justify-center shrink-0 cursor-pointer border-0"
                title="Attach photo"
                aria-label="Attach photo"
              >
                <Plus className="w-5 h-5" />
              </button>

              {(() => {
                const models = [
                  { id: "", label: "Auto", desc: "Best available + fallback" },
                  { id: "gemini-helium", label: "Helium", desc: "Strongest reasoning" },
                  { id: "gemini-3.8-flash", label: "3.8 Flash", desc: "Balanced & fast" },
                  { id: "gemini-3.5-flash-lite", label: "3.5 Lite", desc: "Ultra fast" }
                ];
                const cur = models.find((x) => x.id === selectedModel) || models[0];
                return (
                  <div className="relative flex items-center gap-1.5">
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setModelMenuOpen((v) => !v)}
                      className="h-8 px-2.5 rounded-full bg-[var(--surface-2)]/80 hover:bg-[var(--surface-2)] text-[var(--text)] text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer border border-[var(--border)]"
                      aria-label="Choose AI model"
                    >
                      <span>{cur.label}</span>
                      <ChevronUp className={`w-3.5 h-3.5 text-[var(--muted)] transition-transform ${modelMenuOpen ? "" : "rotate-180"}`} />
                    </button>
                    {lastModelUsed && (
                      <span className="text-[10px] font-medium text-[var(--muted)] tabular truncate max-w-[84px]" title={`Last answered by ${lastModelUsed}`}>
                        {lastModelUsed.replace(/^gemini-/, "")}
                      </span>
                    )}
                    {modelMenuOpen && (
                      <div
                        className="absolute bottom-10 left-0 w-48 rounded-2xl border border-[var(--border)] shadow-2xl p-1.5 z-40 space-y-0.5"
                        style={{ background: "var(--card)" }}
                      >
                        {models.map((opt) => {
                          const active = opt.id === selectedModel;
                          return (
                            <button
                              key={opt.id || "auto"}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                setSelectedModel(opt.id);
                                try { localStorage.setItem("fh_coach_model", opt.id); } catch {}
                                setModelMenuOpen(false);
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
                );
              })()}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={transcribing}
                onMouseDown={(e) => e.preventDefault()}
                onClick={toggleMic}
                className={`h-9 rounded-full inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer border-0 transition-all disabled:opacity-50 ${
                  listening
                    ? "px-3 bg-[var(--rose)] text-white animate-pulse text-[12px] font-bold tabular"
                    : transcribing
                    ? "px-3 bg-[var(--surface-2)] text-[var(--teal)] text-[11.5px] font-bold"
                    : "w-9 bg-transparent hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]"
                }`}
                title={transcribing ? "Transcribing…" : listening ? "Stop & transcribe" : "Voice input (Gemini Audio)"}
                aria-label={transcribing ? "Transcribing audio" : listening ? "Stop recording and transcribe" : "Record voice message"}
              >
                {transcribing ? (
                  "…"
                ) : listening ? (
                  <>
                    <MicOff className="w-4 h-4" />
                    {Math.floor(recSeconds / 60)}:{String(recSeconds % 60).padStart(2, "0")}
                  </>
                ) : (
                  <Mic className="w-4.5 h-4.5" />
                )}
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={send}
                disabled={sending || !input.trim()}
                className="w-9 h-9 rounded-full bg-[#3b82f6] text-white inline-flex items-center justify-center shrink-0 cursor-pointer border-0 disabled:opacity-35 transition-opacity"
                aria-label="Send message"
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
