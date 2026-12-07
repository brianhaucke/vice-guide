// Shared by the browser composer and the /api/ask route. Nothing secret or
// provider-specific belongs here.

export type HelpMode = "quick" | "walkthrough" | "improve";

export type HelpModeOption = {
  value: HelpMode;
  label: string;
  description: string;
};

export const HELP_MODES: HelpModeOption[] = [
  {
    value: "quick",
    label: "Direct Answer",
    description: "Get straight to the point.",
  },
  {
    value: "walkthrough",
    label: "Walk Me Through It",
    description: "Follow step-by-step instructions.",
  },
  {
    value: "improve",
    label: "Help Me Get Better",
    description: "Understand mechanics and improve your strategy.",
  },
];

export function isHelpMode(value: unknown): value is HelpMode {
  return HELP_MODES.some((option) => option.value === value);
}

export function getModeLabel(mode: HelpMode): string {
  return HELP_MODES.find((option) => option.value === mode)?.label ?? "";
}

/**
 * Best-effort guess at a game title from phrasing like "I'm playing Halo 3."
 * Returns null when nothing title-like follows "playing".
 */
export function detectGame(question: string): string | null {
  const match = question.match(/\b[Pp]laying\s+([A-Z0-9][^.,!?;:\n]*)/);
  if (!match) return null;
  const title = match[1].split(/\s+(?:and|but|on|with|because|where|when)\s+/)[0].trim();
  return title && title.length <= 40 ? title : null;
}

export const MAX_QUESTION_CHARS = 2000;
export const MAX_ANSWER_CHARS = 6000;
export const MAX_HISTORY_MESSAGES = 8;
export const MAX_TOTAL_CHARS = 16000;

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type AskRequest = {
  mode: HelpMode;
  messages: ChatMessage[];
};

export type AskErrorCode =
  | "invalid_request"
  | "bad_origin"
  | "rate_limited"
  | "daily_limit"
  | "unavailable"
  | "not_configured"
  | "timeout"
  | "upstream_error";

export const MAX_SOURCES = 8;

// `answer` refers to sources with inline "[n]" markers, where n is the 1-based
// position in `sources`.
export type Source = { title: string; url: string };

export function isSafeUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

export function stripCitationMarkers(text: string, sourceCount: number): string {
  if (!sourceCount) return text;
  return text
    .replace(/ ?\[(\d{1,2})\]/g, (marker, n) => (Number(n) >= 1 && Number(n) <= sourceCount ? "" : marker))
    .trim();
}

// Lets /api/voice/speak verify that an answer came from /api/ask. Opaque to the
// browser: send `token` back with the unchanged answer. See speech-token.ts.
export type SpeechGrant = { token: string; expiresAt: number };

export type AskResponse =
  | { ok: true; answer: string; mode: HelpMode; sources: Source[]; speech?: SpeechGrant }
  | { ok: false; error: { code: AskErrorCode; message: string; retryAfterSeconds?: number } };
