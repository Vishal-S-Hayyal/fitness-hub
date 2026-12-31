import type { Env } from "./env";
import { getAllowedEmails, logJson, parseCookies, timingSafeEqualStr } from "./env";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";

// Verified Google Health API v4 scopes matching working my-health-mcp
export const GOOGLE_HEALTH_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly",
  "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.writeonly",
  "https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly",
  "https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.writeonly",
  "https://www.googleapis.com/auth/googlehealth.sleep.readonly",
  "https://www.googleapis.com/auth/googlehealth.sleep.writeonly",
  "https://www.googleapis.com/auth/googlehealth.nutrition.readonly",
  "https://www.googleapis.com/auth/googlehealth.nutrition.writeonly"
].join(" ");

export const SESSION_COOKIE = "fh_session";
const TOKEN_KV_KEY = "google_oauth_tokens";

export interface SessionRecord {
  email: string;
  createdAt: number;
}

export interface StoredTokens {
  email: string;
  access_token: string;
  refresh_token?: string;
  expires_at: number;
  scope?: string;
  updated_at: string;
}

export function buildLoginRedirectUrl(redirectUri: string, clientId: string, state: string): string {
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_HEALTH_SCOPES);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "select_account consent");
  url.searchParams.set("state", state);
  return url.toString();
}

export async function createOAuthState(env: Env): Promise<string> {
  const state = crypto.randomUUID();
  await env.KV.put(`oauth_state:${state}`, "1", { expirationTtl: 600 });
  return state;
}

export async function exchangeCodeForSession(
  env: Env,
  code: string,
  state: string,
  redirectUri: string
): Promise<{ sessionId: string; email: string } | { error: string; status: number }> {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return { error: "Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET secret in Worker settings.", status: 500 };
  }

  const validState = await env.KV.get(`oauth_state:${state}`);
  if (!validState) {
    return { error: "Invalid or expired OAuth state. Please try signing in again.", status: 400 };
  }
  await env.KV.delete(`oauth_state:${state}`);

  const tokenResp = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: "authorization_code"
    })
  });

  const tokens = (await tokenResp.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };

  if (!tokenResp.ok || !tokens.access_token) {
    logJson("error", "oauth_token_exchange_failed", { status: tokenResp.status, error: tokens.error });
    return { error: `Google token exchange failed: ${tokens.error_description || tokens.error || tokenResp.status}`, status: 400 };
  }

  const userResp = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${tokens.access_token}` }
  });
  const user = (await userResp.json()) as { email?: string };
  const email = (user.email || "").trim().toLowerCase();
  if (!email) {
    return { error: "Could not read Google account email.", status: 400 };
  }

  const allowed = getAllowedEmails(env);
  if (allowed.length === 0) {
    logJson("error", "oauth_missing_allowlist", {});
    return { error: "Missing ALLOWED_EMAIL / ALLOWED_EMAILS secret in Worker settings.", status: 500 };
  }
  if (!allowed.some((a) => timingSafeEqualStr(a, email))) {
    logJson("warn", "oauth_unauthorized_email", { email });
    return { error: `Unauthorized account (${email}). Check ALLOWED_EMAIL / ALLOWED_EMAILS secret.`, status: 403 };
  }

  const existing = (await env.KV.get<StoredTokens>(TOKEN_KV_KEY, "json")) || null;
  const isPrimarySyncAccount = !existing?.email || existing.email.toLowerCase() === email;
  if (isPrimarySyncAccount) {
    const record: StoredTokens = {
      email,
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token || existing?.refresh_token,
      expires_at: Date.now() + Number(tokens.expires_in || 3600) * 1000,
      scope: tokens.scope,
      updated_at: new Date().toISOString()
    };
    await env.KV.put(TOKEN_KV_KEY, JSON.stringify(record));
  } else {
    logJson("info", "oauth_viewer_login_preserved_sync_tokens", { viewerEmail: email, syncEmail: existing.email });
  }

  const sessionId = crypto.randomUUID();
  const session: SessionRecord = { email, createdAt: Date.now() };
  await env.KV.put(`session:${sessionId}`, JSON.stringify(session), {
    expirationTtl: 60 * 60 * 24 * 30
  });

  logJson("info", "oauth_login_success", {
    email,
    isPrimarySyncAccount,
    hasRefreshToken: Boolean(tokens.refresh_token || existing?.refresh_token)
  });
  return { sessionId, email };
}

export async function getSession(cookieHeader: string | undefined, env: Env): Promise<SessionRecord | null> {
  const cookies = parseCookies(cookieHeader);
  const sid = cookies[SESSION_COOKIE];
  if (!sid) return null;
  return env.KV.get<SessionRecord>(`session:${sid}`, "json");
}

export async function deleteSession(cookieHeader: string | undefined, env: Env): Promise<void> {
  const cookies = parseCookies(cookieHeader);
  const sid = cookies[SESSION_COOKIE];
  if (sid) await env.KV.delete(`session:${sid}`);
}

export async function getValidGoogleAccessToken(env: Env): Promise<{ token: string } | { error: string; status: number }> {
  const stored = await env.KV.get<StoredTokens>(TOKEN_KV_KEY, "json");
  if (!stored) {
    return { error: "Google Health not connected yet. Sign in to sync live data.", status: 401 };
  }

  const now = Date.now();
  if (stored.access_token && stored.expires_at - now > 60_000) {
    return { token: stored.access_token };
  }

  if (!stored.refresh_token) {
    return { error: "Missing refresh token. Please reconnect your Google account.", status: 401 };
  }
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return { error: "Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET secret.", status: 500 };
  }

  const resp = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: stored.refresh_token,
      grant_type: "refresh_token"
    })
  });

  if (!resp.ok) {
    const errText = await resp.text();
    logJson("error", "oauth_refresh_failed", { status: resp.status, body: errText.slice(0, 300) });
    const hint = errText.includes("invalid_grant")
      ? "Token expired/revoked — check that Google OAuth consent screen is 'In production' (Testing expires in 7 days) and sign in again."
      : `Google token refresh failed (HTTP ${resp.status}).`;
    return { error: hint, status: 401 };
  }

  const refreshed = (await resp.json()) as { access_token: string; expires_in?: number; refresh_token?: string };
  const updated: StoredTokens = {
    ...stored,
    access_token: refreshed.access_token,
    refresh_token: refreshed.refresh_token || stored.refresh_token,
    expires_at: now + Number(refreshed.expires_in || 3600) * 1000,
    updated_at: new Date().toISOString()
  };
  await env.KV.put(TOKEN_KV_KEY, JSON.stringify(updated));
  return { token: updated.access_token };
}

export async function getAuthStatus(env: Env): Promise<{ connected: boolean; email: string | null; hasRefreshToken: boolean; expiresAt: number | null; secretsConfigured: boolean }> {
  const stored = await env.KV.get<StoredTokens>(TOKEN_KV_KEY, "json");
  return {
    connected: Boolean(stored?.access_token),
    email: stored?.email || null,
    hasRefreshToken: Boolean(stored?.refresh_token),
    expiresAt: stored?.expires_at || null,
    secretsConfigured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
  };
}
