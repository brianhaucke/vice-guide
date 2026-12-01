// Turns a counselor answer into the text Vicki speaks. Deterministic and
// rule-based (no AI call): it removes things, adds punctuation, and applies a
// fixed, reviewed list of pronunciation substitutions (SPOKEN_FORMS below), so
// every spoken word comes from the answer as displayed, in the same order, or
// from one of those substitutions. The answer on screen is never changed.
import { parseAnswer } from "./answer-format";
import { stripCitationMarkers } from "./shared";

// Longest spoken answer, in characters. Longer answers are cut at a sentence
// boundary and the caller is told (`truncated`) so the UI can point to the
// rest on screen. Nothing is spoken about the cut.
export const SPEECH_MAX_CHARS = 2500;

export type SpeechText = {
  text: string;
  // True when `text` is only the start of the answer.
  truncated: boolean;
  // Length of the whole spoken answer before any cut.
  totalChars: number;
};

const MARKDOWN_LINK = /\[([^\]\n]+)\]\((?:https?:\/\/|www\.)[^\s)]*\)/g;
const URL = /\b(?:https?:\/\/|www\.)[^\s<>()[\]]+/g;
const ENDS_SENTENCE = /[.!?:;…]["'”’)\]]*$/;

// A number as written in an answer: optional "~" (about) and "$", digits with
// optional thousands commas and decimals, and an optional %, k/M/B or "s"
// (1990s) suffix.
const NUMBER = String.raw`~?\$?\d+(?:,\d{3})*(?:\.\d+)?(?:%|[kKmMbBs](?![\p{L}\p{N}]))?`;
// An en or em dash between two numbers is a range, read "to". The dash alone
// is read as a pause, so "$900–$15,000" lost its "to". Not matched: ASCII
// hyphens (5-star, 2026-11-30, 3-2, -5), dashes next to words (A–Z, Vice
// City – Leonida), numbers glued to letters or other digits (v1.5–2.0), a
// right-hand number with a leading zero (555–0100), and chains of three or
// more numbers (1–800–555), which are more likely codes than ranges.
const NUMBER_RANGE = new RegExp(
  String.raw`(?<![\p{L}\p{N}_.,~$]|[–—]\s*)(${NUMBER})\s*[–—]\s*(?!0\d)(${NUMBER})(?![\p{L}\p{N}_]|[.,]\d|\s*[–—]\s*[~$]*\d)`,
  "gu",
);

// Speech-only pronunciation fixes, applied after Markdown is removed. Each is
// a deliberate, reviewed exception to "only words from the answer"; the
// speech tests allow exactly these and nothing else.
const SPOKEN_FORMS: [RegExp, (match: string, ...groups: string[]) => string][] = [
  // Ammu-Nation is a pun on "ammunition" (AM-yoo-NAY-shun). Spelled as is,
  // ElevenLabs says "Amoo Nation". Covers "Ammu-Nation", "Ammu Nation",
  // "Ammunation", any case, plurals; possessive apostrophes are left in place.
  // "ammunition" doesn't match.
  [/\bammu(?:[-\u2010\u2011]|\s+)?nation(s?)\b/gi, (_, plural) => `Am-yoo-Nation${plural ? "s" : ""}`],
  [NUMBER_RANGE, (_, from, to) => `${from} to ${to}`],
];

function spokenForms(text: string): string {
  return SPOKEN_FORMS.reduce((result, [pattern, replace]) => result.replace(pattern, replace), text);
}

// Removes what would sound wrong read aloud: citation markers that point at a
// source (they render as links, not words), URLs, and leftover Markdown.
function cleanForSpeech(text: string, sourceCount: number): string {
  const cleaned = stripCitationMarkers(text, sourceCount)
    .replace(MARKDOWN_LINK, "$1")
    .replace(URL, (url) => url.match(/[.,;:!?]+$/)?.[0] ?? "")
    .replace(/<\s*>/g, "")
    // Paired ~~strikethrough~~ loses its markers but keeps its text, matching
    // the words on screen. A single "~" means "about" (~2 minutes), so it stays.
    .replace(/~~(?=\S)(.+?)~~/g, "$1")
    .replace(/`+|\*\*|__/g, "")
    .replace(/^>\s*/, "")
    .replace(/\(\s*\)|\[\s*\]/g, "")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,;:]+/, "")
    .trim();
  return spokenForms(cleaned);
}

// Ends a spoken line with a full stop when it has no closing punctuation, so
// steps and bullets get a pause instead of running together.
function asSentence(text: string): string {
  return ENDS_SENTENCE.test(text) ? text : `${text}.`;
}

function spokenLines(answer: string, sourceCount: number): string[] {
  const lines: string[] = [];
  for (const block of parseAnswer(answer)) {
    if (block.type === "paragraph") {
      const text = cleanForSpeech(block.text, sourceCount);
      if (text) lines.push(asSentence(text));
      continue;
    }
    block.items.forEach((item, index) => {
      const text = cleanForSpeech(item, sourceCount);
      if (!text) return;
      // Step numbers match the numbers shown on screen (the list's `start`).
      lines.push(block.type === "steps" ? `${block.start + index}. ${asSentence(text)}` : asSentence(text));
    });
  }
  return lines;
}

// The latest point at or before `max` where a sentence ends, ignoring the
// "1." that starts a step line. Returns 0 when there isn't one.
function lastSentenceEnd(text: string, max: number): number {
  let best = 0;
  for (const match of text.matchAll(/[.!?…]["'”’)\]]*(?=\s|$)/g)) {
    const end = match.index + match[0].length;
    if (end > max) break;
    const lineStart = text.lastIndexOf("\n", match.index) + 1;
    if (/^\d+[.)]$/.test(text.slice(lineStart, end))) continue;
    best = end;
  }
  return best;
}

export function toSpeechText(answer: string, sourceCount: number, maxChars = SPEECH_MAX_CHARS): SpeechText {
  const full = spokenLines(answer, sourceCount).join("\n");
  if (full.length <= maxChars) return { text: full, truncated: false, totalChars: full.length };

  // Prefer a whole sentence. If the only sentence end is very early, cut at a
  // word instead and trail off with an ellipsis rather than sounding finished.
  const sentenceEnd = lastSentenceEnd(full, maxChars);
  if (sentenceEnd >= maxChars / 2) {
    return { text: full.slice(0, sentenceEnd).trim(), truncated: true, totalChars: full.length };
  }
  const wordEnd = full.lastIndexOf(" ", maxChars - 1);
  const cut = full.slice(0, wordEnd > 0 ? wordEnd : maxChars - 1).replace(/[\s.,;:!?-]+$/, "");
  return { text: `${cut}…`, truncated: true, totalChars: full.length };
}
