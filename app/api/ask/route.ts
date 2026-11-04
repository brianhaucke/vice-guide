import { generateAnswer, type ProviderFailure } from "@/lib/counselor/openrouter";
import { MAX_TOKENS_BY_MODE, buildMessages } from "@/lib/counselor/prompts";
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
} from "@/lib/counselor/shared";

// Development-only safeguard. These counters live in server memory: they reset
// whenever the server restarts (including dev reloads) and aren't shared across
// instances. OpenRouter's account-wide free cap (20/min, 50/day) still applies
// on top and is the limit that actually holds.
const PER_IP_PER_MINUTE = 6;
const APP_PER_DAY = 45;
const recentByIp = new Map<string, number[]>();
let dailyCount = { day: "", count: 0 };

function checkRateLimit(ip: string): number | null {
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  if (dailyCount.day !== day) dailyCount = { day, count: 0 };
  if (dailyCount.count >= APP_PER_DAY) {
    const nextDay = Date.parse(`${day}T00:00:00Z`) + 86_400_000;
    return Math.ceil((nextDay - now) / 1000);
  }

  const recent = (recentByIp.get(ip) ?? []).filter((time) => now - time < 60_000);
  if (recent.length >= PER_IP_PER_MINUTE) {
    recentByIp.set(ip, recent);
    return Math.ceil((recent[0] + 60_000 - now) / 1000);
  }

  recent.push(now);
  recentByIp.set(ip, recent);
  dailyCount.count += 1;
  return null;
}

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
    message: "Game Counselor is getting a lot of questions right now. Please wait a moment and try again.",
  },
  unavailable: {
    status: 503,
    code: "unavailable",
    message: "Game Counselor’s answer engine is unavailable right now. Please try again later.",
  },
  not_configured: {
    status: 503,
    code: "not_configured",
    message: "Game Counselor isn’t set up to answer questions yet.",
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

function reply(body: AskResponse, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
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
  const waitSeconds = checkRateLimit(ip);
  if (waitSeconds !== null) {
    console.warn("[counselor] rejected request: local_rate_limit");
    return reply(
      {
        ok: false,
        error: {
          code: "rate_limited",
          message: "You’re asking faster than Game Counselor can answer. Please wait a moment.",
          retryAfterSeconds: waitSeconds,
        },
      },
      429,
    );
  }

  const result = await generateAnswer(buildMessages(parsed.mode, parsed.messages), {
    maxTokens: MAX_TOKENS_BY_MODE[parsed.mode],
    signal: request.signal,
  });

  if (result.ok) {
    return reply({ ok: true, answer: result.text, mode: parsed.mode });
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
