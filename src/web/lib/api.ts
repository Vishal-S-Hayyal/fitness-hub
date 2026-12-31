export async function apiFetch<T = Record<string, unknown>>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const resp = await fetch(path, { ...init, headers, credentials: "same-origin" });
  const text = await resp.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(`HTTP ${resp.status}: ${text.slice(0, 180)}`);
    }
  }
  if (!resp.ok) {
    const msg = typeof json.error === "string" ? json.error : `Request failed (HTTP ${resp.status})`;
    throw new Error(msg);
  }
  return json as T;
}

export function fmtTimeAgo(iso: string | null | undefined): string {
  if (!iso) return "Never synced";
  const ms = Date.now() - Date.parse(iso);
  if (Number.isNaN(ms) || ms < 0) return "Just now";
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export function fmtHoursMin(totalMin: number | null | undefined): string {
  const m = Math.max(0, Math.round(Number(totalMin || 0)));
  if (m === 0) return "0m";
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h > 0 ? `${h}h ${rem}m` : `${rem}m`;
}
