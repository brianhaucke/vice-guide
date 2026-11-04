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
  | "rate_limited"
  | "unavailable"
  | "not_configured"
  | "timeout"
  | "upstream_error";

export type AskResponse =
  | { ok: true; answer: string; mode: HelpMode }
  | { ok: false; error: { code: AskErrorCode; message: string; retryAfterSeconds?: number } };
