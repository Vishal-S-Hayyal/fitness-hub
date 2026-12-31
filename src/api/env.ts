export interface Env {
  DB: D1Database;
  KV: KVNamespace;
  ASSETS: Fetcher;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  ALLOWED_EMAIL?: string;
  ALLOWED_EMAILS?: string;
}

export const IST_OFFSET_MS = 5.5 * 3600 * 1000;
export const IST_OFFSET_STR = "+19800s";

export interface IstParts {
  dateStr: string;
  hour: number;
  minute: number;
  greeting: string;
  displayDate: string;
}

export function getISTParts(ms = Date.now()): IstParts {
  const ist = new Date(ms + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const day = String(ist.getUTCDate()).padStart(2, "0");
  const hour = ist.getUTCHours();
  const minute = ist.getUTCMinutes();
  const dateStr = `${year}-${month}-${day}`;
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const displayDate = new Intl.DateTimeFormat("en-IN", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short"
  }).format(new Date(Date.UTC(year, ist.getUTCMonth(), ist.getUTCDate())));
  return { dateStr, hour, minute, greeting, displayDate };
}

export function shiftDateYmd(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function isoToIstDate(iso: string | undefined | null): string {
  if (!iso) return getISTParts().dateStr;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso.slice(0, 10);
  return getISTParts(ms).dateStr;
}

export function parseYmdUtc(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

export function logJson(level: "info" | "warn" | "error", event: string, data: Record<string, unknown> = {}): void {
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...data
  });
  if (level === "error") console.error(payload);
  else if (level === "warn") console.warn(payload);
  else console.log(payload);
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

export function getAllowedEmails(env: Env): string[] {
  return `${env.ALLOWED_EMAIL || ""},${env.ALLOWED_EMAILS || ""}`
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i += 1) diff |= ab[i] ^ bb[i];
  return diff === 0;
}
