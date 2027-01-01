import { IST_OFFSET_STR, logJson, parseYmdUtc } from "./env";

const HEALTH_API_BASE = "https://health.googleapis.com/v4/users/me";

// High-density & activity types chunked safely at <=14 days per dailyRollUp request
const SHORT_ROLLUP_TYPES = new Set([
  "calories-in-heart-rate-zone",
  "heart-rate",
  "active-minutes",
  "active-zone-minutes",
  "active-energy-burned",
  "total-calories",
  "steps",
  "distance"
]);

export interface HealthApiError {
  endpoint: string;
  status: number;
  message: string;
}

export interface RollupResult {
  rollupDataPoints: Record<string, unknown>[];
  errors: HealthApiError[];
  truncated: boolean;
}

export interface ReconcileResult {
  dataPoints: Record<string, unknown>[];
  error?: HealthApiError;
  truncated: boolean;
}

function addDaysUtc(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 86_400_000);
}

function toCivilDateTime(d: Date) {
  return {
    date: {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate()
    },
    time: { hours: 0, minutes: 0, seconds: 0 }
  };
}

export function civilDateToYmd(civil: unknown): string | null {
  const c = civil as { date?: { year?: number; month?: number; day?: number } } | undefined;
  const d = c?.date;
  if (!d?.year || !d?.month || !d?.day) return null;
  return `${String(d.year).padStart(4, "0")}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
}

export function resolveInterval(startIso: string, endIso: string | undefined, defaultDurationMs: number): { startTime: string; endTime: string } {
  const startMs = Date.parse(startIso);
  if (Number.isNaN(startMs)) {
    throw new Error(`Invalid startTime ISO string: ${startIso}`);
  }
  const endMs = endIso ? Date.parse(endIso) : startMs + defaultDurationMs;
  const safeEndMs = Number.isNaN(endMs) || endMs <= startMs ? startMs + defaultDurationMs : endMs;
  return {
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(safeEndMs).toISOString()
  };
}

async function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function healthRequest<T = Record<string, unknown>>(
  accessToken: string,
  path: string,
  init: RequestInit = {},
  retries = 1
): Promise<{ data: T } | { error: HealthApiError }> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${accessToken}`);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  for (let attempt = 0; attempt <= retries; attempt++) {
    const resp = await fetch(`${HEALTH_API_BASE}${path}`, { ...init, headers });
    if (resp.ok) {
      const text = await resp.text();
      if (!text) return { data: {} as T };
      try {
        return { data: JSON.parse(text) as T };
      } catch {
        return { data: {} as T };
      }
    }
    const isTransient = resp.status === 429 || resp.status >= 500;
    if (isTransient && attempt < retries) {
      const jitter = Math.floor(Math.random() * 250);
      await sleepMs(400 * (attempt + 1) + jitter);
      continue;
    }
    const txt = await resp.text();
    const err: HealthApiError = {
      endpoint: path,
      status: resp.status,
      message: txt.slice(0, 400) || `HTTP ${resp.status}`
    };
    logJson("warn", "google_health_api_error", { endpoint: path, status: resp.status, message: err.message.slice(0, 200) });
    return { error: err };
  }

  return { error: { endpoint: path, status: 500, message: "Exhausted retries" } };
}

export async function fetchDailyRollupChunked(
  accessToken: string,
  dataType: string,
  startDateStr: string,
  endDateStr: string,
  dataSourceFamily = "all-sources"
): Promise<RollupResult> {
  const maxSpan = SHORT_ROLLUP_TYPES.has(dataType) ? 14 : 90;
  const start = parseYmdUtc(startDateStr);
  const endExclusive = addDaysUtc(parseYmdUtc(endDateStr), 1);

  const chunks: Array<{ start: Date; end: Date }> = [];
  let cursor = start;
  while (cursor < endExclusive) {
    const next = addDaysUtc(cursor, maxSpan);
    chunks.push({ start: cursor, end: next < endExclusive ? next : endExclusive });
    cursor = next;
  }

  const rollupDataPoints: Record<string, unknown>[] = [];
  const errors: HealthApiError[] = [];
  let truncated = false;

  for (const ch of chunks) {
    let pageToken: string | undefined;
    let pages = 0;
    const maxChunkPages = 4;

    while (pages < maxChunkPages) {
      const res = await healthRequest<{ rollupDataPoints?: Record<string, unknown>[]; nextPageToken?: string }>(
        accessToken,
        `/dataTypes/${encodeURIComponent(dataType)}/dataPoints:dailyRollUp`,
        {
          method: "POST",
          body: JSON.stringify({
            range: {
              start: toCivilDateTime(ch.start),
              end: toCivilDateTime(ch.end)
            },
            windowSizeDays: 1,
            pageSize: maxSpan,
            ...(pageToken ? { pageToken } : {}),
            dataSourceFamily: `users/me/dataSourceFamilies/${dataSourceFamily}`
          })
        }
      );
      if ("error" in res) {
        errors.push(res.error);
        truncated = true;
        break;
      }
      if (Array.isArray(res.data.rollupDataPoints)) {
        rollupDataPoints.push(...res.data.rollupDataPoints);
      }
      pageToken = typeof res.data.nextPageToken === "string" && res.data.nextPageToken ? res.data.nextPageToken : undefined;
      pages += 1;
      if (!pageToken) break;
    }
    if (pageToken) truncated = true;
  }

  return { rollupDataPoints, errors, truncated };
}

export async function fetchReconcilePaginated(
  accessToken: string,
  dataType: string,
  filter?: string,
  pageSize = 100,
  maxPages = 5,
  stopWhen?: (dp: Record<string, unknown>) => boolean
): Promise<ReconcileResult> {
  const effectivePageSize = dataType === "sleep" || dataType === "exercise" ? Math.min(pageSize, 25) : pageSize;
  const dataPoints: Record<string, unknown>[] = [];
  let pageToken: string | undefined;
  let pages = 0;

  while (pages < maxPages) {
    const params = new URLSearchParams({ pageSize: String(effectivePageSize) });
    if (filter) params.set("filter", filter);
    if (pageToken) params.set("pageToken", pageToken);

    const res = await healthRequest<{ dataPoints?: Record<string, unknown>[]; nextPageToken?: string }>(
      accessToken,
      `/dataTypes/${encodeURIComponent(dataType)}/dataPoints:reconcile?${params.toString()}`
    );
    if ("error" in res) {
      return { dataPoints, error: res.error, truncated: true };
    }
    let stoppedEarly = false;
    if (Array.isArray(res.data.dataPoints)) {
      for (const dp of res.data.dataPoints) {
        if (stopWhen && stopWhen(dp)) {
          stoppedEarly = true;
          break;
        }
        dataPoints.push(dp);
      }
    }
    if (stoppedEarly) {
      return { dataPoints, truncated: false };
    }
    pageToken = typeof res.data.nextPageToken === "string" && res.data.nextPageToken ? res.data.nextPageToken : undefined;
    pages += 1;
    if (!pageToken) break;
  }

  return { dataPoints, truncated: Boolean(pageToken) };
}

// Writes (matching verified my-health-mcp contracts)
export async function createHydrationLog(
  accessToken: string,
  milliliters: number,
  startIso = new Date().toISOString()
): Promise<{ id: string; startTime: string; endTime: string }> {
  const { startTime, endTime } = resolveInterval(startIso, undefined, 60_000);
  const res = await healthRequest<{ name?: string; id?: string }>(
    accessToken,
    "/dataTypes/hydration-log/dataPoints",
    {
      method: "POST",
      body: JSON.stringify({
        hydrationLog: {
          interval: {
            startTime,
            startUtcOffset: IST_OFFSET_STR,
            endTime,
            endUtcOffset: IST_OFFSET_STR
          },
          amountConsumed: { milliliters, userProvidedUnit: "MILLILITER" }
        }
      })
    }
  );
  if ("error" in res) {
    throw new Error(`Google Health hydration write failed (${res.error.status}): ${res.error.message}`);
  }
  const d = res.data as { dataPointName?: string; name?: string; id?: string };
  const id = String(d.dataPointName || d.name || d.id || `hyd_${Date.now()}`);
  return { id, startTime, endTime };
}

export interface MealWriteInput {
  mealName: string;
  mealType: "BREAKFAST" | "LUNCH" | "DINNER" | "SNACK";
  caloriesKcal: number;
  proteinGrams?: number;
  carbsGrams?: number;
  fatGrams?: number;
  fiberGrams?: number;
  startIso?: string;
}

export async function createMealLog(
  accessToken: string,
  input: MealWriteInput
): Promise<{ id: string; startTime: string; endTime: string }> {
  const { startTime, endTime } = resolveInterval(input.startIso || new Date().toISOString(), undefined, 30 * 60_000);
  const nutrients: Array<{ nutrient: string; quantity: { grams: number } }> = [];
  if (input.proteinGrams !== undefined) {
    nutrients.push({ nutrient: "PROTEIN", quantity: { grams: input.proteinGrams } });
  }
  if (input.fiberGrams !== undefined && input.fiberGrams > 0) {
    nutrients.push({ nutrient: "DIETARY_FIBER", quantity: { grams: input.fiberGrams } });
  }

  const body = {
    nutritionLog: {
      interval: {
        startTime,
        startUtcOffset: IST_OFFSET_STR,
        endTime,
        endUtcOffset: IST_OFFSET_STR
      },
      foodDisplayName: input.mealName,
      mealType: input.mealType,
      energy: { kcal: Math.round(input.caloriesKcal) },
      ...(input.carbsGrams !== undefined ? { totalCarbohydrate: { grams: input.carbsGrams } } : {}),
      ...(input.fatGrams !== undefined ? { totalFat: { grams: input.fatGrams } } : {}),
      ...(nutrients.length > 0 ? { nutrients } : {})
    }
  };

  let res = await healthRequest<{ name?: string; id?: string }>(
    accessToken,
    "/dataTypes/nutrition-log/dataPoints",
    { method: "POST", body: JSON.stringify(body) }
  );

  // Fallback if API rejects DIETARY_FIBER enum name — retry with PROTEIN only so meal never fails silently
  if ("error" in res && input.fiberGrams && res.error.status === 400 && res.error.message.includes("DIETARY_FIBER")) {
    const fallbackNutrients = input.proteinGrams !== undefined
      ? [{ nutrient: "PROTEIN", quantity: { grams: input.proteinGrams } }]
      : [];
    res = await healthRequest<{ name?: string; id?: string }>(
      accessToken,
      "/dataTypes/nutrition-log/dataPoints",
      {
        method: "POST",
        body: JSON.stringify({
          nutritionLog: {
            ...body.nutritionLog,
            nutrients: fallbackNutrients.length > 0 ? fallbackNutrients : undefined
          }
        })
      }
    );
  }

  if ("error" in res) {
    throw new Error(`Google Health meal write failed (${res.error.status}): ${res.error.message}`);
  }
  const d = res.data as { dataPointName?: string; name?: string; id?: string };
  const id = String(d.dataPointName || d.name || d.id || `meal_${Date.now()}`);
  return { id, startTime, endTime };
}

export async function safeReplaceMealLog(
  accessToken: string,
  oldResourceName: string,
  newInput: MealWriteInput
): Promise<{ id: string; startTime: string; endTime: string; deletedOld: boolean }> {
  // Rule: create replacement FIRST, then batchDelete old so zero data loss on failure
  const created = await createMealLog(accessToken, newInput);
  let deletedOld = false;
  if (oldResourceName.startsWith("users/")) {
    const delRes = await healthRequest(accessToken, "/dataTypes/nutrition-log/dataPoints:batchDelete", {
      method: "POST",
      body: JSON.stringify({ names: [oldResourceName] })
    });
    deletedOld = !("error" in delRes);
  }
  return { ...created, deletedOld };
}

export async function deleteMealLog(
  accessToken: string,
  resourceName: string
): Promise<{ deleted: boolean; reason?: string }> {
  if (!resourceName.startsWith("users/")) {
    return { deleted: false, reason: "local_only" };
  }
  const delRes = await healthRequest(accessToken, "/dataTypes/nutrition-log/dataPoints:batchDelete", {
    method: "POST",
    body: JSON.stringify({ names: [resourceName] })
  });
  if ("error" in delRes) {
    return { deleted: false, reason: `HTTP ${delRes.error.status}: ${delRes.error.message}` };
  }
  return { deleted: true };
}

export async function createWorkoutLog(
  accessToken: string,
  displayName: string,
  exerciseType: string,
  durationMin: number,
  notes?: string,
  endIso = new Date().toISOString()
): Promise<{ id: string; startTime: string; endTime: string }> {
  const endMs = Date.parse(endIso);
  const startMs = endMs - Math.max(1, durationMin) * 60_000;
  const startTime = new Date(startMs).toISOString();
  const endTime = new Date(endMs).toISOString();

  const res = await healthRequest<{ name?: string; id?: string }>(
    accessToken,
    "/dataTypes/exercise/dataPoints",
    {
      method: "POST",
      body: JSON.stringify({
        exercise: {
          interval: {
            startTime,
            startUtcOffset: IST_OFFSET_STR,
            endTime,
            endUtcOffset: IST_OFFSET_STR
          },
          exerciseType,
          displayName,
          ...(notes ? { notes } : {})
        }
      })
    }
  );
  if ("error" in res) {
    throw new Error(`Google Health workout write failed (${res.error.status}): ${res.error.message}`);
  }
  const wd = res.data as { dataPointName?: string; name?: string; id?: string };
  return { id: String(wd.dataPointName || wd.name || wd.id || `wo_${Date.now()}`), startTime, endTime };
}

export async function createBodyMetricsLog(
  accessToken: string,
  weightKg?: number,
  bodyFatPct?: number,
  timestampIso = new Date().toISOString()
): Promise<{ weightId?: string; bodyFatId?: string }> {
  const out: { weightId?: string; bodyFatId?: string } = {};
  if (weightKg && weightKg > 0) {
    const res = await healthRequest<{ dataPointName?: string; name?: string; id?: string }>(
      accessToken,
      "/dataTypes/weight/dataPoints",
      {
        method: "POST",
        body: JSON.stringify({
          weight: {
            weightGrams: Math.round(weightKg * 1000),
            sampleTime: { physicalTime: timestampIso, utcOffset: IST_OFFSET_STR }
          }
        })
      }
    );
    if ("error" in res) {
      throw new Error(`Google Health weight write failed (${res.error.status}): ${res.error.message}`);
    }
    out.weightId = String(res.data.dataPointName || res.data.name || res.data.id || `wt_${Date.now()}`);
  }
  if (bodyFatPct && bodyFatPct > 0) {
    const res = await healthRequest<{ dataPointName?: string; name?: string; id?: string }>(
      accessToken,
      "/dataTypes/body-fat/dataPoints",
      {
        method: "POST",
        body: JSON.stringify({
          bodyFat: {
            percentage: bodyFatPct,
            sampleTime: { physicalTime: timestampIso, utcOffset: IST_OFFSET_STR }
          }
        })
      }
    );
    if ("error" in res) {
      throw new Error(`Google Health body-fat write failed (${res.error.status}): ${res.error.message}`);
    }
    out.bodyFatId = String(res.data.dataPointName || res.data.name || res.data.id || `bf_${Date.now()}`);
  }
  return out;
}
