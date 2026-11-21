import "server-only";

import OpenAI, {
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
} from "openai";

import { extractAnswer, type WebSearchCallRecord } from "./citations";
import type { ChatMessage, Source } from "./shared";

// One fixed model, OpenAI's built-in web search as the only tool, no fallback
// models, and no retries. Search stays conservative: low context, the default
// returned-token budget, and at most two tool calls per response.
const MODEL_ID = "gpt-5.5";
const TIMEOUT_MS = 60_000;
const MAX_TOOL_CALLS = 2;

export type ProviderFailure =
  | "rate_limited"
  | "unavailable"
  | "timeout"
  | "not_configured"
  | "truncated"
  | "cancelled"
  | "upstream_error";

export type ProviderResult =
  | { ok: true; text: string; sources: Source[] }
  | { ok: false; kind: ProviderFailure; retryAfterSeconds?: number };

type LogMeta = {
  model?: string;
  responseMaxToolCalls?: number | null;
  status?: number | string;
  errorCode?: string | null;
  incompleteReason?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  webSearchUsed?: boolean;
  toolCalls?: number;
  searchCalls?: number;
  openPageCalls?: number;
  findInPageCalls?: number;
  completedToolCalls?: number;
  searchQueries?: number;
  webSearchCalls?: WebSearchCallRecord[];
  sourceCount?: number;
  failure?: ProviderFailure;
};

// Metadata only. Never pass prompts, answers, headers, or provider bodies here.
function logRequest(meta: LogMeta) {
  const line = JSON.stringify({ ...meta, model: meta.model ?? MODEL_ID, maxToolCalls: MAX_TOOL_CALLS });
  if (meta.failure) console.warn(`[counselor] ${line}`);
  else console.info(`[counselor] ${line}`);
}

let client: OpenAI | null = null;

function getClient(): OpenAI | null {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return null;
  client ??= new OpenAI({ apiKey, maxRetries: 0, timeout: TIMEOUT_MS });
  return client;
}

function parseRetryAfter(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(1, Math.ceil((date - Date.now()) / 1000));
}

function failureForError(error: APIError): ProviderFailure {
  const status = error.status;
  if (status === 429) return error.code === "insufficient_quota" ? "unavailable" : "rate_limited";
  if (status === 401 || status === 403) return "not_configured";
  if (status === 408 || status === 504) return "timeout";
  if (status === 404 || status === 502 || status === 503) return "unavailable";
  return "upstream_error";
}

export async function generateAnswer(
  instructions: string,
  history: ChatMessage[],
  options: { maxOutputTokens: number; signal?: AbortSignal },
): Promise<ProviderResult> {
  const openai = getClient();
  if (!openai) {
    logRequest({ failure: "not_configured" });
    return { ok: false, kind: "not_configured" };
  }

  let response: OpenAI.Responses.Response;
  try {
    response = await openai.responses.create(
      {
        model: MODEL_ID,
        instructions,
        input: history.map(({ role, content }) => ({ type: "message", role, content })),
        max_output_tokens: options.maxOutputTokens,
        reasoning: { effort: "medium" },
        tools: [{ type: "web_search", search_context_size: "low" }],
        tool_choice: "auto",
        max_tool_calls: MAX_TOOL_CALLS,
        store: false,
      },
      { signal: options.signal, timeout: TIMEOUT_MS, maxRetries: 0 },
    );
  } catch (error) {
    if (error instanceof APIUserAbortError) {
      logRequest({ failure: "cancelled" });
      return { ok: false, kind: "cancelled" };
    }
    if (error instanceof APIConnectionTimeoutError) {
      logRequest({ failure: "timeout" });
      return { ok: false, kind: "timeout" };
    }
    if (error instanceof APIError && error.status !== undefined) {
      const kind = failureForError(error);
      const retryAfterSeconds =
        kind === "rate_limited" ? parseRetryAfter(error.headers?.get("retry-after")) : undefined;
      logRequest({ status: error.status, errorCode: error.code, failure: kind });
      return { ok: false, kind, retryAfterSeconds };
    }
    logRequest({ failure: "upstream_error" });
    return { ok: false, kind: "upstream_error" };
  }

  const { text, sources, toolCalls } = extractAnswer(response);
  const incompleteReason = response.incomplete_details?.reason ?? null;

  let failure: ProviderFailure | undefined;
  if (response.error || response.status === "failed") failure = "upstream_error";
  else if (!text) failure = incompleteReason === "max_output_tokens" ? "truncated" : "upstream_error";

  logRequest({
    model: response.model,
    status: response.status,
    errorCode: response.error?.code,
    incompleteReason,
    inputTokens: response.usage?.input_tokens,
    outputTokens: response.usage?.output_tokens,
    reasoningTokens: response.usage?.output_tokens_details?.reasoning_tokens,
    webSearchUsed: toolCalls.total > 0,
    toolCalls: toolCalls.total,
    searchCalls: toolCalls.search,
    openPageCalls: toolCalls.openPage,
    findInPageCalls: toolCalls.findInPage,
    completedToolCalls: toolCalls.completed,
    searchQueries: toolCalls.queries,
    webSearchCalls: toolCalls.calls,
    responseMaxToolCalls: response.max_tool_calls,
    sourceCount: sources.length,
    failure,
  });

  return failure ? { ok: false, kind: failure } : { ok: true, text, sources };
}
