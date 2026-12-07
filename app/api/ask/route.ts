import { generateAnswer, type ProviderFailure } from "@/lib/counselor/openai";
import { MAX_TOKENS_BY_MODE, buildInstructions } from "@/lib/counselor/prompts";
import { createSpeechToken } from "@/lib/counselor/speech-token";
import {
  MAX_ANSWER_CHARS,
  MAX_HISTORY_MESSAGES,
  MAX_QUESTION_CHARS,
  MAX_TOTAL_CHARS,
  isHelpMode,
  type AskErrorCode,
  type AskRequest,
  type AskResponse,
  type ChatMessage,
  type SpeechGrant,
} from "@/lib/counselor/shared";
import { isForeignOrigin, isVoiceEnabled } from "@/lib/voice/guard";

// Development-only safeguard. These counters live in server memory: they reset
// whenever the server restarts (including dev reloads) and aren't shared across
// instances. Set a spending limit in the OpenAI dashboard as the hard cap.
const PER_IP_PER_MINUTE = 6;
const APP_PER_DAY = 45;
const recentByIp = new Map<string, number[]>();
let dailyCount = { day: "", count: 0 };

type RateLimitHit = { limit: "daily" | "per_minute"; waitSeconds: number };

function checkRateLimit(ip: string): RateLimitHit | null {
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  if (dailyCount.day !== day) dailyCount = { day, count: 0 };
  if (dailyCount.count >= APP_PER_DAY) {
    const nextDay = Date.parse(`${day}T00:00:00Z`) + 86_400_000;
    return { limit: "daily", waitSeconds: Math.ceil((nextDay - now) / 1000) };
  }

  const recent = (recentByIp.get(ip) ?? []).filter((time) => now - time < 60_000);
  if (recent.length >= PER_IP_PER_MINUTE) {
    recentByIp.set(ip, recent);
    return { limit: "per_minute", waitSeconds: Math.ceil((recent[0] + 60_000 - now) / 1000) };
  }

  recent.push(now);
  recentByIp.set(ip, recent);
  dailyCount.count += 1;
  return null;
}

// What each limit tells the player. The daily cap is app-wide, so it mustn't
// sound like the player did something wrong.
const LIMIT_REPLIES = {
  per_minute: {
    code: "rate_limited",
    message: "You’re asking faster than Vicki can answer. Please wait a moment.",
  },
  daily: {
    code: "daily_limit",
    message: "Vice Guide has reached its daily question limit. Please try again tomorrow.",
  },
} as const satisfies Record<RateLimitHit["limit"], { code: AskErrorCode; message: string }>;

function parseRequest(body: unknown): AskRequest | string {
  if (typeof body !== "object" || body === null) return "not_object";
  const { mode, messages } = body as Record<string, unknown>;
  if (!isHelpMode(mode)) return "bad_mode";
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > MAX_HISTORY_MESSAGES) {
    return "bad_history_length";
  }

  const parsed: ChatMessage[] = [];
  let total = 0;
  for (const message of messages) {
    if (typeof message !== "object" || message === null) return "bad_message";
    const { role, content } = message as Record<string, unknown>;
    if (role !== "user" && role !== "assistant") return "bad_role";
    if (typeof content !== "string") return "bad_content";
    const text = content.trim();
    const limit = role === "user" ? MAX_QUESTION_CHARS : MAX_ANSWER_CHARS;
    if (!text) return "empty_message";
    if (text.length > limit) return "too_long";
    total += text.length;
    parsed.push({ role, content: text });
  }

  if (total > MAX_TOTAL_CHARS) return "too_long_total";
  if (parsed[parsed.length - 1].role !== "user") return "last_not_user";
  return { mode, messages: parsed };
}

const FAILURES: Record<ProviderFailure, { status: number; code: AskErrorCode; message: string }> = {
  rate_limited: {
    status: 429,
    code: "rate_limited",
    message: "Vice Guide is getting a lot of questions right now. Please wait a moment and try again.",
  },
  unavailable: {
    status: 503,
    code: "unavailable",
    message: "Vice Guide’s answer engine is unavailable right now. Please try again later.",
  },
  not_configured: {
    status: 503,
    code: "not_configured",
    message: "Vice Guide isn’t set up to answer questions yet.",
  },
  timeout: {
    status: 504,
    code: "timeout",
    message: "That took too long to answer. Please try again.",
  },
  truncated: {
    status: 502,
    code: "upstream_error",
    message: "That answer got cut off. Please try again.",
  },
  cancelled: {
    status: 499,
    code: "upstream_error",
    message: "The request was cancelled.",
  },
  upstream_error: {
    status: 502,
    code: "upstream_error",
    message: "Something went wrong while getting an answer. Please try again.",
  },
};

// Additive and optional: lets /api/voice/speak prove an answer came from here.
// Signing never changes the answer, and a signing problem never fails it.
function speechGrant(answer: string, sourceCount: number): SpeechGrant | undefined {
  if (!isVoiceEnabled()) return undefined;
  try {
    return createSpeechToken(answer, sourceCount) ?? undefined;
  } catch (error) {
    console.warn(`[counselor] speech token not issued: ${error instanceof Error ? error.name : "error"}`);
    return undefined;
  }
}

function reply(body: AskResponse, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  // Same check as the voice routes: a browser on another site can't spend this
  // app's answers. Requests without an Origin header (curl, scripts) still pass
  // and are covered by the rate limits.
  if (isForeignOrigin(request)) {
    console.warn("[counselor] rejected request: bad_origin");
    return reply({ ok: false, error: { code: "bad_origin", message: "Cross-site requests are not allowed." } }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }

  const parsed = parseRequest(body);
  if (typeof parsed === "string") {
    console.warn(`[counselor] rejected request: ${parsed}`);
    return reply(
      {
        ok: false,
        error: {
          code: "invalid_request",
          message: `That question couldn’t be sent. Questions can be up to ${MAX_QUESTION_CHARS.toLocaleString("en-US")} characters, and the conversation can only be so long. Try a shorter question or start a new one.`,
        },
      },
      400,
    );
  }

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  const hit = checkRateLimit(ip);
  if (hit !== null) {
    console.warn(`[counselor] rejected request: ${hit.limit === "daily" ? "daily_limit" : "local_rate_limit"}`);
    const { code, message } = LIMIT_REPLIES[hit.limit];
    return reply({ ok: false, error: { code, message, retryAfterSeconds: hit.waitSeconds } }, 429);
  }

  const result = await generateAnswer(buildInstructions(parsed.mode), parsed.messages, {
    maxOutputTokens: MAX_TOKENS_BY_MODE[parsed.mode],
    signal: request.signal,
  });

  if (result.ok) {
    const speech = speechGrant(result.text, result.sources.length);
    return reply({ ok: true, answer: result.text, mode: parsed.mode, sources: result.sources, ...(speech ? { speech } : {}) });
  }

  const failure = FAILURES[result.kind];
  return reply(
    {
      ok: false,
      error: {
        code: failure.code,
        message: failure.message,
        ...(result.retryAfterSeconds ? { retryAfterSeconds: result.retryAfterSeconds } : {}),
      },
    },
    failure.status,
  );
}
