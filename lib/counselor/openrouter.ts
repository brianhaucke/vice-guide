import "server-only";

import type { ProviderMessage } from "./prompts";

// Zero-cost guarantees: one fixed free model, no fallback models or providers,
// no plugins, tools, or web search, a $0 price ceiling, and no retries.
const MODEL_ID = "nvidia/nemotron-3-ultra-550b-a55b:free";
const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const TIMEOUT_MS = 60_000;

if (!MODEL_ID.endsWith(":free") || MODEL_ID.includes(":online")) {
  throw new Error("Game Counselor may only call a :free model without web search.");
}

export type ProviderFailure =
  | "rate_limited"
  | "unavailable"
  | "timeout"
  | "not_configured"
  | "truncated"
  | "cancelled"
  | "upstream_error";

export type ProviderResult =
  | { ok: true; text: string }
  | { ok: false; kind: ProviderFailure; retryAfterSeconds?: number };

type CompletionResponse = {
  model?: string;
  provider?: string;
  error?: unknown;
  choices?: { finish_reason?: string | null; message?: { content?: string | null } }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    completion_tokens_details?: { reasoning_tokens?: number };
    cost?: number;
  };
};

type LogMeta = {
  model?: string;
  provider?: string;
  status?: number;
  finishReason?: string | null;
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  cost?: number;
  failure?: ProviderFailure;
};

// Metadata only. Never pass prompts, answers, headers, or provider bodies here.
function logRequest(meta: LogMeta) {
  const line = JSON.stringify({ ...meta, model: meta.model ?? MODEL_ID });
  if (meta.failure) console.warn(`[counselor] ${line}`);
  else console.info(`[counselor] ${line}`);
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(1, Math.ceil((date - Date.now()) / 1000));
}

function failureForStatus(status: number): ProviderFailure {
  if (status === 429) return "rate_limited";
  if (status === 401 || status === 403) return "not_configured";
  if (status === 408 || status === 504) return "timeout";
  if (status === 402 || status === 404 || status === 502 || status === 503) return "unavailable";
  return "upstream_error";
}

export async function generateAnswer(
  messages: ProviderMessage[],
  options: { maxTokens: number; signal?: AbortSignal },
): Promise<ProviderResult> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    logRequest({ failure: "not_configured" });
    return { ok: false, kind: "not_configured" };
  }

  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  const abortedKind = (): ProviderFailure =>
    timeout.aborted ? "timeout" : options.signal?.aborted ? "cancelled" : "upstream_error";

  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "X-Title": "Game Counselor",
      },
      body: JSON.stringify({
        model: MODEL_ID,
        messages,
        max_tokens: options.maxTokens,
        temperature: 0.3,
        // The free Nvidia endpoint fails on `reasoning.max_tokens`; `effort` works.
        reasoning: { effort: "medium", exclude: true },
        provider: {
          allow_fallbacks: false,
          max_price: { prompt: 0, completion: 0, request: 0 },
        },
      }),
      signal,
      cache: "no-store",
    });
  } catch {
    const kind = abortedKind();
    logRequest({ failure: kind });
    return { ok: false, kind };
  }

  if (!response.ok) {
    const kind = failureForStatus(response.status);
    const retryAfterSeconds =
      kind === "rate_limited" ? parseRetryAfter(response.headers.get("retry-after")) : undefined;
    if (response.status === 402) {
      console.error("[counselor] OpenRouter returned 402 on a free model. Check the account balance.");
    }
    logRequest({ status: response.status, failure: kind });
    return { ok: false, kind, retryAfterSeconds };
  }

  let data: CompletionResponse;
  try {
    data = (await response.json()) as CompletionResponse;
  } catch {
    const kind = abortedKind();
    logRequest({ status: response.status, failure: kind });
    return { ok: false, kind };
  }

  const choice = data.choices?.[0];
  const text = choice?.message?.content?.trim() ?? "";
  const finishReason = choice?.finish_reason ?? null;

  let failure: ProviderFailure | undefined;
  if (data.error) failure = "upstream_error";
  else if (!text) failure = finishReason === "length" ? "truncated" : "upstream_error";

  logRequest({
    model: data.model,
    provider: data.provider,
    status: response.status,
    finishReason,
    promptTokens: data.usage?.prompt_tokens,
    completionTokens: data.usage?.completion_tokens,
    reasoningTokens: data.usage?.completion_tokens_details?.reasoning_tokens,
    cost: data.usage?.cost,
    failure,
  });

  return failure ? { ok: false, kind: failure } : { ok: true, text };
}
