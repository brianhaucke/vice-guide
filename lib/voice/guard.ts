import "server-only";

// Request checks shared by the /api/voice routes. Like /api/ask's limiter,
// the counters live in server memory: they reset on restart and aren't shared
// across instances. Provider dashboards' spending limits are the hard cap.

// Voice routes are on in development, and in production only with
// VOICE_ENABLED=1. When off they answer 404 and /api/ask issues no speech token.
export function isVoiceEnabled(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.VOICE_ENABLED === "1";
}

// Requests from another site are refused. A missing Origin (curl, same-origin
// GET) is allowed; the speech route is protected by its signed token instead.
export function isForeignOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host !== request.headers.get("host");
  } catch {
    return true;
  }
}

// Same client key as /api/ask uses.
export function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
}

// An app-wide hourly budget. `take(cost)` returns false once the hour's budget
// is spent; it resets at the top of each hour.
export function hourlyBudget(limit: number) {
  let window = { hour: -1, used: 0 };
  return {
    take(cost = 1): boolean {
      const hour = Math.floor(Date.now() / 3_600_000);
      if (window.hour !== hour) window = { hour, used: 0 };
      if (window.used + cost > limit) return false;
      window.used += cost;
      return true;
    },
  };
}

// A sliding one-minute limit per client. `take(key)` returns null when the
// request is allowed, or the seconds to wait.
export function perMinuteLimit(limit: number) {
  const recentByKey = new Map<string, number[]>();
  return {
    take(key: string): number | null {
      const now = Date.now();
      if (recentByKey.size > 10_000) {
        for (const [k, times] of recentByKey) if (now - times[times.length - 1] >= 60_000) recentByKey.delete(k);
      }
      const recent = (recentByKey.get(key) ?? []).filter((time) => now - time < 60_000);
      if (recent.length >= limit) {
        recentByKey.set(key, recent);
        return Math.max(1, Math.ceil((recent[0] + 60_000 - now) / 1000));
      }
      recent.push(now);
      recentByKey.set(key, recent);
      return null;
    },
  };
}

// At most `maxPlays` speech requests per token while the token is valid, so
// one answer can't be replayed hundreds of times. In memory and per process:
// it resets on restart and isn't shared across instances, so it's an
// incremental limit, not a complete defence (see the hardening checklist).
export function perTokenLimit(maxPlays: number) {
  const plays = new Map<string, { count: number; expiresAt: number }>();
  return {
    take(token: string, expiresAt: number, now = Date.now()): boolean {
      if (plays.size > 1_000) {
        for (const [key, entry] of plays) if (entry.expiresAt <= now) plays.delete(key);
      }
      const entry = plays.get(token);
      if (!entry || entry.expiresAt <= now) {
        plays.set(token, { count: 1, expiresAt });
        return true;
      }
      if (entry.count >= maxPlays) return false;
      entry.count += 1;
      return true;
    },
  };
}

// Reads a request body into memory, stopping as soon as it exceeds `maxBytes`
// (so an oversized upload is rejected without buffering all of it).
export async function readCappedBody(request: Request, maxBytes: number): Promise<Uint8Array | "too_large"> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return "too_large";
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return "too_large";
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export type VoiceErrorBody = { error: { code: string; message: string; retryAfterSeconds?: number } };

export function voiceError(status: number, code: string, message: string, retryAfterSeconds?: number) {
  const body: VoiceErrorBody = { error: { code, message, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) } };
  return Response.json(body, {
    status,
    headers: {
      "cache-control": "no-store",
      ...(retryAfterSeconds ? { "retry-after": String(retryAfterSeconds) } : {}),
    },
  });
}
