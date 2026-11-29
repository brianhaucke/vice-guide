// Turns a counselor answer into the text Vicki speaks. Deterministic and
// rule-based (no AI call): it only removes things and adds punctuation, so
// every spoken word comes from the answer as displayed, in the same order.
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

// Removes what would sound wrong read aloud: citation markers that point at a
// source (they render as links, not words), URLs, and leftover Markdown.
function cleanForSpeech(text: string, sourceCount: number): string {
  return stripCitationMarkers(text, sourceCount)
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
